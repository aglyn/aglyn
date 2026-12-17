// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynScreens
import AglynUI
import SwiftUI

/// The signed-in "Aglyn" shell (AGL-3945, the native navigation redesign): one scope at a time. On the Mac and iPad, the
/// workspace rail, the scope's sidebar from the nav manifest, and the detail; on iPhone, a top bar with the scope chip
/// and a tab bar (Home, the site's busiest area, Inbox, Menu), Menu holding the same grouped list.
struct MainShell: View {
  @Environment(AppModel.self) private var model
  @Bindable var navigation: ShellNavigation
  /// What this window opens on: a tab opened from another (⌘T, a ⌘-clicked link), or a reopened one.
  var seed: ShellSeed? = nil
  #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
  #endif
  @State private var seeded = false

  var body: some View {
    Group {
      #if os(iOS)
        if sizeClass == .compact {
          ShellFrame(navigation: navigation, compact: true) { PhoneShell(navigation: navigation) }
        } else {
          ShellTabs(first: navigation)
        }
      #else
        ShellTabs(first: navigation)
      #endif
    }
    .task(id: "\(model.workspace?.org?.id ?? ""):\(model.workspace?.org?.role ?? ""):\(model.workspace?.site?.id ?? ""):\(model.auth?.user?.uid ?? ""):\(model.orgAccess.memberRoleID ?? "")") {
      model.orgAccess.follow(
        reader: model.reader, api: model.api, orgID: model.workspace?.org?.id, uid: model.auth?.user?.uid,
        hostID: model.workspace?.site?.id, orgRole: model.workspace?.org?.role)
    }
    .task(id: model.workspace?.ready == true) {
      guard !seeded, let seed, model.workspace?.ready == true else { return }
      seeded = true
      navigation.apply(seed, model: model)
    }
  }
}

/// The Mac's and iPad's window (Figma Mac/Titlebar 12:910): two rows of chrome drawn here, not by the system: the tab
/// strip (the window's buttons, the tabs, "+") and the toolbar (the rail toggle, history, the search centered on the
/// window, the bell, Help and AI); then the shell of the tab in front.
struct ShellTabs: View {
  @Environment(AppModel.self) private var model
  @State private var strip: TabStrip

  init(first: ShellNavigation) {
    _strip = State(initialValue: TabStrip(first: first))
  }

  var body: some View {
    let current = strip.current
    VStack(spacing: 0) {
      ShellChrome(strip: strip).environment(current).zIndex(1)
      // Every open tab stays alive, only the one in front shown and touchable, so each keeps its own path, selection,
      // scroll and unsaved fields while another is in front.
      // Another tab in front, a new one or one closed, cross-fades (AGL-4009).
      ZStack {
        ForEach(strip.tabs, id: \.tabID) { tab in
          let front = tab === current
          ShellFrame(navigation: tab, compact: false) { WideShell(navigation: tab) }
            .environment(tab)
            .opacity(front ? 1 : 0)
            .allowsHitTesting(front)
            .accessibilityHidden(!front)
            .zIndex(front ? 1 : 0)
            .transition(.opacity)
        }
      }
      .animation(AglynShellMotion.swap, value: current.tabID)
      .focusedSceneValue(\.shellNavigation, current)
      // A link from outside opens in the tab in front (`linkTarget`). Set on the strip the window keeps: `init` runs on
      // every redraw, and a strip made there is thrown away.
      .onAppear { [strip] in strip.tabs.first?.tabInFront = { [weak strip] in strip?.current } }
    }
    // The search's dropdown, under the title bar's field and over everything else (P3).
    .modifier(OneBoxOverlay(navigation: current))
    .focusedSceneValue(\.shellTabs, strip)
    // The tab in front keeps the workspace and site it stands in as its own, so the others never follow it.
    .onChange(of: model.workspace?.effective) { _, pick in
      // A tab back in front reads live once its own workspace and site are back; until then it keeps its own.
      if strip.current.frozenContext != nil { strip.settle(model: model) }
      if strip.current.frozenContext == nil, let pick { strip.current.remember(orgID: pick.orgID, hostID: pick.hostID) }
    }
    .onChange(of: model.workspace?.site?.id) { strip.settle(model: model) }
    #if os(macOS)
      .background(
        WindowReader { window in
          MacWindowControls.attach(window)
          MacWindowFocus.attach(window, strip: strip, model: model)
          // A link from outside the app opens as a new tab of the window in front (AGL-4059).
          MacLinkWindows.shared.register(window, strip: strip, model: model)
        })
      // The chrome reaches the window's top edge; the window's own buttons sit in the tab strip. The window has no
      // system toolbar: a screen's actions are in its head, so nothing draws over the chrome.
      .ignoresSafeArea(.container, edges: .top)
      .toolbar(.hidden, for: .windowToolbar)
    #endif
    .onAppear {
      for tab in strip.tabs { tab.openTab = { [weak strip, model] seed in strip?.open(seed, model: model) } }
    }
    .onChange(of: strip.tabs.count) {
      for tab in strip.tabs where tab.openTab == nil {
        tab.openTab = { [weak strip, model] seed in strip?.open(seed, model: model) }
      }
    }
  }
}

/// The two rows of window chrome.
struct ShellChrome: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation
  #if os(macOS)
    @Environment(\.openWindow) private var openWindow
  #endif
  @Bindable var strip: TabStrip
  @State private var unreadFeed = NotificationFeed()
  #if os(macOS)
    /// The window this chrome draws, and whether it is full screen: there its own buttons are gone, and so is the room
    /// the tab row keeps for them (P1).
    @State private var window: NSWindow?
    @State private var fullScreen = false
  #endif

  #if os(macOS)
    static let tabRow: CGFloat = 34
    static let toolRow: CGFloat = 44
  #else
    static let tabRow: CGFloat = 40
    static let toolRow: CGFloat = 48
  #endif

  /// The room at the tab row's leading edge for the window's close, minimize and zoom buttons.
  private var windowButtonsRoom: CGFloat {
    #if os(macOS)
      fullScreen ? 0 : AglynShellMetrics.trafficLights
    #else
      AglynShellMetrics.trafficLights
    #endif
  }

  var body: some View {
    @Bindable var navigation = navigation
    let unread = unreadFeed.rows?.filter { !$0.read }.count ?? 0
    VStack(spacing: 0) {
      // The tab strip: the window's buttons, the tabs (each as wide as its title, to a cap), "+".
      HStack(spacing: 4) {
        Color.clear.frame(width: windowButtonsRoom, height: 1)
        ForEach(Array(strip.tabs.enumerated()), id: \.offset) { index, tab in
          if index == 0 {
            // The pinned Home tab is the brand's mark alone (Figma Titlebar/Home tab 117:16049).
            HomeMarkTab(selected: index == strip.selected) { strip.select(index, model: model) }
              .accessibilityIdentifier("tab-0")
          } else {
          let parts = tabTitleParts(tab, model: model)
          ChromeTab(
            owner: parts.owner, place: parts.place, systemImage: tabIcon(tab, model: model),
            selected: index == strip.selected, closable: index > 0
          ) {
            strip.select(index, model: model)
          } close: {
            strip.close(index, model: model, closedTabs: model.closedTabs)
          }
          .accessibilityIdentifier("tab-\(index)")
          #if os(macOS)
            // Over a tab the window does not move with the pointer, so a drag takes the tab, not the window (the tab
            // row's empty space still moves it).
            .onHover { inside in window?.isMovable = !inside }
            // Dragged down out of the strip, a tab becomes a window of its own.
            .gesture(
              DragGesture(minimumDistance: 12).onEnded { drag in
                guard drag.translation.height > Self.tabRow, let seed = strip.detach(index, model: model) else { return }
                openWindow(id: "main", value: seed)
              })
          #endif
          }
        }
        Button {
          strip.open(strip.current.seed(model: model), model: model)
        } label: {
          AglynBarSymbol(systemImage: "plus")
        }
        .buttonStyle(.plain)
        .help("New tab (⌘T)")
        .accessibilityLabel("New tab")
        .accessibilityIdentifier("tab-new")
        Spacer(minLength: 0)
      }
      .padding(.horizontal, 8)
      .frame(height: Self.tabRow)
      .contentShape(Rectangle())
      #if os(macOS)
        // Double-clicking the tab row zooms the window, as a title bar does.
        .onTapGesture(count: 2) { NSApp.keyWindow?.performZoom(nil) }
        .background(
          WindowReader { found in
            guard window !== found else { return }
            window = found
            fullScreen = found.styleMask.contains(.fullScreen)
          })
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.willEnterFullScreenNotification)) { note in
          if note.object as? NSWindow === window { fullScreen = true }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.willExitFullScreenNotification)) { note in
          if note.object as? NSWindow === window { fullScreen = false }
        }
      #endif
      .overlay(alignment: .bottom) { Rectangle().fill(AglynColor.divider).frame(height: 1) }
      // The toolbar: the rail toggle and history on the left, the bell, Help and AI on the right, and the one search
      // centered on the window.
      ZStack {
        HStack(spacing: 2) {
          TitleBarButton(
            navigation.railHidden ? "Show workspace switcher" : "Hide workspace switcher", systemImage: "sidebar.left",
            identifier: "titlebar-rail"
          ) {
            withAnimation(.easeOut(duration: 0.2)) { navigation.railHidden.toggle() }
          }
          // Over the Besigner, Back presses the editor's own back control (AGL-4056).
          TitleBarButton("Back", systemImage: "arrow.left", identifier: "titlebar-back") { navigation.back() }
            .disabled(!navigation.canGoBackOrLeave)
          TitleBarButton("Forward", systemImage: "arrow.right", identifier: "titlebar-forward") { navigation.goForward() }
            .disabled(!navigation.canGoForward)
          RecentPlacesMenu()
          Spacer(minLength: 0)
          AglynOfflineIndicator(online: model.network.online, detail: NetworkStatus.detail)
          TitleBarButton(
            unread > 0 ? "Notifications, \(unread) unread" : "Notifications", systemImage: unread > 0 ? "bell.badge" : "bell",
            identifier: "titlebar-bell"
          ) { navigation.showNotifications.toggle() }
          .popover(isPresented: $navigation.showNotifications, arrowEdge: .bottom) {
            NotificationsPopover().environment(model).environment(navigation)
          }
          HelpMenuButton()
          // Not over the Besigner: the editor's own Assist is the canvas-aware one (AGL-4057).
          if AssistSlot.available(model), !navigation.besignerOnScreen {
            TitleBarButton("\(model.brandName) AI", systemImage: "sparkles", identifier: "titlebar-ai") {
              navigation.showAssist.toggle()
            }
            .keyboardShortcut("i", modifiers: [.command, .option])
          }
        }
        TitleBarSearch()
      }
      .padding(.horizontal, 12)
      .frame(height: Self.toolRow)
      // The hairline sits under the toolbar row, not inside it: Figma's Mac/Titlebar 12:910 is 34 + 44 + 1 = 79 points
      // (iPad 40 + 48 + 1), and the content starts under it.
      Rectangle().fill(AglynColor.divider).frame(height: 1)
    }
    .background(AglynColor.titlebar)
    .modifier(WindowDragArea())
    .task(id: "\(model.auth?.user?.uid ?? ""):\(model.refreshToken)") {
      unreadFeed.start(
        reader: model.reader, uid: model.auth?.user?.uid, count: 100, filter: NotificationFilter(status: .new))
    }
  }
}

