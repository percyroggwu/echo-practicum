"""Offline timing and retry checks; no network or real waiting."""

from datetime import datetime, timezone
from email.utils import format_datetime
import os
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from agents.connections import DEFAULT_CONFIG, ModelRegistry
from agents.model import ChatModel, ConfigurationError, ResponsesModel
from agents.request_pacing import RequestPacer, request_deadline, retry_after_seconds, shared_pacer
from agents.runtime import RunBudget


class RateError(Exception):
    def __init__(self, status=429, retry_after=None):
        self.status_code = status
        self.response = SimpleNamespace(headers={"retry-after": retry_after} if retry_after else {})


class Clock:
    def __init__(self):
        self.now = 100.0
        self.waits = []

    def sleep(self, seconds):
        self.waits.append(seconds)
        self.now += seconds


def response():
    message = SimpleNamespace(content="ok", tool_calls=[], model_dump=lambda **kw: {"role": "assistant", "content": "ok"})
    return SimpleNamespace(choices=[SimpleNamespace(finish_reason="stop", message=message)])


class RequestPacingTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        for manager in (
            patch("agents.request_pacing.time.monotonic", lambda: self.clock.now),
            patch("agents.request_pacing.time.sleep", self.clock.sleep),
            patch.dict("agents.request_pacing._pacers", {}, clear=True),
        ):
            manager.start()
            self.addCleanup(manager.stop)

    def test_all_configured_roles_and_multiple_registries_share_actual_start_spacing(self):
        starts, options = [], []

        def client(**kwargs):
            options.append(kwargs)
            def create(**request):
                starts.append(self.clock.now)
                return response()
            return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)), close=lambda: None)

        with TemporaryDirectory() as directory, \
             patch.dict(os.environ, {"APINEX_API_KEY": "offline-test"}, clear=True), patch.dict("sys.modules", {
                "openai": SimpleNamespace(OpenAI=client, AzureOpenAI=client)}):
            # Isolate the shared template from the ignored local private configuration.
            config = Path(directory) / "connections.json"
            copyfile(DEFAULT_CONFIG, config)
            first = ModelRegistry(config=config, force_profile="apinex_test", env_file=None)
            second = ModelRegistry(config=config, force_profile="apinex_test", env_file=None)
            for role in first.config["agents"]:
                first.get(role).respond("Use evidence.", [], [])
            second.get("Orchestrator").respond("Use evidence.", [], [])
            interval = first.config["profiles"]["apinex_test"]["request_interval_seconds"]
            # Every paced role shares the credential's spacing; Discovery is unpaced (plan 12) and starts at once.
            paced = [role for role in first.config["agents"] if role != "Discovery"]
            discovery_at = list(first.config["agents"]).index("Discovery")
            expected = [100 + interval * index for index in range(len(paced) + 1)]
            expected.insert(discovery_at, expected[discovery_at - 1])
            self.assertEqual(starts, expected)
            self.assertTrue(all(item["max_retries"] == 0 for item in options))
            self.assertTrue(all(item["model"] == "free/gpt-6-luna" for item in first.describe().values()))
            first.close()
            second.close()

    def test_long_requests_do_not_add_unnecessary_waits(self):
        pacer = RequestPacer(20)
        pacer.acquire()
        self.clock.now += 25
        pacer.acquire()
        self.assertEqual(self.clock.waits, [])

    def test_sharing_ignores_model_and_preserves_stricter_interval(self):
        first = shared_pacer("https://offline.invalid/v1/", "offline-key", 20)
        first.acquire()
        second = shared_pacer("https://offline.invalid/v1", "offline-key", 30)
        self.assertIs(first, second)
        self.assertIsNot(first, shared_pacer("https://offline.invalid/v1", "different-key", 20))
        second.acquire()
        self.assertEqual(self.clock.now, 130)

    def test_interval_zero_profile_waits_for_shared_deferral_without_spacing_others(self):
        paced = shared_pacer("https://offline.invalid/v1", "offline-key", 20)
        follower = shared_pacer("https://offline.invalid/v1", "offline-key", 0)
        self.assertEqual(paced.interval, 20)  # interval 0 cannot weaken the paced profiles
        follower.acquire()
        follower.acquire()
        self.assertEqual(self.clock.waits, [])  # no spacing of its own
        paced.defer(40)  # another profile met HTTP 429
        follower.acquire()
        self.assertEqual(self.clock.now, 140)
        paced.acquire()
        self.assertEqual(self.clock.now, 140)  # the follower did not push the paced profile's slot

    def test_429_retry_after_delays_retry_and_counts_actual_requests(self):
        starts = []
        def create(**kwargs):
            starts.append(self.clock.now)
            if len(starts) == 1:
                raise RateError(retry_after="65")
            return response()
        client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
        model = ChatModel(client, "offline-model", request_pacer=RequestPacer(20), rate_limit_retries=2)
        self.assertEqual(model.respond("Instructions", [], []).text, "ok")
        self.assertEqual(starts, [100, 165.5])
        self.assertEqual(model.request_count, 2)
        self.assertEqual(model.successful_requests, 1)

    def test_discovery_retries_one_429_inside_its_deadline_and_not_past_it(self):
        from agents.connections import DISCOVERY_OVERRIDES
        from agents.request_pacing import call_deadline
        self.assertEqual(DISCOVERY_OVERRIDES["rate_limit_retries"], 1)
        for retry_after, ok in (("5", True), ("500", False)):
            calls = []
            def create(**kwargs):
                calls.append(self.clock.now)
                if len(calls) == 1:
                    raise RateError(retry_after=retry_after)
                return response()
            client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
            model = ChatModel(client, "offline-model", request_pacer=RequestPacer(0), rate_limit_retries=1)
            tokens = (request_deadline.set(self.clock.now + 135), call_deadline.set(self.clock.now + 135))
            try:
                if ok:
                    self.assertEqual(model.respond("Instructions", [], []).text, "ok")
                    self.assertEqual(len(calls), 2)
                else:
                    with self.assertRaises(RuntimeError):
                        model.respond("Instructions", [], [])
                    self.assertEqual(len(calls), 1)
            finally:
                call_deadline.reset(tokens[1]); request_deadline.reset(tokens[0])

    def test_responses_profile_is_paced_and_retries_429(self):
        starts, options = [], []
        done = SimpleNamespace(status="completed", output=[], output_text="ok", usage=None)

        def create(**kwargs):
            starts.append(self.clock.now)
            if len(starts) == 1:
                raise RateError(retry_after="30")
            return done

        def client(**kwargs):
            options.append(kwargs)
            return SimpleNamespace(responses=SimpleNamespace(create=create), close=lambda: None)

        with patch.dict(os.environ, {"GW_AZURE_OPENAI_KEY": "offline-test"}, clear=True), patch.dict("sys.modules", {
                "openai": SimpleNamespace(OpenAI=client, AzureOpenAI=client)}):
            registry = ModelRegistry(force_profile="gw_azure", env_file=None)
            registry.config["profiles"]["gw_azure"].update(
                endpoint="https://offline.invalid/", model="offline-deployment",
                max_retries=0, request_interval_seconds=6, rate_limit_retries=2)
            model = registry.get("Orchestrator")
            self.assertEqual(model.respond("Instructions", [], []).text, "ok")
            self.assertEqual(model.respond("Instructions", [], []).text, "ok")
            # 429 at 100, retry after 30 s, then the next call waits the 6 s spacing.
            self.assertEqual(starts, [100, 130.5, 136.5])
            self.assertEqual(options[0]["max_retries"], 0)
            registry.close()

    def test_retries_are_bounded_with_shared_exponential_cooldown(self):
        starts = []
        def create(**kwargs):
            starts.append(self.clock.now)
            raise RateError()
        client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
        pacer = RequestPacer(20)
        model = ChatModel(client, "offline-model", request_pacer=pacer, rate_limit_retries=2)
        with self.assertRaisesRegex(RuntimeError, "HTTP 429"):
            model.respond("Instructions", [], [])
        self.assertEqual(starts, [100, 120, 160])
        self.assertEqual(model.request_count, 3)
        self.assertEqual(model.successful_requests, 0)
        pacer.acquire()
        self.assertEqual(self.clock.now, 240)

    def test_expired_workflow_does_not_start_a_request(self):
        starts = []
        client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(
            create=lambda **kwargs: starts.append(self.clock.now) or response())))
        model = ChatModel(client, 'fixture')
        with self.assertRaisesRegex(RuntimeError, 'elapsed-time budget'):
            RunBudget(seconds=0).respond(model, 'Instructions', [], [])
        self.assertEqual(starts, [])
        self.assertEqual(model.request_count, 0)
        self.assertIsNone(request_deadline.get())

    def test_pacing_wait_rechecks_deadline_before_sending(self):
        for seconds in (10, 20):
            with self.subTest(seconds=seconds):
                self.clock.now = 100
                starts = []
                pacer = RequestPacer(20)
                pacer.acquire()
                client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(
                    create=lambda **kwargs: starts.append(self.clock.now) or response())))
                model = ChatModel(client, 'fixture', request_pacer=pacer)
                with self.assertRaisesRegex(RuntimeError, 'elapsed-time budget'):
                    RunBudget(seconds=seconds).respond(model, 'Instructions', [], [])
                self.assertEqual(self.clock.now, 120)
                self.assertEqual(starts, [])
                self.assertEqual(model.request_count, 0)

    def test_retry_after_wait_cannot_send_after_workflow_deadline(self):
        starts = []
        def create(**kwargs):
            starts.append(self.clock.now)
            raise RateError()
        model = ChatModel(SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))),
                          'fixture', request_pacer=RequestPacer(20), rate_limit_retries=2)
        budget = RunBudget(seconds=30)
        budget.consume('model')
        with self.assertRaisesRegex(RuntimeError, 'elapsed-time budget'):
            budget.respond(model, 'Instructions', [], [])
        self.assertEqual(starts, [100, 120])
        self.assertEqual(model.request_count, 2)
        self.assertEqual(model.successful_requests, 0)
        self.assertEqual(budget.models, 1)
        self.assertIsNone(request_deadline.get())

    def test_inflight_request_can_finish_and_deadline_does_not_leak(self):
        starts = []
        def create(**kwargs):
            starts.append(self.clock.now)
            self.clock.now += 40
            return response()
        model = ChatModel(SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))), 'fixture')
        budget = RunBudget(seconds=30)
        self.assertEqual(budget.respond(model, 'Instructions', [], []).text, 'ok')
        self.assertIsNone(request_deadline.get())
        with self.assertRaisesRegex(RuntimeError, 'elapsed-time budget'):
            budget.consume('tool')
        self.assertEqual(model.respond('Independent call', [], []).text, 'ok')
        self.assertEqual(starts, [100, 140])

    def test_other_http_errors_are_not_retried(self):
        for status in (400, 401, 403, 500):
            with self.subTest(status=status):
                def create(**kwargs):
                    raise RateError(status)
                client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
                model = ChatModel(client, "offline-model", request_pacer=RequestPacer(20), rate_limit_retries=2)
                with self.assertRaisesRegex(RuntimeError, "HTTP " + str(status)):
                    model.respond("Instructions", [], [])
                self.assertEqual(model.request_count, 1)

    def test_retry_after_accepts_http_date_and_rejects_invalid_values(self):
        now = datetime(2026, 10, 20, tzinfo=timezone.utc)
        future = datetime(2026, 10, 20, 0, 1, tzinfo=timezone.utc)
        with patch("agents.request_pacing.datetime") as dates:
            dates.now.return_value = now
            self.assertEqual(retry_after_seconds(RateError(retry_after=format_datetime(future))), 60)
        for value in (None, "bad", "nan", "inf", "-1"):
            self.assertIsNone(retry_after_seconds(RateError(retry_after=value)))
        self.assertEqual(retry_after_seconds(RateError(retry_after="3")), 3)
        ms = RateError(); ms.response.headers = {"retry-after-ms": "2500", "retry-after": "9"}
        self.assertEqual(retry_after_seconds(ms), 2.5)

    def test_retry_wait_uses_header_plus_half_second_and_logs_it(self):
        for header, waited in (("2", 2.5), ("12", 12.5), (None, 20)):
            starts = []
            def create(**kwargs):
                starts.append(self.clock.now)
                if len(starts) == 1:
                    raise RateError(retry_after=header)
                return response()
            client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
            model = ChatModel(client, "offline-model", request_pacer=RequestPacer(1), rate_limit_retries=1)
            with patch("agents.model.record") as log:
                model.respond("Instructions", [], [])
            self.assertEqual(starts[1] - starts[0], waited)
            fields = next(c.kwargs for c in log.call_args_list if c.args[0] == "request_rate_limit_retry")
            self.assertEqual(fields["seconds"], waited)
            self.assertEqual(fields["retry_after_header_seconds"], None if header is None else float(header))

    def test_later_retry_wait_is_not_multiplied(self):
        starts = []
        def create(**kwargs):
            starts.append(self.clock.now)
            if len(starts) < 3:
                raise RateError(retry_after="2")
            return response()
        client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
        ChatModel(client, "offline-model", request_pacer=RequestPacer(1), rate_limit_retries=2).respond("Instructions", [], [])
        self.assertEqual(starts[2] - starts[1], 2.5)

    def test_invalid_pacing_is_rejected_before_credentials_are_read(self):
        for values in ({"request_interval_seconds": -1}, {"request_interval_seconds": float("nan")},
                       {"request_interval_seconds": True},
                       {"rate_limit_retries": 4}, {"rate_limit_retries": True}, {"max_retries": 1}):
            with self.subTest(values=values), patch.object(ModelRegistry, "_key", side_effect=AssertionError("No key read")):
                registry = ModelRegistry(force_profile="apinex_test", env_file=None)
                registry.config["profiles"]["apinex_test"].update(values)
                with self.assertRaises(ConfigurationError):
                    registry.get("Orchestrator")


