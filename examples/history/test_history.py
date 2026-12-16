"""Local release checks. All edits, including the private record, are transient."""
from base64 import b64decode
from copy import deepcopy
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

import build
from read import ROOT, digest, load, merge, page_bytes, validate


def rechain(package):
    """Simulate a bad producer that recomputes every digest after an edit."""
    parent = ROOT
    for event in package['events']:
        event['parent'] = parent
        parent = digest(event)
    package['head'] = parent


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.records = load(build.HERE / 'archive.json')
        self.files = build.bundle(self.records)
        self.journal = json.loads(self.files['Saltglass.json'])
        self.before = json.loads(self.files['Before.json'])
        self.delta = json.loads(self.files['Correction.json'])

    def test_replay(self):
        states = validate(self.journal)
        self.assertEqual([len(r) for _, r in states], [1, 2, 4, 4, 4, 4])
        self.assertEqual([r['year'] for r in states[1][1].values()], [1911, 1912])
        self.assertEqual(states[2][1]['ocr']['year'], 1910)
        self.assertNotIn('ocr', states[3][1])
        self.assertEqual(states[3][1]['train']['year'], 1911)
        self.assertEqual(states[3][1]['train']['page'], states[2][1]['ocr']['page'])
        self.assertEqual(states[3][1], states[-1][1])
        self.assertEqual(states[4][0]['cites'], states[5][0]['cites'])
        self.assertNotEqual(states[4][0]['position'], states[5][0]['position'])

    def test_detached_reader(self):
        # No build script, source fixture, HTML, or Rust library on this path.
        with TemporaryDirectory() as sandbox:
            tmp = Path(sandbox)
            shutil.copyfile(build.HERE / 'read.py', tmp / 'read.py')
            for name, body in self.files.items():
                if name.endswith('.json'):
                    (tmp / name).write_bytes(body)

            def run(*args, fail=False):
                output = subprocess.run([sys.executable, '-I', '-B', 'read.py', *args],
                                        cwd=tmp, capture_output=True, text=True, encoding='utf-8')
                self.assertEqual(output.returncode, int(fail), output.stderr)
                return output.stdout

            args = ('Saltglass.json', '--head', build.REVIEWED_HEAD, '--published', '1912-12-31')
            old = run(*args, '--through', '2024-02-03', '--year', '1910', '--save', 'old.json')
            self.assertIn('ocr ocr 1910', old)
            self.assertNotIn('ceremony', old)
            self.assertEqual((tmp / 'old.json').read_bytes(), self.files['Before.json'])
            self.assertNotIn('train checked', run(*args, '--through', '2011-08-29'))
            self.assertIn('train checked 1911', run(*args, '--year', '1911'))
            self.assertNotIn('ocr ocr', run(*args, '--year', '1910'))
            run('Before.json', '--apply', 'Correction.json', '--save', 'after.json', '--pages', 'texts')
            self.assertEqual(load(tmp / 'after.json'), merge(self.before, self.delta))
            for event in self.before['events']:
                p = event['page']
                recovered = (tmp / 'texts' / (p['id'] + '.txt')).read_bytes()
                self.assertEqual(sha256(recovered).hexdigest(), p['sha256'])
                self.assertEqual(recovered, page_bytes(p))
            run('Saltglass.json', '--head', ROOT, fail=True)
            run('Saltglass.json', '--save', 'old.json', fail=True)
            self.assertEqual((tmp / 'old.json').read_bytes(), self.files['Before.json'])
            (tmp / 'dup.json').write_text('{"a":0,"a":1}', encoding='utf-8')
            run('dup.json', fail=True)

    def test_patch_only_appends_once(self):
        original = deepcopy(self.before)
        after = merge(self.before, self.delta)
        self.assertEqual(self.before, original)
        self.assertEqual(after['events'], self.journal['events'][:4])
        self.assertEqual(after, merge(after, self.delta))
        with self.assertRaises(ValueError):
            merge(self.journal, self.delta)
        wrong = deepcopy(self.delta)
        wrong['events'][0]['summary'] += '!'
        for package in (self.before, after):
            with self.assertRaises(ValueError):
                merge(package, wrong)

    def test_reproducible_and_self_contained(self):
        self.assertEqual(self.files, build.bundle(self.records))
        html = self.files['Brane-History.html']
        scripts = re.findall(br'<script(?: [^>]*)?>(.*?)</script>', html, re.S)
        self.assertEqual(len(scripts), 2)
        self.assertNotIn(b"script-src 'unsafe-inline'", html)
        self.assertEqual([sha256(script).digest() for script in scripts],
                         [b64decode(x, validate=True) for x in re.findall(br"'sha256-([^']+)'", html)])
        payload = re.search(br'<script type="application/json" id="data">(.*?)</script>', html)
        self.assertEqual(payload.group(1) + b'\n', self.files['Saltglass.json'])
        encoded = re.search(br'data:application/zip;base64,([^"]+)', html)
        self.assertEqual(b64decode(encoded.group(1), validate=True), self.files['Saltglass.zip'])
        self.assertNotRegex(html, br'(src|href)="(https?:)?//')
        with ZipFile(BytesIO(self.files['Saltglass.zip'])) as z:
            self.assertIsNone(z.testzip())
            self.assertEqual(z.namelist(), sorted(build.notes(self.journal)))
            stems = {Path(name).stem for name in z.namelist()}
            self.assertEqual(len(stems), 7)
            targets = []
            for name in z.namelist():
                text = z.read(name).decode('utf-8')
                targets.extend(re.findall(r'\[\[([^\]]+)\]\]', text))
            self.assertEqual(len(targets), 28)
            self.assertEqual(set(targets), stems)

    def test_private_record_cannot_affect_release(self):
        canary = secrets.token_hex(24)
        private = dict(self.records[1], visibility='private', id='hidden', summary=canary)
        for index in (0, 2, 6):
            records = self.records[:index] + [private] + self.records[index:]
            actual = build.bundle(records)
            self.assertEqual(actual, self.files)
            for data in actual.values():
                self.assertNotIn(canary.encode(), data)
        with self.assertRaises(ValueError):
            build.bundle(self.records + [dict(private, visibility='unlisted')])
        # A new phrase in a public record still needs explicit review.
        with self.assertRaisesRegex(ValueError, 'Public content changed'):
            build.bundle([dict(self.records[0], summary=canary)] + self.records[1:])

    def test_tampering_with_history(self):
        package = deepcopy(self.journal)
        package['events'][0]['summary'] += '!'
        with self.assertRaisesRegex(ValueError, 'Broken history'):
            validate(package)
        package = deepcopy(self.journal)
        package['events'][-1]['summary'] += '!'
        with self.assertRaisesRegex(ValueError, 'Incorrect head'):
            validate(package)

    def test_bad_inputs_even_with_consistent_hashes(self):
        cases = [
            (0, ['page', 'lines', 1], 'Different page.', 'Changed page'),
            (0, ['page', 'id'], '../walk', 'Invalid ID'),
            (0, ['readings', 0, 'lines'], [1, 7], 'Invalid line span'),
            (1, ['id'], 'r01', 'Repeated ID'),
            (1, ['recorded'], '2000-02-30', 'Invalid date'),
            (1, ['recorded'], '2000-02-02', 'moved backwards'),
            (1, ['page', 'published'], '2020-03-17', 'postdates receipt'),
            (1, ['readings', 0, 'year'], 1911, 'Year mismatch'),
            (1, ['readings', 0, 'text'], 'Invented 1912.', 'Text differs'),
            (2, ['readings', 0, 'text'], 'Invented 1910.', 'OCR difference'),
            (3, ['replaces'], 'first', 'Invalid correction'),
            (4, ['cites'], ['ocr'], 'Unresolved evidence'),
            (5, ['cites'], ['hidden'], 'Unresolved evidence'),
            (5, ['cites'], ['first', 'first'], 'Unresolved evidence'),
            (5, ['unknown'], 'Unreviewed', 'Unexpected fields'),
        ]
        for index, path, value, reason in cases:
            with self.subTest(index=index, path=path, reason=reason):
                package = deepcopy(self.journal)
                target = package['events'][index]
                for key in path[:-1]:
                    target = target[key]
                target[path[-1]] = value
                rechain(package)
                with self.assertRaisesRegex(ValueError, reason):
                    validate(package)


if __name__ == '__main__':
    unittest.main()
