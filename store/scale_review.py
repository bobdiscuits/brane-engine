"""Measure two-revision, mixed-size native journal restore, search and byte recovery.
Use a disposable local directory on AC power. At 5M allow substantial RAM and disk.
No individual source files, cache flush or simulated UI latency are implied.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import resource
import shutil
from statistics import median
import subprocess
import sys
import tempfile
import time
import zlib


def path(i):
    return f'Study/P{i:07}.md'


def body(i):
    if i == 1:
        return '# Shared index\n'
    if i == 2:
        return 'Original record\n'
    if i % 1000 == 0:
        return '# Long report\n' + 'A repeated observation of the fictional cause. ' * 180
    if i % 10 in (3, 4):
        return f'Report {i}\n[[Study/P0000001]]\n'
    if i % 10 == 5:
        return f'Pair {i}\n[[Study/P{i+1:07}]]\n'
    return f'Isolated {i}\n'


def generate(dest, count):
    checksum = 0
    total = 0
    with dest.open('xb', buffering=1024*1024) as f:
        def write(row):
            nonlocal checksum
            raw = (json.dumps(row, separators=(',', ':')) + '\n').encode()
            f.write(raw)
            checksum = zlib.crc32(raw, checksum)
        write(dict(format='brane.markdown.v1'))
        for i in range(1, count+1):
            text = body(i)
            total += len(text)
            write(dict(revision=1, observed=1700000000, id=i, path=path(i), body=text))
        write(dict(revision=2, observed=1700000001, id=2, path=path(2), body='sapphiremarker\n'))
        f.write(('{"events":%d,"crc32":"%08x"}\n' % (count+1, checksum)).encode())
    return total


def digest(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def run(binary, base, count, report):
    db, journal, copy = (base / n for n in ('study.db', 'study.jsonl', 'copy.jsonl'))
    report.update(size=count, binary=digest(binary), initial_free=shutil.disk_usage(base).free,
                  platform=sys.platform, fixture='two revisions, 20% hub, 10% pairs, 0.1% long, remainder short and disconnected')
    if report['initial_free'] < (4 << 30) + 4096*count:
        raise ValueError('Insufficient scratch disk space')

    def step(name, *args, repeat=1):
        print(count, name, flush=True)
        elapsed = []
        for _ in range(repeat):
            start = time.monotonic()
            proc = subprocess.run([binary, args[0], db, *args[1:]], cwd=base, capture_output=True, timeout=3600)
            elapsed.append(round((time.monotonic()-start)*1000, 3))
            if proc.returncode:
                raise ValueError(proc.stderr[:250])
            obj = json.loads(proc.stdout)
        report[name] = dict(first_ms=elapsed[0], samples_ms=elapsed, median_ms=median(elapsed))
        return obj

    print(count, 'generate', flush=True)
    report['initial_markdown_bytes'] = generate(journal, count)
    report['journal_bytes'] = journal.stat().st_size
    info = step('restore_verify', 'restore', journal)
    assert info['verified'] and info['notes'] == count and info['revision'] == 2
    assert info['edges'] == count*3//10 and info['missing'] == 0
    report['index_bytes'] = db.stat().st_size
    report['edges'] = info['edges']
    result = step('first_reopen_search', 'search', 'sapphiremarker')
    assert [h['path'] for h in result['hits']] == [path(2)]
    assert step('warm_search', 'search', 'sapphiremarker', repeat=5) == result
    assert not step('prior_search', 'search-at', '1', 'sapphiremarker', '--indexed')['hits']
    assert step('read_original', 'show', path(2), '1')['body'] == body(2)
    for label, to in [('first',4),('last',count-6),('disconnected',2),('other_component',5)]:
        result = step(label, 'trace', path(3), path(to))
        if to in (2, 5):
            assert result['hops'] is None
        else:
            assert [h['source'] for h in result['hops']] == [path(3), path(to)]
            assert all(h['line']==2 and h['quote']=='[[Study/P0000001]]' for h in result['hops'])
    step('export', 'export', copy)
    report['export_sha256'] = digest(copy)
    assert digest(journal) == report['export_sha256']
    report['byte_equal'] = True
    print(count, 'complete', flush=True)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Do not disable assertions')
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('binary', type=Path)
    ap.add_argument('count', type=int, choices=[100,1000,100000,1000000,5000000])
    ap.add_argument('output', type=Path)
    args = ap.parse_args()
    info = {'complete':False}
    with args.output.open('x') as result:
        try:
            with tempfile.TemporaryDirectory(dir=os.environ.get('BRANE_TEST_TMPDIR')) as d:
                run(args.binary.resolve(strict=True), Path(d).resolve(), args.count, info)
            info['complete'] = True
        finally:
            scale = 1024**2 if sys.platform == 'darwin' else 1024
            info['peak_child_mib'] = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss/scale
            json.dump(info, result, indent=2)
            result.write('\n')
