import Foundation
import Testing

@testable import WardroomKit

@MainActor @Suite struct PeopleStoreTests {
  let transport = FakeTransport()

  func makeStore() -> PeopleStore {
    PeopleStore(
      client: APIClient(
        baseURL: AuthExamples.origin.url,
        credential: DeviceCredential(origin: AuthExamples.origin, token: AuthExamples.token), transport: transport))
  }

  @Test func refreshLoadsPeopleAndPendingInvitations() async throws {
    let store = makeStore()
    await transport.enqueue(200, AuthExamples.people)
    await transport.enqueue(200, AuthExamples.invitations)
    await store.refresh()
    #expect(await transport.paths() == ["GET /api/v1/people", "GET /api/v1/invitations"])
    #expect(store.members.map(\.name) == ["Sam", "Alex"])
    #expect(store.members[0].devices.map(\.label) == ["Phone"])
    #expect(store.members[0].agentKeys.first?.lastUsedAt != nil)
    #expect(store.members[0].agentKeys.first?.key == nil)
    #expect(store.members[0].agentKeys.first?.createdByDevice == "dev_0123456789abcdef")
    #expect(store.members[1].revokedAt != nil)
    #expect(store.invitations.map(\.kind) == [.device])
    #expect(store.invitations.first?.createdByDevice == "dev_0123456789abcdef")
    #expect(store.errorMessage == nil)
  }

  @Test func invitePersonPostsKindAndRole() async throws {
    let store = makeStore()
    await transport.enqueue(201, AuthExamples.personInvitation)
    let invitation = try #require(await store.invitePerson(role: .contributor))
    #expect(invitation.code == "ABCD2345")
    // Invitations from servers before createdByDevice still decode.
    #expect(invitation.createdByDevice == nil)
    #expect(invitation.link?.hasPrefix("wardroom://join?") == true)
    #expect(await transport.paths().first == "POST /api/v1/invitations")
    let body = try jsonBody(await transport.requests[0])
    #expect(body as NSDictionary == ["kind": "person", "role": "contributor"])
  }

  @Test func deviceInvitationForAPersonOrForMe() async throws {
    let store = makeStore()
    await transport.enqueue(201, AuthExamples.deviceInvitation)
    _ = await store.inviteDevice(personID: "per_2222222222222222")
    await transport.enqueue(201, AuthExamples.deviceInvitation)
    _ = await store.inviteDevice(personID: nil)
    let requests = await transport.requests.filter { $0.httpMethod == "POST" }
    #expect(try jsonBody(requests[0]) as NSDictionary == ["kind": "device", "personId": "per_2222222222222222"])
    #expect(try jsonBody(requests[1]) as NSDictionary == ["kind": "device"])
  }

  @Test func createAgentKeyReturnsTheKeyOnce() async throws {
    let store = makeStore()
    await transport.enqueue(201, AuthExamples.newAgentKey)
    let key = try #require(await store.createAgentKey(label: "  Claude Code "))
    #expect(key.key == "wda_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB")
    #expect(await transport.paths().first == "POST /api/v1/agent-keys")
    #expect(try jsonBody(await transport.requests[0]) as NSDictionary == ["label": "Claude Code"])
  }

  @Test func emptyAgentKeyLabelIsRefusedWithoutRequest() async {
    let store = makeStore()
    #expect(await store.createAgentKey(label: " ") == nil)
    #expect(store.errorMessage != nil)
    #expect(await transport.requests.isEmpty)
  }

  @Test func revokePostsToEachPathThenRefreshes() async throws {
    let store = makeStore()
    await transport.setFallback(200, AuthExamples.people)
    await transport.enqueue(200, AuthExamples.person())
    #expect(await store.revoke(.person("per_1")))
    await transport.enqueue(200, AuthExamples.device)
    #expect(await store.revoke(.device("dev_1")))
    await transport.enqueue(200, AuthExamples.agentKey)
    #expect(await store.revoke(.agentKey("key_1")))
    await transport.enqueue(200, AuthExamples.deviceInvitation)
    #expect(await store.revoke(.invitation("inv_1")))
    let posts = await transport.requests.filter { $0.httpMethod == "POST" }
    #expect(
      posts.map { $0.url?.path ?? "" } == [
        "/api/v1/people/per_1/revoke", "/api/v1/devices/dev_1/revoke", "/api/v1/agent-keys/key_1/revoke",
        "/api/v1/invitations/inv_1/revoke",
      ])
    for post in posts { #expect(try jsonBody(post).isEmpty) }
  }

  @Test func lastOwnerRefusalSurfaces() async {
    let store = makeStore()
    await transport.enqueue(409, #"{"error": {"code": "last_owner", "message": "Last owner device."}}"#)
    #expect(!(await store.revoke(.device("dev_1"))))
    #expect(store.errorMessage?.isEmpty == false)
  }
}

@Suite struct AgentSetupTests {
  let setup = AgentSetup(origin: AuthExamples.origin, key: "wda_KEY")

  /// The shell expands a variable inside double quotes before Claude Code sees it, so an environment-variable form
  /// would store the key just the same; the app offers only the plain command.
  @Test func claudeCodeCommand() {
    #expect(
      setup.claudeCode
        == #"claude mcp add --transport http wardroom https://w.example.dev/mcp --header "Authorization: Bearer wda_KEY""#
    )
  }

  @Test func codexConfig() {
    #expect(setup.exportLine == "export WARDROOM_KEY=wda_KEY")
    #expect(
      setup.codexConfig == """
        [mcp_servers.wardroom]
        url = "https://w.example.dev/mcp"
        bearer_token_env_var = "WARDROOM_KEY"
        """)
  }
}

@Suite struct AuthDecodingTests {
  @Test func newAuthErrorCodesMap() throws {
    let codes: [String: ErrorCode] = [
      "unauthorized": .unauthorized, "forbidden_role": .forbiddenRole, "invalid_code": .invalidCode,
      "setup_unavailable": .setupUnavailable, "signature_required": .signatureRequired,
      "invalid_signature": .invalidSignature, "rate_limited": .rateLimited, "stale_challenge": .staleChallenge,
      "not_high_risk": .notHighRisk, "last_owner": .lastOwner,
    ]
    for (raw, code) in codes {
      #expect(ErrorCode(rawValue: raw) == code)
    }
  }

  @Test func sessionRoundTripsForStorage() throws {
    let grant = try WardroomJSON.decoder.decode(SessionGrant.self, from: Data(AuthExamples.session().utf8))
    let session = Session(origin: AuthExamples.origin, grant: grant)
    let data = try Session.encode(session)
    #expect(try Session.decode(data) == session)
  }
}
