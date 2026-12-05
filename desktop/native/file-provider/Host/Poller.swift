import AppKit
import CoreGraphics
import FileProvider
import Network

/// The Phase 2 helper: asks the garden "anything changed?" and, when it has, nudges the
/// extension to pull (FILE-PROVIDER-PLAN "Change detection", option C).
///
/// - Asks with `peek=1`: answered from the server's Redis counter alone — never Postgres,
///   never the extension's cursor. The extension's last counter token is the `seen` value,
///   read from its store in the App Group, so the helper keeps no sync state of its own.
/// - Only while the Mac is in use: skipped while the screen is locked or there's been no
///   input for `idleLimit`. Wake, unlock and network return check at once (finding 4).
/// - Cadence from PollPolicy: 60 s → 15 min on garden-wide quiet; back to 60 s on a real
///   change or local Finder activity.
/// - The extension can't host this: macOS stops it when idle.
final class Poller {
    static let shared = Poller()

    private let idleLimit: TimeInterval = 5 * 60
    private var timer: DispatchSourceTimer?
    private var interval = PollPolicy.fastest
    private var lastCheck = Date.distantPast
    private let path = NWPathMonitor()
    private var wasOnline = true
    private var observers: [NSObjectProtocol] = []

    func start() {
        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.didWakeNotification, NSWorkspace.screensDidWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification] {
            observers.append(workspace.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                self?.checkNow(reason: note.name.rawValue)
            })
        }
        observers.append(DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
                self?.checkNow(reason: "unlock")
            })
        path.pathUpdateHandler = { [weak self] update in
            let online = update.status == .satisfied
            DispatchQueue.main.async {
                guard let self else { return }
                if online && !self.wasOnline { self.checkNow(reason: "network-return") }
                self.wasOnline = online
            }
        }
        path.start(queue: .main)
        Garden.log.info("poller started")
        checkNow(reason: "start")
    }

    /// Screen unlocked and recent input: the only time the garden is worth asking about.
    private var macInUse: Bool {
        if let session = CGSessionCopyCurrentDictionary() as? [String: Any],
           (session["CGSSessionScreenIsLocked"] as? Bool) == true {
            return false
        }
        let anyInput = CGEventType(rawValue: ~0)!
        let idle = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput)
        return idle < idleLimit
    }

    private func schedule(after seconds: TimeInterval) {
        timer?.cancel()
        let next = DispatchSource.makeTimerSource(queue: .main)
        next.schedule(deadline: .now() + seconds, leeway: .seconds(5))
        next.setEventHandler { [weak self] in self?.tick() }
        next.resume()
        timer = next
    }

    private func tick() {
        guard macInUse else {
            // Paused: look again in a minute, cheaply — no request while nobody's there.
            schedule(after: PollPolicy.fastest)
            return
        }
        checkNow(reason: "timer")
    }

    func checkNow(reason: String) {
        guard let config = SyncConfig.load() else {
            Garden.log.error("poller: no sync config")
            schedule(after: PollPolicy.slowest)
            return
        }
        let activityAgo = LocalActivity.last().map { Date().timeIntervalSince($0) }
        var parts = URLComponents(url: config.baseURL.appendingPathComponent("api/sync/changes"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "peek", value: "1")] + (Self.seenToken().map { [URLQueryItem(name: "seen", value: $0)] } ?? [])
        var request = URLRequest(url: parts.url!)
        request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 20
        lastCheck = Date()
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            DispatchQueue.main.async {
                guard let self else { return }
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let answer = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
                guard error == nil, status == 200, let answer else {
                    Garden.log.info("poller[\(reason, privacy: .public)]: unreachable (\(status)) → retry in \(Int(PollPolicy.fastest))s")
                    self.schedule(after: PollPolicy.fastest)
                    return
                }
                let changed = answer["changed"] as? Bool ?? true
                let quiet = answer["quietForMs"] as? Double
                if changed {
                    NSFileProviderManager(for: Garden.domain())?.signalEnumerator(for: .workingSet) { _ in }
                }
                self.interval = PollPolicy.interval(quietForMs: quiet, changed: changed, localActivityAgo: activityAgo, lastInterval: self.interval)
                Garden.log.info("poller[\(reason, privacy: .public)]: changed=\(changed) quiet=\(Int((quiet ?? 0) / 1000))s → next in \(Int(self.interval))s")
                self.schedule(after: self.interval)
            }
        }.resume()
    }

    /// The extension's last counter token — "what it has already seen".
    private static func seenToken() -> String? {
        let url = Garden.containerURL.appendingPathComponent("LocalState/sync-store.json")
        guard let data = try? Data(contentsOf: url),
              let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return state["token"] as? String
    }
}