#if os(macOS)
  /// The window's close, minimize and zoom buttons in the tab row: shown (hiding the system toolbar hides them) and
  /// centered on the row, again whenever the window lays itself out.
  @MainActor
  enum MacWindowControls {
    private static var watched: Set<ObjectIdentifier> = []

    /// The buttons' own changes: SwiftUI hides the title bar's views again when it re-applies the hidden toolbar
    /// (typing in a field did, P1), and the window lays the buttons out again on its own.
    private static var observations: [ObjectIdentifier: [NSKeyValueObservation]] = [:]
    private static var pending: Set<ObjectIdentifier> = []

    static func attach(_ window: NSWindow) {
      place(window)
      guard watched.insert(ObjectIdentifier(window)).inserted else { return }
      var watching: [NSKeyValueObservation] = []
      for kind in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
        var view: NSView? = window.standardWindowButton(kind)
        while let current = view, current !== window.contentView?.superview {
          watching.append(current.observe(\.isHidden, options: [.new]) { [weak window] _, change in
            if change.newValue == true { MainActor.assumeIsolated { soon(window) } }
          })
          watching.append(current.observe(\.alphaValue, options: [.new]) { [weak window] _, change in
            if (change.newValue ?? 1) < 1 { MainActor.assumeIsolated { soon(window) } }
          })
          view = current.superview
        }
        if let button = window.standardWindowButton(kind) {
          watching.append(button.observe(\.frame, options: [.new]) { [weak window] _, _ in
            MainActor.assumeIsolated { soon(window) }
          })
        }
      }
      observations[ObjectIdentifier(window)] = watching
      let center = NotificationCenter.default
      for name in [NSWindow.didResizeNotification, NSWindow.didEndLiveResizeNotification, NSWindow.didExitFullScreenNotification,
        NSWindow.didBecomeKeyNotification]
      {
        center.addObserver(forName: name, object: window, queue: .main) { [weak window] _ in
          MainActor.assumeIsolated { if let window { place(window) } }
        }
      }
    }

    /// Places the buttons again on the next turn of the run loop, once per burst of changes.
    private static func soon(_ window: NSWindow?) {
      guard let window, pending.insert(ObjectIdentifier(window)).inserted else { return }
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          pending.remove(ObjectIdentifier(window))
          place(window)
        }
      }
    }

    static func place(_ window: NSWindow) {
      let kinds: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
      for (index, kind) in kinds.enumerated() {
        guard let button = window.standardWindowButton(kind) else { continue }
        // Every view between the button and the window's frame view is shown again.
        var view: NSView? = button
        while let current = view, current !== window.contentView?.superview {
          current.isHidden = false
          current.alphaValue = 1
          view = current.superview
        }
        guard let bar = button.superview else { continue }
        // Centred on the tab row, measured from the window's top edge rather than the title bar view's own height,
        // which grows when anything asks the window for a toolbar (P1: the buttons sat 8 points low).
        let rowCentre = bar.convert(NSPoint(x: 0, y: window.frame.height - ShellChrome.tabRow / 2), from: nil)
        let y = (rowCentre.y - button.frame.height / 2).rounded()
        let origin = NSPoint(x: 14 + CGFloat(index) * 20, y: y)
        if button.frame.origin != origin { button.setFrameOrigin(origin) }
      }
    }
  }
#endif

#if os(macOS)
  /// Another of the app's windows in front: this window's tab keeps its own workspace and site while it is behind,
  /// and takes them back when it comes in front (the app keeps one workspace store for every window).
  @MainActor
  enum MacWindowFocus {
    private static var watched: Set<ObjectIdentifier> = []

    static func attach(_ window: NSWindow, strip: TabStrip, model: AppModel) {
      guard watched.insert(ObjectIdentifier(window)).inserted else { return }
      let center = NotificationCenter.default
      center.addObserver(forName: NSWindow.didResignMainNotification, object: window, queue: .main) { [weak strip, weak model] _ in
        MainActor.assumeIsolated { if let strip, let model { strip.windowWentBehind(model: model) } }
      }
      center.addObserver(forName: NSWindow.didBecomeMainNotification, object: window, queue: .main) { [weak strip, weak model] _ in
        MainActor.assumeIsolated { if let strip, let model { strip.windowCameToFront(model: model) } }
      }
    }
  }
#endif

/// The Home tab: the logo kit's mark, 16 points, icon only, never faded, and drawn plain in every state, selected,
/// hovered or not (Figma Titlebar/Home tab 117:16049 has no plate). A plate and border round it when it was the selected
/// tab made the mark read as a button (AGL-3996).
struct HomeMarkTab: View {
  @Environment(AppModel.self) private var model
  let selected: Bool
  let select: () -> Void

  var body: some View {
    mark
      .frame(width: AglynShellMetrics.barButton + 4, height: AglynShellMetrics.barButton)
      .contentShape(Rectangle())
      .onTapGesture(perform: select)
      .help("Home")
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("\(model.brandName) Home")
      .accessibilityAddTraits(selected ? [.isSelected, .isButton] : .isButton)
  }

  /// A white-label workspace's own mark when it set one (the console's brand profile), else the logo kit's.
  @ViewBuilder
  private var mark: some View {
    if let custom = model.orgAccess.whiteLabelMark {
      AglynBrandPicture(
        model.mediaURL(custom.light, hostID: nil, width: 64), darkURL: model.mediaURL(custom.dark, hostID: nil, width: 64),
        size: 16, cornerRadius: 3
      ) { AglynArtwork.mark.resizable().scaledToFit().frame(width: 16, height: 16) }
      .accessibilityIdentifier("tab-home-white-label")
    } else {
      AglynArtwork.mark.resizable().scaledToFit().frame(width: 16, height: 16)
    }
  }
}

/// One tab in the strip: as wide as its title up to a cap, the title cut with an ellipsis past it.
struct ChromeTab: View {
  /// The workspace or site the tab stands in; it gives way first when the tab is narrow.
  let owner: String?
  /// The screen in use, always shown whole.
  let place: String
  let systemImage: String
  let selected: Bool
  let closable: Bool
  let select: () -> Void
  let close: () -> Void
  @State private var hovered = false

  /// Figma Titlebar/Tab 8:111: a 14-point icon, 13-point title (semibold in use), × at rest, 10-point padding, 6 between.
  var body: some View {
    let font = Font.system(size: 13, weight: selected ? .semibold : .regular)
    HStack(spacing: 6) {
      Image(systemName: systemImage).font(.system(size: 12))
        .frame(width: 14, height: 14)
        .foregroundStyle(selected ? AglynColor.accentIcon : AglynColor.secondaryText)
      HStack(spacing: 0) {
        if let owner {
          Text("\(owner) — ").lineLimit(1).truncationMode(.tail).layoutPriority(0)
        }
        Text(place).lineLimit(1).fixedSize().layoutPriority(1)
      }
      .font(font)
      .foregroundStyle(selected ? AglynColor.textPrimary : AglynColor.secondaryText)
      if closable {
        Button(action: close) {
          Image(systemName: "xmark").font(.system(size: 9, weight: .semibold)).foregroundStyle(AglynColor.textTertiary)
            .frame(width: 12, height: 12)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close tab")
      }
    }
    .padding(.horizontal, 10)
    .frame(height: AglynShellMetrics.barButton)
    // As wide as its title, to a cap; past it the owner truncates and the screen stays whole.
    .frame(maxWidth: 260, alignment: .leading)
    .fixedSize(horizontal: true, vertical: false)
    .background(
      RoundedRectangle(cornerRadius: AglynShellMetrics.controlRadius, style: .continuous)
        .fill(selected ? AglynColor.paper : hovered ? AglynColor.hover : .clear))
    .overlay(
      RoundedRectangle(cornerRadius: AglynShellMetrics.controlRadius, style: .continuous)
        .strokeBorder(selected ? AglynColor.divider : .clear))
    .contentShape(Rectangle())
    .onTapGesture(perform: select)
    .onHover { hovered = $0 }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(selected ? [.isSelected, .isButton] : .isButton)
  }
}

/// Dragging the chrome's empty space moves the window, as a title bar does.
struct WindowDragArea: ViewModifier {
  func body(content: Content) -> some View {
    #if os(macOS)
      if #available(macOS 15.0, *) {
        content.gesture(WindowDragGesture())
      } else {
        content
      }
    #else
      content
    #endif
  }
}

/// What every layout of the shell carries: its sheets and popovers, the account's look, and the bookkeeping that
/// follows the person (recent workspaces, recents, history, another account in use).
struct ShellFrame<Content: View>: View {
  @Environment(AppModel.self) private var model
  #if os(macOS)
    @Environment(\.openWindow) private var openWindow
  #endif
  @Bindable var navigation: ShellNavigation
  let compact: Bool
  @ViewBuilder let content: () -> Content
  @State private var askedKeepPins = false
  /// The site this window last showed, so a site that leaves the list (deleted) is told from a switch.
  @State private var shownSite = WorkspaceStore.ShownSiteWatch()

