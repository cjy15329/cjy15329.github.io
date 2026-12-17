import Foundation
import SwiftUI
import UIKit

struct OutgoingMessage: Identifiable {
    let id = UUID()
    let scope: Conversation
    let text: String
    let attachments: [RoomAttachment]
    let reply: Int?
    let poll: [String: Any]?
    var sending = false
    var error: String?
}

@MainActor
final class RoomStore: ObservableObject {
    @Published private(set) var token = RoomToken.read()
    @Published private(set) var me = ""
    @Published private(set) var people: [RoomPerson] = []
    @Published private(set) var topics: [RoomTopic] = []
    @Published private(set) var tasks: [RoomTask] = []
    @Published private(set) var statuses: [String: RoomStatus] = [:]
    @Published private(set) var threads: [Conversation: [RoomMessage]] = [:]
    @Published private(set) var pins: [String: Int] = [:]
    @Published private(set) var current: Int?
    @Published private(set) var hidden: Set<String> = []
    @Published private(set) var primary: Conversation?
    @Published private(set) var outbox: [OutgoingMessage] = []
    @Published private(set) var isConnected = false
    @Published private(set) var syncError: String?
    @Published var notice: String?

    let api: RoomAPI
    let images = NSCache<NSString, UIImage>()
    private var cursor: Int?
    private var readInFlight: [Conversation: Int] = [:]
    private var presenceDate = Date.distantPast

    init() {
        let prefs = UserDefaults.standard
        let deviceID = prefs.string(forKey: "room.device") ?? UUID().uuidString
        prefs.set(deviceID, forKey: "room.device")
        #if DEBUG
        if ProcessInfo.processInfo.environment["WORKBENCH_SIMULATOR_FIXTURE"] == "1" {
            token = nil
            api = RoomAPI(base: URL(string: "http://localhost:48127/roomchat/")!, deviceID: deviceID)
        } else {
            api = RoomAPI(deviceID: deviceID)
        }
        #else
        api = RoomAPI(deviceID: deviceID)
        #endif
        images.totalCostLimit = 40 * 1024 * 1024
    }

    var main: Conversation? {
        if let primary, allConversations.contains(primary) { return primary }
        return current.map(Conversation.group)
    }

    var allConversations: [Conversation] {
        topics.map { .group($0.id) } + people.filter { $0.name != me }.map { .direct($0.name) }
    }

    func title(_ scope: Conversation) -> String {
        if let person = scope.person { return person }
        return topics.first { $0.id == scope.topic }?.title ?? "会话"
    }

    func subtitle(_ scope: Conversation) -> String {
        guard let person = scope.person else { return "\(people.filter { $0.online == true }.count) 人在线" }
        guard let profile = people.first(where: { $0.name == person }) else { return "私聊" }
        if profile.typing == me { return "正在输入…" }
        if profile.online == true { return "在线" }
        return profile.role ?? "私聊"
    }

    func unread(_ scope: Conversation) -> Int {
        (threads[scope] ?? []).filter {
            $0.author != me && $0.system != true && $0.recalled != true && !($0.reads ?? []).contains(me)
        }.count
    }

    func pinned(_ scope: Conversation) -> RoomMessage? {
        let key: String
        if let peer = scope.person {
            let list = [me, peer].sorted()
            guard let data = try? JSONSerialization.data(withJSONObject: list, options: [.withoutEscapingSlashes]),
                  let pair = String(data: data, encoding: .utf8) else { return nil }
            key = "dm:" + pair
        } else {
            key = scope.key
        }
        return threads[scope]?.first { $0.id == pins[key] }
    }

    func signIn(code: String, name: String, identity: String) async throws {
        let credential = try await api.credentials(code: code, name: name, identity: identity)
        let snapshot: RoomSnapshot = try await api.request("api/state", token: credential)
        RoomToken.write(credential)
        token = credential
        apply(snapshot)
    }

    func signOut() {
        RoomToken.remove()
        token = nil
        me = ""
        cursor = nil
        threads = [:]
        people = []
        topics = []
        tasks = []
        statuses = [:]
        pins = [:]
        current = nil
        hidden = []
        primary = nil
        outbox = []
        syncError = nil
        isConnected = false
        readInFlight = [:]
        images.removeAllObjects()
    }

