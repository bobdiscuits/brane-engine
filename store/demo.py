"""Build a two-edition Saltglass example in a NEW folder, entirely offline.

Run with brane-store and a new destination directory. The source material is
fictional. The demonstration compares the latest imported guide at two points
in the archive. A later edition does not establish that its account is true.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

from read_snapshot import read_archive


def run(binary, output):
    source = Path(__file__).resolve().parents[1] / 'examples' / 'history' / 'archive.json'
    entries = json.loads(source.read_text(encoding='utf-8'))
    pages = {e['id']: e for e in entries
             if e.get('visibility') == 'public' and e.get('id') in ('r01', 'r02')}
    output.mkdir(mode=0o700)
    vault = output / 'Saltglass'
    vault.mkdir()
    db = output / 'demo.db'

    def command(*args):
        raw = subprocess.check_output([binary, args[0], db, *args[1:]])
        return json.loads(raw)

    (vault / 'Opening.md').write_text(
        '# When did the bridge open?\n\nFollow the citations in the guides.\n', encoding='utf-8')
    for record, year in [('r01', '1926'), ('r02', '1954')]:
        event = pages[record]
        page = event['page']
        transcript = '\n'.join(page['lines']) + '\n'
        if hashlib.sha256(transcript.encode()).hexdigest() != page['sha256']:
            raise ValueError(f'Check the transcription for {record}')
        reading = event['readings'][0]
        first, last = reading['lines']
        quote = ' '.join(page['lines'][first-1:last])
        if page['published'][:4] != year or quote != reading['text']:
            raise ValueError(f'Check edition and passage for {record}')
        text = (f"# {page['title']} · {page['edition']}\n\n"
                f"Published {page['published']}. Catalogued {event['recorded']}.\n\n"
                f"{transcript}\n[[Opening]] · p. {page['number']} · {quote}\n")
        (vault / f'Guide {year}.md').write_text(text, encoding='utf-8')
        (vault / 'Bridge.md').write_text(
            f'# Saltglass Bridge\n\nLatest guide in the archive · [[Guide {year}]]\n',
            encoding='utf-8')
        command('import', vault)
    arguments = ['trace', 'Opening.md', 'Bridge.md']
    earlier = command(*arguments, '1')
    later = command(*arguments, '2')
    if later != command(*arguments):
        raise ValueError('Historical reconstruction differs from the live index')
    for route, year in [(earlier, '1926'), (later, '1954')]:
        if [hop['to'] for hop in route['hops']] != [f'Guide {year}.md', 'Bridge.md']:
            raise ValueError('Unexpected route')
    command('verify')
    neighborhood = command('neighborhood', 'Opening.md', '96', '--quotes')
    example_map = Path(__file__).with_name('example.brane-map.json')
    if json.loads(example_map.read_text(encoding='utf8')) != neighborhood:
        raise ValueError('Browser fixture differs from current full-index export')
    (output / 'Opening.brane-map.json').write_bytes(example_map.read_bytes())
    snapshot = output / 'saltglass.jsonl'
    command('export', snapshot)
    with snapshot.open('rb') as stream:
        event = read_archive(stream, 'Bridge.md', 1)
    if '[[Guide 1926]]' not in event['body']:
        raise ValueError('Missing source in the independent reader')
    print(json.dumps({'first_import': earlier, 'second_import': later},
                     ensure_ascii=False, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path)
    parser.add_argument('new_folder', type=Path)
    args = parser.parse_args()
    run(args.binary.resolve(strict=True), args.new_folder)