  var body: some View {
    // The Terms moved (or there is no record): asked above every screen, never a wall (AGL-2316). Stacked above the
    // shell rather than inset into it: a phone's own top bar (workspace, search, bell) ignores an inset and was drawn
    // under the banner's words.
    VStack(spacing: 0) {
      LegalReacceptanceBanner()
      content()
    }
      .sheet(item: $navigation.picker) { picker in
        ScopePickerSheet(start: picker, twoStep: compact).environment(model).environment(navigation)
      }
      .sheet(item: $navigation.pinFull) { PinnedFullSheet(pending: $0).environment(model) }
      .sheet(item: $navigation.colorFor) { WorkspaceColorSheet(target: $0).environment(model) }
      .sheet(isPresented: $navigation.showAddAccount) { AddAccountView().environment(model) }
      .sheet(isPresented: $navigation.showPrivacyChoices) { PrivacyChoicesView() }
      .sheet(isPresented: $navigation.showAccount) { AccountSheet().environment(model).environment(navigation) }
      .sheet(isPresented: keepPinsShown) { KeepPinsSheet().environment(model) }
      #if os(iOS)
        // A phone's search is the same box, full screen; a wide window's is the title bar's field and its dropdown.
        .fullScreenCover(isPresented: compact ? $navigation.showOneBox : .constant(false)) {
          PhoneSearchView().environment(model).environment(navigation)
        }
      #endif
      .sheet(isPresented: $navigation.showAddWorkspace) {
        AddWorkspaceSheet { navigation.showAddWorkspace = false }.environment(model)
      }
      .sheet(isPresented: $navigation.showShortcuts) { KeyboardShortcutsSheet() }
      .environment(\.aglynScreenSession, model.screenSession)
      .environment(\.aglynStoreBilling, model.storeBilling)
      .aglynAppTheme(nonce: navigation.themeNonce)
      .onAppear {
        tellNavigationItsShell()
        DebugLaunch.route(navigation)
        #if os(macOS)
          navigation.openTab = { [openWindow] seed in openWindow(id: "main", value: seed) }
        #endif
      }
      // Every screen that offers "Choose a site" asks for the site picker.
      .onChange(of: navigation.showSwitcher) { _, asked in
        guard asked else { return }
        navigation.showSwitcher = false
        navigation.picker = compact ? .workspace : .site
      }
      // The workspace in use is the newest recent, once the account's preferences have loaded: on a fresh install the
      // first workspace opens before they arrive, and was never recorded (AGL-3996).
      .task(id: "\(model.workspace?.org?.id ?? ""):\(model.preferences?.loaded == true)") {
        if let orgID = model.workspace?.org?.id { model.preferences?.opened(orgID: orgID) }
      }
      .onChange(of: model.workspace?.orgs.map(\.id) ?? []) { _, ids in model.auth?.recordWorkspaces(ids) }
      // A site on screen that is deleted (or taken away) leaves for the whole workspace's Sites, as View all sites does,
      // never for the next site with the same screen still open (a deleted site's Danger zone stayed open on another).
      .onChange(of: model.workspace?.sites.map(\.id) ?? []) { leaveARemovedSite() }
      .onChange(of: model.workspace?.effective, initial: true) { leaveARemovedSite() }
      // Each account's photo, kept on the roster so the switcher draws every account's face (AGL-4010).
      .onChange(of: AccountIdentity(model: model).photoValue, initial: true) { _, photo in model.auth?.recordPhoto(photo) }
      // The name the header shows, kept on the roster so the switcher names each account the same way (AGL-4010). Only
      // once the profile has loaded, so the sign-in record's name never overwrites it.
      .onChange(
        of: model.preferences?.name(authDisplayName: model.auth?.user?.displayName, email: model.auth?.user?.email),
        initial: true
      ) { _, name in model.auth?.recordName(name) }
      .onChange(of: navigation.section) { _, section in
        navigation.record(section)
        recordRecent(section)
        // The place's own group opens if it is folded; every other group stays as the person left it (AGL-3996).
        ShellScope.reveal(
          section, in: ShellScope(model: model, navigation: navigation).currentList, groups: &navigation.groups)
      }
      // The site in this tab's scope, which each place in its history keeps, so Back and Forward return to the site a
      // place was opened in (AGL-3996). A tab behind another leaves its own alone.
      .onChange(of: model.workspace?.site?.id, initial: true) { _, hostID in
        guard navigation.front else { return }
        navigation.siteInScope = hostID
        navigation.openSite = { [model] hostID in
          guard let workspace = model.workspace, workspace.sites.contains(where: { $0.id == hostID }) else { return false }
          workspace.selectSite(hostID)
          return true
        }
      }
      // Another account in use, or a support session: nothing open belonged to it.
      .onChange(of: model.auth?.user?.uid) {
        navigation.paths = [:]
        navigation.mode = .main
        navigation.section = .home
      }
  }

  /// Whether this navigation is a phone's, and its tab bar's area for a row, so a link, a starred or a recent place
  /// opens as the shell drawing it opens an area (AGL-4059).
  private func tellNavigationItsShell() {
    navigation.compact = compact
    navigation.tabSection =
      compact
      ? { [weak navigation, model] rowID in
        guard let navigation else { return nil }
        let areas = PhoneAreas(model: model, navigation: navigation)
        return areas.row(rowID).flatMap(areas.tabSection)
      } : nil
  }

  private func leaveARemovedSite() {
    guard let workspace = model.workspace else { return }
    let leave = shownSite.update(
      orgID: workspace.org?.id, pickedHostID: workspace.effective.hostID, sites: workspace.sites, ready: workspace.ready,
      inSite: navigation.inSite)
    if leave, navigation.front {
      navigation.enterWorkspace()
      // Sites once the workspace is on screen: on a phone the site's own tab bar and stacks are still going away in
      // this update, and the stack that went took the Sites just pushed on Home with it (the phone landed on Home).
      Task { @MainActor in
        navigation.select(.plugin("site.sites"))
      }
    }
  }


  /// Asked once of an account with more than five pins (which five to keep).
  private var keepPinsShown: Binding<Bool> {
    Binding(
      get: { !askedKeepPins && model.preferences?.mustPickPins == true },
      set: { if !$0 { askedKeepPins = true } })
  }

  /// Notes the row just opened in the account's recents.
  private func recordRecent(_ section: ShellSection) {
    let scope = ShellScope(model: model, navigation: navigation)
    guard section != .home, let row = scope.row(for: section), let item = model.itemRef(for: row, navigation: navigation)
    else { return }
    model.preferences?.opened(item)
  }
}

/// The Mac and iPad layout: the rail and the scope's sidebar, the detail, the title bar's items, and the AI panel
/// docked on the right.
struct WideShell: View {
  @Environment(AppModel.self) private var model
  @Bindable var navigation: ShellNavigation
  @State private var unreadFeed = NotificationFeed()

  /// Unread notifications, by workspace: the rail's badges.
  private var unreadByOrg: [String: Int] {
    var counts: [String: Int] = [:]
    for row in unreadFeed.rows ?? [] where !row.read {
      let orgID = row.orgID ?? row.hostID.flatMap { id in model.workspace?.sites.first { $0.id == id }?.orgID }
      if let orgID { counts[orgID, default: 0] += 1 }
    }
    return counts
  }

  var body: some View {
    // One flush row of columns under the title bar (Figma Mac 13:483): the rail, the sidebar with a hairline after it,
    // and the place in use. Not a split view: its sidebar floats as an inset card the design does not have.
    HStack(spacing: 0) {
      if !navigation.railHidden {
        WorkspaceRail(unread: unreadByOrg)
          .transition(.move(edge: .leading).combined(with: .opacity))
          // Above the sidebar: a tile's name bubble hangs over it (AGL-3996).
          .zIndex(1)
      }
      if !navigation.sidebarHidden {
        // The sidebar stays on the theme's own ground: a workspace's color is its rail tile and nothing else
        // (AGL-3996).
        ShellSidebar()
          .frame(width: AglynShellMetrics.sidebarWidth)
          .overlay(alignment: .trailing) { Rectangle().fill(AglynColor.divider).frame(width: 1) }
          .transition(.move(edge: .leading).combined(with: .opacity))
      }
      // Another section, or the drill between the workspace and a site, cross-fades the content as the sidebar's own
      // drill does (AGL-4009; Figma Motion 121:6714). A push or pop within the section is the stack's own motion.
      ZStack {
        ShellStack(navigation: navigation, section: navigation.section)
          .id(contentKey)
          .transition(.opacity)
      }
      .animation(AglynShellMotion.swap, value: contentKey)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(AglynColor.paper)
      .inspector(isPresented: $navigation.showAssist) {
        AssistSlot()
          .inspectorColumnWidth(min: 300, ideal: 360, max: 480)
      }
    }
    .environment(\.aglynWideChrome, true)
    .task(id: "\(model.auth?.user?.uid ?? ""):\(model.refreshToken)") {
      unreadFeed.start(
        reader: model.reader, uid: model.auth?.user?.uid, count: 100, filter: NotificationFilter(status: .new))
    }
  }

  /// What the content area shows: the section, in the workspace or in the site. A new one draws a new stack.
  private var contentKey: String { "\(navigation.section.id)|\(navigation.inSite)" }
}

/// The Mac's title bar as Figma draws it: one plain bar in the theme's title-bar color across the window, with a
/// hairline under it and no window title (the tabs and the place say where you are).
struct MacTitleBar: ViewModifier {
  func body(content: Content) -> some View {
    #if os(macOS)
      if #available(macOS 15.0, *) {
        content
          .toolbar(removing: .title)
          .toolbarBackground(AglynColor.titlebar, for: .windowToolbar)
          .toolbarBackgroundVisibility(.visible, for: .windowToolbar)
      } else {
        content.toolbarBackground(AglynColor.titlebar, for: .windowToolbar)
      }
    #else
      content
    #endif
  }
}

/// The AI panel: the widgets a plugin puts in the `assistPanel` slot (the AI plugin's Assist), handed the console path
/// of the screen in use and its title, so the shell never names AI.
struct AssistSlot: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation

  static let slot = "assistPanel"

  static func available(_ model: AppModel) -> Bool { !model.registry.widgets(for: model.app, slot: slot).isEmpty }

  var body: some View {
    let scope = ShellScope(model: model, navigation: navigation)
    let shown = Self.shownSection(navigation)
    let row = scope.row(for: shown)
    let place = shown == .home ? "Home" : row?.label
    let scopeName = scope.site?.name ?? scope.org?.name
    let title = [place, scopeName].compactMap { $0 }.joined(separator: " · ")
    // The context chip wears the place's own icon (Figma AI sheet 21:314, AI panel 18:485).
    let icon = shown == .home ? "house" : (row?.appleIcon ?? "eye")
    let orgSlug = model.workspace?.org?.slug ?? ""
    let site = scope.site
    let route =
      "/\(orgSlug)" + (site.map { "/hosts/\($0.subdomain.isEmpty ? $0.id : $0.subdomain)" } ?? "")
      + (row.map(Self.consolePath) ?? "")
    VStack(spacing: 0) {
      if let context = model.context(for: navigation) {
        ForEach(model.registry.widgets(for: model.app, slot: Self.slot)) { widget in
          widget.make(context).id("\(widget.id):\(context.orgID ?? ""):\(context.hostID ?? "")")
        }
      }
    }
    .environment(
      \.aglynSlotParams,
      ["route": route, "title": title, "icon": icon, "place": place ?? "", "scope": scopeName ?? ""])
  }

  /// The place on show: the area last pushed on the section, before the section itself. A phone opens every area on
  /// Home's stack (AGL-4006), so the section alone said "Home" while Orders or an order was on screen.
  static func shownSection(_ navigation: ShellNavigation) -> ShellSection {
    for route in (navigation.paths[navigation.section] ?? []).reversed() {
      if case .area(let screen, let params) = route { return ShellSection.opening(screen, params) }
    }
    return navigation.section
  }

  /// A row's console path within its scope, from the manifest's console reference.
  static func consolePath(_ row: NativeNavRow) -> String {
    switch row.console.surface {
    case .hostPluginTab, .orgPluginTab, .hostPluginSection, .orgPluginSection: row.console.id
    case .setupSection: "/setup/\(row.console.id)"
    default: ""
    }
  }
}

