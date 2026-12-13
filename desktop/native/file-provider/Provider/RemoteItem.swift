import FileProvider
import UniformTypeIdentifiers

/// A real garden item: rename, move, trash, delete, create and save all reach the server
/// (FILE-PROVIDER-SYNC-API D10). Files over 4 MB wait for the presigned upload path.
final class RemoteItem: NSObject, NSFileProviderItem, NSFileProviderItemDecorating {
    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private let item: FeedItem
    private let name: String
    private let isRoot: Bool
    /// Bytes actually downloaded. Generated files (.dgnote, .csv, .webloc) have no size in
    /// the feed until rendered, and a reported size of 0 makes macOS keep an EMPTY file.
    private let downloadedSize: Int?
    /// A note that holds other content (its `:contents` folder exists). The Trash alert
    /// keys on it: trashing such a note asks first (owner, 2026-12-03 — "ask each time").
    private let holdsContents: Bool
    /// "Keep Downloaded" on this Mac (Pins).
    private let pinned: Bool
    /// The server asks for it: a toolchain Live Demo, whose `npm run build` needs every
    /// source file on disk, not a placeholder. Not a pin: Finder's menu still shows the
    /// user's own choice, and turning toolchain mode off lets the files go again.
    private let keepDownloaded: Bool

    convenience init(_ stored: SyncStore.Stored) {
        self.init(stored, downloadedSize: nil)
    }

    init(_ stored: SyncStore.Stored, downloadedSize: Int?) {
        item = stored.item
        name = stored.finderName ?? stored.item.name
        isRoot = false
        self.downloadedSize = downloadedSize
        holdsContents = !stored.item.isFolder && SyncStore.shared.stored("\(stored.item.id):contents") != nil
        pinned = Pins.shared.contains(stored.item.id)
        keepDownloaded = stored.item.keepDownloaded == true
    }

    private init(root: Void) {
        item = FeedItem(id: SyncStore.rootID, parentId: SyncStore.rootID, name: "Digital Garden (dev)", isFolder: true,
                        contentType: "folder", contentVersion: "0", metadataVersion: "0", size: nil,
                        modifiedAt: "1970-01-01T00:00:00.000Z", pairedNoteId: nil)
        name = item.name
        isRoot = true
        downloadedSize = nil
        holdsContents = false
        pinned = false
        keepDownloaded = false
    }

    static let root = RemoteItem(root: ())

    static func identifier(_ id: String) -> NSFileProviderItemIdentifier {
        switch id {
        case SyncStore.rootID: return .rootContainer
        case SyncStore.trashID: return .trashContainer
        default: return NSFileProviderItemIdentifier(id)
        }
    }

    /// The server's name for a Finder container id.
    static func serverID(_ identifier: NSFileProviderItemIdentifier) -> String {
        switch identifier {
        case .rootContainer: return SyncStore.rootID
        case .trashContainer: return SyncStore.trashID
        default: return identifier.rawValue
        }
    }

    var itemIdentifier: NSFileProviderItemIdentifier { isRoot ? .rootContainer : Self.identifier(item.id) }
    var parentItemIdentifier: NSFileProviderItemIdentifier { isRoot ? .rootContainer : Self.identifier(item.parentId) }
    var filename: String { name }

    var contentType: UTType {
        if item.isFolder { return .folder }
        return UTType(filenameExtension: (name as NSString).pathExtension) ?? .data
    }

    var capabilities: NSFileProviderItemCapabilities {
        var caps: NSFileProviderItemCapabilities = [.allowsReading, .allowsRenaming, .allowsReparenting,
                                                    .allowsTrashing, .allowsDeleting]
        // A folder needs "adding sub-items" for macOS to make it writable on disk (rwx):
        // without it, renaming or moving anything INSIDE fails with EACCES. It also lets
        // Finder create there — createItem answers that (1b create).
        if item.isFolder {
            caps.formUnion([.allowsContentEnumerating, .allowsAddingSubItems])
        } else {
            caps.insert(.allowsWriting) // saves reach the garden (merge / keep both)
        }
        return caps
    }

