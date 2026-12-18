import SwiftUI
import WardroomKit

@main
struct WardroomApp: App {
  @State private var model = AppModel()

  var body: some Scene {
    #if os(macOS)
      Window("Wardroom", id: AppModel.mainWindowID) {
        RootView()
          .environment(model)
          .frame(minWidth: 640, minHeight: 420)
      }
      .commands { RefreshCommands(model: model) }

      Settings {
        SettingsView()
          .environment(model)
          .frame(width: 420)
      }

      MenuBarExtra {
        MenuBarContent()
          .environment(model)
      } label: {
        MenuBarLabel(model: model)
      }
      .menuBarExtraStyle(.window)
    #else
      WindowGroup(id: AppModel.mainWindowID) {
        RootView()
          .environment(model)
      }
    #endif
  }
}

#if os(macOS)
  /// Command-R refreshes the view for the current role.
  struct RefreshCommands: Commands {
    let model: AppModel

    var body: some Commands {
      CommandGroup(after: .toolbar) {
        Button("Refresh") {
          Task { await model.refresh() }
        }
        .keyboardShortcut("r", modifiers: .command)
      }
    }
  }
#endif
