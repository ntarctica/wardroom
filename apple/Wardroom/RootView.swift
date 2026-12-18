import SwiftUI
import WardroomKit

/// Sign-in, the owner's briefing or the contributor view. Hosted, the server's role decides; local, Settings does.
struct RootView: View {
  @Environment(AppModel.self) private var model
  @AppStorage(SettingsKey.role) private var role = Role.owner

  var body: some View {
    Group {
      switch model.session.connection.home(localRole: role) {
      case .signIn:
        NavigationStack { JoinView() }
      case .briefing: OwnerView()
      case .contributor: ContributorScreen()
      }
    }
    // A role or name changed on the server shows on the next launch or server change.
    .task(id: model.session.connection.origin) { await model.session.refreshAccount() }
    .sheet(isPresented: pendingJoinShown) {
      NavigationStack {
        JoinView(link: model.pendingJoin, isSheet: true)
          .id(model.pendingJoin.map { "\($0.server) \($0.code)" })
      }
      .sheetFrame()
    }
    .alert("Invitation Link", isPresented: linkErrorShown) {
      Button("OK") { model.linkError = nil }
    } message: {
      Text(model.linkError ?? "")
    }
    .onOpenURL { model.open($0) }
  }

  private var pendingJoinShown: Binding<Bool> {
    Binding(get: { model.pendingJoin != nil }, set: { if !$0 { model.pendingJoin = nil } })
  }

  private var linkErrorShown: Binding<Bool> {
    Binding(get: { model.linkError != nil }, set: { if !$0 { model.linkError = nil } })
  }
}
