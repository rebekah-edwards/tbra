import SwiftUI
import Photos
import AVFoundation

// ── tbr*a Wrapped (2026-12-05) — web components/wrapped/wrapped-story.tsx ──
// The slides are the server-rendered images from /api/share/wrapped, so what
// the reader sees is exactly what they save or share. Tap right/left to move;
// slides auto-advance. Download saves the slide on screen to Photos, Share
// hands it to the share sheet, Feed card saves the 4:5 summary, Save video
// stitches every slide into a 9:16 MP4 on the phone and saves it.
//
// Opens itself once per year from Home while the server says it's available
// (2026-12-07 → 2027-01-31; super admins any time), and from a Stats card.

struct WrappedSlideRef: Codable, Hashable { let key: String; let label: String }
struct WrappedMeta: Decodable {
    let ok: Bool?
    let available: Bool
    let year: Int
    let slides: [WrappedSlideRef]?
}

@MainActor @Observable
final class WrappedModel {
    var meta: WrappedMeta?
    var images: [String: UIImage] = [:]

    static func fetchMeta() async -> WrappedMeta? {
        try? await APIClient.shared.request("/api/v1/wrapped", method: "GET")
    }

    func load() async {
        if meta == nil { meta = await Self.fetchMeta() }
        guard let slides = meta?.slides else { return }
        let keys = slides.map(\.key) + ["summary"]
        await withTaskGroup(of: (String, UIImage?).self) { group in
            for key in keys {
                group.addTask {
                    let data = try? await APIClient.shared.rawGet("/api/share/wrapped", query: [URLQueryItem(name: "slide", value: key)])
                    return (key, data.flatMap { UIImage(data: $0) })
                }
            }
            for await (key, image) in group {
                if let image { images[key] = image }
            }
        }
    }
}

/// Shows Wrapped once per year, automatically, when it's available.
struct WrappedAutoOpen: ViewModifier {
    @State private var show = false

    func body(content: Content) -> some View {
        content
            .task {
                guard PushManager.shared.gate == .unknown else { return }  // checked already this launch
                // Wait for the launch "What's New" sheet to close first.
                while !PushManager.shared.whatsNewDone {
                    try? await Task.sleep(for: .milliseconds(400))
                    if Task.isCancelled { return }
                }
                guard let meta = await WrappedModel.fetchMeta(), meta.available,
                      !UserDefaults.standard.bool(forKey: "wrapped-\(meta.year)-seen") else {
                    PushManager.shared.gate = .open
                    return
                }
                UserDefaults.standard.set(true, forKey: "wrapped-\(meta.year)-seen")
                PushManager.shared.gate = .held   // no permission prompt over Wrapped
                show = true
            }
            .fullScreenCover(isPresented: $show, onDismiss: {
                // Now the screen is free: ask for notifications if we held it.
                PushManager.shared.gate = .open
                Task { await PushManager.shared.requestAndRegister() }
            }) { WrappedStoryView() }
    }
}

/// "Your 2026 Wrapped" card for the Stats screen. Hidden when unavailable.
struct WrappedEntryCard: View {
    @State private var year: Int?
    @State private var open = false

    var body: some View {
        Group {
            if let year {
                Button { open = true } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Your \(String(year)) Wrapped")
                                .font(Theme.heading(18, .bold))
                                .foregroundStyle(Theme.foreground)
                            Text("Your year in books, ready to share")
                                .font(Theme.body(13))
                                .foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        Image(systemName: "sparkles")
                            .font(.system(size: 20, weight: .semibold))
                            .foregroundStyle(Theme.accent)
                    }
                    .padding(16)
                    .background(Theme.surface.opacity(0.8), in: RoundedRectangle(cornerRadius: 18))
                    .overlay(RoundedRectangle(cornerRadius: 18).stroke(Theme.foreground.opacity(0.1), lineWidth: 1))
                }
                .buttonStyle(.plain)
                .fullScreenCover(isPresented: $open) { WrappedStoryView() }
            }
        }
        .task {
            if let meta = await WrappedModel.fetchMeta(), meta.available { year = meta.year }
        }
    }
}

