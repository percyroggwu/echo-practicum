"""ensure_work_requests unpacks OP_work_requests.csv from its .gz. Temp files only."""

import gzip
from pathlib import Path
import tempfile
import unittest

import import_data

BODY = b'Work_Request_ID\nWR1\n'


class UnpackWorkRequests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.csv = self.folder / 'OP_work_requests.csv'

    def pack(self):
        (self.folder / 'OP_work_requests.csv.gz').write_bytes(gzip.compress(BODY))

    def test_missing_csv_is_unpacked(self):
        self.pack()
        import_data.ensure_work_requests(self.folder)
        self.assertEqual(self.csv.read_bytes(), BODY)
        self.assertFalse((self.folder / 'OP_work_requests.csv.part').exists())

    def test_lfs_pointer_is_replaced(self):
        self.pack()
        self.csv.write_bytes(b'version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n')
        import_data.ensure_work_requests(self.folder)
        self.assertEqual(self.csv.read_bytes(), BODY)

    def test_real_csv_is_left_alone(self):
        self.pack()
        self.csv.write_bytes(b'mine\n')
        import_data.ensure_work_requests(self.folder)
        self.assertEqual(self.csv.read_bytes(), b'mine\n')

    def test_nothing_to_unpack_names_the_file(self):
        with self.assertRaisesRegex(ValueError, 'OP_work_requests.csv.gz'):
            import_data.ensure_work_requests(self.folder)


if __name__ == '__main__':
    unittest.main()
