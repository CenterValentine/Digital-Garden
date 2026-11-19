import Foundation

/// What to do when a local edit arrives that was based on an older version than the server holds
/// (typical case: edited offline on this Mac while the same item changed in the web app or on
/// another device).
enum ConflictResolution: CustomStringConvertible {
    /// This Mac's bytes replace the server's newer version.
    case overwriteServer
    /// The server's version stays on the item; this Mac's bytes are saved beside it as
    /// "Name (conflict from this Mac).ext" so nothing is lost.
    case keepBoth

    var description: String {
        switch self {
        case .overwriteServer: return "overwriteServer"
        case .keepBoth: return "keepBoth"
        }
    }
}

/// Decides a content conflict for one item. Called from `modifyItem` only when the local edit's
/// base version differs from the server's current content version.
///
/// - Parameters:
///   - filename: the item's current name — its extension tells you the kind of content
///     (`.dgnote`, `.csv`, `.docx`, …).
///   - localBaseVersion: the server version this Mac's edit started from.
///   - server: the server's current record (`contentVersion`, `modifiedAt`, `size`).
func resolveContentConflict(filename: String, localBaseVersion: Int, server: ServerRecord) -> ConflictResolution {
    // TODO(owner): choose the policy. This decides what a user loses — or keeps — after an
    // offline edit collides with a newer server version. Placeholder: always keep both.
    return .keepBoth
}
