import Foundation

/// Where the real garden lives and how to authenticate. Shared by the extension (sync) and
/// the host's helper mode (the "anything changed?" poll).
///
/// The server address is a JSON file in the App Group; the bearer token lives in the
/// Keychain (TokenStore). A token still in the file (the spike's first form) is used until
/// `--store-token` moves it into the Keychain and strips it from the file.
struct SyncConfig {
    var baseURL: URL
    var token: String

    private struct Stored: Codable {
        var baseURL: URL
        var token: String?
    }

    static var fileURL: URL {
        Spike.containerURL.appendingPathComponent("LocalState/sync-config.json")
    }

    static func load() -> SyncConfig? {
        guard let data = try? Data(contentsOf: fileURL),
              let stored = try? JSONDecoder().decode(Stored.self, from: data),
              let token = TokenStore.load() ?? stored.token else { return nil }
        return SyncConfig(baseURL: stored.baseURL, token: token)
    }

    /// Moves a token from the file into the Keychain. Returns the Keychain status
    /// (errSecSuccess when moved, or when it was already there).
    static func moveTokenToKeychain() -> OSStatus {
        guard let data = try? Data(contentsOf: fileURL),
              var stored = try? JSONDecoder().decode(Stored.self, from: data) else { return errSecItemNotFound }
        guard let token = stored.token else { return TokenStore.load() != nil ? errSecSuccess : errSecItemNotFound }
        let status = TokenStore.save(token)
        guard status == errSecSuccess, TokenStore.load() == token else { return status }
        stored.token = nil
        if let encoded = try? JSONEncoder().encode(stored) { try? encoded.write(to: fileURL, options: .atomic) }
        return errSecSuccess
    }
}