struct WrappedStoryView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var model = WrappedModel()
    @State private var index = 0
    @State private var progress: Double = 0
    @State private var status: String?
    @State private var working = false
    @State private var videoURL: URL?

    private static let slideSeconds = 6.0
    private let tick = Timer.publish(every: 0.05, on: .main, in: .common).autoconnect()

    private var slides: [WrappedSlideRef] { model.meta?.slides ?? [] }
    private var currentKey: String? { slides.indices.contains(index) ? slides[index].key : nil }
    private var currentImage: UIImage? { currentKey.flatMap { model.images[$0] } }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let meta = model.meta, !meta.available || slides.isEmpty {
                VStack(spacing: 14) {
                    Text("Your Wrapped isn't ready yet.")
                        .font(Theme.body(16)).foregroundStyle(.white.opacity(0.8))
                    Button("Close") { dismiss() }.foregroundStyle(.white)
                }
            } else {
                VStack(spacing: 0) {
                    progressBars
                        .padding(.horizontal, 12).padding(.top, 8)
                    ZStack(alignment: .topTrailing) {
                        slideImage
                        Button { dismiss() } label: {
                            Image(systemName: "xmark")
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(.white)
                                .frame(width: 34, height: 34)
                                .background(.black.opacity(0.45), in: Circle())
                        }
                        .padding(12)
                        .accessibilityLabel("Close Wrapped")
                    }
                    .frame(maxHeight: .infinity)
                    actions
                }
            }
        }
        .task { await model.load() }
        .onReceive(tick) { _ in advanceClock() }

        .statusBarHidden()
    }

    private var progressBars: some View {
        HStack(spacing: 4) {
            ForEach(Array(slides.enumerated()), id: \.offset) { i, _ in
                GeometryReader { g in
                    Capsule().fill(.white.opacity(0.25))
                        .overlay(alignment: .leading) {
                            Capsule().fill(.white)
                                .frame(width: g.size.width * (i < index ? 1 : i == index ? progress : 0))
                        }
                }
                .frame(height: 3)
            }
        }
    }

    private var slideImage: some View {
        ZStack {
            if let img = currentImage {
                Image(uiImage: img)
                    .resizable()
                    .aspectRatio(9 / 16, contentMode: .fit)
                    .id(currentKey)
                    .transition(.opacity)
            } else {
                ProgressView().tint(.white)
            }
            // Tap zones: left third back, the rest forward.
            HStack(spacing: 0) {
                Color.clear.contentShape(Rectangle()).frame(maxWidth: .infinity)
                    .onTapGesture { go(-1) }
                Color.clear.contentShape(Rectangle()).frame(maxWidth: .infinity)
                    .onTapGesture { go(1) }
                Color.clear.contentShape(Rectangle()).frame(maxWidth: .infinity)
                    .onTapGesture { go(1) }
            }
        }
        .animation(.easeInOut(duration: 0.25), value: currentKey)
        .padding(.top, 6)
    }

    private var actions: some View {
        VStack(spacing: 8) {
            if let status {
                Text(status)
                    .font(Theme.body(12))
                    .foregroundStyle(.white.opacity(0.75))
            }
            HStack(spacing: 8) {
                Button { saveImage(currentKey) } label: { pill("Download", system: "arrow.down.to.line", filled: true) }
                    .disabled(currentImage == nil || working)
                if let img = currentImage {
                    ShareLink(item: Image(uiImage: img), preview: SharePreview("My tbr*a Wrapped", image: Image(uiImage: img))) {
                        pill("Share", system: "square.and.arrow.up")
                    }
                }
                Button { saveImage("summary") } label: { pill("Feed card", system: "rectangle.portrait") }
                    .disabled(model.images["summary"] == nil || working)
            }
            HStack(spacing: 8) {
                Button { Task { await makeVideo() } } label: {
                    pill(working ? "Making video…" : "Save video", system: "film")
                }
                .disabled(working || !slides.allSatisfy { model.images[$0.key] != nil })
                if let videoURL {
                    ShareLink(item: videoURL) { pill("Share video", system: "square.and.arrow.up") }
                }
            }
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 12)
        .padding(.top, 10)
        .padding(.bottom, 8)
    }

    private func pill(_ title: String, system: String, filled: Bool = false) -> some View {
        Label(title, systemImage: system)
            .font(Theme.body(13, .semibold))
            .foregroundStyle(filled ? Color.black : .white)
            .padding(.horizontal, 14).padding(.vertical, 10)
            .background(filled ? AnyShapeStyle(Theme.accent) : AnyShapeStyle(.white.opacity(0.14)), in: Capsule())
    }

    // MARK: - Clock

    private func advanceClock() {
        guard !working, currentImage != nil, !slides.isEmpty else { return }
        progress += 0.05 / Self.slideSeconds
        if progress >= 1 {
            if index < slides.count - 1 { go(1) } else { progress = 1 }
        }
    }

    private func go(_ delta: Int) {
        let next = index + delta
        guard slides.indices.contains(next) else { return }
        index = next
        progress = 0
        status = nil
    }

    // MARK: - Photos

    private func saveImage(_ key: String?) {
        guard let key, let img = model.images[key] else { return }
        PhotoSaver.save(image: img) { result in
            Task { @MainActor in status = result.message(saved: "Saved to your photos.") }
        }
    }

    // MARK: - Video

    private func makeVideo() async {
        let frames = slides.compactMap { model.images[$0.key]?.cgImage }
        guard frames.count == slides.count, !frames.isEmpty else { return }
        working = true
        status = "Making your video…"
        let box = FrameBox(frames: frames)
        let url = await Task.detached(priority: .userInitiated) { () -> URL? in
            try? WrappedVideo.render(box.frames)
        }.value
        working = false
        guard let url else { status = "Couldn't make the video."; return }
        videoURL = url
        PhotoSaver.save(videoAt: url) { result in
            Task { @MainActor in
                status = result == .saved ? "Video saved to your photos." : "Video ready. Tap Share video to send it."
            }
        }
    }
}

