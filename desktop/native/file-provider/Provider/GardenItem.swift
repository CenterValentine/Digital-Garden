import FileProvider
import UniformTypeIdentifiers

/// Server id ↔ File Provider identifier. The server's root folder is the domain's root container.
enum IDMap {
    static func serverID(_ id: NSFileProviderItemIdentifier) -> String {
        id == .rootContainer ? FakeServer.rootID : id.rawValue
    }

    static func itemID(_ serverID: String) -> NSFileProviderItemIdentifier {
        serverID == FakeServer.rootID ? .rootContainer : NSFileProviderItemIdentifier(serverID)
    }
}

/// Version numbers travel as opaque Data; macOS only compares them for equality.
enum VersionCoding {
    static func encode(_ v: Int) -> Data { Data(String(v).utf8) }
    static func decode(_ d: Data) -> Int? { Int(String(decoding: d, as: UTF8.self)) }
}

final class GardenItem: NSObject, NSFileProviderItem {
    let record: ServerRecord

    init(_ record: ServerRecord) {
        self.record = record
    }

    var itemIdentifier: NSFileProviderItemIdentifier { IDMap.itemID(record.id) }
    var parentItemIdentifier: NSFileProviderItemIdentifier { IDMap.itemID(record.parentId) }
    var filename: String { record.filename }

    var contentType: UTType {
        if record.isFolder { return .folder }
        let ext = (record.filename as NSString).pathExtension
        return UTType(filenameExtension: ext) ?? .data
    }

    var capabilities: NSFileProviderItemCapabilities {
        [.allowsReading, .allowsWriting, .allowsRenaming, .allowsReparenting, .allowsTrashing, .allowsDeleting]
    }

    /// Replaces the deprecated `.allowsEvicting` capability. Without it Finder offered
    /// "Download Now" but never "Remove Download" (spike finding, 2026-11-23).
    /// Root sets the domain default; everything else inherits it, so a pinned folder can
    /// later switch its whole subtree to `.downloadEagerlyAndKeepDownloaded`.
    var contentPolicy: NSFileProviderContentPolicy {
        record.id == FakeServer.rootID ? .downloadLazily : .inherited
    }

    /// Two versions: content (re-download?) and metadata (rename/move?). Phase 1 maps these
    /// to FilePayload.checksum / payload updatedAt and ContentNode.updatedAt.
    var itemVersion: NSFileProviderItemVersion {
        NSFileProviderItemVersion(
            contentVersion: VersionCoding.encode(record.contentVersion),
            metadataVersion: VersionCoding.encode(record.metadataVersion)
        )
    }

    var documentSize: NSNumber? { record.isFolder ? nil : NSNumber(value: record.size) }
    var contentModificationDate: Date? { record.modifiedAt }
    var creationDate: Date? { record.modifiedAt }
}
