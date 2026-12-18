#if os(macOS)
  import AppKit
  import SwiftUI
  import WardroomKit

  /// The menu bar icon with the number of items that need the owner.
  struct MenuBarLabel: View {
    let model: AppModel
    @AppStorage(SettingsKey.role) private var role = Role.owner
    var count: Int { model.briefing.menuSummary.count }
    var showsBriefing: Bool { model.session.connection.home(localRole: role) == .briefing }

    var body: some View {
      Label(showsBriefing ? "\(count)" : "", systemImage: showsBriefing && count > 0 ? "tray.full" : "tray")
        .labelStyle(.titleAndIcon)
        .accessibilityLabel(showsBriefing ? "Wardroom: \(count) need you" : "Wardroom")
        // The menu bar is always visible, so it keeps the count current even with the main window closed. Only an
        // owner has a briefing; restarting on each connection change points it at the current server.
        .task(id: showsBriefing ? model.session.connection : nil) {
          if showsBriefing { await model.briefing.poll() }
        }
    }
  }

  struct MenuBarContent: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow

    @AppStorage(SettingsKey.role) private var role = Role.owner

    var body: some View {
      let summary = model.briefing.menuSummary
      let home = model.session.connection.home(localRole: role)
      VStack(alignment: .leading, spacing: 8) {
        switch home {
        case .signIn:
          Text("Not signed in").font(.headline)
          Text("Join a workspace in the main window.").foregroundStyle(.secondary)
        case .contributor:
          Text("Ideas and questions").font(.headline)
          Text("Questions for you are in the main window.").foregroundStyle(.secondary)
        case .briefing:
          Text(summary.count == 1 ? "1 item needs you" : "\(summary.count) items need you")
            .font(.headline)
          if summary.count == 0 {
            Text("Nothing needs you right now.").foregroundStyle(.secondary)
          }
          ForEach(Array(summary.titles.enumerated()), id: \.offset) { _, title in
            Text(title).lineLimit(2)
          }
          if let message = model.briefing.errorMessage {
            Label(message, systemImage: "exclamationmark.triangle")
              .font(.footnote)
          }
        }
        Divider()
        Button("Open Wardroom") {
          openWindow(id: AppModel.mainWindowID)
          NSApp.activate()
        }
        .keyboardShortcut(.defaultAction)
      }
      .padding()
      .frame(width: 280, alignment: .leading)
      .task {
        if model.session.connection.home(localRole: role) == .briefing { await model.briefing.refresh() }
      }
    }
  }
#endif
