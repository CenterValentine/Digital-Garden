import AppKit
import FileProvider
import ServiceManagement
import SwiftUI

/// Spike host: registers the File Provider domain and plays "the cloud" for the fake server.
/// In Phase 3 the registration moves into Electron (via a native addon) and this app goes away.
@main
struct HostApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup("Garden File Provider Spike") {
            ControlPanel()
                .environmentObject(appDelegate.opened)
        }
        .windowResizability(.contentSize)
    }
}

/// Receives Finder double-clicks on `.dgnote` — the stand-in for Electron's `open-file`.
final class AppDelegate: NSObject, NSApplicationDelegate {
    let opened = OpenedFiles()

    /// Scriptable spike controls so checks can run from a terminal:
    /// `open -n -a "Garden FP Spike" --args --seed-register | --remove | --offline on|off | --remote-edit <name>`
    /// A scripted launch does its work and quits, so terminal checks never leave windows behind.
    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = ProcessInfo.processInfo.arguments
        // Phase 2 helper: headless, runs until stopped (the login agent keeps it alive).
        if args.contains("--poll") {
            NSApp.setActivationPolicy(.prohibited)
            NSApp.windows.forEach { $0.orderOut(nil) }
            Poller.shared.start()
            return
        }
        func value(after flag: String) -> String? {
            guard let i = args.firstIndex(of: flag), i + 1 < args.count else { return nil }
            return args[i + 1]
        }
        let scripted = ["--seed-register", "--remove", "--offline", "--remote-edit", "--touch-all", "--seed-contents",
                        "--register-dev", "--remove-dev", "--signal-dev", "--install-poller", "--remove-poller", "--store-token"].contains { args.contains($0) }
        guard scripted else { return }
        NSApp.setActivationPolicy(.prohibited)
        NSApp.windows.forEach { $0.orderOut(nil) }

        let done = DispatchGroup()
        if args.contains("--seed-register") {
            do { try FakeServer.shared.seedIfEmpty() } catch { Spike.log.error("seed failed: \(String(describing: error), privacy: .public)") }
            done.enter()
            NSFileProviderManager.add(Spike.domain) { error in
                Spike.log.info("register → \(error.map { String(describing: $0) } ?? "ok", privacy: .public)")
                done.leave()
            }
        }
        if args.contains("--remove") {
            done.enter()
            NSFileProviderManager.remove(Spike.domain) { error in
                Spike.log.info("remove → \(error.map { String(describing: $0) } ?? "ok", privacy: .public)")
                done.leave()
            }
        }
        func signal() {
            guard let manager = NSFileProviderManager(for: Spike.domain) else { return }
            done.enter()
            manager.signalEnumerator(for: .workingSet) { _ in done.leave() }
        }
        if let state = value(after: "--offline") {
            FakeServer.shared.setOffline(state == "on")
            if state != "on" { signal() }
        }
        if let name = value(after: "--remote-edit") {
            let rec = try? FakeServer.shared.remoteEdit(filename: name)
            Spike.log.info("remote edit \(name, privacy: .public) → v\(rec?.contentVersion ?? -1)")
            signal()
        }
        // The real garden (sync API). Reads LocalState/sync-config.json in the App Group.
        if args.contains("--register-dev") {
            done.enter()
            NSFileProviderManager.add(Spike.devDomain) { error in
                Spike.log.info("register-dev → \(error.map { String(describing: $0) } ?? "ok", privacy: .public)")
                done.leave()
            }
        }
        if args.contains("--remove-dev") {
            // Removing the location forgets this Mac's copy of the garden too: a re-added
            // location must start from a full listing, not from stale local metadata.
            try? FileManager.default.removeItem(at: Spike.containerURL.appendingPathComponent("LocalState/sync-store.json"))
            done.enter()
            NSFileProviderManager.remove(Spike.devDomain) { error in
                Spike.log.info("remove-dev → \(error.map { String(describing: $0) } ?? "ok", privacy: .public)")
                done.leave()
            }
        }
        // The helper as a login agent (Phase 2). macOS may ask the user to allow it in System
        // Settings → General → Login Items & Extensions; status says so.
        let poller = SMAppService.agent(plistName: "org.davidvalentine.garden.fpspike.poller.plist")
        if args.contains("--install-poller") {
            do { try poller.register() } catch { Spike.log.error("install-poller failed: \(String(describing: error), privacy: .public)") }
            Spike.log.info("install-poller → status \(poller.status.rawValue)")
        }
        if args.contains("--remove-poller") {
            do { try poller.unregister() } catch { Spike.log.error("remove-poller failed: \(String(describing: error), privacy: .public)") }
            Spike.log.info("remove-poller → status \(poller.status.rawValue)")
        }
        if args.contains("--store-token") {
            Spike.log.info("store-token → keychain status \(SyncConfig.moveTokenToKeychain())")
        }
        if args.contains("--signal-dev"), let manager = NSFileProviderManager(for: Spike.devDomain) {
            done.enter()
            manager.signalEnumerator(for: .workingSet) { _ in done.leave() }
        }
        if args.contains("--seed-contents") {
            do { try FakeServer.shared.seedContents() } catch { Spike.log.error("seed-contents failed: \(String(describing: error), privacy: .public)") }
            Spike.log.info("seed-contents done")
            signal()
        }
        if args.contains("--touch-all") {
            let n = (try? FakeServer.shared.touchAll()) ?? -1
            Spike.log.info("touch-all → \(n) items")
            signal()
        }
        done.notify(queue: .main) { NSApp.terminate(nil) }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls {
            Spike.log.info("host asked to open \(url.path, privacy: .public)")
            opened.paths.insert(url.path, at: 0)
        }
    }
}

