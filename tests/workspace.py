"""Verify suggestions, playback continuity, ZIP checks and concurrent saves."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
STUDIO = Path(os.environ.get('BRANE_STUDIO', root / 'Brane.html')).resolve()
with sync_playwright() as pw, TemporaryDirectory() as work:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME_BIN') or None)
    ctx = browser.new_context(viewport={'width':1440,'height':960})
    errors = []
    requests = []
    ctx.on('request',lambda r:requests.append(r.url))
    def open_app():
        p = ctx.new_page()
        p.on('pageerror',lambda error:errors.append(str(error)))
        p.set_default_timeout(5000)
        p.goto(STUDIO.as_uri())
        p.wait_for_selector('#md .bp-card[data-wave="ready"]')
        return p
    def until(page, expr):
        for _ in range(180):
            if page.evaluate(expr):
                return
            page.wait_for_timeout(25)
        raise AssertionError([expr, page.inner_text('body')[-800:],errors])
    def shot(name):
        if os.getenv('SHOTS'):
            page.screenshot(path=os.getenv('SHOTS')+'/'+name+'.png')
    page = open_app()
    second = open_app()
    click, ev = page.click, page.evaluate
    click('#right [data-do=discover]')
    page.wait_for_selector('.suggested')
    assert 'North pier' in page.inner_text('#dialogBody')
    shot('related')
    click('#dialog [data-do=close]')
    click('.bp-play')
    until(page,'playerTime(files.findIndex(f=>f.kind==="track"))>0.05')
    click('.modes [data-mode=graph]')
    page.wait_for_selector('#bp-now[data-playing=true]')
    t=ev('playerTime(files.findIndex(f=>f.kind==="track"))')
    until(page,f'playerTime(files.findIndex(f=>f.kind==="track"))>{t+0.15}')
    shot('listening')
    click('.bp-now-toggle')
    click('.bp-now-open')
    page.wait_for_selector('#md .bp-seek:enabled')
    assert ev('playerTime(files.findIndex(f=>f.kind==="track"))')>=t
    click('#md .findsounds')
    page.wait_for_selector('.suggested')
    assert 'Glass Tide' in page.inner_text('#dialogBody')
    assert '30 seconds' in page.inner_text('#dialogBody')
    shot('sounds')
    click('#dialog [data-do=close]')
    click('#md .credits button:has-text("Low Water")')
    shot('album')
    click('.bp-now-close')
    assert not page.locator('#bp-now').count()
    print('Related notes, audio analysis, continuous playback and transport controls passed')
    click('#files [title="Research/The ninth signal.md"]')
    click('.modes [data-mode=edit]')
    click('#togglePreview')
    assert page.is_visible('#editPreview h1')
    page.fill('#editor','A linked [[Kestrel]] and a final revision')
    ev("editor.setSelectionRange(0,1)")
    page.press('#editor','Control+b')
    assert page.input_value('#editor').startswith('**A**')
    page.press('#editor','Control+s')
    until(page,"document.querySelector('#editPreview strong')?.textContent==='A'")
    assert page.inner_text('#editPreview strong')=='A'
    click('#editPreview [data-link]')
    assert page.inner_text('#md h1')=='Kestrel'
    print('Split preview, immediate save and active preview links passed')
    def draft(p,title):
        p.click('[data-do=new]')
        p.fill('#create input',title)
        p.click('#create button')
        p.keyboard.type('Two separate sessions.')
        p.click('#editing [data-do=save]')
    draft(page,'First')
    assert not ev('changed()')
    draft(second,'Second')
    second.wait_for_selector('#dialog[open]')
    assert 'another tab' in second.inner_text('#dialogBody')
    assert second.evaluate('files[current].base===null')
    assert ev("JSON.parse(localStorage.getItem(sampleKey)).some(x=>x.path==='First.md')")
    assert ev("!JSON.parse(localStorage.getItem(sampleKey)).some(x=>x.path==='Second.md')")
    with page.expect_download() as dl:
        click('#vaultBackup')
    zip_path=Path(work)/'Vault.zip'
    dl.value.save_as(zip_path)
    click('#left .vault')
    with page.expect_file_chooser() as picker:
        click('[data-do=openZip]')
    picker.value.set_files(zip_path)
    until(page,"kind==='snapshot'&&!busy")
    assert ev("files.length===17&&files.some(x=>x.path==='First.md')")
    click('#files [title="Music/Glass Tide.mp3"]')
    page.wait_for_selector('#md .bp-card[data-wave=ready]')
    bad=bytearray(zip_path.read_bytes())
    bad[85]^=1
    corrupt=Path(work)/'bad.zip'
    corrupt.write_bytes(bad)
    page.locator('#zipPicker').set_input_files(corrupt)
    until(page,"document.getElementById('toast').textContent.includes('could not be opened')")
    assert ev("kind==='snapshot'&&name(current)==='Glass Tide'")
    print('Cross-tab save guard, direct ZIP reload and corrupt archive refusal passed')
    # Intercept the test origin in-process, without contacting a web server.
    page.route('https://brane.test/',lambda r:r.fulfill(path=STUDIO,content_type='text/html'))
    page.goto('https://brane.test/')
    page.wait_for_selector('#md h1')
    page.on('dialog',lambda d:d.accept())
    ev("""async()=>{
        const root=await navigator.storage.getDirectory();
        const vault=await root.getDirectoryHandle('Vault',{create:true});
        await vault.getFileHandle('Start.md',{create:true});
        const dir=await vault.getDirectoryHandle('Music',{create:true});
        window.testDir=dir;
        window.showDirectoryPicker=async()=>vault;
    }""")
    click('[data-do=open]')
    until(page,"kind==='folder'&&!busy")
    page.locator('#mediaPicker').set_input_files([root/'demo/Music/Before the Beacon.mp3', root/'demo/Music/Glass Tide.mp3'])
    until(page,"!busy&&files.filter(x=>x.temporary).length===2")
    ev("""async()=>{
        const out=await (await window.testDir.getFileHandle('Glass Tide.mp3',{create:true})).createWritable();
        await out.write('original bytes');await out.close()
    }""")
    click('#md [data-do=keepMedia]')
    until(page,"!busy&&files.filter(x=>x.temporary).length===1")
    assert ev("testDir.getFileHandle('Glass Tide.mp3').then(h=>h.getFile()).then(f=>f.text())")=='original bytes'
    assert ev("testDir.getFileHandle('Before the Beacon.mp3').then(h=>h.getFile()).then(f=>f.size)")== (root/'demo/Music/Before the Beacon.mp3').stat().st_size
    assert not errors,errors
    assert all(x.startswith(('blob:','file:')) or x=='https://brane.test/' for x in requests),requests
    print('Folder media copy and collision refusal passed')
    browser.close()
