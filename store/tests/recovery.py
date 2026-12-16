"""Destructive fault injection confined to newly generated temporary test data."""
from contextlib import closing
from io import BytesIO
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from read_snapshot import MAGIC, read_archive  # noqa: E402


def pack(events):
    raw = MAGIC + b''.join(json.dumps(e).encode() + b'\n' for e in events)
    end = dict(events=len(events), crc32=f'{zlib.crc32(raw):08x}')
    return raw + json.dumps(end).encode() + b'\n'


def check(binary, scratch):
    def cmd(*args, ok=True):
        result = subprocess.run([binary, *args], cwd=scratch, capture_output=True, timeout=30)
        if ok:
            assert result.returncode == 0, (args, result.stderr)
            return json.loads(result.stdout)
        assert result.returncode == 1 and not result.stdout, (args, result.returncode, result.stdout)

    folder = scratch / 'fixtures'
    folder.mkdir()
    current = scratch / 'test.db'
    before = scratch / 'before.jsonl'
    after = scratch / 'after.jsonl'
    (folder / 'Alpha.md').write_text('[[Omega]] published 1911')
    (folder / 'Omega.md').write_text('old edition')
    cmd('import', current, folder)
    if os.name == 'posix':
        cmd('show', current, b'bad-\xff.md', ok=False)
    (folder / 'Alpha.md').write_text('[[Omega]] revised 1912')
    cmd('refresh', current, 'Alpha.md')
    cmd('export', current, before)
    snapshot = before.read_bytes()
    assert read_archive(BytesIO(snapshot), 'Alpha.md', 1)['body'].endswith('1911')
    assert read_archive(BytesIO(snapshot), 'Alpha.md', 2)['body'].endswith('1912')
    assert read_archive(BytesIO(snapshot))['events'] == 3
    first = dict(revision=1, observed=1, path='Alpha.md', body='old', id=1)
    later = dict(first, revision=2, body='next')
    invalid = [[], [dict(first, body=None)], [dict(first, id=2)], [dict(first, revision=0)],
               [first, first], [first, dict(later, body='old')], [first, dict(later, path='renamed.md')],
               [first, dict(later, revision=3)], [first, dict(later, id=2)],
               [first, dict(later, observed=-1)], [dict(first, extra='unrecognized')],
               [dict(first, body='nul\0content')], [first, dict(later, body=None),
                                                     dict(later, revision=3, body=None)],
               [first, {k: v for k, v in later.items() if k != 'body'}],
               [first, dict(first, id=2, path='Beta.md', observed=2)]]
    for name in ('/absolute.md', '../parent.md', 'a//b.md', 'a/./b.md', 'hidden/.dot.md',
                 'X:/win.md', 'a\\..\\b.md', 'bad\0.md', 'x\n.md', 'file.exe'):
        invalid.extend([[dict(first, path=name)], [first, dict(later, body=None, path=name)]])
    invalid.append([[first[k] for k in ('revision','observed','id','path','body')]])
    # Even with a valid CRC, arrays cannot be used as positional records.
    payloads = [pack(events) for events in invalid]
    ordinary, trailer = pack([first]).rsplit(b'\n', 2)[:2]
    payloads.append(ordinary + b'\n' + json.dumps(list(json.loads(trailer).values())).encode() + b'\n')
    for bad in payloads:
        try:
            read_archive(BytesIO(bad))
        except ValueError:
            pass
        else:
            raise AssertionError('Independent reader accepted malformed history')
        (scratch / 'bad.jsonl').write_bytes(bad)
        cmd('restore', 'denied.db', 'bad.jsonl', ok=False)
        assert not (scratch / 'denied.db').exists()
    print(f'PASS {len(payloads)} valid-checksum malformed archives rejected by both readers')

    def damage(sql):
        with closing(sqlite3.connect(current)) as conn:
            conn.executescript(sql)
            conn.commit()
    damage("UPDATE link_keys SET literal=1-literal;")
    cmd('verify', current, ok=False)
    cmd('rebuild', current)
    damage("INSERT INTO link_keys VALUES(0,'ghost',1,0);")
    cmd('verify', current, ok=False)
    cmd('rebuild', current)
    damage("UPDATE edges SET quote='bad reference';")
    cmd('verify', current, ok=False)
    cmd('rebuild', current)
    assert cmd('trace', current, 'Alpha.md', 'Omega.md')['hops'][0]['quote'].endswith('1912')
    damage('DELETE FROM docs WHERE id=2;')
    cmd('import', current, folder, ok=False)
    cmd('verify', current, ok=False)
    cmd('rebuild', current)
    damage('DROP TABLE tags; DROP TABLE edges; DROP TABLE docs;')
    cmd('verify', current, ok=False)
    # Past search must use only the authoritative revision, not the lost cache.
    assert cmd('search-at', current, '1', '1911')['hits'] == [{'id': 1, 'path': 'Alpha.md'}]
    assert cmd('search-at', current, '1', '1911', '--indexed')['method'] == 'historical-scan'
    cmd('search-at', current, '2', '1912', ok=False)
    cmd('export', current, after)
    assert after.read_bytes() == snapshot
    cmd('rebuild', current)
    assert cmd('verify', current)['events'] == 3
    print('PASS stale edge and missing index detected, rebuilt and exported byte-identically')

    # Independent damage cases. A very old event can disappear without
    # changing current search results or breaking the CRCs of surviving rows.
    for sequence in ('red', 'green'):
        db = scratch / f'{sequence}.db'
        records = [
            dict(first, body='red'), dict(first, id=2, path='Beta.md', body='black'),
            dict(later, body='blue'), dict(later, id=2, path='Beta.md', body='grey'),
            dict(later, revision=3, body=sequence)]
        (scratch / 'history.jsonl').write_bytes(pack(records))
        cmd('restore', db, 'history.jsonl')
        with closing(sqlite3.connect(db)) as conn:
            conn.execute("DELETE FROM events WHERE rev=2 AND id=1")
            conn.commit()
        assert cmd('search-at', db, '1', 'red')['hits'] == [{'id': 1, 'path': 'Alpha.md'}]
        cmd('search-at', db, '2', 'red', ok=False)
        # The live index may never mask an incomplete or altered suffix.
        cmd('search-at', db, '1', 'red', '--indexed', ok=False)
        cmd('search-at', db, '2', 'red', '--indexed', ok=False)
        cmd('verify', db, ok=False)
        cmd('export', db, 'gap.jsonl', ok=False)
        assert not (scratch / 'gap.jsonl').exists()
        if sequence == 'red':
            with closing(sqlite3.connect(db)) as conn:
                conn.execute("UPDATE revisions SET members=1 WHERE rev=2")
                conn.commit()
            cmd('verify', db, ok=False)
            cmd('export', db, 'repeat.jsonl', ok=False)
            assert not (scratch / 'repeat.jsonl').exists()
    print('PASS missing middle observations rejected, including repeated body with adjusted member count')

    # A deleted parent row must not make old observations disappear from search.
    orphan = scratch / 'orphan.db'
    cmd('restore', orphan, before)
    with closing(sqlite3.connect(orphan)) as conn:
        conn.execute('PRAGMA foreign_keys=OFF')
        conn.execute('DELETE FROM notes WHERE id=2')
        conn.commit()
    cmd('search-at', orphan, '1', '', ok=False)
    cmd('search-at', orphan, '1', '', '--indexed', ok=False)

    # Keep one ID and vary the number of subsequent observations. The cap is
    # inclusive and a large interval must give exactly the independent page.
    stream = [dict(first, revision=i, body=f'edition {i}') for i in range(1, 515)]
    (scratch / 'editions.jsonl').write_bytes(pack(stream))
    editions = scratch / 'editions.db'
    cmd('restore', editions, 'editions.jsonl')
    for rev, method in [('2', 'historical-overlay'), ('1', 'historical-scan')]:
        expected = cmd('search-at', editions, rev, 'edition')
        assert cmd('search-at', editions, rev, 'edition', '--indexed') == dict(expected, method=method)
    with closing(sqlite3.connect(editions)) as conn:
        # The total member count is unchanged, but two per-revision counts are wrong.
        conn.executescript('UPDATE revisions SET members=0 WHERE rev=3;'
                           'UPDATE revisions SET members=2 WHERE rev=4;')
    cmd('search-at', editions, '2', 'edition', '--indexed', ok=False)
    print('PASS orphan, recent membership mismatch and 512/513 event search boundary')

    race = scratch / 'race.db'
    contenders = [subprocess.Popen([binary, 'restore', race, before], cwd=scratch,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                  for _ in range(2)]
    assert sorted([c.wait(timeout=10) for c in contenders]) == [0, 1]
    assert race.stat().st_nlink == 1
    assert cmd('verify', race)['events'] == 3
    with closing(sqlite3.connect(race)) as conn:
        conn.execute('UPDATE revisions SET rev=9007199254740992 WHERE rev=2')
        conn.commit()
    cmd('neighborhood', race, 'Alpha.md', ok=False)
    print('PASS no-replace publication race and JS-unsafe revision check')

    # Expand the committed dataset so a rewrite must spill pages to the rollback journal.
    for i in range(512):
        (folder / f'page-{i}.md').write_text(f'[[Alpha]]\n{i} ' + 'old-data ' * 1200)
    cmd('import', current, folder)
    safe = cmd('verify', current)
    cmd('export', current, 'committed.jsonl')
    for i in range(512):
        (folder / f'page-{i}.md').write_text(f'[[Omega]]\n{i} ' + 'new-data ' * 1200)
    child = subprocess.Popen([binary, 'import', current, folder], cwd=scratch,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    journal = Path(str(current) + '-journal')
    deadline = time.monotonic() + 20
    try:
        while child.poll() is None and time.monotonic() < deadline:
            try:
                if journal.stat().st_size > 512 * 1024:
                    child.kill()
                    break
            except FileNotFoundError:
                pass
            time.sleep(.001)
        child.wait(timeout=5)
        assert child.returncode < 0, 'Did not interrupt the process while its journal was open'
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()
    assert cmd('verify', current) == safe
    cmd('export', current, 'replayed.jsonl')
    assert (scratch / 'replayed.jsonl').read_bytes() == (scratch / 'committed.jsonl').read_bytes()
    assert cmd('import', current, folder)['updated'] == 512
    assert cmd('verify', current)['revision'] == safe['revision'] + 1
    print('PASS interrupted live import restored prior committed bytes, retry applied exactly once')

    # Retain a path whose relationship changes across a tombstone. Kill a
    # separate restore process only after its own staging file contains data.
    plan = folder / 'Plan.md'
    plan.write_text('earlier [[Alpha]] #before')
    (folder / 'Start.md').write_text('connect via [[Plan]]')
    then = cmd('import', current, folder)['revision']
    plan.unlink()
    removed = cmd('import', current, folder)['revision']
    plan.write_text('later [[Omega]] #after')
    latest = cmd('import', current, folder)['revision']
    cmd('export', current, 'timeline.jsonl')
    source = scratch / 'timeline.jsonl'
    dest = scratch / 'resumed.db'
    child = subprocess.Popen([binary, 'restore', dest, source], cwd=scratch,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.monotonic() + 12
    try:
        while child.poll() is None and time.monotonic() < deadline:
            files = list(scratch.glob(f'.brane-{child.pid}-*'))
            try:
                if any(f.stat().st_size > 65536 for f in files if not f.name.endswith('-journal')):
                    child.kill()
                    break
            except FileNotFoundError:
                pass
            time.sleep(.001)
        child.wait(timeout=5)
        assert child.returncode < 0, 'Restore finished before the intended interruption'
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()
    assert not dest.exists()
    if os.name == 'posix':
        assert all(f.stat().st_mode & 0o077 == 0 for f in scratch.glob(f'.brane-{child.pid}-*'))
    assert cmd('restore', dest, source)['verified']
    assert cmd('verify', dest)['revision'] == latest
    assert cmd('show', dest, 'Plan.md', str(removed))['body'] is None
    assert [h['path'] for h in cmd('search-at', dest, str(then), '#before')['hits']] == ['Plan.md']
    assert cmd('search-at', dest, str(removed), 'path:Plan.md')['hits'] == []
    assert cmd('search-at', dest, str(then), '#after')['hits'] == []
    earlier = cmd('trace', dest, 'Start.md', 'Alpha.md', str(then))
    assert [h['to'] for h in earlier['hops']] == ['Plan.md', 'Alpha.md']
    later = cmd('trace', dest, 'Start.md', 'Omega.md')
    assert [h['to'] for h in later['hops']] == ['Plan.md', 'Omega.md']
    assert cmd('trace', dest, 'Start.md', 'Alpha.md', str(then), '--indexed')['hops'] == earlier['hops']
    assert [h['path'] for h in cmd('search', dest, '#after')['hits']] == ['Plan.md']
    assert cmd('search', dest, '#before')['hits'] == []
    cmd('export', dest, 'roundtrip.jsonl')
    assert (scratch / 'roundtrip.jsonl').read_bytes() == source.read_bytes()
    print('PASS interrupted restore kept destination absent, retry recovered old, deleted and revived links')

    # Even a tombstone beyond the requested page must pass its event seal.
    with closing(sqlite3.connect(dest)) as conn:
        conn.execute("UPDATE events SET crc=crc+1 WHERE rev=? AND body IS NULL", (removed,))
        conn.commit()
    cmd('search-at', dest, str(removed), '', '1', '0', ok=False)
    cmd('search-at', dest, str(removed), '', '1', '0', '--indexed', ok=False)
    with closing(sqlite3.connect(dest)) as conn:
        conn.execute("DELETE FROM revisions WHERE rev=?", (then,))
        conn.commit()
    cmd('search-at', dest, str(then), '', ok=False)
    cmd('search-at', dest, str(then), '', '--indexed', ok=False)
    print('PASS historical search detected a damaged tombstone and missing revision')

    damage("UPDATE events SET body='stale earlier record' WHERE rev=1 AND id=1;")
    cmd('verify', current, ok=False)
    cmd('show', current, 'Alpha.md', '1', ok=False)
    cmd('trace', current, 'Alpha.md', 'Omega.md', '1', ok=False)
    cmd('search-at', current, '1', 'no hits', ok=False)
    cmd('search-at', current, '1', 'no hits', '--indexed', ok=False)
    cmd('export', current, 'unsafe.jsonl', ok=False)
    assert not (scratch / 'unsafe.jsonl').exists()
    cmd('restore', 'clean.db', before)
    assert cmd('verify', 'clean.db')['events'] == 3
    print('PASS earlier record damage detected and clean snapshot recovered')


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Run without -O for assertions')
    with TemporaryDirectory(prefix='brane-recovery-', dir=os.environ.get('BRANE_TEST_TMPDIR')) as tmp:
        check(Path(sys.argv[1]).resolve(strict=True), Path(tmp))