/// One section's navigation stack.
struct ShellStack: View {
  @Environment(AppModel.self) private var model
  @Bindable var navigation: ShellNavigation
  let section: ShellSection
  /// The stack's depth as its screens last saw it, so the screen appearing knows whether it was pushed or uncovered.
  @State private var ledger: AglynStackLedger

  init(navigation: ShellNavigation, section: ShellSection) {
    self.navigation = navigation
    self.section = section
    // A section opened again on the screen it was left on starts at that depth, so that screen does not slide in.
    _ledger = State(initialValue: AglynStackLedger(depth: navigation.paths[section]?.count ?? 0))
  }

  var body: some View {
    NavigationStack(path: navigation.path(section)) {
      ShellRoot(section: section)
        .phoneTopBar()
        .wideBarHidden()
        .aglynStackEntrance()
        .navigationDestination(for: Route.self) { route in
          PushedScreen(section: section, head: !route.isBesigner) {
            if case .area(let screen, let params) = route {
              // A pushed area draws its own title row on a phone, as a pinned one does (Figma 283:23456), and keeps the
              // inline bar it asks for (`aglynListColumnHead`).
              AreaView(screen: screen, params: params, pushed: true)
            } else if case .modeList = route {
              // Site settings or Workspace settings from a phone Home tile (AGL-4006): the mode's grouped list.
              MenuScreen()
            } else {
              RouteView(route: route)
            }
          }
          .phoneAssistOnPushed(route)
          // The Besigner has no system bar on any size: its own bars and back are its head (AGL-4056).
          .wideBarHidden(always: route.isBesigner)
          .aglynStackEntrance()
        }
    }
    // A detail a screen opens goes on this stack's path, so a later push (a page in the browser) never drops it.
    .environment(\.aglynPush, AglynPushAction { [weak navigation] view in navigation?.push(.view(view)) })
    #if os(macOS)
      // The Mac's stack swaps its screens with no motion: the screen appearing slides in and fades (AGL-4009). iPhone
      // and iPad keep the system's own push, with its edge swipe back.
      .environment(
        \.aglynStackMotion,
        AglynStackMotion(ledger: ledger) { [weak navigation, section] in navigation?.paths[section]?.count ?? 0 })
    #endif
  }
}

extension View {
  /// On iPad, as on the Mac, the window's drawn chrome and the screen's head replace the system navigation bar (Figma
  /// iPad frames): a screen's title, way back and actions are in its head.
  func wideBarHidden(always: Bool = false) -> some View { modifier(WideBarHidden(always: always)) }
}

/// No system bar where the shell draws its own chrome: the navigation bar on iPad, and on the Mac the window toolbar a
/// pushed screen would bring back (its back chevron and a screen's own items floated over the tab row).
private struct WideBarHidden: ViewModifier {
  @Environment(\.aglynWideChrome) private var wide
  /// Hidden on a phone too, with its back swipe (the in-app Besigner, AGL-4056).
  var always = false

  func body(content: Content) -> some View {
    #if os(iOS)
      content
        .toolbar(wide || always ? .hidden : .automatic, for: .navigationBar)
        .navigationBarBackButtonHidden(always)
    #else
      content
        .navigationBarBackButtonHidden(wide)
        .toolbar(wide ? .hidden : .automatic, for: .windowToolbar)
    #endif
  }
}

/// A screen pushed over a section's list, with its head on the Mac and iPad (the window has no toolbar there): the way
/// back to the list, its title, and its actions (`aglynScreenTitle`, `aglynPrimaryAction`, `aglynScreenToolbar`).
struct PushedScreen<Content: View>: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation
  @Environment(\.aglynWideChrome) private var wide
  @Environment(\.dismiss) private var dismiss
  let section: ShellSection
  /// Whether the head offers the way back (a pushed screen) or not (a section's own first screen).
  var back = true
  /// Whether the screen has a head at all: the in-app Besigner has none, its own bars are its head (AGL-4056).
  var head = true
  @ViewBuilder let content: () -> Content
  /// A pushed list beside its detail (Bookings › Services) took the head into its list column, as every area's does
  /// (Figma 13:483): the title and actions atop the list, the crumbs, ending in the way back, over the detail.
  @State private var headInColumn = false
  /// The screen's title, for the last of those crumbs.
  @State private var title = ""

  /// The head's height, kept clear above the screen.
  private var headHeight: CGFloat { back ? 92 : 70 }

  var body: some View {
    if wide && head {
      // The screen fills the area under its head, so the head stays at the top on a screen that draws less than the
      // window (the Besigner's loading state had the head centred around its spinner, AGL-4002).
      content()
        .environment(\.aglynColumnHeadOffer, back ? columnOffer : nil)
        .onPreferenceChange(AglynListColumnHeadPlacedKey.self) { headInColumn = $0 }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .safeAreaInset(edge: .top, spacing: 0) {
          if !headInColumn { AglynColor.paper.frame(height: headHeight) }
        }
        .overlayPreferenceValue(AglynScreenChromeKey.self, alignment: .top) { chrome in
          // A ZStack, not a Group: it is there even when it draws nothing, so the title still reaches `title`.
          ZStack(alignment: .top) {
            if headInColumn, let slot = chrome.columnHeadSlot {
              // The head in the room its list column left for it, with the screen's own actions.
              GeometryReader { proxy in
                let room = proxy[slot]
                AglynListColumnHeader(columnHead(chrome.title), primary: chrome.primary) {
                  ForEach(chrome.entries) { $0.content }
                }
                .frame(width: room.width, height: room.height, alignment: .top)
                .offset(x: room.minX, y: room.minY)
              }
            } else if !headInColumn {
              head(chrome)
            }
          }
          .onChange(of: chrome.title ?? "", initial: true) { _, new in title = new }
        }
    } else {
      content()
    }
  }

  /// The head offered to a pushed list's column: its crumbs are the parent's, ending in the way back, then this screen.
  private var columnOffer: AglynAreaHead {
    let parent = section == .home ? nil : ShellScope(model: model, navigation: navigation).row(for: section)
    let back = dismiss
    return AglynAreaHead(
      title: title, crumbs: AnyView(Breadcrumbs(row: parent, pushed: (title, { back() }))), star: AnyView(EmptyView()),
      sections: [])
  }

  private func columnHead(_ title: String?) -> AglynAreaHead {
    AglynAreaHead(title: title ?? "", crumbs: AnyView(EmptyView()), star: AnyView(EmptyView()), sections: [])
  }

  private func head(_ chrome: AglynScreenChrome) -> some View {
    let parent = section == .home ? "Home" : ShellScope(model: model, navigation: navigation).row(for: section)?.label ?? "Back"
    return VStack(alignment: .leading, spacing: 10) {
      if back {
      Button {
        dismiss()
      } label: {
        HStack(spacing: 4) {
          Image(systemName: "chevron.left").font(.system(size: 10, weight: .semibold))
          Text(parent).font(.system(size: AglynShellMetrics.rowText - 1))
        }
        .foregroundStyle(AglynColor.secondaryText)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("pushed-back")
      }
      HStack(spacing: 8) {
        Text(chrome.title ?? "")
          .font(.system(size: 22, weight: .semibold))
          .foregroundStyle(AglynColor.textPrimary)
          .lineLimit(1)
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 8)
        HStack(spacing: 8) { ForEach(chrome.entries) { $0.content } }
          .buttonStyle(AglynHeaderButtonStyle())
          .menuStyle(.button)
          .fixedSize()
        if let primary = chrome.primary {
          AglynPrimaryHeaderButton(
            primary.title, systemImage: primary.systemImage, shortcut: primary.shortcut, help: primary.help
          ) { primary.run() }
            .disabled(!primary.enabled)
            .opacity(primary.enabled ? 1 : 0.5)
            .accessibilityIdentifier(primary.id)
        }
      }
      .frame(height: 36)
    }
    .padding(.horizontal, AglynContentInsets.horizontal)
    .padding(.top, 18)
    .frame(maxWidth: .infinity, alignment: .topLeading)
  }
}

/// A section's first screen.
struct ShellRoot: View {
  @Environment(\.aglynWideChrome) private var wide
  let section: ShellSection

  var body: some View {
    switch section {
    case .home: HomeView()
    case .notifications: PushedScreen(section: .home, back: false) { NotificationsView().aglynScreenTitle("Notifications") }
    case .settings: PushedScreen(section: .home, back: false) { SettingsView().aglynScreenTitle("Settings") }
    case .more: MenuScreen()
    // On the Mac and iPad, Analytics wears its area's head like any area (its title and star atop its list column, its
    // crumbs over the section beside it, Figma 324:39115); a phone's Analytics keeps its navigation bar.
    case .analytics: if wide { AreaView(screen: NativeNav.analytics, params: [:]) } else { AnalyticsView() }
    case .plugin(let screen): AreaView(screen: screen, params: [:])
    case .place(let screen, let params): AreaView(screen: screen, params: params)
    }
  }
}

