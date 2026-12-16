"""Build the offline application from Rust, the DOM adapter and the example vault."""
from pathlib import Path
import argparse
import base64
import gzip
import hashlib
import json
import os
import subprocess
import tempfile

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=root / 'Brane.html')
parser.add_argument('--wasm', type=Path, help='Reuse the verified Signal Archive engine for UI builds')
# A checkout without the private edition must never accept a vault for embedding.
parser.set_defaults(marathon=None)
if all((root / 'ui' / name).is_file() for name in ('marathon.js', 'marathon.css')):
    parser.add_argument('--marathon', type=Path, help='Embed a private Marathon 2.0 vault snapshot')
variant = parser.add_mutually_exclusive_group()
variant.add_argument('--core-only', action='store_true', help='Exclude the optional extension host and bundled apps')
variant.add_argument('--start-marketplace', action='store_true', help='Start on the local catalog for a preview')
args = parser.parse_args()
if args.output.is_symlink():
    parser.error('Choose an output file, not a symlink.')
output = args.output.resolve()
if args.marathon and output.exists():
    parser.error('Choose a new private output file. Existing files are never replaced.')


def output_inside(directory):
    # Resolve aliases even on a case-insensitive filesystem.
    return directory.is_dir() and any(
        parent.is_dir() and directory.samefile(parent) for parent in output.parents)


if output.exists():
    if not output.is_file() or output.stat().st_nlink > 1:
        parser.error('Choose a regular output file without other hard links.')
    # Within a checkout only existing HTML previews outside source folders
    # can be refreshed. This also protects inputs unused by a particular build.
    source_dirs = ('.git', 'archive', 'demo', 'docs', 'examples', 'preview', 'src', 'store', 'tests', 'tools', 'ui')
    if output_inside(root) and (output.suffix.lower() not in {'.html', '.htm'} or
                                any(output_inside(root / d) for d in source_dirs)):
        parser.error('Refusing to replace a checkout file. Choose a separate HTML preview.')


def source_file(name):
    """Allow only regular, in-tree build inputs, with no symlink components."""
    name = Path(name)
    path = root / name
    if (name.is_absolute() or '..' in name.parts or
            any((root / part).is_symlink() for part in [name, *name.parents]) or
            not path.is_file() or not path.resolve().is_relative_to(root)):
        parser.error('Missing, invalid or symlinked build input.')
    if output.exists() and output.samefile(path):
        parser.error('Cannot overwrite a build input.')
    return path


def insert(text, marker, content):
    if text.count(marker) != 1:
        parser.error('Expected exactly one template marker ' + marker)
    return text.replace(marker, content)


# Only reviewed sample bytes belong in a distributable. Additional local files
# (including copied notes and song files) are never candidates for embedding.
# Pin the full inventory as well as individual file contents. Update this
# digest on intentional sample changes after reviewing the LF-normalized file.
inventory = source_file('demo-manifest.json').read_text(encoding='utf8')
if hashlib.sha256(inventory.encode()).hexdigest() != 'ed452316c29fc42edf7875dd87b69fc45ff3c87a964bf3edaa15cd295ac76ad3':
    parser.error('The reviewed demo inventory changed.')
samples = json.loads(inventory)
notes, songs = [], []
for name, digest in sorted(samples.items()):
    item = source_file(Path('demo') / name)
    raw = item.read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        parser.error('Sample differs from the reviewed demo manifest: ' + name)
    if item.suffix == '.md':
        notes.append({'path': name, 'text': raw.decode('utf-8')})
    elif item.suffix == '.mp3':
        songs.append({'path': name, 'bytes': base64.b64encode(raw).decode()})
    else:
        parser.error('Unknown demo input type.')

bundle = None
if args.marathon:
    source = args.marathon.resolve()
    if not (source / 'Brane/_INDEX.md').is_file() or not (source / 'index.md').is_file():
        parser.error('Expected a Marathon vault with index.md and Brane/_INDEX.md')
    # Check lexical and filesystem identities, including symlinked ancestors
    # and aliases on case-insensitive volumes.
    # Inspect the original parent chain too. A path can enter a checked
    # directory via one symlink (e.g. /var) and leave via another.
    if any(output_inside(base) or any(parent.is_dir() and parent.samefile(base)
                                      for parent in args.output.absolute().parents)
           for base in (root, source)):
        parser.error('Keep private builds outside the repository and the source vault')
    # A compact length-delimited archive. Only the manifest is JSON. Preserve all bytes.
    manifest, payload = [], bytearray()
    for item in sorted(source.rglob('*')):
        rel = item.relative_to(source)
        if any(part.startswith('.') for part in rel.parts):
            continue
        if item.is_symlink():
            parser.error(f'Cannot bundle symlink {rel}')
        if item.is_file():
            raw = item.read_bytes()
            if item.suffix.lower() == '.md':
                raw.decode('utf-8')
            manifest.append([rel.as_posix(), len(raw)])
            payload.extend(raw)
    header = json.dumps(manifest, separators=(',', ':')).encode() + b'\n'
    bundle = base64.b64encode(gzip.compress(header + payload, mtime=0)).decode()
    print('Private snapshot:', len(manifest), 'files')

