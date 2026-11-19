import FileProvider

/// Lists a folder's children (or the whole working set) and reports changes since a sync anchor.
/// The anchor is the fake server's generation counter — Phase 1's change-feed cursor.
final class GardenEnumerator: NSObject, NSFileProviderEnumerator {
    private let container: NSFileProviderItemIdentifier
    private let server = FakeServer.shared

    init(container: NSFileProviderItemIdentifier) {
        self.container = container
    }

    func invalidate() {}

    func enumerateItems(for observer: NSFileProviderEnumerationObserver, startingAt page: NSFileProviderPage) {
        do {
            let records = container == .workingSet
                ? try server.allLive()
                : try server.children(of: IDMap.serverID(container))
            Spike.log.debug("enumerateItems \(self.container.rawValue, privacy: .public) → \(records.count)")
            observer.didEnumerate(records.map(GardenItem.init))
            observer.finishEnumerating(upTo: nil)
        } catch {
            observer.finishEnumeratingWithError(ErrorMap.fileProvider(error))
        }
    }

    func enumerateChanges(for observer: NSFileProviderChangeObserver, from anchor: NSFileProviderSyncAnchor) {
        let since = VersionCoding.decode(anchor.rawValue) ?? 0
        do {
            let feed = try server.changes(since: since)
            var updated = feed.updated
            if container != .workingSet {
                let parent = IDMap.serverID(container)
                updated = updated.filter { $0.parentId == parent }
            }
            Spike.log.debug("enumerateChanges since \(since) → \(updated.count) updated, \(feed.deletedIDs.count) deleted")
            observer.didUpdate(updated.map(GardenItem.init))
            observer.didDeleteItems(withIdentifiers: feed.deletedIDs.map(IDMap.itemID))
            observer.finishEnumeratingChanges(
                upTo: NSFileProviderSyncAnchor(VersionCoding.encode(feed.generation)),
                moreComing: false
            )
        } catch {
            observer.finishEnumeratingWithError(ErrorMap.fileProvider(error))
        }
    }

    func currentSyncAnchor(completionHandler: @escaping (NSFileProviderSyncAnchor?) -> Void) {
        // nil while offline: the system just asks again later.
        let generation = try? server.currentGeneration()
        completionHandler(generation.map { NSFileProviderSyncAnchor(VersionCoding.encode($0)) })
    }
}

enum ErrorMap {
    static func fileProvider(_ error: Error) -> Error {
        switch error {
        case ServerError.unreachable: return NSFileProviderError(.serverUnreachable)
        case ServerError.noSuchItem: return NSFileProviderError(.noSuchItem)
        case ServerError.filenameCollision: return NSFileProviderError(.filenameCollision)
        default: return error
        }
    }
}
