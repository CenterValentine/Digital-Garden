import FileProvider
import Foundation

/// One item as `GET /api/sync/changes` sends it (lib/domain/sync/feed.ts FeedItem).
struct FeedItem: Codable, Equatable {
    var id: String
    var parentId: String
    var name: String
    var isFolder: Bool
    var contentType: String
    var contentVersion: String
    var metadataVersion: String
    var size: Int?
    var modifiedAt: String
    var pairedNoteId: String?
    /// A toolchain Live Demo: keep everything inside downloaded (a build needs real files).
    var keepDownloaded: Bool?
}

struct FeedResponse: Codable {
    var changed: Bool
    var items: [FeedItem]?
    var deletions: [String]?
    var cursor: String?
    var hasMore: Bool?
    var token: String?
    var quietForMs: Double?
}

/// A Finder change, as `PATCH /api/sync/items/:id` takes it (lib/domain/sync/writes.ts ItemChange).
struct ItemChange: Encodable {
    var name: String?
    var parentId: String?
    var trashed: Bool?
    var baseMetadataVersion: String?

    var isEmpty: Bool { name == nil && parentId == nil && trashed == nil }
}

/// Every item a write changed, in feed shape — applied to the store at once (gap 1).
struct WriteReply: Codable {
    var item: FeedItem?
    var items: [FeedItem]
    var deletions: [String]
    /// Saves only: the garden's bytes now differ from what this Mac saved — download again.
    var refetch: Bool?
    /// Saves only: the save was kept as a copy beside the item (a conflict).
    var conflictCopyId: String?
}

enum SyncAPIError: Error {
    case notConfigured
    case unreachable(Error?)
    case unauthorized
    /// 410: the cursor predates the purge log — the extension must re-enumerate from scratch.
    case cursorExpired
    case notFound
    /// 400/403/409: the server refused the change (a cycle, a bad destination). Finder gets
    /// the server's item back, so macOS puts the file back where it was.
    case rejected(Int, String?)
    /// 413: over the inline upload limit (4 MB) — the presigned path is the next 1b step.
    case tooLarge
    case http(Int)
}