if args.wasm:
    binary = args.wasm.resolve()
    wasm = binary.read_bytes()
    if hashlib.sha256(wasm).hexdigest() != 'af97ae1778299f2e34e3f3a5357921e976a87ad67abc69a1825a1dd6b8448806':
        parser.error('Wrong WebAssembly digest. Rebuild with the locked Cargo dependencies.')
else:
    from tools.build_env import cargo_environment
    env = cargo_environment(root)
    # Only the standalone WASM build needs abort. For native release tests
    # Cargo also builds the CLI. Mixing its panic policy with the test policy
    # can make the cdylib and rlib outputs collide in the release directory.
    env['CARGO_PROFILE_RELEASE_PANIC'] = 'abort'

    # Cargo configuration can relocate the target directory. Never pick up a
    # stale artifact from a guessed path after a successful build elsewhere.
    result = subprocess.run(['cargo', 'build', '--locked', '--release', '--lib',
                             '--target', 'wasm32-unknown-unknown',
                             '--message-format=json-render-diagnostics'],
                            cwd=root, check=True, env=env, stdout=subprocess.PIPE)
    candidates = []
    for line in result.stdout.splitlines():
        message = json.loads(line)
        if (message.get('reason') == 'compiler-artifact' and
                Path(message['manifest_path']).resolve() == root / 'Cargo.toml' and
                'cdylib' in message['target']['crate_types']):
            candidates.extend(Path(name) for name in message['filenames']
                              if Path(name).name == 'brane.wasm')
    if len(candidates) != 1:
        parser.error('Expected exactly one Brane WebAssembly artifact from Cargo.')
    binary = candidates[0]
    wasm = binary.read_bytes()
if output.exists() and output.samefile(binary):
    parser.error('Cannot overwrite the WebAssembly input.')
if not wasm.startswith(b'\x00asm\x01\x00\x00\x00'):
    parser.error('Invalid WebAssembly artifact.')


def join_ui(assets):
    return '\n'.join(source_file(Path('ui') / name).read_text(encoding='utf8') for name in assets)


js = join_ui(['app.js','themes.js','map.js','forces.js','vault-map.js','player.js','backup.js','media.js','discover.js','editor.js','library.js','workspace.js','routes.js','dated.js','recovery.js','index-map.js'])
if bundle:
    js += '\n' + insert(join_ui(['marathon.js']), "'__MARATHON__'", json.dumps(bundle))
js = insert(js, "'__SONG_DATA__'", json.dumps(songs).replace('<', '\\u003c'))
js = insert(js, '/*WASM*/', base64.b64encode(wasm).decode())
js = insert(js, "'__DEMO_DATA__'", json.dumps(notes).replace('<', '\\u003c'))
map_example = source_file('store/example.brane-map.json').read_bytes()
if hashlib.sha256(map_example).hexdigest() != 'f11309952dc7466b7db9e41409e95e3bd4fd57f59c1f4208916e8e6acacc1848':
    parser.error('Unexpected index map sample. Use the reviewed Saltglass example.')
js = insert(js, "'__MAP_EXAMPLE__'", json.dumps(json.loads(map_example)).replace('<', '\\u003c'))
digest = base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
page = source_file('ui/index.html').read_text(encoding='utf8')
page = insert(page, '/*STYLE*/', join_ui(['style.css','themes.css','map.css','vault-map.css','media.css','player.css','editor.css','workspace.css','routes.css','dated.css','index-map.css'] + (['marathon.css'] if bundle else [])))
extra = ''
if not args.core_only:
    # Separate script and CSP digest. The notebook can boot even if the optional
    # client fails, and the core-only target never reads the catalog sources.
    client = join_ui(['extensions.js', 'extension-host.js', 'addons/caseboard.js',
                      'addons/inspector.js', 'addons/listening.js', 'marketplace.js'])
    client = "(() => {\n'use strict';\n" + client + "\n})();\n"
    client_digest = base64.b64encode(hashlib.sha256(client.encode()).digest()).decode()
    page = insert(page, "'sha256-SCRIPT_HASH'", "'sha256-SCRIPT_HASH' 'sha256-" + client_digest + "'")
    page = insert(page, '</style>', '\n' + join_ui(['marketplace.css', 'addons/caseboard.css',
                        'addons/inspector.css', 'addons/listening.css']) + '\n</style>')
    extra = '<script id="brane-extensions">' + client + '</script>'
    if args.start_marketplace:
        page = insert(page, '<body>', '<body data-start="marketplace">')
page = insert(page, 'SCRIPT_HASH', digest)
page = insert(page, '</body>', extra + '</body>')
page = insert(page, '/*SCRIPT*/', js)
notices = source_file('NOTICES.txt').read_text(encoding='utf8').replace('--', '—')
page += '\n<!-- Third-party notices\n' + notices + '\n-->\n'
if bundle:
    fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w', encoding='utf8', newline='\n') as stream:
        stream.write(page)
else:
    # A failed write must leave a previous verified preview intact.
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        temporary = Path(temp) / 'preview.html'
        temporary.write_bytes(page.encode('utf8'))
        os.replace(temporary, output)
print('Built', output)
