"""Read the Saltglass demonstration independently, using only Python's standard library."""
import argparse
from datetime import date
from hashlib import sha256
import json
from pathlib import Path
import re

SCHEMA = 'brane.saltglass.v1'
ROOT = '0' * 64


def check(condition, message):
    if not condition:
        raise ValueError(message)


def canonical(obj):
    return json.dumps(obj, ensure_ascii=False, allow_nan=False, sort_keys=True,
                      separators=(',', ':')).encode('utf-8')


def digest(event):
    return sha256(canonical(event)).hexdigest()


def load(path):
    def unique(pairs):
        obj = dict(pairs)
        check(len(obj) == len(pairs), 'Repeated JSON key')
        return obj
    return json.loads(Path(path).read_bytes(), object_pairs_hook=unique)


def page_bytes(page):
    return ('\n'.join(page['lines']) + '\n').encode('utf-8')


def fields(obj, names):
    check(type(obj) is dict and set(obj) == set(names.split()), 'Unexpected fields')


def day(value):
    check(type(value) is str, 'Invalid date')
    try:
        parsed = date.fromisoformat(value)
    except ValueError as error:
        raise ValueError('Invalid date') from error
    check(parsed.isoformat() == value, 'Invalid date')
    return value


def label(value):
    check(type(value) is str and value.strip() and value.isprintable(), 'Invalid one-line text')


def replay(package):
    """Validate all records and yield the active readings after each event."""
    fields(package, 'schema head events')
    check(package['schema'] == SCHEMA, 'Unsupported schema')
    check(type(package['events']) is list and package['events'], 'Empty journal')
    ids, pages, active = set(), {}, {}
    previous, last = ROOT, ''

    def register(key):
        check(isinstance(key, str) and re.fullmatch('[a-z][a-z0-9-]{0,40}', key), 'Invalid ID')
        check(key not in ids, 'Repeated ID')
        ids.add(key)

    for event in package['events']:
        check(type(event) is dict and type(event.get('kind')) is str, 'Invalid event')
        extra = {'catalogue': 'page readings', 'correction': 'replaces readings',
                 'opinion': 'position cites'}.get(event.get('kind'))
        check(extra, 'Unknown event kind')
        fields(event, 'id recorded title author summary parent kind ' + extra)
        check(event['parent'] == previous, 'Broken history')
        register(event['id'])
        for field in ('title', 'author', 'summary'):
            label(event[field])
        last_seen = day(event['recorded'])
        check(last_seen >= last, 'Archive time moved backwards')
        last, previous = last_seen, digest(event)
        if event['kind'] == 'catalogue':
            page = event['page']
            fields(page, 'id title edition published number lines sha256')
            register(page['id'])
            label(page['title'])
            label(page['edition'])
            check(type(page['number']) is int and page['number'] > 0, 'Bad page number')
            check(day(page['published']) <= last, 'Issue postdates receipt')
            check(type(page['lines']) is list and page['lines'], 'Empty page')
            for text in page['lines']:
                label(text)
            check(sha256(page_bytes(page)).hexdigest() == page['sha256'], 'Changed page')
            pages[page['id']] = page
        if event['kind'] == 'opinion':
            label(event['position'])
            refs = event['cites']
            check(type(refs) is list and refs and len(set(refs)) == len(refs)
                  and set(refs) <= active.keys(), 'Unresolved evidence')
        else:
            items = event['readings']
            check(type(items) is list and items, 'Missing reading')
            for reading in items:
                fields(reading, 'id page lines text mode year event')
                register(reading['id'])
                label(reading['text'])
                label(reading['event'])
                check(reading['page'] in pages, 'Unknown page')
                page = pages[reading['page']]
                span = reading['lines']
                check(type(span) is list and len(span) == 2 and all(type(i) is int for i in span)
                      and 1 <= span[0] <= span[1] <= len(page['lines']), 'Invalid line span')
                original = ' '.join(page['lines'][span[0]-1:span[1]])
                mode, text, year = reading['mode'], reading['text'], reading['year']
                check(type(year) is int and 1000 <= year <= 9999 and
                      re.findall(r'\b[0-9]{4}\b', text) == [str(year)], 'Year mismatch')
                # The fixture permits one simulated OCR error in a year.
                if mode == 'ocr':
                    check(original != text and re.sub(r'\b[0-9]{4}\b', 'YEAR', original) ==
                          re.sub(r'\b[0-9]{4}\b', 'YEAR', text), 'Unlabeled OCR difference')
                else:
                    check(mode == 'checked' and text == original, 'Text differs from page')
                if event['kind'] == 'correction':
                    old = active.pop(event['replaces'], None)
                    check(len(items) == 1 and old and old['mode'] == 'ocr' and mode == 'checked'
                          and all(old[k] == reading[k] for k in ('event', 'page', 'lines')),
                          'Invalid correction')
                else:
                    check(event['page']['id'] == reading['page'], 'Wrong edition')
                active[reading['id']] = reading
        yield event, dict(active)
    check(previous == package['head'], 'Incorrect head')


