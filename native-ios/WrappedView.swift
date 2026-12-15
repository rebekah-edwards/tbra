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
    let data: Summary?
    /// Just what the Home card shows; the rest of `data` is ignored.
    struct Summary: Decodable {
        struct Numbers: Decodable { let books: Int }
        struct ReaderType: Decodable { let title: String }
        let numbers: Numbers?
        let readerType: ReaderType?
    }
}

@MainActor @Observable
final class WrappedModel {
    var meta: WrappedMeta?
    var images: [String: UIImage] = [:]

    static func fetchMeta() async -> WrappedMeta? {
        try? await APIClient.shared.request("/api/v1/wrapped", method: "GET")
    }

    func load() async {
        // Fresh numbers if a book was finished (or anything else changed)
        // since launch; otherwise the saved copy, so opening stays instant.
        if meta == nil {
            await WrappedStatus.shared.refresh()
            meta = WrappedStatus.shared.meta
        }
        if meta == nil { meta = await Self.fetchMeta() }
        guard let slides = meta?.slides else { return }
        // First slide first, so the story can start while the rest render.
        let keys = slides.map(\.key)
        if let first = keys.first, images[first] == nil,
           let data = try? await APIClient.shared.rawGet("/api/share/wrapped", query: [URLQueryItem(name: "slide", value: first)]),
           let image = UIImage(data: data) {
            images[first] = image
        }
        await withTaskGroup(of: (String, UIImage?).self) { group in
            for key in keys.dropFirst() + ["summary"] where images[key] == nil {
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

/// One shared answer to "is Wrapped available?" for Home, Stats and deep
/// links (tbra://wrapped from the 12/7 push), fetched once per launch.
@MainActor @Observable
final class WrappedStatus {
    static let shared = WrappedStatus()
    private(set) var meta: WrappedMeta?
    private(set) var checked = false
    /// Set by tbra://wrapped; Home's WrappedAutoOpen presents the story.
    var openRequested = false

    /// Set after a write that can change Wrapped (see APIClient.changesWrapped).
    /// The cards watch it and refetch, so the Home card's book count and the
    /// story's slides follow a book marked finished without an app relaunch.
    private(set) var stale = false

    var available: Bool { meta?.available == true }

    func markStale() { stale = true }

    /// Fetches once per launch on success, and again after markStale(). A
    /// FAILED check is retried on the next call (Home/Stats appearing, the app
    /// returning to the foreground): marking it checked on failure hid Wrapped
    /// for the whole session when the first request landed while the server
    /// was restarting (2026-12-05). A failed refetch keeps the old copy.
    func refresh() async {
        if checked, meta != nil, !stale { return }
        stale = false
        if let fetched = await WrappedModel.fetchMeta() { meta = fetched }
        checked = true
    }

    /// Tells the server this reader opened Wrapped (the 12/7 reminder skips them).
    func markViewed() {
        guard let year = meta?.year else { return }
        Task {
            struct Body: Encodable, Sendable { let year: Int }
            struct OK: Decodable { let ok: Bool? }
            let _: OK? = try? await APIClient.shared.request("/api/v1/wrapped/seen", method: "POST", json: Body(year: year))
        }
    }
}

/// On launch (after What's New): a small festive invite — View now or Later —
/// instead of dropping the reader straight into the story. Later leaves the
/// Home card to replay it. Also presents the story for tbra://wrapped.
struct WrappedAutoOpen: ViewModifier {
    @State private var invite = false
    @State private var show = false
    @State private var startAfterInvite = false
    private var status: WrappedStatus { .shared }

    func body(content: Content) -> some View {
        content
            .task {
                guard PushManager.shared.gate == .unknown else { return }  // checked already this launch
                while !PushManager.shared.whatsNewDone {
                    try? await Task.sleep(for: .milliseconds(400))
                    if Task.isCancelled { return }
                }
                await status.refresh()
                guard let meta = status.meta, meta.available,
                      !UserDefaults.standard.bool(forKey: "wrapped-\(meta.year)-seen") else {
                    PushManager.shared.gate = .open
                    return
                }
                UserDefaults.standard.set(true, forKey: "wrapped-\(meta.year)-seen")
                PushManager.shared.gate = .held   // no permission prompt over the invite
                invite = true
            }
            .onChange(of: status.openRequested) { _, wants in
                guard wants else { return }
                status.openRequested = false
                Task { await status.refresh(); if status.available { show = true } }
            }
            .sheet(isPresented: $invite, onDismiss: {
                if startAfterInvite { startAfterInvite = false; show = true } else { releasePrompt() }
            }) {
                WrappedInviteSheet(meta: status.meta) { go in
                    startAfterInvite = go
                    invite = false
                }
                .presentationDetents([.height(430)])
                .presentationBackground(Theme.bg)
            }
            .fullScreenCover(isPresented: $show, onDismiss: releasePrompt) { WrappedStoryView() }
    }

    private func releasePrompt() {
        PushManager.shared.gate = .open
        Task { await PushManager.shared.requestAndRegister() }
    }
}

/// The launch invite. Festive, on-brand, two choices.
struct WrappedInviteSheet: View {
    let meta: WrappedMeta?
    let choose: (Bool) -> Void

    var body: some View {
        VStack(spacing: 18) {
            ZStack {
                WrappedConfetti().frame(height: 90)
                Image(systemName: "sparkles")
                    .font(.system(size: 34, weight: .bold))
                    .foregroundStyle(Color.black)
                    .frame(width: 72, height: 72)
                    .background(Theme.accent, in: Circle())
                    .shadow(color: Theme.accent.opacity(0.5), radius: 18)
            }
            .padding(.top, 26)
            VStack(spacing: 6) {
                Text("Your \(String(meta?.year ?? 2026)) Wrapped is here")
                    .font(Theme.heading(24, .bold))
                    .foregroundStyle(Theme.foreground)
                    .multilineTextAlignment(.center)
                if let books = meta?.data?.numbers?.books {
                    Text("\(books) books, one year. Ready to see it?")
                        .font(Theme.body(15))
                        .foregroundStyle(Theme.muted)
                }
            }
            Button { choose(true) } label: {
                Text("View my Wrapped")
                    .font(Theme.body(16, .bold))
                    .foregroundStyle(Color.black)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 15)
                    .background(Theme.accent, in: Capsule())
            }
            .buttonStyle(.plain)
            Button { choose(false) } label: {
                Text("Later. It'll be on Home.")
                    .font(Theme.body(14, .semibold))
                    .foregroundStyle(Theme.muted)
            }
            .buttonStyle(.plain)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 28)
    }
}

/// A few brand-colored dots and sparks, scattered. Static on purpose: cheap,
/// and festive without competing with the content.
struct WrappedConfetti: View {
    /// Thin cards: keep every bit on the top/bottom edge, clear of the text.
    var edgesOnly = false
    private static let edgeBits: [(x: CGFloat, y: CGFloat, size: CGFloat, color: Color, star: Bool)] = [
        (0.16, 0.08, 5, Theme.neonBlue, false), (0.30, 0.94, 7, Theme.neonPurple, true),
        (0.47, 0.06, 6, Theme.accent, true), (0.58, 0.95, 5, Theme.neonBlue, false),
        (0.66, 0.07, 5, Theme.neonPurple, false), (0.40, 0.95, 4, Theme.accent, false),
    ]
    private static let bits: [(x: CGFloat, y: CGFloat, size: CGFloat, color: Color, star: Bool)] = [
        (0.08, 0.30, 7, Theme.accent, false), (0.18, 0.75, 5, Theme.neonBlue, false),
        (0.30, 0.15, 9, Theme.neonPurple, true), (0.42, 0.85, 6, Theme.accent, false),
        (0.58, 0.20, 5, Theme.neonBlue, false), (0.70, 0.70, 8, Theme.neonPurple, true),
        (0.82, 0.25, 6, Theme.accent, true), (0.93, 0.65, 5, Theme.neonBlue, false),
    ]
    var body: some View {
        GeometryReader { g in
            ForEach(Array((edgesOnly ? Self.edgeBits : Self.bits).enumerated()), id: \.offset) { _, b in
                Group {
                    if b.star {
                        Image(systemName: "sparkle").font(.system(size: b.size * 1.6, weight: .bold))
                    } else {
                        Circle().frame(width: b.size, height: b.size)
                    }
                }
                .foregroundStyle(b.color)
                .position(x: g.size.width * b.x, y: g.size.height * b.y)
            }
        }
        .allowsHitTesting(false)
    }
}

/// Thin festive card under Reading Now: replay Wrapped any time it's open.
/// Always lays out a zero-height view when hidden — an empty Group never runs
/// its .task, which is why the first Stats card never appeared.
struct WrappedReplayCard: View {
    @State private var open = false
    private var status: WrappedStatus { .shared }

    var body: some View {
        VStack(spacing: 0) {
            if status.available, let meta = status.meta {
                Button { open = true } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "sparkles")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(Color.black)
                            .frame(width: 36, height: 36)
                            .background(Theme.accent, in: Circle())
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Your \(String(meta.year)) Wrapped")
                                .font(Theme.heading(16, .bold))
                                .foregroundStyle(Theme.foreground)
                            if let d = meta.data, let books = d.numbers?.books {
                                Text([("\(books) books"), d.readerType?.title].compactMap { $0 }.joined(separator: " · "))
                                    .font(Theme.body(12))
                                    .foregroundStyle(Theme.muted)
                                    .lineLimit(1)
                            }
                        }
                        Spacer(minLength: 6)
                        Text("Replay")
                            .font(Theme.body(13, .bold))
                            .foregroundStyle(Color.black)
                            .padding(.horizontal, 14).padding(.vertical, 8)
                            .background(Theme.accent, in: Capsule())
                    }
                    .padding(.horizontal, 12).padding(.vertical, 10)
                    .background {
                        ZStack {
                            Theme.surface.opacity(0.85)
                            LinearGradient(colors: [Theme.accent.opacity(0.16), Theme.neonBlue.opacity(0.10), Theme.neonPurple.opacity(0.18)],
                                           startPoint: .leading, endPoint: .trailing)
                            WrappedConfetti(edgesOnly: true).opacity(0.8)
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 18))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18)
                            .stroke(LinearGradient(colors: [Theme.accent, Theme.neonBlue, Theme.neonPurple],
                                                   startPoint: .leading, endPoint: .trailing), lineWidth: 1.5)
                    )
                    .contentShape(RoundedRectangle(cornerRadius: 18))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Replay your \(String(meta.year)) Wrapped")
                .fullScreenCover(isPresented: $open) { WrappedStoryView() }
            } else {
                Color.clear.frame(height: 0)
            }
        }
        .task { await status.refresh() }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in
            Task { await status.refresh() }
        }
        .onChange(of: status.stale) { _, isStale in
            if isStale { Task { await status.refresh() } }
        }
    }
}

