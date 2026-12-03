"""Connection settings come from JSON; keys, and optionally endpoint and model, come from the environment/.env."""

import json
import hashlib
import os
from pathlib import Path
from urllib.parse import urlparse

from .model import ConfigurationError, ResponsesModel, ChatModel
from .execution_log import logged_model
from .request_pacing import shared_pacer

AGENTS = ("Orchestrator", "DataBuilder", "TextBuilder", "Visualizer", "Verifier", "Discovery")
# Discovery's own entry: Orchestrator's model with a 135 s backstop, no SDK retries, no pacing interval and
# one 429 retry (only with a pacer, and only if Retry-After fits the call deadline); otherwise failed_provider.
DISCOVERY_OVERRIDES = {"timeout_seconds": 135, "max_retries": 0, "request_interval_seconds": 0, "rate_limit_retries": 1}
# Per-agent settings on top of the base profile (not in the config file); reasoning needs headroom in the output cap.
AGENT_OVERRIDES = {"Discovery": {"reasoning_effort": "low", "max_output_tokens": 6000},
                   "Orchestrator": {"reasoning_effort": "low", "max_output_tokens": 5000},
                   "Visualizer": {"reasoning_effort": "low", "max_output_tokens": 5000}}
DEFAULT_CONFIG = Path(__file__).resolve().parents[1] / "connections.json"
DEFAULT_ENV = DEFAULT_CONFIG.with_name(".env")


def load_connection_config(config=None):
    path = Path(config) if config is not None else DEFAULT_CONFIG
    private = path.with_name("connections.private.json")
    if path.resolve() == DEFAULT_CONFIG.resolve() and private.is_file():
        path = private
    return json.loads(path.read_text(encoding="utf-8-sig"))


