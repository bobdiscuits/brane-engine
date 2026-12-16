// Private, single-window, read-only shell for the Rust index.
// The packaged page never receives a filesystem path to a database.
import AppKit
import WebKit
import UniformTypeIdentifiers
import Darwin

enum Failure: Error { case invalid, interrupted, changed, tooMuch, tool }

private struct Identity: Equatable {
    let device: dev_t
    let inode: ino_t
    let modified: Int
    let nanos: Int
    let changed: Int
    let changeNanos: Int
    let bytes: off_t

    init(_ url: URL) throws {
        var file = stat()
        guard lstat(url.path, &file) == 0, file.st_mode & S_IFMT == S_IFREG,
              file.st_nlink == 1 else { throw Failure.invalid }
        device = file.st_dev
        inode = file.st_ino
        modified = file.st_mtimespec.tv_sec
        nanos = file.st_mtimespec.tv_nsec
        changed = file.st_ctimespec.tv_sec
        changeNanos = file.st_ctimespec.tv_nsec
        bytes = file.st_size
    }
}

// Only two process operations exist. Restore is for our bundled fictional
// fixture into a fresh temporary file. All other calls use read-request,
// with a bounded stdin payload and no note paths or queries in argv.
final class Worker: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Process?
    private var stopped = false

    func stop() {
        lock.lock()
        defer { lock.unlock() }
        stopped = true
        if let process = current, process.isRunning { process.terminate() }
    }

    func run(_ tool: URL, input: Data? = nil, sample: (URL, URL)? = nil) throws -> String {
        let child = Process(), output = Pipe(), source = Pipe()
        child.executableURL = tool
        child.standardOutput = output
        child.standardError = FileHandle.nullDevice
        child.qualityOfService = .utility
        if let (db, journal) = sample {
            child.arguments = ["restore", db.path, journal.path]
            child.standardInput = FileHandle.nullDevice
        } else {
            guard let input, input.count <= 65_536 else { throw Failure.invalid }
            child.arguments = ["read-request"]
            child.standardInput = source
        }
        try launch(child)
        defer {
            if child.isRunning { child.terminate() }
            lock.lock()
            current = nil
            lock.unlock()
        }
        if let input {
            defer { try? source.fileHandleForWriting.close() }
            try source.fileHandleForWriting.write(contentsOf: input)
        }
        var data = Data()
        while let part = try output.fileHandleForReading.read(upToCount: 65_536), !part.isEmpty {
            guard data.count + part.count <= 28 * 1_048_576 else { throw Failure.tooMuch }
            data.append(part)
        }
        child.waitUntilExit()
        guard child.terminationStatus == 0,
              let text = String(data: data, encoding: .utf8) else { throw Failure.tool }
        return text
    }

    private func launch(_ child: Process) throws {
        lock.lock()
        defer { lock.unlock() }
        if stopped { throw Failure.interrupted }
        try child.run()
        current = child
    }
}

private struct Selected {
    let database: URL
    let identity: Identity
    let ticket = UUID().uuidString
    let sample: Bool

    init(_ database: URL, sample: Bool) throws {
        guard database.isFileURL,
              try database.resourceValues(forKeys:[.volumeIsLocalKey]).volumeIsLocal == true
        else { throw Failure.invalid }
        self.database = database
        self.identity = try Identity(database)
        self.sample = sample
    }
    func query(_ request: [String: Any], worker: Worker, tool: URL) throws -> String {
        guard try identity == Identity(database) else { throw Failure.changed }
        let packet = try JSONSerialization.data(withJSONObject: ["database": database.path,
                                                                  "request": request])
        let result = try worker.run(tool, input: packet)
        guard try identity == Identity(database) else { throw Failure.changed }
        return result
    }
}

