"""Independent byte preservation, malformed input and no-clobber checks."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pack_snapshot import convert
from read_snapshot import MAGIC


class Compression(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=os.environ.get('BRANE_TEST_TMPDIR'))
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.raw = self.base / 'private.jsonl'
        self.gz = self.base / 'packed.gz'
        self.copy = self.base / 'copy.jsonl'
        raw = MAGIC
        for n, body in enumerate(['\ufeffcafé\r\n[[A]]', 'new text', None, 'again\n'], 1):
            raw += json.dumps(dict(revision=n, observed=9, id=1, path='Å.md', body=body),
                              ensure_ascii=False).encode('utf8') + b'\n'
        self.bytes = raw + json.dumps(dict(events=4, crc32=f'{zlib.crc32(raw):08x}')).encode() + b'\n'
        self.raw.write_bytes(self.bytes)
        self.digest = hashlib.sha256(self.bytes).hexdigest()

    def test_round_trip(self):
        info = convert('pack', self.raw, self.gz, len(self.bytes))
        self.assertEqual(info['events'], 4)
        self.assertEqual(info['sha256'], self.digest)
        self.assertEqual(info['gzip_bytes'], self.gz.stat().st_size)
        self.assertEqual(info['raw_bytes'], len(self.bytes))
        self.assertEqual(gzip.decompress(self.gz.read_bytes()), self.bytes)
        self.assertNotIn(b'private.jsonl', self.gz.read_bytes())
        self.assertEqual(convert('unpack', self.gz, self.copy, expected=self.digest), info)
        self.assertEqual(self.copy.read_bytes(), self.bytes)
        other = self.base / 'other.gz'
        convert('pack', self.copy, other)
        self.assertEqual(other.read_bytes(), self.gz.read_bytes())
        if os.name == 'posix':
            for item in (self.gz, self.copy):
                self.assertEqual(item.stat().st_mode & 0o077, 0)

    def test_reject_and_cleanup(self):
        bad_crc = self.bytes.replace(b'new text', b'old text')
        for data in [gzip.compress(bad_crc), gzip.compress(self.bytes)[:-7],
                     gzip.compress(self.bytes) + gzip.compress(b'additional')]:
            self.gz.write_bytes(data)
            with self.assertRaises((OSError, EOFError, ValueError, zlib.error)):
                convert('unpack', self.gz, self.copy)
            self.assertFalse(self.copy.exists())
            self.assertFalse(list(self.base.glob('.partial-*')))
        self.gz.write_bytes(gzip.compress(self.bytes))
        for mode, source in [('pack',self.raw), ('unpack',self.gz)]:
            for options in [{'expected':'0'*64}, {'limit':len(self.bytes)-1}]:
                with self.assertRaises(ValueError):
                    convert(mode, source, self.copy, **options)
                self.assertFalse(self.copy.exists())

    def test_preserve_existing(self):
        self.gz.write_bytes(b'keep me')
        with self.assertRaises(FileExistsError):
            convert('pack',self.raw,self.gz)
        self.assertEqual(self.gz.read_bytes(),b'keep me')
        if os.name == 'posix':
            self.copy.symlink_to(self.base/'missing')
            with self.assertRaises(FileExistsError):
                convert('pack', self.raw, self.copy)
            self.assertFalse((self.base/'missing').exists())


if __name__ == '__main__':
    unittest.main()
