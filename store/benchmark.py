"""On-disk synthetic benchmark for the native store. No private data or network.

Counts include 60 tickets per case. Each measured operation launches a fresh
CLI process. In particular, page search is not a whole-UI or WASM comparison.
"""
import argparse
import hashlib
import json
from math import ceil
import os
from pathlib import Path
import resource
from statistics import median
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import perf_counter_ns

DETAIL = 'Observed delayed refresh after waking. Retry completed. Check the queue depth. '


def fixture(folder, cases):
    digest = hashlib.sha256()
    size = 0

    def note(name, text):
        nonlocal size
        body = text.encode()
        digest.update(name.encode() + b'\0' + body + b'\0')
        size += len(body)
        (folder / name).write_bytes(body)

    (folder / 'Cases').mkdir(parents=True)
    (folder / 'Tickets').mkdir()
    for i in range(cases):
        note(f'Cases/C-{i}.md', f'# Case {i}\n\n#case\n')
    for i in range(cases * 60):
        date = f'2026-{7 + (i % 6000) // 1000:02d}-{1 + i % 28:02d}'
        state = 'closed' if i % 4 else 'open'
        note(f'Tickets/SIM-{i}.md',
             f'---\nsource_id: {100000 + i}\ncreated: {date}\n---\n# SIM-{i}\n\n'
             f'#state/{state} #component/queue\n\n[[Cases/C-{i % cases}]]\n\n' + DETAIL * 18)
    return {'cases': cases, 'tickets': cases * 60, 'documents': cases * 61,
            'source_bytes': size, 'fixture_sha256': digest.hexdigest()}


