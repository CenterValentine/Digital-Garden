import FileProvider
import UniformTypeIdentifiers

/// Replicated File Provider: macOS keeps the local replica (placeholders, downloaded files,
/// pending edits); this class only translates between the system and the server. Every call
/// that hits an unreachable server returns `.serverUnreachable`, and the system retries later —
/// that is the offline story the spike verifies.
final class FileProviderExtension: NSObject, NSFileProviderReplicatedExtension {
    private let domain: NSFileProviderDomain
    private let server = FakeServer.shared

    required init(domain: NSFileProviderDomain) {
        self.domain = domain
        super.init()
        Spike.log.info("extension init for domain \(domain.identifier.rawValue, privacy: .public)")
    }

    func invalidate() {}

    // MARK: - Reads

    func item(for identifier: NSFileProviderItemIdentifier, request: NSFileProviderRequest,
              completionHandler: @escaping (NSFileProviderItem?, Error?) -> Void) -> Progress {
        do {
            completionHandler(GardenItem(try server.record(IDMap.serverID(identifier))), nil)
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
            completionHandler(dest, GardenItem(rec), nil)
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
                parentId: IDMap.serverID(itemTemplate.parentItemIdentifier),
                filename: itemTemplate.filename,
                isFolder: isFolder,
                contents: fields.contains(.contents) ? url : nil
            )
            Spike.log.info("createItem \(rec.filename, privacy: .public) folder=\(isFolder)")
            completionHandler(GardenItem(rec), [], false, nil)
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
        let serverID = IDMap.serverID(item.itemIdentifier)
        do {
            var current = try server.record(serverID)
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
            let newParent = changedFields.contains(.parentItemIdentifier) ? IDMap.serverID(item.parentItemIdentifier) : nil
            if newName != nil || newParent != nil || contents != nil {
                current = try server.update(id: serverID, filename: newName, parentId: newParent, contents: contents)
            }
            Spike.log.info("modifyItem \(current.filename, privacy: .public) fields=\(changedFields.rawValue) → v\(current.contentVersion)/m\(current.metadataVersion)")
            completionHandler(GardenItem(current), [], mustRefetch, nil)
            if createdConflictCopy { signalWorkingSet() }
        } catch {
            Spike.log.info("modifyItem failed: \(String(describing: error), privacy: .public)")
            completionHandler(nil, [], false, ErrorMap.fileProvider(error))
        }
        return Progress()
    }

    func deleteItem(identifier: NSFileProviderItemIdentifier, baseVersion version: NSFileProviderItemVersion,
                    options: NSFileProviderDeleteItemOptions = [], request: NSFileProviderRequest,
                    completionHandler: @escaping (Error?) -> Void) -> Progress {
        do {
            try server.delete(id: IDMap.serverID(identifier))
            Spike.log.info("deleteItem \(identifier.rawValue, privacy: .public)")
            completionHandler(nil)
        } catch ServerError.noSuchItem {
            completionHandler(nil) // already gone — deleting is idempotent
        } catch {
            completionHandler(ErrorMap.fileProvider(error))
        }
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
