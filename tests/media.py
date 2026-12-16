"""Run offline media, graph and ZIP round trips in a fresh Chromium profile."""
import base64
import hashlib
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import wave
from zipfile import ZipFile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
STUDIO = Path(os.environ.get('BRANE_STUDIO', ROOT / 'Brane.html')).resolve()
FIRST = 'Music/Before the Beacon.mp3'
SECOND = 'Music/Glass Tide.mp3'


def test_media():
    with sync_playwright() as playwright, TemporaryDirectory() as work:
        browser = playwright.chromium.launch(executable_path=os.getenv('CHROME_BIN') or None)
        page = browser.new_page(viewport={'width': 1360, 'height': 900})
        page.set_default_timeout(6000)
        errors, requests = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('request', lambda req: requests.append(req.url))
        page.goto(STUDIO.as_uri())
        page.wait_for_selector('#md h1')
        click, ev = page.click, page.evaluate

        def until(condition):
            # The app CSP intentionally disallows eval-based wait_for_function.
            for _ in range(200):
                if ev(condition):
                    return
                page.wait_for_timeout(30)
            raise AssertionError((condition, errors, page.inner_text('body')))

        def open_file(path):
            click(f'#files .note[title="{path}"]')

        def mode(value):
            click(f'.modes [data-mode="{value}"]')

        def create_draft(suffix):
            path = page.input_value('#create input') + '.md'
            click('#create button')
            page.wait_for_selector('#editor')
            page.keyboard.insert_text(suffix)
            return path, page.input_value('#editor')

        click('[data-do=theme]')
        cards = page.locator('.paletteCard')
        assert cards.count() >= 8
        colors = set()
        for card in cards.all():
            card.click()
            assert ev('document.body.dataset.theme') == card.locator('input').get_attribute('data-palette')
            colors.add(ev("getComputedStyle(document.body).getPropertyValue('--bg')"))
        assert len(colors) >= 8
        selected = ev('document.body.dataset.theme')
        click('#appearancePanel [data-do=close]')
        page.reload()
        page.wait_for_selector('#md h1')
        assert ev('document.body.dataset.theme') == selected

        mode('graph')
        assert page.locator('.network .bm-track:visible').count() == 2
        for kind in ['track', 'artist', 'album']:
            selector = f'.network .bm-{kind}:visible'
            n = page.locator(selector).count()
            assert n > 0
            click(f'.bm-filters [data-kind={kind}]')
            assert page.locator(selector).count() == 0
            click(f'.bm-filters [data-kind={kind}]')
            assert page.locator(selector).count() == n
        click('[data-zoom=in]')
        assert page.inner_text('[data-zoom=reset]') == '125%'
        click('[data-zoom=reset]')
        assert page.inner_text('[data-zoom=reset]') == '100%'
        print(f'{len(colors)} palettes, persistence, typed graph filtering and zoom passed')

        # Exercise Chromium's actual decoder and clock, including keyboard seek.
        open_file(FIRST)
        page.wait_for_selector('#md .bp-seek:enabled')
        click('#md .bp-play')
        until('playerTime(current) > 0.15')
        click('#md .bp-play')
        page.wait_for_selector('#md .bp-card[data-playing=false]')
        before = ev('playerTime(current)')
        page.press('#md .bp-seek', 'ArrowRight')
        until(f'Math.abs(playerTime(current) - {before} - 5) < 0.05')
        time = ev('playerTime(current)')
        click('#md .bp-stamp')
        stamp, text = create_draft('Listen for the change in harmony.')
        assert stamp.startswith('Annotations/') and FIRST in text
        stamp_time = float(re.search(r'#t=(\d+\.\d+)', text).group(1))
        assert abs(stamp_time - time) < 0.02
        mode('read')
        click('#md .musicLink')
        until(f'Math.abs(playerTime(current) - {stamp_time}) < 0.04')
        assert ev('files[current].path') == FIRST

        click('#md .credits button:has-text("Low Water")')
        assert ev('files[current].kind') == 'album'
        assert page.locator('#md .songRow').count() == 2
        click('#md .songRow:has-text("Glass Tide")')
        assert ev('files[current].path') == SECOND
        mode('trace')
        first = page.locator(f'#files .note[title="{FIRST}"]').get_attribute('data-id')
        page.select_option('#to', first)
        evidence = page.locator('#trace .evidence')
        assert evidence.count() == 2
        for item in evidence.all():
            assert 'metadata' in item.inner_text().lower()
            assert 'line 0' not in item.inner_text().lower()
        for export in ['brief', 'outline']:
            with page.expect_download() as drop:
                click(f'#trace [data-do={export}]')
            generated = drop.value.path().read_text(encoding='utf-8').lower()
            assert 'metadata' in generated and 'line 0' not in generated
        click('#trace .evidence button >> nth=0')
        page.wait_for_selector('#md .bp-seek:enabled')
        print('MP3 playback, seek, timestamp draft, return, album navigation and Trace exports passed')

        # Make a temporary local audio clip and an image, outside the vault.
        work = Path(work)
        audio = work / 'Field recording.wav'
        with wave.open(str(audio), 'wb') as stream:
            stream.setparams((1, 2, 8000, 8000, 'NONE', 'not compressed'))
            stream.writeframes(bytes(16000))
        image = work / 'Shoreline.png'
        image.write_bytes(base64.b64decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='))
        track = 'Music/' + audio.name
        picture = 'Attachments/' + image.name
        page.locator('#mediaPicker').set_input_files([audio, image])
        until('!busy && files[current].path === "Music/Field recording.wav"')
        page.wait_for_selector('#md .bp-seek:enabled')
        click('#md [data-do=connect]')
        page.fill('#peer', 'Shoreline')
        click('#peers [data-peer]')
        connection, link = create_draft('A field recording from this shore.')
        assert picture in link and track in link
        mode('read')
        click('#md [data-link]:has-text("Shoreline")')
        until('document.querySelector("#md .picture")?.naturalWidth === 1')
        assert ev('files[current].path') == picture
        # Both Markdown drafts remain unsaved at the time of export.
        assert ev('files.filter(dirty).length') == 2
        with page.expect_download() as archive:
            click('#vaultBackup')
        restored = work / 'restored'
        expected = {stamp: text.encode(), connection: link.encode(),
                    picture: image.read_bytes(), track: audio.read_bytes(),
                    FIRST: (ROOT / 'demo' / FIRST).read_bytes(),
                    SECOND: (ROOT / 'demo' / SECOND).read_bytes()}
        with ZipFile(archive.value.path()) as z:
            assert z.testzip() is None
            assert not any(name.startswith(('@Albums/', '@Artists/')) for name in z.namelist())
            for path, data in expected.items():
                assert z.read(path) == data, path
            z.extractall(restored)
        # Start fresh to rule out any in-memory draft or blob surviving a reload.
        other = browser.new_page()
        other.set_default_timeout(6000)
        other.on('pageerror', lambda e: errors.append(str(e)))
        other.on('request', lambda req: requests.append(req.url))
        other.goto(STUDIO.as_uri())
        other.wait_for_selector('#md h1')
        other.locator('#picker').set_input_files(restored)
        other.wait_for_selector(f'#files .note[title="{connection}"]')
        assert other.evaluate('kind') == 'snapshot'
        for path, data in expected.items():
            actual = other.evaluate("""async path => {
                const f = files.find(x => x.path === path);
                const data = f.blob ? await f.blob.arrayBuffer() : new TextEncoder().encode(f.text);
                return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
            }""", path)
            assert bytes(actual) == hashlib.sha256(data).digest(), path
        other.click(f'#files .note[title="{stamp}"]')
        other.click('#md .musicLink')
        other.wait_for_selector('#md .bp-seek:enabled')
        assert abs(other.evaluate('playerTime(current)') - stamp_time) < 0.04
        other.click(f'#files .note[title="{connection}"]')
        assert other.locator('#md [data-link]').count() == 2
        assert not other.locator('#md .missing').count()
        assert not errors, errors
        assert not [u for u in requests if u.startswith(('http:', 'https:'))], requests
        print('WAV and PNG import, connection, ZIP, SHA-256, snapshot links and offline checks passed')
        browser.close()


if __name__ == '__main__':
    test_media()
