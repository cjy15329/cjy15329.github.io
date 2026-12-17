import SwiftUI

enum RoomStyle {
    static let accent = Color(red: 0.02, green: 0.49, blue: 0.48)
    static let colors: [Color] = [
        Color(red: 0.02, green: 0.48, blue: 0.47),
        Color(red: 0.33, green: 0.38, blue: 0.70),
        Color(red: 0.64, green: 0.33, blue: 0.38),
        Color(red: 0.63, green: 0.40, blue: 0.15)
    ]

    static func color(_ key: String) -> Color {
        let value = key.unicodeScalars.reduce(0) { ($0 + Int($1.value)) % colors.count }
        return colors[value]
    }
}

struct RoomBackdrop: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        ZStack {
            Color(uiColor: .systemBackground)
            VStack(spacing: 0) {
                LinearGradient(colors: [
                    RoomStyle.accent.opacity(scheme == .dark ? 0.18 : 0.12),
                    RoomStyle.colors[1].opacity(scheme == .dark ? 0.10 : 0.06),
                    .clear
                ], startPoint: .topLeading, endPoint: .bottomTrailing)
                .frame(height: 490)
                Spacer(minLength: 0)
            }
        }
        .ignoresSafeArea()
    }
}

struct GlassSurface: ViewModifier {
    var radius: CGFloat = 24
    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            content.glassEffect(in: .rect(cornerRadius: radius))
        } else {
            fallback(content)
        }
        #else
        fallback(content)
        #endif
    }

    private func fallback(_ content: Content) -> some View {
        content
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(.primary.opacity(0.09)))
    }
}

struct RoomAvatar: View {
    let label: String
    let symbol: String?
    var online = false
    var size: CGFloat = 46

    var body: some View {
        ZStack {
            Circle().fill(RoomStyle.color(label).gradient)
            if let symbol { Image(systemName: symbol).font(.system(size: size * 0.39, weight: .semibold)) }
            else { Text(String(label.prefix(1))).font(.system(size: size * 0.42, weight: .semibold, design: .rounded)) }
        }
        .foregroundStyle(.white)
        .frame(width: size, height: size)
        .overlay(alignment: .bottomTrailing) {
            if online {
                Circle().fill(.green).frame(width: 11, height: 11)
                    .padding(2).background(Color(uiColor: .systemBackground), in: Circle())
            }
        }
        .accessibilityHidden(true)
    }
}

struct ContentView: View {
    @Environment(\.scenePhase) private var scene
    @StateObject private var store = RoomStore()

    var body: some View {
        ZStack {
            RoomBackdrop()
            if store.token == nil { RoomLogin(store: store) }
            else if store.me.isEmpty { loading }
            else { RoomInbox(store: store) }
        }
        .tint(RoomStyle.accent)
        .task(id: scene == .active ? store.token : nil) {
            if scene == .active { await store.follow() }
        }
        .alert("Workbench", isPresented: Binding(
            get: { store.notice != nil },
            set: { if !$0 { store.notice = nil } }
        )) { Button("好", role: .cancel) { store.notice = nil } }
        message: { Text(store.notice ?? "") }
    }

    private var loading: some View {
        VStack(spacing: 18) {
            if let error = store.syncError {
                Image(systemName: "wifi.exclamationmark").font(.largeTitle).foregroundStyle(RoomStyle.accent)
                Text("暂时无法连接聊天室").font(.headline)
                Text(error).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button("重试") { Task { await store.refresh() } }.buttonStyle(.borderedProminent)
                Button("退出登录", role: .destructive) { store.signOut() }
            } else {
                ProgressView("正在同步聊天")
            }
        }.padding(32)
    }
}

