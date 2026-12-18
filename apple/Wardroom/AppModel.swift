import Foundation
import Observation
import WardroomKit

enum Role: String, CaseIterable, Identifiable {
  case owner, contributor
  var id: String { rawValue }
  var title: String {
    switch self {
    case .owner: "Owner"
    case .contributor: "Contributor"
    }
  }
}

enum SettingsKey {
  static let serverURL = "serverURL"
  static let role = "role"
}

/// The two stores, pointed at the server from Settings.
@MainActor @Observable final class AppModel {
  static let mainWindowID = "main"

  let briefing: BriefingStore
  let contributor: ContributorStore

  init() {
    let saved = UserDefaults.standard.string(forKey: SettingsKey.serverURL) ?? ServerURL.defaultString
    let client = APIClient(baseURL: Self.url(saved))
    let authenticator = LocalDeviceAuthenticator()
    briefing = BriefingStore(client: client, authenticator: authenticator)
    contributor = ContributorStore(client: client, authenticator: authenticator)
  }

  static func url(_ string: String) -> URL {
    ServerURL.parse(string) ?? URL(string: ServerURL.defaultString)!
  }

  /// Points both stores at a new server. Unparseable text keeps the current server.
  func setServer(_ string: String) {
    guard let url = ServerURL.parse(string), url != briefing.client.baseURL else { return }
    let client = APIClient(baseURL: url)
    briefing.client = client
    contributor.client = client
  }

  var role: Role {
    Role(rawValue: UserDefaults.standard.string(forKey: SettingsKey.role) ?? "") ?? .owner
  }

  func refresh() async {
    switch role {
    case .owner: await briefing.refresh()
    case .contributor: await contributor.refresh()
    }
  }
}