@MainActor
final class Host: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    typealias Answer = (Any?, String?) -> Void
    private let tool: URL
    private let sample: URL
    private let caseJournal: URL
    private let caseDatabase: URL
    private let testing: Bool
    private var active: Selected?
    private var jobs: [String: Worker] = [:]
    private var choosing = false
    weak var page: WKWebView?
    var reload: (() -> Void)?

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        stop()
        active = nil
        choosing = false
        reload?()
    }

    init(tool: URL, sample: URL, cases: URL, testing: Bool) {
        self.tool = tool
        self.sample = sample
        self.caseJournal = cases
        self.caseDatabase = sample.deletingLastPathComponent().appendingPathComponent("cases.db")
        self.testing = testing
    }

    func stop() {
        for job in jobs.values { job.stop() }
        jobs.removeAll()
    }

    private func selectCases(reply: @escaping Answer) {
        if FileManager.default.fileExists(atPath: caseDatabase.path) {
            select(caseDatabase, example: true, reply: reply)
            return
        }
        // The larger fictional journal is restored only on its first visit.
        // No JS-supplied URL or path can enter this code path.
        let job = Worker(), tool = tool, journal = caseJournal, database = caseDatabase
        choosing = true
        jobs["example"] = job
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 35) { [weak job] in
            job?.stop()
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let success = (try? job.run(tool, sample: (database, journal))) != nil
            DispatchQueue.main.async { [weak self] in
                guard let self, self.jobs["example"] === job else {
                    reply(nil, "Request replaced.")
                    return
                }
                self.jobs.removeValue(forKey: "example")
                self.choosing = false
                if success { self.select(database, example: true, reply: reply) }
                else { reply(nil, "Unable to restore the fictional cases.") }
            }
        }
    }

    private func select(_ file: URL, example: Bool, reply: @escaping Answer) {
        do {
            let next = try Selected(file, sample: example)
            stop()
            start(request: ["op": "stats"], key: "select", db: next) { [weak self] value, error in
                guard let self, let text = value as? String, error == nil else {
                    reply(nil, error ?? "Unable to read this archive.")
                    return
                }
                self.active = next
                reply(["ticket": next.ticket, "sample": next.sample, "stats": text], nil)
            }
        } catch { reply(nil, "Select a regular local Brane database with a single name.") }
    }

    private func start(request: [String: Any], key: String, db: Selected, reply: @escaping Answer) {
        jobs[key]?.stop()
        let job = Worker(), command = tool
        jobs[key] = job
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 35) { [weak job] in
            job?.stop()
        }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let outcome = Result { try db.query(request, worker: job, tool: command) }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.jobs[key] === job else {
                    reply(nil, "Request replaced.")
                    return
                }
                self.jobs.removeValue(forKey: key)
                guard key == "select" || self.active?.ticket == db.ticket else {
                    reply(nil, "Archive changed.")
                    return
                }
                switch outcome {
                case let .success(text): reply(text, nil)
                case .failure(Failure.changed): reply(nil, "The database changed. Reopen it to refresh.")
                case .failure(Failure.tooMuch): reply(nil, "Result is too large for the reader.")
                case .failure:
                    reply(nil, key == "select" ? "Choose a verified, closed Brane v2 database with no active journal." :
                          "Could not read this revision. Try a shorter query or verify the database.")
                }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let sender = message.webView,
              sender === page, sender.url?.absoluteString == "about:blank",
              let raw = message.body as? String, raw.utf8.count <= 49_152,
              let env = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              let op = env["op"] as? String, !choosing else {
            reply(nil, "Request not allowed.")
            return
        }
        if testing { FileHandle.standardError.write(Data(("Read operation " + op + "\n").utf8)) }
        if op == "cases", env.count == 1 {
            selectCases(reply: reply)
            return
        }
        if op == "sample", env.count == 1 {
            select(sample, example: true, reply: reply)
            return
        }
        if op == "open", env.count == 1, !testing, let window = sender.window {
            let panel = NSOpenPanel()
            panel.title = "Open a verified Brane database"
            panel.message = "Read-only access. Select a trusted, stable local v2 database."
            panel.canChooseDirectories = false
            panel.allowsMultipleSelection = false
            panel.resolvesAliases = false
            panel.allowedContentTypes = ["db", "sqlite", "sqlite3"].compactMap {
                UTType(filenameExtension: $0)
            }
            choosing = true
            panel.beginSheetModal(for: window) { [weak self] response in
                guard let self else { reply(nil, "Window closed."); return }
                self.choosing = false
                guard response == .OK, let file = panel.url else { reply(nil, "Cancelled"); return }
                self.select(file, example: false, reply: reply)
            }
            return
        }
        var request = env
        guard let db = active, jobs["select"] == nil,
              request.removeValue(forKey: "ticket") as? String == db.ticket,
              ["search", "show", "trace", "map"].contains(op) else {
            reply(nil, "Request not allowed.")
            return
        }
        start(request: request, key: op, db: db, reply: reply)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let permitted = navigationAction.targetFrame?.isMainFrame == true &&
            navigationAction.navigationType == .other &&
            navigationAction.request.url?.absoluteString == "about:blank"
        decisionHandler(permitted ? .allow : .cancel)
    }
}
