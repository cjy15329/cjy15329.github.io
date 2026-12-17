import ImageIO
import Photos
import QuickLook
import SwiftUI
import UIKit

struct GalleryRequest: Identifiable {
    let id = UUID()
    let files: [RoomAttachment]
    let start: RoomAttachment

    var unique: [RoomAttachment] {
        var seen = Set<String>()
        return files.filter { seen.insert($0.id).inserted }
    }
}

struct OpenDocument: Identifiable {
    let id = UUID()
    let url: URL
}

enum MediaFiles {
    @MainActor static func open(_ attachment: RoomAttachment, store: RoomStore) async throws -> URL {
        guard let token = store.token else { throw RoomError(status: 401, message: "请重新进入房间") }
        let source = try await store.api.download(attachment, token: token)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = (attachment.name as NSString).lastPathComponent
        let file = folder.appendingPathComponent(name.isEmpty || name == "." || name == ".." ? "附件" : name, isDirectory: false)
        do {
            try FileManager.default.moveItem(at: source, to: file)
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: file.path)
            return file
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }

    @MainActor static func image(_ attachment: RoomAttachment, size: Int, store: RoomStore) async throws -> UIImage {
        guard let token = store.token else { throw RoomError(status: 401, message: "请重新进入房间") }
        let key = "\(attachment.id):\(size)" as NSString
        if let cached = store.images.object(forKey: key) { return cached }
        let file = try await store.api.download(attachment, token: token)
        let image = try await Task.detached(priority: .userInitiated) {
            defer { try? FileManager.default.removeItem(at: file) }
            guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
                  let bitmap = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: size,
                    kCGImageSourceShouldCacheImmediately: true
                  ] as CFDictionary) else {
                throw RoomError(status: 0, message: "无法打开这张照片")
            }
            return UIImage(cgImage: bitmap)
        }.value
        if store.token == token {
            store.images.setObject(image, forKey: key, cost: Int(image.size.width * image.size.height) * 4)
        }
        return image
    }

    @MainActor static func save(_ attachment: RoomAttachment, store: RoomStore) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else {
            throw RoomError(status: 0, message: "请在 iPhone 的设置中允许 Workbench 添加照片。")
        }
        let file = try await open(attachment, store: store)
        defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        try await PHPhotoLibrary.shared().performChanges {
            let options = PHAssetResourceCreationOptions()
            options.originalFilename = attachment.name
            PHAssetCreationRequest.forAsset().addResource(with: .photo, fileURL: file, options: options)
        }
    }
}

struct RoomThumbnail: View {
    @ObservedObject var store: RoomStore
    let attachment: RoomAttachment
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        GeometryReader { geometry in
            ZStack {
                RoundedRectangle(cornerRadius: 11).fill(Color(uiColor: .tertiarySystemFill))
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                        .frame(width: geometry.size.width, height: geometry.size.height)
                        .clipped()
                } else if failed {
                    Image(systemName: "photo").foregroundStyle(.secondary)
                } else {
                    ProgressView()
                }
            }.clipShape(RoundedRectangle(cornerRadius: 11))
        }
        .frame(minWidth: 145, maxWidth: 275)
        .task(id: attachment.id) {
            do { image = try await MediaFiles.image(attachment, size: 650, store: store) }
            catch is CancellationError {} catch { failed = true }
        }
    }
}

struct RoomGallery: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var store: RoomStore
    let selection: GalleryRequest
    @State private var selected: String
    @State private var saving = false
    @State private var result: String?

    init(store: RoomStore, selection: GalleryRequest) {
        self.store = store
        self.selection = selection
        _selected = State(initialValue: selection.start.id)
    }

    var body: some View {
        let items = selection.unique
        ZStack {
            Color.black.ignoresSafeArea()
            TabView(selection: $selected) {
                ForEach(items) { item in RoomPhotoPage(store: store, attachment: item, active: selected == item.id).tag(item.id) }
            }.tabViewStyle(.page(indexDisplayMode: .never))
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            HStack {
                Button { dismiss() } label: {
                    Image(systemName: "xmark").frame(width: 44, height: 44)
                }.accessibilityLabel("关闭照片")
                Spacer()
                Text("\((items.firstIndex { $0.id == selected } ?? 0) + 1) / \(items.count)")
                    .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                Spacer()
                Button {
                    guard let photo = items.first(where: { $0.id == selected }) else { return }
                    Task {
                        saving = true
                        defer { saving = false }
                        do { try await MediaFiles.save(photo, store: store); result = "已保存到照片" }
                        catch { result = error.localizedDescription }
                    }
                } label: {
                    Group {
                        if saving { ProgressView() }
                        else { Image(systemName: "arrow.down.to.line") }
                    }.frame(width: 44, height: 44)
                }.disabled(saving).accessibilityLabel("保存到相册")
            }.font(.headline).padding(.horizontal, 10).background(.black)
        }
        .alert(result ?? "", isPresented: Binding(get: { result != nil }, set: { if !$0 { result = nil } })) {
            Button("好", role: .cancel) { result = nil }
        }
        .preferredColorScheme(.dark)
    }
}

