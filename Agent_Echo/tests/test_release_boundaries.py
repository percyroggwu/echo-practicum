"""Partial-release replay and manager-payload boundaries, without a running server."""

import ast
from dataclasses import asdict
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from agents import OrchestratorAgent
from agents.data_access import ScopedData
from agents.grounding import FactCatalog, render_answer
from agents.visualizer import VisualizerAgent
from agents.runtime import AgentResult
from agents.verifier import VerifierAgent, candidate_id
from audit_grounding import audit_artifact
from test_agents import DATABASE, tool_turn
from fixtures import visible, current_support
from fixtures import PhaseModel, SCOPE
from test_visuals_rag import evidence, plan


class ReleaseBoundaryTests(unittest.TestCase):
    def test_manager_payload_preserves_review_failure_without_sending_drafts(self):
        # Execute the actual pure payload helpers without starting FastAPI, importing
        # optional server dependencies or reading local connection/credential files.
        path = Path(__file__).resolve().parents[2] / 'Echo_UI/backend/app.py'
        tree = ast.parse(path.read_text(encoding='utf-8'))
        functions = [node for node in tree.body if isinstance(node, ast.FunctionDef)
                     and node.name in {'how_it_was_made', 'without_comment_text'}]
        sys.path.insert(0, str(path.parent))
        import presenter  # the helper without_comment_text calls for Live story fields
        namespace = {'presenter': presenter}
        exec(compile(ast.Module(body=functions, type_ignores=[]), str(path), 'exec'), namespace)
        artifact = {'status': 'partial', 'answer': 'Earlier reviewed blocks.',
                    'evidence': [{'citation_id': 'survey:C1', 'source': 'HR_survey_comments', 'text': 'private source'}],
                    'verification': {'decision': 'revise', 'status': 'failed', 'drafts_checked': 2,
                                     'completed_reviews': 1, 'reviews': [{}], 'latest_candidate_id': 'new',
                                     'released_candidate_id': 'old', 'unreviewed_candidate': {'answer': 'private new draft'}}}
        cleaned = namespace['without_comment_text'](artifact)
        self.assertEqual(cleaned['verification']['status'], 'failed')
        self.assertEqual(cleaned['verification']['released_candidate_id'], 'old')
        self.assertEqual(cleaned['made']['completed_reviews'], 1)
        self.assertNotIn('private source', str(cleaned))
        self.assertNotIn('private new draft', str(cleaned))


    def test_export_does_not_invent_dataset_origin(self):
        with TemporaryDirectory() as directory:
            files = VisualizerAgent.export(plan(), evidence(), SCOPE, directory)
            self.assertTrue(files)
            for exported in files:
                self.assertNotIn('synthetic data', Path(exported['svg']).read_text(encoding='utf-8'))
                self.assertNotIn('synthetic', json.loads(Path(exported['metadata']).read_text(encoding='utf-8')))


if __name__ == '__main__':
    unittest.main()
