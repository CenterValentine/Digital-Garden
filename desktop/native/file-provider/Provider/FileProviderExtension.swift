import FileProvider
import UniformTypeIdentifiers

/// Replicated File Provider: macOS keeps the local replica (placeholders, downloaded files,
/// pending edits); this class only translates between the system and the server. Every call
/// that hits an unreachable server returns `.serverUnreachable`, and the system retries later.
///
/// Layout B: a note with children shows as `Title.dgnote` + a Finder-only `<noteId>:contents`
/// folder. Writes to either half act on the note, return the server's resulting item (which
/// may differ from what Finder asked for), and signal the working set so the other half
/// follows (FILE-PROVIDER-PLAN gaps 1, 2, 6, 7, 8).
final class FileProviderExtension: NSObject, NSFileProviderReplicatedExtension, NSFileProviderCustomAction {
    static let addContentsAction = NSFileProviderExtensionActionIdentifier(
        rawValue: "org.davidvalentine.garden.fpspike.add-contents")

    private let domain: NSFileProviderDomain
    private let server = FakeServer.shared

    required init(domain: NSFileProviderDomain) {
        self.domain = domain
        super.init()
        Spike.log.info("extension init for domain \(domain.identifier.rawValue, privacy: .public)")
    }

    func invalidate() {}

    // MARK: - Reads

    private func finderItem(_ id: String) throws -> GardenItem {
        if id == FakeServer.rootID { return GardenItem(try server.record(id)) }
        guard let entry = try GardenEnumerator.currentEntries(server)[id] else { throw ServerError.noSuchItem }
        return GardenItem(entry)
    }

    func item(for identifier: NSFileProviderItemIdentifier, request: NSFileProviderRequest,
              completionHandler: @escaping (NSFileProviderItem?, Error?) -> Void) -> Progress {
        do {
            completionHandler(try finderItem(IDMap.serverID(identifier)), nil)
        } catch {
            completionHandler(nil, ErrorMap.fileProvider(error))
        }
        return Progress()
    }

    func fetchContents(for itemIdentifier: NSFileProviderItemIdentifier, version requestedVersion: NSFileProviderItemVersion?,
                       request: NSFileProviderRequest,
                       completionHandler: @escaping (URL?, NSFileProviderItem?, Error?) -> Void) -> Progress {
        let progress = Progress(totalUnitCount: 1)
        do {
            let rec = try server.record(IDMap.serverID(itemIdentifier))
            let tmpDir = (try? NSFileProviderManager(for: domain)?.temporaryDirectoryURL()) ?? FileManager.default.temporaryDirectory
            let dest = tmpDir.appendingPathComponent(UUID().uuidString)
            try FileManager.default.copyItem(at: server.blobURL(rec.id, rec.contentVersion), to: dest)
            Spike.log.info("fetchContents \(rec.filename, privacy: .public) v\(rec.contentVersion)")
            progress.completedUnitCount = 1
            completionHandler(dest, try finderItem(rec.id), nil)
        } catch {
            Spike.log.info("fetchContents failed: \(String(describing: error), privacy: .public)")
            completionHandler(nil, nil, ErrorMap.fileProvider(error))
        }
        return progress
    }

    func enumerator(for containerItemIdentifier: NSFileProviderItemIdentifier,
                    request: NSFileProviderRequest) throws -> NSFileProviderEnumerator {
        GardenEnumerator(container: containerItemIdentifier)
    }

    // MARK: - Writes

    func createItem(basedOn itemTemplate: NSFileProviderItem, fields: NSFileProviderItemFields, contents url: URL?,
                    options: NSFileProviderCreateItemOptions = [], request: NSFileProviderRequest,
                    completionHandler: @escaping (NSFileProviderItem?, NSFileProviderItemFields, Bool, Error?) -> Void) -> Progress {
        let type: UTType? = itemTemplate.contentType
        let isFolder = type?.conforms(to: .folder) ?? false
        do {
            let rec = try server.create(
                parentId: IDMap.serverParentID(itemTemplate.parentItemIdentifier),
                filename: itemTemplate.filename,
                isFolder: isFolder,
                contents: fields.contains(.contents) ? url : nil
            )
            Spike.log.info("createItem \(itemTemplate.filename, privacy: .public) → \(rec.filename, privacy: .public) under \(itemTemplate.parentItemIdentifier.rawValue, privacy: .public)")
            completionHandler(try finderItem(rec.id), [], false, nil)
            signalWorkingSet() // a first child makes its note's contents folder appear
        } catch {
            Spike.log.info("createItem failed: \(String(describing: error), privacy: .public)")
            completionHandler(nil, [], false, ErrorMap.fileProvider(error))
        }
        return Progress()
    }

