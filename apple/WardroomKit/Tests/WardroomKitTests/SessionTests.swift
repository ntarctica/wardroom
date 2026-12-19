import CryptoKit
import Foundation
import Testing

@testable import WardroomKit

/// Keeps secrets in memory, keyed by service and account.
final class MemorySecretStore: SecretStore, @unchecked Sendable {
  private let lock = NSLock()
  private var items: [String: Data] = [:]

  func read(service: String, account: String) throws(KeychainError) -> Data? {
    lock.withLock { items["\(service)|\(account)"] }
  }

  func write(_ data: Data, service: String, account: String) throws(KeychainError) {
    lock.withLock { items["\(service)|\(account)"] = data }
  }

  func delete(service: String, account: String) throws(KeychainError) {
    _ = lock.withLock { items.removeValue(forKey: "\(service)|\(account)") }
  }

  var services: Set<String> {
    lock.withLock { Set(items.keys.map { String($0.split(separator: "|")[0]) }) }
  }
}

/// Memory storage that refuses writes the test chooses, as the Keychain does in an unsigned build (-34018).
final class RefusingSecretStore: SecretStore, @unchecked Sendable {
  let memory = MemorySecretStore()
  let refuses: @Sendable (_ account: String) -> Bool

  init(refuses: @escaping @Sendable (_ account: String) -> Bool) {
    self.refuses = refuses
  }

  func read(service: String, account: String) throws(KeychainError) -> Data? {
    try memory.read(service: service, account: account)
  }

  func write(_ data: Data, service: String, account: String) throws(KeychainError) {
    if refuses(account) { throw KeychainError(status: -34018) }
    try memory.write(data, service: service, account: account)
  }

  func delete(service: String, account: String) throws(KeychainError) {
    try memory.delete(service: service, account: account)
  }
}

@MainActor @Suite struct SessionControllerTests {
  let transport = FakeTransport()
  let secrets = MemorySecretStore()
  let defaults = UserDefaults(suiteName: "wardroom-tests-\(UUID().uuidString)")!
  let auth = FakeAuthenticator(result: true)
  let other = ServerOrigin(url: URL(string: "https://other.example.dev")!)!
  let local = ServerOrigin(url: URL(string: "http://localhost:8787")!)!

  func makeController() -> SessionController {
    SessionController(
      secrets: secrets, defaults: defaults,
      keyring: DeviceKeyring(secrets: secrets, authenticator: auth, useSecureEnclave: false), transport: transport)
  }

  func join(_ controller: SessionController, _ origin: ServerOrigin = AuthExamples.origin, role: String = "owner")
    async throws -> Session
  {
    await transport.enqueue(200, AuthExamples.session(role: role))
    return try await controller.join(server: origin, code: " abcd2345 ", name: "Sam", deviceLabel: "Phone").get()
  }

  func makeController(secrets: any SecretStore) -> SessionController {
    SessionController(
      secrets: secrets, defaults: defaults,
      keyring: DeviceKeyring(secrets: secrets, authenticator: auth, useSecureEnclave: false), transport: transport)
  }

  @Test func storageThatRefusesWritesSendsNoSetupOrJoin() async {
    let controller = makeController(secrets: RefusingSecretStore(refuses: { _ in true }))
    let setup = await controller.setUp(
      server: AuthExamples.origin, code: "setup-code-setup-code-1", name: "Sam", deviceLabel: "Phone")
    let join = await controller.join(server: AuthExamples.origin, code: "ABCD2345", name: "Sam", deviceLabel: "Phone")
    for result in [setup, join] {
      guard case .failure(let failure) = result else {
        Issue.record("expected a failure")
        continue
      }
      #expect(failure.message == "This device can't store its sign-in securely, so nothing was sent.")
    }
    #expect(await transport.requests.isEmpty)
    #expect(controller.connection == .signedOut)
  }