def digest(file):
    h = hashlib.sha256()
    with file.open('rb') as data:
        for chunk in iter(lambda: data.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def measure(binary, base, cases, repetitions, groups=False, reader=False):
    vault = base / 'sample'
    report = fixture(vault, cases)
    report.update(binary_sha256=digest(binary), trials=repetitions, timings={})
    db = base / 'sample.db'

    def call(action, *args, database=db):
        start = perf_counter_ns()
        result = subprocess.run([binary, action, database, *args],
                                check=True, capture_output=True, timeout=300)
        elapsed = (perf_counter_ns() - start) / 1e6
        return json.loads(result.stdout), round(elapsed, 3)

    def once(label, *args, **options):
        result, millis = call(*args, **options)
        report['timings'][label] = {'ms': millis}
        return result

    def repeated(label, run):
        first = run(0)
        samples = [run(i + 1) for i in range(repetitions)]
        report['timings'][label] = {
            'first_ms': first, 'samples_ms': samples,
            'median_ms': round(median(samples), 3),
            'p95_ms': sorted(samples)[ceil(.95 * repetitions) - 1]}

    assert once('import', 'import', vault)['added'] == cases * 61
    report['initial_db_bytes'] = db.stat().st_size
    assert once('rescan', 'import', vault)['unchanged'] == cases * 61
    before = once('verify', 'verify')
    assert before['events'] == cases * 61 and before['edges'] == cases * 60
    first_t = 'Tickets/SIM-0.md'
    second_t = f'Tickets/SIM-{59*cases}.md'
    unique = f'SIM-{60*cases - 1}'

    def search(name, query, sample):
        def run(_):
            response, elapsed = call('search', query)
            assert [row['path'] for row in response['hits']] == sample[:50]
            assert response['more'] == (len(sample) > 50)
            return elapsed
        repeated(name, run)

    tickets = sorted(f'Tickets/SIM-{i}.md' for i in range(0, cases * 60, 4))
    search('search_rare', unique, [f'Tickets/{unique}.md'])
    search('search_open', 'state/open', tickets)
    search('search_path_tags', 'path:Tickets #state/open #component/queue', tickets)

    def trace(_):
        response, elapsed = call('trace', first_t, second_t)
        assert [hop['to'] for hop in response['hops']] == ['Cases/C-0.md', second_t]
        return elapsed
    repeated('trace_two_hops', trace)

    def neighborhood(_):
        result, elapsed = call('neighborhood', first_t)
        assert result['format'] == 'brane.map.v1' and not result['truncated']
        assert len(result['nodes']) == 61 and len(result['edges']) == 60
        assert not any('quote' in edge for edge in result['edges'])
        expected = {f'Tickets/SIM-{i * cases}.md' for i in range(60)}
        assert {n['path'] for n in result['nodes']} == expected | {'Cases/C-0.md'}
        return elapsed
    repeated('neighborhood_two_hops', neighborhood)

    first_path = vault / first_t
    original = first_path.read_text()

    def edit(i):
        first_path.write_text(original + f'\nRevision {i}\n')
        response, elapsed = call('refresh', first_t)
        assert response['index'] == 'incremental' and response['revision'] == i + 2
        return elapsed
    repeated('refresh_same_links', edit)

    first_path.write_text(original.replace('Cases/C-0', 'Cases/C-1')
                          .replace('#state/open', '#state/closed'))
    assert once('refresh_rewire', 'refresh', first_t)['index'] == 'incremental'
    # Keep the archival event count and historical trace benchmark unchanged.
    # Measure additional changed-link refreshes only after byte-exact restore.
    assert call('trace', first_t, second_t)[0]['hops'] is None
    old = once('historical_trace', 'trace', first_t, second_t, '1')
    assert [hop['to'] for hop in old['hops']] == ['Cases/C-0.md', second_t]

    def indexed(_):
        response, elapsed = call('trace', first_t, second_t, '1', '--indexed')
        assert response.pop('method') == 'overlay'
        assert response == old
        return elapsed
    repeated('historical_indexed', indexed)
    assert call('search', 'state/open')[0]['hits'][0]['path'] == tickets[1]
    if reader:
        # At this point SIM-0 has moved from open to closed. It must appear
        # first in the earlier page despite the changed acceptance condition.
        # The same query, limit and offset run in alternating order.
        trials = min(repetitions, 6)
        samples = {'scan':[], 'overlay':[]}
        for i in range(trials+1):
            order = ['scan','overlay'] if i%2==0 else ['overlay','scan']
            for kind in order:
                args = ['--indexed'] if kind=='overlay' else []
                value, elapsed = call('search-at','1','state/open','40','0',*args)
                assert value['method']=='historical-'+kind and value['revision']==1
                assert [v['path'] for v in value['hits']]==tickets[:40] and value['more']==(len(tickets)>40)
                samples[kind].append(elapsed)
        for name, series in samples.items():
            report['timings']['past_search_'+name] = {
                'first_ms':series[0], 'samples_ms':series[1:],
                'median_ms':round(median(series[1:]),3),
                'p95_ms':sorted(series[1:])[ceil(.95*trials)-1]}
        current=call('stats')[0]['revision']

        def via_pipe(request):
            packet=json.dumps(dict(database=str(db.resolve()),request=request)).encode()
            start=perf_counter_ns()
            reply=subprocess.run([binary,'read-request'],input=packet,capture_output=True,
                                 check=True,timeout=45)
            elapsed=round((perf_counter_ns()-start)/1e6,3)
            return json.loads(reply.stdout),elapsed

        def catalog(_):
            meta,elapsed=via_pipe(dict(op='stats'))
            assert meta['notes']==cases*61 and meta['revision']==current
            return elapsed
        repeated('reader_stats',catalog)

        def browse(_):
            result,elapsed=via_pipe(dict(op='search',query='',revision=current,offset=0))
            assert result['view']==current and result['more'] and len(result['hits'])==40
            assert result['hits'][0]['path']=='Cases/C-0.md'
            return elapsed
        repeated('reader_browse',browse)

        def show(_):
            result,elapsed=via_pipe(dict(op='show',revision=1,path=first_t))
            assert result['view']==1 and result['body']==original
            return elapsed
        repeated('reader_earlier_body',show)

        def map_sample(_):
            result,elapsed=via_pipe(dict(op='map',revision=current,path=first_t))
            assert result['view']==current and len(result['nodes'])==32 and result['truncated']
            assert all('quote' not in e for e in result['edges'])
            return elapsed
        repeated('reader_map',map_sample)
    archive = base / 'one.jsonl'
    report['receipt'] = once('export', 'export', archive)
    report['export_bytes'] = archive.stat().st_size
    compressed = base / 'one.jsonl.gz'
    decoded = base / 'recovered.jsonl'
    for operation, source, target in [('pack', archive, compressed), ('unpack', compressed, decoded)]:
        start = perf_counter_ns()
        raw = subprocess.check_output([sys.executable, '-B', str(Path(__file__).with_name('pack_snapshot.py')),
                                       operation, str(source), str(target)], timeout=300)
        report['timings'][operation] = {'ms': round((perf_counter_ns() - start) / 1e6, 3)}
        receipt = json.loads(raw)
        assert receipt['sha256'] == digest(archive)
    report['gzip_bytes'] = compressed.stat().st_size
    assert digest(archive) == digest(decoded)
    backup = base / 'copy.db'

    restored = once('restore_verify', 'restore', decoded, database=backup)
    assert restored['verified'] and restored['events'] == cases * 61 + repetitions + 2
    duplicate = base / 'two.jsonl'
    assert call('export', duplicate, database=backup)[0] == report['receipt']
    assert digest(archive) == digest(duplicate)
    assert call('show', first_t, '1', database=backup)[0]['body'] == original
    assert call('trace', first_t, second_t, database=backup)[0]['hops'] is None
    report['restore_byte_equal'] = True

    def rewire(i):
        which = i % 2
        first_path.write_text(original.replace('Cases/C-0', f'Cases/C-{which}'))
        response, elapsed = call('refresh', first_t)
        assert response['index'] == 'incremental'
        link = call('links', first_t)[0]['links'][0]
        assert link['path'] == f'Cases/C-{which}.md'
        return elapsed
    repeated('refresh_changed_links', rewire)
    if groups:
        # Same notes and alternating destinations. Generate all source bytes
        # before timing. Only the number of processes and transactions differs.
        batch = [f'Tickets/SIM-{i}.md' for i in range(1, 33)]
        originals = [(vault / path).read_text() for path in batch]
        samples = {'refresh_32_separate': [], 'refresh_32_grouped': []}
        revision = call('stats')[0]['revision']
        for pair in range(repetitions + 1):
            for which in range(2):
                grouped = (pair + which) % 2 == 1
                turn = 2 * pair + which
                for path, original in zip(batch, originals):
                    (vault / path).write_text(original + f'\nDelta {turn:03} [[Cases/C-{which}]]\n')
                start = perf_counter_ns()
                if grouped:
                    responses = [call('refresh-many', *batch)[0]]
                else:
                    responses = [call('refresh', path)[0] for path in batch]
                elapsed = round((perf_counter_ns() - start) / 1e6, 3)
                name = 'refresh_32_grouped' if grouped else 'refresh_32_separate'
                samples[name].append(elapsed)
                if grouped:
                    assert responses[0]['updated'] == 32 and len(responses[0]['ids']) == 32
                for response in responses:
                    revision += 1
                    assert response['index'] == 'incremental' and response['revision'] == revision
                for path in (batch[0], batch[-1]):
                    tip = call('links', path)[0]['links'][-1]
                    assert tip['path'] == f'Cases/C-{which}.md'
                    assert f'Delta {turn:03}' in tip['quote']
        for name, times in samples.items():
            report['timings'][name] = {
                'first_ms': times[0], 'samples_ms': times[1:],
                'median_ms': round(median(times[1:]), 3),
                'p95_ms': sorted(times[1:])[ceil(.95 * repetitions) - 1]}
        assert call('stats')[0]['revision'] == revision
    assert call('verify')[0]['verified']
    report['final_db_bytes'] = db.stat().st_size
    peak = resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss
    report['peak_child_rss_mib'] = round(peak / (1024**2 if sys.platform == 'darwin' else 1024), 1)
    return report


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Use Python without -O for assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path)
    parser.add_argument('--cases', type=int, default=100)
    parser.add_argument('--trials', type=int, default=20)
    parser.add_argument('--groups', action='store_true',
                        help='Also compare batches of 32 changes and separate refresh processes')
    parser.add_argument('--reader', action='store_true',
                        help='Compare earlier search paths and read-only desktop IPC')
    args = parser.parse_args()
    if not 2 <= args.cases <= 2000 or not 1 <= args.trials <= 100:
        parser.error('Expected 2..2000 cases and 1..100 trials')
    with TemporaryDirectory(prefix='brane-probe-', dir=os.environ.get('BRANE_TEST_TMPDIR')) as tmp:
        stats = measure(args.binary.resolve(strict=True), Path(tmp), args.cases, args.trials, args.groups, args.reader)
        print(json.dumps(stats, indent=2), flush=True)