    func modifyItem(_ item: NSFileProviderItem, baseVersion version: NSFileProviderItemVersion,
                    changedFields: NSFileProviderItemFields, contents newContents: URL?,
                    options: NSFileProviderModifyItemOptions = [], request: NSFileProviderRequest,
                    completionHandler: @escaping (NSFileProviderItem?, NSFileProviderItemFields, Bool, Error?) -> Void) -> Progress {
        let finderID = IDMap.serverID(item.itemIdentifier)
        do {
            if let noteId = Projection.noteID(ofContents: finderID) {
                try modifyContentsFolder(noteId: noteId, item: item, changedFields: changedFields)
                let result = try finderItem(finderID)
                Spike.log.info("modifyItem contents of \(noteId, privacy: .public) fields=\(changedFields.rawValue) asked parent=\(item.parentItemIdentifier.rawValue, privacy: .public) name=\(item.filename, privacy: .public) → parent=\(result.parentItemIdentifier.rawValue, privacy: .public) name=\(result.filename, privacy: .public)")
                completionHandler(result, [], false, nil)
                signalWorkingSet()
                return Progress()
            }

            var current = try server.record(finderID)
            var contents = changedFields.contains(.contents) ? newContents : nil
            var mustRefetch = false
            var createdConflictCopy = false

            // A content edit based on an older version than the server holds = a conflict.
            if let local = contents,
               let base = VersionCoding.decode(version.contentVersion),
               base != current.contentVersion {
                let resolution = resolveContentConflict(filename: current.filename, localBaseVersion: base, server: current)
                Spike.log.info("conflict on \(current.filename, privacy: .public): base v\(base) vs server v\(current.contentVersion) → \(String(describing: resolution), privacy: .public)")
                if resolution == .keepBoth {
                    _ = try server.create(parentId: current.parentId, filename: conflictCopyName(current.filename),
                                          isFolder: false, contents: local)
                    contents = nil      // server's version stays canonical for this item…
                    mustRefetch = true  // …so the system replaces the local bytes with it
                    createdConflictCopy = true
                }
            }

            let newName = changedFields.contains(.filename) ? item.filename : nil
            let newParent = changedFields.contains(.parentItemIdentifier) ? IDMap.serverParentID(item.parentItemIdentifier) : nil
            if newName != nil || newParent != nil || contents != nil {
                do {
                    current = try server.update(id: finderID, filename: newName, parentId: newParent, contents: contents)
                } catch ServerError.cycle {
                    // Gap 7 + gap 1 VERIFY: refuse by returning the item where the server
                    // still has it, not an error. Does macOS move it back on disk?
                    Spike.log.info("modifyItem \(current.filename, privacy: .public) REFUSED (cycle) → returning old parent")
                }
            }
            let result = try finderItem(finderID)
            Spike.log.info("modifyItem \(current.filename, privacy: .public) fields=\(changedFields.rawValue) asked parent=\(item.parentItemIdentifier.rawValue, privacy: .public) name=\(item.filename, privacy: .public) → parent=\(result.parentItemIdentifier.rawValue, privacy: .public) name=\(result.filename, privacy: .public) v\(current.contentVersion)/m\(current.metadataVersion)")
            completionHandler(result, [], mustRefetch, nil)
            if createdConflictCopy || newName != nil || newParent != nil { signalWorkingSet() }
        } catch {
            Spike.log.info("modifyItem failed: \(String(describing: error), privacy: .public)")
            completionHandler(nil, [], false, ErrorMap.fileProvider(error))
        }
        return Progress()
    }

