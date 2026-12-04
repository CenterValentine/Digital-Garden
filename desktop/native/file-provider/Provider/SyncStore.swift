import FileProvider
import Foundation

/// This Mac's copy of the garden's metadata, fed by `GET /api/sync/changes`.
///
/// The server only offers a change feed — never "list this folder" — so the extension keeps
/// the feed's items here and answers Finder from them. Each applied change takes a local
/// generation number; macOS's sync anchor is `<epoch>:<generation>`.
///
/// Finder names are assigned HERE, per folder (D6): unique case-insensitively and
/// Unicode-normalised (APFS), and STABLE — a name, once given, is kept while its title is
/// unchanged. A Finder-only `:contents` folder yields to a real item on a clash, so a note
/// never changes its path because it gained children (layout B gap 3).
final class SyncStore {
    static let shared = SyncStore()
    static let rootID = "root"
    /// Finder's Trash as the server names it (D10): only what Finder itself trashed.
    static let trashID = "trash"

    struct Stored: Codable {
        var item: FeedItem
        var generation: Int
        /// The Finder name this Mac assigned, and the server name it was derived from.
        var finderName: String?
        var assignedFrom: String?
    }

    private struct State: Codable {
        /// Changes on reset: anchors from an older epoch are expired.
        var epoch = UUID().uuidString
        var cursor = ""
        var token: String?
        var generation = 0
        var items: [String: Stored] = [:]
        var tombstones: [String: Int] = [:]
        var quietForMs: Double?
    }

    private let queue = DispatchQueue(label: "org.davidvalentine.garden.fpspike.syncstore")
    private let url: URL
    private var state: State
    private var lastPullAt = Date.distantPast
    /// Finder can ask for many folders at once; one pull covers them all.
    private let pullThrottle: TimeInterval = 2

    private init() {
        let dir = Spike.containerURL.appendingPathComponent("LocalState", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        url = dir.appendingPathComponent("sync-store.json")
        state = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(State.self, from: $0) } ?? State()
    }

    // MARK: - Pulling the feed

    /// Pulls every page of changes. Throttled unless `force`.
    func pull(_ api: SyncAPI, force: Bool = false) throws {
        try queue.sync {
            if !force && Date().timeIntervalSince(lastPullAt) < pullThrottle { return }
            var touchedParents = Set<String>()
            var pages = 0
            do {
                while true {
                    let response = try api.changes(cursor: state.cursor, seen: state.token)
                    pages += 1
                    state.token = response.token ?? state.token
                    state.quietForMs = response.quietForMs
                    guard response.changed else { break }
                    touchedParents.formUnion(merge(items: response.items ?? [], deletions: response.deletions ?? []))
                    if let cursor = response.cursor { state.cursor = cursor }
                    if response.hasMore != true { break }
                }
            } catch SyncAPIError.cursorExpired {
                Spike.log.info("sync: cursor expired → resetting this Mac's store (macOS will re-enumerate)")
                state = State()
                save()
                throw SyncAPIError.cursorExpired
            }
            lastPullAt = Date()
            assignNames(in: touchedParents)
            save()
            Spike.log.debug("sync: pulled \(pages) page(s) → \(self.state.items.count) items, gen \(self.state.generation), quiet \(Int((self.state.quietForMs ?? 0) / 1000))s")
        }
    }

    /// Applies a write's answer — every item it changed — exactly as a feed page would be.
    /// The feed repeats these later; identical items are skipped, so nothing moves twice.
    func apply(_ reply: WriteReply) {
        queue.sync {
            let touched = merge(items: reply.items, deletions: reply.deletions)
            assignNames(in: touched)
            save()
        }
    }