private struct RoomPhotoPage: View {
    let store: RoomStore
    let attachment: RoomAttachment
    let active: Bool
    @State private var image: UIImage?
    @State private var failed = false
    @State private var retry = 0

    var body: some View {
        ZStack {
            Color.black
            if let image, active { RoomZoomImage(image: image) }
            else if failed {
                VStack(spacing: 10) {
                    Text("照片加载失败").foregroundStyle(.secondary)
                    Button("重试") { retry += 1 }
                }
            } else if active { ProgressView().tint(.white) }
        }
        .task(id: "\(active)-\(retry)") {
            if !active { image = nil; return }
            failed = false
            do {
                let loaded = try await MediaFiles.image(attachment, size: 3800, store: store)
                try Task.checkCancellation()
                image = loaded
            } catch is CancellationError {} catch { failed = true }
        }
    }
}

private struct RoomZoomImage: UIViewRepresentable {
    let image: UIImage

    func makeUIView(context: Context) -> UIScrollView {
        let view = UIScrollView()
        view.backgroundColor = .black
        view.minimumZoomScale = 1
        view.maximumZoomScale = 4
        view.showsHorizontalScrollIndicator = false
        view.showsVerticalScrollIndicator = false
        view.contentInsetAdjustmentBehavior = .never
        view.delegate = context.coordinator

        let photo = context.coordinator.photo
        photo.image = image
        photo.contentMode = .scaleAspectFit
        photo.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(photo)
        NSLayoutConstraint.activate([
            photo.leadingAnchor.constraint(equalTo: view.contentLayoutGuide.leadingAnchor),
            photo.trailingAnchor.constraint(equalTo: view.contentLayoutGuide.trailingAnchor),
            photo.topAnchor.constraint(equalTo: view.contentLayoutGuide.topAnchor),
            photo.bottomAnchor.constraint(equalTo: view.contentLayoutGuide.bottomAnchor),
            photo.widthAnchor.constraint(equalTo: view.frameLayoutGuide.widthAnchor),
            photo.heightAnchor.constraint(equalTo: view.frameLayoutGuide.heightAnchor)
        ])
        let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTap(_:)))
        doubleTap.numberOfTapsRequired = 2
        view.addGestureRecognizer(doubleTap)
        photo.isAccessibilityElement = true
        photo.accessibilityTraits = .image
        photo.accessibilityLabel = "照片，可双指缩放或轻点两下"
        return view
    }

    func updateUIView(_ view: UIScrollView, context: Context) {
        if context.coordinator.photo.image !== image {
            context.coordinator.photo.image = image
            view.setZoomScale(1, animated: false)
        }
    }
    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, UIScrollViewDelegate {
        let photo = UIImageView()
        func viewForZooming(in scrollView: UIScrollView) -> UIView? { photo }
        @objc func doubleTap(_ sender: UITapGestureRecognizer) {
            guard let scroll = sender.view as? UIScrollView else { return }
            if scroll.zoomScale > 1.05 {
                scroll.setZoomScale(1, animated: true)
            } else {
                let point = sender.location(in: photo)
                let width = scroll.bounds.width / 2.5, height = scroll.bounds.height / 2.5
                scroll.zoom(to: CGRect(x: point.x - width / 2, y: point.y - height / 2, width: width, height: height), animated: true)
            }
        }
    }
}

struct RoomCamera: UIViewControllerRepresentable {
    let complete: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraCaptureMode = .photo
        picker.delegate = context.coordinator
        return picker
    }
    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(complete: complete) }

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let complete: (UIImage?) -> Void
        init(complete: @escaping (UIImage?) -> Void) { self.complete = complete }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { complete(nil) }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            complete(info[.originalImage] as? UIImage)
        }
    }
}

struct RoomQuickLook: UIViewControllerRepresentable {
    let file: URL

    func makeUIViewController(context: Context) -> QLPreviewController {
        let preview = QLPreviewController()
        preview.dataSource = context.coordinator
        return preview
    }
    func updateUIViewController(_ controller: QLPreviewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(file) }
    static func dismantleUIViewController(_ uiViewController: QLPreviewController, coordinator: Coordinator) {
        try? FileManager.default.removeItem(at: coordinator.file.deletingLastPathComponent())
    }

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
        let file: URL
        init(_ file: URL) { self.file = file }
        func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
        func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem { file as NSURL }
    }
}
