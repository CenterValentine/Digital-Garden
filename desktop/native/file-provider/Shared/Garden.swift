import FileProvider
import Foundation
import os

/// Constants shared by the helper (host) and the File Provider extension.
///
/// IDs are the shipping ones (owner decision 2026-12-04, DESKTOP-APP-PLAN D6–D8): the Electron
/// app is `is.thinketh.garden`, this extension `is.thinketh.garden.FileProvider`, and both
/// share the App Group below. Until M1's packaged app exists, the Swift host plays the app.
enum Garden {
    /// Team-prefixed (macOS-style) App Group: needs the team's signature, but no provisioning
    /// profile. It also holds the sync token (decision D6, no Keychain group). Read from
    /// Info.plist (`GardenAppGroup`, set per build configuration) so the Debug dev host
    /// (`NL5KNKV4FU.is.thinketh.garden.dev`) never shares state with the Desktop app.
    static let appGroup = Bundle.main.object(forInfoDictionaryKey: "GardenAppGroup") as? String
        ?? "NL5KNKV4FU.is.thinketh.garden"

    /// The garden itself, read and written through the sync API (FILE-PROVIDER-SYNC-API.md).
    /// The identifier never changes once a Mac has it; the name is the caller's
    /// (`--register-domain "My Garden"`).
    static let domainIdentifier = NSFileProviderDomainIdentifier(rawValue: "garden")
    static let defaultDisplayName = "My Garden"

    static func domain(displayName: String = defaultDisplayName) -> NSFileProviderDomain {
        NSFileProviderDomain(identifier: domainIdentifier, displayName: displayName)
    }

    /// Phase 0's fake server, for trying Finder behaviour without a garden. A separate domain,
    /// so the two never mix item identifiers in one replica.
    static let fakeDomain = NSFileProviderDomain(
        identifier: NSFileProviderDomainIdentifier(rawValue: "spike-fake"),
        displayName: "Garden (fake server)"
    )

    static func isRealGarden(_ domain: NSFileProviderDomain) -> Bool {
        domain.identifier == domainIdentifier
    }

    /// `log stream --level debug --predicate 'subsystem == "is.thinketh.garden"'`
    static let log = Logger(subsystem: "is.thinketh.garden", category: "file-provider")

    static var containerURL: URL {
        guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            // If this fires, the App Group entitlement was not granted (a signing problem).
            fatalError("App Group container unavailable for \(appGroup)")
        }
        return url
    }
}