/// An area of the scope (Orders, Products, Pages…): its screen, with its sections as chips across the top when the
/// screen does not draw its own (Orders, Returns, Reservations inside Orders), and its actions (Scan stock, New product)
/// in the title bar.
struct AreaView: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation
  @Environment(\.aglynWideChrome) private var wide
  let screen: String
  let params: NativeParams
  /// Pushed on a phone's stack (a Menu row), rather than a section's own first screen.
  var pushed = false
  /// The screen took the area's head into its list column (`aglynColumnHeadOffer`, Figma 13:483).
  @State private var headInColumn = false
  /// On a phone, the screen's search drew the section chips under it (`aglynPhoneAreaHead`).
  @State private var searchInHead = false

  /// The areas whose screens draw their own section chips.
  private static let selfSectioned: Set<String> = ["crm", "emails", "marketing", "marketplace", "sequences", "phone"]

  /// A section chip: the sidebar's selection on the Mac and iPad; on a phone the pushed area swaps for the section in
  /// place, so every section stays one tap from its area (AGL-3993).
  private func choose(_ target: ShellSection) {
    if pushed || !wide { navigation.swapArea(target) } else { navigation.select(target) }
  }

  var body: some View {
    let row = ShellScope(model: model, navigation: navigation).row(for: ShellSection.opening(screen, params))
    let sections = (row?.sections ?? []).filter { model.registry.screen($0.screen) != nil }
    let actions = (row?.actions ?? []).filter { model.registry.screen($0.screen) != nil }
    // A screen that heads its own list column (Figma Orders 13:483; on a phone its own title row, 22:499) gets the head's
    // parts instead of the head, the section chips and the phone's star and actions.
    let columnHead = AglynListColumnHead.screens.contains(screen)
    // Every other list beside its detail heads its list column too, on the Mac and iPad (Figma 13:483: the title, star
    // and actions atop the list, the hairline from the top): the head is offered, and taken by `AglynListDetailColumns`.
    let offer = wide && !columnHead
      ? row.map { areaHead($0, sections: Self.selfSectioned.contains($0.id) ? [] : sections) } : nil
    let headed = columnHead || (offer != nil && headInColumn)
    // On a phone every other area gets the same title row as Orders and Media (Figma 283:23456, 22:499): the title with
    // its ▾ and star, the screen's actions and its filled "+", under the shell's top bar, which keeps its search, bell,
    // AI and photo. The screen's search and the section chips follow under the row.
    let phoneHead = !wide && !columnHead
      ? row.map { areaHead($0, sections: Self.selfSectioned.contains($0.id) ? [] : sections) } : nil
    screenView
      .environment(\.aglynAreaHead, columnHead ? row.map { areaHead($0, sections: sections) } : nil)
      .environment(\.aglynColumnHeadOffer, offer)
      .environment(\.aglynPhoneAreaHead, phoneHead)
      .onPreferenceChange(AglynListColumnHeadPlacedKey.self) { headInColumn = $0 }
      .onPreferenceChange(AglynPhoneSearchPlacedKey.self) { searchInHead = $0 }
      .safeAreaInset(edge: .top, spacing: 0) {
        if let phoneHead {
          VStack(spacing: 0) {
            // The title row's room: the row itself is drawn over it with the screen's own actions (below).
            Color.clear
              .frame(height: AglynListColumnHeader<EmptyView>.phoneHeight)
              .frame(maxWidth: .infinity)
              .transformAnchorPreference(key: AglynScreenChromeKey.self, value: .bounds) { chrome, slot in
                chrome.columnHeadSlot = slot
              }
            if !searchInHead { AglynPhoneSectionChips(phoneHead) }
          }
          .background(.bar)
        } else if !headed {
          VStack(alignment: .leading, spacing: 0) {
            if wide, let row {
              // The area's head in its content (Figma Mac Sites 13:3): breadcrumbs, the title with its star, and the
              // one filled primary button.
              AglynContentHeader(row.label) {
                Breadcrumbs(row: row)
              } accessory: {
                starButton(row)
                Spacer(minLength: 8)
                // The screen's own actions and primary button are drawn over this row from its preferences (below).
              }
            }
            if let row, sections.count > 1, !Self.selfSectioned.contains(row.id) {
              ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: AglynSpace.one) {
                  ForEach(sections, id: \.id) { section in
                    let target = ShellSection.opening(section.screen, section.params)
                    AglynChoiceChip(section.label, selected: target == ShellSection.opening(screen, params)) {
                      choose(target)
                    }
                    .accessibilityIdentifier("area-section-\(section.id)")
                  }
                }
                .padding(.horizontal, wide ? AglynContentInsets.horizontal : AglynSpace.two)
                .padding(.vertical, AglynSpace.one)
              }
              .background(wide ? AnyShapeStyle(AglynColor.paper) : AnyShapeStyle(.bar))
              .accessibilityIdentifier("area-sections-\(row.id)")
            }
          }
        }
      }
      .overlayPreferenceValue(AglynScreenChromeKey.self, alignment: .top) { chrome in
        // The area's own create action stands in when the screen names no primary action of its own.
        let fallbackRow = actions.first(where: { $0.params?["new"] == "1" }) ?? actions.first
        let fallback = fallbackRow.map { first in
          AglynPrimaryAction(id: "area-action-\(first.id)", title: first.label, systemImage: first.icon.apple, enabled: true) {
            navigation.push(.screen(first.screen, first.params ?? [:]))
          }
        }
        if let phoneHead, let slot = chrome.columnHeadSlot {
          // A phone's title row, in the room the inset left for it: the screen's actions, then the area's other
          // actions (one as its symbol, more in a "⋯" menu), then the filled "+".
          let primary = chrome.primary ?? fallback
          let others = actions.filter { primary?.id != "area-action-\($0.id)" }
          GeometryReader { proxy in
            let room = proxy[slot]
            AglynListColumnHeader(phoneHead, primary: primary) {
              ForEach(chrome.entries) { $0.content }
              if others.count == 1, let only = others.first {
                Button(only.label, systemImage: only.icon.apple) {
                  navigation.push(.screen(only.screen, only.params ?? [:]))
                }
                .labelStyle(.iconOnly)
                .accessibilityIdentifier("area-action-\(only.id)")
              } else if others.count > 1 {
                Menu {
                  ForEach(others, id: \.id) { action in
                    Button(action.label, systemImage: action.icon.apple) {
                      navigation.push(.screen(action.screen, action.params ?? [:]))
                    }
                    .accessibilityIdentifier("area-action-\(action.id)")
                  }
                } label: {
                  Label("More", systemImage: "ellipsis")
                }
                .labelStyle(.iconOnly)
                .accessibilityIdentifier("area-actions-more")
              }
            }
            .frame(width: room.width, height: room.height, alignment: .top)
            .offset(x: room.minX, y: room.minY)
            // The screen's actions are drawn here, outside the screen: they still see the row they sit in, so a group of
            // secondary actions folds into the row's "⋯" (`AglynSecondaryActions`).
            .environment(\.aglynPhoneAreaHead, phoneHead)
          }
        } else if wide, !columnHead, let row {
          if headed, let offer, let slot = chrome.columnHeadSlot {
            // The head in the room its list column left for it, with the screen's own actions.
            GeometryReader { proxy in
              let room = proxy[slot]
              AglynListColumnHeader(offer, primary: chrome.primary ?? fallback) {
                ForEach(chrome.entries) { $0.content }
              }
              .frame(width: room.width, height: room.height, alignment: .top)
              .offset(x: room.minX, y: room.minY)
            }
          } else if !headed {
            AreaHeaderActions(row: row, primary: chrome.primary ?? fallback, entries: chrome.entries)
          }
        }
      }
      // The navigation bar keeps the scope chip and the shell's buttons, with no second title.
      .aglynListColumnHead(phoneHead)
  }

  /// The area's screen: a plugin's, or the shell's own Analytics (`NativeNav.analytics`).
  @ViewBuilder
  private var screenView: some View {
    if screen == NativeNav.analytics {
      AnalyticsView()
    } else {
      PluginScreenView(screenID: screen, params: params)
    }
  }

  /// The head's parts for a screen that draws them in its list column: title, breadcrumbs, star and sections.
  private func areaHead(_ row: NativeNavRow, sections: [NativeNavSection]) -> AglynAreaHead {
    let shell = navigation
    var switchArea: (@MainActor () -> Void)? = nil
    if !wide { switchArea = { shell.showAreaSwitcher = true } }
    return AglynAreaHead(
      title: row.label, crumbs: AnyView(Breadcrumbs(row: row)), star: AnyView(starButton(row)),
      sections: phoneSections(sections), switchArea: switchArea, id: row.id)
  }

  private func phoneSections(_ sections: [NativeNavSection]) -> [AglynAreaSection] {
    guard sections.count > 1 else { return [] }
    let current = ShellSection.opening(screen, params)
    return sections.map { (section: NativeNavSection) -> AglynAreaSection in
      let target = ShellSection.opening(section.screen, section.params)
      return AglynAreaSection(id: section.id, label: section.label, selected: target == current) { choose(target) }
    }
  }

  /// The star beside the area's title: the place on the person's Starred list.
  @ViewBuilder
  private func starButton(_ row: NativeNavRow) -> some View {
    if let item = model.itemRef(for: row, navigation: navigation) {
      let starred = model.preferences?.isStarred(item) == true
      Button {
        model.preferences?.toggleStar(item)
      } label: {
        Image(systemName: starred ? "star.fill" : "star")
          .font(.system(size: AglynShellMetrics.rowIcon - 1))
          .foregroundStyle(starred ? AnyShapeStyle(AglynColor.warning) : AnyShapeStyle(AglynColor.textTertiary))
      }
      .buttonStyle(.plain)
      .help(starred ? "Unstar" : "Star")
      .accessibilityLabel(starred ? "Unstar \(row.label)" : "Star \(row.label)")
      .accessibilityIdentifier("titlebar-star")
    }
  }
}

/// The screen's own actions over its head's title row on the Mac and iPad: laid out like the head (an invisible copy of
/// its breadcrumbs keeps the row's height) so they sit exactly on the title row's trailing edge.
struct AreaHeaderActions: View {
  let row: NativeNavRow
  let primary: AglynPrimaryAction?
  let entries: [AglynScreenToolbarEntry]

  var body: some View {
    VStack(alignment: .leading, spacing: AglynHeadMetrics.gap) {
      Breadcrumbs(row: row).hidden().frame(minHeight: AglynHeadMetrics.crumbs, alignment: .leading)
      // On the title row, centered on it (Figma Mac Sites 13:3: the primary's center on the title's, its right edge on
      // E). The row has the head's measures (`AglynHeadMetrics`), so the buttons center on the same line as the title
      // at every window size and never reach the toolbar under the head.
      HStack(alignment: .center, spacing: 8) {
        Text(row.label).font(.system(size: 22, weight: .semibold)).lineLimit(1).hidden().frame(width: 0)
          .accessibilityHidden(true)
        Spacer(minLength: 0)
        HStack(spacing: 8) {
          ForEach(entries) { $0.content }
        }
        .buttonStyle(AglynHeaderButtonStyle())
        .menuStyle(.button)
        .fixedSize()
        if let primary {
          // Off for a reason, it says why: on hover on the Mac, on a tap on iPad.
          AglynPrimaryHeaderButton.blockable(primary)
        }
      }
      .frame(minHeight: AglynHeadMetrics.titleRow)
    }
    .padding(.horizontal, AglynContentInsets.horizontal)
    .padding(.top, AglynHeadMetrics.top)
    .frame(maxWidth: .infinity, alignment: .topLeading)
  }
}

