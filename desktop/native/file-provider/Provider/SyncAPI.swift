import FileProvider
import Foundation

/// Where the real garden lives and how to authenticate (spike-only storage).
///
/// SPIKE: the bearer token sits in a JSON file in the App Group container. Phase 3 moves it
/// to a Keychain access group shared with the Desktop app (FILE-PROVIDER-PLAN, M1 handoff).
struct SyncConfig: Codable {
    var baseURL: URL
    var token: String

    static var fileURL: URL {
        Spike.containerURL.appendingPathComponent("LocalState/sync-config.json")
    }

    static func load() -> SyncConfig? {
        guard let data = try? Data(contentsOf: fileURL) else { return nil }
        return try? JSONDecoder().decode(SyncConfig.self, from: data)
    }
}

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

enum SyncAPIError: Error {
    case notConfigured
    case unreachable(Error?)
    case unauthorized
    /// 410: the cursor predates the purge log — the extension must re-enumerate from scratch.
    case cursorExpired
    case notFound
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
        let (data, _) = try send(URLRequest(url: parts.url!))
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

    private func send(_ base: URLRequest) throws -> (Data, HTTPURLResponse) {
        var request = base
        request.setValue("Bearer \(config.token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 30
        let done = DispatchSemaphore(value: 0)
        var result: (Data?, URLResponse?, Error?)
        session.dataTask(with: request) { data, response, error in
            result = (data, response, error)
            done.signal()
        }.resume()
        done.wait()
        if let error = result.2 { throw SyncAPIError.unreachable(error) }
        guard let http = result.1 as? HTTPURLResponse, let data = result.0 else { throw SyncAPIError.unreachable(nil) }
        switch http.statusCode {
        case 200..<300: return (data, http)
        case 401: throw SyncAPIError.unauthorized
        case 404: throw SyncAPIError.notFound
        case 410: throw SyncAPIError.cursorExpired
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
        case .http: return NSFileProviderError(.serverUnreachable)
        }
    }
}
