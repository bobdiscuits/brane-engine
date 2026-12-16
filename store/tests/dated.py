"""Use an independent ledger of expected citations across imports and renames."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "examples"))
from aftershift import records


def test(binary, temp):
    root = temp / 'notes'
    db = temp / 'store.db'
    left, right = 'Alerts/T-103.md', 'Tickets/T-201.md'
    asset = 'Inventory/Unit K6.md'
    notes = records()

    def write(name, body):
        path = root / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(body, encoding='utf-8')

    def run(action, *args):
        output = subprocess.check_output([binary, action, db, *map(str, args)])
        return json.loads(output)

    def dated(rev, known):
        result = run('trace-dated', left, right, rev, known)
        assert (result['revision'], result['cutoff']) == (rev, known)
        for side in result['sides']:
            for field in ('incident', 'observation'):
                item = side.get(field)
                if item:
                    assert item['known'] <= known
                    assert item['quote'] == notes[item['path']].splitlines()[item['line']-1]
        return result

    for path, body in notes.items():
        write(path, body)
    write(asset, notes[asset].split('A late')[0])
    assert run('import', root)['revision'] == 1
    write(asset, notes[asset])
    assert run('refresh', asset)['revision'] == 2
    write(asset, '# Unit K6\n')
    assert run('refresh', asset)['revision'] == 3
    assert dated(1, 31)['status'] == dated(2, 28)['status'] == 'different'
    assert dated(2, 27)['status'] == dated(3, 31)['status'] == 'unknown'
    corrected = dated(2, 31)
    assert corrected['status'] == 'connected'
    assert corrected['sides'][0]['observation']['corrects'] == 23

    # The stable endpoints resolve an alias. Change the target's path, then the
    # alias alone, remove it, and bring it back. Force a replay with a large delta.
    a, b = 'Origin.md', 'Destination.md'
    old = 'Archive/Bridge.md'
    new = '東京/' + 'Long path/' * 29 + 'Crossing.md'
    alias = '---\naliases: [CrossingPoint]\n---\n'
    quote = 'Visit [[CrossingPoint]]'
    for name in [a, b]:
        write(name, '# Café\n\n' + quote + '\n')
    write(old, alias)
    for i in range(520):
        write(f'Prior/P{i}.md', f'# Record {i}\n')
    assert run('import', root)['revision'] == 4
    (root/'Prior').rename(root/'Next')
    (root/old).unlink()
    write(new, alias)
    assert run('import', root)['revision'] == 5
    write(new, alias.replace('Point', 'Place'))
    assert run('refresh', new)['revision'] == 6
    (root/new).unlink()
    assert run('import', root)['revision'] == 7
    write(new, alias)
    assert run('import', root)['revision'] == 8
    methods = set()
    for rev, target in enumerate([old, new, None, None, new], 4):
        expected = None if target is None else [
            dict(source=a, line=3, quote=quote, **{'from':a, 'to':target}),
            dict(source=b, line=3, quote=quote, **{'from':target, 'to':b})]
        start = time.monotonic()
        replay = run('trace', a, b, rev)
        mid = time.monotonic()
        indexed = run('trace', a, b, rev, '--indexed')
        end = time.monotonic()
        method = indexed.pop('method')
        print(f'R{rev} reference {(mid-start)*1000:.2f} ms, {method} {(end-mid)*1000:.2f} ms')
        methods.add(method)
        assert replay == indexed and replay['revision'] == rev
        assert replay['hops'] == expected, (rev, replay)
    assert methods == {'replay', 'overlay', 'current'}, methods
    print('PASS revision, incident day, arrival cutoff and historical citation ledger')


if __name__ == '__main__':
    with TemporaryDirectory(dir=os.environ.get('BRANE_TEST_TMPDIR')) as folder:
        test(Path(sys.argv[1]).resolve(), Path(folder))
