import FileProvider
import Foundation
import ServiceManagement

/// The helper's command-line face: what the Desktop app execs (decision D8, no Node addon).
///
/// Each command runs before any window or Dock icon exists, prints exactly ONE JSON object to
/// stdout and exits 0 on success, 1 on failure (`{"ok":false,"error":"…"}`). Logs go to the
/// unified log, never stdout, so the caller can parse the output as-is.
///
///     garden-fp --register-domain ["My Garden"]   add (or rename) the Finder location
///     garden-fp --remove-domain                   remove it and forget this Mac's copy
///     garden-fp --signal                          ask the extension to pull changes now
///     garden-fp --resolve <path>                  Finder path → garden content id
///     garden-fp --configure <url>  < token        server + token (token on stdin, never argv)
///     garden-fp --install-poller | --remove-poller
///     garden-fp --status                          registered? switched on? configured? poller?
///     garden-fp --locate <content-id>             garden id → its path in Finder (DemoCommands)
///     garden-fp --publish-demo <id> <dir> [--ai]  publish a Live Demo's build (DemoCommands)
///
/// `--poll` (the login agent) runs headless from `Entry`; only the fake-server controls start the app.
enum HelperCommands {
    static let names = ["--register-domain", "--remove-domain", "--signal", "--resolve", "--configure",
                        "--install-poller", "--remove-poller", "--status", "--locate", "--publish-demo"]

