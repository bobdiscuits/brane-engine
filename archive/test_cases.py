"""Verify each monthly view with the actual packaged reader and a journal oracle."""
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from cases import journal, MONTHS


def timeline(bundle, work):
    home = bundle.resolve() / 'Contents'
    store = home / 'MacOS/brane-store'
    fixture = home / 'Resources/Cases.jsonl'
    return observe(store, fixture, work)


def observe(store, fixture, work):
    raw = fixture.read_bytes()
    assert raw == journal()
    entries = [json.loads(s) for s in raw.splitlines()][1:-1]
    assert len(entries) == 6105 and len({r['path'] for r in entries}) == 6100
    db = work/'proof.db'
    exported = work/'copy.jsonl'

    def cmd(action, *args):
        return json.loads(subprocess.check_output([store, action, db, *args], timeout=35))

    def read(op, rev, **parameters):
        request = {'database': str(db), 'request': dict(op=op, revision=rev, **parameters)}
        out = json.loads(subprocess.check_output([store, 'read-request'],
                        input=json.dumps(request).encode(), timeout=15))
        assert out['view'] == rev
        return out

    assert cmd('restore', fixture)['verified']
    assert cmd('verify')['revision'] == 6
    initial = sha256(db.read_bytes()).digest()
    cmd('export', exported)
    assert exported.read_bytes() == raw
    observations = []
    labels = ('Wake delay', 'Queue saturation')
    paths = ['Tickets/TS-0001.md', 'Tickets/TS-0002.md']
    for rev, (month, day) in enumerate(MONTHS, 1):
        earlier = {event['path']: event for event in entries if event['revision'] <= rev}
        assert len(earlier) == rev * 1000 + 100
        result = read('search', rev, query='#pair', offset=0)
        assert [h['path'] for h in result['hits']] == paths and not result['more']
        assert result['viewObserved'] == int(datetime(2026,rev+6,day,15,tzinfo=timezone.utc).timestamp())
        if rev < 6:
            assert read('show', rev, path=f'Tickets/TS-{1000*rev+1:04}.md')['missing']
        details = []
        for idx, ticket in enumerate(paths):
            doc = read('show', rev, path=ticket)
            assert doc['body'] == earlier[ticket]['body']
            assert doc['revision'] == earlier[ticket]['revision']
            group = int(rev >= 4+idx)
            body = doc['body'].splitlines()
            assert body[-1] == f'Working classification · [[Cases/00{1+group} {labels[group]} - Canal]]'
            details.append(dict(ticket=ticket, classification=labels[group], note=body[-3],
                                revised=doc['revision'], line=len(body), source=body[-1],
                                body=doc['body']))
        trace = read('trace', rev, **{'from':paths[0], 'to':paths[1]})
        full = cmd('trace', *paths, str(rev))['hops']
        assert full == cmd('trace', *paths, str(rev), '--indexed')['hops'] == trace['hops']
        if rev == 4:
            assert full is None
        else:
            assert len(full) == 2 and full[-1]['to'] == paths[1]
            assert details[0]['classification'] in full[0]['to']
            for hop, item in zip(full, details):
                assert hop['source'] == item['ticket'] and hop['line'] == item['line']
                assert hop['quote'] in item['source'] and item['classification'] in hop['quote']
        observations.append(dict(month=month, revision=rev, connected=full is not None,
                                 tickets=details, method=trace['method'], notes=len(earlier)))
    assert sha256(db.read_bytes()).digest() == initial
    return dict(sha256=sha256(raw).hexdigest(), events=len(entries), notes=6100,
                verified=True, revisions=observations)


if __name__ == '__main__':
    if len(sys.argv) != 2 or not __debug__:
        sys.exit('Run python3 -B archive/test_cases.py "Brane Archive.app" without -O')
    with TemporaryDirectory() as tmp:
        print(json.dumps(timeline(Path(sys.argv[1]), Path(tmp).resolve()),
                         ensure_ascii=False, indent=2))
