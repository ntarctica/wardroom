import Foundation
import Testing

@testable import WardroomKit

@Suite struct ServerOriginTests {
  func parse(_ text: String) -> ServerOrigin? {
    try? ServerOrigin.parse(text).get()
  }

  @Test func httpsServerKeepsOnlyItsOrigin() throws {
    let origin = try #require(parse(" https://W.Example.dev/mcp?x=1 "))
    #expect(origin.url.absoluteString == "https://w.example.dev")
    #expect(origin.displayHost == "w.example.dev")
    #expect(!origin.isLoopback)
  }

  @Test func defaultPortIsDroppedAndOtherPortsKept() {
    #expect(parse("https://w.example.dev:443")?.url.absoluteString == "https://w.example.dev")
    #expect(parse("https://w.example.dev:8443")?.url.absoluteString == "https://w.example.dev:8443")
    #expect(parse("https://w.example.dev:8443")?.displayHost == "w.example.dev:8443")
  }

  @Test func missingSchemeIsHttpsExceptForLoopback() {
    #expect(parse("w.example.dev")?.url.absoluteString == "https://w.example.dev")
    #expect(parse("  localhost:8787 ")?.url.absoluteString == "http://localhost:8787")
  }

  @Test(arguments: ["http://w.example.dev", "http://192.168.1.5:8787", "http://localhost.example.dev"])
  func plainHTTPIsRefusedForOtherHosts(text: String) {
    #expect(throws: ServerAddressError.insecure) { try ServerOrigin.parse(text).get() }
  }

  @Test(arguments: ["http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"])
  func plainHTTPIsAllowedForLoopback(text: String) throws {
    let origin = try #require(parse(text))
    #expect(origin.isLoopback)
    #expect(origin.url.absoluteString == text)
  }

  @Test func emptyAndOtherSchemesAreRefused() {
    #expect(throws: ServerAddressError.empty) { try ServerOrigin.parse("  ").get() }
    #expect(throws: ServerAddressError.invalid) { try ServerOrigin.parse("ftp://w.example.dev").get() }
    #expect(throws: ServerAddressError.invalid) { try ServerOrigin.parse("https://").get() }
  }

  @Test func originOfURLIgnoresPathAndCase() {
    let a = ServerOrigin(url: URL(string: "https://W.example.dev/api/v1/briefing")!)
    #expect(a == AuthExamples.origin)
    #expect(ServerOrigin(url: URL(string: "http://w.example.dev/api/v1/briefing")!) == nil)
  }

  @Test func originRoundTripsThroughCodable() throws {
    let data = try JSONEncoder().encode(AuthExamples.origin)
    #expect(String(decoding: data, as: UTF8.self) == #""https:\/\/w.example.dev""#)
    #expect(try JSONDecoder().decode(ServerOrigin.self, from: data) == AuthExamples.origin)
  }
}

@Suite struct JoinLinkTests {
  @Test func parsesServerAndCode() throws {
    let url = URL(string: "wardroom://join?server=https%3A%2F%2Fw.example.dev&code=abcd2345")!
    let link = try JoinLink.parse(url).get()
    #expect(link.server == AuthExamples.origin)
    #expect(link.code == "ABCD2345")
    #expect(link.kind == .join)
  }

  @Test func setupLinkKeepsTheCodeExactly() throws {
    let code = "Ab3d-_Ef6hIj9kLm2nOp5qRs8tUv1wXy4zAb3dEf6hI"
    #expect(code.count == 43)
    let url = URL(string: "wardroom://setup?server=https%3A%2F%2Fw.example.dev&code=\(code)")!
    let link = try JoinLink.parse(url).get()
    #expect(link == JoinLink(server: AuthExamples.origin, code: code, kind: .setUp))
  }

  @Test func setupLinkAcceptsALoopbackServer() throws {
    let code = String(repeating: "a", count: 43)
    let url = URL(string: "wardroom://setup?server=http%3A%2F%2Flocalhost%3A8787&code=\(code)")!
    let link = try JoinLink.parse(url).get()
    #expect(link.server.description == "http://localhost:8787")
    #expect(link.kind == .setUp)
    #expect(link.code == code)
  }

  @Test func setupLinkRefusesPlainHTTPToAnotherHost() {
    let url = URL(
      string: "wardroom://setup?server=http%3A%2F%2Fw.example.dev&code=\(String(repeating: "a", count: 43))")!
    #expect(throws: JoinLinkError.server(.insecure)) { try JoinLink.parse(url).get() }
  }

