import Foundation

/// One item as the "server" knows it. Phase 1 replaces this with the garden's sync API;
/// the fields are the ones that API must provide (identity, parent, two versions, tombstone,
/// and the generation it last changed at — the change-feed cursor).
struct ServerRecord: Codable, Equatable {
    var id: String
    var parentId: String
    var filename: String
    var isFolder: Bool
    var contentVersion: Int
    var metadataVersion: Int
    var size: Int
    var modifiedAt: Date
    var deleted: Bool
    var changedAt: Int
}

struct ServerState: Codable {
    var generation = 0
    var records: [String: ServerRecord] = [:]
}

enum ServerError: Error {
    case unreachable
    case noSuchItem
    case filenameCollision
}

/// A stand-in server living in the App Group container, shared by the host app (which plays
/// "the cloud": seeding, remote edits, the offline switch) and the extension (the client).
///
/// Client calls (`asClient: true`) fail with `.unreachable` while the OFFLINE flag file
/// exists, which is how the spike exercises the system's retry-on-reconnect behaviour.
final class FakeServer {
    static let shared = FakeServer()
    static let rootID = "root"

    private let dir: URL
    private let stateURL: URL
    private let blobsDir: URL
    private let offlineFlag: URL
    private let lockPath: String

    private init() {
        dir = Spike.containerURL.appendingPathComponent("FakeServer", isDirectory: true)
        stateURL = dir.appendingPathComponent("state.json")
        blobsDir = dir.appendingPathComponent("blobs", isDirectory: true)
        offlineFlag = dir.appendingPathComponent("OFFLINE")
        lockPath = dir.appendingPathComponent("state.lock").path
        try? FileManager.default.createDirectory(at: blobsDir, withIntermediateDirectories: true)
    }

    // MARK: - Offline switch

    var isOffline: Bool { FileManager.default.fileExists(atPath: offlineFlag.path) }

    func setOffline(_ offline: Bool) {
        if offline {
            FileManager.default.createFile(atPath: offlineFlag.path, contents: Data())
        } else {
            try? FileManager.default.removeItem(at: offlineFlag)
        }
        Spike.log.info("server offline=\(offline)")
    }

    // MARK: - State access (cross-process: host app + extension)

    private func withState<T>(asClient: Bool, mutate: Bool, _ body: (inout ServerState) throws -> T) throws -> T {
        if asClient && isOffline { throw ServerError.unreachable }
        let fd = open(lockPath, O_CREAT | O_RDWR, 0o644)
        defer { close(fd) }
        flock(fd, LOCK_EX)
        defer { flock(fd, LOCK_UN) }

        var state = load()
        let result = try body(&state)
        if mutate { save(state) }
        return result
    }

    private func load() -> ServerState {
        var state = (try? Data(contentsOf: stateURL)).flatMap { try? JSONDecoder().decode(ServerState.self, from: $0) }
            ?? ServerState()
        if state.records[Self.rootID] == nil {
            state.records[Self.rootID] = ServerRecord(
                id: Self.rootID, parentId: Self.rootID, filename: "Digital Garden", isFolder: true,
                contentVersion: 1, metadataVersion: 1, size: 0, modifiedAt: Date(), deleted: false, changedAt: 0
            )
        }
        return state
    }

    private func save(_ state: ServerState) {
        do {
            try JSONEncoder().encode(state).write(to: stateURL, options: .atomic)
        } catch {
            Spike.log.error("server save failed: \(error.localizedDescription)")
        }
    }

    func blobURL(_ id: String, _ version: Int) -> URL {
        blobsDir.appendingPathComponent("\(id)-v\(version)")
    }

    // MARK: - Client reads

    func record(_ id: String) throws -> ServerRecord {
        try withState(asClient: true, mutate: false) { state in
            guard let rec = state.records[id], !rec.deleted else { throw ServerError.noSuchItem }
            return rec
        }
    }

    func children(of parentId: String) throws -> [ServerRecord] {
        try withState(asClient: true, mutate: false) { state in
            state.records.values.filter { $0.parentId == parentId && $0.id != Self.rootID && !$0.deleted }
        }
    }

    func allLive() throws -> [ServerRecord] {
        try withState(asClient: true, mutate: false) { state in
            state.records.values.filter { $0.id != Self.rootID && !$0.deleted }
        }
    }

    /// The change feed: everything that changed after `since`, split into updates and tombstones.
    func changes(since: Int) throws -> (updated: [ServerRecord], deletedIDs: [String], generation: Int) {
        try withState(asClient: true, mutate: false) { state in
            let changed = state.records.values.filter { $0.changedAt > since && $0.id != Self.rootID }
            return (
                changed.filter { !$0.deleted },
                changed.filter { $0.deleted }.map(\.id),
                state.generation
            )
        }
    }

    func currentGeneration() throws -> Int {
        try withState(asClient: true, mutate: false) { $0.generation }
    }

    // MARK: - Writes (client by default; the host passes asClient: false to act as "the cloud")

