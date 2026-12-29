// The Mac app: starts the builder, shows it in a window, and stops it on quit.
// Built by build.sh. The app people download holds the builder and its own Python; one built for this Mac
// only records in Info.plist where they are.
import Cocoa
import WebKit

let name = Bundle.main.infoDictionary?["CFBundleName"] as? String ?? "Watch Face Builder"

final class Builder: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private let web: WKWebView = {
        let settings = WKWebViewConfiguration()
        settings.websiteDataStore = .nonPersistent()  // the address and key are new each time, so there is nothing to keep
        return WKWebView(frame: .zero, configuration: settings)
    }()
    private let server = Process()
    private var said = ""  // the end of what the server wrote to its error output
    private let lifeline = Pipe()  // the server stops when this closes

    func applicationDidFinishLaunching(_ note: Notification) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = name
        window.minSize = NSSize(width: 420, height: 560)
        window.backgroundColor = NSColor(name: nil) {
            $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
                ? NSColor(red: 0.114, green: 0.129, blue: 0.145, alpha: 1) : NSColor(red: 0.835, green: 0.855, blue: 0.867, alpha: 1)
        }
        web.navigationDelegate = self
        web.uiDelegate = self
        web.underPageBackgroundColor = window.backgroundColor
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("Main")
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        startServer()
    }

    private func startServer() {
        let info = Bundle.main.infoDictionary ?? [:], inside = Bundle.main.resourceURL!
        let elsewhere = info["BuilderFolder"] as? String
        let folder = elsewhere ?? inside.appendingPathComponent("builder").path
        let output = Pipe()
        server.executableURL = (info["BuilderPython"] as? String).map { URL(fileURLWithPath: $0) } ?? inside.appendingPathComponent("python/bin/python3.14")
        // Nothing from the person's own Python set-up, and nothing written into the app, which would break its signature.
        server.arguments = ["-E", "-s", "-B", folder + "/server.py", "--app"]
        server.standardInput = lifeline
        server.standardOutput = output
        let errors = Pipe()
        server.standardError = errors
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let text = String(decoding: handle.availableData, as: UTF8.self)
            guard let at = text.range(of: "http://"), let url = URL(string: text[at.lowerBound...].trimmingCharacters(in: .whitespacesAndNewlines)) else { return }
            handle.readabilityHandler = nil
            DispatchQueue.main.async { self?.web.load(URLRequest(url: url)) }
        }
        // Read errors as they come: a full pipe would freeze the server.
        errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let text = String(decoding: handle.availableData, as: UTF8.self)
            DispatchQueue.main.async { self?.said = String(((self?.said ?? "") + text).suffix(4000)) }
        }
        server.terminationHandler = { [weak self] _ in
            // A moment for the last of the error to arrive.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self?.fail(self?.said.split(separator: "\n").last.map(String.init) ?? "The builder stopped.") }
        }
        do { try server.run() } catch {
            fail(elsewhere == nil ? "Part of the app is missing. Download it again."
                 : "The builder isn't at \(folder). If you moved the project, run builder/app/build.sh there again.")
        }
    }

    // For opens.py, which checks that a download works: say what the page shows.
    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
        guard ProcessInfo.processInfo.environment["WATCH_THIS_SAY"] != nil else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            web.evaluateJavaScript("document.body.innerText") { text, _ in
                print("The page shows:", (text as? String ?? "nothing").replacingOccurrences(of: "\n", with: " "))
                fflush(stdout)
            }
        }
    }

    private func fail(_ why: String) {
        let alert = NSAlert()
        alert.messageText = "\(name) can't run"
        alert.informativeText = why
        alert.runModal()
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ note: Notification) {
        server.terminationHandler = nil
        if server.isRunning { server.terminate() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

    // Give the page a moment to save before the server goes.
    func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
        guard server.isRunning, web.url != nil else { return .terminateNow }
        web.evaluateJavaScript("dispatchEvent(new Event('pagehide'))") { _, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { app.reply(toApplicationShouldTerminate: true) }
        }
        return .terminateLater
    }

    // Choosing a file, like a face a friend sent.
    func webView(_ web: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }
    // Exported faces go to Downloads, as they would from a browser.
    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Links to other sites, like Garmin's download page, belong in the browser.
        if let url = action.request.url, ["http", "https"].contains(url.scheme), url.host != "localhost" {
            if action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
            return decisionHandler(.cancel)
        }
        decisionHandler(action.shouldPerformDownload ? .download : .allow)
    }
    func webView(_ web: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let base = (name as NSString).deletingPathExtension, kind = (name as NSString).pathExtension
        var file = folder.appendingPathComponent(name), n = 2
        while FileManager.default.fileExists(atPath: file.path) {
            file = folder.appendingPathComponent("\(base) \(n).\(kind)")
            n += 1
        }
        completionHandler(file)
    }
}

/// No Undo in the Edit menu: the page has its own, and the menu would swallow Command-Z.
func menu() -> NSMenu {
    func group(_ title: String, _ items: [(String, Selector, String)]) -> NSMenuItem {
        let holder = NSMenuItem(), list = NSMenu(title: title)
        for (item, action, key) in items { list.addItem(withTitle: item, action: action, keyEquivalent: key) }
        holder.submenu = list
        return holder
    }
    let bar = NSMenu()
    bar.addItem(group(name, [("Hide \(name)", #selector(NSApplication.hide(_:)), "h"), ("Quit \(name)", #selector(NSApplication.terminate(_:)), "q")]))
    bar.addItem(group("Edit", [("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"),
                               ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")]))
    bar.addItem(group("Window", [("Minimise", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close", #selector(NSWindow.performClose(_:)), "w")]))
    return bar
}

let app = NSApplication.shared
let builder = Builder()
app.delegate = builder
app.setActivationPolicy(.regular)
app.mainMenu = menu()
app.run()
