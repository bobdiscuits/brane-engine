"""Offline builder checks. Pass a reviewed WASM file as argv[1]."""
import base64
import gzip
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

base = Path(__file__).resolve().parents[1]
wasm = Path(sys.argv[1]).resolve()
pinned = '8df6a08309aeaf3b320989d59f879fe8c5cdf0813e900b9d08dc737e64058c51'
if not __debug__:
    raise SystemExit('Run these checks without Python optimization.')
assert hashlib.sha256(wasm.read_bytes()).hexdigest() == pinned


def inspect(page, core=False):
    """Check the artifact bytes, independently of the builder's own metadata."""
    assert b'const bundle = "' not in page and b'UNREVIEWED' not in page
    scripts = re.findall(rb'<script(?: [^>]*)?>(.*?)</script>', page, re.S)
    assert len(scripts) == (1 if core else 2)
    assert (b'id="brane-extensions"' in page) == (not core)
    hashes = re.findall(rb"'sha256-([A-Za-z0-9+/=]+)'", page.split(b'</head>')[0])
    assert hashes == [base64.b64encode(hashlib.sha256(s).digest()) for s in scripts]
    engines = re.findall(rb"decodeBytes\('([A-Za-z0-9+/=]+)'\)", scripts[0])
    assert len(engines) == 1
    assert hashlib.sha256(base64.b64decode(engines[0], validate=True)).hexdigest() == pinned

    def array(marker):
        assert scripts[0].count(marker) == 1
        return json.JSONDecoder().raw_decode(scripts[0].split(marker, 1)[1].decode())[0]

    notes = array(b'const example = ')
    songs = array(b'const sampleSongs = ')
    assert array(b'const exampleMap = ') == reviewed_map
    assert (len(notes), len(songs)) == (12, 2)
    files = {n['path']: n['text'].encode() for n in notes}
    files.update({s['path']: base64.b64decode(s['bytes'], validate=True) for s in songs})
    assert {p: hashlib.sha256(raw).hexdigest() for p, raw in files.items()} == reviewed
    return scripts[0]


