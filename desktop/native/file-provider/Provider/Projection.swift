import FileProvider

/// One item as Finder sees it. `pairedNoteId` is set only on a note's Finder-only
/// `<noteId>:contents` folder (layout B, FILE-PROVIDER-PLAN "Notes that hold content").
struct FinderEntry {
    var record: ServerRecord
    var pairedNoteId: String?
}

/// Server records → Finder items. The server never stores `:contents`; it exists only here,
/// derived from the note and its children, and paired by IDENTIFIER, never by name.
enum Projection {
    static let suffix = ":contents"
    static let trashID = NSFileProviderItemIdentifier.trashContainer.rawValue

    static func contentsID(_ noteId: String) -> String { noteId + suffix }

    static func noteID(ofContents id: String) -> String? {
        id.hasSuffix(suffix) ? String(id.dropLast(suffix.count)) : nil
    }

    static func isNote(_ record: ServerRecord) -> Bool {
        !record.isFolder && (record.filename as NSString).pathExtension.lowercased() == "dgnote"
    }

    /// APFS compares names case-insensitively and Unicode-normalised: "Title" and "title",
    /// or a precomposed vs decomposed "é", are the same name on disk.
    static func diskKey(_ name: String) -> String {
        name.precomposedStringWithCanonicalMapping.folding(options: [.caseInsensitive], locale: nil)
    }

    /// Gap 3, PATH STABILITY WINS: a clash renames only the contents folder, never the note.
    static func uniqueFolderName(_ stem: String, taken: inout Set<String>) -> String {
        var candidate = stem
        var n = 2
        while taken.contains(diskKey(candidate)) {
            candidate = "\(stem) (\(n))"
            n += 1
        }
        taken.insert(diskKey(candidate))
        return candidate
    }

    /// - Parameter sticky: notes whose `:contents` this Mac keeps even when empty (gaps 4c, 5).
    static func build(_ records: [ServerRecord], sticky: Set<String>) -> [String: FinderEntry] {
        let byId = Dictionary(uniqueKeysWithValues: records.map { ($0.id, $0) })
        var liveChildren: [String: Int] = [:]
        var trashedChildren: [String: Int] = [:]
        for r in records {
            if let via = r.trashedVia { trashedChildren[via, default: 0] += 1 }
            else { liveChildren[r.parentId, default: 0] += 1 }
        }

        // Which notes get a contents folder, and where it sits.
        var contentsParent: [String: String] = [:]
        for note in records where isNote(note) {
            if liveChildren[note.id, default: 0] > 0 || sticky.contains(note.id) {
                contentsParent[note.id] = note.parentId
            } else if trashedChildren[note.id, default: 0] > 0 {
                contentsParent[note.id] = trashID
            }
        }

        var entries: [String: FinderEntry] = [:]
        var takenByParent: [String: Set<String>] = [:]
        for r in records {
            var finder = r
            if let via = r.trashedVia {
                finder.parentId = contentsID(via)
            } else if contentsParent[r.parentId] != nil {
                finder.parentId = contentsID(r.parentId)
            }
            entries[r.id] = FinderEntry(record: finder, pairedNoteId: nil)
            takenByParent[finder.parentId, default: []].insert(diskKey(finder.filename))
        }

        // Name contents folders after the real siblings, in a stable order, so a clash
        // always resolves the same way on every enumeration.
        for noteId in contentsParent.keys.sorted() {
            guard let note = byId[noteId], let parent = contentsParent[noteId] else { continue }
            let stem = (note.filename as NSString).deletingPathExtension
            let name = uniqueFolderName(stem, taken: &takenByParent[parent, default: []])
            let folder = ServerRecord(
                id: contentsID(noteId), parentId: parent, filename: name, isFolder: true,
                contentVersion: 1, metadataVersion: note.metadataVersion, size: 0,
                modifiedAt: note.modifiedAt, deleted: false, changedAt: note.changedAt
            )
            entries[folder.id] = FinderEntry(record: folder, pairedNoteId: noteId)
        }
        return entries
    }
}

/// Per-Mac list of notes whose `:contents` folder stays visible even when empty (gaps 4c, 5).
/// Lives in the extension's App Group, never on the server: another Mac decides for itself.
final class StickyContents {
    static let shared = StickyContents()

    private struct Stored: Codable {
        var version = 0
        var notes: Set<String> = []
    }

    private let url: URL
    private var stored: Stored

    private init() {
        let dir = Garden.containerURL.appendingPathComponent("LocalState", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        url = dir.appendingPathComponent("sticky-contents.json")
        stored = (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(Stored.self, from: $0) } ?? Stored()
    }

    var notes: Set<String> { stored.notes }
    /// Bumped on every change; part of the sync anchor so a local-only change is enumerated.
    var version: Int { stored.version }

    func insert(_ noteIds: [String]) { mutate { $0.formUnion(noteIds) } }
    func remove(_ noteIds: [String]) { mutate { $0.subtract(noteIds) } }

    private func mutate(_ change: (inout Set<String>) -> Void) {
        var next = stored.notes
        change(&next)
        guard next != stored.notes else { return }
        stored.notes = next
        stored.version += 1
        try? JSONEncoder().encode(stored).write(to: url, options: .atomic)
    }
}

/// The sync anchor carries both clocks: the server's generation and this Mac's sticky version.
enum Anchor {
    static func encode(server: Int, sticky: Int) -> NSFileProviderSyncAnchor {
        NSFileProviderSyncAnchor(Data("\(server):\(sticky)".utf8))
    }

    static func decode(_ anchor: NSFileProviderSyncAnchor) -> (server: Int, sticky: Int) {
        let parts = String(decoding: anchor.rawValue, as: UTF8.self).split(separator: ":")
        return (Int(parts.first ?? "") ?? 0, parts.count > 1 ? Int(parts[1]) ?? 0 : 0)
    }
}