    /// Every change to a contents folder is a change to its note or the note's children.
    /// Tags and other Finder metadata on it are declined (gap 15): nothing is stored.
    private func modifyContentsFolder(noteId: String, item: NSFileProviderItem, changedFields: NSFileProviderItemFields) throws {
        let note = try server.record(noteId)
        let currentParent = try GardenEnumerator.currentEntries(server)[Projection.contentsID(noteId)]?.record.parentId
        if changedFields.contains(.parentItemIdentifier) {
            let target = item.parentItemIdentifier
            if target == .trashContainer {
                let n = try server.trashChildren(ofNote: noteId)
                StickyContents.shared.remove([noteId])
                Spike.log.info("trash contents of \(note.filename, privacy: .public): \(n) children trashed, note kept")
            } else {
                if currentParent == Projection.trashID {
                    let n = try server.restoreChildren(ofNote: noteId)
                    StickyContents.shared.insert([noteId])
                    Spike.log.info("put back contents of \(note.filename, privacy: .public): \(n) children restored")
                }
                let destination = IDMap.serverParentID(target)
                if destination != note.parentId {
                    do {
                        _ = try server.update(id: noteId, parentId: destination)
                    } catch ServerError.cycle {
                        Spike.log.info("move contents of \(note.filename, privacy: .public) REFUSED (cycle)")
                    }
                }
            }
        }
        if changedFields.contains(.filename) {
            let ext = (note.filename as NSString).pathExtension
            _ = try server.update(id: noteId, filename: "\(item.filename).\(ext)")
        }
    }

    func deleteItem(identifier: NSFileProviderItemIdentifier, baseVersion version: NSFileProviderItemVersion,
                    options: NSFileProviderDeleteItemOptions = [], request: NSFileProviderRequest,
                    completionHandler: @escaping (Error?) -> Void) -> Progress {
        do {
            // Gap 6: only a delete from Finder's trash (Empty Trash) is permanent. A delete
            // from anywhere else (dragging out of the domain, `rm`) becomes a trash, so it can
            // be put back.
            let id = IDMap.serverID(identifier)
            let inTrash = try GardenEnumerator.currentEntries(server)[id]?.record.parentId == Projection.trashID
            if let noteId = Projection.noteID(ofContents: id) {
                if inTrash {
                    let children = try server.allRecords().filter { $0.trashedVia == noteId }
                    for child in children { try server.delete(id: child.id) }
                    Spike.log.info("deleteItem contents of \(noteId, privacy: .public) FROM TRASH: \(children.count) children deleted for good, note kept")
                } else {
                    let n = try server.trashChildren(ofNote: noteId)
                    Spike.log.info("deleteItem contents of \(noteId, privacy: .public) OUTSIDE trash: \(n) children TRASHED (recoverable), note kept")
                }
                StickyContents.shared.remove([noteId])
            } else if inTrash {
                try server.delete(id: id)
                Spike.log.info("deleteItem \(id, privacy: .public) FROM TRASH: deleted for good")
            } else {
                _ = try server.update(id: id, parentId: Projection.trashID)
                Spike.log.info("deleteItem \(id, privacy: .public) OUTSIDE trash: TRASHED (recoverable)")
            }
            completionHandler(nil)
            signalWorkingSet()
        } catch ServerError.noSuchItem {
            completionHandler(nil) // already gone — deleting is idempotent
        } catch {
            completionHandler(ErrorMap.fileProvider(error))
        }
        return Progress()
    }

    // MARK: - Custom actions

    /// Gap 4(a): "Add Contents Folder" on a `.dgnote` shows an empty contents folder so a
    /// Finder user has somewhere to drop the first child. Stored per Mac (gap 4c).
    func performAction(identifier actionIdentifier: NSFileProviderExtensionActionIdentifier,
                       onItemsWithIdentifiers itemIdentifiers: [NSFileProviderItemIdentifier],
                       completionHandler: @escaping (Error?) -> Void) -> Progress {
        guard actionIdentifier == Self.addContentsAction else {
            completionHandler(NSError(domain: NSCocoaErrorDomain, code: NSFeatureUnsupportedError))
            return Progress()
        }
        let notes = itemIdentifiers.map(IDMap.serverID)
        StickyContents.shared.insert(notes)
        Spike.log.info("performAction add-contents on \(notes.count) note(s)")
        completionHandler(nil)
        signalWorkingSet()
        return Progress()
    }

    // MARK: - Helpers

    private func conflictCopyName(_ filename: String) -> String {
        let ns = filename as NSString
        let ext = ns.pathExtension
        let stem = ns.deletingPathExtension
        return ext.isEmpty ? "\(stem) (conflict from this Mac)" : "\(stem) (conflict from this Mac).\(ext)"
    }

    private func signalWorkingSet() {
        NSFileProviderManager(for: domain)?.signalEnumerator(for: .workingSet) { error in
            if let error { Spike.log.error("signal failed: \(error.localizedDescription, privacy: .public)") }
        }
    }
}
