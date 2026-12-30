import AppKit
import FileProvider
import SwiftUI

/// Helper commands (HelperCommands) and the poller run before any UI; everything else starts the app.
///
/// `--poll` must never start the app. Inside the Desktop app this binary shares Electron's
/// Info.plist, whose NSPrincipalClass (`AtomApplication`) doesn't exist here: AppKit registered
/// the process as a second "Digital Garden", failed to find the class and exited. launchd
/// restarted it every 10 s, so the poller never polled and each start left a dead icon in the
/// Dock's recent apps (2026-12-29). A plain run loop is all the poller needs.
@main
enum Entry {
    static func main() {
        if CommandLine.arguments.contains("--poll") {
            Poller.shared.start()
            RunLoop.main.run()
            exit(1) // only reached if the run loop has nothing left to wait for; launchd restarts us
        }
        if let code = HelperCommands.run(CommandLine.arguments) { exit(code) }
        HostApp.main()
    }
}

/// The host: a control panel for the fake server (the poller doesn't come through here).
/// In Phase 3 Electron is the app and execs this binary for HelperCommands (decision D8).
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

    /// Scriptable fake-server controls so checks can run from a terminal:
    /// `open -n -a "Garden FP Spike" --args --seed-register | --remove | --offline on|off | --remote-edit <name>`
    /// A scripted launch does its work and quits, so terminal checks never leave windows behind.
    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = ProcessInfo.processInfo.arguments
        func value(after flag: String) -> String? {
            guard let i = args.firstIndex(of: flag), i + 1 < args.count else { return nil }
            return args[i + 1]
        }
        let scripted = ["--seed-register", "--remove", "--offline", "--remote-edit", "--touch-all", "--seed-contents"].contains { args.contains($0) }
        guard scripted else { return }
        NSApp.setActivationPolicy(.prohibited)
        NSApp.windows.forEach { $0.orderOut(nil) }

        let done = DispatchGroup()
        if args.contains("--seed-register") {
            do { try FakeServer.shared.seedIfEmpty() } catch { Garden.log.error("seed failed: \(String(describing: error), privacy: .public)") }
            done.enter()
            NSFileProviderManager.add(Garden.fakeDomain) { error in
                Garden.log.info("register → \(error.map { String(describing: $0) } ?? "ok", privacy: .public)")
                done.leave()
            }
        }
        if args.contains("--remove") {
            done.enter()
            NSFileProviderManager.remove(Garden.fakeDomain) { error in
                Garden.log.info("remove → \(error.map { String(describing: $0) } ?? "ok", privacy: .public)")
                done.leave()
            }
        }
        func signal() {
            guard let manager = NSFileProviderManager(for: Garden.fakeDomain) else { return }
            done.enter()
            manager.signalEnumerator(for: .workingSet) { _ in done.leave() }
        }
        if let state = value(after: "--offline") {
            FakeServer.shared.setOffline(state == "on")
            if state != "on" { signal() }
        }
        if let name = value(after: "--remote-edit") {
            let rec = try? FakeServer.shared.remoteEdit(filename: name)
            Garden.log.info("remote edit \(name, privacy: .public) → v\(rec?.contentVersion ?? -1)")
            signal()
        }
        if args.contains("--seed-contents") {
            do { try FakeServer.shared.seedContents() } catch { Garden.log.error("seed-contents failed: \(String(describing: error), privacy: .public)") }
            Garden.log.info("seed-contents done")
            signal()
        }
        if args.contains("--touch-all") {
            let n = (try? FakeServer.shared.touchAll()) ?? -1
            Garden.log.info("touch-all → \(n) items")
            signal()
        }
        done.notify(queue: .main) { NSApp.terminate(nil) }
    }

    /// Stands in for Electron's `open-file`: the path, then what `--resolve` makes of it.
    func application(_ application: NSApplication, open urls: [URL]) {
        for url in urls {
            Garden.log.info("host asked to open \(url.path, privacy: .public)")
            opened.paths.insert(url.path, at: 0)
            NSFileProviderManager.getIdentifierForUserVisibleFile(at: url) { item, domain, error in
                let answer = item.map { "→ \(domain?.rawValue ?? "?") / \($0.rawValue)" } ?? "→ \(error?.localizedDescription ?? "not resolved")"
                DispatchQueue.main.async { self.opened.paths.insert(answer, at: 1) }
            }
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
            Text("Garden — File Provider host (fake server)").font(.headline)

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
        NSFileProviderManager.add(Garden.fakeDomain) { error in
            DispatchQueue.main.async {
                status = error.map { "Register failed: \($0.localizedDescription)" }
                    ?? "Registered. Look for “\(Garden.fakeDomain.displayName)” under Locations in Finder."
            }
        }
    }

    private func removeDomain() {
        NSFileProviderManager.remove(Garden.fakeDomain) { error in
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
        guard let manager = NSFileProviderManager(for: Garden.fakeDomain) else {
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
