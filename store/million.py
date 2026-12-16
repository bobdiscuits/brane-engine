"""Measure a compact, sparse Brane snapshot on the native store.

Usage: python3 million.py /path/to/brane-store --size 1000000 --output fresh.json

One observed revision with 1% one-hop citations and a unique search token.
The other bodies are empty. This is a metadata capacity test, not a million
files, a dense graph, a corpus of full articles, or a browser benchmark.
A fresh CLI process runs for every sample. No cache eviction is attempted.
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
from tempfile import TemporaryDirectory
from time import perf_counter_ns
import zlib

SCRATCH = os.environ.get('BRANE_TEST_TMPDIR')
MARKER = 'cobaltmarkerunique'
TRIALS = 5


def require(ok, message):
    if not ok:
        raise ValueError(message)


def path_for(note):
    return f'M/{note:07d}.md'


def link_to(note):
    return f'[[M/{note:07d}]]'


def row(obj):
    return (json.dumps(obj, separators=(',', ':')) + '\n').encode('ascii')


def generate(file, size):
    links = body_bytes = 0
    header = row({'format': 'brane.markdown.v1'})
    checksum = zlib.crc32(header)
    sha = hashlib.sha256(header)
    with file.open('xb', buffering=1 << 20) as out:
        out.write(header)
        for i in range(1, size + 1):
            if i == size:
                body = MARKER
            elif i % 100 == 1:
                body = link_to(i + 1)
                links += 1
            else:
                body = ''
            body_bytes += len(body)  # ASCII only
            line = row({'revision': 1, 'observed': 1700000000, 'id': i,
                        'path': path_for(i), 'body': body})
            checksum = zlib.crc32(line, checksum)
            sha.update(line)
            out.write(line)
        receipt = {'events': size, 'crc32': f'{checksum:08x}'}
        trailer = row(receipt)
        sha.update(trailer)
        out.write(trailer)
    return {'notes': size, 'links': links, 'empty_bodies': size - links - 1,
            'body_bytes': body_bytes, 'snapshot_bytes': file.stat().st_size,
            'sha256': sha.hexdigest(), 'receipt': receipt}


def compare(original, restored):
    sha = hashlib.sha256()
    with original.open('rb') as a, restored.open('rb') as b:
        while True:
            chunk = a.read(1 << 20)
            require(chunk == b.read(1 << 20), 'Non-identical archive bytes')
            if not chunk:
                return sha.hexdigest()
            sha.update(chunk)


def elapsed(start):
    return round((perf_counter_ns() - start) / 1e6, 3)


def rss_mib(who):
    divisor = 1024 ** 2 if sys.platform == 'darwin' else 1024
    return round(resource.getrusage(who).ru_maxrss / divisor, 2)


def measure(binary, size, base, report):
    database = base / 'current.db'
    archive, copy = base / 'input.jsonl', base / 'output.jsonl'
    timings = report['timings']

    def stage(label):
        report['stage'] = label
        print(f'[{size} records] {label}', file=sys.stderr, flush=True)

    def call(*args):
        action, *rest = args
        start = perf_counter_ns()
        result = subprocess.run([binary, action, database, *rest], cwd=base,
                                capture_output=True, timeout=1800)
        millis = elapsed(start)
        if result.returncode:
            report['returncode'] = result.returncode
            print(result.stderr[:500].decode(errors='replace'), file=sys.stderr)
            raise ValueError(f'{action} failed')
        return json.loads(result.stdout), millis

    def once(label, *args):
        stage(label)
        value, millis = call(*args)
        timings[label] = {'ms': millis}
        return value

    def repeated(label, expected, *args):
        stage(label)
        samples = []
        for _ in range(1 + TRIALS):
            value, millis = call(*args)
            require(value == expected, f'Unexpected {label} response')
            samples.append(millis)
        timings[label] = {'first_ms': samples[0], 'samples_ms': samples[1:],
                          'median_ms': median(samples[1:])}
        report[label] = expected

    stage('generate')
    require(shutil.disk_usage(base).free >= (1 << 30) + 1024 * size,
            'Insufficient free space for the synthetic snapshot and database')
    report['binary_sha256'] = hashlib.sha256(binary.read_bytes()).hexdigest()
    start = perf_counter_ns()
    fixture = report['fixture'] = generate(archive, size)
    timings['generate'] = {'ms': elapsed(start)}
    expected = dict(revision=1, events=size, notes=size, paths=size,
                    edges=fixture['links'], missing=0, ambiguous=0, tags=0)
    restored = once('restore_verify', 'restore', archive)
    report['restore_peak_child_rss_mib'] = rss_mib(resource.RUSAGE_CHILDREN)
    report['db_bytes'] = database.stat().st_size
    require(restored.get('verified') is True, 'Restore did not verify')
    stats = report['stats'] = once('stats', 'stats')
    require(all(stats.get(k) == v == restored.get(k) for k, v in expected.items()),
            'Unexpected store counts')
    repeated('search_rare', {'hits': [{'id': size, 'path': path_for(size)}],
                              'more': False, 'offset': 0}, 'search', MARKER)
    # Travel backwards through the first edge. The quote must come from
    # the source of the original link, rather than the start of the walk.
    a, b = path_for(1), path_for(2)
    hop = {'from': b, 'to': a, 'source': a, 'line': 1, 'quote': link_to(2)}
    repeated('trace_backlink', {'revision': 1, 'from': b, 'to': a,
                                'hops': [hop]}, 'trace', b, a)
    graph = once('neighborhood', 'neighborhood', b)
    require(graph['format'] == 'brane.map.v1' and graph['revision'] == 1
            and graph['root'] == 2 and graph['truncated'] is False
            and sorted(graph['nodes'], key=lambda n: n['id']) ==
            [{'id': 1, 'path': a}, {'id': 2, 'path': b}]
            and graph['edges'] == [{'from': 1, 'to': 2, 'line': 1}],
            'Unexpected graph neighborhood')
    report['receipt'] = once('export', 'export', copy)
    require(report['receipt'] == fixture['receipt'], 'Receipt mismatch')
    stage('byte_compare')
    start = perf_counter_ns()
    report['export_sha256'] = compare(archive, copy)
    timings['byte_compare'] = {'ms': elapsed(start)}
    require(report['export_sha256'] == fixture['sha256'], 'Snapshot changed')
    require(report['binary_sha256'] == hashlib.sha256(binary.read_bytes()).hexdigest(),
            'Binary changed while measuring')
    report['restore_byte_equal'] = True
    stage('complete')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path)
    parser.add_argument('--size', type=int, default=1_000_000)
    parser.add_argument('--output', type=Path, required=True, help='new JSON file')
    args = parser.parse_args()
    if not 100 <= args.size <= 1_000_000:
        parser.error('Expected 100..1000000 records')
    binary = args.binary.resolve(strict=True)
    if not binary.is_file() or not os.access(binary, os.X_OK):
        parser.error('Expected an executable brane-store file')
    report = {'ok': False, 'stage': 'setup', 'size': args.size, 'timings': {},
              'workload': 'single synthetic revision, mostly empty bodies, sparse disjoint pairs',
              'timing': 'CLI wall clock including process launch, no OS cache eviction',
              'trials_after_first': TRIALS, 'platform': sys.platform}
    start = perf_counter_ns()
    # Reserve a fresh output file first. Even a failed measurement leaves
    # a summary of its stage and all completed timings.
    with args.output.open('x', encoding='utf-8') as out:
        try:
            with TemporaryDirectory(prefix='brane-million-', dir=SCRATCH) as tmp:
                measure(binary, args.size, Path(tmp), report)
            report['ok'] = True
        except (ValueError, KeyError, OSError, subprocess.TimeoutExpired) as exc:
            report['error'] = type(exc).__name__
            print(f"Failed during {report['stage']}: {exc}", file=sys.stderr)
        finally:
            usage = resource.getrusage(resource.RUSAGE_CHILDREN)
            report.update(peak_child_rss_mib=rss_mib(resource.RUSAGE_CHILDREN),
                          harness_peak_rss_mib=rss_mib(resource.RUSAGE_SELF),
                          child_user_seconds=round(usage.ru_utime, 3),
                          child_system_seconds=round(usage.ru_stime, 3),
                          child_major_faults=usage.ru_majflt, total_ms=elapsed(start))
            json.dump(report, out, indent=2)
            out.write('\n')
            out.flush()
            os.fsync(out.fileno())
    return 0 if report['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