/// Where an area sits: its site or workspace, its group, and itself ("Juniper Street Bakery › Sell › Orders"), on the
/// Mac and iPad, where the title bar shows the area's own name.
struct Breadcrumbs: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation
  #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
  #endif
  let row: NativeNavRow?
  /// A screen pushed over the row's list (Bookings › Services): the row's level becomes the way back to that list, and the
  /// pushed screen's title is the last level.
  var pushed: (title: String, back: @MainActor () -> Void)? = nil

  var body: some View {
    #if os(iOS)
      if sizeClass == .regular { crumbs }
    #else
      crumbs
    #endif
  }

  @ViewBuilder
  private var crumbs: some View {
    let scope = ShellScope(model: model, navigation: navigation)
    if let row {
      let list = scope.currentList
      let owner = navigation.mode == .main ? (scope.site?.name ?? scope.org?.name) : scope.modeTitle
      // Every level but the place in use opens it (AGL-4058): the scope, then the group.
      let levels = navCrumbs(for: row, in: list, owner: owner, ownerOpens: navScopeRow(in: list))
      // A record of the row's own screen, pushed over its list (a page a link opened over Pages), carries the row's
      // title: the row's level is then the place in use, said once ("Website › Pages", never "Website › Pages › Pages").
      let pushed = pushed.flatMap { $0.title == levels.last?.label ? nil : $0 }
      HStack(spacing: 6) {
        ForEach(Array(levels.enumerated()), id: \.offset) { index, level in
          if index > 0 {
            Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(AglynColor.textTertiary)
          }
          if let target = level.opens {
            AglynCrumbLink(level.label) { open(target, scope: scope) }
              .accessibilityIdentifier("crumb-\(index)")
          } else if let pushed, index == levels.count - 1 {
            AglynCrumbLink(level.label) { pushed.back() }
              .accessibilityIdentifier("pushed-back")
          } else {
            Text(level.label).font(.system(size: AglynShellMetrics.rowText - 1, weight: index == levels.count - 1 ? .medium : .regular))
              .foregroundStyle(index == levels.count - 1 ? AglynColor.textPrimary : AglynColor.secondaryText)
              .lineLimit(1)
          }
        }
        if let pushed, !pushed.title.isEmpty {
          Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(AglynColor.textTertiary)
          Text(pushed.title).font(.system(size: AglynShellMetrics.rowText - 1, weight: .medium))
            .foregroundStyle(AglynColor.textPrimary)
            .lineLimit(1)
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("breadcrumbs")
    }
  }

  /// Opens a crumb's row the way the sidebar does on a wide window.
  private func open(_ row: NativeNavRow, scope: ShellScope) {
    switch ShellScope.target(of: row) {
    case .mode(let mode): navigation.enter(mode, first: scope.firstSection(of: mode))
    case .section(let section): navigation.select(section)
    }
  }
}

/// A title-bar button (Figma Titlebar/Icon button): a line symbol in the secondary text color on a square that fills
/// faintly under the pointer, with no glass of its own.
struct TitleBarButton: View {
  let title: String
  let systemImage: String
  let identifier: String
  let action: () -> Void

  init(_ title: String, systemImage: String, identifier: String, action: @escaping () -> Void) {
    self.title = title
    self.systemImage = systemImage
    self.identifier = identifier
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      AglynBarSymbol(systemImage: systemImage)
    }
    .buttonStyle(.plain)
    .help(title)
    .accessibilityLabel(title)
    .accessibilityIdentifier(identifier)
  }
}

/// The recent places beside Back and Forward: what the person opened lately, from the account's recents.
struct RecentPlacesMenu: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation

  var body: some View {
    Menu {
      let recents = Array((model.preferences?.recents ?? []).prefix(12))
      if recents.isEmpty { Text("Nothing opened yet") }
      ForEach(recents, id: \.key) { item in
        Button(recentTitle(item)) { open(item) }
      }
    } label: {
      AglynBarSymbol(systemImage: "clock")
    }
    .menuStyle(.button)
    .buttonStyle(.plain)
    .menuIndicator(.hidden)
    .fixedSize()
    .accessibilityLabel("Recent")
    .help("Recent")
    .accessibilityIdentifier("titlebar-recent")
  }

  private func recentTitle(_ item: RecentItem) -> String {
    let site = item.hostId.flatMap { id in model.workspace?.sites.first { $0.id == id }?.name }
    let org = model.workspace?.orgs.first { $0.id == item.orgId }?.name
    return "\(item.label) — \(site ?? org ?? "")"
  }

  /// A recent place opens on its whole path, as a link to it does (AGL-4059).
  private func open(_ item: RecentItem) { model.open(item.ref, in: navigation) }
}

// MARK: iPhone

/// The phone shell: the scope chip, search, the bell and your photo in the top bar of every tab's first screen, and the
/// tab bar (Home, the site's busiest area, Inbox, Menu).
struct PhoneShell: View {
  @Environment(AppModel.self) private var model
  @Environment(\.scenePhase) private var scenePhase
  @Bindable var navigation: ShellNavigation
  /// A tab's count from its row's count view (Inbox's unread), worn as the tab's badge (Figma Phone/Tab bar 22:499).
  @State private var counts: [String: Int] = [:]

  /// The tab bar for where the person stands (AGL-4006): Home, then the areas the person pinned for this
  /// site or the whole workspace, with Create new in the centre until four areas fill the bar (`tabBarLayout`). No area
  /// is chosen for them and nothing sits behind a Menu or a More: every area is a tile on Home.
  private var tabs: [(section: ShellSection, title: String, icon: String, rowID: String)] {
    let areas = PhoneAreas(model: model, navigation: navigation)
    let values = ContractValues.shared
    return areas.layout.slots.compactMap { slot in
      switch slot {
      case values.tabBarHome: return (.home, "Home", "house", "")
      case values.tabBarCreate: return (PhoneShell.createTab, "Create", "plus", "")
      default:
        return areas.row(slot).map { (ShellSection.opening($0.screen, $0.params), $0.label, $0.appleIcon, $0.id) }
      }
    }
  }

  /// The centre tab's tag: never a section of its own.
  static let createTab = ShellSection.plugin("shell.create")

  #if DEBUG
    /// The scopes a `-AglynFreshTabBar` launch already emptied, once each.
    @MainActor static var freshened: Set<String> = []
  #endif

  #if os(iOS)
    /// Figma Phone/Tab item, in the theme in force: the shared `AglynPhoneTabBar` (the bold look's pill and gradient +
    /// on a phone in the Aglyn theme, AGL-3990).
    static func styleTabBar() { AglynPhoneTabBar.style() }

    /// Create new's tile in the tab bar (`AglynPhoneTabBar.createTile`).
    @MainActor static var createTile: UIImage? { AglynPhoneTabBar.createTile }
  #endif

  var body: some View {
    let tabs = tabs
    TabView(selection: $navigation.section) {
      ForEach(tabs, id: \.section) { tab in
        Group {
          if tab.section == PhoneShell.createTab { Color.clear } else { ShellStack(navigation: navigation, section: tab.section) }
        }
          .tabItem {
            #if os(iOS)
              if tab.section == PhoneShell.createTab, let tile = PhoneShell.createTile {
                // The centre tab is the filled accent "+" tile (Figma Phone/Tab bar, Create), drawn as it is.
                Image(uiImage: tile.withRenderingMode(.alwaysOriginal)).renderingMode(.original).accessibilityLabel("Create")
              } else {
                // Line icons, as Figma's tab bar (a tab bar fills its symbols unless told not to); in the bold look the
                // tab in use is its white icon on the #00B0FF pill.
                if navigation.section == tab.section, let pill = AglynPhoneTabBar.activeIcon(tab.icon) {
                  Label { Text(tab.title) } icon: { Image(uiImage: pill).renderingMode(.original) }
                } else {
                  Label(tab.title, systemImage: tab.icon).environment(\.symbolVariants, .none)
                }
              }
            #else
              Label(tab.title, systemImage: tab.icon)
            #endif
          }
          .badge(counts[tab.rowID] ?? 0)
          .accessibilityIdentifier("tab-\(tab.rowID.isEmpty ? tab.title.lowercased() : tab.rowID)")
          .tag(tab.section)
      }
    }
    // The tabs' rows' count views, unseen, so each tab can wear its count.
    .background { AreaCountReader(rowIDs: tabs.map(\.rowID), counts: $counts) }
    #if os(iOS)
      .onAppear { PhoneShell.styleTabBar() }
    #endif
    // The bell is Activity on a phone (AGL-4006): what needs you, then the notifications.
    .sheet(isPresented: $navigation.showNotifications) {
      ActivitySheet().environment(model).environment(navigation)
    }
    .sheet(isPresented: $navigation.showAreaSwitcher) { AreaSwitcherSheet().environment(model).environment(navigation) }
    .sheet(isPresented: $navigation.showTabBar) { TabBarSheet().environment(model).environment(navigation) }
    .sheet(isPresented: $navigation.showCreate) { CreateNewSheet().environment(model).environment(navigation) }
    .sheet(isPresented: $navigation.showAssist) {
      // Figma iPhone / Sheet / AI 21:314: the grabber, the title centered, Done in the trailing corner, then the panel.
      NavigationStack {
        AssistSlot()
          .navigationTitle("\(model.brandName) AI")
          #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(AglynColor.paper, for: .navigationBar)
            // In the phone's bold look the bar lets the AI glow behind it show (Figma 21:314).
            .toolbarBackground(AglynThemeRuntime.shared.phoneBold ? .hidden : .automatic, for: .navigationBar)
          #endif
          .toolbar {
            ToolbarItem(placement: .confirmationAction) {
              Button("Done") { navigation.showAssist = false }
                .fontWeight(.semibold)
                // Done in the accent's text shade in the bold look (Figma 21:314), primary text otherwise.
                .tint(AglynThemeRuntime.shared.phoneBold ? AglynColor.tint : AglynColor.textPrimary)
                .accessibilityIdentifier("assist-done")
            }
          }
      }
      .environment(model).environment(navigation)
      .presentationDetents([.large])
      .presentationDragIndicator(.visible)
      .presentationBackground(AglynColor.paper)
    }
    .onChange(of: navigation.section, initial: true) { previous, section in
      // The centre tab is Create new: it opens the sheet and stays on the tab you were on.
      if section == PhoneShell.createTab {
        navigation.section = previous == PhoneShell.createTab ? .home : previous
        navigation.showCreate = true
        return
      }
      // A section with no tab of its own opens on Home, an area with its section chips (AGL-3993, AGL-4006). Not while
      // the app is in the background: iPadOS draws its app-switcher snapshots at a phone's width, and this turned the
      // iPad window's section into Home with the area pushed on it (a second head over the screen's own on return).
      guard scenePhase != .background, !tabs.contains(where: { $0.section == section }) else { return }
      navigation.openOnHome(section)
    }
    #if DEBUG
      // `-AglynFreshTabBar YES`: this scope's tab bar starts empty, as a fresh account's (the UI tests drive the default).
      .task(id: "\(model.preferences?.loaded == true):\(PhoneAreas(model: model, navigation: navigation).tabScope ?? "")") {
        guard UserDefaults.standard.bool(forKey: "AglynFreshTabBar"), model.preferences?.loaded == true,
          let scope = PhoneAreas(model: model, navigation: navigation).tabScope, !PhoneShell.freshened.contains(scope)
        else { return }
        PhoneShell.freshened.insert(scope)
        model.preferences?.forgetTabBar(scope: scope)
        UserDefaults.standard.set(false, forKey: "aglyn.phone.pinTipSeen")
      }
    #endif
    // An area taken out of the tab bar while it was in front goes back to Home. A screen pushed on it stays on show,
    // under Home: a link that picks another site pushes its screen, then that site's tab bar replaces this one, and
    // the screen was left on a tab no longer there (the link only opened the site).
    .onChange(of: tabs.map(\.section)) { _, sections in
      let old = navigation.section
      guard scenePhase != .background, !sections.contains(old) else { return }
      let carried = navigation.paths[old] ?? []
      navigation.section = .home
      if !carried.isEmpty { navigation.paths[.home] = carried }
    }
  }
}

