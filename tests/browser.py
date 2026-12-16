"""Exercise the bundled app. Uses Chromium's isolated OPFS for folder writes."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
STUDIO = Path(os.environ.get('BRANE_STUDIO', root / 'Brane.html')).resolve()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROME_BIN') or None)
    page = browser.new_page(viewport={'width': 1360, 'height': 900})
    errors = []
    requests = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda req: requests.append(req.url))
    page.set_default_timeout(3500)
    page.goto(STUDIO.as_uri())
    page.wait_for_selector('#md h1')
    click, fill, ev = page.click, page.fill, page.evaluate
    def until(expr):
        for _ in range(100):
            if ev(expr): return
            page.wait_for_timeout(25)
        raise AssertionError(page.inner_text("body"))
    def switch(mode):
        click('.modes [data-mode="'+mode+'"]')
    def shot(name):
        if os.getenv('SHOTS'):
            page.screenshot(path=os.getenv('SHOTS')+'/'+name+'.png')
    assert page.inner_text('#md h1')=='The ninth signal'
    assert page.locator('#files .note').count()==16
    switch('trace')
    assert page.locator('.evidence').count()==4
    assert 'Album · Low Water' in page.inner_text('#trace')
    assert 'Side B' in page.inner_text('#trace')
    shot('musical-trace')
    page.select_option('#to',label='Places/Bell room')
    assert page.locator('.evidence').count()==3
    shot('trace')
    with page.expect_download() as dl:
        click('[data-do=brief]')
    assert 'Places/North pier.md, line 3' in dl.value.path().read_text()
    with page.expect_download() as draft:
        click('[data-do=outline]')
    outline = draft.value.path().read_text()
    assert 'Beat 3' in outline and 'Places/Kestrel.md · line 6' in outline
    click('.evidence button >> nth=1')
    assert 'North pier' in ev('editor.value.slice(editor.selectionStart,editor.selectionEnd)')
    click('[data-do=back]')
    switch('graph')
    assert page.locator('.network .node').count()==16
    shot('graph')
    click('.network .node >> nth=2')
    click('[data-do=back]')
    click('#md [data-link] >> nth=0')
    assert page.inner_text('#md h1')=='Kestrel'
    click('[data-do=back]')
    fill('#q','path:Research #radio')
    assert page.locator('#files .note').count()==1
    fill('#q','')
    click('[data-do=new]')
    fill('#create input','Testing/Notes')
    click('#create button')
    page.keyboard.type('Start [[')
    fill('#find','ninth signal')
    page.keyboard.press('Enter')
    assert '[[Research/The ninth signal]]' in page.input_value('#editor')
    switch('read')
    assert page.locator('#md [data-link]').count()==1
    click('#dirty')
    page.reload()
    page.wait_for_selector('#md h1')
    assert page.locator('#files .note').count()==17
    page.set_viewport_size({'width':390,'height':844})
    shot('mobile')
    click('#showLeft')
    click('#files .note >> nth=0')
    assert page.inner_text('#md h1')=='Eli Voss'
    click('[data-do=context]')
    assert page.is_visible('#right')
    page.mouse.click(15,250)
    page.set_viewport_size({'width':1360,'height':900})
    click('[data-do=theme]')
    shot('night')
    click('#dialog .dialoghead [data-do=close]')
    page.locator('#picker').set_input_files(root/'demo')
    until("kind==='snapshot'")
    switch('edit')
    fill('#editor','Edited snapshot')
    with page.expect_download() as dl:
        click('.primary[data-do=save]')
    assert dl.value.path().read_text()=='Edited snapshot'
    print('Sample, Trace, graph, search, mobile, editor and snapshot export passed')
    # Native folder chooser requires user interaction. Substitute only the picker.
    page.route("https://brane.test/",lambda r:r.fulfill(path=STUDIO,content_type="text/html"))
    page.goto("https://brane.test/")
    page.wait_for_selector("#md h1")
    page.on('dialog',lambda d:d.accept())
    ev("""async () => {
        const dir=await navigator.storage.getDirectory();
        const vault=await dir.getDirectoryHandle('Test',{create:true});
        window.showDirectoryPicker=async()=>vault;
        window.externalWrite=async (path,text)=>{
            const handle=await vault.getFileHandle(path,{create:true});
            const stream=await handle.createWritable();
            await stream.write(text);await stream.close()
        };
        await externalWrite('Alpha.md','\\ufeff# Alpha\\r\\n\\r\\n[[Beta]]');
        await externalWrite('Beta.md','Second');
        await externalWrite('ignored.txt','Non-Markdown');
        await externalWrite('.ignored.md','Hidden');
    }""")
    click('[data-do=open]')
    until("kind==='folder'")
    assert page.locator('#files .note').count()==2
    switch('edit')
    fill('#editor','# Alpha\n\n[[Beta]] revised')
    click('.primary[data-do=save]')
    until("!busy")
    assert not ev('changed()'),page.inner_text('body')
    assert ev('files[0].handle.getFile().then(readFile)')=='\ufeff# Alpha\r\n\r\n[[Beta]] revised'
    ev("externalWrite('Alpha.md','outside change')")
    fill('#editor','competing draft')
    click('.primary[data-do=save]')
    page.wait_for_selector('#dialog[open]')
    assert 'disk copy changed' in page.inner_text('#dialog')
    assert ev('files[0].handle.getFile().then(readFile)')=='outside change'
    click('[data-do=close]')
    click('[data-do=new]')
    fill('#create input','Nested/Created')
    click('#create button')
    click('.primary[data-do=save]')
    until("!busy")
    assert ev('files[current].handle.getFile().then(readFile)')=='# Created\n\n'
    click('[data-do=new]')
    fill('#create input','Race')
    click('#create button')
    ev("externalWrite('Race.md','different note')")
    click('.primary[data-do=save]')
    page.wait_for_selector('#dialog[open]')
    assert 'already exists' in page.inner_text('#dialog')
    assert not errors, errors
    assert all(r=='https://brane.test/' or r.startswith(('file:','blob:')) for r in requests), requests
    print('Folder load, save, BOM/CRLF, external change refusal, nested note creation, collision refusal and offline checks passed')
    browser.close()