    func create(parentId: String, filename: String, isFolder: Bool, contents: URL?, asClient: Bool = true) throws -> ServerRecord {
        try withState(asClient: asClient, mutate: true) { state in
            let siblings = state.records.values.filter { $0.parentId == parentId && !$0.deleted }
            if siblings.contains(where: { $0.filename == filename }) { throw ServerError.filenameCollision }
            state.generation += 1
            var rec = ServerRecord(
                id: UUID().uuidString, parentId: parentId, filename: filename, isFolder: isFolder,
                contentVersion: 1, metadataVersion: 1, size: 0, modifiedAt: Date(), deleted: false,
                changedAt: state.generation
            )
            if let contents, !isFolder {
                rec.size = try storeBlob(from: contents, id: rec.id, version: 1)
            }
            state.records[rec.id] = rec
            return rec
        }
    }

    func update(id: String, filename: String? = nil, parentId: String? = nil, contents: URL? = nil, asClient: Bool = true) throws -> ServerRecord {
        try withState(asClient: asClient, mutate: true) { state in
            guard var rec = state.records[id], !rec.deleted else { throw ServerError.noSuchItem }
            state.generation += 1
            if filename != nil || parentId != nil {
                rec.filename = filename ?? rec.filename
                rec.parentId = parentId ?? rec.parentId
                rec.metadataVersion += 1
            }
            if let contents {
                rec.contentVersion += 1
                rec.size = try storeBlob(from: contents, id: rec.id, version: rec.contentVersion)
                rec.modifiedAt = Date()
            }
            rec.changedAt = state.generation
            state.records[id] = rec
            return rec
        }
    }

    func delete(id: String, asClient: Bool = true) throws {
        try withState(asClient: asClient, mutate: true) { state in
            guard state.records[id] != nil else { throw ServerError.noSuchItem }
            state.generation += 1
            var pending = [id]
            while let next = pending.popLast() {
                guard var rec = state.records[next] else { continue }
                rec.deleted = true
                rec.changedAt = state.generation
                state.records[next] = rec
                pending += state.records.values.filter { $0.parentId == next && !$0.deleted }.map(\.id)
            }
        }
    }

    private func storeBlob(from url: URL, id: String, version: Int) throws -> Int {
        let dest = blobURL(id, version)
        try? FileManager.default.removeItem(at: dest)
        try FileManager.default.copyItem(at: url, to: dest)
        return (try FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? Int) ?? 0
    }

    // MARK: - Host-only helpers ("the cloud")

    /// Idempotent: seeds a small tree only when the server is empty.
    func seedIfEmpty() throws {
        let empty = try withState(asClient: false, mutate: false) { $0.records.count <= 1 }
        guard empty else { return }
        let tmp = FileManager.default.temporaryDirectory

        func write(_ name: String, _ data: Data) -> URL {
            let url = tmp.appendingPathComponent(name)
            try? data.write(to: url)
            return url
        }

        let note = """
        # Welcome

        This is a **Digital Garden note** served as `.dgnote`.

        - Double-click should open the host app (later: Electron).
        - Open With should still list Markdown editors.
        """
        _ = try create(parentId: Self.rootID, filename: "Welcome.dgnote", isFolder: false,
                       contents: write("Welcome.dgnote", Data(note.utf8)), asClient: false)
        _ = try create(parentId: Self.rootID, filename: "Readme.txt", isFolder: false,
                       contents: write("Readme.txt", Data("Version 1 from the fake server.\n".utf8)), asClient: false)
        _ = try create(parentId: Self.rootID, filename: "Budget.csv", isFolder: false,
                       contents: write("Budget.csv", Data("item,amount\nrent,1200\nfood,400\n".utf8)), asClient: false)
        let papers = try create(parentId: Self.rootID, filename: "Papers", isFolder: true, contents: nil, asClient: false)
        // 8 MB so eviction ("Remove Download") visibly changes disk usage.
        _ = try create(parentId: papers.id, filename: "large-sample.bin", isFolder: false,
                       contents: write("large-sample.bin", Data(count: 8 * 1024 * 1024)), asClient: false)
    }

    /// Simulates an edit made elsewhere (another device, the web app) to the named top-level file.
    func remoteEdit(filename: String) throws -> ServerRecord? {
        let target = try withState(asClient: false, mutate: false) { state in
            state.records.values.first { $0.filename == filename && !$0.deleted }
        }
        guard let target else { return nil }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("remote-\(filename)")
        try Data("Remote edit at \(Date()) (server v\(target.contentVersion + 1)).\n".utf8).write(to: url)
        return try update(id: target.id, contents: url, asClient: false)
    }

    /// Bumps every live item's metadata version so the system re-reads item properties
    /// (capabilities, content policy) after the extension's declarations change.
    func touchAll() throws -> Int {
        try withState(asClient: false, mutate: true) { state in
            state.generation += 1
            var count = 0
            for (id, var rec) in state.records where !rec.deleted && id != Self.rootID {
                rec.metadataVersion += 1
                rec.changedAt = state.generation
                state.records[id] = rec
                count += 1
            }
            return count
        }
    }

    func reset() throws {
        try withState(asClient: false, mutate: true) { state in state = ServerState() }
        try? FileManager.default.removeItem(at: blobsDir)
        try FileManager.default.createDirectory(at: blobsDir, withIntermediateDirectories: true)
    }
}
