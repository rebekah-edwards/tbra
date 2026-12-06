import SwiftUI

// The app chrome, recreated 1:1 from the mobile web app:
// - Sticky top bar: gradient tbr*a wordmark + search / bell / menu icons
//   (src/app/layout.tsx nav).
// - Fixed bottom nav (src/components/nav/bottom-tabs.tsx): five slots —
//   Discover, My Library, raised HOME circle (lime when active), Stats,
//   Profile — active items in neon purple, 10px medium labels.

enum AppTab: Hashable {
    case discover, library, home, stats, profile
}

struct AppShell: View {
    @Environment(AuthStore.self) private var auth
    @State private var searchOpen = false
    @State private var fullSearchOpen = false
    @State private var fullSearchQuery: String?
    @State private var presentedSeriesId: String?
    @State private var presentedAuthorId: String?
    @State private var bellOpen = false
    @State private var menuOpen = false
    /// Duo: a menu destination waiting for the menu sheet to finish closing,
    /// then shown in the chromed cover (side column + back).
    @State private var pendingMenuScreen: MenuScreen?
    @State private var menuScreen: MenuScreen?
    /// Home tour's "Go to Settings" CTA opens Settings directly (same
    /// presentation the hamburger menu uses).
    @State private var tourSettingsOpen = false
    /// Bumped when Settings closes after a text-size change (see Theme).
    @State private var fontEpoch = 0
    /// The one-time "What's New" note for this build, when there is one.
    @State private var whatsNewNote: WhatsNewNote?
    @State private var notifications = NotificationsModel()
    // Per-tab navigation paths, lifted here so re-tapping the ACTIVE tab
    // pops its stack to root (web: bottom nav always goes to the page top).
    @State private var homePath = NavigationPath()
    @State private var libraryPath = NavigationPath()
    @State private var discoverPath = NavigationPath()
    @State private var profilePath = NavigationPath()
    /// Book page presented from outside the tab stacks (notification links).
    @State private var presentedBookSlug: String?
    /// Public profile presented from a universal link (shared profile URL).
    @State private var presentedProfileUsername: String?
    // Measured bar heights, forwarded to pushed screens (see shellBarInsets).
    @State private var topBarHeight: CGFloat = 0
    @State private var bottomNavHeight: CGFloat = 0
    /// Side-column width when the tabs show as a rail (iPhone Duo), else 0.
    @State private var railWidth: CGFloat = 0
    /// Window width >= 800pt (the Duo's open screen).
    @State private var wideWindow = false
    // Chrome hub: current tab, scroll-at-top, and the actions the
    // per-screen hit layers invoke (see PushedScreenChrome).
    @State private var chrome = ChromeState()

    private var tab: AppTab { chrome.tab }

    /// A full-screen cover WITH the shell's top bar + bottom nav. Every
    /// chrome action dismisses the cover first, then drives the shell.
    private func chromedCover<Content: View>(
        dismiss: @escaping @MainActor () -> Void,
        @ViewBuilder content: () -> Content
    ) -> some View {
        PresentedChromeCover(
            barInsets: (top: topBarHeight, bottom: railWidth > 0 ? 0 : bottomNavHeight),
            railWidth: railWidth,
            wide: wideWindow,
            unreadCount: notifications.unreadCount,
            avatarUrl: currentAvatarUrl,
            onGoHome: { dismiss(); chrome.goHome() },
            onSearch: { dismiss(); searchOpen = true },
            onBell: { dismiss(); bellOpen = true },
            onMenu: { dismiss(); menuOpen = true },
            onSelectTab: { dismiss(); chrome.selectTab($0) },
            content: content()
        )
    }
    #if DEBUG && targetEnvironment(simulator)
    @State private var debugBookSlug: String?
    @State private var debugSeriesSlug: String?
    @State private var debugCoverSlug: String?
    @State private var shelvesDebugOpen = false
    @State private var debugShelfId: String?
    @State private var debugShelfEditorId: String?
    /// TBRA_DEBUG_ROUTE=screen:topshelf | screen:findreaders | screen:follows:<username>
    @State private var debugScreen: String?
    @State private var debugCoverPickerId: String?
    @State private var debugShareBookId: String?   // TBRA_DEBUG_ROUTE=share:<book>

    @ViewBuilder private var debugSheetContent: some View {
        if let id = debugShareBookId {
            ReviewShareSheet(bookId: id)
        } else {
            CoverPickerSheet(bookId: debugCoverPickerId ?? "", bookTitle: "Debug Book")
        }
    }
    @State private var menuDebugOpen = false
    @State private var settingsDebugOpen = false
    @State private var adminUsersDebugOpen = false
    @State private var basedReaderDebugOpen = false
    #endif

