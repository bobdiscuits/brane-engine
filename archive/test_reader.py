"""Exercise the exact one-request binary transport on temporary synthetic data."""
from pathlib import Path
import json
import hashlib
import sqlite3
import subprocess
import sys
import tempfile

store = Path(sys.argv[1]).resolve(strict=True)
here = Path(__file__).resolve().parent
accepted = rejected = 0


def read(database, request=None, fail=False, raw=None):
    global accepted, rejected
    data = raw if raw is not None else json.dumps({'database':str(database), 'request':request}).encode()
    proc = subprocess.run([store,'read-request'],input=data,capture_output=True,timeout=20)
    if fail:
        assert proc.returncode != 0 and not proc.stdout
        rejected += 1
        return
    assert proc.returncode == 0 and not proc.stderr, proc.stderr[:100]
    accepted += 1
    return json.loads(proc.stdout)


def digest(f):
    return hashlib.sha256(f.read_bytes()).hexdigest()


def cmd(operation, db, *args):
    return json.loads(subprocess.check_output([store,operation,db,*args],timeout=20))


def stats(db):
    return read(db,{'op':'stats'})


def search(db, rev, q='', offset=0):
    return read(db,dict(op='search',revision=rev,query=q,offset=offset))


def test(root):
    database = root / 'Library № 1.db'
    cmd('restore',database,here/'Saltglass.jsonl')
    first = digest(database)
    stats_before = database.stat()
    snap = stats(database)
    assert snap['notes']==4 and snap['revision']==2
    for rev,year,answer,count in [(1,'1926','1911',3),(2,'1954','1912',4)]:
        guide = 'Guide '+year+'.md'
        results = search(database,rev)
        assert results['view']==rev and len(results['hits'])==count
        assert search(database,rev,answer)['hits'][0]['path']==guide
        before = read(database,dict(op='show',revision=rev,path=guide))
        assert answer in before['body'] and before['revision']==rev
        walk = read(database,dict(op='trace',revision=rev,**{'from':'Opening.md','to':'Bridge.md'}))
        assert walk['hops']==cmd('trace',database,'Opening.md','Bridge.md',str(rev))['hops']
        for hop in walk['hops']:
            page = read(database,dict(op='show',revision=rev,path=hop['source']))
            assert hop['quote'] in page['body'].split('\n')[hop['line']-1]
        if rev==1:
            assert search(database,1,'1912')['hits']==[]
            assert read(database,dict(op='show',revision=1,path='Guide 1954.md'))['missing']
            assert read(database,{'op':'trace','from':'Guide 1954.md','to':'Bridge.md','revision':1})['missing']
    actual = read(database,dict(op='map',path='Opening.md',revision=2))
    sample = json.loads((here.parent/'store/example.brane-map.json').read_text())
    for edge in sample['edges']:
        edge.pop('quote')
    assert all(actual[k]==v for k,v in sample.items())
    invalid = [
        {'op':'map','path':'Opening.md','revision':1},
        {'op':'stats','database':'other.db'},
        {'op':'show','revision':1,'path':'../Outside.md'},
        {'op':'show','revision':0,'path':'Bridge.md'},
        {'op':'show','revision':3,'path':'Bridge.md'},
        {'op':'show','revision':2,'path':'/private/Memo.md'},
        {'op':'show','revision':1,'path':'Bridge.md','replace':'x'},
        {'op':'search','query':'x\0y','offset':0,'revision':1},
        {'op':'search','query':'x '*70,'offset':0,'revision':2},
        {'op':'search','query':'x'*4097,'offset':0,'revision':1},
        {'op':'search','query':'','offset':-1,'revision':2},
        {'op':'search','query':'','offset':1,'revision':2},
        {'op':'search','query':'','offset':2**55,'revision':2},
        {'op':'trace','from':'Bridge.md','to':'.../x.md','revision':2},
        {'op':'search','query':[],'offset':0,'revision':2},
        {'op':'stats','op2':'verify'},
        {'op':'history'}, {}, [],
    ]
    for op in ['verify','refresh','refresh-many','export','restore','rebuild','import','open','delete']:
        invalid.append({'op':op})
    for invalid_read in invalid:
        read(database,invalid_read,fail=True)
    for raw in (b'',b'{',b' { }\n { }',b'x'*65_537,b'\xfe'):
        read(database,raw=raw,fail=True)
    missing = root/'fresh.db'
    symlink = root/'link.db'
    symlink.symlink_to(database)
    for invalid_db in (missing, symlink, root, 'relative.db'):
        read(invalid_db,dict(op='stats'),fail=True)
    assert not missing.exists() and digest(database)==first
    assert stats_before.st_mtime_ns==database.stat().st_mtime_ns
    assert {p.name for p in root.iterdir()}=={database.name,symlink.name}

    for suffix in ('-wal','-shm','-journal'):
        sidecar = Path(str(database) + suffix)
        sidecar.write_bytes(b'dummy')
        read(database,dict(op='stats'),fail=True)
        assert sidecar.read_bytes()==b'dummy'
        sidecar.unlink()
    wal = root / 'wal.db'
    # Leave a genuine closed WAL-mode SQLite file with no active sidecars.
    wal.write_bytes(database.read_bytes())
    with sqlite3.connect(wal) as c:
        assert c.execute('pragma journal_mode=wal').fetchone()[0]=='wal'
    c.close()
    before = set(root.iterdir())
    read(wal,dict(op='stats'),fail=True)
    assert before==set(root.iterdir())
    broken = root / 'damaged.db'
    broken.write_bytes(database.read_bytes())
    with sqlite3.connect(broken) as c:
        c.execute("update events set body=null where rev=1 and id=1")
    c.close()
    read(broken,dict(op='show',revision=1,path='Bridge.md'),fail=True)
    read(broken,{'op':'trace','from':'Opening.md','to':'Bridge.md','revision':1},fail=True)

    # Same visible title, different paths. Include oversized DOM line counts,
    # quotes, tags, a missing file and a same-ID revival.
    vault = root/'Notes'
    db = root/'wide.db'
    for i in range(87):
        folder = vault/f'Volume {i:02d}'
        folder.mkdir(parents=True)
        (folder/'Record.md').write_text(f'# Item {i}\n#release/open\nAuburn lake 🌙\n',encoding='utf8')
    unusual = vault / '-record & (draft).md'
    unusual.write_text('# <b>inert</b>\n\n[[Volume 42/Record]]\n')
    cmd('import',db,vault)
    changed = vault/'Volume 42/Record.md'
    marker = 'Volume 42/Record.md'
    old = read(db,dict(op='show',revision=1,path=marker))
    changed.unlink()
    cmd('import',db,vault)
    changed.write_text('# A different edition\n#release/final\nFrost\n')
    cmd('import',db,vault)
    assert read(db,dict(op='show',revision=1,path=marker))==old
    assert read(db,dict(op='show',revision=2,path=marker))['missing']
    assert read(db,dict(op='show',revision=3,path=marker))['id']==old['id']
    assert read(db,dict(op='show',revision=3,path=unusual.name))['body']==unusual.read_text()
    for rev, expected in [(1,87),(2,86),(3,86)]:
        hits = []
        for offset in (0,40,80):
            data = search(db,rev,'#rel lake',offset)
            assert data['offset']==offset and data['more']==(offset<80)
            hits += [e['path'] for e in data['hits']]
        assert len(set(hits))==len(hits)==expected and hits==sorted(hits)
        assert (marker in hits)==(rev==1)
    assert len(search(db,3,'Frost')['hits'])==1 and not search(db,2,'Frost')['hits']
    cmd('verify',db)
    # The desktop transport stops before building large citation responses.
    # The full CLI should still give the complete answer.
    chain = root / 'chain'
    chain.mkdir()
    for i in range(258):
        text = f'[[Step {i+1}]]' if i < 257 else 'End'
        (chain/f'Step {i}.md').write_text(text)
    longdb = root/'chain.db'
    cmd('import',longdb,chain)
    def trace(at,destination):
        return read(longdb,{'op':'trace','revision':at,'from':'Step 0.md','to':f'Step {destination}.md'})
    assert len(trace(1,256)['hops'])==256
    assert trace(1,257)['tooLong']
    (chain/'Step 0.md').write_text('new line\n[[Step 1]]')
    cmd('import',longdb,chain)
    assert trace(1,257)['tooLong'] and trace(1,257)['method']=='overlay'
    (chain/'Isolated.md').write_text('new')
    cmd('import',longdb,chain)
    assert trace(1,257)['tooLong'] and trace(1,257)['method']=='replay'
    assert len(cmd('trace',longdb,'Step 0.md','Step 257.md','1')['hops'])==257



if __name__=='__main__':
    if not __debug__:
        sys.exit('Run without -O')
    with tempfile.TemporaryDirectory() as scratch:
        test(Path(scratch).resolve())
    print('PASS',accepted,'read-only requests,',rejected,'negative cases, revision isolation, pagination and exact bytes')