    func follow() async {
        guard let credential = token else { return }
        var delay: UInt64 = 1_600_000_000
        while !Task.isCancelled, token == credential {
            do {
                if let cursor {
                    let update: RoomDelta = try await api.request("api/messages-after?cursor=\(cursor)", token: credential)
                    guard token == credential, !Task.isCancelled else { return }
                    if update.reset == true { try await reload(using: credential) }
                    else { apply(update) }
                } else {
                    try await reload(using: credential)
                }
                isConnected = true
                syncError = nil
                delay = 1_600_000_000
            } catch is CancellationError {
                return
            } catch let error as RoomError where error.status == 401 {
                if token == credential { signOut(); notice = "登录已过期，请重新进入房间。" }
                return
            } catch {
                guard token == credential, !Task.isCancelled else { return }
                isConnected = false
                syncError = error.localizedDescription
                delay = min(delay * 2, 20_000_000_000)
            }
            do { try await Task.sleep(nanoseconds: delay) } catch { return }
        }
    }

    func refresh() async {
        guard let token else { return }
        do { try await reload(using: token); syncError = nil }
        catch { notice = error.localizedDescription }
    }

    private func reload(using credential: String) async throws {
        let snapshot: RoomSnapshot = try await api.request("api/state", token: credential)
        guard token == credential, !Task.isCancelled else { return }
        apply(snapshot)
    }

    private func apply(_ snapshot: RoomSnapshot) {
        if me != snapshot.me {
            let prefs = UserDefaults.standard
            let suffix = snapshot.me
            hidden = Set(prefs.stringArray(forKey: "room.hidden." + suffix) ?? [])
            primary = prefs.data(forKey: "room.primary." + suffix).flatMap { try? JSONDecoder().decode(Conversation.self, from: $0) }
        }
        me = snapshot.me
        cursor = snapshot.cursor
        threads = Dictionary(grouping: snapshot.messages, by: scope(of:)).mapValues { $0.sorted { $0.id < $1.id } }
        people = snapshot.people
        topics = snapshot.gsessions?.list ?? []
        current = snapshot.gsessions?.current
        tasks = snapshot.tasks ?? []
        pins = snapshot.pins ?? [:]
        statuses = snapshot.statuses ?? [:]
        isConnected = true
    }

    private func apply(_ update: RoomDelta) {
        guard update.cursor >= (cursor ?? 0) else { return }
        cursor = update.cursor
        if let people = update.people { self.people = people }
        if let list = update.gsessions { current = list.current; topics = list.list }
        if let pins = update.pins { self.pins = pins }
        if let tasks = update.tasks { self.tasks = tasks }
        if let statuses = update.statuses { self.statuses = statuses }

        var updated = threads
        for thread in Dictionary(grouping: update.messages, by: scope(of:)) {
            var byID = Dictionary(uniqueKeysWithValues: (updated[thread.key] ?? []).map { ($0.id, $0) })
            for message in thread.value { byID[message.id] = message }
            updated[thread.key] = byID.values.sorted { $0.id < $1.id }
        }
        if let reads = update.reads, !reads.isEmpty {
            let byID = Dictionary(uniqueKeysWithValues: reads.map { ($0.id, $0.reads) })
            updated = updated.mapValues { $0.map { message in
                guard let list = byID[message.id] else { return message }
                var change = message
                change.reads = list
                return change
            } }
        }
        if updated != threads { threads = updated }
    }

    private func scope(of message: RoomMessage) -> Conversation {
        if let dm = message.dmTo, !dm.isEmpty { return .direct(message.author == me ? dm : message.author) }
        return .group(message.sid ?? 1)
    }

    private func upsert(_ message: RoomMessage) {
        let key = scope(of: message)
        var items = threads[key] ?? []
        if let index = items.firstIndex(where: { $0.id == message.id }) { items[index] = message }
        else { items.append(message); items.sort { $0.id < $1.id } }
        threads[key] = items
    }

    func toggleHidden(_ scope: Conversation) {
        if hidden.remove(scope.key) == nil { hidden.insert(scope.key) }
        UserDefaults.standard.set(Array(hidden), forKey: "room.hidden." + me)
    }

    func setPrimary(_ scope: Conversation) {
        primary = scope
        if hidden.contains(scope.key) { toggleHidden(scope) }
        if let data = try? JSONEncoder().encode(scope) {
            UserDefaults.standard.set(data, forKey: "room.primary." + me)
        }
    }

    func send(scope: Conversation, text: String, attachments: [RoomAttachment], reply: Int?, poll: [String: Any]? = nil) {
        let pending = OutgoingMessage(scope: scope, text: text, attachments: attachments, reply: reply, poll: poll)
        outbox.append(pending)
        Task { await sendPending(pending.id) }
    }