    var body: some View {
        ZStack {
            AmbientBackground()
            // The tab NavigationStacks must own the FULL screen — the bars are
            // injected as safe-area insets instead of VStack siblings. With the
            // stacks sandwiched in a VStack, the UIKit navigation controller
            // believed it spanned the whole window while SwiftUI drew it ~114pt
            // lower (below TopBar): every touch inside a stack then hit-tested
            // one bar-height off (Up Next opened the book a grid row down,
            // Reading Now + book-page back were dead zones).
            ZStack {
                switch tab {
                case .home: HomeView(path: $homePath)
                case .library: LibraryRootView(path: $libraryPath)
                case .discover: DiscoverRootView(path: $discoverPath)
                case .stats: StatsView().pushedScreenChrome()
                case .profile: ProfileRootView(path: $profilePath)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            // Text Size: rebuild every screen at the new Theme.textScale once
            // Settings closes (fonts are computed in body, invisible to
            // SwiftUI's dependency tracking — an id bump is the rerender).
            .id("fonts-\(fontEpoch)")
            .onReceive(NotificationCenter.default.publisher(for: Theme.textSizeChanged)) { _ in
                fontEpoch += 1
            }
        }
        // The floating bars are plain OVERLAYS, not safeAreaInsets: an inset
        // applied outside the NavigationStacks collapses (and z-fights) on
        // iOS 27 the moment a stack's content is swapped. Every screen
        // reserves the bar space itself instead via screenChrome()/
        // PushedScreenChrome using the measured heights below.
        //
        // These shell instances are DISPLAY ONLY (allowsHitTesting(false)):
        // overlays outside the NavigationStacks LOSE hit-testing to links
        // scrolled beneath the pills on iOS 27 (tapping the menu icon opened
        // the book under it). The real tap targets are invisible, geometry-
        // identical twins rendered INSIDE every screen by PushedScreenChrome,
        // where overlays reliably win. Keeping the visuals here also means
        // they never slide with push/pop transitions, and their content can
        // mutate freely (badge, logo fade) without breaking any hit regions.
        .overlay(alignment: .topLeading) {
            TopBarLogo(visible: chrome.atTop, onTap: {})
                .allowsHitTesting(false)
        }
        .overlay(alignment: .topTrailing) {
            // On the Duo these move to the side column; kept laid out
            // (invisible) because the bar height is measured from it.
            TopBarActions(unreadCount: notifications.unreadCount)
                .opacity(duoUtilityInRail(rail: railWidth, wide: wideWindow) ? 0 : 1)
                .allowsHitTesting(false)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { topBarHeight = $0 }
        }
        .overlay(alignment: .bottom) {
            if railWidth == 0 {
                BottomNav(tab: chrome.tab, avatarUrl: currentAvatarUrl)
                    .allowsHitTesting(false)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { bottomNavHeight = $0 }
            }
        }
        // iPhone Duo: the tabs move to the side column as a vertical rail.
        .overlay {
            if railWidth > 0 {
                SideColumnStack(width: railWidth, utility: .visual, tabs: .visual,
                                tab: chrome.tab, avatarUrl: currentAvatarUrl,
                                unreadCount: notifications.unreadCount)
                .allowsHitTesting(false)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.trailing } action: { inset in
            let w = shellRailWidth(forTrailingInset: inset)
            if w != railWidth {
                railWidth = w
                if w > 0 { bottomNavHeight = 0 }
            }
            #if DEBUG
            print("[duo] trailing safe-area inset \(inset) → rail \(w)")
            #endif
        }
        .environment(\.shellBarInsets, (top: topBarHeight, bottom: railWidth > 0 ? 0 : bottomNavHeight))
        .environment(\.shellRailWidth, railWidth)
        .environment(\.shellWide, wideWindow)
        .onGeometryChange(for: Bool.self) { $0.size.width >= 800 } action: { wideWindow = $0 }
        .environment(chrome)
        .environment(\.openSearch, { searchOpen = true })
        .task {
            await notifications.load()
            // Push permission + APNs registration (once per launch; the
            // system prompt itself only ever appears once). Waits for Home's
            // Wrapped check so the prompt never covers Wrapped.
            await PushManager.shared.registerWhenReady()
        }
        .onAppear {
            // Wire the chrome actions the per-screen hit layers call.
            chrome.goHome = { chrome.tab = .home; homePath = NavigationPath() }
            chrome.openSearch = { searchOpen = true }
            chrome.openBell = { bellOpen = true }
            chrome.openMenu = { menuOpen = true }
            chrome.selectTab = { chrome.tab = $0 }
            chrome.reselectTab = { reselected in
                // Same-tab tap: pop that tab's stack to its root.
                switch reselected {
                case .home: homePath = NavigationPath()
                case .library: libraryPath = NavigationPath()
                case .discover: discoverPath = NavigationPath()
                case .profile: profilePath = NavigationPath()
                case .stats: break
                }
            }
        }
        .sheet(isPresented: $bellOpen) {
            NotificationsSheet(model: notifications, onOpenBook: { slug in presentedBookSlug = slug })
                .presentationDetents([.medium, .large])
                .presentationBackground(Theme.bg)
        }
        .sheet(isPresented: $menuOpen, onDismiss: {
            if let next = pendingMenuScreen {
                pendingMenuScreen = nil
                menuScreen = next
            }
        }) {
            HamburgerMenuSheet(
                onProfile: { chrome.tab = .profile },
                onOpenScreen: railWidth > 0 ? { pendingMenuScreen = $0 } : nil
            )
                .presentationDetents([.large])
                .presentationBackground(Theme.bg)
        }
        // Search icon → FLOATING overlay (web nav-bar parity, 2026-07-15).
        // The full search page remains reachable via the overlay's footer.
        .overlay {
            if searchOpen {
                FloatingSearchOverlay(
                    open: $searchOpen,
                    onOpenBook: { presentedBookSlug = $0 },
                    onOpenSeries: { presentedSeriesId = $0 },
                    onOpenAuthor: { presentedAuthorId = $0 },
                    onFullSearch: { q in fullSearchQuery = q; fullSearchOpen = true }
                )
                .zIndex(60)
            }
        }
        .fullScreenCover(item: $menuScreen) { screen in
            chromedCover(dismiss: { menuScreen = nil }) {
                switch screen {
                case .settings: SettingsView()
                case .findReaders: FindReadersView()
                case .buddyReads: BuddyReadsView()
                case .browse: BrowseView()
                }
            }
        }
        .fullScreenCover(isPresented: $fullSearchOpen) {
            // Books open OUTSIDE this cover (in the chromed book cover) so
            // they carry the logo/menu/bottom-nav like every other book page.
            SearchRootView(initialQuery: fullSearchQuery, onOpenBook: { slug in
                fullSearchOpen = false
                presentedBookSlug = slug
            })
                .environment(\.shellBarInsets, (top: 0, bottom: 0))
                .environment(\.showsShellChrome, false)
                .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .fullScreenCover(isPresented: Binding(
            get: { presentedSeriesId != nil },
            set: { if !$0 { presentedSeriesId = nil } }
        )) {
            // Chromed like book covers (2026-11-25): a bare cover had no top bar, and every book opened from it inherited that (search → series → book showed no search/bell/menu).
            chromedCover(dismiss: { presentedSeriesId = nil }) {
                SeriesView(slug: presentedSeriesId ?? "")
            }
        }
        .fullScreenCover(isPresented: Binding(
            get: { presentedAuthorId != nil },
            set: { if !$0 { presentedAuthorId = nil } }
        )) {
            // Chromed like book covers (2026-11-25): a bare cover had no top bar, and every book opened from it inherited that (search → series → book showed no search/bell/menu).
            chromedCover(dismiss: { presentedAuthorId = nil }) {
                AuthorView(idOrSlug: presentedAuthorId ?? "")
            }
        }
        .fullScreenCover(isPresented: Binding(
            get: { presentedBookSlug != nil },
            set: { if !$0 { presentedBookSlug = nil } }
        )) {
            // Chromed book cover (2026-07-25): books opened from search /
            // notifications / universal links get the SAME top bar + bottom
            // nav as main-stack book pages — the bare cover ("logo and top
            // menu just missing") read as broken. Actions dismiss the cover
            // first, then drive the shell.
            chromedCover(dismiss: { presentedBookSlug = nil }) {
                BookDetailView(idOrSlug: presentedBookSlug ?? "")
            }
        }
        .fullScreenCover(isPresented: Binding(
            get: { presentedProfileUsername != nil },
            set: { if !$0 { presentedProfileUsername = nil } }
        )) {
            // Chromed like book covers (2026-11-25): a bare cover had no top bar, and every book opened from it inherited that (search → series → book showed no search/bell/menu).
            chromedCover(dismiss: { presentedProfileUsername = nil }) {
                PublicProfileView(username: presentedProfileUsername ?? "")
            }
        }
        // Universal links (https://thebasedreader.app/…) land here in the
        // SwiftUI lifecycle. AASA on the site covers /book/* and /u/*; any
        // other path stays in Safari and never reaches the app.
        .onOpenURL { url in
            // Widget taps use a private scheme rather than universal links:
            // AASA only covers /book/* and /u/*, and the widget also needs
            // Stats, the goal editor and plain Home — paths the website would
            // otherwise just open in Safari.
            if url.scheme == "tbra" {
                switch url.host() {
                case "book":
                    if let slug = url.pathComponents.first(where: { $0 != "/" }) {
                        presentedBookSlug = slug
                    }
                case "stats":  chrome.tab = .stats
                case "wrapped": chrome.tab = .home; WrappedStatus.shared.openRequested = true
                case "goal":   chrome.tab = .home; chrome.pendingOpenGoalEditor = true
                default:       chrome.tab = .home
                }
                return
            }
            guard url.host()?.hasSuffix("thebasedreader.app") == true else { return }
            let parts = url.pathComponents.filter { $0 != "/" }
            guard parts.count >= 2 else { return }
            switch parts[0] {
            case "book": presentedBookSlug = parts[1]
            case "u": presentedProfileUsername = parts[1]
            default: break
            }
        }
        // First-run guided tour (home): where imports + settings live. Runs
        // after the bar overlays in the chain so the dim covers them.
        .guidedTour("home-r2", steps: [
            CoachStep(id: "tour-menu", title: "Start here",
                      text: "This menu is home base: Import Your Library brings your whole Goodreads or StoryGraph history over in about a minute, and Settings holds your privacy and content preferences."),
        ], ctaLabel: "Go to Settings", onCTA: { tourSettingsOpen = true })
        // One-time "What's New" note after an update (see WhatsNew.swift).
        // Waits a beat so Home has settled, and stands down if anything else
        // is already up — it will be offered again on the next launch.
        .task {
            try? await Task.sleep(for: .seconds(1.2))
            // Launch order: What's New → Wrapped → push permission prompt.
            // whatsNewDone releases Wrapped (WrappedAutoOpen waits on it).
            guard let note = await WhatsNew.pending() else { PushManager.shared.whatsNewDone = true; return }
            guard !bellOpen, !menuOpen, !searchOpen, !fullSearchOpen, !tourSettingsOpen,
                  presentedBookSlug == nil, presentedProfileUsername == nil else {
                PushManager.shared.whatsNewDone = true
                return
            }
            whatsNewNote = note
        }
        .sheet(item: $whatsNewNote) { note in
            WhatsNewSheet(note: note)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .presentationBackground(Theme.bg)
                .onDisappear {
                    WhatsNew.markSeen(note)
                    PushManager.shared.whatsNewDone = true
                }
        }
        .fullScreenCover(isPresented: $tourSettingsOpen) {
            NavigationStack {
                SettingsView()
                    .appDestinations()
            }
            .globalReportOverlay()
                .readingStateErrorAlert()
        }
        #if DEBUG && targetEnvironment(simulator)
        .fullScreenCover(isPresented: Binding(
            get: { debugBookSlug != nil },
            set: { if !$0 { debugBookSlug = nil } }
        )) {
            NavigationStack {
                BookDetailView(idOrSlug: debugBookSlug ?? "")
                    .toolbar(.hidden, for: .navigationBar)
                    .appDestinations()
            }
            .environment(\.shellBarInsets, (top: 0, bottom: 0))
                .environment(\.showsShellChrome, false)
                .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .fullScreenCover(isPresented: Binding(
            get: { debugSeriesSlug != nil },
            set: { if !$0 { debugSeriesSlug = nil } }
        )) {
            NavigationStack {
                SeriesView(slug: debugSeriesSlug ?? "")
                    .toolbar(.hidden, for: .navigationBar)
                    .appDestinations()
            }
            .environment(\.shellBarInsets, (top: 0, bottom: 0))
                .environment(\.showsShellChrome, false)
                .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .sheet(isPresented: $menuDebugOpen) {
            HamburgerMenuSheet(onProfile: { chrome.tab = .profile })
                .presentationDetents([.large])
                .presentationBackground(Theme.bg)
        }
        .fullScreenCover(isPresented: $settingsDebugOpen) {
            NavigationStack { SettingsView().appDestinations() }
                .environment(\.shellBarInsets, (top: 0, bottom: 0))
                .environment(\.showsShellChrome, false)
                .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .fullScreenCover(isPresented: $adminUsersDebugOpen) {
            AdminUsersSheet()
                .environment(\.shellBarInsets, (top: 0, bottom: 0))
                .environment(\.showsShellChrome, false)
                .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .fullScreenCover(isPresented: $basedReaderDebugOpen) {
            NavigationStack { BasedReaderScreen().appDestinations() }
                .environment(\.shellBarInsets, (top: 0, bottom: 0))
                .environment(\.showsShellChrome, false)
                .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .fullScreenCover(isPresented: Binding(
            get: { debugCoverSlug != nil },
            set: { if !$0 { debugCoverSlug = nil } }
        )) {
            AdminSheet(title: "Edit Cover",
                       path: "book/\(debugCoverSlug ?? "")",
                       query: "editCover=1")
        }
        .fullScreenCover(isPresented: $shelvesDebugOpen) {
            NavigationStack {
                LibraryShelvesView()
                    .toolbar(.hidden, for: .navigationBar)
                    .appDestinations()
            }
            .environment(\.shellBarInsets, (top: 0, bottom: 0))
            .environment(\.showsShellChrome, false)
            .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .fullScreenCover(isPresented: Binding(
            get: { debugShelfId != nil },
            set: { if !$0 { debugShelfId = nil } }
        )) {
            NavigationStack {
                ShelfDetailView(route: ShelfRoute(shelfId: debugShelfId ?? ""))
                    .toolbar(.hidden, for: .navigationBar)
                    .appDestinations()
            }
            .environment(\.shellBarInsets, (top: 0, bottom: 0))
            .environment(\.showsShellChrome, false)
            .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .fullScreenCover(isPresented: Binding(
            get: { debugShelfEditorId != nil },
            set: { if !$0 { debugShelfEditorId = nil } }
        )) {
            NavigationStack {
                ShelfEditorView(shelfId: debugShelfEditorId ?? "")
                    .toolbar(.hidden, for: .navigationBar)
                    .appDestinations()
            }
            .environment(\.shellBarInsets, (top: 0, bottom: 0))
            .environment(\.showsShellChrome, false)
            .globalReportOverlay()
                .readingStateErrorAlert()
        }
        .fullScreenCover(isPresented: Binding(
            get: { debugScreen != nil },
            set: { if !$0 { debugScreen = nil } }
        )) {
            NavigationStack {
                Group {
                    switch debugScreen ?? "" {
                    case "topshelf": TopShelfView()
                    case "findreaders": FindReadersView()
                    case let s where s.hasPrefix("follows:"):
                        FollowListView(username: String(s.dropFirst("follows:".count)), type: "followers")
                    default: EmptyView()
                    }
                }
                .toolbar(.hidden, for: .navigationBar)
                .appDestinations()
            }
            .environment(\.shellBarInsets, (top: 0, bottom: 0))
            .environment(\.showsShellChrome, false)
        }
        .sheet(isPresented: Binding(
            get: { debugCoverPickerId != nil || debugShareBookId != nil },
            set: { if !$0 { debugCoverPickerId = nil; debugShareBookId = nil } }
        )) {
            debugSheetContent
        }
        #endif
        #if DEBUG && targetEnvironment(simulator)
        // Headless verification hook: `SIMCTL_CHILD_TBRA_DEBUG_ROUTE=search
        // xcrun simctl launch …` lands directly on a screen so the agent can
        // screenshot it without GUI taps. Never compiled for device builds.
        .task {
            let env = ProcessInfo.processInfo.environment
            try? await Task.sleep(for: .seconds(1.5))
            switch env["TBRA_DEBUG_ROUTE"] {
            case "search": searchOpen = true
            case let route? where route.hasPrefix("library"): chrome.tab = .library
            case "discover": chrome.tab = .discover
            case "stats": chrome.tab = .stats
            case "profile": chrome.tab = .profile
            case let route? where route.hasPrefix("book:"):
                debugBookSlug = String(route.dropFirst("book:".count))
            case let route? where route.hasPrefix("series:"):
                debugSeriesSlug = String(route.dropFirst("series:".count))
            case let route? where route.hasPrefix("user:"):
                presentedProfileUsername = String(route.dropFirst("user:".count))
            case let route? where route.hasPrefix("cover:"):
                debugCoverSlug = String(route.dropFirst("cover:".count))
            case "menu": menuDebugOpen = true
            case "settings": settingsDebugOpen = true
            case "admin-users": adminUsersDebugOpen = true
            case "based-reader": basedReaderDebugOpen = true
            case "shelves": shelvesDebugOpen = true
            case let route? where route.hasPrefix("shelf:"):
                debugShelfId = String(route.dropFirst("shelf:".count))
            case let route? where route.hasPrefix("shelfeditor:"):
                debugShelfEditorId = String(route.dropFirst("shelfeditor:".count))
            case let route? where route.hasPrefix("screen:"):
                debugScreen = String(route.dropFirst("screen:".count))
            case let route? where route.hasPrefix("coverpicker:"):
                debugCoverPickerId = String(route.dropFirst("coverpicker:".count))
            case let route? where route.hasPrefix("share:"):
                debugShareBookId = String(route.dropFirst("share:".count))
            default: break
            }
        }
        #endif
    }

    private var currentAvatarUrl: String? {
        if case .signedIn(let user) = auth.phase { return user.avatarUrl }
        return nil
    }
}

// ── Floating "liquid glass" chrome ──────────────────────────────────────
// The bars are detached glass pills (iOS 26 style): scroll content passes
// underneath and blurs through them. Both stay .safeAreaInset views so the
// hit-test geometry from the 2026-07-07 fixes is untouched — only the
// visuals changed (transparent inset area, glass capsules inside it).

/// A one-shot Library deep-link (see ChromeState.pendingLibrarySelection).
struct LibrarySelection {
    var group: String
    var filter: String
    var year: Int? = nil
}

/// The chrome hub. Holds the state the bars render from (current tab,
/// scroll-at-top) plus the actions the PER-SCREEN hit layers invoke — the
/// shell wires the closures once in onAppear. See PushedScreenChrome for
/// why the tap targets live inside the screens.
@MainActor
@Observable
final class ChromeState {
    var atTop = true
    var tab: AppTab = .home
    /// Web-path equivalent of the current screen ("/book/<slug>", "/library"…)
    /// — screens stamp it via .reportsPage(); the global report button files
    /// it as reported_issues.page_url, same as the web's GlobalReportButton.
    var currentPage = "/"
    /// One-shot library deep-link: profile stat pills set this + switch to
    /// the Library tab; LibraryView consumes it in onAppear ("tbr"/"activity"/
    /// "owned" + sub-filter key) and clears it. `year` narrows Finished/DNF
    /// to one completion year — the Home goal tile sends the current year,
    /// like the web card's /library?tab=activity&filter=completed&year=.
    var pendingLibrarySelection: LibrarySelection?
    /// One-shot: the home-screen widget's goal ring was tapped
    /// (tbra://goal). HomeView's goal card consumes this in onAppear, opens
    /// the edit sheet, and clears it.
    var pendingOpenGoalEditor = false
    // Wired by AppShell:
    var goHome: @MainActor () -> Void = {}
    var openSearch: @MainActor () -> Void = {}
    var openBell: @MainActor () -> Void = {}
    var openMenu: @MainActor () -> Void = {}
    var selectTab: @MainActor (AppTab) -> Void = { _ in }
    var reselectTab: @MainActor (AppTab) -> Void = { _ in }
}

/// Attach to a screen's root ScrollView so the shell knows whether it rests
/// at the top. onAppear re-reports on pop so a scrolled pushed page doesn't
/// leave a stale value behind.
struct TracksScrollAtTop: ViewModifier {
    @Environment(ChromeState.self) private var chrome: ChromeState?
    @State private var atTop = true
    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: Bool.self) { geo in
                // At rest contentOffset.y == -contentInsets.top, so the sum
                // is ~0 at the top and grows as the user scrolls down.
                geo.contentOffset.y + geo.contentInsets.top <= 2
            } action: { _, new in
                atTop = new
                chrome?.atTop = new
            }
            .onAppear { chrome?.atTop = atTop }
    }
}
extension View {
    func tracksScrollAtTop() -> some View { modifier(TracksScrollAtTop()) }

    /// Liquid-glass capsule chrome for the floating bars.
    @ViewBuilder func glassPill(backed: Bool = false) -> some View {
        if #available(iOS 26.0, *) {
            // `backed` tints the glass with the page colour so busy content
            // underneath (chart bars, covers) reads as a soft wash instead of
            // recognisable coloured blobs. Still real Liquid Glass.
            self.glassEffect(backed ? .regular.tint(Theme.bg.opacity(0.62)) : .regular, in: Capsule())
        } else {
            self
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().stroke(Theme.border.opacity(0.6), lineWidth: 0.5))
                .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
        }
    }
}

/// Full-screen book cover WITH shell chrome. Owns a cover-local ChromeState
/// so the PushedScreenChrome hit twins inside the book screen drive
/// dismiss-then-act closures instead of the (covered, unreachable) shell
/// sheets. Visible bar copies render here, display-only, exactly like the
/// shell's (see "chrome bars exist in TWO modes" below).
struct PresentedChromeCover<Content: View>: View {
    let barInsets: (top: CGFloat, bottom: CGFloat)
    var railWidth: CGFloat = 0
    var wide = false
    let unreadCount: Int
    let avatarUrl: String?
    let onGoHome: @MainActor () -> Void
    let onSearch: @MainActor () -> Void
    let onBell: @MainActor () -> Void
    let onMenu: @MainActor () -> Void
    let onSelectTab: @MainActor (AppTab) -> Void
    let content: Content

    @State private var coverChrome = ChromeState()

    var body: some View {
        NavigationStack {
            content
                // Root of the cover's stack, so appDestinations doesn't wrap
                // it — apply PushedScreenChrome directly: it reserves the bar
                // insets (back chevron + banner land BELOW the logo bar, not
                // behind it), provides the hit-layer twins, and gives the
                // left-edge back swipe (dismisses the cover at root).
                .modifier(PushedScreenChrome())
                .toolbar(.hidden, for: .navigationBar)
                .appDestinations()
        }
        .overlay(alignment: .topLeading) {
            TopBarLogo(visible: coverChrome.atTop, onTap: {})
                .allowsHitTesting(false)
        }
        .overlay(alignment: .topTrailing) {
            TopBarActions(unreadCount: unreadCount)
                .opacity(duoUtilityInRail(rail: railWidth, wide: wide) ? 0 : 1)
                .allowsHitTesting(false)
        }
        .overlay(alignment: .bottom) {
            if railWidth == 0 {
                BottomNav(tab: coverChrome.tab, avatarUrl: avatarUrl)
                    .allowsHitTesting(false)
            }
        }
        .overlay {
            if railWidth > 0 {
                SideColumnStack(width: railWidth, utility: .visual, tabs: .visual,
                                tab: coverChrome.tab, avatarUrl: avatarUrl,
                                unreadCount: unreadCount)
                .allowsHitTesting(false)
            }
        }
        .environment(\.shellBarInsets, barInsets)
        .environment(\.shellRailWidth, railWidth)
        .environment(\.shellWide, wide)
        .environment(\.showsShellChrome, true)
        .environment(coverChrome)
        // The shell's alert can't show over a cover, so each cover adds one.
        .readingStateErrorAlert()
        .onAppear {
            coverChrome.goHome = onGoHome
            coverChrome.openSearch = onSearch
            coverChrome.openBell = onBell
            coverChrome.openMenu = onMenu
            coverChrome.selectTab = onSelectTab
            coverChrome.reselectTab = onSelectTab
        }
    }
}

// ── The chrome bars exist in TWO modes ──────────────────────────────────
// Visual mode (the shell's overlays): draws the real pixels, never receives
// touches. Hit mode (hitLayerOnly, rendered inside every screen by
// PushedScreenChrome): identical geometry with CLEAR ink and no glass —
// invisible, but its buttons receive the taps. The split exists because
// shell-level overlays LOSE hit-testing to links scrolled under the pills
// on iOS 27, while overlays inside a screen reliably win (the floating
// back chevron proved it). Any layout change here MUST keep both modes
// geometry-identical — they are the same code path on purpose.

// ── Top-left wordmark — visible only while the page rests at its top;
// tapping it returns to the Home root. ──
struct TopBarLogo: View {
    var visible: Bool
    var hitLayerOnly = false
    var onTap: @MainActor () -> Void
    @Environment(\.shellRailWidth) private var rail

    var body: some View {
        // Wordmark: Space Grotesk, lime→blue→purple gradient (.logo-gradient),
        // on its own glass pill so it stays legible over vivid book heroes.
        // Pill metrics mirror TopBarActions (24pt content row + 11pt vertical)
        // so the two pills read as one bar. GEOMETRY RULE: paddings are shared
        // by both modes; only the ink/glass differ.
        Button(action: onTap) {
            Text("tbr*a")
                .font(Theme.logo(22))
                .foregroundStyle(hitLayerOnly ? hitLayerInk : AnyShapeStyle(Theme.logoGradient))
                .frame(height: 24)
                .contentShape(Rectangle())
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .modifier(GlassPillIf(enabled: !hitLayerOnly))
        .padding(.leading, 16)
        .padding(.top, 2 + duoTopGap(rail))
        .opacity(hitLayerOnly ? 1 : (visible ? 1 : 0))
        .offset(y: (hitLayerOnly || visible) ? 0 : -6)
        .allowsHitTesting(hitLayerOnly && visible)
        .animation(hitLayerOnly ? nil : .easeOut(duration: 0.18), value: visible)
    }
}

// ── Top-right floating glass bubble: search / bell / menu. Stateless —
// the shell owns the sheets and the notifications model. ──
struct TopBarActions: View {
    var hitLayerOnly = false
    var unreadCount = 0
    var onSearch: @MainActor () -> Void = {}
    var onBell: @MainActor () -> Void = {}
    var onMenu: @MainActor () -> Void = {}
    @Environment(\.shellRailWidth) private var rail

    var body: some View {
        HStack(spacing: 24) {
            iconButton("magnifyingglass", action: onSearch)
            iconButton("bell", action: onBell)
                .overlay(alignment: .topTrailing) {
                    if !hitLayerOnly {
                        Circle().fill(Theme.accent)
                            .frame(width: 8, height: 8)
                            .offset(x: 2, y: -2)
                            .opacity(unreadCount > 0 ? 1 : 0)
                    }
                }
            if hitLayerOnly {
                iconButton("line.3.horizontal", action: onMenu)
            } else {
                // Tour target: only the VISIBLE bar copy anchors (the invisible
                // hit-layer twins would fight over the preference key).
                iconButton("line.3.horizontal", action: onMenu)
                    .coachAnchor("tour-menu")
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 11)
        .modifier(GlassPillIf(enabled: !hitLayerOnly))
        .padding(.trailing, 16)
        .padding(.top, 2 + duoTopGap(rail))
        .padding(.bottom, 8)
    }

    private func iconButton(_ systemName: String, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 18, weight: .regular))
                // Fixed slot in BOTH modes so the twins stay aligned.
                .frame(width: 24, height: 24)
                .foregroundStyle(hitLayerOnly ? hitLayerInk : AnyShapeStyle(Theme.foreground.opacity(0.85)))
                .contentShape(Rectangle())
        }
    }
}

/// The hit layer's ink: invisible in production, red wash under
/// TBRA_DEBUG_TAPS=1 so the twins' positions can be verified on sight.
@MainActor let hitLayerInk: AnyShapeStyle =
    TapDebug.enabled ? AnyShapeStyle(.red.opacity(0.4)) : AnyShapeStyle(.clear)

/// glassPill in visual mode; a bare tappable capsule in hit mode.
struct GlassPillIf: ViewModifier {
    let enabled: Bool
    var backed = false
    func body(content: Content) -> some View {
        if enabled {
            content.glassPill(backed: backed)
        } else {
            content.contentShape(Capsule())
        }
    }
}

// ── Bottom nav — floating glass pill, five columns, lime home circle in
// the middle. Detached from the screen edges; content blurs through it.
// Same visual/hit split as the top bars (see the mode note above). ──
struct BottomNav: View {
    var hitLayerOnly = false
    var tab: AppTab
    var avatarUrl: String?
    var onSelect: @MainActor (AppTab) -> Void = { _ in }
    var onReselect: @MainActor (AppTab) -> Void = { _ in }
    /// Vertical rail for the iPhone Duo's side column (Profile at the top,
    /// Home anchoring the bottom).
    var vertical = false

    var body: some View {
        if vertical {
            // Top → bottom: Profile, Discover, Library, Stats, Home — Home
            // anchors the bottom, nearest the thumb (Rebekah, 2026-11-25).
            VStack(spacing: 4) {
                navItem(.profile, label: "Profile") { profileIcon }
                navItem(.discover, label: "Discover") { GemIcon().stroked() }
                navItem(.library, label: "Library") { LibraryIcon().stroked(lineWidth: 1.8) }
                navItem(.stats, label: "Stats") { StatsIcon().stroked() }
                homeButton
                    .padding(.top, 4)
            }
            .padding(.horizontal, 4)
            .padding(.vertical, 10)
            .frame(width: 66)
            .modifier(GlassPillIf(enabled: !hitLayerOnly, backed: DesignPreview.on))
        } else {
            HStack(spacing: 0) {
                navItem(.discover, label: "Discover") { GemIcon().stroked() }
                navItem(.library, label: "My Library") { LibraryIcon().stroked(lineWidth: 1.8) }
                homeButton
                navItem(.stats, label: "Stats") { StatsIcon().stroked() }
                navItem(.profile, label: "Profile") { profileIcon }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .modifier(GlassPillIf(enabled: !hitLayerOnly, backed: DesignPreview.on))
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 2)
        }
    }

    private func navItem<Icon: View>(_ target: AppTab, label: String, @ViewBuilder icon: () -> Icon) -> some View {
        let active = tab == target
        return Button {
            if tab == target { onReselect(target) } else { onSelect(target) }
        } label: {
            VStack(spacing: 2) {
                icon()
                    .frame(width: 22, height: 22)
                Text(label)
                    .font(Theme.body(10, .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            // Inactive items use strong foreground (not muted): the glass
            // pill floats over book covers and grey was illegible in light
            // mode. The bg-tinted glow separates the glyphs from busy art.
            .foregroundStyle(hitLayerOnly
                             ? hitLayerInk
                             : (active
                                ? AnyShapeStyle(DesignPreview.on ? Theme.accentText : Theme.neonPurple)
                                : AnyShapeStyle(Theme.foreground.opacity(0.78))))
            .shadow(color: hitLayerOnly ? .clear : Theme.bg.opacity(0.55), radius: 2.5)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
            // Refreshed (2026-11): lime marks where you are on EVERY tab —
            // a tinted lozenge here, the solid circle on Home — instead of
            // purple for four tabs and lime for one.
            .background {
                if DesignPreview.on && active && !hitLayerOnly {
                    Capsule().fill(Theme.accent.opacity(0.24)).padding(.horizontal, 3)
                }
            }
            .contentShape(Rectangle())
        }
    }

    // Standout Home button in the center of the pill — lime circle when
    // active, surface-alt when not.
    private var homeButton: some View {
        let active = tab == .home
        return Button {
            if tab == .home { onReselect(.home) } else { onSelect(.home) }
        } label: {
            ZStack {
                if !hitLayerOnly {
                    Circle()
                        .fill(active ? AnyShapeStyle(Theme.accent) : AnyShapeStyle(Theme.surfaceAlt))
                    Circle()
                        .stroke(Theme.border, lineWidth: active ? 0 : 1)
                    HomeIcon()
                        .stroked()
                        .frame(width: 24, height: 24)
                        .foregroundStyle(active ? Theme.onAccent : Theme.muted)
                }
            }
            .frame(width: 50, height: 50)
            .shadow(color: hitLayerOnly ? .clear : (active ? Theme.accent.opacity(0.35) : .black.opacity(0.2)),
                    radius: 8, y: 2)
            .contentShape(Circle())
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var profileIcon: some View {
        // Avatar paths come back relative (/uploads/...) — resolve against
        // the API host. The hit layer skips the image (geometry via frame).
        if hitLayerOnly {
            Color.clear.frame(width: 22, height: 22)
        } else if let avatarUrl,
           let url = avatarUrl.hasPrefix("/")
               ? URL(string: avatarUrl, relativeTo: APIClient.baseURL)
               : URL(string: avatarUrl) {
            CachedCoverImage(url: url) { Theme.surfaceAlt }
            .frame(width: 22, height: 22)
            .clipShape(Circle())
            .overlay(Circle().stroke(tab == .profile
                                     ? (DesignPreview.on ? Theme.accentDark : Theme.neonPurple)
                                     : Theme.border,
                                     lineWidth: tab == .profile ? 2 : 1))
        } else {
            PersonIcon().stroked().frame(width: 22, height: 22)
        }
    }
}

// TOMBSTONE — TapScaleButtonStyle (the web's .tap-scale press feedback)
// was deleted on purpose. On iOS 27, a ButtonStyle that scaleEffects on
// configuration.isPressed makes button ACTIVATION land on a sibling when
// applied to runs of card/cell buttons (Up Next grid opened the book one
// row down; bisect-verified, with and without the .animation line).
// Do NOT reintroduce a pressed-scale ButtonStyle for card grids/rails.

// ── Placeholder for tabs whose /api/v1 endpoints don't exist yet ──
/// The iPhone Duo's right-hand column, top to bottom: search / bell / menu,
/// the tab rail (Home anchoring its bottom), then back at the very bottom —
/// navigation where the right thumb rests (Rebekah, 2026-11-25).
/// Bottom-aligned so it clears the clock + camera.
///
/// THREE copies render this same stack and each shows only its own part, so
/// their geometry is identical by construction (the hit-layer rule):
///  - shell (visual):       back reserved, utility + tabs drawn
///  - PushedScreenChrome:   back reserved, utility + tabs as invisible hits
///  - FloatingBackButton:   back live (drawn + tappable), the rest reserved
/// The back slot is ALWAYS reserved, so tab roots (no back) don't shift.
struct SideColumnStack: View {
    enum Part { case visual, hit, reserve }
    let width: CGFloat
    var back: Part = .reserve
    var utility: Part = .reserve
    var tabs: Part = .reserve
    var tab: AppTab = .home
    var avatarUrl: String? = nil
    var unreadCount = 0
    var onBack: @MainActor () -> Void = {}
    var onSearch: @MainActor () -> Void = {}
    var onBell: @MainActor () -> Void = {}
    var onMenu: @MainActor () -> Void = {}
    var onSelect: @MainActor (AppTab) -> Void = { _ in }
    var onReselect: @MainActor (AppTab) -> Void = { _ in }
    @Environment(\.shellWide) private var wide

    var body: some View {
        VStack(spacing: 22) {
            // Closed (narrow) screen: search / bell / menu stay in the top
            // bar — up here they ran into the clock and Wi-Fi (2026-11-27).
            if duoUtilityInRail(rail: width, wide: wide) { utilityPill }
            tabRail
            backSlot
        }
        // Centred on iOS's clock / Wi-Fi column, which sits 6pt left of the
        // inset's middle (measured on the Duo, open and closed).
        .frame(width: width - 2 * duoColumnNudge)
        .padding(.trailing, 2 * duoColumnNudge)
        .padding(.bottom, 16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
        .ignoresSafeArea()
    }

    @ViewBuilder private var backSlot: some View {
        let chevron = Image(systemName: "chevron.left")
            .font(.system(size: 16, weight: .semibold))
            .foregroundStyle(Theme.foreground.opacity(0.9))
            .chromeCircle()
        switch back {
        case .visual, .hit:
            Button(action: onBack) { chevron }
                .accessibilityLabel("Back")
        case .reserve:
            chevron.hidden()
        }
    }

    @ViewBuilder private var utilityPill: some View {
        let pill = SideUtilityPill(hitLayerOnly: utility == .hit, unreadCount: unreadCount,
                                   onSearch: onSearch, onBell: onBell, onMenu: onMenu)
        if utility == .reserve { pill.hidden() } else { pill }
    }

    @ViewBuilder private var tabRail: some View {
        let rail = BottomNav(hitLayerOnly: tabs == .hit, tab: tab, avatarUrl: avatarUrl,
                             onSelect: onSelect, onReselect: onReselect, vertical: true)
        if tabs == .reserve { rail.hidden() } else { rail }
    }
}

/// Search / bell / menu as a vertical glass pill (the Duo's version of
/// TopBarActions). Same two-mode rule: identical geometry, clear ink + no
/// glass in hit mode.
struct SideUtilityPill: View {
    var hitLayerOnly = false
    var unreadCount = 0
    var onSearch: @MainActor () -> Void = {}
    var onBell: @MainActor () -> Void = {}
    var onMenu: @MainActor () -> Void = {}

    var body: some View {
        VStack(spacing: 6) {
            icon("magnifyingglass", "Search", action: onSearch)
            icon("bell", "Notifications", action: onBell)
                .overlay(alignment: .topTrailing) {
                    if !hitLayerOnly {
                        Circle().fill(Theme.accent)
                            .frame(width: 8, height: 8)
                            .offset(x: -8, y: 8)
                            .opacity(unreadCount > 0 ? 1 : 0)
                    }
                }
            icon("line.3.horizontal", "Menu", action: onMenu)
        }
        .padding(.vertical, 6)
        .frame(width: 66)
        .modifier(GlassPillIf(enabled: !hitLayerOnly, backed: DesignPreview.on))
    }

    private func icon(_ name: String, _ label: String, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: name)
                .font(.system(size: 18, weight: .regular))
                .frame(width: 44, height: 40)
                .foregroundStyle(hitLayerOnly ? hitLayerInk : AnyShapeStyle(Theme.foreground.opacity(0.85)))
                .contentShape(Rectangle())
        }
        .accessibilityLabel(label)
    }
}

/// Places the vertical tab rail in the screen's side column (iPhone Duo,
/// 2026-11-25). The column is the window's trailing safe-area inset, where
/// iOS keeps the clock and camera at the top; the rail is centred below them.
/// Used by BOTH chrome modes (shell visuals and the per-screen hit layer):
/// it ignores every safe area so both copies resolve to the full window and
/// land on identical pixels, whatever insets their parents add.
struct SideRailSlot<Rail: View>: View {
    let width: CGFloat
    @ViewBuilder var rail: Rail

    var body: some View {
        rail
            .frame(width: width)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
            .ignoresSafeArea()
    }
}

/// Extra space above the logo + top-right pills on the iPhone Duo. Its
/// status bar lives in the side column, so iOS reserves nothing at the top
/// and the pills sat flush against the edge; on a regular iPhone they sit
/// below the status bar. Shared by both chrome modes so the twins align.
func duoTopGap(_ railWidth: CGFloat) -> CGFloat { railWidth > 0 ? 16 : 0 }

/// iOS draws the Duo's clock and Wi-Fi 6pt left of the side column's middle;
/// the rail shifts by this much so the three line up on one axis.
let duoColumnNudge: CGFloat = 6

/// Search / bell / menu live in the side column only on the OPEN Duo. On the
/// closed (narrow) screen the column's top holds the clock and Wi-Fi, so the
/// pill stays in the top bar like on a regular iPhone (Rebekah, 2026-11-27).
/// Every chrome copy (visual + hit twins) must use this same test.
func duoUtilityInRail(rail: CGFloat, wide: Bool) -> Bool { rail > 0 && wide }

/// Duo wide layouts: the top-right pill moved into the side column, so the
/// RIGHT-hand column of a two-column page can start level with the logo
/// pill instead of below the (now empty) bar strip (Rebekah, 2026-11-25).
/// Apply as negative top padding on that column only.
func duoRightColumnLift(barTop: CGFloat, rail: CGFloat) -> CGFloat {
    rail > 0 ? max(0, barTop - (2 + duoTopGap(rail))) : 0
}

/// A side column wide enough for the rail: the iPhone Duo keeps its status
/// bar and camera in a column along the right edge (closed AND open). Regular
/// iPhones in portrait have no trailing inset, so they keep the bottom bar.
@MainActor func shellRailWidth(forTrailingInset inset: CGFloat) -> CGFloat {
    inset >= 60 ? inset : 0
}

struct PlaceholderScreen: View {
    let title: String
    var body: some View {
        VStack(spacing: 10) {
            Text(title)
                .font(Theme.heading(24, .bold))
                .foregroundStyle(Theme.foreground)
            Text("Coming to the native app soon")
                .font(Theme.body(14))
                .foregroundStyle(Theme.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// ── The bottom-nav icons, ported 1:1 from the site's inline SVGs ──
// (24×24 viewBox, stroke-based, round caps/joins.)

extension Shape {
    func stroked(lineWidth: CGFloat = 2) -> some View {
        self.stroke(style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round))
            .aspectRatio(1, contentMode: .fit)
    }
}

/// Gem / diamond (Discover).
struct GemIcon: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        var p = Path()
        // M6 3h12l4 6-10 13L2 9z
        p.move(to: CGPoint(x: 6 * s, y: 3 * s))
        p.addLine(to: CGPoint(x: 18 * s, y: 3 * s))
        p.addLine(to: CGPoint(x: 22 * s, y: 9 * s))
        p.addLine(to: CGPoint(x: 12 * s, y: 22 * s))
        p.addLine(to: CGPoint(x: 2 * s, y: 9 * s))
        p.closeSubpath()
        // M2 9h20
        p.move(to: CGPoint(x: 2 * s, y: 9 * s))
        p.addLine(to: CGPoint(x: 22 * s, y: 9 * s))
        // M10 3l-2 6 4 13 4-13-2-6
        p.move(to: CGPoint(x: 10 * s, y: 3 * s))
        p.addLine(to: CGPoint(x: 8 * s, y: 9 * s))
        p.addLine(to: CGPoint(x: 12 * s, y: 22 * s))
        p.addLine(to: CGPoint(x: 16 * s, y: 9 * s))
        p.addLine(to: CGPoint(x: 14 * s, y: 3 * s))
        return p
    }
}

/// Bookcase grid (My Library).
struct LibraryIcon: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        var p = Path()
        p.addRoundedRect(in: CGRect(x: 3 * s, y: 2 * s, width: 18 * s, height: 20 * s),
                         cornerSize: CGSize(width: 1 * s, height: 1 * s))
        for (x1, y1, x2, y2): (CGFloat, CGFloat, CGFloat, CGFloat) in [
            (3, 8, 21, 8), (3, 14, 21, 14),                 // shelves
            (7, 3, 7, 7), (10, 4, 10, 7), (13, 3, 13, 7),   // top row books
            (8, 9, 8, 13), (11, 10, 11, 13), (15, 9, 15, 13),
            (7, 15, 7, 21), (12, 16, 12, 21), (16, 15, 16, 21),
        ] {
            p.move(to: CGPoint(x: x1 * s, y: y1 * s))
            p.addLine(to: CGPoint(x: x2 * s, y: y2 * s))
        }
        return p
    }
}

/// House (Home).
struct HomeIcon: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        var p = Path()
        // M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z
        p.move(to: CGPoint(x: 3 * s, y: 9 * s))
        p.addLine(to: CGPoint(x: 12 * s, y: 2 * s))
        p.addLine(to: CGPoint(x: 21 * s, y: 9 * s))
        p.addLine(to: CGPoint(x: 21 * s, y: 20 * s))
        p.addQuadCurve(to: CGPoint(x: 19 * s, y: 22 * s), control: CGPoint(x: 21 * s, y: 22 * s))
        p.addLine(to: CGPoint(x: 5 * s, y: 22 * s))
        p.addQuadCurve(to: CGPoint(x: 3 * s, y: 20 * s), control: CGPoint(x: 3 * s, y: 22 * s))
        p.closeSubpath()
        // door: polyline 9 22 9 12 15 12 15 22
        p.move(to: CGPoint(x: 9 * s, y: 22 * s))
        p.addLine(to: CGPoint(x: 9 * s, y: 12 * s))
        p.addLine(to: CGPoint(x: 15 * s, y: 12 * s))
        p.addLine(to: CGPoint(x: 15 * s, y: 22 * s))
        return p
    }
}

/// Bar chart (Stats).
struct StatsIcon: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        var p = Path()
        for (x, y1, y2): (CGFloat, CGFloat, CGFloat) in [(18, 20, 10), (12, 20, 4), (6, 20, 14)] {
            p.move(to: CGPoint(x: x * s, y: y1 * s))
            p.addLine(to: CGPoint(x: x * s, y: y2 * s))
        }
        return p
    }
}

/// Person (Profile fallback when no avatar).
struct PersonIcon: Shape {
    func path(in rect: CGRect) -> Path {
        let s = rect.width / 24
        var p = Path()
        // M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2
        p.move(to: CGPoint(x: 20 * s, y: 21 * s))
        p.addLine(to: CGPoint(x: 20 * s, y: 19 * s))
        p.addQuadCurve(to: CGPoint(x: 16 * s, y: 15 * s), control: CGPoint(x: 20 * s, y: 15 * s))
        p.addLine(to: CGPoint(x: 8 * s, y: 15 * s))
        p.addQuadCurve(to: CGPoint(x: 4 * s, y: 19 * s), control: CGPoint(x: 4 * s, y: 15 * s))
        p.addLine(to: CGPoint(x: 4 * s, y: 21 * s))
        p.addEllipse(in: CGRect(x: 8 * s, y: 3 * s, width: 8 * s, height: 8 * s))
        return p
    }
}

// (Up Next's ≡ drag handle was removed 2026-07-11 — reorder is now the
// iOS-home-screen wiggle mode: 1s long-press, whole-card drag, Done.)

// ── Guided tour (coach marks) ────────────────────────────────────────────
// Spotlight walkthroughs: dim the screen, cut a hole around a real control,
// explain it, and force Next/Done stepping. Each tour runs ONCE per install
// (AppStorage "tour-<key>"). Mark targets with .coachAnchor("id"); attach
// .guidedTour("key", steps:) to the screen root. onStep lets a screen
// scroll a below-the-fold target into view before the spotlight lands.

struct CoachStep: Identifiable {
    let id: String      // matches a .coachAnchor id
    let title: String
    let text: String
}

struct CoachAnchorKey: PreferenceKey {
    static let defaultValue: [String: Anchor<CGRect>] = [:]
    static func reduce(value: inout [String: Anchor<CGRect>], nextValue: () -> [String: Anchor<CGRect>]) {
        value.merge(nextValue()) { $1 }
    }
}

/// Equatable twin of CoachAnchorKey (Anchor isn't Equatable, so the tour
/// watches THIS to know when its first target has actually rendered —
/// activating on a fixed delay spotlighted thin air while screens loaded).
struct CoachAnchorIdsKey: PreferenceKey {
    static let defaultValue: Set<String> = []
    static func reduce(value: inout Set<String>, nextValue: () -> Set<String>) {
        value.formUnion(nextValue())
    }
}

extension View {
    /// Tag a control as a tour target.
    func coachAnchor(_ id: String) -> some View {
        anchorPreference(key: CoachAnchorKey.self, value: .bounds) { [id: $0] }
            .preference(key: CoachAnchorIdsKey.self, value: [id])
    }

    /// Attach to a screen root. Presents the steps once per install.
    /// ctaLabel/onCTA turn the LAST step's primary button into a call to
    /// action (e.g. "Go to Settings") that finishes the tour, then acts.
    func guidedTour(_ tourKey: String, steps: [CoachStep],
                    onStep: ((CoachStep) -> Void)? = nil,
                    ctaLabel: String? = nil,
                    onCTA: (() -> Void)? = nil) -> some View {
        modifier(GuidedTourModifier(tourKey: tourKey, steps: steps, onStep: onStep,
                                    ctaLabel: ctaLabel, onCTA: onCTA))
    }
}

private struct GuidedTourModifier: ViewModifier {
    let steps: [CoachStep]
    var onStep: ((CoachStep) -> Void)?
    var ctaLabel: String?
    var onCTA: (() -> Void)?
    @AppStorage private var done: Bool
    @State private var active = false
    @State private var started = false
    @State private var index = 0
    @State private var appeared = false
    @State private var availableIds: Set<String> = []

    init(tourKey: String, steps: [CoachStep], onStep: ((CoachStep) -> Void)?,
         ctaLabel: String? = nil, onCTA: (() -> Void)? = nil) {
        self.steps = steps
        self.onStep = onStep
        self.ctaLabel = ctaLabel
        self.onCTA = onCTA
        _done = AppStorage(wrappedValue: false, "tour-\(tourKey)")
    }

    func body(content: Content) -> some View {
        content
            .onPreferenceChange(CoachAnchorIdsKey.self) { ids in
                availableIds = ids
                tryStart()
            }
            .overlayPreferenceValue(CoachAnchorKey.self) { anchors in
                if active, index < steps.count {
                    GeometryReader { geo in
                        CoachOverlay(
                            step: steps[index], number: index + 1, total: steps.count,
                            target: anchors[steps[index].id].map { geo[$0] },
                            primaryLabel: index == steps.count - 1 ? ctaLabel : nil,
                            onNext: advance, onSkip: finish
                        )
                    }
                    .ignoresSafeArea()
                    .transition(.opacity)
                }
            }
            .onAppear {
                #if DEBUG && targetEnvironment(simulator)
                // Headless verification: force tours despite the once-flag.
                if ProcessInfo.processInfo.environment["TBRA_DEBUG_TOUR"] != nil { done = false }
                // Store screenshots: a fresh simulator has seen no tours, and a
                // coach mark over the screen is not what the listing should show.
                if ProcessInfo.processInfo.environment["TBRA_DEBUG_NO_TOURS"] != nil { done = true }
                #endif
                appeared = true
                tryStart()
            }
    }

    /// Fires once the screen has appeared AND the first target has rendered
    /// (data-loading screens publish their anchors late).
    private func tryStart() {
        var startIndex = 0
        #if DEBUG && targetEnvironment(simulator)
        // Headless verification of later steps.
        if let s = ProcessInfo.processInfo.environment["TBRA_DEBUG_TOUR_STEP"],
           let n = Int(s), n < steps.count { startIndex = n }
        #endif
        guard appeared, !done, !started, availableIds.contains(steps[startIndex].id) else { return }
        started = true  // reserve immediately so a second preference tick can't double-fire
        index = startIndex
        onStep?(steps[startIndex])
        // Overlay fades in after the settle/scroll beat.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
            withAnimation(.easeInOut(duration: 0.25)) { active = true }
        }
    }

    private func advance() {
        if index + 1 < steps.count {
            onStep?(steps[index + 1])
            withAnimation(.easeInOut(duration: 0.25)) { index += 1 }
        } else {
            // Last step's primary button: finish, then run the CTA (if any).
            // Skip never triggers the CTA.
            finish()
            onCTA?()
        }
    }

    private func finish() {
        withAnimation(.easeInOut(duration: 0.2)) { active = false }
        done = true
    }
}

/// Fullscreen dim with an even-odd cutout over the target.
private struct CoachCutout: Shape {
    let target: CGRect?
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.addRect(rect)
        if let t = target {
            p.addRoundedRect(in: t, cornerSize: CGSize(width: 12, height: 12))
        }
        return p
    }
}

private struct CoachOverlay: View {
    let step: CoachStep
    let number: Int
    let total: Int
    let target: CGRect?   // nil → centered card, no spotlight
    var primaryLabel: String? = nil
    let onNext: () -> Void
    let onSkip: () -> Void

    var body: some View {
        GeometryReader { geo in
            // Clamp oversized targets (e.g. the whole What's Inside grid) to
            // their top 40% so the caption card always has room and stays
            // readable; drop targets that are (still) fully off-screen so we
            // show a centered card instead of invisible UI.
            let padded: CGRect? = {
                guard var t = target?.insetBy(dx: -8, dy: -8) else { return nil }
                // TALL content blocks that scroll under the status bar / back
                // chevron get their ring top clamped below that zone. Small
                // targets (toolbar icons) legitimately live up there — leave
                // their ring alone.
                if t.height > 120 && t.minY < 118 {
                    let cut = 118 - t.minY
                    t = CGRect(x: t.minX, y: 118, width: t.width, height: max(t.height - cut, 44))
                }
                let maxH = geo.size.height * 0.40
                if t.height > maxH {
                    t = CGRect(x: t.minX, y: t.minY, width: t.width, height: maxH)
                }
                // Trim (don't drop) rings that spill past the bottom edge.
                if t.maxY > geo.size.height - 8 {
                    t = CGRect(x: t.minX, y: t.minY, width: t.width,
                               height: max(geo.size.height - 8 - t.minY, 44))
                }
                if t.maxY < 60 || t.minY > geo.size.height - 70 { return nil }
                return t
            }()
            ZStack {
                CoachCutout(target: padded)
                    .fill(Color.black.opacity(0.72), style: FillStyle(eoFill: true))
                    // Swallow ALL taps (including inside the cutout) — the
                    // tour is deliberately modal; Next/Skip are the only exits.
                    .contentShape(Rectangle())
                    .onTapGesture {}
                if let t = padded {
                    RoundedRectangle(cornerRadius: 12)
                        .stroke(Theme.accent, lineWidth: 2)
                        .frame(width: t.width, height: t.height)
                        .position(x: t.midX, y: t.midY)
                }
                card(in: geo.size, target: padded)
            }
        }
    }

    private func card(in size: CGSize, target: CGRect?) -> some View {
        let cardWidth = min(size.width - 48, 340)
        let below = (target?.midY ?? 0) < size.height * 0.5
        let cardY: CGFloat = {
            guard let t = target else { return size.height / 2 }
            let raw = below ? t.maxY + 16 : t.minY - 16
            // Never let the card ride under the status bar or bottom edge.
            return min(max(raw, 110), size.height - 130)
        }()
        let arrowX: CGFloat = {
            guard let t = target else { return size.width / 2 }
            return min(max(t.midX, 44), size.width - 44)
        }()

        return VStack(spacing: 0) {
            if target != nil && below { arrow(pointingUp: true, at: arrowX, cardWidth: cardWidth, screen: size) }
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text(step.title)
                        .font(Theme.heading(17, .bold))
                        .foregroundStyle(Theme.foreground)
                    Spacer()
                    Text("\(number) of \(total)")
                        .font(Theme.body(12, .medium))
                        .foregroundStyle(Theme.muted)
                }
                Text(step.text)
                    .font(Theme.body(14))
                    .foregroundStyle(Theme.muted)
                    .lineSpacing(2)
                    .fixedSize(horizontal: false, vertical: true)
                HStack {
                    Button("Skip tour", action: onSkip)
                        .font(Theme.body(13, .medium))
                        .foregroundStyle(Theme.muted)
                    Spacer()
                    Button(action: onNext) {
                        Text(primaryLabel ?? (number == total ? "Done" : "Next"))
                            .font(Theme.body(14, .semibold))
                            .foregroundStyle(.black)
                            .padding(.horizontal, 18)
                            .padding(.vertical, 8)
                            .background(Theme.accent, in: Capsule())
                    }
                }
                .padding(.top, 4)
            }
            .padding(16)
            .frame(width: cardWidth)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.border, lineWidth: 1))
            .shadow(color: .black.opacity(0.4), radius: 18, y: 6)
            if target != nil && !below { arrow(pointingUp: false, at: arrowX, cardWidth: cardWidth, screen: size) }
        }
        .position(x: size.width / 2, y: cardY + (below ? cardHalfGuess : -cardHalfGuess))
    }

    // The card centers on .position; a fixed half-height estimate keeps the
    // math simple and looks right for 2-4 line captions.
    private var cardHalfGuess: CGFloat { 78 }

    private func arrow(pointingUp: Bool, at x: CGFloat, cardWidth: CGFloat, screen: CGSize) -> some View {
        Triangle(pointingUp: pointingUp)
            .fill(Theme.surface)
            .frame(width: 18, height: 9)
            .offset(x: x - screen.width / 2)
    }
}

private struct Triangle: Shape {
    let pointingUp: Bool
    func path(in rect: CGRect) -> Path {
        var p = Path()
        if pointingUp {
            p.move(to: CGPoint(x: rect.midX, y: rect.minY))
            p.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
            p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        } else {
            p.move(to: CGPoint(x: rect.midX, y: rect.maxY))
            p.addLine(to: CGPoint(x: rect.minX, y: rect.minY))
            p.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        }
        p.closeSubpath()
        return p
    }
}
