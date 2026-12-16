"""Compile the fictional Saltglass inquiry into a static reader and portable evidence files."""
import argparse
import base64
from hashlib import sha256
import re
from binascii import crc32
from pathlib import Path
from struct import pack

from read import ROOT, SCHEMA, canonical, check, digest, load, validate

HERE = Path(__file__).resolve().parent
PAGES = {'walk-1': 'Guide 1926', 'walk-2': 'Guide 1954', 'post-487': 'The Mere Post'}
QUESTION = '01 Saltglass Bridge'
# The illustrated reader and Markdown prose describe this specific public set.
REVIEWED_HEAD = 'b145b173e6a597df2085ed8218570ffbd07ebbbf2a0374552766bc10af1e0076'


def project(records):
    previous = ROOT
    events = []
    for record in records:
        check(record.get('visibility') in ['private', 'public'], 'Requires explicit visibility')
        if record['visibility'] != 'public':
            continue
        event = dict(record)
        del event['visibility']
        check('parent' not in event, 'The publisher assigns parents')
        event['parent'] = previous
        previous = digest(event)
        events.append(event)
    package = dict(schema=SCHEMA, head=previous, events=events)
    validate(package)
    check(previous == REVIEWED_HEAD, 'Public content changed. Review the release before packaging.')
    return package


def notes(package):
    entries = {}
    pages = {}
    def add(path, title, lines):
        entries[path + '.md'] = ('# ' + title + '\n\n' + '\n\n'.join(lines) + '\n').encode()
    intro = [
        '*A fictional inquiry from Brane. Every page and institution in this example is invented.*',
        'One guide says 1911. A second says 1912. A 1912 clipping names a crossing called East Span.',
        '## Read the sources',
        'Follow the two editions in [[Guide 1926]] and [[Guide 1954]]. Check [[The Mere Post]] against [[Digit corrected]].',
        '## Compare the readings',
        '[[Saltglass Library]] and [[Eastbank Society]] cite the same three pages. They disagree on whether East Span was Saltglass Bridge.',
        '## Archive history',
    ]
    for event in package['events']:
        stamp = f"{event['recorded']} · {event['author']}"
        if 'page' in event:
            p = event['page']
            dest = PAGES[p['id']]
            pages[p['id']] = p
            number = p['number']
            lines = [f"{p['edition']} · published {p['published']} · printed page {number}",
                     'Recorded ' + stamp, '## Source page',
                     '\n'.join(f"> {i} · {s}  " for i, s in enumerate(p['lines'], 1)).rstrip(),
                     'Page SHA-256 `' + p['sha256'] + '`']
            if 'ocr' in [r['mode'] for r in event['readings']]:
                lines.append('The early transcription contained a date error. See [[Digit corrected]].')
            lines.append('Back to [[' + QUESTION + ']].')
            add('Pages/' + dest, p['title'], lines)
        elif event['kind'] == 'correction':
            dest = event['title']
            before = next(r for e in package['events'] for r in e.get('readings', [])
                          if r['id'] == event['replaces'])
            after = event['readings'][0]
            page = pages[after['page']]
            add('Journal/' + dest, dest, [
                stamp, event['summary'], 'Simulated OCR · ' + before['text'],
                'Checked · ' + after['text'],
                f"[[{PAGES[page['id']]}]] · page {page['number']} · lines {after['lines'][0]}–{after['lines'][1]}",
                'Back to [[' + QUESTION + ']].',
            ])
        else:
            dest = event['author']
            add('Readings/' + dest, dest, [
                stamp, '**' + event['position'] + '**', event['summary'],
                'Evidence · [[Guide 1926]], [[Guide 1954]], [[The Mere Post]], [[Digit corrected]].',
                'Back to [[' + QUESTION + ']].',
            ])
        intro.append(f"{event['recorded']} · [[{dest}]] · {event['summary']}")
    intro.append('Release digest `' + package['head'] + '`')
    add(QUESTION, 'When did Saltglass Bridge open?', intro)
    return entries


def zip_notes(entries):
    """Match Brane's fixed ZIP32 headers, UTF-8 flag, store-only and no extras."""
    local = bytearray()
    central = bytearray()
    for path, body in sorted(entries.items()):
        name = path.encode()
        # Fixed DOS date 1980-01-01, the earliest representable ZIP date.
        fields = (20, 0x800, 0, 0, 33, crc32(body), len(body), len(body), len(name), 0)
        central += pack('<I6H3I5H2I', 0x02014B50, 20, *fields, 0, 0, 0, 0, len(local)) + name
        local += pack('<I5H3I2H', 0x04034B50, *fields) + name + body
    end = pack('<I4H2IH', 0x06054B50, 0, 0, len(entries), len(entries), len(central), len(local), 0)
    return bytes(local + central + end)


def bundle(records):
    package = project(records)
    journal = package['events']
    before = dict(package, head=digest(journal[2]), events=journal[:3])
    patch = dict(schema=SCHEMA, base=before['head'], head=digest(journal[3]), events=journal[3:4])
    archive = zip_notes(notes(package))
    html = (HERE / 'reader.html').read_text(encoding='utf-8')
    for key, value in [
        ('__NOTE_ZIP__', base64.b64encode(archive).decode('ascii')),
        ('__ARCHIVE__', canonical(package).decode().replace('<', '\\u003c')),
    ]:
        check(html.count(key) == 1, 'Expected one template marker')
        html = html.replace(key, value)
    scripts = re.findall(r'<script(?: [^>]*)?>(.*?)</script>', html, re.S)
    check(len(scripts) == 2 and html.count('__HASHES__') == 1, 'Unexpected scripts')
    hashes = ["'sha256-" + base64.b64encode(sha256(s.encode()).digest()).decode() + "'" for s in scripts]
    html = html.replace('__HASHES__', ' '.join(hashes))
    return {
        'Brane-History.html': html.encode(),
        'Saltglass.zip': archive,
        'Saltglass.json': canonical(package) + b'\n',
        'Before.json': canonical(before) + b'\n',
        'Correction.json': canonical(patch) + b'\n',
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='A new output directory')
    destination = parser.parse_args().output
    files = bundle(load(HERE / 'archive.json'))
    destination.mkdir(parents=True, exist_ok=False)
    for name, content in files.items():
        with (destination / name).open('xb') as stream:
            stream.write(content)
        print(f'{name}  {len(content):,} bytes')


if __name__ == '__main__':
    main()
