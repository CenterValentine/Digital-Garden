import FileProvider
import Foundation
import os

/// Constants shared by the host app and the File Provider extension.
enum Spike {
    /// Team-prefixed (macOS-style) App Group — the only kind a free Personal Team can use.
    static let appGroup = "NL5KNKV4FU.org.davidvalentine.garden.fpspike"
    static let domain = NSFileProviderDomain(
        identifier: NSFileProviderDomainIdentifier(rawValue: "garden"),
        displayName: "Digital Garden"
    )
    /// The real garden, read through the sync API (FILE-PROVIDER-SYNC-API.md). A separate
    /// domain from the fake server's, so the two never mix item identifiers in one replica.
    static let devDomain = NSFileProviderDomain(
        identifier: NSFileProviderDomainIdentifier(rawValue: "garden-dev"),
        displayName: "Digital Garden (dev)"
    )

    static func isRealGarden(_ domain: NSFileProviderDomain) -> Bool {
        domain.identifier == devDomain.identifier
    }

    /// `log stream --level debug --predicate 'subsystem == "org.davidvalentine.garden.fpspike"'`
    static let log = Logger(subsystem: "org.davidvalentine.garden.fpspike", category: "spike")

    static var containerURL: URL {
        guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            // If this fires, the App Group entitlement was not granted — the spike's signing question.
            fatalError("App Group container unavailable for \(appGroup)")
        }
        return url
    }
}