/// The two read endpoints of the sync API, called synchronously from the extension's own
/// background queues (File Provider callbacks never run on the main thread).
final class SyncAPI: NSObject, URLSessionTaskDelegate {
    private let config: SyncConfig
    private lazy var session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)

    init(config: SyncConfig) {
        self.config = config
    }

    func changes(cursor: String, seen: String?) throws -> FeedResponse {
        var parts = URLComponents(url: config.baseURL.appendingPathComponent("api/sync/changes"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "cursor", value: cursor)] + (seen.map { [URLQueryItem(name: "seen", value: $0)] } ?? [])
        // A first listing renders sizes server-side; the server ends a page at ~20 s, so this
        // allows a slow function plus a cold start.
        let (data, _) = try send(URLRequest(url: parts.url!), timeout: 120)
        return try JSONDecoder().decode(FeedResponse.self, from: data)
    }

    /// Downloads one item's bytes to `destination`. Returns the content version the server
    /// actually served (X-Content-Version), which may be newer than the one Finder asked for.
    func download(id: String, to destination: URL) throws -> String? {
        let url = config.baseURL.appendingPathComponent("api/sync/items/\(id)/content")
        let (data, response) = try send(URLRequest(url: url))
        try data.write(to: destination, options: .atomic)
        return response.value(forHTTPHeaderField: "X-Content-Version")
    }

    /// Rename, move, trash or put back (FILE-PROVIDER-SYNC-API D10).
    func patch(id: String, change: ItemChange) throws -> WriteReply {
        var request = URLRequest(url: itemURL(id))
        request.httpMethod = "PATCH"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(change)
        let (data, _) = try send(request)
        return try JSONDecoder().decode(WriteReply.self, from: data)
    }

    /// Finder created a folder or a file (≤ 4 MB inline). `.dgnote` becomes a note server-side.
    func create(parentId: String, name: String, isFolder: Bool, contents: URL?, mimeType: String?) throws -> WriteReply {
        var parts = URLComponents(url: config.baseURL.appendingPathComponent("api/sync/items"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "parentId", value: parentId), URLQueryItem(name: "name", value: name),
                            URLQueryItem(name: "kind", value: isFolder ? "folder" : "file")]
        var request = URLRequest(url: parts.url!)
        request.httpMethod = "POST"
        if let contents { request.httpBody = try Data(contentsOf: contents) }
        if let mimeType { request.setValue(mimeType, forHTTPHeaderField: "X-File-Type") }
        let (data, _) = try send(request)
        return try JSONDecoder().decode(WriteReply.self, from: data)
    }

    /// Finder saved new contents, started from `baseVersion` (merge / keep-both server-side).
    func save(id: String, baseVersion: String, contents: URL, mimeType: String?) throws -> WriteReply {
        var parts = URLComponents(url: config.baseURL.appendingPathComponent("api/sync/items").appendingPathComponent(id).appendingPathComponent("content"),
                                  resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "baseVersion", value: baseVersion)]
        var request = URLRequest(url: parts.url!)
        request.httpMethod = "PUT"
        request.httpBody = try Data(contentsOf: contents)
        if let mimeType { request.setValue(mimeType, forHTTPHeaderField: "X-File-Type") }
        let (data, _) = try send(request)
        return try JSONDecoder().decode(WriteReply.self, from: data)
    }

    /// Inline bodies stop here; larger files take the presigned path (a function takes 4.5 MB).
    static let inlineLimit = 4 * 1024 * 1024

    private struct BeginUpload: Decodable {
        var url: String
        var method: String
        var headers: [String: String]
        var token: String
    }

    /// A large create or save: begin (the server checks where it's going) → PUT the file
    /// straight to storage, streamed from disk → complete (the server checksums it itself).
    func uploadLarge(op: String, target: String, name: String?, baseVersion: String?, file: URL, mimeType: String?) throws -> WriteReply {
        let size = (try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.intValue ?? 0
        var begin = URLRequest(url: config.baseURL.appendingPathComponent("api/sync/uploads"))
        begin.httpMethod = "POST"
        begin.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var body: [String: Any] = ["op": op, "target": target, "size": size]
        if let name { body["name"] = name }
        if let baseVersion { body["baseVersion"] = baseVersion }
        if let mimeType { body["mimeType"] = mimeType }
        begin.httpBody = try JSONSerialization.data(withJSONObject: body)
        let started = try JSONDecoder().decode(BeginUpload.self, from: try send(begin).0)

        // The presigned URL carries its own signature: no Authorization header, and every
        // header the server signed (Content-Type, SSE) exactly as given.
        guard let putURL = URL(string: started.url) else { throw SyncAPIError.http(0) }
        var put = URLRequest(url: putURL)
        put.httpMethod = started.method
        put.timeoutInterval = 600
        for (header, value) in started.headers { put.setValue(value, forHTTPHeaderField: header) }
        let done = DispatchSemaphore(value: 0)
        var result: (URLResponse?, Error?)
        URLSession.shared.uploadTask(with: put, fromFile: file) { _, response, error in
            result = (response, error)
            done.signal()
        }.resume()
        done.wait()
        if let error = result.1 { throw SyncAPIError.unreachable(error) }
        guard let status = (result.0 as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
            throw SyncAPIError.http((result.0 as? HTTPURLResponse)?.statusCode ?? 0)
        }

        var complete = URLRequest(url: config.baseURL.appendingPathComponent("api/sync/uploads/complete"))
        complete.httpMethod = "POST"
        complete.setValue("application/json", forHTTPHeaderField: "Content-Type")
        complete.httpBody = try JSONSerialization.data(withJSONObject: ["token": started.token])
        return try JSONDecoder().decode(WriteReply.self, from: try send(complete).0)
    }

    /// Permanent delete — the server only purges what Finder itself trashed (D10).
    func delete(id: String) throws -> WriteReply {
        var request = URLRequest(url: itemURL(id))
        request.httpMethod = "DELETE"
        let (data, _) = try send(request)
        return try JSONDecoder().decode(WriteReply.self, from: data)
    }

    /// One path segment per id; a `:contents` id keeps its colon (the route decodes it).
    private func itemURL(_ id: String) -> URL {
        config.baseURL.appendingPathComponent("api/sync/items").appendingPathComponent(id)
    }

    private func send(_ base: URLRequest, timeout: TimeInterval = 30) throws -> (Data, HTTPURLResponse) {
        var request = base
        request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = timeout
        let done = DispatchSemaphore(value: 0)
        var result: (Data?, URLResponse?, Error?)
        session.dataTask(with: request) { data, response, error in
            result = (data, response, error)
            done.signal()
        }.resume()
        done.wait()
        // Every failure is logged: macOS reports most of them to Finder as "can't connect"
        // (-1004), which hides whether it was a timeout, a 5xx or a refused token.
        let path = request.url?.path ?? "?"
        let method = request.httpMethod ?? "GET"
        if let error = result.2 {
            let ns = error as NSError
            Garden.log.error("sync \(method, privacy: .public) \(path, privacy: .public) failed: \(ns.domain, privacy: .public) \(ns.code)")
            throw SyncAPIError.unreachable(error)
        }
        guard let http = result.1 as? HTTPURLResponse, let data = result.0 else { throw SyncAPIError.unreachable(nil) }
        if !(200..<300).contains(http.statusCode) {
            Garden.log.error("sync \(method, privacy: .public) \(path, privacy: .public) → HTTP \(http.statusCode)")
        }
        switch http.statusCode {
        case 200..<300: return (data, http)
        case 401: throw SyncAPIError.unauthorized
        case 404: throw SyncAPIError.notFound
        case 410: throw SyncAPIError.cursorExpired
        case 413: throw SyncAPIError.tooLarge
        case 400, 403, 409:
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["message"] as? String
            throw SyncAPIError.rejected(http.statusCode, message)
        default: throw SyncAPIError.http(http.statusCode)
        }
    }

    /// Files redirect to a presigned storage URL. That URL carries its own signature, and
    /// S3/R2 reject a request that ALSO has an Authorization header — so drop ours there.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        var next = request
        if next.url?.host != config.baseURL.host {
            next.setValue(nil, forHTTPHeaderField: "Authorization")
        }
        completionHandler(next)
    }
}

extension SyncAPIError {
    var fileProviderError: Error {
        switch self {
        case .notConfigured, .unauthorized: return NSFileProviderError(.notAuthenticated)
        case .unreachable: return NSFileProviderError(.serverUnreachable)
        case .cursorExpired: return NSFileProviderError(.syncAnchorExpired)
        case .notFound: return NSFileProviderError(.noSuchItem)
        case .rejected(_, let message) where message == "excluded": return NSFileProviderError(.excludedFromSync)
        case .rejected: return NSFileProviderError(.cannotSynchronize)
        case .tooLarge: return NSFileProviderError(.cannotSynchronize)
        case .http: return NSFileProviderError(.serverUnreachable)
        }
    }
}