final class OpenedFiles: ObservableObject {
    @Published var paths: [String] = []
}

struct ControlPanel: View {
    @EnvironmentObject private var opened: OpenedFiles
    @State private var offline = FakeServer.shared.isOffline
    @State private var status = "Ready."

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Digital Garden — File Provider spike").font(.headline)

            GroupBox("Domain") {
                HStack {
                    Button("Seed + register") { seedAndRegister() }
                    Button("Remove domain") { removeDomain() }
                    Button("Reset server") { resetServer() }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            GroupBox("Act as the cloud") {
                VStack(alignment: .leading, spacing: 8) {
                    Toggle("Server unreachable (simulate offline)", isOn: $offline)
                        .onChange(of: offline) { _, isOffline in
                            FakeServer.shared.setOffline(isOffline)
                            status = isOffline ? "Server is now unreachable." : "Server reachable — signalling."
                            if !isOffline { signal() }
                        }
                    HStack {
                        Button("Remote edit Readme.txt") { remoteEdit("Readme.txt") }
                        Button("Signal working set") { signal() }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }

            GroupBox("Opened by Finder") {
                Text(opened.paths.isEmpty ? "Double-click a .dgnote to see it here." : opened.paths.joined(separator: "\n"))
                    .font(.caption.monospaced())
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            Text(status).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
        }
        .padding(18)
        .frame(width: 520)
    }

    private func seedAndRegister() {
        do {
            try FakeServer.shared.seedIfEmpty()
        } catch {
            status = "Seed failed: \(error)"
            return
        }
        NSFileProviderManager.add(Spike.domain) { error in
            DispatchQueue.main.async {
                status = error.map { "Register failed: \($0.localizedDescription)" }
                    ?? "Registered. Look for “Digital Garden” under Locations in Finder."
            }
        }
    }

    private func removeDomain() {
        NSFileProviderManager.remove(Spike.domain) { error in
            DispatchQueue.main.async {
                status = error.map { "Remove failed: \($0.localizedDescription)" } ?? "Domain removed."
            }
        }
    }

    private func resetServer() {
        do {
            try FakeServer.shared.reset()
            status = "Server reset. Remove + re-register the domain to start clean."
        } catch {
            status = "Reset failed: \(error)"
        }
    }

    private func remoteEdit(_ filename: String) {
        do {
            if let rec = try FakeServer.shared.remoteEdit(filename: filename) {
                status = "Server now has \(rec.filename) v\(rec.contentVersion). Signalling…"
                signal()
            } else {
                status = "\(filename) not found on server."
            }
        } catch {
            status = "Remote edit failed: \(error)"
        }
    }

    private func signal() {
        guard let manager = NSFileProviderManager(for: Spike.domain) else {
            status = "No manager — is the domain registered?"
            return
        }
        manager.signalEnumerator(for: .workingSet) { error in
            if let error {
                DispatchQueue.main.async { status = "Signal failed: \(error.localizedDescription)" }
            }
        }
    }
}
