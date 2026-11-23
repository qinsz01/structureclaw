"""Display project titles must never become vendor filesystem paths."""
import importlib.util
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ADAPTER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ADAPTER))
spec = importlib.util.spec_from_file_location('project_path_driver', ADAPTER / 'yjk_driver.py')
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)


class StopConversion(BaseException):
    pass


class NativeProjectPaths(unittest.TestCase):
    def converted_filename(self, name):
        captured = []
        def convert(model, work_dir, filename, **kwargs):
            captured.append(filename)
            self.assertEqual(model['project']['name'], name)
            raise StopConversion()
        import json
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'model.json'
            path.write_text(json.dumps({'project': {'name': name}}))
            with patch.dict(sys.modules, {
                    'YJKAPI': SimpleNamespace(ControlConfig=object, YJKSControl=object),
                    'yjk_converter': SimpleNamespace(convert_v2_to_ydb=convert)}), \
                    patch.dict(driver.os.environ, {}, clear=False):
                with self.assertRaises(StopConversion):
                    driver._run(str(path), folder, '')
        return captured[0]

    def test_valid_title_with_path_separator_is_a_safe_native_basename(self):
        for title in ('frame / issue / space', r'frame\issue', '../frame', 'a:b',
                      'CON', 'nul', 'LPT1', 'trailing.', 'line\nbreak', 'x' * 200):
            with self.subTest(title=title):
                filename = self.converted_filename(title)
                self.assertNotRegex(filename, r'[<>:"/\\|?*\x00-\x1f]')
                self.assertLessEqual(len(filename.encode('utf8')), 84)
                self.assertNotIn(filename[:-4].upper(), ('CON', 'NUL', 'LPT1'))
                self.assertFalse(filename[:-4].endswith(('.', ' ')))
                self.assertEqual(self.converted_filename(title), filename)

    def test_existing_safe_project_names_keep_exact_native_filename(self):
        for name in ('frame_01', 'office space', '结构1'):
            self.assertEqual(self.converted_filename(name), name + '.ydb')

    def test_direct_exchange_rejects_invalid_filename_before_sdk_execution(self):
        from native_paths import validate_exchange_filename
        for filename in ('../frame.ydb', r'a\frame.ydb', 'C:frame.ydb',
                         'CON.ydb', 'NUL.ydb', 'folder/', 'frame.txt'):
            with self.subTest(filename=filename), self.assertRaisesRegex(ValueError, 'filename'):
                validate_exchange_filename(filename)
        self.assertIsNone(validate_exchange_filename('frame.ydb'))
