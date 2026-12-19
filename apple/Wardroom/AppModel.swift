import Foundation
import Observation
import WardroomKit

enum SettingsKey {
  /// The role chosen in Settings; used only in local mode.
  static let role = "role"
}

/// The session and the stores, kept pointed at the current server.
@MainActor @Observable final class AppModel {
  static let mainWindowID = "main"

  let session: SessionController
  let briefing: BriefingStore
  let contributor: ContributorStore
  let people: PeopleStore
  /// An invitation or setup link opened while the app runs, waiting for the person to confirm it.
  var pendingJoin: JoinLink?
  var linkError: String?

  init() {
    let authenticator = LocalDeviceAuthenticator()
    let secrets = KeychainSecretStore()
    session = SessionController(
      secrets: secrets, defaults: .standard,
      keyring: DeviceKeyring(secrets: secrets, authenticator: authenticator))
    let client = session.client()
    briefing = BriefingStore(client: client, authenticator: authenticator)
    contributor = ContributorStore(client: client, authenticator: authenticator)
    people = PeopleStore(client: client)
    briefing.signer = session.signer
    contributor.signer = session.signer
    session.onConnectionChange = { [weak self] _ in self?.connectionChanged() }
  }

  /// A new server or account: new clients, nothing left over from the previous server.
  private func connectionChanged() {
    let client = session.client()
    briefing.client = client
    contributor.client = client
    people.client = client
    briefing.signer = session.signer
    contributor.signer = session.signer
    briefing.reset()
    contributor.reset()
    people.reset()
  }

  var localRole: Role {
    Role(rawValue: UserDefaults.standard.string(forKey: SettingsKey.role) ?? "") ?? .owner
  }

  var home: HomeScreen { session.connection.home(localRole: localRole) }

  func refresh() async {
    switch home {
    case .briefing: await briefing.refresh()
    case .contributor: await contributor.refresh()
    case .signIn: break
    }
  }

  func open(_ url: URL) {
    switch JoinLink.parse(url) {
    case .success(let link):
      linkError = nil
      pendingJoin = link
    case .failure(let error):
      linkError = error.message
    }
  }
}
