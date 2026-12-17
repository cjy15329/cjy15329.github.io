import AVFoundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct ChatThread: View {
    @ObservedObject var store: RoomStore
    let scope: Conversation
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var composerFocused: Bool
    @State private var text = ""
    @State private var attachments: [RoomAttachment] = []
    @State private var reply: RoomMessage?
    @State private var uploading = false
    @State private var atBottom = true
    @State private var limit = 75
    @State private var photos: [PhotosPickerItem] = []
    @State private var showPhotos = false
    @State private var showCamera = false
    @State private var showFiles = false
    @State private var showVoice = false
    @State private var gallery: GalleryRequest?
    @State private var document: OpenDocument?
    @State private var edit: RoomMessage?
    @State private var editedText = ""
    @State private var recall: RoomMessage?
    @State private var forward: RoomMessage?
    @State private var showPoll = false
    @State private var question = ""
    @State private var optionOne = ""
    @State private var optionTwo = ""
    @State private var optionThree = ""
    @State private var showSearch = false
    @State private var search = ""
    @State private var pendingScroll: Int?

    private var messages: [RoomMessage] { store.threads[scope] ?? [] }
    private var pending: [OutgoingMessage] { store.outbox.filter { $0.scope == scope } }
    private var visible: ArraySlice<RoomMessage> { messages.suffix(limit) }
    private var sendable: Bool { !uploading && (!attachments.isEmpty || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }

    var body: some View {
        layout
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbarBackground(.ultraThinMaterial, for: .navigationBar)
            .photosPicker(isPresented: $showPhotos, selection: $photos, maxSelectionCount: 6, matching: .images)
            .onChange(of: photos) { selected in
                if !selected.isEmpty { Task { await addPhotos(selected); photos = [] } }
            }
            .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                switch result {
                case let .success(urls): Task { await addFiles(urls) }
                case let .failure(error): store.notice = error.localizedDescription
                }
            }
            .fullScreenCover(isPresented: $showCamera) {
                RoomCamera { image in
                    showCamera = false
                    if let image { Task { await addCameraPhoto(image) } }
                }.ignoresSafeArea()
            }
            .fullScreenCover(item: $gallery) { selection in
                RoomGallery(store: store, selection: selection)
            }
            .sheet(isPresented: $showVoice) {
                RoomVoiceRecorder { recording in
                    if let recording { Task { await addRecording(recording) } }
                }.presentationDetents([.medium])
            }
            .sheet(item: $document) { RoomQuickLook(file: $0.url).ignoresSafeArea() }
            .sheet(item: $forward) { message in forwardPicker(message) }
            .sheet(isPresented: $showPoll) { pollEditor }
            .sheet(isPresented: $showSearch) { searchPanel }
            .alert("编辑消息", isPresented: Binding(get: { edit != nil }, set: { if !$0 { edit = nil } })) {
                TextField("消息", text: $editedText)
                Button("取消", role: .cancel) {}
                Button("保存") {
                    if let item = edit { Task { await store.changeMessage(item, action: "", body: ["text": editedText]) } }
                }.disabled(editedText.trimmingCharacters(in: .whitespaces).isEmpty && edit?.attachments?.isEmpty != false)
            }
            .confirmationDialog("撤回这条消息？", isPresented: Binding(get: { recall != nil }, set: { if !$0 { recall = nil } }), titleVisibility: .visible) {
                Button("撤回消息", role: .destructive) {
                    if let message = recall { Task { await store.changeMessage(message, action: "recall") } }
                }
            }
            .onAppear { store.presence(in: scope) }
            .onChange(of: text) { value in
                if !value.isEmpty { store.presence(in: scope, typing: true) }
            }
    }

    private var layout: some View {
        ZStack {
            RoomBackdrop()
            VStack(spacing: 0) {
                if let pin = store.pinned(scope) { pinnedBar(pin) }
                timeline
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { composer }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .principal) {
            HStack(spacing: 8) {
                RoomAvatar(label: store.title(scope), symbol: scope.person == nil ? "person.2.fill" : nil, size: 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text(store.title(scope)).font(.subheadline.weight(.bold)).lineLimit(1)
                    Text(store.isConnected ? store.subtitle(scope) : "正在重新连接…")
                        .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                }
            }.accessibilityElement(children: .combine)
        }
        ToolbarItem(placement: .navigationBarTrailing) {
            Menu {
                Button { search = ""; showSearch = true } label: { Label("搜索此会话", systemImage: "magnifyingglass") }
                Button { store.setPrimary(scope) } label: { Label("设为主聊天", systemImage: "pin") }
                Button { store.toggleHidden(scope) } label: {
                    Label(store.hidden.contains(scope.key) ? "恢复会话" : "在此手机隐藏", systemImage: "eye.slash")
                }
                if store.pinned(scope) != nil {
                    Button { Task { await store.pin(nil, in: scope) } } label: { Label("取消置顶消息", systemImage: "pin.slash") }
                }
            } label: { Image(systemName: "ellipsis.circle").font(.title3) }
            .accessibilityLabel("聊天选项")
        }
    }

    private var timeline: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: 8) {
                    if messages.count > limit {
                        Button("加载更早的消息") {
                            let first = visible.first?.id
                            limit = min(messages.count, limit + 75)
                            if let first { pendingScroll = first }
                        }.font(.subheadline).padding(.vertical, 12)
                    }
                    if messages.isEmpty && pending.isEmpty {
                        Label("还没有消息", systemImage: "bubble.left").foregroundStyle(.secondary).padding(.top, 60)
                    }
                    ForEach(visible) { message in
                        let previous = previousMessage(message)
                        if previous == nil || !Calendar.current.isDate(previous!.date, inSameDayAs: message.date) {
                            Text(message.date.formatted(date: .abbreviated, time: .omitted))
                                .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                .padding(.horizontal, 12).padding(.vertical, 5)
                                .background(.thinMaterial, in: Capsule()).padding(.top, 8)
                        }
                        messageRow(message, previous: previous).id(message.id)
                    }
                    ForEach(pending) { item in pendingRow(item) }
                    Color.clear.frame(height: 1).id("latest")
                        .onAppear { atBottom = true; Task { await store.markRead(scope) } }
                        .onDisappear { atBottom = false }
                }
                .frame(maxWidth: 780).padding(.horizontal, 13).padding(.vertical, 9)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .refreshable { await store.refresh() }
            .onAppear { scrollBottom(proxy, animated: false) }
            .onChange(of: messages.last?.id) { _ in
                let shouldFollow = atBottom || messages.last?.author == store.me
                if shouldFollow {
                    scrollBottom(proxy, animated: atBottom)
                    Task { await store.markRead(scope) }
                }
            }
            .onChange(of: pending.last?.id) { id in
                if id != nil { scrollBottom(proxy, animated: true) }
            }
            .onChange(of: composerFocused) { focused in
                if focused && atBottom { scrollBottom(proxy, animated: true) }
            }
            .onChange(of: pendingScroll) { id in
                guard let id else { return }
                Task { @MainActor in
                    await Task.yield()
                    proxy.scrollTo(id, anchor: .center)
                    pendingScroll = nil
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if !atBottom && !messages.isEmpty {
                    Button { scrollBottom(proxy, animated: true) } label: {
                        Image(systemName: "chevron.down").font(.headline)
                            .frame(width: 44, height: 44).modifier(GlassSurface(radius: 22))
                    }.accessibilityLabel("跳到最新消息").padding(.trailing, 16).padding(.bottom, 12)
                }
            }
        }
    }

    private func previousMessage(_ message: RoomMessage) -> RoomMessage? {
        guard let index = messages.firstIndex(where: { $0.id == message.id }), index > 0 else { return nil }
        return messages[index - 1]
    }

    private func scrollBottom(_ proxy: ScrollViewProxy, animated: Bool) {
        Task { @MainActor in
            await Task.yield()
            if animated && !reduceMotion {
                withAnimation(.easeOut(duration: 0.22)) { proxy.scrollTo("latest", anchor: .bottom) }
            } else { proxy.scrollTo("latest", anchor: .bottom) }
        }
    }

    private func showMessage(_ id: Int) {
        if let index = messages.firstIndex(where: { $0.id == id }) {
            limit = max(limit, messages.count - index)
            pendingScroll = id
        }
    }

    @ViewBuilder private func messageRow(_ message: RoomMessage, previous: RoomMessage?) -> some View {
        if message.system == true {
            Text(message.preview).font(.caption).foregroundStyle(.secondary)
                .multilineTextAlignment(.center).padding(.horizontal, 20).padding(.vertical, 5)
                .frame(maxWidth: .infinity)
        } else {
            let mine = message.author == store.me
            HStack(alignment: .bottom, spacing: 7) {
                if mine { Spacer(minLength: 40) }
                if !mine && scope.person == nil {
                    if previous?.author != message.author || previous?.system == true {
                        RoomAvatar(label: message.author, symbol: nil, size: 28)
                    } else { Color.clear.frame(width: 28, height: 1) }
                }
                bubble(message, mine: mine)
                if !mine { Spacer(minLength: 40) }
            }
        }
    }

    private func bubble(_ message: RoomMessage, mine: Bool) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            if !mine && scope.person == nil {
                Text(message.author).font(.caption.weight(.bold)).foregroundStyle(RoomStyle.color(message.author))
            }
            if let forwarded = message.forward {
                Label("转发自 " + forwarded.author, systemImage: "arrow.turn.up.right").font(.caption).foregroundStyle(.secondary)
            }
            if let id = message.replyToId {
                Button { showMessage(id) } label: {
                    Label(messages.first { $0.id == id }?.preview ?? "引用消息", systemImage: "arrowshape.turn.up.left")
                        .font(.caption).lineLimit(2).padding(7)
                        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                }.buttonStyle(.plain)
            }
            if message.recalled == true {
                Text("消息已撤回").font(.subheadline).foregroundStyle(.secondary)
            } else {
                if !message.text.isEmpty { formattedText(message.text).textSelection(.enabled) }
                if let poll = message.poll { pollView(poll, for: message) }
                ForEach(message.attachments ?? []) { attachment in attachmentView(attachment) }
            }
            HStack(spacing: 4) {
                Text(message.date, style: .time)
                if mine, message.recalled != true {
                    Image(systemName: message.reads?.isEmpty == false ? "checkmark.circle.fill" : "checkmark")
                        .accessibilityLabel(message.reads?.isEmpty == false ? "已读" : "已送达")
                }
            }.font(.caption2).foregroundStyle(.secondary)
            if let reactions = message.reactions {
                HStack(spacing: 5) {
                    ForEach(reactions.keys.sorted().filter { reactions[$0]?.isEmpty == false }, id: \.self) { emoji in
                        Button {
                            Task { await store.changeMessage(message, action: "react", body: ["emoji": emoji]) }
                        } label: {
                            Text(emoji + " " + String(reactions[emoji]?.count ?? 0)).font(.caption)
                                .padding(.horizontal, 7).padding(.vertical, 3)
                                .background(.thinMaterial, in: Capsule())
                        }.buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .fixedSize(horizontal: false, vertical: true)
        .background(mine ? RoomStyle.accent.opacity(0.17) : Color(uiColor: .secondarySystemGroupedBackground),
                    in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(.primary.opacity(0.055)))
        .contextMenu { messageActions(message, mine: mine) }
    }

    private func formattedText(_ source: String) -> Text {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        if let value = try? AttributedString(markdown: source, options: options) { return Text(value) }
        return Text(source)
    }

    @ViewBuilder private func messageActions(_ message: RoomMessage, mine: Bool) -> some View {
        if message.recalled != true {
            Button { reply = message; composerFocused = true } label: { Label("回复", systemImage: "arrowshape.turn.up.left") }
            if !message.text.isEmpty {
                Button { UIPasteboard.general.string = message.text } label: { Label("复制文字", systemImage: "doc.on.doc") }
                if scope.person == nil || mine {
                    Button { forward = message } label: { Label("转发", systemImage: "arrowshape.turn.up.right") }
                }
            }
            Button { Task { await store.pin(message, in: scope) } } label: { Label("置顶消息", systemImage: "pin") }
            Menu("回应") {
                ForEach(["👍", "❤️", "😂", "✨", "👀", "✅"], id: \.self) { emoji in
                    Button(emoji) { Task { await store.changeMessage(message, action: "react", body: ["emoji": emoji]) } }
                }
            }
            if mine {
                if message.poll == nil && message.forward == nil {
                    Button { editedText = message.text; edit = message } label: { Label("编辑", systemImage: "pencil") }
                }
                Button(role: .destructive) { recall = message } label: { Label("撤回", systemImage: "arrow.uturn.backward") }
            }
        }
    }

    private func pollView(_ poll: RoomPoll, for message: RoomMessage) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(poll.question).font(.headline)
            ForEach(Array(poll.options.enumerated()), id: \.offset) { index, option in
                let selected = poll.votes?[store.me] == index
                let count = poll.votes?.values.filter { $0 == index }.count ?? 0
                Button {
                    let vote: Any = selected ? NSNull() as Any : index as Any
                    Task { await store.changeMessage(message, action: "vote", body: ["option": vote]) }
                } label: {
                    HStack {
                        Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                        Text(option)
                        Spacer()
                        Text("\(count)").foregroundStyle(.secondary)
                    }.padding(8).background(.thinMaterial, in: RoundedRectangle(cornerRadius: 8))
                }.buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder private func attachmentView(_ attachment: RoomAttachment) -> some View {
        if attachment.isImage {
            Button {
                let photos = messages.flatMap { $0.attachments ?? [] }.filter(\.isImage)
                gallery = GalleryRequest(files: photos, start: attachment)
            } label: {
                RoomThumbnail(store: store, attachment: attachment).frame(height: 178)
            }.buttonStyle(.plain).accessibilityLabel("查看照片")
        } else {
            Button {
                Task {
                    do {
                        document = OpenDocument(url: try await MediaFiles.open(attachment, store: store))
                    } catch { store.notice = error.localizedDescription }
                }
            } label: {
                Label(attachment.name, systemImage: attachment.type?.hasPrefix("audio/") == true ? "waveform" : "doc")
                    .lineLimit(2).padding(8).background(.thinMaterial, in: RoundedRectangle(cornerRadius: 9))
            }.buttonStyle(.plain)
        }
        if let transcript = attachment.transcript, !transcript.isEmpty {
            Text(transcript).font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
        }
    }

    private func pendingRow(_ item: OutgoingMessage) -> some View {
        HStack {
            Spacer(minLength: 42)
            VStack(alignment: .trailing, spacing: 5) {
                Text(item.text.isEmpty ? (item.poll == nil ? "附件" : "投票") : item.text)
                if let error = item.error {
                    Text(error).font(.caption).foregroundStyle(.red)
                    HStack {
                        Button("移除", role: .destructive) { store.discardPending(item.id) }
                        Button("重试") { Task { await store.sendPending(item.id) } }.fontWeight(.semibold)
                    }.font(.caption)
                } else {
                    Label("正在发送", systemImage: "clock").font(.caption2).foregroundStyle(.secondary)
                }
            }.padding(11).background(RoomStyle.accent.opacity(0.15), in: RoundedRectangle(cornerRadius: 18))
        }
    }

    private func pinnedBar(_ message: RoomMessage) -> some View {
        Button { showMessage(message.id) } label: {
            HStack {
                Image(systemName: "pin.fill").foregroundStyle(RoomStyle.accent)
                Text(message.preview).lineLimit(1)
                Spacer()
                Image(systemName: "chevron.right").font(.caption2)
            }
            .font(.subheadline).padding(.horizontal, 18).padding(.vertical, 10)
            .background(.regularMaterial)
        }.buttonStyle(.plain).accessibilityLabel("置顶消息：" + message.preview)
    }

    private var composer: some View {
        VStack(spacing: 8) {
            if let reply {
                HStack(spacing: 8) {
                    Image(systemName: "arrowshape.turn.up.left")
                    Text("回复 " + reply.author + " · " + reply.preview).lineLimit(1)
                    Spacer()
                    Button { self.reply = nil } label: { Image(systemName: "xmark.circle.fill") }
                        .accessibilityLabel("取消回复")
                }.font(.caption).foregroundStyle(.secondary).padding(.horizontal, 12)
            }
            if !attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(attachments) { item in
                            Button { attachments.removeAll { $0.id == item.id } } label: {
                                Label(item.name, systemImage: "xmark.circle").lineLimit(1).font(.caption)
                                    .padding(.horizontal, 9).padding(.vertical, 5)
                                    .background(Color.primary.opacity(0.07), in: Capsule())
                            }.buttonStyle(.plain).accessibilityLabel("移除附件 " + item.name)
                        }
                    }.padding(.horizontal, 12)
                }
            }
            HStack(alignment: .bottom, spacing: 7) {
                Menu {
                    Button { showPhotos = true } label: { Label("从相册选择", systemImage: "photo.on.rectangle") }
                    Button(action: camera) { Label("拍照", systemImage: "camera") }
                    Button { showFiles = true } label: { Label("选择文件", systemImage: "folder") }
                    Button { showVoice = true } label: { Label("录制语音", systemImage: "mic") }
                    Button {
                        question = ""; optionOne = ""; optionTwo = ""; optionThree = ""; showPoll = true
                    } label: { Label("发起投票", systemImage: "chart.bar.xaxis") }
                } label: {
                    Image(systemName: "plus").font(.system(size: 19, weight: .semibold)).frame(width: 41, height: 43)
                }.disabled(uploading).accessibilityLabel("添加附件")
                TextField("消息", text: $text, axis: .vertical)
                    .lineLimit(1...6).focused($composerFocused)
                    .padding(.vertical, 11).padding(.trailing, 3)
                    .accessibilityLabel("消息输入框")
                Button(action: send) {
                    Group {
                        if uploading { ProgressView().tint(.white) }
                        else { Image(systemName: "arrow.up").font(.system(size: 18, weight: .bold)) }
                    }
                    .frame(width: 39, height: 39)
                    .background(sendable || uploading ? RoomStyle.accent : Color(uiColor: .systemGray4), in: Circle())
                    .foregroundStyle(.white)
                }.disabled(!sendable).accessibilityLabel(uploading ? "正在上传附件" : "发送消息").padding(2)
            }
        }
        .padding(4).modifier(GlassSurface(radius: 25))
        .padding(.horizontal, 10).padding(.top, 5).padding(.bottom, 4)
    }

    private func send() {
        guard sendable else { return }
        store.send(scope: scope, text: text.trimmingCharacters(in: .whitespacesAndNewlines), attachments: attachments, reply: reply?.id)
        text = ""; reply = nil; attachments = []
    }

    private func camera() {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else { store.notice = "此设备当前无法使用摄像头。"; return }
        Task {
            let status = AVCaptureDevice.authorizationStatus(for: .video)
            let allowed = status == .notDetermined ? await AVCaptureDevice.requestAccess(for: .video) : status == .authorized
            if allowed { showCamera = true }
            else { store.notice = "请在 iPhone 的「设置 → 隐私与安全性 → 相机」中允许 Workbench 使用相机。" }
        }
    }

    private func addPhotos(_ selected: [PhotosPickerItem]) async {
        guard let token = store.token, !uploading else { return }
        uploading = true
        defer { uploading = false }
        for item in selected.prefix(max(0, 10 - attachments.count)) {
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else {
                    throw RoomError(status: 0, message: "无法读取选中的照片")
                }
                let type = item.supportedContentTypes.first(where: { $0.conforms(to: .image) && $0.preferredMIMEType != nil }) ?? .jpeg
                attachments.append(try await stage(data, name: "照片", type: type, token: token))
            } catch { store.notice = error.localizedDescription }
        }
    }

    private func addCameraPhoto(_ image: UIImage) async {
        guard let token = store.token, !uploading, attachments.count < 10 else { return }
        guard let data = image.jpegData(compressionQuality: 0.9) else { store.notice = "照片处理失败。"; return }
        uploading = true
        defer { uploading = false }
        do { attachments.append(try await stage(data, name: "拍照", type: .jpeg, token: token)) }
        catch { store.notice = error.localizedDescription }
    }

    private func stage(_ data: Data, name: String, type: UTType, token: String) async throws -> RoomAttachment {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        let ext = type.preferredFilenameExtension ?? "jpg"
        return try await store.api.uploadFile(file, name: name + "-" + String(UUID().uuidString.prefix(6)) + "." + ext,
                                              type: type.preferredMIMEType ?? "image/jpeg", token: token)
    }

    private func addFiles(_ urls: [URL]) async {
        guard let token = store.token, !uploading else { return }
        uploading = true
        defer { uploading = false }
        for url in urls.prefix(max(0, 10 - attachments.count)) {
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            do {
                let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                attachments.append(try await store.api.uploadFile(url, name: url.lastPathComponent, type: type, token: token))
            } catch { store.notice = error.localizedDescription }
        }
    }

    private func addRecording(_ recording: Data) async {
        guard let token = store.token, !uploading, attachments.count < 10 else { return }
        uploading = true
        defer { uploading = false }
        do {
            let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            defer { try? FileManager.default.removeItem(at: file) }
            try recording.write(to: file, options: [.atomic, .completeFileProtection])
            attachments.append(try await store.api.uploadFile(file, name: "语音.m4a", type: "audio/mp4", token: token))
        } catch { store.notice = error.localizedDescription }
    }

    private func forwardPicker(_ message: RoomMessage) -> some View {
        NavigationStack {
            List(store.allConversations, id: \.self) { target in
                Button(store.title(target)) { Task { await store.forward(message, to: target); forward = nil } }
            }.navigationTitle("转发到").toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { forward = nil } }
            }
        }
    }

    private var pollEditor: some View {
        NavigationStack {
            Form {
                TextField("投票标题", text: $question)
                TextField("选项 1", text: $optionOne)
                TextField("选项 2", text: $optionTwo)
                TextField("选项 3（可选）", text: $optionThree)
            }.navigationTitle("发起投票").toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { showPoll = false } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("发布") {
                        let options = [optionOne, optionTwo, optionThree].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
                        store.send(scope: scope, text: "", attachments: [], reply: nil, poll: ["question": question, "options": options])
                        showPoll = false
                    }.disabled([question, optionOne, optionTwo].contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
                }
            }
        }
    }

    private var searchPanel: some View {
        NavigationStack {
            List(messages.reversed().filter { !search.isEmpty && $0.text.localizedCaseInsensitiveContains(search) }) { message in
                Button {
                    showSearch = false
                    showMessage(message.id)
                } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(message.author).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                        Text(message.preview).foregroundStyle(.primary).lineLimit(3)
                    }
                }
            }.searchable(text: $search, prompt: "搜索当前会话")
                .navigationTitle("查找消息")
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("关闭") { showSearch = false } } }
        }
    }
}