  @Test func sessionThatCannotBeSavedReportsAPlainSentence() async {
    let secrets = RefusingSecretStore(refuses: { $0 == "session" })
    let controller = makeController(secrets: secrets)
    await transport.enqueue(200, AuthExamples.session())
    let result = await controller.join(server: AuthExamples.origin, code: "ABCD2345", name: "Sam", deviceLabel: "Phone")
    guard case .failure(let failure) = result else {
      Issue.record("expected a failure")
      return
    }
    #expect(
      failure.message
        == "The server accepted this device, but the device couldn't save its sign-in, so it stays signed out. "
        + "Join again with a new invitation code.")
    #expect(controller.connection == .signedOut)
    #expect(secrets.memory.services.isEmpty)
  }

  @Test func startsSignedOutWithNothingStored() {
    #expect(makeController().connection == .signedOut)
  }

  @Test func joinStoresSessionAndUsesRoleFromResponse() async throws {
    let controller = makeController()
    let session = try await join(controller, role: "contributor")
    #expect(session.origin == AuthExamples.origin)
    #expect(session.token == AuthExamples.token)
    #expect(session.person.role == .contributor)
    #expect(controller.connection == .hosted(session))
    #expect(secrets.services == ["wardroom:https://w.example.dev"])

    let reopened = makeController()
    #expect(reopened.connection == .hosted(session))
  }

  @Test func joinRequestBody() async throws {
    let controller = makeController()
    _ = try await join(controller)
    let request = try #require(await transport.requests.first)
    #expect(request.url?.absoluteString == "https://w.example.dev/api/v1/join")
    #expect(request.httpMethod == "POST")
    #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
    let body = try jsonBody(request)
    #expect(body.keys.sorted() == ["code", "deviceLabel", "name", "signingKey"])
    #expect(body["code"] as? String == "ABCD2345")
    #expect(body["name"] as? String == "Sam")
    #expect(body["deviceLabel"] as? String == "Phone")
    let encoded = try #require(body["signingKey"] as? String)
    let key = try #require(Base64URL.decode(encoded))
    #expect(key.count == 65)
    #expect(key.first == 0x04)
    _ = try P256.Signing.PublicKey(x963Representation: key)
    #expect(!encoded.contains("="))
  }

  @Test func joinWithoutNameOmitsIt() async throws {
    let controller = makeController()
    await transport.enqueue(200, AuthExamples.session())
    _ = try await controller.join(server: AuthExamples.origin, code: "ABCD2345", name: "  ", deviceLabel: "Mac").get()
    let body = try jsonBody(try #require(await transport.requests.first))
    #expect(body.keys.sorted() == ["code", "deviceLabel", "signingKey"])
  }

  @Test func setupRequestBody() async throws {
    let controller = makeController()
    await transport.enqueue(200, AuthExamples.session())
    let session = try await controller.setUp(
      server: AuthExamples.origin, code: " setup-code-setup-code-1 ", name: " Sam ", deviceLabel: "Mac"
    ).get()
    #expect(session.person.role == .owner)
    let request = try #require(await transport.requests.first)
    #expect(request.url?.absoluteString == "https://w.example.dev/api/v1/setup")
    let body = try jsonBody(request)
    #expect(body.keys.sorted() == ["code", "deviceLabel", "name", "signingKey"])
    #expect(body["code"] as? String == "setup-code-setup-code-1")
    #expect(body["name"] as? String == "Sam")
  }

  @Test func setupNeedsNameAndJoinNeedsCodeAndLabel() async {
    let controller = makeController()
    let noName = await controller.setUp(server: AuthExamples.origin, code: "c", name: " ", deviceLabel: "Mac")
    #expect((try? noName.get()) == nil)
    let noCode = await controller.join(server: AuthExamples.origin, code: " ", name: "Sam", deviceLabel: "Mac")
    #expect((try? noCode.get()) == nil)
    let noLabel = await controller.join(server: AuthExamples.origin, code: "c", name: "Sam", deviceLabel: "")
    #expect((try? noLabel.get()) == nil)
    #expect(await transport.requests.isEmpty)
  }

  @Test func refusedJoinKeepsTheCurrentSession() async throws {
    let controller = makeController()
    let session = try await join(controller)
    await transport.enqueue(403, #"{"error": {"code": "invalid_code", "message": "Invalid code."}}"#)
    let result = await controller.join(server: other, code: "ZZZZ2345", name: "Sam", deviceLabel: "Phone")
    guard case .failure(let failure) = result else {
      Issue.record("expected a failure")
      return
    }
    #expect(failure.message.contains("not valid"))
    #expect(controller.connection == .hosted(session))
    #expect(secrets.services == ["wardroom:https://w.example.dev"])
  }

  @Test func joiningAnotherServerClearsTheOldSession() async throws {
    let controller = makeController()
    _ = try await join(controller)
    let second = try await join(controller, other)
    #expect(controller.connection == .hosted(second))
    #expect(secrets.services == ["wardroom:https://other.example.dev"])
    #expect(controller.client().credential?.origin == other)
    #expect(controller.client().baseURL == other.url)
  }

  @Test func clientSendsTheTokenToTheSessionOrigin() async throws {
    let controller = makeController()
    _ = try await join(controller)
    _ = try await controller.client().briefing()
    let request = try #require(await transport.requests.last)
    #expect(request.url?.absoluteString == "https://w.example.dev/api/v1/briefing")
    #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer \(AuthExamples.token)")
  }

  @Test func unauthorizedClearsTheSessionAndReturnsToSignIn() async throws {
    let controller = makeController()
    _ = try await join(controller)
    await transport.enqueue(401, AuthExamples.unauthorized)
    _ = try? await controller.client().briefing()
    #expect(controller.connection == .signedOut)
    #expect(controller.connection.home(localRole: .owner) == .signIn)
    #expect(secrets.services.isEmpty)
    #expect(controller.notice != nil)
    #expect(makeController().connection == .signedOut)
  }

  @Test func unauthorizedFromAFormerServerKeepsTheNewSession() async throws {
    let controller = makeController()
    _ = try await join(controller)
    let stale = controller.client()
    let second = try await join(controller, other)
    await transport.enqueue(401, AuthExamples.unauthorized)
    _ = try? await stale.briefing()
    #expect(controller.connection == .hosted(second))
  }

  @Test func signOutClearsTheSession() async throws {
    let controller = makeController()
    _ = try await join(controller)
    controller.signOut()
    #expect(controller.connection == .signedOut)
    #expect(secrets.services.isEmpty)
    #expect(controller.client().credential == nil)
  }

  @Test func localServerAnswersWithoutCredentials() async throws {
    let controller = makeController()
    await transport.enqueue(200, Examples.emptyBriefing)
    try await controller.connectLocal(local).get()
    #expect(controller.connection == .local(local))
    #expect(await transport.paths() == ["GET /api/v1/briefing"])
    #expect(await transport.requests.first?.value(forHTTPHeaderField: "Authorization") == nil)
    #expect(makeController().connection == .local(local))
  }

  @Test func localModeNeedsALoopbackServerThatAnswersWithoutCredentials() async throws {
    let controller = makeController()
    #expect((try? await controller.connectLocal(AuthExamples.origin).get()) == nil)
    #expect(await transport.requests.isEmpty)
    await transport.enqueue(401, AuthExamples.unauthorized)
    #expect((try? await controller.connectLocal(local).get()) == nil)
    #expect(controller.connection == .signedOut)
  }

  @Test func loopbackServerThatNeedsCredentialsAsksForACode() async {
    let controller = makeController()
    await transport.enqueue(401, AuthExamples.unauthorized)
    let result = await controller.connectLocal(local)
    guard case .failure(let failure) = result else {
      Issue.record("expected a failure")
      return
    }
    #expect(failure.codeRequired)
    #expect(failure.message == "This server needs a code to sign in.")
    #expect(controller.connection == .signedOut)
  }

  @Test func unreachableLoopbackServerDoesNotAskForACode() async {
    let controller = SessionController(
      secrets: secrets, defaults: defaults,
      keyring: DeviceKeyring(secrets: secrets, authenticator: auth, useSecureEnclave: false),
      transport: UnreachableTransport())
    guard case .failure(let failure) = await controller.connectLocal(local) else {
      Issue.record("expected a failure")
      return
    }
    #expect(!failure.codeRequired)
  }

  @Test func signInJoinSendsTheJoinRequest() async throws {
    let controller = makeController()
    await transport.enqueue(200, AuthExamples.session())
    try await controller.signIn(
      server: AuthExamples.origin, route: .join(code: "ABCD2345"), name: "Sam", deviceLabel: "Phone"
    ).get()
    #expect(await transport.paths() == ["POST /api/v1/join"])
    let body = try jsonBody(try #require(await transport.requests.first))
    #expect(body["code"] as? String == "ABCD2345")
    #expect(controller.connection.session?.origin == AuthExamples.origin)
  }

  @Test func signInSetUpSendsTheSetupRequest() async throws {
    let controller = makeController()
    await transport.enqueue(200, AuthExamples.session())
    let code = "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z-_Ab3dEf6hI"
    try await controller.signIn(
      server: AuthExamples.origin, route: .setUp(code: code), name: "Sam", deviceLabel: "Phone"
    ).get()
    #expect(await transport.paths() == ["POST /api/v1/setup"])
    let body = try jsonBody(try #require(await transport.requests.first))
    #expect(body["code"] as? String == code)
  }

  @Test func signInLocalConnectsWithoutCredentials() async throws {
    let controller = makeController()
    await transport.enqueue(200, Examples.emptyBriefing)
    try await controller.signIn(server: local, route: .local, name: "", deviceLabel: "").get()
    #expect(controller.connection == .local(local))
  }

  @Test func changingToLocalClearsTheHostedSession() async throws {
    let controller = makeController()
    _ = try await join(controller)
    await transport.enqueue(200, Examples.emptyBriefing)
    try await controller.connectLocal(local).get()
    #expect(controller.connection == .local(local))
    #expect(secrets.services.isEmpty)
    #expect(controller.client().credential == nil)
  }

  @Test func refreshUpdatesRoleFromTheServer() async throws {
    let controller = makeController()
    _ = try await join(controller)
    await transport.enqueue(200, AuthExamples.me(role: "contributor"))
    await controller.refreshAccount()
    #expect(controller.connection.role == .contributor)
    #expect(makeController().connection.role == .contributor)
  }

  @Test func connectionChangesAreReported() async throws {
    let controller = makeController()
    let seen = Recorder()
    controller.onConnectionChange = { seen.values.append($0) }
    let session = try await join(controller)
    controller.signOut()
    #expect(seen.values == [.hosted(session), .signedOut])
  }
}

@MainActor final class Recorder {
  var values: [Connection] = []
}

@Suite struct HomeScreenTests {
  func session(_ role: Role) throws -> Session {
    let grant = try WardroomJSON.decoder.decode(
      SessionGrant.self, from: Data(AuthExamples.session(role: role.rawValue).utf8))
    return Session(origin: AuthExamples.origin, grant: grant)
  }

  @Test func signedOutShowsSignIn() {
    #expect(Connection.signedOut.home(localRole: .owner) == .signIn)
    #expect(!Connection.signedOut.showsRolePicker)
    #expect(!Connection.signedOut.managesPeople)
  }

  @Test func localModeFollowsTheChosenRole() {
    let local = Connection.local(ServerOrigin(url: URL(string: "http://localhost:8787")!)!)
    #expect(local.home(localRole: .owner) == .briefing)
    #expect(local.home(localRole: .contributor) == .contributor)
    #expect(local.showsRolePicker)
    #expect(!local.managesPeople)
  }

  @Test func hostedModeFollowsTheServerRole() throws {
    let owner = Connection.hosted(try session(.owner))
    #expect(owner.home(localRole: .contributor) == .briefing)
    #expect(owner.managesPeople)
    #expect(!owner.showsRolePicker)
    let contributor = Connection.hosted(try session(.contributor))
    #expect(contributor.home(localRole: .owner) == .contributor)
    #expect(!contributor.managesPeople)
    let unknown = Connection.hosted(try session(.unknown))
    #expect(unknown.home(localRole: .owner) == .contributor)
    #expect(!unknown.managesPeople)
  }
}
