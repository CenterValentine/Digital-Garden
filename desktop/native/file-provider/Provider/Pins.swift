import Foundation

/// "Keep Downloaded" pins — per Mac, never in the server feed (FILE-PROVIDER-PLAN Phase 2).
///
/// A pinned item reports `.downloadEagerlyAndKeepDownloaded`; a pinned folder's children
/// inherit it, so pinning a folder keeps everything in it on this Mac. Stored in the App
/// Group as a set of garden ids.
final class Pins {
    static let shared = Pins()

    private let queue = DispatchQueue(label: "org.davidvalentine.garden.fpspike.pins")
    private let url = Spike.containerURL.appendingPathComponent("LocalState/pins.json")
    private var ids: Set<String>

    private init() {
        ids = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(Set<String>.self, from: $0) } ?? []
    }

    func contains(_ id: String) -> Bool { queue.sync { ids.contains(id) } }

    func set(_ changed: [String], pinned: Bool) {
        queue.sync {
            if pinned { ids.formUnion(changed) } else { ids.subtract(changed) }
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? JSONEncoder().encode(ids).write(to: url, options: .atomic)
        }
    }
}
