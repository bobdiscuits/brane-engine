"""Serial, counterbalanced local benchmark. Only pass trusted local builds.

python3 tests/paired-scale.py reference.html candidate.html output.jsonl
python3 tests/paired-scale.py --summarize output.jsonl
Results contain hashes, durations and machine health, never file paths or notes.
"""
import argparse
import hashlib
import json
import math
import os
import platform
import re
import shutil
import statistics
import subprocess
import sys
import time
from pathlib import Path

HARNESS = Path(__file__).with_name('scale-engine.cjs')


def system(*args):
    result = subprocess.run(args, text=True, capture_output=True, timeout=10)
    return result.stdout.strip() if not result.returncode else None


def health():
    status = {'unix': time.time(), 'load': list(os.getloadavg()) if hasattr(os, 'getloadavg') else [],
              'freeGiB': round(shutil.disk_usage('.').free / 2 ** 30, 1)}
    if sys.platform == 'darwin':
        power = system('pmset', '-g', 'batt') or ''
        charge = re.search(r'(\d+)%', power)
        status.update(ac='AC Power' in power and 'discharging' not in power,
                      charge=int(charge[1]) if charge else None, thermal=system('pmset', '-g', 'therm'),
                      swap=system('sysctl', '-n', 'vm.swapusage'))
    return status


def check(h, battery=False):
    on_battery = not h.get('ac', True)
    if h['freeGiB'] < 8 or (on_battery and (not battery or (h.get('charge') or 0) < 60)):
        raise RuntimeError('Check AC power and available disk space before testing')
    therm = h.get('thermal') or ''
    if any('CPU_Speed_Limit' in line and '100' not in line for line in therm.splitlines()):
        raise RuntimeError('CPU speed restriction reported during measurement')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def run(a):
    if not a.reference or not a.candidate or not a.output:
        raise SystemExit('Pass reference and candidate builds and a new results path')
    paths = {'A': Path(a.reference).resolve(), 'B': Path(a.candidate).resolve()}
    hashes = {k: sha(p) for k, p in paths.items()}
    probes = {}
    fixtures = {}
    output = Path(a.output)
    if not 1 <= a.pairs <= 20:
        raise ValueError('Require 1–20 pairs')
    with output.open('x', encoding='utf8') as log:
        for pair in range(1, a.pairs + 1):
            for size in a.sizes:
                for shape in a.shapes:
                    order = 'AB' if pair % 2 else 'BA'
                    if a.candidate_only:
                        order = 'B'
                    for variant in order:
                        key = (size, shape)
                        if sha(paths[variant]) != hashes[variant]:
                            raise RuntimeError('Build changed during test')
                        before = health()
                        check(before, a.battery)
                        raw = subprocess.check_output(
                            ['node', str(HARNESS), str(paths[variant]), str(size), shape],
                            timeout=420)
                        after = health()
                        result = json.loads(raw)
                        if (result['wasm'] != probes.setdefault(variant, result['wasm'])
                                or result['fixture'] != fixtures.setdefault(key, result['fixture'])
                                or (result['total'], result['shape']) != key):
                            raise RuntimeError('Engine or data mismatch')
                        result.update(pair=pair, order=order, variant=variant,
                                      sha256=hashes[variant], probe=sha(HARNESS),
                                      os=platform.system(), machine=platform.machine(),
                                      before=before, after=after)
                        log.write(json.dumps(result, separators=(',', ':')) + '\n')
                        log.flush()
                        os.fsync(log.fileno())
                        print(pair, shape, size, variant, f"{result['loadMs']:.1f} ms load",
                              f"{result['ms']['edit']['p95']:.3f} ms edit p95", flush=True)
                        check(after, a.battery)
                        if before.get('ac') != after.get('ac'):
                            raise RuntimeError('Power source changed during a measurement')


def stats(values):
    values = sorted(values)
    return dict(count=len(values), median=statistics.median(values),
                p95=values[math.ceil(len(values) * .95)-1], maximum=values[-1])


def summarize(path):
    groups = {}
    for line in Path(path).read_text().splitlines():
        row = json.loads(line)
        key = f"{row['shape']}-{row['total']}"
        groups.setdefault(key, {}).setdefault(row['variant'], []).append(row)
    if not groups:
        raise ValueError('No measurements')
    output = {}
    for key, variants in groups.items():
        out = output[key] = {}
        rows = [r for batch in variants.values() for r in batch]
        for prop in ['probe', 'fixture', 'bytes', 'node']:
            if len({r[prop] for r in rows}) != 1:
                raise ValueError(f'{prop} changed')
        pairs = max(r['pair'] for r in rows)
        missing = set('AB' if any(len(r['order']) > 1 for r in rows) else 'B') - variants.keys()
        if missing:
            raise ValueError('Unpaired results')
        for variant, batch in variants.items():
            if sorted(r['pair'] for r in batch) != list(range(1, pairs+1)):
                raise ValueError('Missing or repeated runs')
            if len({r['wasm'] for r in batch}) != 1:
                raise ValueError('Engine changed')
            o = out[variant] = {'runs': pairs, 'wasm': batch[0]['wasm'], 'bytes': batch[0]['bytes']}
            for prop in ['loadMs', 'afterLoadMiB', 'endMiB', 'processMaxRssKiB']:
                o[prop] = stats(r[prop] for r in batch)
            # Pooled tail values are descriptive. Use runs as the unit of replication.
            o['calls'] = {name: stats(v for r in batch for v in r['samples'][name])
                          for name in batch[0]['samples']}
            o['perRunMedians'] = {name: stats(r['ms'][name]['median'] for r in batch)
                                  for name in o['calls']}
            o['perRunP95'] = {name: stats(r['ms'][name]['p95'] for r in batch)
                              for name in o['calls']}
        if 'A' in variants:
            pairs_ab = list(zip(variants['A'], variants['B']))
            if any(x['pair'] != y['pair'] or x['order'] != y['order'] for x, y in pairs_ab):
                raise ValueError('Pair order mismatch')
            out['pairedMedianRatio'] = {'loadMs': statistics.median(
                x['loadMs']/y['loadMs'] for x, y in pairs_ab)}
            for name in out['A']['calls']:
                out['pairedMedianRatio'][name] = statistics.median(
                    x['ms'][name]['median']/y['ms'][name]['median'] for x, y in pairs_ab)
    return output


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    for name in ('reference', 'candidate', 'output'):
        ap.add_argument(name, nargs='?')
    ap.add_argument('--pairs', type=int, default=6)
    ap.add_argument('--sizes', type=int, nargs='+', default=[6100, 61000])
    ap.add_argument('--shapes', nargs='+', default=['sparse'])
    ap.add_argument('--candidate-only', action='store_true')
    ap.add_argument('--battery', action='store_true',
                    help='Allow a separate short run with at least 60 percent charge')
    ap.add_argument('--summarize')
    args = ap.parse_args()
    if args.summarize:
        print(json.dumps(summarize(args.summarize), indent=2))
    else:
        run(args)
