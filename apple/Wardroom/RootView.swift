import SwiftUI
import WardroomKit

/// Shows the owner's briefing or the contributor view, following the role in Settings.
struct RootView: View {
  @Environment(AppModel.self) private var model
  @AppStorage(SettingsKey.serverURL) private var serverURL = ServerURL.defaultString
  @AppStorage(SettingsKey.role) private var role = Role.owner

  var body: some View {
    Group {
      switch role {
      case .owner: OwnerView()
      case .contributor: ContributorScreen()
      }
    }
    .onChange(of: serverURL, initial: true) { _, url in
      model.setServer(url)
      Task { await model.refresh() }
    }
  }
}
