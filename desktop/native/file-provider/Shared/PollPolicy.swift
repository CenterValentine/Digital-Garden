import Foundation

/// How often the helper asks "anything changed?" (FILE-PROVIDER-PLAN "Adaptive cadence",
/// owner request 2026-12-01). Pure, so the cadence can't drift from the plan unnoticed.
///
/// Backs off on GARDEN-WIDE quiet (the server's `quietForMs`, from any device):
///   < 10 min → 60 s · 10–30 min → 2 min · 30 min–2 h → 5 min · > 2 h → 15 min (cap).
/// Resets to 60 s on a real change (the caller passes `changed`) or on local garden activity
/// in Finder since the last check (the extension stamps opens, saves and moves).
/// App focus is NOT a signal.
enum PollPolicy {
    static let fastest: TimeInterval = 60
    static let slowest: TimeInterval = 15 * 60

    static func interval(quietForMs: Double?, changed: Bool, localActivityAgo: TimeInterval?, lastInterval: TimeInterval) -> TimeInterval {
        if changed { return fastest }
        if let ago = localActivityAgo, ago <= lastInterval { return fastest }
        guard let quietForMs else { return fastest } // no answer to back off on
        let quiet = quietForMs / 1000
        switch quiet {
        case ..<(10 * 60): return 60
        case ..<(30 * 60): return 2 * 60
        case ..<(2 * 60 * 60): return 5 * 60
        default: return slowest
        }
    }
}

/// "The user did something with the garden in Finder" — stamped by the extension, read by
/// the helper. One timestamp file in the App Group; losing a stamp only delays a reset.
enum LocalActivity {
    private static var url: URL { Garden.containerURL.appendingPathComponent("LocalState/last-local-activity") }

    static func stamp(_ now: Date = Date()) {
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? Data(String(now.timeIntervalSince1970).utf8).write(to: url, options: .atomic)
    }

    static func last() -> Date? {
        guard let data = try? Data(contentsOf: url), let seconds = Double(String(decoding: data, as: UTF8.self)) else { return nil }
        return Date(timeIntervalSince1970: seconds)
    }
}