    /// Folds items and deletions into the store; returns the folders whose names to re-check.
    /// Call on `queue`.
    private func merge(items: [FeedItem], deletions: [String]) -> Set<String> {
        var touchedParents = Set<String>()
        for item in items {
            let old = state.items[item.id]
            if old?.item == item { continue } // the feed's hot-window overlap repeats items
            state.generation += 1
            touchedParents.insert(item.parentId)
            if let old { touchedParents.insert(old.item.parentId) }
            state.tombstones.removeValue(forKey: item.id) // back from a deletion (Put Back)
            state.items[item.id] = Stored(item: item, generation: state.generation,
                                          finderName: old?.finderName, assignedFrom: old?.assignedFrom)
        }
        for id in deletions {
            guard let old = state.items.removeValue(forKey: id) else { continue }
            state.generation += 1
            state.tombstones[id] = state.generation
            touchedParents.insert(old.item.parentId)
        }
        return touchedParents
    }

    private func save() {
        do {
            try JSONEncoder().encode(state).write(to: url, options: .atomic)
        } catch {
            Spike.log.error("sync store save failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    // MARK: - Finder names (D6, layout B gap 3)

    static func diskKey(_ name: String) -> String {
        name.precomposedStringWithCanonicalMapping.folding(options: [.caseInsensitive], locale: nil)
    }

    private static func numbered(_ name: String, _ n: Int, isFolder: Bool) -> String {
        let ext = (name as NSString).pathExtension
        if isFolder || ext.isEmpty { return "\(name) (\(n))" }
        return "\((name as NSString).deletingPathExtension) (\(n)).\(ext)"
    }

    /// Re-assigns names in the given folders. Kept names win; a renamed sibling's
    /// generation moves so Finder learns about it.
    private func assignNames(in parents: Set<String>) {
        for parent in parents {
            let siblings = state.items.values.filter { $0.item.parentId == parent }
            var taken = Set<String>()
            var pending: [Stored] = []
            // Pass 1: keep every name that's still valid and still free.
            for stored in siblings.sorted(by: { $0.item.id < $1.item.id }) {
                if let name = stored.finderName, stored.assignedFrom == stored.item.name, !taken.contains(Self.diskKey(name)) {
                    taken.insert(Self.diskKey(name))
                } else {
                    pending.append(stored)
                }
            }
            // Pass 2: new or renamed items — real items before contents folders, then by id.
            pending.sort { a, b in
                let ac = a.item.pairedNoteId != nil, bc = b.item.pairedNoteId != nil
                return ac != bc ? !ac : a.item.id < b.item.id
            }
            for var stored in pending {
                var candidate = stored.item.name
                var n = 2
                while taken.contains(Self.diskKey(candidate)) {
                    candidate = Self.numbered(stored.item.name, n, isFolder: stored.item.isFolder)
                    n += 1
                }
                taken.insert(Self.diskKey(candidate))
                if stored.finderName != candidate {
                    state.generation += 1
                    stored.generation = state.generation
                }
                stored.finderName = candidate
                stored.assignedFrom = stored.item.name
                state.items[stored.item.id] = stored
            }
        }
    }

    /// Re-report these items to macOS (a per-Mac property changed, e.g. a pin): bump their
    /// generations so the next enumerateChanges includes them.
    func touch(_ ids: [String]) {
        queue.sync {
            for id in ids where state.items[id] != nil {
                state.generation += 1
                state.items[id]?.generation = state.generation
            }
            save()
        }
    }

    // MARK: - Reads

    var anchor: NSFileProviderSyncAnchor {
        queue.sync { NSFileProviderSyncAnchor(Data("\(state.epoch):\(state.generation)".utf8)) }
    }

    func stored(_ id: String) -> Stored? {
        queue.sync { state.items[id] }
    }

    func children(of parent: String) -> [Stored] {
        queue.sync { state.items.values.filter { $0.item.parentId == parent } }
    }

    func all() -> [Stored] {
        queue.sync { Array(state.items.values) }
    }

    /// Changes after `anchor`, or nil when the anchor is from another epoch (expired).
    func changes(since anchor: NSFileProviderSyncAnchor) -> (updated: [Stored], deleted: [String])? {
        queue.sync {
            let parts = String(decoding: anchor.rawValue, as: UTF8.self).split(separator: ":")
            guard parts.count == 2, String(parts[0]) == state.epoch, let since = Int(parts[1]) else { return nil }
            return (
                state.items.values.filter { $0.generation > since },
                state.tombstones.filter { $0.value > since }.map(\.key)
            )
        }
    }
}