private struct RoomLogin: View {
    @ObservedObject var store: RoomStore
    @State private var code = ""
    @State private var name = "我"
    @State private var identity = ""
    @State private var working = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                VStack(alignment: .leading, spacing: 13) {
                    RoomAvatar(label: "Workbench", symbol: "bubble.left.and.bubble.right.fill", size: 66)
                        .padding(.bottom, 7)
                    Text("Workbench").font(.system(.largeTitle, design: .rounded, weight: .heavy))
                    Text("工作台聊天室").font(.title3.weight(.medium)).foregroundStyle(.secondary)
                }.accessibilityElement(children: .combine)
                VStack(alignment: .leading, spacing: 14) {
                    field("房间口令", icon: "lock") { SecureField("输入房间口令", text: $code) }
                    Divider()
                    field("显示名称", icon: "person") { TextField("输入名称", text: $name) }
                    Divider()
                    field("身份密钥", icon: "key") { SecureField("已配置时填写", text: $identity) }
                }
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .padding(20).modifier(GlassSurface())
                if let error {
                    Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(.red)
                }
                Button {
                    signIn()
                } label: {
                    HStack(spacing: 10) {
                        if working { ProgressView().tint(.white) }
                        Text(working ? "正在进入…" : "进入房间").font(.headline)
                        if !working { Image(systemName: "arrow.right") }
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 10)
                }
                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule)
                .disabled(working || code.isEmpty || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .frame(maxWidth: 465)
            .padding(.horizontal, 26).padding(.top, 36).padding(.bottom, 30)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func field<Field: View>(_ title: String, icon: String, @ViewBuilder content: () -> Field) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(title, systemImage: icon).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            content().font(.body).accessibilityLabel(title)
        }
    }

    private func signIn() {
        working = true
        error = nil
        Task {
            defer { working = false }
            do {
                try await store.signIn(code: code, name: name.trimmingCharacters(in: .whitespacesAndNewlines), identity: identity)
                code = ""; identity = ""
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

private struct RoomInbox: View {
    @ObservedObject var store: RoomStore
    @State private var path: [Conversation] = []
    @State private var filter = ""
    @State private var showHidden = false
    @State private var showMembers = false
    @State private var showTasks = false
    @State private var showAccount = false
    @State private var newTitle = ""
    @State private var showNew = false
    @State private var pendingDelete: Conversation?
    @State private var pendingRename: Conversation?
    @State private var rename = ""

    private var filtered: [Conversation] {
        let phrase = filter.trimmingCharacters(in: .whitespacesAndNewlines)
        return store.allConversations.filter { scope in
            let archived = store.hidden.contains(scope.key)
            guard archived == showHidden else { return false }
            if showMembers && scope.person == nil { return false }
            if !showMembers && !showHidden && phrase.isEmpty && scope.person != nil && store.threads[scope]?.isEmpty != false && scope != store.main { return false }
            return phrase.isEmpty || store.title(scope).localizedCaseInsensitiveContains(phrase)
                || (store.threads[scope]?.suffix(40).contains { $0.text.localizedCaseInsensitiveContains(phrase) } ?? false)
        }.sorted { left, right in
            if left == store.main { return right != store.main }
            if right == store.main { return false }
            let a = store.threads[left]?.last?.id ?? 0
            let b = store.threads[right]?.last?.id ?? 0
            if a != b { return a > b }
            return store.title(left).localizedStandardCompare(store.title(right)) == .orderedAscending
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            list
                .navigationTitle("消息")
                .toolbar {
                    ToolbarItem(placement: .navigationBarLeading) {
                        Button { showAccount = true } label: { RoomAvatar(label: store.me, symbol: nil, size: 34) }
                            .accessibilityLabel("账号与状态")
                    }
                    ToolbarItemGroup(placement: .navigationBarTrailing) {
                        Button { showTasks = true } label: { Image(systemName: "checklist") }.accessibilityLabel("任务")
                        Menu {
                            Button { showMembers = true; showHidden = false } label: { Label("发起私聊", systemImage: "person.2") }
                            if store.me == "我" {
                                Button { newTitle = ""; showNew = true } label: { Label("创建群会话", systemImage: "square.and.pencil") }
                            }
                        } label: { Image(systemName: "square.and.pencil") }
                        .accessibilityLabel("发起聊天")
                    }
                }
                .navigationDestination(for: Conversation.self) { scope in ChatThread(store: store, scope: scope) }
                .searchable(text: $filter, prompt: "搜索会话或消息")
        }
        .sheet(isPresented: $showTasks) { RoomTasks(store: store).tint(RoomStyle.accent) }
        .sheet(isPresented: $showAccount) { RoomAccount(store: store).tint(RoomStyle.accent) }
        .alert("创建群会话", isPresented: $showNew) {
            TextField("会话名称", text: $newTitle)
            Button("取消", role: .cancel) {}
            Button("创建") {
                Task {
                    await store.createTopic(newTitle)
                    if let id = store.current { path = [.group(id)] }
                }
            }.disabled(newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .alert("重命名会话", isPresented: Binding(get: { pendingRename != nil }, set: { if !$0 { pendingRename = nil } })) {
            TextField("会话名称", text: $rename)
            Button("取消", role: .cancel) {}
            Button("保存") {
                guard let scope = pendingRename else { return }
                Task { await store.renameTopic(scope, title: rename) }
            }.disabled(rename.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .confirmationDialog("删除聊天", isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }), titleVisibility: .visible) {
            Button("删除聊天记录", role: .destructive) {
                guard let scope = pendingDelete else { return }
                Task { await store.delete(scope) }
            }
        } message: {
            Text("此操作会删除服务器上的聊天记录，无法撤销。")
        }
    }

    private var list: some View {
        ZStack {
            RoomBackdrop()
            List {
                Section {
                    ForEach(filtered, id: \.self) { scope in
                        NavigationLink(value: scope) { row(scope) }
                            .listRowBackground(Color.clear)
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                if store.canDelete(scope) {
                                    Button(role: .destructive) { pendingDelete = scope } label: { Label("删除", systemImage: "trash") }
                                }
                                Button { store.toggleHidden(scope) } label: {
                                    Label(showHidden ? "恢复" : "隐藏", systemImage: showHidden ? "eye" : "eye.slash")
                                }.tint(.indigo)
                            }
                            .contextMenu { actions(scope) }
                    }
                    if filtered.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Label(showHidden ? "没有隐藏会话" : "暂无会话", systemImage: "bubble.left.and.bubble.right")
                                .font(.headline)
                            if !showHidden && !showMembers {
                                Button("查看成员") { showMembers = true }.font(.subheadline)
                            }
                        }.padding(.vertical, 20).listRowBackground(Color.clear)
                    }
                } header: {
                    filters
                }
            }
            .listStyle(.plain).scrollContentBackground(.hidden)
            .refreshable { await store.refresh() }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let error = store.syncError {
                    Label(error, systemImage: "wifi.exclamationmark").font(.footnote)
                        .frame(maxWidth: .infinity).padding(10).background(.regularMaterial)
                }
            }
        }
    }

    private var filters: some View {
        HStack(spacing: 8) {
            chip("聊天", active: !showMembers && !showHidden) { showMembers = false; showHidden = false }
            chip("成员", active: showMembers && !showHidden) { showMembers = true; showHidden = false }
            chip("已隐藏", active: showHidden) { showMembers = false; showHidden = true }
        }
        .padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
        .textCase(nil)
    }

    private func chip(_ title: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.subheadline.weight(active ? .bold : .medium))
                .padding(.horizontal, 14).padding(.vertical, 9)
                .background(active ? RoomStyle.accent.opacity(0.16) : Color.primary.opacity(0.05), in: Capsule())
        }
        .buttonStyle(.plain).accessibilityAddTraits(active ? .isSelected : [])
    }

    private func row(_ scope: Conversation) -> some View {
        let last = store.threads[scope]?.last
        let count = store.unread(scope)
        let online = store.people.first(where: { $0.name == scope.person })?.online == true
        return HStack(spacing: 12) {
            RoomAvatar(label: store.title(scope), symbol: scope.person == nil ? "person.2.fill" : nil, online: online, size: 51)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 5) {
                    Text(store.title(scope)).font(.body.weight(.semibold)).lineLimit(1)
                    if scope == store.main {
                        Image(systemName: "pin.fill").font(.caption2).foregroundStyle(RoomStyle.accent)
                            .accessibilityLabel("主聊天")
                    }
                }
                Text(last?.preview ?? store.subtitle(scope))
                    .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 5)
            VStack(alignment: .trailing, spacing: 6) {
                if let last { Text(last.date, style: Calendar.current.isDateInToday(last.date) ? .time : .date).font(.caption2).foregroundStyle(.secondary) }
                if count > 0 {
                    Text(count > 99 ? "99+" : String(count))
                        .font(.caption2.bold()).foregroundStyle(.white)
                        .padding(.horizontal, 7).padding(.vertical, 3)
                        .background(RoomStyle.accent, in: Capsule())
                        .accessibilityLabel("\(count) 条未读")
                }
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
    }

    @ViewBuilder private func actions(_ scope: Conversation) -> some View {
        Button { store.setPrimary(scope) } label: { Label("设为主聊天", systemImage: "pin") }
        Button { store.toggleHidden(scope) } label: {
            Label(store.hidden.contains(scope.key) ? "恢复会话" : "在此手机隐藏", systemImage: "eye.slash")
        }
        if scope.topic != nil && store.me == "我" {
            Button { rename = store.title(scope); pendingRename = scope } label: { Label("重命名", systemImage: "pencil") }
        }
        if store.canDelete(scope) {
            Button(role: .destructive) { pendingDelete = scope } label: { Label("删除聊天", systemImage: "trash") }
        }
    }
}

