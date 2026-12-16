"""Reference reader for Brane markdown.v1. Uses the Python standard library only.

Read a complete snapshot before printing anything. Never execute note content or
use an archived key as a filesystem path. --path emits the exact text as JSON.
"""
import argparse
import hashlib
import json
import sys
import zlib
from pathlib import Path

MAGIC = b'{"format":"brane.markdown.v1"}\n'
NOTE_LIMIT = 4 * 1024 * 1024
LINE_LIMIT = 6 * (NOTE_LIMIT + 4096) + 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_keys(pairs):
    record = dict(pairs)
    require(len(record) == len(pairs), 'Duplicate key')
    return record


def read_archive(file, path=None, revision=None):
    digest = hashlib.sha256()
    source = file.read(len(MAGIC))
    require(source == MAGIC, 'Not a Brane markdown.v1 snapshot')
    digest.update(source)
    crc = zlib.crc32(source)
    previous = version = observed = count = 0
    names, ids, bodies = {}, {}, {}
    selection = None
    while True:
        line = file.readline(LINE_LIMIT + 1)
        require(len(line) <= LINE_LIMIT and line.endswith(b'\n'), 'Incomplete or oversized line')
        digest.update(line)
        row = json.loads(line.decode('utf-8'), object_pairs_hook=unique_keys)
        require(type(row) is dict, 'Expected record')
        if set(row) == {'events', 'crc32'}:
            require(type(row['events']) is int and count > 0 and row['events'] == count,
                    'Wrong event count')
            require(row['crc32'] == format(crc, '08x'), 'Checksum mismatch')
            require(not file.read(1), 'Trailing bytes')
            break
        require(set(row) == {'id', 'revision', 'observed', 'path', 'body'}, 'Malformed event')
        require(all(type(row[k]) is int and 0 <= row[k] < 2**63
                    for k in ('id', 'revision', 'observed')), 'Unexpected integer')
        if row['revision'] == version + 1:
            version += 1
            observed = row['observed']
            previous = 0
        note, name, body = row['id'], row['path'], row['body']
        require(version > 0 and version == row['revision'] and previous < note
                and observed == row['observed'], 'Unexpected event ordering')
        require(type(name) is str and len(name.encode()) <= 4096 and
                all(s and not s.startswith('.') for s in name.split('/')) and
                not any(ord(c) < 32 or 127 <= ord(c) <= 159 or c in ':\\' for c in name)
                and name.lower().endswith('.md'), 'Invalid path')
        require(body is None or (type(body) is str and '\0' not in body
                                 and len(body.encode()) <= NOTE_LIMIT), 'Invalid body')
        if note not in names:
            require(note == len(names) + 1 and name not in ids and body is not None,
                    'Invalid new identity')
            names[note] = name
            ids[name] = note
        fingerprint = None if body is None else hashlib.sha256(body.encode()).digest()
        require(names[note] == name and bodies.get(note) != fingerprint, 'Invalid change')
        bodies[note] = fingerprint
        previous = note
        if path == name and (revision is None or version <= revision):
            selection = row
        count += 1
        crc = zlib.crc32(line, crc)
    if revision is not None:
        require(1 <= revision <= version, 'Unknown revision')
    if path is not None:
        require(selection is not None, 'Path not yet observed')
        return selection
    return dict(events=count, revision=version, paths=len(names),
                notes=sum(b is not None for b in bodies.values()), sha256=digest.hexdigest())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('--path')
    parser.add_argument('--revision', type=int)
    args = parser.parse_args()
    if args.revision is not None and not args.path:
        parser.error('--revision requires --path')
    with args.snapshot.open('rb') as source:
        report = read_archive(source, args.path, args.revision)
    print(json.dumps(report))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as exc:
        print(f'Cannot read snapshot: {exc}', file=sys.stderr)
        sys.exit(1)