with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp)
    root = home / 'source'
    root.mkdir()
    (root / 'tools').mkdir()
    shutil.copyfile(base / 'tools/build_env.py', root / 'tools/build_env.py')
    for child in ['demo', 'ui']:
        shutil.copytree(base / child, root / child, symlinks=True)
    for child in ['build.py', 'NOTICES.txt', 'demo-manifest.json']:
        shutil.copyfile(base / child, root / child)
    (root / 'store').mkdir()
    example_map = root / 'store/example.brane-map.json'
    shutil.copyfile(base / 'store/example.brane-map.json', example_map)
    map_bytes = example_map.read_bytes()
    assert hashlib.sha256(map_bytes).hexdigest() == 'f11309952dc7466b7db9e41409e95e3bd4fd57f59c1f4208916e8e6acacc1848'
    reviewed_map = json.loads(map_bytes)
    inventory = root / 'demo-manifest.json'
    reviewed = json.loads(inventory.read_text(encoding='utf8'))

    def build(output, *args, success=True, engine=wasm):
        cmd = [sys.executable, 'build.py', '--output', str(output), '--wasm', str(engine), *map(str, args)]
        before = output.read_bytes() if output.is_file() else None
        result = subprocess.run(cmd, cwd=root, capture_output=True)
        if success:
            assert result.returncode == 0, result.stderr[-300:]
            return output.read_bytes()
        assert result.returncode == 2 and b'error:' in result.stderr, result.stderr[-300:]
        assert (output.read_bytes() if output.is_file() else None) == before

    public = home / 'public.html'
    expected = build(public)
    script = inspect(expected)
    for label, flags in [('catalog', []), ('core', ['--core-only']), ('start', ['--start-marketplace'])]:
        first = build(home / (label + '.html'), *flags)
        assert inspect(first, label == 'core') == script
        assert (b'<body data-start="marketplace">' in first) == (label == 'start')
        assert first == build(home / 'repeat.html', *flags)
        print('PASS', label, 'repeatable bytes, 14 samples, CSP and engine', hashlib.sha256(first).hexdigest())

    example_map.write_bytes(map_bytes.replace(b'1911', b'1001'))
    build(public, success=False)
    example_map.write_bytes(map_bytes)
    (root / 'store/other.json').write_bytes(b'UNREVIEWED')
    assert build(public) == expected
    invalid = home / 'wrong.wasm'
    invalid.write_bytes(wasm.read_bytes() + b'changed')
    build(public, engine=invalid, success=False)
    app = root / 'ui/app.js'
    original_app = app.read_bytes()
    for replacement in [b'', b'/*WASM*//*WASM*/']:
        app.write_bytes(original_app.replace(b'/*WASM*/', replacement))
        build(public, success=False)
    app.write_bytes(original_app)
    build(app, success=False)
    build(root / 'build.py', success=False)
    for d in ('archive', 'docs', 'preview'):
        (root / d).mkdir()
    for name in ['Cargo.toml', 'Cargo.lock', 'ui/optional.html', 'store/local.html',
                 'archive/Reader.html', 'docs/guide.html', 'preview/Brane.html']:
        target = root / name
        target.write_bytes(b'Keep this source file.')
        build(target, '--core-only', success=False)
    if sys.platform != 'win32':
        (home / 'checkout').symlink_to(root, target_is_directory=True)
        build(home / 'checkout/Cargo.toml', success=False)
    # Existing public previews can still be refreshed, including external
    # destinations without filename extensions.
    for target in [root / 'Brane.html', home / 'custom-preview']:
        target.write_bytes(b'Previous preview')
        assert build(target) == expected

    (root / 'Brane.html').unlink()
    # Simulate Cargo reporting an arbitrary output directory. The fallback
    # target contains a different valid header and must never be embedded.
    stale = root / 'target/wasm32-unknown-unknown/release/brane.wasm'
    stale.parent.mkdir(parents=True)
    stale.write_bytes(b'\0asm\x01\0\0\0')
    chosen = home / 'other target' / 'brane.wasm'
    chosen.parent.mkdir()
    shutil.copyfile(wasm, chosen)
    mock = """
import json, runpy, subprocess, sys
from pathlib import Path
reported = sys.argv.pop(1)
def cargo(argv, **kwargs):
    assert argv[0] == 'cargo' and '--locked' in argv
    assert any(s.startswith('--message-format=json') for s in argv)
    artifact = {'reason':'compiler-artifact', 'manifest_path':str(Path.cwd()/'Cargo.toml'),
                'target':{'crate_types':['cdylib','rlib']}, 'filenames':[reported]}
    return subprocess.CompletedProcess(argv, 0, stdout=json.dumps(artifact).encode())
subprocess.run = cargo
runpy.run_path('build.py', run_name='__main__')
"""
    subprocess.run([sys.executable, '-c', mock, str(chosen)], cwd=root, check=True, capture_output=True)
    assert (root / 'Brane.html').read_bytes() == expected
    print('PASS engine pin, template markers, input preservation and relocated Cargo artifact selection')

    (root / 'demo/Unreviewed.md').write_text('UNREVIEWED')
    (root / 'demo/Music/Unreviewed.mp3').write_bytes(b'UNREVIEWED')
    assert build(public) == expected
    inventory_bytes = inventory.read_bytes()
    for incorrect in [{}, {**reviewed, str(root / 'demo/Unreviewed.md'): hashlib.sha256(b'UNREVIEWED').hexdigest()}]:
        inventory.write_text(json.dumps(incorrect))
        build(public, success=False)
    inventory.write_bytes(inventory_bytes)
    for name in ['People/Eli Voss.md', 'Music/Glass Tide.mp3']:
        sample = root / 'demo' / name
        original = sample.read_bytes()
        sample.write_bytes(b'Changed after review')
        build(public, success=False)
        sample.write_bytes(original)
    if sys.platform != 'win32':
        for rel in ['demo-manifest.json', 'store/example.brane-map.json', 'demo/Music', 'demo/People/Eli Voss.md',
                    'NOTICES.txt', 'ui/index.html', 'ui/app.js', 'ui/addons']:
            item = root / rel
            moved = home / 'moved'
            item.rename(moved)
            item.symlink_to(moved, target_is_directory=moved.is_dir())
            build(public, success=False)
            item.unlink()
            moved.rename(item)
        alias = home / 'alias.html'
        alias.symlink_to(public)
        build(alias, success=False)
        alias.unlink()
        alias.hardlink_to(public)
        build(alias, success=False)
        alias.unlink()
    # A real core-only build cannot depend on the presence of the optional client.
    (root / 'ui/addons').rename(home / 'addons')
    assert build(home / 'bare.html', '--core-only') == (home / 'core.html').read_bytes()
    build(public, success=False)
    (home / 'addons').rename(root / 'ui/addons')
    print('PASS input isolation, altered samples, unlisted extras, source aliases and standalone core')

    vault = home / 'vault'
    (vault / 'Brane').mkdir(parents=True)
    (vault / 'index.md').write_text('Local')
    (vault / 'Brane/_INDEX.md').write_text('Synthetic')
    (vault / '.hidden').write_text('UNREVIEWED')
    private = home / 'private.html'
    # An exported checkout lacks the optional edition assets. Exercise the
    # refusal there too, then test the packer with a synthetic adapter.
    assets = [root / 'ui' / ('marathon.' + ext) for ext in ('js', 'css')]
    if not any(p.exists() for p in assets):
        build(private, '--marathon', vault, success=False)
        assert not private.exists()
        assets[0].write_text("const bundle = '__MARATHON__';")
        assets[1].write_text("/* fixture */")
    assert all(p.is_file() for p in assets)
    build(root / 'private.html', '--marathon', vault, success=False)
    build(vault / 'private.html', '--marathon', vault, success=False)
    page = build(private, '--marathon', vault)
    assert page == build(home / 'second.html', '--marathon', vault)
    payload = re.search(rb'const bundle = "([A-Za-z0-9+/=]+)"', page).group(1)
    manifest, content = gzip.decompress(base64.b64decode(payload)).split(b'\n', 1)
    assert json.loads(manifest) == [['Brane/_INDEX.md', 9], ['index.md', 5]]
    assert content == b'SyntheticLocal'
    if sys.platform != 'win32':
        assert private.stat().st_mode & 0o077 == 0
        (root / 'redirect').symlink_to(home, target_is_directory=True)
        build(root / 'redirect/private-result.html', '--marathon', vault, success=False)
        (home / 'project-alias').symlink_to(root, target_is_directory=True)
        build(home / 'project-alias/redirect/private-result.html', '--marathon', vault, success=False)
        (home / 'redirect').symlink_to(vault, target_is_directory=True)
        build(home / 'redirect/private-result.html', '--marathon', vault, success=False)
        (vault / 'alias.md').symlink_to(vault / 'index.md')
        build(home / 'bad.html', '--marathon', vault, success=False)
    build(private, '--marathon', vault, success=False)
    assert public.read_bytes() == expected
    print('PASS synthetic private snapshot, hidden exclusions, containment and no overwrite')