  @Test func setupLinkWithoutACodeIsRefused() {
    #expect(throws: JoinLinkError.missingCode) {
      try JoinLink.parse(URL(string: "wardroom://setup?server=https%3A%2F%2Fw.example.dev&code=%20")!).get()
    }
    #expect(throws: JoinLinkError.missingCode) {
      try JoinLink.parse(URL(string: "wardroom://SETUP?server=https%3A%2F%2Fw.example.dev")!).get()
    }
  }

  @Test func setupLinkNeedsASetupLengthCode() {
    // A hidden code must be a setup code: an 8-character one would join as an invitation behind a "Set Up" screen.
    for code in ["ABCD2345", String(repeating: "a", count: 21)] {
      let url = URL(string: "wardroom://setup?server=https%3A%2F%2Fw.example.dev&code=\(code)")!
      #expect(throws: JoinLinkError.invalidCode) { try JoinLink.parse(url).get() }
    }
  }

  @Test func linkWithAPathIsRefused() {
    let code = String(repeating: "a", count: 43)
    #expect(throws: JoinLinkError.notJoinLink) {
      try JoinLink.parse(URL(string: "wardroom://setup/x?server=https%3A%2F%2Fw.example.dev&code=\(code)")!).get()
    }
    let slash = URL(string: "wardroom://setup/?server=https%3A%2F%2Fw.example.dev&code=\(code)")!
    #expect((try? JoinLink.parse(slash).get())?.kind == .setUp)
  }

  @Test func repeatedParametersTakeTheFirstValue() throws {
    let first = "Ab3d-_Ef6hIj9kLm2nOp5qRs8tUv1wXy4zAb3dEf6hI"
    let url = URL(
      string: "wardroom://setup?server=https%3A%2F%2Fw.example.dev&code=\(first)"
        + "&code=\(String(repeating: "b", count: 43))&server=https%3A%2F%2Fother.example.dev")!
    let link = try JoinLink.parse(url).get()
    #expect(link.server == AuthExamples.origin)
    #expect(link.code == first)
  }

  @Test func refusesPlainHTTPServer() {
    let url = URL(string: "wardroom://join?server=http%3A%2F%2Fw.example.dev&code=ABCD2345")!
    #expect(throws: JoinLinkError.server(.insecure)) { try JoinLink.parse(url).get() }
  }

  @Test func refusesOtherLinks() {
    #expect(throws: JoinLinkError.notJoinLink) {
      try JoinLink.parse(URL(string: "https://w.example.dev/join?code=A")!).get()
    }
    #expect(throws: JoinLinkError.notJoinLink) {
      try JoinLink.parse(URL(string: "wardroom://other?server=https%3A%2F%2Fw.example.dev&code=A")!).get()
    }
    #expect(throws: JoinLinkError.missingCode) {
      try JoinLink.parse(URL(string: "wardroom://join?server=https%3A%2F%2Fw.example.dev")!).get()
    }
  }
}

@Suite struct CredentialTests {
  let transport = FakeTransport()
  let credential = DeviceCredential(origin: AuthExamples.origin, token: AuthExamples.token)

  @Test func tokenIsSentToTheOriginItWasIssuedFor() async throws {
    let client = APIClient(baseURL: AuthExamples.origin.url, credential: credential, transport: transport)
    _ = try await client.briefing()
    let request = try #require(await transport.requests.first)
    #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer \(AuthExamples.token)")
  }

  @Test(arguments: [
    "https://other.example.dev", "https://w.example.dev:8443", "http://w.example.dev", "http://localhost:8787",
  ])
  func tokenIsNeverSentToAnotherOrigin(base: String) async throws {
    let client = APIClient(baseURL: URL(string: base)!, credential: credential, transport: transport)
    _ = try? await client.briefing()
    _ = try? await client.answer(id: "itm_1", choice: "a", text: nil)
    let requests = await transport.requests
    #expect(requests.count == 2)
    for request in requests {
      #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
    }
  }

  @Test func noCredentialSendsNoAuthorization() async throws {
    let client = APIClient(baseURL: AuthExamples.origin.url, transport: transport)
    _ = try await client.briefing()
    #expect(await transport.requests.first?.value(forHTTPHeaderField: "Authorization") == nil)
  }

  @Test func unauthorizedCallsHandlerAndThrows() async throws {
    let calls = Counter()
    let client = APIClient(
      baseURL: AuthExamples.origin.url, credential: credential, transport: transport,
      onUnauthorized: { await calls.increment() })
    await transport.enqueue(401, AuthExamples.unauthorized)
    await #expect(throws: APIError.server(status: 401, code: .unauthorized, message: "Missing or invalid credentials."))
    {
      _ = try await client.briefing()
    }
    #expect(await calls.value == 1)
    await transport.enqueue(403, #"{"error": {"code": "forbidden_role", "message": "Owners only."}}"#)
    _ = try? await client.briefing()
    #expect(await calls.value == 1)
  }
}

actor Counter {
  private(set) var value = 0
  func increment() { value += 1 }
}
