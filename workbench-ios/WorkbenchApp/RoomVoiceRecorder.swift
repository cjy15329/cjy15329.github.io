import AVFoundation
import Combine
import SwiftUI

struct RoomVoiceRecorder: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scene
    @State private var recorder: AVAudioRecorder?
    @State private var file: URL?
    @State private var seconds = 0
    @State private var recording = false
    @State private var error: String?
    private let timer = Timer.publish(every: 0.4, on: .main, in: .common).autoconnect()
    let complete: (Data?) -> Void

    var body: some View {
        NavigationStack {
            VStack(spacing: 18) {
                Image(systemName: recording ? "waveform" : "mic")
                    .font(.system(size: 38, weight: .semibold)).foregroundStyle(recording ? Color.red : RoomStyle.accent)
                Text("\(seconds / 60):\(String(format: "%02d", seconds % 60))")
                    .font(.system(.largeTitle, design: .monospaced, weight: .medium))
                if let error { Text(error).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center) }
                if recording {
                    Button("停止录音") { stop() }.buttonStyle(.borderedProminent)
                } else if file != nil {
                    HStack {
                        Button("重录") { discard(); start() }.buttonStyle(.bordered)
                        Button("添加语音") { useRecording() }.buttonStyle(.borderedProminent)
                    }
                } else {
                    Button("开始录音", action: start).buttonStyle(.borderedProminent)
                }
            }
            .padding(22).frame(maxWidth: .infinity, maxHeight: .infinity)
            .navigationTitle("语音消息").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } } }
        }
        .onReceive(timer) { _ in
            guard recording, let recorder else { return }
            if recorder.isRecording { seconds = Int(recorder.currentTime) }
            else { stop() }
        }
        .onChange(of: scene) { value in if value != .active { stop() } }
        .onDisappear { discard() }
    }

    private func start() {
        error = nil
        Task { @MainActor in
            let session = AVAudioSession.sharedInstance()
            let allowed: Bool
            if #available(iOS 17.0, *) { allowed = await AVAudioApplication.requestRecordPermission() }
            else {
                allowed = await withCheckedContinuation { continuation in
                    session.requestRecordPermission { granted in continuation.resume(returning: granted) }
                }
            }
            guard allowed else { error = "请在设置中允许 Workbench 使用麦克风。"; return }
            let output = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".m4a")
            do {
                try session.setCategory(.record, mode: .spokenAudio)
                try session.setActive(true)
                let newRecorder = try AVAudioRecorder(url: output, settings: [
                    AVFormatIDKey: kAudioFormatMPEG4AAC,
                    AVSampleRateKey: 44_100,
                    AVNumberOfChannelsKey: 1,
                    AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
                ])
                guard newRecorder.record(forDuration: 240) else {
                    throw RoomError(status: 0, message: "录音无法启动")
                }
                seconds = 0
                file = output
                recorder = newRecorder
                recording = true
            } catch {
                try? FileManager.default.removeItem(at: output)
                try? session.setActive(false, options: .notifyOthersOnDeactivation)
                self.error = error.localizedDescription
            }
        }
    }

    private func stop() {
        guard recording else { return }
        recorder?.stop()
        recorder = nil
        recording = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func discard() {
        stop()
        if let file { try? FileManager.default.removeItem(at: file) }
        file = nil; seconds = 0
    }

    private func useRecording() {
        guard let file, let data = try? Data(contentsOf: file), !data.isEmpty else {
            error = "录音文件为空，请重新录制。"; return
        }
        complete(data)
        dismiss()
    }
}
