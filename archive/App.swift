// Tiny macOS shell. All storage and graph queries remain in Rust.
// --check deliberately creates no window or Dock item.
import AppKit
import WebKit
import Darwin

@main @MainActor
final class ArchiveApp: NSObject, NSApplicationDelegate {
    private static var instance: ArchiveApp?
    private var window: NSWindow?
    private var host: Host?
    private var browser: WKWebView?
    private var journalFolder: URL?
    private let check = CommandLine.arguments.dropFirst().elementsEqual(["--check"])
    private var started = Date()

    static func main() {
        signal(SIGPIPE, SIG_IGN)
        let delegate = ArchiveApp()
        instance = delegate
        delegate.report("Starting isolated check")
        if delegate.check {
            DispatchQueue.global(qos:.utility).asyncAfter(deadline:.now() + 32) {
                FileHandle.standardError.write(Data("Native self-check timed out.\n".utf8))
                exit(1)
            }
        }
        let app = NSApplication.shared
        app.setActivationPolicy(delegate.check ? .prohibited : .regular)
        app.delegate = delegate
        app.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            report("Preparing the bundled archive")
            let bundle = Bundle.main
            guard let tool = bundle.url(forAuxiliaryExecutable: "brane-store"),
                  let example = bundle.url(forResource: "Saltglass", withExtension: "jsonl"),
                  let cases = bundle.url(forResource: "Cases", withExtension: "jsonl"),
                  let markup = bundle.url(forResource: "Reader", withExtension: "html") else {
                throw Failure.invalid
            }
            let scratch = FileManager.default.temporaryDirectory
                .appendingPathComponent("brane-" + UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false,
                                                    attributes: [.posixPermissions: 0o700])
            journalFolder = scratch
            let sample = scratch.appendingPathComponent("example.db")
            _ = try Worker().run(tool, sample: (sample, example))
            report("Restored sample")
            let gui = Host(tool: tool, sample: sample, cases: cases, testing: check)
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.preferences.javaScriptCanOpenWindowsAutomatically = false
            config.userContentController.addScriptMessageHandler(gui, contentWorld: .page,
                                                                 name: "archive")
            let bounds = NSRect(x: 0, y: 0, width: 1270, height: 810)
            let page = WKWebView(frame: bounds, configuration: config)
            page.navigationDelegate = gui
            page.allowsBackForwardNavigationGestures = false
            page.allowsLinkPreview = false
            page.allowsMagnification = false
            gui.page = page
            host = gui
            browser = page
            let source = try String(contentsOf: markup, encoding: .utf8)
            gui.reload = { [weak page] in
                page?.loadHTMLString(source, baseURL: nil)
            }
            if !check {
                let screen = NSScreen.main?.visibleFrame.size ?? bounds.size
                let size = NSSize(width: min(bounds.width, screen.width - 30),
                                  height: min(bounds.height, screen.height - 50))
                let frame = NSRect(origin: .zero, size: size)
                let w = NSWindow(contentRect: frame, styleMask: [.titled, .closable,
                                                                 .miniaturizable, .resizable],
                                 backing: .buffered, defer: false)
                window = w
                w.title = "Brane Archive"
                w.isRestorable = false
                w.isReleasedWhenClosed = false
                w.contentMinSize = NSSize(width: 820, height: 550)
                w.appearance = NSAppearance(named: .darkAqua)
                w.contentView = page
                w.center()
                configureMenus()
                w.makeKeyAndOrderFront(nil)
                NSApp.activate(ignoringOtherApps: true)
            }
            report("Loading offline WebKit page")
            page.loadHTMLString(source, baseURL: nil)
            if check { poll() }
        } catch { finish(ok: false, message: "Could not open the bundled example.") }
    }

    private func configureMenus() {
        let bar = NSMenu()
        func add(_ name: String, _ entries: [(String, String, String)]) {
            let link = NSMenuItem()
            link.title = name
            bar.addItem(link)
            let menu = NSMenu(title: name)
            link.submenu = menu
            for (title, command, key) in entries {
                menu.addItem(withTitle: title, action: NSSelectorFromString(command), keyEquivalent: key)
            }
        }
        add("Brane Archive", [("Hide Brane Archive","hide:", "h"),("Quit Brane Archive","terminate:","q")])
        add("File", [("Open Database…","openArchive:","o"), ("Close", "performClose:", "w")])
        add("Edit", [("Undo","undo:","z"),("Cut","cut:","x"),("Copy","copy:","c"),("Paste","paste:","v"),
                     ("Select All","selectAll:","a"),("Find in Archive","focusSearch:","f")])
        NSApp.mainMenu = bar
    }

    @objc func openArchive(_ sender: Any?) {
        browser?.evaluateJavaScript("document.getElementById('open')?.click()")
    }
    @objc func focusSearch(_ sender: Any?) {
        browser?.evaluateJavaScript("document.getElementById('search')?.focus()")
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { teardown() }
    private func teardown() {
        host?.stop()
        browser?.configuration.userContentController.removeAllScriptMessageHandlers()
        if let folder = journalFolder {
            try? FileManager.default.removeItem(at: folder)
            journalFolder = nil
        }
    }

    // Direct WebKit self-test against the bundled sample. No local profiles,
    // user input, windows, custom URLs or system-wide events.
    private func report(_ text: String) {
        if check { FileHandle.standardError.write(Data((text + "\n").utf8)) }
    }

    private func poll() {
        guard Date().timeIntervalSince(started) < 24 else {
            finish(ok: false, message: "Reader self-check timed out.")
            return
        }
        browser?.evaluateJavaScript("document.body?.dataset.ready || document.getElementById('alert')?.textContent || ''") {
            [weak self] value, _ in
            guard let self else { return }
            if let status = value as? String, status == "yes" {
                self.report("Sample page ready")
                self.checkPage()
            } else if let status = value as? String, !status.isEmpty {
                self.finish(ok: false, message: "Reader setup failed. " + String(status.prefix(160)))
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.poll() }
            }
        }
    }

    private func checkPage() {
        let script = """
        const el=id=>document.getElementById(id);
        let step=0;
        const wait=async cb=>{step++;const started=Date.now();while(Date.now()-started<4400){if(cb())return;await new Promise(r=>setTimeout(r,45))}throw Error('timeout step '+step)};
        const check=(v,s)=>{if(!v)throw Error(s)};
        const path=year=>el('route').textContent.includes('Guide '+year);
        await wait(()=>path('1954') && el('page').textContent.includes('1912'));
        check(el('results').children.length===4,'initial page');
        el('prev').click();
        await wait(()=>path('1926') && el('page').textContent.includes('1911'));
        check(!path('1954') && !el('page').textContent.includes('1912'),'later reading');
        check(el('results').children.length===3,'historical page');
        check(el('nearby').disabled, 'new map leaked');
        el('route').querySelector('button[data-line]').click();
        await wait(()=>el('page').querySelector('[aria-current="location"]')?.textContent.includes('1911'));
        el('search').value='"in 1912"';el('search').dispatchEvent(new Event('input'));
        await wait(()=>el('results').children.length===0 && el('resultStatus').textContent.includes('No matches'));
        el('next').click();
        // The route and search reply can both arrive before the open note.
        // Wait for the actual map control instead of clicking a disabled button.
        await wait(()=>document.body.dataset.ready==='yes' && !el('nearby').disabled &&
          path('1954') && el('results').children.length===1);
        check(el('results').firstElementChild.dataset.path==='Guide 1954.md','quoted phrase');
        el('nearby').click();
        await wait(()=>el('map').querySelectorAll('[data-neighbor]').length>0);
        el('sample').click();
        await wait(()=>!el('cases').disabled && el('results').children.length===4 && path('1954'));
        el('cases').click();
        await wait(()=>!el('sample').disabled && el('vault').textContent==='Case archive' && el('route').textContent.includes('Queue saturation') && el('results').children.length===2);
        check(el('count').textContent.includes('6,100'),'case collection');
        el('revision').value='4';el('revision').dispatchEvent(new Event('change'));
        await wait(()=>document.body.dataset.ready==='yes' && el('route').textContent.includes('No link path'));
        el('prev').click();
        await wait(()=>el('route').textContent.includes('Wake delay') && el('page').textContent.includes('Wake delay'));
        el('sample').click();
        await wait(()=>!el('cases').disabled && el('results').children.length===4 && path('1954'));
        let rejected=0;
        for(const op of ['import','open','refresh','restore','unknown']){
          try{await window.webkit.messageHandlers.archive.postMessage(JSON.stringify({op}))}
          catch{rejected++}
        }
        check(rejected===5,'permission boundary');
        return 'PASS native WebKit, Rust, SQLite, two examples, six case revisions, citations, search, graph, reset and rejected requests';
        """
        browser?.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { [weak self] result in
            switch result {
            case let .success(value): self?.finish(ok: true, message: String(describing: value))
            case let .failure(error):
                self?.finish(ok: false, message: "Reader check failed. " + String(describing: (error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error.localizedDescription))
            }
        }
    }
    private func finish(ok: Bool, message: String) {
        if !check && !ok {
            let alert = NSAlert()
            alert.messageText = "Brane Archive"
            alert.informativeText = message
            alert.runModal()
        }
        teardown()
        print(message)
        exit(ok ? 0 : 1)
    }
}