    func sendPending(_ id: UUID) async {
        guard let token, let index = outbox.firstIndex(where: { $0.id == id }), !outbox[index].sending else { return }
        let item = outbox[index]
        outbox[index].sending = true
        outbox[index].error = nil
        var body = item.scope.fields
        body["clientId"] = id.uuidString
        body["text"] = item.text
        body["attachments"] = item.attachments.map { ["id": $0.id] }
        body["replyToId"] = item.reply
        body["poll"] = item.poll
        do {
            let message: RoomMessage = try await api.request("api/messages", method: "POST", token: token, body: body)
            guard self.token == token else { return }
            upsert(message)
            outbox.removeAll { $0.id == id }
        } catch {
            guard let index = outbox.firstIndex(where: { $0.id == id }) else { return }
            outbox[index].sending = false
            outbox[index].error = error.localizedDescription
        }
    }

    func discardPending(_ id: UUID) { outbox.removeAll { $0.id == id && !$0.sending } }

    func markRead(_ scope: Conversation) async {
        guard let token, let items = threads[scope] else { return }
        let ids = items.filter { $0.author != me && $0.system != true && !($0.reads ?? []).contains(me) }.map(\.id)
        guard let last = ids.last, (readInFlight[scope] ?? 0) < last else { return }
        readInFlight[scope] = last
        do { try await api.action("api/read", token: token, body: ["ids": ids]) }
        catch { if readInFlight[scope] == last { readInFlight[scope] = nil } }
    }

    func presence(in scope: Conversation?, typing: Bool = false) {
        guard let token, isConnected, Date().timeIntervalSince(presenceDate) > (typing ? 3 : 15) else { return }
        presenceDate = Date()
        let peer = scope?.person ?? ""
        Task { try? await api.action("api/presence", token: token, body: ["dmTo": peer, "typing": typing]) }
    }

    func changeMessage(_ message: RoomMessage, action: String, body: [String: Any] = [:]) async {
        guard let token else { return }
        let suffix = action.isEmpty ? "" : "/" + action
        do {
            let changed: RoomMessage = try await api.request("api/messages/\(message.id)\(suffix)",
                method: action.isEmpty ? "PATCH" : "POST", token: token, body: body)
            guard self.token == token else { return }
            upsert(changed)
        } catch { notice = error.localizedDescription }
    }

    func forward(_ message: RoomMessage, to scope: Conversation) async {
        var body = scope.fields
        body["clientId"] = UUID().uuidString
        await changeMessage(message, action: "forward", body: body)
    }

    func pin(_ message: RoomMessage?, in scope: Conversation) async {
        guard let token else { return }
        var body = scope.fields
        body["id"] = message?.id ?? 0
        do {
            let updated: [String: Int] = try await api.request("api/pin", method: "POST", token: token, body: body)
            if self.token == token { pins = updated }
        } catch { notice = error.localizedDescription }
    }

    func createTopic(_ title: String) async {
        await perform("api/gsession/start", body: ["title": title])
    }

    func renameTopic(_ scope: Conversation, title: String) async {
        guard let id = scope.topic else { return }
        await perform("api/gsession/rename", body: ["id": id, "title": title])
    }

    func canDelete(_ scope: Conversation) -> Bool {
        guard let id = scope.topic else { return scope.person != nil }
        guard let topic = topics.first(where: { $0.id == id }) else { return false }
        return me == "我" && topic.kind != "codex" && topic.kind != "shared"
    }

    func delete(_ scope: Conversation) async {
        guard canDelete(scope) else { return }
        if let id = scope.topic {
            await perform("api/gsession/delete", body: ["id": id])
        } else {
            var body = scope.fields
            body["range"] = "all"
            body["confirm"] = true
            await perform("api/clear", body: body)
        }
    }

    func setStatus(_ state: String, current: String) async {
        await perform("api/status", body: ["state": state, "current": current])
    }

    func updateTask(_ task: RoomTask, status: String) async {
        await perform("api/tasks/\(task.id)", method: "PATCH", body: ["status": status])
    }

    func addTask(title: String, assignee: String) async {
        await perform("api/tasks", body: ["title": title, "assignee": assignee])
    }

    private func perform(_ path: String, method: String = "POST", body: [String: Any]) async {
        guard let token else { return }
        do {
            try await api.action(path, method: method, token: token, body: body)
            try await reload(using: token)
        } catch { notice = error.localizedDescription }
    }
}
