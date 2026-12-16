"""Validate and gzip or recover a Brane Markdown snapshot. Uses the standard library.

pack_snapshot.py pack history.jsonl archive.jsonl.gz
pack_snapshot.py unpack archive.jsonl.gz copy.jsonl --expect-sha256 HEX

This is a portable copy of private data. It does not encrypt anything.
"""
import argparse
import gzip
import hashlib
import json
import os
import sys
import tempfile
import zlib
from contextlib import contextmanager
from pathlib import Path

from read_snapshot import read_archive


class BoundedCopy:
    """Copy precisely what the independent reader consumes, including newlines."""

    def __init__(self, source, sink, limit):
        self.source, self.sink = source, sink
        self.limit = limit
        self.size = 0

    def _take(self, fn, count):
        data = fn(min(count, self.limit - self.size + 1))
        self.size += len(data)
        if self.size > self.limit:
            raise ValueError('Snapshot exceeds the configured expanded byte limit')
        if self.sink is not None:
            self.sink.write(data)
        return data

    def read(self, count):
        return self._take(self.source.read, count)

    def readline(self, count):
        return self._take(self.source.readline, count)


@contextmanager
def fresh_file(path):
    """Stage in the same private directory and never replace an existing path."""
    if path.exists() or path.is_symlink():
        raise FileExistsError('Choose a new destination')
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, prefix='.partial-', delete=False)
    name = Path(tmp.name)
    try:
        with tmp:
            yield tmp
            tmp.flush()
            os.fsync(tmp.fileno())
        os.link(name, path)
    finally:
        name.unlink(missing_ok=True)


def convert(action, source, destination, limit=2**31, expected=None):
    if action not in {'pack', 'unpack'} or limit <= 0:
        raise ValueError('Invalid action or byte limit')
    if not source.is_file() or source.is_symlink():
        raise ValueError('Choose a regular snapshot file')
    if expected is not None and (len(expected) != 64 or
                                 not all(c in '0123456789abcdef' for c in expected)):
        raise ValueError('Expected 64 lowercase SHA-256 digits')
    with source.open('rb') as original, fresh_file(destination) as target:
        if action == 'pack':
            # No original path, filename or wall-clock timestamp in the gzip header.
            with gzip.GzipFile(filename='', mode='wb', fileobj=target, mtime=0, compresslevel=6) as compressed:
                raw = BoundedCopy(original, compressed, limit)
                info = read_archive(raw)
            target.seek(0)
            with gzip.GzipFile(fileobj=target, mode='rb') as check:
                verified = read_archive(BoundedCopy(check, None, limit))
            if verified != info:
                raise ValueError('Packed data verification failed')
            compressed_bytes = target.seek(0, os.SEEK_END)
        else:
            with gzip.GzipFile(fileobj=original, mode='rb') as compressed:
                raw = BoundedCopy(compressed, target, limit)
                info = read_archive(raw)
            compressed_bytes = original.tell()
            target.seek(0)
            reread = hashlib.sha256()
            for block in iter(lambda: target.read(1024*1024), b''):
                reread.update(block)
            if reread.hexdigest() != info['sha256']:
                raise ValueError('Expanded data verification failed')
        if expected is not None and expected != info['sha256']:
            raise ValueError('Uncompressed snapshot SHA-256 differs from the trusted digest')
        return dict(info, raw_bytes=raw.size, gzip_bytes=compressed_bytes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('pack', 'unpack'))
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--max-bytes', type=int, default=2**31,
                        help='maximum expanded snapshot bytes, default 2 GiB')
    parser.add_argument('--expect-sha256', help='trusted digest of the expanded JSONL file')
    args = parser.parse_args()
    try:
        result = convert(args.action, args.source, args.destination,
                         args.max_bytes, args.expect_sha256)
    except (EOFError, ValueError, OSError, RecursionError, zlib.error) as error:
        print(f'Cannot {args.action} snapshot ({type(error).__name__}): {error}', file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
