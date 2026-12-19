import Foundation
import Observation

/// Which server the app talks to, and how.
public enum Connection: Equatable, Sendable {
  /// No server yet, or the last one signed this device out.
  case signedOut
  /// A server on this device that answers without credentials. The role is chosen in Settings.
  case local(ServerOrigin)
  /// A hosted workspace this device joined. The role comes from the server.
  case hosted(Session)

  public var origin: ServerOrigin? {
    switch self {
    case .signedOut: nil
    case .local(let origin): origin
    case .hosted(let session): session.origin
    }
  }

  public var session: Session? {
    if case .hosted(let session) = self { return session }
    return nil
  }

  /// The server's role in hosted mode; nil otherwise.
  public var role: Role? { session?.person.role }

  public func home(localRole: Role) -> HomeScreen {
    switch self {
    case .signedOut: .signIn
    case .local: localRole == .contributor ? .contributor : .briefing
    // Anything but a known owner gets the contributor screen, the one with less access.
    case .hosted(let session): session.person.role == .owner ? .briefing : .contributor
    }
  }

  /// The Settings role picker exists only in local mode.
  public var showsRolePicker: Bool {
    if case .local = self { return true }
    return false
  }

  /// People, invitations and agent keys are for hosted owners.
  public var managesPeople: Bool { role == .owner }
}

public enum HomeScreen: Equatable, Sendable {
  case signIn, briefing, contributor
}

/// Holds the connection, keeps the hosted session in the Keychain, and makes API clients for it.
@MainActor @Observable public final class SessionController {
  public private(set) var connection: Connection {
    didSet { if connection != oldValue { onConnectionChange?(connection) } }
  }
  /// Why the app returned to sign-in, shown there.
  public var notice: String?
  @ObservationIgnored public var onConnectionChange: (@MainActor (Connection) -> Void)?

  @ObservationIgnored let secrets: any SecretStore
  @ObservationIgnored let defaults: UserDefaults
  @ObservationIgnored public let keyring: DeviceKeyring
  @ObservationIgnored let transport: any HTTPTransport

  enum DefaultsKey {
    static let hostedServer = "hostedServer"
    /// The key Settings used for the server before hosted mode; a loopback value there means local mode.
    static let localServer = "serverURL"
  }

  public init(
    secrets: any SecretStore, defaults: UserDefaults, keyring: DeviceKeyring,
    transport: any HTTPTransport = URLSessionTransport()
  ) {
    self.secrets = secrets
    self.defaults = defaults
    self.keyring = keyring
    self.transport = transport
    connection = Self.restore(secrets: secrets, defaults: defaults)
  }

  static func restore(secrets: any SecretStore, defaults: UserDefaults) -> Connection {
    if let text = defaults.string(forKey: DefaultsKey.hostedServer), let url = URL(string: text),
      let origin = ServerOrigin(url: url),
      let data = try? secrets.read(service: SecretSlot.service(for: origin), account: SecretSlot.session),
      let session = try? Session.decode(data), session.origin == origin
    {
      return .hosted(session)
    }
    if let text = defaults.string(forKey: DefaultsKey.localServer),
      case .success(let origin) = ServerOrigin.parse(text), origin.isLoopback
    {
      return .local(origin)
    }
    return .signedOut
  }

  /// A client for the current server. It carries the device token only in hosted mode, and only to that origin.
  public func client() -> APIClient {
    guard let origin = connection.origin else {
      return APIClient(baseURL: URL(string: "http://localhost")!, transport: transport)
    }
    return APIClient(
      baseURL: origin.url, credential: connection.session?.credential, transport: transport,
      onUnauthorized: { @MainActor [weak self] in self?.unauthorized(from: origin) })
  }

  public var signer: (any AnswerSigner)? {
    connection.session.map { keyring.signer(for: $0.origin) }
  }

  public func setUp(server: ServerOrigin, code: String, name: String, deviceLabel: String) async -> Result<
    Session, ActionFailure
  > {
    let code = code.trimmed
    let name = name.trimmed
    guard !code.isEmpty else { return .failure(ActionFailure(message: "Enter the setup code.")) }
    guard !name.isEmpty else { return .failure(ActionFailure(message: "Enter your name.")) }
    return await register(server: server, deviceLabel: deviceLabel) { client, label, key throws(APIError) in
      try await client.setup(code: code, name: name, deviceLabel: label, signingKey: key)
    }
  }

  /// Joins with an invitation code. `name` is used for a person invitation and ignored for a device invitation.
  public func join(server: ServerOrigin, code: String, name: String, deviceLabel: String) async -> Result<
    Session, ActionFailure
  > {
    let code = InvitationCode.normalize(code)
    let name = name.trimmed
    guard !code.isEmpty else { return .failure(ActionFailure(message: "Enter the invitation code.")) }
    return await register(server: server, deviceLabel: deviceLabel) { client, label, key throws(APIError) in
      try await client.join(code: code, name: name.isEmpty ? nil : name, deviceLabel: label, signingKey: key)
    }
  }

