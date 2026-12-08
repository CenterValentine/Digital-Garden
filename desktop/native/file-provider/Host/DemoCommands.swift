import CryptoKit
import FileProvider
import Foundation

/// Live Demo commands for AI agents on the desktop (LIVE-DEMOS-PLAN §14.7, L2c), behind the
/// `garden` CLI the Desktop app installs:
///
///     garden-fp --locate <content-id>                  → {"ok":true,"path":"…/My Garden/…"}
///     garden-fp --publish-demo <demo-id> <dir> [--ai]  → {"ok":true,"url":"…","fileCount":n}
///
/// Publishing uploads a BUILD (e.g. `./dist`) as a new release: list → presigned PUTs straight
/// to storage → complete (server-side: secret scan, preflight, then live). The token never
/// leaves this process; build output never syncs as garden content.
enum DemoCommands {
    private static let skipped: Set<String> = [".DS_Store", "node_modules", ".git", ".dgignore"]

    // MARK: - --locate

    /// The item's path in Finder. A demo is a folder there; Claude Code works inside it.
    static func locate(_ id: String) -> [String: Any] {
        guard let manager = NSFileProviderManager(for: Garden.domain()) else {
            return fail("the Finder location isn't set up on this Mac (open the Digital Garden app)")
        }
        var found: URL?
        var problem: Error?
        let done = DispatchSemaphore(value: 0)
        manager.getUserVisibleURL(for: NSFileProviderItemIdentifier(id)) { url, error in
            found = url
            problem = error
            done.signal()
        }
        if done.wait(timeout: .now() + 30) == .timedOut { return fail("timed out waiting for fileproviderd") }
        if let problem { return fail("not found in Finder (\((problem as NSError).localizedDescription)); is it inside the linked garden?") }
        guard let url = found else { return fail("not found in Finder; is it inside the linked garden?") }
        return ["ok": true, "id": id, "path": url.path]
    }

    // MARK: - --publish-demo

    private struct LocalFile {
        let path: String
        let url: URL
        let size: Int
        let sha256: String
    }

    static func publish(demoId: String, directory: String, byAI: Bool) -> [String: Any] {
        guard let config = SyncConfig.load() else {
            return fail("this Mac isn't linked: sign in to the Digital Garden app (garden status)")
        }
        let root = URL(fileURLWithPath: (directory as NSString).expandingTildeInPath).standardizedFileURL
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: root.path, isDirectory: &isDirectory), isDirectory.boolValue else {
            return fail("not a folder: \(root.path) — build first (e.g. npm run build), then pass its output folder")
        }

        let files: [LocalFile]
        do {
            files = try collect(root)
        } catch {
            return fail("couldn't read \(root.path): \((error as NSError).localizedDescription)")
        }
        guard !files.isEmpty else { return fail("\(root.path) is empty — build first") }
        let listing: [[String: Any]] = files.map { ["path": $0.path, "size": $0.size, "sha256": $0.sha256] }

        // 1. begin
        let base = config.baseURL.appendingPathComponent("api/sync/demos/\(demoId)/builds")
        let begun = post(base, body: ["files": listing, "publishedBy": byAI ? "ai" : "user"], token: config.token)
        guard let plan = begun.json, plan["ok"] as? Bool == true,
              let uploadToken = plan["token"] as? String,
              let uploads = plan["uploads"] as? [[String: Any]] else {
            return serverFailure(begun, step: "start the upload")
        }

        // 2. upload — a few at a time; each PUT goes straight to storage.
        let byPath = Dictionary(uniqueKeysWithValues: files.map { ($0.path, $0) })
        let lock = NSLock()
        var failed: [String] = []
        DispatchQueue.concurrentPerform(iterations: uploads.count) { index in
            let upload = uploads[index]
            guard let path = upload["path"] as? String, let file = byPath[path],
                  let address = (upload["url"] as? String).flatMap(URL.init(string:)) else {
                lock.lock(); failed.append(upload["path"] as? String ?? "?"); lock.unlock()
                return
            }
            var request = URLRequest(url: address, timeoutInterval: 300)
            request.httpMethod = upload["method"] as? String ?? "PUT"
            for (name, value) in upload["headers"] as? [String: String] ?? [:] { request.setValue(value, forHTTPHeaderField: name) }
            if !putFile(request, file.url) {
                lock.lock(); failed.append(path); lock.unlock()
            }
        }
        if !failed.isEmpty {
            return fail("\(failed.count) file(s) didn't upload (e.g. \(failed.prefix(3).joined(separator: ", "))); run it again")
        }

        // 3. complete — the server checks everything, then publishes.
        let finished = post(base.appendingPathComponent("complete"), body: ["token": uploadToken, "files": listing], token: config.token)
        guard let result = finished.json, result["ok"] as? Bool == true else {
            return serverFailure(finished, step: "publish")
        }
        var reply: [String: Any] = ["ok": true, "published": true, "demoId": demoId, "fileCount": files.count]
        for key in ["url", "releaseId", "totalBytes", "warnings"] { if let value = result[key] { reply[key] = value } }
        return reply
    }

    /// Every regular file under `root`, relative "/" paths, skipping Finder and VCS litter.
    private static func collect(_ root: URL) throws -> [LocalFile] {
        let keys: [URLResourceKey] = [.isRegularFileKey, .isDirectoryKey, .fileSizeKey, .isSymbolicLinkKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys) else { return [] }
        var files: [LocalFile] = []
        let prefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
        while let url = walker.nextObject() as? URL {
            let values = try url.resourceValues(forKeys: Set(keys))
            if skipped.contains(url.lastPathComponent) {
                if values.isDirectory == true { walker.skipDescendants() }
                continue
            }
            guard values.isRegularFile == true, values.isSymbolicLink != true else { continue }
            let full = url.standardizedFileURL.path
            guard full.hasPrefix(prefix) else { continue }
            let data = try Data(contentsOf: url, options: .mappedIfSafe)
            let digest = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            files.append(LocalFile(path: String(full.dropFirst(prefix.count)), url: url, size: data.count, sha256: digest))
        }
        return files
    }

    // MARK: - Plumbing

    private struct Reply {
        var status: Int
        var json: [String: Any]?
        var error: String?
    }

    private static func post(_ url: URL, body: [String: Any], token: String) -> Reply {
        var request = URLRequest(url: url, timeoutInterval: 120)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        var reply = Reply(status: 0)
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { data, response, error in
            reply.status = (response as? HTTPURLResponse)?.statusCode ?? 0
            reply.error = error.map { ($0 as NSError).localizedDescription }
            if let data { reply.json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] }
            done.signal()
        }.resume()
        done.wait()
        return reply
    }

    private static func putFile(_ request: URLRequest, _ file: URL) -> Bool {
        var ok = false
        let done = DispatchSemaphore(value: 0)
        URLSession.shared.uploadTask(with: request, fromFile: file) { _, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            ok = error == nil && (200..<300).contains(status)
            done.signal()
        }.resume()
        done.wait()
        return ok
    }

    private static func serverFailure(_ reply: Reply, step: String) -> [String: Any] {
        if let message = reply.json?["message"] as? String {
            var result = fail("couldn't \(step): \(message)")
            if let issues = reply.json?["issues"] { result["issues"] = issues }
            return result
        }
        if let error = reply.error { return fail("couldn't \(step): \(error)") }
        return fail("couldn't \(step) (HTTP \(reply.status))")
    }

    private static func fail(_ message: String) -> [String: Any] { ["ok": false, "error": message] }
}
