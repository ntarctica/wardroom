import Foundation
import Testing

@testable import WardroomKit

@Suite struct SignInRouteTests {
  let local = ServerOrigin(url: URL(string: "http://localhost:8787")!)!
  let hosted = AuthExamples.origin

  @Test func loopbackServerWithoutACodeIsLocal() {
    #expect(SignInRoute.resolve(server: local, code: "  ") == .success(.local))
  }

  @Test func loopbackServerWithAnInvitationCodeJoins() {
    #expect(SignInRoute.resolve(server: local, code: "ABCD2345") == .success(.join(code: "ABCD2345")))
  }

  @Test func hostedServerWithoutACodeNeedsOne() {
    #expect(SignInRoute.resolve(server: hosted, code: "") == .failure(.empty))
    #expect(SignInRoute.resolve(server: hosted, code: " \n") == .failure(.empty))
  }

  @Test func invitationCodeIsTrimmedAndUppercased() {
    #expect(SignInRoute.resolve(server: hosted, code: " abcd2345\n") == .success(.join(code: "ABCD2345")))
  }

  @Test func setupCodeKeepsItsCase() {
    let code = "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z-_Ab3dEf6hI"
    #expect(code.count == 43)
    #expect(SignInRoute.resolve(server: hosted, code: " \(code) ") == .success(.setUp(code: code)))
  }

  @Test(arguments: ["ABCD234", "ABCD23456789", "x"])
  func otherLengthsAreUnrecognized(code: String) {
    #expect(SignInRoute.resolve(server: hosted, code: code) == .failure(.unrecognized))
    #expect(SignInRoute.resolve(server: local, code: code) == .failure(.unrecognized))
  }

  @Test(arguments: ["http://127.0.0.1:8787", "http://[::1]:8787"])
  func everyLoopbackHostIsLocal(address: String) throws {
    let server = try ServerOrigin.parse(address).get()
    #expect(SignInRoute.resolve(server: server, code: "") == .success(.local))
  }

  @Test func setupCodesStartAtTwentyTwoCharacters() {
    let short = String(repeating: "a", count: 21)
    #expect(SignInRoute.resolve(server: hosted, code: short) == .failure(.unrecognized))
    let code = String(repeating: "a", count: 22)
    #expect(SignInRoute.resolve(server: hosted, code: code) == .success(.setUp(code: code)))
    #expect(SignInRoute.resolve(server: local, code: code) == .success(.setUp(code: code)))
  }

  @Test func loopbackServerThatAskedForACodeIsNotLocal() {
    #expect(SignInRoute.resolve(server: local, code: "", codeExpected: true) == .failure(.empty))
  }

  @Test func linkInTheCodeFieldIsNeverSentAsACode() {
    let link = "wardroom://join?server=https%3A%2F%2Fw.example.dev&code=ABCD2345XYZ"
    #expect(SignInRoute.resolve(server: hosted, code: link) == .failure(.unrecognized))
    let address = "https://w.example.dev/some/long/path"
    #expect(SignInRoute.resolve(server: hosted, code: address) == .failure(.unrecognized))
  }

  @Test func pastedInvitationLinkFillsServerAndCode() throws {
    let link = SignInRoute.link(in: " wardroom://join?server=https%3A%2F%2Fw.example.dev&code=abcd2345 ")
    #expect(link == JoinLink(server: try ServerOrigin.parse("https://w.example.dev").get(), code: "ABCD2345"))
    #expect(SignInRoute.link(in: "ABCD2345") == nil)
    #expect(SignInRoute.link(in: "https://w.example.dev") == nil)
  }

  @Test func pastedSetupLinkKeepsItsKindAndCase() throws {
    let code = "Ab3d-_Ef6hIj9kLm2nOp5qRs8tUv1wXy4zAb3dEf6hI"
    let link = try #require(SignInRoute.link(in: "wardroom://setup?server=https%3A%2F%2Fw.example.dev&code=\(code)"))
    #expect(link.kind == .setUp)
    #expect(link.code == code)
    #expect(SignInRoute.resolve(server: link.server, code: link.code) == .success(.setUp(code: code)))
  }

  @Test func prefillHidesTheCodeOnlyForASetupLink() {
    let code = "Ab3d-_Ef6hIj9kLm2nOp5qRs8tUv1wXy4zAb3dEf6hI"
    let setUp = SignInPrefill(link: JoinLink(server: hosted, code: code, kind: .setUp))
    #expect(setUp == SignInPrefill(server: "https://w.example.dev", code: code, hidesCode: true))
    let join = SignInPrefill(link: JoinLink(server: hosted, code: "ABCD2345"))
    #expect(join == SignInPrefill(server: "https://w.example.dev", code: "ABCD2345", hidesCode: false))
  }

  @Test func codeFieldsShowExceptForALoopbackServerNotAskingForOne() throws {
    #expect(SignInRoute.expectsCode(server: hosted, codeExpected: false))
    #expect(SignInRoute.expectsCode(server: nil, codeExpected: false))
    #expect(!SignInRoute.expectsCode(server: local, codeExpected: false))
    #expect(SignInRoute.expectsCode(server: local, codeExpected: true))
  }

  @Test func errorsHaveSentences() {
    #expect(SignInCodeError.empty.message == "Enter the invitation code or setup code.")
    #expect(
      SignInCodeError.unrecognized.message
        == "Enter the 8-character invitation code, or the setup code from the deployment.")
  }
}
