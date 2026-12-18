#if os(macOS)
  import AppKit
  import SwiftUI
  import WardroomKit

  /// The menu bar icon with the number of items that need the owner.
  struct MenuBarLabel: View {
    let model: AppModel
    var count: Int { model.briefing.menuSummary.count }

    var body: some View {
      Label("\(count)", systemImage: count > 0 ? "tray.full" : "tray")
        .labelStyle(.titleAndIcon)
        .accessibilityLabel("Wardroom: \(count) need you")
        // The menu bar is always visible, so it keeps the count current even with the main window closed.
        .task { await model.briefing.poll() }
    }
  }

  struct MenuBarContent: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow

    var body: some View {
      let summary = model.briefing.menuSummary
      VStack(alignment: .leading, spacing: 8) {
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
        Divider()
        Button("Open Wardroom") {
          openWindow(id: AppModel.mainWindowID)
          NSApp.activate()
        }
        .keyboardShortcut(.defaultAction)
      }
      .padding()
      .frame(width: 280, alignment: .leading)
      .task { await model.briefing.refresh() }
    }
  }
#endif