def validate(package):
    # Exhaust the generator before presenting any prefix, including the head check.
    return list(replay(package))


def merge(package, patch):
    validate(package)
    fields(patch, 'schema base head events')
    check(patch['schema'] == SCHEMA and type(patch['events']) is list
          and patch['events'], 'Invalid patch')
    events = package['events']
    if package['head'] == patch['head']:
        check(events[-len(patch['events']):] == patch['events'] and
              patch['base'] == patch['events'][0]['parent'], 'Incompatible duplicate')
        return package
    check(package['head'] == patch['base'], 'Patch must extend this release')
    result = dict(package, events=events + patch['events'], head=patch['head'])
    validate(result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--apply', type=Path, help='Append the supplied journal patch in memory')
    parser.add_argument('--through', type=day, help='Include records through this archive date')
    parser.add_argument('--published', type=day, help='Filter sources by latest issue date')
    parser.add_argument('--year', type=int, help='Filter readings by reported event year')
    parser.add_argument('--save', type=Path, help='Save the replayed release before source filters')
    parser.add_argument('--pages', type=Path, help='Recover page texts for this release in a new folder')
    parser.add_argument('--head', help='Require this independently trusted input digest')
    args = parser.parse_args()
    package = load(args.archive)
    if args.head:
        check(package['head'] == args.head, 'Unexpected release')
    if args.apply:
        package = merge(package, load(args.apply))
    states = validate(package)
    states = [(e, a) for e, a in states if not args.through or e['recorded'] <= args.through]
    check(states, 'No records by that date')
    last, active = states[-1]
    pages = {e['page']['id']: e['page'] for e, _ in states if 'page' in e}
    if args.pages:
        args.pages.mkdir(parents=True, exist_ok=False)
        for page in pages.values():
            with (args.pages / (page['id'] + '.txt')).open('xb') as out:
                out.write(page_bytes(page))
    print('Fictional archive through', last['recorded'], digest(last))
    visible = set()
    for e, _ in states:
        for r in e.get('readings', []):
            page = pages[r['page']]
            if (r['id'] not in active or (args.published and page['published'] > args.published)
                    or (args.year is not None and args.year != r['year'])):
                continue
            visible.add(r['id'])
            print(r['id'], r['mode'], r['year'], '·', r['text'])
            print('  ', page['title'], '·', page['published'], '· page', page['number'],
                  '· lines', *r['lines'], '· recorded', e['recorded'])
        if e['kind'] == 'opinion' and set(e['cites']) <= visible:
            print(e['author'], '·', e['position'], '·', e['summary'])
    if args.save:
        snapshot = dict(package, head=digest(last), events=[e for e, _ in states])
        validate(snapshot)
        with args.save.open('xb') as out:
            out.write(canonical(snapshot) + b'\n')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, TypeError, OSError, KeyError, AttributeError) as error:
        raise SystemExit('Cannot replay archive. ' + str(error)) from error