    var contentPolicy: NSFileProviderContentPolicy {
        if isRoot { return .downloadLazily }
        return pinned || keepDownloaded ? .downloadEagerlyAndKeepDownloaded : .inherited
    }

    var itemVersion: NSFileProviderItemVersion {
        NSFileProviderItemVersion(contentVersion: Data(item.contentVersion.utf8),
                                  metadataVersion: Data(item.metadataVersion.utf8))
    }

    /// A file MUST report a size, even before it's known (spike finding, 2026-12-03): with
    /// `documentSize == nil` macOS keeps the downloaded file EMPTY (0 bytes) even though
    /// fetchContents returned the bytes. With any value it stores the real bytes and corrects
    /// the size itself — it does not truncate. Generated files (.dgnote, .csv, .webloc) have
    /// no size until rendered, so 1 byte stands in until the first download. Folders: nil.
    var documentSize: NSNumber? {
        item.isFolder ? nil : NSNumber(value: downloadedSize ?? item.size ?? 1)
    }
    var contentModificationDate: Date? { Self.iso.date(from: item.modifiedAt) }
    var creationDate: Date? { contentModificationDate }

    var decorations: [NSFileProviderItemDecorationIdentifier]? {
        item.pairedNoteId == nil ? nil : [GardenItem.contentsDecoration]
    }

    var userInfo: [AnyHashable: Any]? {
        var info: [AnyHashable: Any] = ["pinned": pinned]
        if let paired = item.pairedNoteId { info["pairedNoteId"] = paired }
        if holdsContents { info["holdsContents"] = true }
        return info
    }
}

/// Enumerates the real garden from this Mac's store, pulling the feed first.
final class RemoteEnumerator: NSObject, NSFileProviderEnumerator {
    private let container: NSFileProviderItemIdentifier
    private let api: SyncAPI?

    init(container: NSFileProviderItemIdentifier, api: SyncAPI?) {
        self.container = container
        self.api = api
    }

    func invalidate() {}

    private var containerID: String { RemoteItem.serverID(container) }

    private func pull(force: Bool = false) throws {
        guard let api else { throw SyncAPIError.notConfigured }
        try SyncStore.shared.pull(api, force: force)
    }

    func enumerateItems(for observer: NSFileProviderEnumerationObserver, startingAt page: NSFileProviderPage) {
        do {
            try pull()
            let entries = container == .workingSet ? SyncStore.shared.all() : SyncStore.shared.children(of: containerID)
            Garden.log.debug("remote enumerateItems \(self.container.rawValue, privacy: .public) → \(entries.count)")
            observer.didEnumerate(entries.map(RemoteItem.init))
            observer.finishEnumerating(upTo: nil)
        } catch let error as SyncAPIError {
            observer.finishEnumeratingWithError(error.fileProviderError)
        } catch {
            observer.finishEnumeratingWithError(error)
        }
    }

    func enumerateChanges(for observer: NSFileProviderChangeObserver, from anchor: NSFileProviderSyncAnchor) {
        do {
            try pull(force: true)
            guard let changes = SyncStore.shared.changes(since: anchor) else {
                observer.finishEnumeratingWithError(NSFileProviderError(.syncAnchorExpired))
                return
            }
            let updated = container == .workingSet ? changes.updated : changes.updated.filter { $0.item.parentId == containerID }
            Garden.log.debug("remote enumerateChanges → \(updated.count) updated, \(changes.deleted.count) deleted")
            observer.didUpdate(updated.map(RemoteItem.init))
            observer.didDeleteItems(withIdentifiers: changes.deleted.map(RemoteItem.identifier))
            observer.finishEnumeratingChanges(upTo: SyncStore.shared.anchor, moreComing: false)
        } catch let error as SyncAPIError {
            observer.finishEnumeratingWithError(error.fileProviderError)
        } catch {
            observer.finishEnumeratingWithError(error)
        }
    }

    func currentSyncAnchor(completionHandler: @escaping (NSFileProviderSyncAnchor?) -> Void) {
        completionHandler(SyncStore.shared.anchor)
    }
}