/// "Your 2026 Wrapped" card for the Stats screen. Same zero-height rule.
struct WrappedEntryCard: View {
    @State private var open = false
    private var status: WrappedStatus { .shared }

    var body: some View {
        VStack(spacing: 0) {
            if status.available, let year = status.meta?.year {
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
            } else {
                Color.clear.frame(height: 0)
            }
        }
        .task { await status.refresh() }
        .onChange(of: status.stale) { _, isStale in
            if isStale { Task { await status.refresh() } }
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
    @State private var dragY: CGFloat = 0
    /// Finger down on the slide = paused (Instagram behavior). A
    /// @GestureState resets itself even when the system cancels the touch;
    /// the old @State flag only cleared in onEnded, which a cancelled touch
    /// never reaches, so the story stayed "held": paused, with every later
    /// tap read as a long press and ignored (Bekah, 2026-12-15).
    @GestureState private var holding = false
    @State private var pressBeganAt: Date?
    @State private var slideWidth: CGFloat = 0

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
        .offset(y: dragY)
        .opacity(1 - min(0.5, abs(dragY) / 600))
        // Swipe up or down to dismiss, like Instagram stories.
        .simultaneousGesture(
            DragGesture(minimumDistance: 24)
                .onChanged { v in
                    if abs(v.translation.height) > abs(v.translation.width) { dragY = v.translation.height }
                }
                .onEnded { v in
                    if abs(v.translation.height) > 110 || abs(v.predictedEndTranslation.height) > 260 {
                        dismiss()
                    } else {
                        withAnimation(.spring(duration: 0.25)) { dragY = 0 }
                    }
                }
        )
        .task {
            WrappedStatus.shared.markViewed()
            await model.load()
        }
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
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { slideWidth = $0 }
        // One gesture does it all, so nothing competes for the touch:
        // press and hold pauses, a quick tap moves (left third back, the
        // rest forward), and a vertical swipe is left to the dismiss drag.
        .simultaneousGesture(
            DragGesture(minimumDistance: 0)
                .updating($holding) { _, state, _ in state = true }
                .onEnded { v in tap(at: v) }
        )
        .onChange(of: holding) { _, down in if down { pressBeganAt = Date() } }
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
        guard !working, !holding, dragY == 0, currentImage != nil, !slides.isEmpty else { return }
        progress += 0.05 / Self.slideSeconds
        if progress >= 1 {
            if index < slides.count - 1 { go(1) } else { progress = 1 }
        }
    }

    /// A quick tap moves; a release after holding (a pause) or a swipe does not.
    private func tap(at v: DragGesture.Value) {
        defer { pressBeganAt = nil }
        // Date(), not v.time: the gesture's timestamp is on a different clock
        // than Date(), so comparing the two read every release (even after a
        // hold) as a quick tap and skipped a slide.
        if let t = pressBeganAt, Date().timeIntervalSince(t) > 0.35 { return }
        guard abs(v.translation.width) < 12, abs(v.translation.height) < 12 else { return }
        let backZone = slideWidth > 0 ? slideWidth / 3 : 120
        go(v.location.x < backZone ? -1 : 1)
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