/// The phone's top bar: the scope chip on the leading side; search, the bell (Activity), Create new when the tab bar is
/// full, your AI and your photo on the trailing side.
struct PhoneTopBar: ViewModifier {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation
  #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
  #endif

  func body(content: Content) -> some View {
    #if os(iOS)
      content.toolbar {
        if sizeClass == .compact {
        ToolbarItem(placement: .topBarLeading) { ScopeChip() }
        // Nothing between the chip and the icons (Figma Phone/Top bar 273:20194): once the large title scrolls away the
        // bar's inline title had only a letter's room there, and showed "H" for Home.
        ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) }
        // One item, not a group: with search, the bell, AI and your photo as separate items, a phone's bar folds the
        // last of them into a "More" menu, and AI must stay one tap away (Figma Phone/Top bar 273:20194).
        ToolbarItem(placement: .topBarTrailing) {
          HStack(spacing: AglynSpace.one) {
            AglynOfflineIndicator(online: model.network.online, detail: NetworkStatus.detail)
            Button {
              navigation.showOneBox = true
            } label: {
              Label("Search or jump to", systemImage: "magnifyingglass")
            }
            // Grey, as Figma's top bar (22:499); the accent is for the action in use.
            .tint(AglynColor.secondaryText)
            .accessibilityIdentifier("topbar-search")
            Button {
              navigation.showNotifications = true
            } label: {
              Label("Notifications", systemImage: "bell")
            }
            .tint(AglynColor.secondaryText)
            .accessibilityIdentifier("topbar-bell")
            // Four pinned areas fill the tab bar, so Create new comes up here, beside your AI (AGL-4006, Figma Home · 4
            // pinned 289:5791).
            if PhoneAreas(model: model, navigation: navigation).layout.createInTopBar {
              Button {
                navigation.showCreate = true
              } label: {
                Label("Create new", systemImage: "plus")
              }
              .tint(AglynColor.secondaryText)
              .accessibilityIdentifier("topbar-create")
            }
            // Your AI, one tap away on every screen, as the Mac's and iPad's title bar has it (Figma Phone/Top bar
            // 273:20194): after the bell, before your photo.
            if AssistSlot.available(model) {
              PhoneAssistButton()
            }
            PhoneAccountButton()
          }
          .labelStyle(.iconOnly)
        }
        }
      }
    #else
      content
    #endif
  }
}

extension View {
  /// The phone's top bar, on a tab's first screen.
  func phoneTopBar() -> some View { modifier(PhoneTopBar()) }

  /// Your AI and your photo on a phone's pushed screen (Figma Phone/Top bar, Pushed): on the navigation bar's trailing
  /// edge, after the screen's own actions, so both are one tap away wherever you are.
  func phoneAssistOnPushed(_ route: Route) -> some View { modifier(PhoneAssistOnPushed(route: route)) }
}

/// The top bar's AI button: a grey line ✦ like the bell beside it (the brand gradient in the phone's bold look), opening
/// the AI sheet.
struct PhoneAssistButton: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation

  var body: some View {
    Button {
      navigation.showAssist = true
    } label: {
      if AglynThemeRuntime.shared.phoneBold {
        // The brand gradient ✦ in the phone's bold look (Figma Phone/Top bar 273:20194).
        Label {
          Text("\(model.brandName) AI")
        } icon: {
          AglynAIGlyph()
        }
      } else {
        Label("\(model.brandName) AI", systemImage: "sparkles")
      }
    }
    .tint(AglynColor.secondaryText)
    .accessibilityIdentifier("topbar-ai")
  }
}

private struct PhoneAssistOnPushed: ViewModifier {
  @Environment(AppModel.self) private var model
  #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
  #endif
  let route: Route

  /// The in-app browser keeps its own bar (Figma 22:712), and the Besigner its own bars and back (AGL-4056, AGL-4057):
  /// neither is a screen the AI reads, nor one that carries the shell's photo.
  private var shellBar: Bool {
    if case .web = route { return false }
    return !route.isBesigner
  }

  func body(content: Content) -> some View {
    #if os(iOS)
      content.toolbar {
        if sizeClass == .compact && shellBar {
          // One item, as on a tab's first screen, so the bar never folds your photo into a "More" menu.
          ToolbarItem(placement: .topBarTrailing) {
            HStack(spacing: AglynSpace.one) {
              if AssistSlot.available(model) { PhoneAssistButton() }
              // Your photo on every pushed screen too, as Android's top app bar has it: your account sheet, with All
              // workspaces and (for staff) Staff console, is one tap away wherever you are.
              PhoneAccountButton()
            }
            .labelStyle(.iconOnly)
          }
        }
      }
    #else
      content
    #endif
  }
}

/// Your photo at the trailing end of a phone's top bar: opens your account sheet.
struct PhoneAccountButton: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation

  var body: some View {
    Button {
      navigation.showAccount = true
    } label: {
      let identity = AccountIdentity(model: model)
      AglynAccountAvatar(initials: identity.initials, photoURL: identity.photoURL, size: 28)
    }
    .accessibilityLabel("Your account")
    .accessibilityIdentifier("topbar-account")
  }
}

/// The scope chip: the site (or the whole workspace) the phone stands in; opens the two-step picker.
struct ScopeChip: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation

  var body: some View {
    let site = model.scopedSite(navigation)
    let name = site?.name ?? model.workspace?.org?.name ?? "Switch"
    Button {
      navigation.picker = .workspace
    } label: {
      HStack(spacing: 6) {
        if let site {
          AglynBrandPicture(model.mediaURL(site.favicon, hostID: site.id), size: 20, cornerRadius: 10) {
            AglynWorkspaceTile(name: site.name, logoURL: nil, colorHex: model.workspaceColor(model.workspace?.org?.id).color, selected: false, size: 20)
          }
        } else if let org = model.workspace?.org {
          PinTile(orgID: org.id, size: 20)
        }
        Text(name).font(AglynFont.strongSubheadline).lineLimit(1)
        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
      }
      // Figma Phone/Scope chip 11:313: a filled sunken capsule, no border, 6 points before the picture and 12 after (raised
      // with a hairline in the phone's bold look, AGL-3990).
      .padding(.leading, 6)
      .padding(.trailing, 12)
      .padding(.vertical, 4)
      .aglynPhoneChip()
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Switch, \(name)")
    .accessibilityIdentifier("scope-chip")
  }
}