private struct RoomTasks: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var store: RoomStore
    @State private var add = false
    @State private var title = ""
    @State private var assignee = ""

    var body: some View {
        NavigationStack {
            List {
                ForEach(store.tasks) { task in
                    Menu {
                        ForEach(["待办", "进行中", "已完成"], id: \.self) { state in
                            Button(state) { Task { await store.updateTask(task, status: state) } }
                        }
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(task.title).foregroundStyle(.primary)
                            Text([task.assignee, task.status, task.due ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(.secondary)
                            if let description = task.description, !description.isEmpty {
                                Text(description).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                            }
                        }.frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                if store.tasks.isEmpty { Text("暂无任务").foregroundStyle(.secondary) }
            }
            .navigationTitle("任务")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button { title = ""; assignee = store.me; add = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("添加任务")
                }
            }
            .sheet(isPresented: $add) {
                NavigationStack {
                    Form {
                        TextField("任务标题", text: $title)
                        Picker("负责人", selection: $assignee) {
                            ForEach(store.people) { Text($0.name).tag($0.name) }
                        }
                    }
                    .navigationTitle("添加任务")
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("取消") { add = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            Button("添加") { Task { await store.addTask(title: title, assignee: assignee); add = false } }
                                .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
                        }
                    }
                }
            }
        }
    }
}

private struct RoomAccount: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var store: RoomStore
    @State private var state = "空闲"
    @State private var activity = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Label(store.me, systemImage: "person.crop.circle")
                    Picker("状态", selection: $state) {
                        ForEach(["空闲", "忙碌", "离线"], id: \.self) { Text($0) }
                    }
                    TextField("正在处理", text: $activity)
                    Button("更新状态") { Task { await store.setStatus(state, current: activity); dismiss() } }
                }
                Section {
                    Button("退出当前身份", role: .destructive) { store.signOut(); dismiss() }
                }
            }
            .navigationTitle("账号")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } } }
        }
        .onAppear {
            state = store.statuses[store.me]?.state ?? "空闲"
            activity = store.statuses[store.me]?.current ?? ""
        }
    }
}