class ModelRegistry:
    def __init__(self, config=DEFAULT_CONFIG, force_profile=None, env_file=DEFAULT_ENV):
        self.config = load_connection_config(config)
        self.force_profile = force_profile
        self.clients, self.models = {}, {}
        self.env_file = Path(env_file) if env_file is not None else None
        self._local_settings = None
        for profile in self.config["profiles"].values():
            if "api_version_env" in profile:
                raise ConfigurationError("Move api_version into connections.json; only key_env, endpoint_env and "
                                         "model_env may reference the environment.")
        if force_profile and force_profile not in self.config["profiles"]:
            raise ConfigurationError("Unknown connection profile.")

    def profile_for(self, agent):
        if agent not in AGENTS:
            raise ConfigurationError("Unknown agent role.")
        if agent == "Discovery" and (self.force_profile or not self.config["agents"].get("Discovery")):
            return self._derive(self.profile_for_base("Orchestrator"), "discovery", {**DISCOVERY_OVERRIDES, **AGENT_OVERRIDES["Discovery"]})
        base = self.profile_for_base(agent)
        return self._derive(base, "_".join(map(str, AGENT_OVERRIDES[agent].values())), AGENT_OVERRIDES[agent]) if agent in AGENT_OVERRIDES else base

    def profile_for_base(self, agent):
        selected = self.force_profile or self.config["agents"].get(agent) or self.config["default_profile"]
        if selected not in self.config["profiles"]:
            raise ConfigurationError("Selected connection profile is not defined.")
        if self.config["profiles"][selected]["api"] == "embeddings":
            raise ConfigurationError("An embedding profile cannot power an agent.")
        return selected

    def _derive(self, base, suffix, overrides):
        # Rebuilt from the base on every lookup, so a local private configuration needs no extra
        # entry and later edits to the base profile are not missed. Distinct names keep models apart.
        name = base + "_" + suffix
        self.config["profiles"][name] = {**self.config["profiles"][base], **overrides}
        return name

    def describe(self):
        # No key values or key-presence checks are read by this method.
        return {agent: {"profile": name, **self._profile(name)}
                for agent in AGENTS for name in [self.profile_for(agent)]}

    def execution_summary(self):
        """Actual adapter activity, without credentials or request content."""
        return {"generation_api_calls": sum(model.request_count for model in self.models.values()),
                "successful_generation_api_calls": sum(model.successful_requests for model in self.models.values()),
                "profiles_used": {name: {"model": model.model, "api_calls": model.request_count,
                    "successful_api_calls": model.successful_requests} for name, model in self.models.items()}}

    def _profile(self, name):
        """The profile with endpoint/model filled from its *_env variables when the JSON value is empty."""
        profile = dict(self.config["profiles"][name])
        for field in ("endpoint", "model"):
            if not profile.get(field) and profile.get(field + "_env"):
                profile[field] = self._key(profile[field + "_env"])
        return profile

    def _local_value(self, variable):
        # Only credential and endpoint/model references can access the private file.
        key_names = {profile[field] for profile in self.config["profiles"].values()
                     for field in ("key_env", "endpoint_env", "model_env") if profile.get(field)}
        if variable not in key_names:
            return ""
        if self._local_settings is None:
            self._local_settings = {}
            if self.env_file is not None and self.env_file.is_file():
                try:
                    from dotenv import dotenv_values
                except ImportError:
                    raise ConfigurationError("Install requirements.txt to load the private .env file.") from None
                values = dotenv_values(self.env_file, encoding="utf-8-sig", interpolate=False)
                self._local_settings = {name: values.get(name) for name in key_names}
        return self._local_settings.get(variable) or ""

    def _key(self, variable):
        return os.getenv(variable) or self._local_value(variable)

    def _client(self, name):
        profile = self._profile(name) if name in self.config["profiles"] else None
        # Derived profiles with the same connection settings share one client.
        cache = (name if not profile else tuple(profile.get(k) for k in ("provider", "api", "model", "endpoint", "api_version",
                 "azure_api", "key_env", "timeout_seconds", "max_retries")))
        if cache in self.clients:
            return self.clients[cache]
        if not profile or profile.get("provider") not in {"azure", "openai", "google", "openai_compatible"}:
            raise ConfigurationError("Unsupported connection profile.")
        if profile.get("api") not in {"chat", "responses", "embeddings"} or (profile["provider"] == "google" and profile["api"] == "responses"):
            raise ConfigurationError("The profile API is unsupported for this provider.")
        if profile["provider"] == "openai_compatible" and profile["api"] != "chat":
            raise ConfigurationError("Custom compatible profiles currently support Chat Completions only.")
        model_name, endpoint = profile.get("model"), profile.get("endpoint")
        required = [profile.get(field + "_env") or field for field in ("model", "endpoint") if not profile.get(field)]
        if profile["provider"] == "azure" and profile.get("azure_api", "legacy") == "legacy" \
                and not profile.get("api_version"):
            required.append("api_version")
        if required:
            if any(profile.get(field + "_env") for field in ("model", "endpoint")):
                raise ConfigurationError("Missing profile configuration for '" + name + "': set " +
                                         ", ".join(required + [profile["key_env"]]) + " in Agent_Echo/.env "
                                         "(or the environment), or set literal values in connections.json. "
                                         "No API connection was attempted.")
            raise ConfigurationError("Missing profile configuration for '" + name + "': set " +
                                     ", ".join(required) + " in connections.json or the local connections.private.json. The key belongs in " +
                                     profile["key_env"] + " in the environment/private .env. "
                                     "No API connection was attempted.")
        if not isinstance(endpoint, str) or urlparse(endpoint).scheme != "https" or not urlparse(endpoint).hostname:
            raise ConfigurationError("The configured cloud endpoint must use HTTPS.")
        timeout = profile.get("timeout_seconds", 45)
        retries = profile.get("max_retries", 1)
        if type(timeout) not in {int, float} or not 0 < timeout <= 600:
            raise ConfigurationError("timeout_seconds must be a number greater than 0 and at most 600.")
        if type(retries) is not int or not 0 <= retries <= 3:
            raise ConfigurationError("max_retries must be an integer from 0 to 3.")
        interval = profile.get("request_interval_seconds", 0)
        rate_retries = profile.get("rate_limit_retries", 0)
        if type(interval) not in {int, float} or not 0 <= interval <= 3600:
            raise ConfigurationError("request_interval_seconds must be a number from 0 to 3600.")
        if type(rate_retries) is not int or not 0 <= rate_retries <= 3:
            raise ConfigurationError("rate_limit_retries must be an integer from 0 to 3.")
        # Every model shares its credential's pacer (interval 0 follows its 429 cooldown), so retries need no interval.
        if (interval or rate_retries) and (profile["api"] not in {"chat", "responses"} or retries):
            raise ConfigurationError("Request pacing requires Chat Completions or Responses and max_retries=0.")
        key = self._key(profile["key_env"])
        if not key:
            raise ConfigurationError("Missing profile configuration; set variable: " + profile["key_env"] +
                                     " in the environment or put the API key in the private .env file. No API connection was attempted.")
        try:
            from openai import AzureOpenAI, OpenAI
        except ImportError:
            raise ConfigurationError("Install requirements.txt in the project environment.") from None
        from .capture import register_secret
        register_secret(key)
        options = {"api_key": key, "timeout": timeout, "max_retries": retries}
        if profile["provider"] == "azure" and profile.get("azure_api", "legacy") == "legacy":
            client = AzureOpenAI(azure_endpoint=endpoint,
                api_version=profile["api_version"], **options)
        else:
            client = OpenAI(base_url=endpoint, **options)
        self.clients[cache] = client
        return client

    def get(self, agent):
        name = self.profile_for(agent)
        if name not in self.models:
            profile = self._profile(name)
            client = self._client(name)
            model_name = profile["model"]
            pacing = dict(request_pacer=shared_pacer(profile["endpoint"], self._key(profile["key_env"]),
                              profile.get("request_interval_seconds", 0)),  # interval 0 still honours a shared 429 cooldown
                          rate_limit_retries=profile.get("rate_limit_retries", 0))
            if profile["api"] == "chat":
                self.models[name] = ChatModel(client, model_name,
                    max_output_tokens=profile.get("max_output_tokens", 3500),
                    reasoning_effort=profile.get("reasoning_effort"),
                    clear_thinking=profile.get("clear_thinking"), **pacing)
            else:
                self.models[name] = ResponsesModel(client, model_name,
                    max_output_tokens=profile.get("max_output_tokens", 3500),
                    reasoning_effort=profile.get("reasoning_effort"), **pacing)
            self.models[name].profile_name = name
            self.models[name].request_timeout = profile.get("timeout_seconds", 45)
        # A shared adapter is stateless: conversation history is held by each agent run.
        return logged_model(self.models[name], agent, name)

    def embeddings(self, name=None):
        name = name or self.config["retrieval"]["embedding_profile"]
        profile = self._profile(name) if name in self.config["profiles"] else None
        if not profile or profile["api"] != "embeddings":
            raise ConfigurationError("Select a defined embedding connection profile.")
        client = self._client(name)
        endpoint = profile["endpoint"]
        model_name = profile["model"]
        identity = name + ":" + profile["provider"] + ":" + model_name + ":" + hashlib.sha256(endpoint.encode()).hexdigest()[:16]
        return EmbeddingModel(client, model_name, identity)

    def close(self):
        for client in self.clients.values():
            client.close()
        self._local_settings = None


class EmbeddingModel:
    def __init__(self, client, model, identity):
        self.client, self.model, self.identity = client, model, identity

    def embed(self, texts):
        from .capture import trace
        trace('provider_request', adapter='embeddings', body={'model': self.model, 'input': texts})
        try:
            response = self.client.embeddings.create(model=self.model, input=texts)
            trace('provider_response', adapter='embeddings', body=response)
            vectors = [item.embedding for item in sorted(response.data, key=lambda item: item.index)]
        except Exception as error:
            trace('provider_error', adapter='embeddings', error_type=type(error).__name__,
                  message=str(error), body=getattr(error, 'body', None))
            raise RuntimeError("Embedding request failed; no semantic results were accepted.") from None
        if len(vectors) != len(texts):
            raise RuntimeError("Embedding response count does not match the input batch.")
        return vectors