/// Menu on a phone: the same grouped list as the Mac sidebar, under the scope's header.
struct MenuScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation

  var body: some View {
    let scope = ShellScope(model: model, navigation: navigation)
    VStack(spacing: 0) {
      if navigation.mode == .main {
        // Your AI and help sit in Menu on a phone, never floating over content (Figma 22:176, "Quick").
        HStack(spacing: 10) {
          if AssistSlot.available(model) {
            quick("\(model.brandName) AI", "sparkles", ai: true) { navigation.showAssist = true }
              .accessibilityIdentifier("menu-ai")
          }
          Menu {
            HelpMenuItems()
          } label: {
            quickLabel("Help and docs", "questionmark.circle")
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("menu-help")
        }
        .padding(EdgeInsets(top: 12, leading: 16, bottom: 4, trailing: 16))
        // The workspace and its ▾, the Mac sidebar's own header and menu (WorkspaceMenuItems): Workspace settings,
        // Members, Billing, Upgrade plan. In a site too, so a phone reaches them the one way a Mac does.
        WorkspaceButton()
          .padding(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
      }
      // A settings mode says where it is and leads back; the everyday Menu is under the scope chip.
      if navigation.mode != .main {
        ScopeHeader(scope: scope)
      }
      SidebarList(scope: scope, push: true)
    }
    // The list sits on the paper surface under the title, which stays on the page ground (Figma 22:176); in the bold
    // look the panel's top corners round and the ground carries the brand's glow (AGL-3990).
    .aglynPhonePanel()
    .aglynPhoneGround()
    .navigationTitle(scope.modeTitle ?? "Menu")
  }

  private func quick(_ title: String, _ icon: String, ai: Bool = false, action: @escaping () -> Void) -> some View {
    Button(action: action) { quickLabel(title, icon, ai: ai) }.buttonStyle(.plain)
  }

  /// One of Menu's two quick buttons: an icon and a label on a 44-point card.
  /// In the phone's bold look (AGL-3990) the AI card wears the brand's wash and its sparkle the gradient, and help's
  /// icon is the quiet secondary shade.
  private func quickLabel(_ title: String, _ icon: String, ai: Bool = false) -> some View {
    let bold = AglynThemeRuntime.shared.phoneBold
    let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
    return HStack(spacing: 10) {
      if ai {
        AglynAIGlyph(size: 17)
      } else {
        Image(systemName: icon).font(.system(size: 17)).foregroundStyle(bold ? AglynColor.secondaryText : AglynColor.accentIcon)
      }
      Text(title).font(.system(size: 15, weight: bold ? .semibold : .medium)).foregroundStyle(AglynColor.textPrimary).lineLimit(1)
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 14)
    .frame(maxWidth: .infinity, minHeight: 44)
    .background {
      if ai && bold { shape.fill(AglynBrandGradient.wash) } else { shape.fill(AglynColor.sunken) }
    }
    .contentShape(Rectangle())
  }
}

/// Your account on a phone: a sheet with the account menu's places (Figma Phone 2:7, "Account sheet").
struct AccountSheet: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation
  @Environment(\.dismiss) private var dismiss
  #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
  #endif
  @State private var confirmSignOut = false

  var body: some View {
    let identity = AccountIdentity(model: model)
    NavigationStack {
      List {
        Section {
          // The identity card (Figma Phone 21:234): your photo, name and address, and Edit profile.
          Button {
            dismiss()
            navigation.push(.screen(AccountPlaces.profileScreen, [:]))
          } label: {
            HStack(spacing: 14) {
              AglynAccountAvatar(initials: identity.initials, photoURL: identity.photoURL, size: 72)
              VStack(alignment: .leading, spacing: 2) {
                Text(identity.name).font(AglynFont.title3.weight(.semibold)).foregroundStyle(AglynColor.textPrimary)
                if let email = identity.email, email != identity.name {
                  Text(email).font(AglynFont.caption).foregroundStyle(AglynColor.secondaryText)
                }
                Text("Edit profile").font(AglynFont.subheadline.weight(.medium)).foregroundStyle(AglynColor.tint)
              }
              Spacer(minLength: 0)
              Image(systemName: "chevron.forward").font(.caption).foregroundStyle(.tertiary)
            }
          }
          .buttonStyle(.aglynRow)
          .disabled(model.registry.screen(AccountPlaces.profileScreen) == nil)
          .accessibilityIdentifier("account-edit-profile")
        }
        Section {
          ThemeRow()
          row("Theme settings", "paintpalette") { navigation.push(.themeSettings) }
          Button {
            dismiss()
            navigation.push(.notificationSettings)
          } label: {
            AglynRow("Notifications and sound", systemImage: "bell") {
              HStack(spacing: 6) {
                if let sound = identity.soundLabel { Text(sound).foregroundStyle(AglynColor.secondaryText) }
                Image(systemName: "chevron.forward").font(.caption).foregroundStyle(.tertiary)
              }
            }
          }
          .buttonStyle(.aglynRow)
          .accessibilityIdentifier("account-notifications")
          // The phone's tab bar is yours: remove, reorder and add areas (AGL-4006, Figma Account sheet 21:208).
          #if os(iOS)
            if sizeClass == .compact {
              row("Tab bar", "dock.rectangle") {
                Task { @MainActor in
                  try? await Task.sleep(nanoseconds: 350_000_000)
                  navigation.showTabBar = true
                }
              }
              .accessibilityIdentifier("account-tab-bar")
            }
          #endif
          row("Settings", "gearshape") { navigation.push(.settings) }
          // The workspace directory, from your photo on every screen of a phone (the rail's All workspaces tile on iPad
          // and the Mac): the switcher opens once this sheet has gone.
          row(AllWorkspaces.title, AllWorkspaces.systemImage) {
            Task { @MainActor in
              try? await Task.sleep(nanoseconds: 350_000_000)
              AllWorkspaces.open(navigation)
            }
          }
          .accessibilityIdentifier("account-all-workspaces")
          if model.registry.screen(AccountPlaces.marketplaceScreen) != nil {
            row("Marketplace", "storefront") { navigation.push(.screen(AccountPlaces.marketplaceScreen, [:])) }
          }
          if StaffConsole.offered(model.claims) {
            row(StaffConsole.title, StaffConsole.systemImage) { StaffConsole.open(model: model, navigation: navigation) }
              .accessibilityIdentifier("account-staff-console")
          }
          if let docs = AccountPlaces.documentation(model) { row("Documentation", "book") { navigation.openWeb(docs) } }
          if model.registry.screen(AccountPlaces.reportScreen) != nil {
            row("Report an issue", "flag") { navigation.push(.screen(AccountPlaces.reportScreen, [:])) }
          }
          // The console's user menu row of the same title (Console chrome row 3), opened once this sheet has gone.
          row(ContractValues.shared.consentOptOutTitle, PrivacyChoicesView.systemImage) {
            Task { @MainActor in
              try? await Task.sleep(nanoseconds: 350_000_000)
              navigation.showPrivacyChoices = true
            }
          }
          .accessibilityIdentifier("account-privacy-choices")
        }
        if let auth = model.auth {
          Section("Accounts") {
            ForEach(auth.accounts) { account in
              Button {
                Task { await auth.switchAccount(to: account.slot) }
                dismiss()
              } label: {
                HStack(spacing: 10) {
                  AglynAccountAvatar(
                    initials: identity.initials(of: account), photoURL: identity.photoURL(of: account), size: 28)
                  VStack(alignment: .leading, spacing: 1) {
                    Text(identity.name(of: account)).font(AglynFont.body)
                    if let email = identity.detail(of: account) {
                      Text(email).font(AglynFont.caption).foregroundStyle(.secondary)
                    }
                  }
                  Spacer()
                  if identity.isOnScreen(account) {
                    Image(systemName: "checkmark").foregroundStyle(AglynColor.tint)
                  }
                }
              }
              .buttonStyle(.aglynRow)
              .accessibilityIdentifier("account-\(account.email ?? account.slot)")
            }
            if auth.canAddAccounts {
              row("Add account", "person.badge.plus") {
                // The sheets take turns: this one closes, then Add account opens.
                Task { @MainActor in
                  try? await Task.sleep(nanoseconds: 350_000_000)
                  navigation.showAddAccount = true
                }
              }
              .accessibilityIdentifier("account-add")
            }
          }
        }
        Section {
          Button("Sign out", role: .destructive) { confirmSignOut = true }
            .accessibilityIdentifier("settings-sign-out")
        }
      }
      .navigationTitle("Account")
      #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
      .signOutConfirmation(isPresented: $confirmSignOut)
    }
  }

  private func row(_ title: String, _ icon: String, action: @escaping () -> Void) -> some View {
    Button {
      dismiss()
      action()
    } label: {
      AglynRow(title, systemImage: icon) {
        Image(systemName: "chevron.forward").font(.caption).foregroundStyle(.tertiary)
      }
    }
    .buttonStyle(.aglynRow)
  }
}

/// Theme on the phone's account sheet: light, dark or the system's.
private struct ThemeRow: View {
  @Environment(AppModel.self) private var model

  var body: some View {
    if let preferences = model.preferences {
      Picker(
        selection: Binding(
          get: { preferences.appTheme.appearance },
          set: { value in
            var theme = preferences.appTheme
            theme.appearance = value
            preferences.setAppTheme(theme)
          })
      ) {
        Text("Light").tag(AppAppearance.light)
        Text("Dark").tag(AppAppearance.dark)
        Text("Match system").tag(AppAppearance.system)
      } label: {
        Label("Theme", systemImage: "circle.lefthalf.filled")
      }
      .accessibilityIdentifier("account-theme")
    }
  }
}

/// One thing Create new can make where the window stands.
struct CreateAction: Identifiable {
  let id: String
  let label: String
  let icon: String
  let screen: String
  let params: [String: String]
  /// Why it cannot be made here, shown on the disabled item; nil when it can.
  let blocked: String?
}

extension ShellScope {
  /// What Create new lists for this scope, from the manifest's menu (`resolveCreateList`): an item of a plugin that is
  /// off is not offered; one the person's role, site role or plan stands in front of is listed disabled with why. An
  /// item whose screen this build lacks is left out.
  var createActions: [CreateAction] {
    let scope: NativeNavCreateScope = inSite ? .site : .workspace
    let items = NativeNav.manifest.create?.first(where: { $0.scope == scope })?.items ?? []
    let access = model.orgAccess
    let resolved = resolveCreateList(
      scope, enabledPluginIds: inSite ? sitePlugins : workspacePlugins,
      permissions: access.permissions(items.compactMap(\.permission)),
      features: access.features(items.compactMap(\.planFeature)), hostRole: inSite ? (hostAdmin ? "admin" : site?.role) : nil)
    return resolved.filter { model.registry.screen($0.screen) != nil }.map { item in
      CreateAction(
        id: item.id, label: item.label, icon: item.icon.apple, screen: item.screen, params: item.params ?? [:],
        blocked: item.blocked ? item.reason : nil)
    }
  }
}

/// Create new on a phone: the same items as a sheet.
struct CreateNewSheet: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    let scope = ShellScope(model: model, navigation: navigation)
    NavigationStack {
      List {
        Section(scope.site.map { "In \($0.name)" } ?? scope.org.map { "In \($0.name)" } ?? "") {
          ForEach(scope.createActions) { action in
            Button {
              dismiss()
              navigation.mode = .main
              navigation.push(.screen(action.screen, action.params))
            } label: {
              AglynRow(action.label, subtitle: action.blocked, systemImage: action.icon)
            }
            .buttonStyle(.aglynRow)
            .disabled(action.blocked != nil)
            .accessibilityIdentifier("create-\(action.id)")
          }
        }
        Section {
          Button {
            dismiss()
            navigation.showAddWorkspace = true
          } label: {
            AglynRow("Workspace", systemImage: "building.2")
          }
          .buttonStyle(.aglynRow)
        }
      }
      .navigationTitle("Create new")
      #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
    }
    .presentationDetents([.medium])
  }
}

/// Create new's items: the scope's makes, a blocked one disabled with its reason; then Add workspace.
struct CreateNewItems: View {
  @Environment(AppModel.self) private var model
  @Environment(ShellNavigation.self) private var navigation

  var body: some View {
    let scope = ShellScope(model: model, navigation: navigation)
    Section(scope.site.map { "In \($0.name)" } ?? scope.org.map { "In \($0.name)" } ?? "") {
      ForEach(scope.createActions) { action in
        Button {
          navigation.mode = .main
          navigation.push(.screen(action.screen, action.params))
        } label: {
          if let blocked = action.blocked {
            Label("\(action.label) — \(blocked)", systemImage: action.icon)
          } else {
            Label(action.label, systemImage: action.icon)
          }
        }
        .disabled(action.blocked != nil)
        .accessibilityIdentifier("create-\(action.id)")
      }
    }
    Section {
      Button("Workspace", systemImage: "building.2") { navigation.showAddWorkspace = true }
        .accessibilityIdentifier("create-workspace")
    }
  }
}
