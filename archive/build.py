"""Build one local, ad-hoc signed Brane Archive.app. No network or signing account."""
import argparse
import base64
import hashlib
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

here = Path(__file__).resolve().parent


def reader():
    source = (here / 'Reader.html').read_text(encoding='utf8')
    css = (here / 'Reader.css').read_text(encoding='utf8')
    script = (here / 'Reader.js').read_text(encoding='utf8')
    logo = re.search(r'<svg class="logo".*?</svg>',
                     (here.parent / 'ui/index.html').read_text(encoding='utf8'))[0]
    if '</script' in script.lower() or '</style' in css.lower():
        raise ValueError('Unexpected embedded document boundary')
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    values = {'HASH': digest, 'CSS': css, 'SCRIPT': script, 'MARK': logo}
    if any(source.count('__' + key + '__') != 1 for key in values):
        raise ValueError('Unexpected reader template')
    return re.sub(r'__(HASH|CSS|SCRIPT|MARK)__', lambda m: values[m[1]], source)


def run(*cmd):
    subprocess.run(cmd, cwd=here, check=True)


def build(binary, target):
    if sys.platform != 'darwin' or os.uname().machine != 'arm64':
        raise SystemExit('This shell targets Apple Silicon macOS.')
    if target.suffix != '.app' or target.exists() or target.is_symlink():
        raise SystemExit('Choose a new destination ending in .app')
    if not binary.is_file() or not os.access(binary, os.X_OK):
        raise SystemExit('First build the Rust brane-store executable.')
    journal = here / 'Saltglass.jsonl'
    if hashlib.sha256(journal.read_bytes()).hexdigest() != 'abed39e4fc6eae1df904b2ba30498a515cbd237b39628d56a0db5c3bfb087e17':
        raise ValueError('Check the bundled two-edition journal')
    target.parent.mkdir(exist_ok=True, parents=True)
    # Use absolute paths for subprocess outputs, with no embedded home paths.
    target = target.absolute()
    target.mkdir()
    content = target / 'Contents'
    tools, assets = content / 'MacOS', content / 'Resources'
    tools.mkdir(parents=True)
    assets.mkdir()
    plist = dict(CFBundleName='Brane Archive', CFBundleDisplayName='Brane Archive',
                 CFBundleExecutable='BraneArchive', CFBundleIdentifier='local.brane.archive.preview',
                 CFBundleShortVersionString='0.5.0', CFBundleVersion='5.0.1', BraneVersion='0.5.0-alpha.1', CFBundlePackageType='APPL',
                 CFBundleIconFile='Brane.icns', CFBundleDevelopmentRegion='en',
                 LSMinimumSystemVersion='14.0', NSHighResolutionCapable=True,
                 NSPrincipalClass='NSApplication', NSQuitAlwaysKeepsWindows=False)
    (content / 'Info.plist').write_bytes(plistlib.dumps(plist))
    (assets / 'Reader.html').write_text(reader(), encoding='utf8')
    shutil.copyfile(journal, assets / journal.name)
    run(sys.executable, '-B', here/'cases.py', assets/'Cases.jsonl')
    store = tools / 'brane-store'
    shutil.copyfile(binary, store)
    store.chmod(0o755)
    # Keep the compiler's cache outside the app. Set SWIFT_MODULECACHE_PATH
    # when building repeatedly to reuse local SDK modules.
    with TemporaryDirectory(prefix='compile-brane-') as work:
        temp = Path(work)
        cache = os.environ.get('SWIFT_MODULECACHE_PATH', str(temp / 'modules'))
        compiler = ['swiftc','-swift-version','5','-warnings-as-errors',
                    '-module-cache-path',cache,'-target','arm64-apple-macosx14.0',
                    '-file-prefix-map',str(here)+'=/brane/archive',
                    '-debug-prefix-map',str(here)+'=/brane/archive','-j','2']
        run(*compiler, 'Icon.swift','-o',temp / 'icon')
        run(temp / 'icon', assets / 'Brane.icns')
        run(*compiler, '-O','-module-name','BraneArchive','App.swift','Host.swift',
            '-o',tools / 'BraneArchive')
    run('strip','-S','-x',tools / 'BraneArchive')
    # The Rust executable already has a linker signature. Verify it before
    # sealing the containing bundle. Never request a certificate or timestamp.
    run('codesign','--verify','--strict',store)
    run('codesign','--force','--sign','-','--timestamp=none',target)
    run('codesign','--verify','--deep','--strict',target)
    print('Built',target.name,'· local signature only')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('store',type=Path)
    parser.add_argument('destination',type=Path)
    args = parser.parse_args()
    build(args.store.absolute(), args.destination)
