import FileProvider

/// Lists a folder's children (or the whole working set) and reports changes since a sync anchor.
/// Everything goes through `Projection`, so `<noteId>:contents` folders appear exactly as the
/// real sync API will send them.
final class GardenEnumerator: NSObject, NSFileProviderEnumerator {
    private let container: NSFileProviderItemIdentifier
    private let server = FakeServer.shared

    init(container: NSFileProviderItemIdentifier) {
        self.container = container
    }

    func invalidate() {}

    /// The current projection. Any contents folder shown in place becomes sticky on this Mac,
    /// so it stays when its last child leaves (gap 5).
    static func currentEntries(_ server: FakeServer) throws -> [String: FinderEntry] {
        let sticky = StickyContents.shared
        let entries = Projection.build(try server.allRecords(), sticky: sticky.notes)
        let shownInPlace = entries.values.compactMap { entry -> String? in
            guard let note = entry.pairedNoteId, entry.record.parentId != Projection.trashID else { return nil }
            return note
        }
        sticky.insert(shownInPlace)
        return entries
    }

    private func belongsHere(_ entry: FinderEntry) -> Bool {
        container == .workingSet || entry.record.parentId == IDMap.serverID(container)
    }

    func enumerateItems(for observer: NSFileProviderEnumerationObserver, startingAt page: NSFileProviderPage) {
        do {
            let entries = try Self.currentEntries(server).values.filter(belongsHere)
            Garden.log.debug("enumerateItems \(self.container.rawValue, privacy: .public) → \(entries.count)")
            observer.didEnumerate(entries.map(GardenItem.init))
            observer.finishEnumerating(upTo: nil)
        } catch {
            observer.finishEnumeratingWithError(ErrorMap.fileProvider(error))
        }
    }

    func enumerateChanges(for observer: NSFileProviderChangeObserver, from anchor: NSFileProviderSyncAnchor) {
        let since = Anchor.decode(anchor)
        do {
            let generation = try server.currentGeneration()
            let entries = try Self.currentEntries(server)
            let stickyMoved = StickyContents.shared.version != since.sticky
            let updated = entries.values.filter { entry in
                belongsHere(entry) && (entry.record.changedAt > since.server || (stickyMoved && entry.pairedNoteId != nil))
            }
            // A deleted note also retires its contents folder (gap 10).
            let gone = try server.deletedSince(since.server)
            // Sticky folders only leave Finder through these two paths: the note is deleted
            // (here) or the folder is trashed (an update, its parent becomes the trash).
            let deletedIDs = gone.map(\.id) + gone.filter(Projection.isNote).map { Projection.contentsID($0.id) }
            StickyContents.shared.remove(gone.map(\.id))
            Garden.log.debug("enumerateChanges since \(since.server):\(since.sticky) → \(updated.count) updated, \(deletedIDs.count) deleted")
            observer.didUpdate(updated.map(GardenItem.init))
            observer.didDeleteItems(withIdentifiers: deletedIDs.map(IDMap.itemID))
            observer.finishEnumeratingChanges(
                upTo: Anchor.encode(server: generation, sticky: StickyContents.shared.version),
                moreComing: false
            )
        } catch {
            observer.finishEnumeratingWithError(ErrorMap.fileProvider(error))
        }
    }

    func currentSyncAnchor(completionHandler: @escaping (NSFileProviderSyncAnchor?) -> Void) {
        // nil while offline: the system just asks again later.
        let generation = try? server.currentGeneration()
        completionHandler(generation.map { Anchor.encode(server: $0, sticky: StickyContents.shared.version) })
    }
}

enum ErrorMap {
    static func fileProvider(_ error: Error) -> Error {
        switch error {
        case ServerError.unreachable: return NSFileProviderError(.serverUnreachable)
        case ServerError.noSuchItem: return NSFileProviderError(.noSuchItem)
        case ServerError.filenameCollision: return NSFileProviderError(.filenameCollision)
        case ServerError.cycle: return NSFileProviderError(.cannotSynchronize)
        default: return error
        }
    }
}
