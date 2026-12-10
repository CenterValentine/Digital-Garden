import Foundation

/// Where the real garden lives and how to authenticate. Shared by the extension (sync) and
/// the helper (the "anything changed?" poll).
///
/// One JSON file in the App Group: `LocalState/sync-config.json`, owner-only (0600). Decision
/// D6 (2026-12-04): the token lives here, not in a Keychain group. A Keychain access group
/// needs a provisioning profile, and on the free team that profile lapses every few days.
/// macOS guards the group container from other apps. The Desktop app writes it through
/// `--configure <url>` with the token on stdin, so the token never shows in a process list.
struct SyncConfig: Codable {
    var baseURL: URL
    var token: String

    static var fileURL: URL {
        Garden.containerURL.appendingPathComponent("LocalState/sync-config.json")
    }

    static func load() -> SyncConfig? {
        guard let data = try? Data(contentsOf: fileURL),
              let config = try? JSONDecoder().decode(SyncConfig.self, from: data),
              !config.token.isEmpty else { return nil }
        return config
    }

    func save() throws {
        let dir = Self.fileURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: Self.fileURL, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: Self.fileURL.path)
    }
}