/// CGImage is immutable; this only carries the frames across to the encoder.
private struct FrameBox: @unchecked Sendable { let frames: [CGImage] }

/// 1080×1920 H.264 MP4: each slide held, then cross-faded into the next.
enum WrappedVideo {
    static let size = CGSize(width: 1080, height: 1920)
    static let fps: Int32 = 30
    static let hold = 2.2
    static let fade = 0.4

    nonisolated static func render(_ frames: [CGImage]) throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("tbra-wrapped-\(UUID().uuidString.prefix(6)).mp4")
        try? FileManager.default.removeItem(at: url)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(size.width),
            AVVideoHeightKey: Int(size.height),
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 8_000_000],
        ])
        input.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB,
            kCVPixelBufferWidthKey as String: Int(size.width),
            kCVPixelBufferHeightKey as String: Int(size.height),
        ])
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? CocoaError(.fileWriteUnknown) }
        writer.startSession(atSourceTime: .zero)

        let perSlide = hold + fade
        let total = Int((perSlide * Double(frames.count) - fade) * Double(fps))
        let rect = CGRect(origin: .zero, size: size)
        for f in 0..<total {
            while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
            guard let pool = adaptor.pixelBufferPool else { break }
            var pb: CVPixelBuffer?
            CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb)
            guard let buffer = pb else { break }
            CVPixelBufferLockBaseAddress(buffer, [])
            if let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buffer),
                                   width: Int(size.width), height: Int(size.height), bitsPerComponent: 8,
                                   bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
                                   space: CGColorSpaceCreateDeviceRGB(),
                                   bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue) {
                let t = Double(f) / Double(fps)
                let i = min(frames.count - 1, Int(t / perSlide))
                let local = t - Double(i) * perSlide
                ctx.setAlpha(1)
                ctx.draw(frames[i], in: rect)
                if local > hold, i + 1 < frames.count {
                    ctx.setAlpha(CGFloat((local - hold) / fade))
                    ctx.draw(frames[i + 1], in: rect)
                }
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(f), timescale: fps))
        }
        input.markAsFinished()
        let done = DispatchSemaphore(value: 0)
        writer.finishWriting { done.signal() }
        done.wait()
        if writer.status != .completed { throw writer.error ?? CocoaError(.fileWriteUnknown) }
        return url
    }
}


/// Photos writes, kept OUT of main-actor code on purpose: PhotoKit runs the
/// change block on its own queue, and a closure written inside a @MainActor
/// context inherits that isolation — Swift then traps (dispatch_assert_queue)
/// the moment PhotoKit calls it. Crashed "Save video" on 2026-12-05.
enum PhotoSaver {
    enum Result: Sendable {
        case saved, denied, failed
        func message(saved: String) -> String {
            switch self {
            case .saved: return saved
            case .denied: return "tbr*a can't add to your photos. Allow it in Settings › tbr*a › Photos."
            case .failed: return "Couldn't save it. Try again."
            }
        }
    }

    nonisolated static func save(image: UIImage, done: @escaping @Sendable (Result) -> Void) {
        write({ PHAssetChangeRequest.creationRequestForAsset(from: image) }, done: done)
    }

    nonisolated static func save(videoAt url: URL, done: @escaping @Sendable (Result) -> Void) {
        write({ _ = PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url) }, done: done)
    }

    nonisolated private static func write(_ change: @escaping @Sendable () -> Void, done: @escaping @Sendable (Result) -> Void) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else { done(.denied); return }
            PHPhotoLibrary.shared().performChanges(change) { ok, _ in done(ok ? .saved : .failed) }
        }
    }
}