class ResponsesReasoningTests(unittest.TestCase):
    def test_reasoning_effort_is_sent_validated_and_rejection_is_explicit(self):
        sent = []
        done = SimpleNamespace(status="completed", output=[], output_text="ok", usage=None)
        client = SimpleNamespace(responses=SimpleNamespace(create=lambda **kw: sent.append(kw) or done))
        ResponsesModel(client, "m", reasoning_effort="low").respond("i", [], [])
        ResponsesModel(client, "m").respond("i", [], [])
        self.assertEqual(sent[0]["reasoning"], {"effort": "low"})
        self.assertNotIn("reasoning", sent[1])
        with self.assertRaises(ConfigurationError):
            ResponsesModel(client, "m", reasoning_effort="max")

        class BadRequestError(Exception):
            param = "reasoning.effort"
        def reject(**kw):
            raise BadRequestError("unsupported")
        model = ResponsesModel(SimpleNamespace(responses=SimpleNamespace(create=reject)), "m", reasoning_effort="low")
        with self.assertRaisesRegex(ConfigurationError, "reasoning.effort"):
            model.respond("i", [], [])

    def test_registry_gives_reasoning_to_discovery_orchestrator_and_visualizer_only(self):
        registry = ModelRegistry(force_profile="gw_azure", env_file=None)
        got = {a: registry.config["profiles"][registry.profile_for(a)] for a in ("Discovery", "Orchestrator", "Visualizer", "DataBuilder")}
        self.assertEqual([(p.get("reasoning_effort"), p.get("max_output_tokens")) for p in got.values()],
                         [("low", 6000), ("low", 5000), ("low", 5000), (None, got["DataBuilder"].get("max_output_tokens"))])


if __name__ == "__main__":
    unittest.main()