    /// Returns an exit code when a helper command ran, nil to start the app normally.
    static func run(_ args: [String]) -> Int32? {
        guard let command = args.first(where: names.contains) else { return nil }
        let operand: String? = {
            guard let i = args.firstIndex(of: command), i + 1 < args.count, !args[i + 1].hasPrefix("--") else { return nil }
            return args[i + 1]
        }()
        let second: String? = {
            guard let i = args.firstIndex(of: command), i + 2 < args.count, !args[i + 2].hasPrefix("--") else { return nil }
            return args[i + 2]
        }()
        let result: [String: Any]
        switch command {
        case "--register-domain": result = registerDomain(named: operand ?? Garden.defaultDisplayName)
        case "--remove-domain": result = removeDomain()
        case "--signal": result = signal()
        case "--resolve": result = operand.map(resolve) ?? failure("usage: --resolve <path>")
        case "--configure": result = operand.map(configure) ?? failure("usage: --configure <url> < token")
        case "--install-poller": result = poller(install: true)
        case "--remove-poller": result = poller(install: false)
        case "--locate": result = operand.map(DemoCommands.locate) ?? failure("usage: --locate <content-id>")
        case "--publish-demo":
            if let demoId = operand, let directory = second {
                result = DemoCommands.publish(demoId: demoId, directory: directory, byAI: args.contains("--ai"))
            } else {
                result = failure("usage: --publish-demo <demo-id> <dir> [--ai]")
            }
        default: result = status()
        }
        let data = (try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data("{\"ok\":false}".utf8)
        FileHandle.standardOutput.write(data + Data("\n".utf8))
        Garden.log.info("helper \(command, privacy: .public) → \(String(decoding: data, as: UTF8.self), privacy: .public)")
        return result["ok"] as? Bool == true ? 0 : 1
    }

    // MARK: - Commands

    /// Adding a domain that already exists keeps its replica; the name is what Finder shows
    /// in the sidebar (macOS may still prefix the app's name, which the label check settles).
    private static func registerDomain(named name: String) -> [String: Any] {
        let error = wait { done in NSFileProviderManager.add(Garden.domain(displayName: name)) { done($0) } }
        return error.map { failure($0) } ?? ["ok": true, "domain": Garden.domainIdentifier.rawValue, "displayName": name]
    }

    /// Removing the location forgets this Mac's copy too: a re-added location must start
    /// from a full listing, not from stale local metadata.
    private static func removeDomain() -> [String: Any] {
        let local = Garden.containerURL.appendingPathComponent("LocalState", isDirectory: true)
        for name in ["sync-store.json", "pins.json", "sticky-contents.json"] {
            try? FileManager.default.removeItem(at: local.appendingPathComponent(name))
        }
        let error = wait { done in NSFileProviderManager.remove(Garden.domain()) { done($0) } }
        return error.map { failure($0) } ?? ["ok": true]
    }

    private static func signal() -> [String: Any] {
        guard let manager = NSFileProviderManager(for: Garden.domain()) else { return failure("location not registered") }
        let error = wait { done in manager.signalEnumerator(for: .workingSet) { done($0) } }
        return error.map { failure($0) } ?? ["ok": true]
    }

    /// Finder path → what the Desktop app opens. `contentId` is the garden node id; a note's
    /// contents folder resolves to its note (that folder exists only in Finder). The root and
    /// the Trash have no node: `contentId` is absent and `kind` says which.
    private static func resolve(_ path: String) -> [String: Any] {
        let url = URL(fileURLWithPath: (path as NSString).expandingTildeInPath).standardizedFileURL
        var found: (NSFileProviderItemIdentifier, NSFileProviderDomainIdentifier)?
        let error = wait { done in
            NSFileProviderManager.getIdentifierForUserVisibleFile(at: url) { item, domain, error in
                if let item, let domain { found = (item, domain) }
                done(error)
            }
        }
        if let error { return failure(error) }
        guard let (item, domain) = found else { return failure("not a File Provider item") }
        guard domain == Garden.domainIdentifier else { return failure("not in the garden (domain \(domain.rawValue))") }

        var reply: [String: Any] = ["ok": true, "domain": domain.rawValue, "itemIdentifier": item.rawValue]
        switch item {
        case .rootContainer: reply["kind"] = "root"
        case .trashContainer: reply["kind"] = "trash"
        default:
            let suffix = ":contents"
            if item.rawValue.hasSuffix(suffix) {
                reply["kind"] = "contents"
                reply["contentId"] = String(item.rawValue.dropLast(suffix.count))
            } else {
                reply["kind"] = "item"
                reply["contentId"] = item.rawValue
            }
        }
        return reply
    }

    private static func configure(_ address: String) -> [String: Any] {
        guard let baseURL = URL(string: address), let scheme = baseURL.scheme, ["http", "https"].contains(scheme) else {
            return failure("not an http(s) URL")
        }
        let input = FileHandle.standardInput.readDataToEndOfFile()
        let token = String(decoding: input, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !token.isEmpty else { return failure("no token on stdin") }
        do {
            try SyncConfig(baseURL: baseURL, token: token).save()
            return ["ok": true, "baseURL": baseURL.absoluteString]
        } catch {
            return failure(error)
        }
    }

    /// The helper as a login agent. macOS may ask the user to allow it in System Settings →
    /// General → Login Items & Extensions; `status` says so (2 = requiresApproval).
    private static func poller(install: Bool) -> [String: Any] {
        let agent = SMAppService.agent(plistName: "is.thinketh.garden.poller.plist")
        do {
            if install { try agent.register() } else { try agent.unregister() }
            return ["ok": true, "status": agent.status.rawValue]
        } catch {
            return failure(error)
        }
    }

    /// What the Desktop app's first run needs to know. A new location is OFF until the user
    /// switches it on (System Settings → General → Login Items & Extensions → File Providers);
    /// `userEnabled:false` is the cue to send them there. `poller` is SMAppService.Status
    /// (0 notRegistered, 1 enabled, 2 requiresApproval, 3 notFound).
    private static func status() -> [String: Any] {
        var domains: [NSFileProviderDomain] = []
        let error = wait { done in
            NSFileProviderManager.getDomainsWithCompletionHandler { found, error in
                domains = found
                done(error)
            }
        }
        if let error { return failure(error) }
        var reply: [String: Any] = [
            "ok": true,
            "configured": SyncConfig.load() != nil,
            "poller": SMAppService.agent(plistName: "is.thinketh.garden.poller.plist").status.rawValue,
        ]
        if let garden = domains.first(where: { $0.identifier == Garden.domainIdentifier }) {
            reply["registered"] = true
            reply["displayName"] = garden.displayName
            reply["userEnabled"] = garden.userEnabled
        } else {
            reply["registered"] = false
        }
        return reply
    }

    // MARK: - Plumbing

    private static func failure(_ message: String) -> [String: Any] { ["ok": false, "error": message] }
    private static func failure(_ error: Error) -> [String: Any] {
        let ns = error as NSError
        return ["ok": false, "error": ns.localizedDescription, "code": "\(ns.domain) \(ns.code)"]
    }

    /// Blocks until a FileProvider callback fires. Its callbacks arrive on the framework's
    /// own queue, never main, so waiting here can't deadlock. 30 s bounds a stuck daemon.
    private static func wait(_ body: (@escaping (Error?) -> Void) -> Void) -> Error? {
        let done = DispatchSemaphore(value: 0)
        let box = ErrorBox()
        body { error in
            box.error = error
            done.signal()
        }
        if done.wait(timeout: .now() + 30) == .timedOut {
            return NSError(domain: "is.thinketh.garden", code: 1, userInfo: [NSLocalizedDescriptionKey: "timed out waiting for fileproviderd"])
        }
        return box.error
    }

    private final class ErrorBox { var error: Error? }
}
