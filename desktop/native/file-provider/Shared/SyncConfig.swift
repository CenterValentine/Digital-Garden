import Foundation

/// Where the real garden lives and how to authenticate. Shared by the extension (sync) and
/// the host's helper mode (the "anything changed?" poll).
///
/// SPIKE: the bearer token sits in a JSON file in the App Group container. Phase 3 moves it
/// to a Keychain access group shared with the Desktop app (FILE-PROVIDER-PLAN, M1 handoff).
struct SyncConfig: Codable {
    var baseURL: URL
    var token: String

    static var fileURL: URL {
        Spike.containerURL.appendingPathComponent("LocalState/sync-config.json")
    }

    static func load() -> SyncConfig? {
        guard let data = try? Data(contentsOf: fileURL) else { return nil }
        return try? JSONDecoder().decode(SyncConfig.self, from: data)
    }
}
