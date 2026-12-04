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

    /// Gap 8: a parent the server can store. `<noteId>:contents` exists only in Finder, so
    /// it becomes the note's id BEFORE any server call (the real server 400s a non-UUID).
    static func serverParentID(_ id: NSFileProviderItemIdentifier) -> String {
        let raw = serverID(id)
        return Projection.noteID(ofContents: raw) ?? raw
    }
}

/// Version numbers travel as opaque Data; macOS only compares them for equality.
enum VersionCoding {
    static func encode(_ v: Int) -> Data { Data(String(v).utf8) }
    static func decode(_ d: Data) -> Int? { Int(String(decoding: d, as: UTF8.self)) }
}

final class GardenItem: NSObject, NSFileProviderItem, NSFileProviderItemDecorating {
    static let contentsDecoration = NSFileProviderItemDecorationIdentifier(
        rawValue: "org.davidvalentine.garden.fpspike.provider.noteContents")

    let record: ServerRecord
    /// Set only on a note's Finder-only `:contents` folder.
    let pairedNoteId: String?

    init(_ record: ServerRecord) {
        self.record = record
        self.pairedNoteId = nil
    }

    init(_ entry: FinderEntry) {
        self.record = entry.record
        self.pairedNoteId = entry.pairedNoteId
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

    /// Two versions: content (re-download?) and metadata (rename/move?). A contents folder
    /// shares its note's metadata version (gap 11).
    var itemVersion: NSFileProviderItemVersion {
        NSFileProviderItemVersion(
            contentVersion: VersionCoding.encode(record.contentVersion),
            metadataVersion: VersionCoding.encode(record.metadataVersion)
        )
    }

    /// Gap 14: label the folder as a note's contents. Gap 7: lets the Info.plist user
    /// interaction refuse a note dropped into its own contents folder before it happens.
    var decorations: [NSFileProviderItemDecorationIdentifier]? {
        pairedNoteId == nil ? nil : [Self.contentsDecoration]
    }

    var userInfo: [AnyHashable: Any]? {
        pairedNoteId.map { ["pairedNoteId": $0] }
    }

    /// Gap 15 experiment: a contents folder reports an explicitly EMPTY tag list, to see
    /// whether macOS then reverts a Finder tag the extension declined.
    var tagData: Data? {
        pairedNoteId == nil ? nil : Data()
    }

    var documentSize: NSNumber? { record.isFolder ? nil : NSNumber(value: record.size) }
    var contentModificationDate: Date? { record.modifiedAt }
    var creationDate: Date? { record.modifiedAt }
}