  /// Creates a signing key, registers the device, and only on success replaces the current session and key.
  private func register(
    server: ServerOrigin, deviceLabel: String,
    _ call: (APIClient, String, String) async throws(APIError) -> SessionGrant
  ) async -> Result<Session, ActionFailure> {
    let label = deviceLabel.trimmed
    guard !label.isEmpty else { return .failure(ActionFailure(message: "Enter a name for this device.")) }
    // Setup and invitation codes are single-use: spending one on a device that cannot keep the session strands it.
    guard secrets.canStore(service: SecretSlot.service(for: server)) else {
      return .failure(ActionFailure(message: "This device can't store its sign-in securely, so nothing was sent."))
    }
    let key: DeviceKey
    do {
      key = try keyring.makeKey()
    } catch {
      return .failure(ActionFailure(message: error.message))
    }
    let client = APIClient(baseURL: server.url, transport: transport)
    let grant: SessionGrant
    do {
      grant = try await call(client, label, key.publicKeyBase64URL)
    } catch {
      return .failure(ActionFailure(message: error.registrationMessage(server: server)))
    }
    let session = Session(origin: server, grant: grant)
    do {
      clearStored()
      try keyring.store(key, for: server)
      try secrets.write(
        try Session.encode(session), service: SecretSlot.service(for: server), account: SecretSlot.session)
    } catch {
      clearStored()
      keyring.deleteKey(for: server)
      connection = .signedOut
      return .failure(
        ActionFailure(
          message: "The server accepted this device, but the device couldn't save its sign-in, so it stays signed out. "
            + "Join again with a new invitation code."))
    }
    defaults.set(server.description, forKey: DefaultsKey.hostedServer)
    defaults.removeObject(forKey: DefaultsKey.localServer)
    notice = nil
    connection = .hosted(session)
    return .success(session)
  }

  /// Uses a server on this device that answers without credentials. Clears any hosted session.
  public func connectLocal(_ origin: ServerOrigin) async -> Result<Void, ActionFailure> {
    guard origin.isLoopback else {
      return .failure(ActionFailure(message: "Local mode is only for a server on this device."))
    }
    let client = APIClient(baseURL: origin.url, transport: transport)
    do {
      _ = try await client.briefing()
    } catch {
      if error.code == .unauthorized {
        return .failure(ActionFailure(message: "This server needs a code to sign in.", codeRequired: true))
      }
      return .failure(ActionFailure(message: error.message(baseURL: origin.url)))
    }
    clearStored()
    defaults.set(origin.description, forKey: DefaultsKey.localServer)
    notice = nil
    connection = .local(origin)
    return .success(())
  }

  /// Forgets this device's token and key for the current server and returns to sign-in. The server still lists the
  /// device until an owner revokes it.
  public func signOut() {
    clearStored()
    defaults.removeObject(forKey: DefaultsKey.localServer)
    connection = .signedOut
  }

  /// Reloads the person and device from the server, so a changed role takes effect.
  public func refreshAccount() async {
    guard var session = connection.session else { return }
    guard let account = try? await client().me(), connection.session?.origin == session.origin else { return }
    session.person = account.person
    session.device = account.device
    try? secrets.write(
      try Session.encode(session), service: SecretSlot.service(for: session.origin), account: SecretSlot.session)
    connection = .hosted(session)
  }

  /// A 401 from the current server: the token is no longer valid there. A 401 from a server the app has since left
  /// changes nothing.
  func unauthorized(from origin: ServerOrigin) {
    guard connection.origin == origin else { return }
    clearStored()
    defaults.removeObject(forKey: DefaultsKey.localServer)
    notice = "\(origin.displayHost) signed this device out. Join again with a new invitation code."
    connection = .signedOut
  }

  private func clearStored() {
    if let origin = connection.session?.origin {
      try? secrets.delete(service: SecretSlot.service(for: origin), account: SecretSlot.session)
      keyring.deleteKey(for: origin)
    }
    defaults.removeObject(forKey: DefaultsKey.hostedServer)
  }
}

extension APIError {
  /// A sentence for a failed setup or join.
  func registrationMessage(server: ServerOrigin) -> String {
    switch code {
    case .invalidCode: "This code is not valid. It may be mistyped, used, expired or cancelled."
    case .setupUnavailable: "Setup is not available on this server."
    case .rateLimited: "Too many wrong codes. Try again in an hour."
    case .notFound: "\(server.displayHost) is not a hosted Wardroom server, or it runs in local mode."
    default: message(baseURL: server.url)
    }
  }
}
