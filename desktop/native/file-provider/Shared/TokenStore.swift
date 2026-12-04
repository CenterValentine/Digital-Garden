import Foundation
import Security

/// The garden bearer token, in the Keychain — shared by the host (helper) and the extension
/// through a Keychain Sharing access group (FILE-PROVIDER-PLAN Phase 2).
///
/// Spike finding (2026-12-04): using the App Group as the access group fails with
/// errSecMissingEntitlement (-34018) on macOS; the data-protection keychain wants an
/// explicit `keychain-access-groups` entitlement on BOTH targets. Adding it needs a fresh
/// provisioning profile; BLOCKED until the team's Apple account is signed in again in Xcode
/// (its stored login was rejected, 2026-12-04). Until then saving fails cleanly and
/// SyncConfig keeps using the token in its file.
/// In Phase 3 the Desktop app writes the token here after sign-in (M1 device session) and
/// nothing else changes.
enum TokenStore {
    private static let service = "org.davidvalentine.garden.fpspike.sync"
    private static let account = "garden-sync-token"
    /// `$(AppIdentifierPrefix)` + the group in both entitlements files.
    private static let accessGroup = "NL5KNKV4FU.org.davidvalentine.garden.fpspike.shared"

    private static var base: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
            kSecUseDataProtectionKeychain as String: true,
        ]
    }

    static func load() -> String? {
        var query = base
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    @discardableResult
    static func save(_ token: String) -> OSStatus {
        SecItemDelete(base as CFDictionary)
        var item = base
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock // the helper runs at login
        return SecItemAdd(item as CFDictionary, nil)
    }

    static func remove() {
        SecItemDelete(base as CFDictionary)
    }
}
