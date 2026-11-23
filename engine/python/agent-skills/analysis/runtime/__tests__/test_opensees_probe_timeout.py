"""A transient cold-start timeout must not disable a healthy native engine."""
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

RUNTIME = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(RUNTIME), str(RUNTIME.parents[2] / 'skill-shared/python')]
from registry import AnalysisEngineRegistry


class ProbeTimeout(unittest.TestCase):
    def test_cold_start_retries_once_then_caches_success(self):
        registry = AnalysisEngineRegistry('test', '1')
        success = subprocess.CompletedProcess([], 0, '{"available":true}', '')
        with patch('registry.subprocess.run', side_effect=[
                subprocess.TimeoutExpired('probe', 20), success]) as run:
            self.assertIsNone(registry._opensees_unavailable_reason())
            self.assertIsNone(registry._opensees_unavailable_reason())
        self.assertEqual([call.kwargs['timeout'] for call in run.call_args_list], [20, 60])

    def test_exhausted_timeouts_do_not_cache_unavailability(self):
        registry = AnalysisEngineRegistry('test', '1')
        with patch('registry.subprocess.run', side_effect=[
                subprocess.TimeoutExpired('probe', 20),
                subprocess.TimeoutExpired('probe', 60)]):
            self.assertIn('not established', registry._opensees_unavailable_reason())
        with patch('registry.subprocess.run', return_value=
                   subprocess.CompletedProcess([], 0, '{"available":true}', '')) as run:
            self.assertIsNone(registry._opensees_unavailable_reason())
        self.assertEqual(run.call_count, 1)

    def test_definitive_missing_module_is_not_retried(self):
        registry = AnalysisEngineRegistry('test', '1')
        with patch('registry.subprocess.run', return_value=subprocess.CompletedProcess(
                [], 1, '{"available":false,"reason":"missing native module"}', '')) as run:
            self.assertEqual(registry._opensees_unavailable_reason(), 'missing native module')
            self.assertEqual(registry._opensees_unavailable_reason(), 'missing native module')
        self.assertEqual(run.call_count, 1)
