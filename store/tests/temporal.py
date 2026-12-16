"""Independent historical search checks. Run python3 tests/temporal.py /path/to/brane-store.

Uses a fresh temporary folder under BRANE_TEST_TMPDIR (or the system default).
No archive, Python package or network connection is required.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import random
import subprocess
from tempfile import TemporaryDirectory
from typing import NamedTuple
import zlib

SEED = 0x4252414E45
MIB = 1 << 20


def check(actual, expected, context):
    if actual != expected:
        raise AssertionError(f'{context}\nexpected {expected!r}\nreceived {actual!r}')


class Note(NamedTuple):
    body: str
    tags: tuple


def note(number, edition):
    # Tags are fixture data, not parsed back out of the Markdown. Deliberately
    # give the engine both YAML and inline tags, plus a decoy in inline code.
    n = number + edition
    state = ('State/Open', 'State/Closed', 'State/Held')[n % 3]
    zone = ('Zone/East', 'Zone/West')[n % 2]
    color = ('Color/Red', 'Color/Amber', 'Color/Blue', 'Color/Violet')[n % 4]
    word = ('beacon', 'ridge', 'island', 'beacon', 'quay')[n % 5]
    extra = ('Café', 'İzmir', '東京')[n % 3]
    bom = '\ufeff' if number % 7 == 0 else ''
    body = (f'{bom}---\r\ntags: [{state}, {zone}]\r\naliases: [Alias{edition}-{number}]\r\n'
            f'---\r\nEntry {number} {word} {extra} #{color}\r\n\r\n`#ignored`\r\n')
    return Note(body, tuple(tag.lower() for tag in (state, zone, color)))


def timeline(run, root):
    """Drive real file operations. Model IDs independently by first import order."""
    vault = root / 'vault'
    active, ids, snapshots = {}, {}, []
    rng = random.Random(SEED)

    def put(path, item):
        dest = vault / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(item.body.encode('utf-8'))
        active[path] = item

    def remove(path):
        (vault / path).unlink()
        del active[path]

    def rename(old, new):
        dest = vault / new
        dest.parent.mkdir(parents=True, exist_ok=True)
        check(dest.exists(), False, f'rename collision {new}')
        (vault / old).rename(dest)
        active[new] = active.pop(old)

    def commit():
        for path in sorted(active):
            if path not in ids:
                ids[path] = len(ids) + 1
        snapshots.append(active.copy())
        result = run('import', 'history.db', 'vault')
        check(result['revision'], len(snapshots), 'import revision')

    folders = ('Archive', 'Beta', 'zeta', '東京')
    paths = [f'{folders[i % 4]}/{i:03}-{"Beacon" if i % 6 == 0 else "Guide"}.md'
             for i in range(96)]
    order = list(range(len(paths)))
    rng.shuffle(order)
    for i in order:
        put(paths[i], note(i, 0))
    commit()

    edits = order[:10]
    dead, back, moved, moved_again = order[10:14]
    for i in edits:
        put(paths[i], note(i, 1))
    remove(paths[dead])
    remove(paths[back])
    rename(paths[moved], 'Moved/Former.md')
    rename(paths[moved_again], 'Moved/Beacon later.md')
    put('00/Late.md', note(200, 1))
    commit()

    put(paths[back], note(back, 2))
    put(paths[edits[0]], note(edits[0], 0))  # revert to an earlier exact body
    put('Moved/Former.md', note(moved, 2))
    put('00/Late.md', Note('', ()))
    for i in order[14:22]:
        put(paths[i], note(i, 2))
    commit()

    rename('Moved/Beacon later.md', paths[moved_again])
    rename('Moved/Former.md', '00/Beacon former.md')
    remove(paths[back])
    put(paths[moved], note(moved, 3))
    put('Archive/Latest.md', note(201, 3))
    for i in order[22:30]:
        put(paths[i], note(i, 3))
    commit()

    put(paths[back], note(back, 4))
    remove('00/Late.md')
    for i in edits[1:5] + order[30:35]:
        put(paths[i], note(i, 4))
    commit()
    check(run('verify', 'history.db')['verified'], True, 'fixture integrity')
    return ids, snapshots


def oracle(ids, active, query):
    """Match only the documented search grammar using the generated source data."""
    lower = query.lower()
    terms = lower.split()
    rows = []
    for path, item in active.items():
        folded = path.lower()
        text = item.body.lstrip('\ufeff').lower()
        for term in terms:
            if term.startswith('#'):
                matched = any(tag.startswith(term[1:]) for tag in item.tags)
            elif term.startswith('path:'):
                matched = term[5:] in folded
            else:
                matched = term in folded or term in text
            if not matched:
                break
        else:
            rows.append({'id': ids[path], 'path': path})
    return sorted(rows, key=lambda hit: (lower not in hit['path'].lower(), hit['path']))


def compare(run, database, rev, query, limit, offset, rows, method):
    """Check every field independently, then compare the two pages directly."""
    expected = dict(revision=rev, offset=offset, hits=rows[offset:offset + limit],
                    more=len(rows) > offset + limit)
    args = ('search-at', database, str(rev), query, str(limit), str(offset))
    plain = run(*args)
    indexed = run(*args, '--indexed')
    baseline = 'current-index' if method == 'current-index' else 'historical-scan'
    check(plain, dict(expected, method=baseline), args)
    check(indexed, dict(expected, method=method), (*args, '--indexed'))
    check(dict(plain, method=method), indexed, f'page parity {args!r}')


def sample_pages(run, root):
    ids, states = timeline(run, root)
    db = root / 'history.db'
    before = hashlib.sha256(db.read_bytes()).digest()
    rng = random.Random(SEED + 1)
    pairs = 0
    fixed = ('', '   ', '#', 'path:', 'beacon', 'ALIAS0-', 'alias4-', 'Café', 'İZMiR',
             'path:東京', 'path:Archive #state/op', 'path:beta #zone/east', '#color/r',
             '#State/Closed #ZONE/w', '#ignored', 'path:Moved', 'path:00/', 'path:latest',
             'path:former', 'path:beacon Beacon', 'never-a-match', '--indexed')
    for rev, active in enumerate(states, 1):
        mode = 'current-index' if rev == len(states) else 'historical-overlay'
        for query in fixed:
            hits = oracle(ids, active, query)
            compare(run, db.name, rev, query, 1000, 0, hits, mode)
            pairs += 1
        # Cross the boundary from higher-ranked path hits to body-only hits,
        # then cross both the last full page and the end of the result set.
        for query in ('', 'beacon'):
            hits = oracle(ids, active, query)
            boundary = sum(query in h['path'].lower() for h in hits)
            for offset in sorted({0, 1, max(0, boundary - 1), boundary, 40,
                                  max(0, len(hits) - 2), len(hits), len(hits) + 1}):
                compare(run, db.name, rev, query, 3, offset, hits, mode)
                pairs += 1
        for _ in range(16):
            parts = [rng.choice(('', 'beacon', 'Entry', 'alias0-', 'café')),
                     rng.choice(('', 'path:Archive', 'path:guide', 'path:東京', 'path:')),
                     rng.choice(('', '#state/', '#zone', '#color/a', '#state/o'))]
            rng.shuffle(parts)
            query = ' '.join(p for p in parts if p)
            hits = oracle(ids, active, query)
            offset = rng.randrange(len(hits) + 2)
            compare(run, db.name, rev, query, rng.choice((1, 2, 5, 13, 40)), offset, hits, mode)
            pairs += 1
    check(hashlib.sha256(db.read_bytes()).digest(), before, 'read-only search')
    print(f'PASS {pairs} paired pages against independent results over {len(states)} revisions '
          f'and {len(ids)} path IDs (seed {SEED})')


def check_byte_limit(run, root):
    # Restore a short current edition so this exercises the historical byte
    # budget without building an 8 MiB FTS index. All three older bodies are
    # complete and below the per-note 4 MiB limit, with multibyte filler.
    paths = ('A.md', 'B.md', 'C.md')
    rows = [{'id': i, 'path': path} for i, path in enumerate(paths, 1)]

    def prior(size):
        prefix = 'prior-marker '
        count, rest = divmod(size - len(prefix), len('東'.encode('utf-8')))
        text = prefix + '東' * count + '.' * rest
        check(len(text.encode('utf-8')), size, 'historical body bytes')
        return text

    def line(record):
        return (json.dumps(record, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8')

    with (root / 'limit.jsonl').open('xb') as out:
        header = line({'format': 'brane.markdown.v1'})
        out.write(header)
        crc = zlib.crc32(header)
        events = 0

        def append(rev, number, body):
            nonlocal crc, events
            data = line(dict(revision=rev, observed=1700000000 + rev, id=number,
                             path=paths[number - 1], body=body))
            out.write(data)
            crc = zlib.crc32(data, crc)
            events += 1

        append(1, 1, prior(3 * MIB))
        append(1, 2, prior(3 * MIB))
        append(1, 3, prior(2 * MIB) + 'x')  # 8 MiB plus one byte across three notes
        append(2, 3, prior(2 * MIB))        # exactly 8 MiB across those same notes
        for i in range(1, 4):
            append(3, i, 'current edition')
        out.write(line(dict(events=events, crc32=f'{crc:08x}')))

    result = run('restore', 'limit.db', 'limit.jsonl')
    check(result['verified'], True, 'historical limit archive')
    check(result['events'], 7, 'observation count')
    compare(run, 'limit.db', 1, 'prior-marker', 3, 0, rows, 'historical-scan')
    compare(run, 'limit.db', 2, 'prior-marker', 3, 0, rows, 'historical-overlay')
    compare(run, 'limit.db', 3, 'prior-marker', 3, 0, [], 'current-index')
    print('PASS three UTF-8 notes, 8,388,608 prior bytes use the overlay and '
          '8,388,609 use the independent scan')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path)
    binary = parser.parse_args().binary.resolve(strict=True)
    with TemporaryDirectory(prefix='brane-temporal-', dir=os.environ.get('BRANE_TEST_TMPDIR')) as tmp:
        root = Path(tmp)

        def run(*args):
            result = subprocess.run([binary, *args], cwd=root, capture_output=True, timeout=30)
            if result.returncode:
                raise RuntimeError(f'{args!r} exited {result.returncode}: '
                                   f'{result.stderr.decode("utf-8", errors="replace")[:400]}')
            return json.loads(result.stdout)

        sample_pages(run, root)
        check_byte_limit(run, root)


if __name__ == '__main__':
    main()
