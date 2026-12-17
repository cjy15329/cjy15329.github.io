import Foundation
import Security
import UniformTypeIdentifiers

struct RoomAttachment: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let type: String?
    let url: String
    let transcript: String?
    var isImage: Bool { type?.hasPrefix("image/") == true || UTType(filenameExtension: (name as NSString).pathExtension)?.conforms(to: .image) == true }
}

struct RoomPoll: Decodable, Equatable {
    let question: String
    let options: [String]
    let votes: [String: Int]?
}

struct RoomMessage: Decodable, Identifiable, Equatable {
    let id: Int
    let author: String
    let text: String
    let dmTo: String?
    let sid: Int?
    let time: Double
    let system: Bool?
    let recalled: Bool?
    var reads: [String]?
    let reactions: [String: [String]]?
    let attachments: [RoomAttachment]?
    let replyToId: Int?
    let poll: RoomPoll?
    let forward: Forward?

    struct Forward: Decodable, Equatable { let author: String }
    var date: Date { Date(timeIntervalSince1970: time / 1_000) }
    var preview: String {
        if recalled == true { return "消息已撤回" }
        if let poll { return "投票 · " + poll.question }
        if !text.isEmpty { return text }
        return attachments?.first.map { $0.isImage ? "照片" : $0.name } ?? "消息"
    }
}

struct RoomPerson: Decodable, Identifiable {
    let name: String
    let role: String?
    let online: Bool?
    let typing: String?
    var id: String { name }
}

struct RoomTopic: Decodable, Identifiable {
    let id: Int
    let title: String
    let kind: String?
}

struct RoomTopics: Decodable {
    let current: Int?
    let list: [RoomTopic]
}

struct RoomTask: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let assignee: String
    let status: String
    let priority: String?
    let due: String?
}

struct RoomStatus: Decodable {
    let state: String
    let current: String?
}

struct RoomSnapshot: Decodable {
    let me: String
    let cursor: Int
    let messages: [RoomMessage]
    let people: [RoomPerson]
    let gsessions: RoomTopics?
    let tasks: [RoomTask]?
    let pins: [String: Int]?
    let statuses: [String: RoomStatus]?
}

struct RoomDelta: Decodable {
    struct Read: Decodable { let id: Int; let reads: [String] }
    let cursor: Int
    let reset: Bool?
    let messages: [RoomMessage]
    let reads: [Read]?
    let people: [RoomPerson]?
    let gsessions: RoomTopics?
    let tasks: [RoomTask]?
    let pins: [String: Int]?
    let statuses: [String: RoomStatus]?
}

struct Conversation: Hashable, Codable {
    let topic: Int?
    let person: String?

    static func group(_ topic: Int) -> Self { Self(topic: topic, person: nil) }
    static func direct(_ person: String) -> Self { Self(topic: nil, person: person) }
    var key: String { person.map { "dm:" + $0 } ?? "group:\(topic ?? 1)" }
    var fields: [String: Any] {
        if let person { return ["dmTo": person] }
        return ["sid": topic ?? 1]
    }
}

struct RoomError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

private final class RoomRedirects: NSObject, URLSessionTaskDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class RoomAPI {
    static let live = URL(string: "https://43.142.118.98:8444/roomchat/")!
    private let base: URL
    private let deviceID: String
    private let session: URLSession

    init(base: URL = RoomAPI.live, deviceID: String) {
        self.base = base
        self.deviceID = deviceID
        let settings = URLSessionConfiguration.ephemeral
        settings.httpShouldSetCookies = false
        settings.timeoutIntervalForRequest = 24
        settings.timeoutIntervalForResource = 180
        settings.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: settings, delegate: RoomRedirects(), delegateQueue: nil)
    }

    func request<T: Decodable>(_ path: String, method: String = "GET", token: String? = nil, body: [String: Any]? = nil) async throws -> T {
        guard let url = URL(string: path, relativeTo: base)?.absoluteURL else {
            throw RoomError(status: 0, message: "聊天室地址无效")
        }
        var request = makeRequest(url, token: token)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        try validate(response, data: data)
        return try JSONDecoder().decode(T.self, from: data)
    }

    func action(_ path: String, method: String = "POST", token: String, body: [String: Any]) async throws {
        let _: ResultObject = try await request(path, method: method, token: token, body: body)
    }

    func credentials(code: String, name: String, identity: String) async throws -> String {
        struct Join: Decodable { let token: String }
        let joined: Join = try await request("api/join", method: "POST", body: ["code": code])
        try await action("api/identity", token: joined.token, body: ["name": name, "identityKey": identity])
        return joined.token
    }

    func download(_ attachment: RoomAttachment, token: String) async throws -> URL {
        var route = attachment.url
        if route.hasPrefix("/uploads/") { route = "/roomchat" + route }
        guard let url = URL(string: route, relativeTo: base)?.absoluteURL,
              url.scheme == base.scheme, url.host == base.host, url.port == base.port,
              url.user == nil, url.password == nil,
              url.path.hasPrefix(base.path + (base.path.hasSuffix("/") ? "" : "/") + "uploads/") else {
            throw RoomError(status: 0, message: "附件地址无效")
        }
        let (file, response) = try await session.download(for: makeRequest(url, token: token))
        try validate(response)
        return file
    }

    func uploadFile(_ url: URL, name: String, type: String, token: String) async throws -> RoomAttachment {
        let limit = 12 * 1024 * 1024
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size > 0, size <= 200 * 1024 * 1024 else {
            throw RoomError(status: 0, message: "附件必须大于 0 字节且不超过 200 MB")
        }
        if size <= limit {
            return try await request("api/upload", method: "POST", token: token, body: [
                "name": name, "type": type, "dataBase64": try Data(contentsOf: url).base64EncodedString()
            ])
        }
        struct Upload: Decodable { let id: String }
        let started: Upload = try await request("api/upload/start", method: "POST", token: token, body: [
            "name": name, "type": type, "size": size
        ])
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        while let data = try file.read(upToCount: 3 * 1024 * 1024), !data.isEmpty {
            try Task.checkCancellation()
            try await action("api/upload/chunk", token: token, body: ["id": started.id, "dataBase64": data.base64EncodedString()])
        }
        return try await request("api/upload/finish", method: "POST", token: token, body: ["id": started.id])
    }

    private func makeRequest(_ url: URL, token: String?) -> URLRequest {
        var request = URLRequest(url: url)
        request.setValue("Workbench/2.0 (iPhone; iOS)", forHTTPHeaderField: "User-Agent")
        request.setValue(deviceID, forHTTPHeaderField: "X-Device-Id")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        return request
    }

    private func validate(_ response: URLResponse, data: Data? = nil) throws {
        guard let http = response as? HTTPURLResponse else {
            throw RoomError(status: 0, message: "服务器响应无效")
        }
        guard (200..<300).contains(http.statusCode) else {
            let error = data.flatMap { try? JSONDecoder().decode(ServerError.self, from: $0) }
            throw RoomError(status: http.statusCode, message: error?.error ?? "服务器请求失败（\(http.statusCode)）")
        }
    }

    private struct ServerError: Decodable { let error: String }
    private struct ResultObject: Decodable {}
}

enum RoomToken {
    private static var item: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.cjy.workbench.roomchat", kSecAttrAccount as String: "session"]
    }
    static func read() -> String? {
        var query = item
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func write(_ token: String) {
        let data = Data(token.utf8)
        let status = SecItemUpdate(item as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var record = item
            record[kSecValueData as String] = data
            record[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            SecItemAdd(record as CFDictionary, nil)
        }
    }
    static func remove() { SecItemDelete(item as CFDictionary) }
}
