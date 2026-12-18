import CryptoKit
import Foundation
import Testing

@testable import WardroomKit

@Suite struct SignedAnswerTests {
  @Test func messageBytesForAFixedInput() {
    let message = SignedAnswer.message(
      itemID: "itm_0123456789abcdef", choice: "a", text: "  Ship it.\n", nonce: "bm9uY2Utbm9uY2Utbm9uY2U")
    let expected = "wardroom-answer\nitm_0123456789abcdef\na\nShip it.\nbm9uY2Utbm9uY2Utbm9uY2U"
    #expect(message == Data(expected.utf8))
  }

  @Test func missingChoiceAndTextAreEmptyLines() {
    let message = SignedAnswer.message(itemID: "itm_1", choice: nil, text: nil, nonce: "n")
    #expect(message == Data("wardroom-answer\nitm_1\n\n\nn".utf8))
    #expect(message.last != UInt8(ascii: "\n"))
  }

  /// The server trims with JavaScript's `String.prototype.trim`, which removes U+FEFF and keeps U+0085.
  @Test func textIsTrimmedAsTheServerTrims() {
    #expect("\u{FEFF}\u{3000} Yes\t\u{2028}".serverTrimmed == "Yes")
    #expect("\u{85}Yes\u{85}".serverTrimmed == "\u{85}Yes\u{85}")
    #expect("Ja, gerne".serverTrimmed == "Ja, gerne")
    let message = SignedAnswer.message(itemID: "i", choice: "b", text: "\u{FEFF}Héllo ", nonce: "n")
    #expect(message == Data("wardroom-answer\ni\nb\nHéllo\nn".utf8))
  }

  @Test func base64URLHasNoPadding() {
    #expect(Base64URL.encode(Data([0xfb, 0xff])) == "-_8")
    #expect(Base64URL.encode(Data([0, 0, 0])) == "AAAA")
    #expect(Base64URL.decode("-_8") == Data([0xfb, 0xff]))
    #expect(Base64URL.decode("a+b") == nil)
  }
}

@MainActor @Suite struct DeviceKeyringTests {
  let secrets = MemorySecretStore()
  let auth = FakeAuthenticator(result: true)
  var keyring: DeviceKeyring { DeviceKeyring(secrets: secrets, authenticator: auth, useSecureEnclave: false) }

  @Test func softwareKeySignatureVerifiesWithThePublicKey() async throws {
    let key = try keyring.makeKey()
    #expect(key.publicKey.count == 65)
    try keyring.store(key, for: AuthExamples.origin)
    let message = SignedAnswer.message(itemID: "itm_1", choice: "a", text: "", nonce: "n")
    let signature = try await keyring.signer(for: AuthExamples.origin).sign(message, reason: "Confirm")
    #expect(signature.count == 64)
    #expect(auth.calls == 1)
    let publicKey = try P256.Signing.PublicKey(x963Representation: key.publicKey)
    let ecdsa = try P256.Signing.ECDSASignature(rawRepresentation: signature)
    #expect(publicKey.isValidSignature(ecdsa, for: message))
    #expect(!publicKey.isValidSignature(ecdsa, for: Data("other".utf8)))
  }

  @Test func storedKeyIsUsedByALaterKeyring() async throws {
    let key = try keyring.makeKey()
    try keyring.store(key, for: AuthExamples.origin)
    let signature = try await keyring.signer(for: AuthExamples.origin).sign(Data("m".utf8), reason: "r")
    let publicKey = try P256.Signing.PublicKey(x963Representation: key.publicKey)
    #expect(publicKey.isValidSignature(try .init(rawRepresentation: signature), for: Data("m".utf8)))
  }

  @Test func softwareKeyDoesNotSignWithoutAuthentication() async throws {
    try keyring.store(try keyring.makeKey(), for: AuthExamples.origin)
    auth.result = false
    await #expect(throws: SigningError.authenticationFailed) {
      _ = try await keyring.signer(for: AuthExamples.origin).sign(Data("m".utf8), reason: "r")
    }
  }

  @Test func missingKeyCannotSign() async throws {
    await #expect(throws: SigningError.noKey) {
      _ = try await keyring.signer(for: AuthExamples.origin).sign(Data("m".utf8), reason: "r")
    }
    #expect(auth.calls == 0)
  }

  @Test func deletedKeyIsGone() throws {
    try keyring.store(try keyring.makeKey(), for: AuthExamples.origin)
    keyring.deleteKey(for: AuthExamples.origin)
    #expect(secrets.services.isEmpty)
  }
}

@MainActor @Suite struct SignedAnswerStoreTests {
  let transport = FakeTransport()
  let secrets = MemorySecretStore()
  let auth = FakeAuthenticator(result: true)

  func makeStores() throws -> (BriefingStore, ContributorStore, DeviceKey) {
    let keyring = DeviceKeyring(secrets: secrets, authenticator: auth, useSecureEnclave: false)
    let key = try keyring.makeKey()
    try keyring.store(key, for: AuthExamples.origin)
    let client = APIClient(
      baseURL: AuthExamples.origin.url,
      credential: DeviceCredential(origin: AuthExamples.origin, token: AuthExamples.token), transport: transport)
    // The device authenticator must not be used in hosted mode: signing is the authentication.
    let unused = FakeAuthenticator(result: false)
    let briefing = BriefingStore(client: client, authenticator: unused)
    let contributor = ContributorStore(client: client, authenticator: unused)
    briefing.signer = keyring.signer(for: AuthExamples.origin)
    contributor.signer = keyring.signer(for: AuthExamples.origin)
    return (briefing, contributor, key)
  }

  func highRiskAsk() throws -> Item {
    var ask = try WardroomJSON.decoder.decode(Item.self, from: Data(Examples.openAsk.utf8))
    ask.risk = .high
    return ask
  }

  @Test func highRiskAnswerSendsNonceAndSignature() async throws {
    let (store, _, key) = try makeStores()
    let ask = try highRiskAsk()
    await transport.enqueue(200, AuthExamples.challenge)
    await transport.enqueue(200, Examples.ask)
    #expect(await store.answer(ask, choice: "a", text: " Go ahead. "))
    #expect(
      await transport.paths() == [
        "GET /api/v1/items/itm_1111111111111111/challenge", "POST /api/v1/items/itm_1111111111111111/answer",
        "GET /api/v1/briefing",
      ])
    #expect(auth.calls == 1)
    let body = try jsonBody(await transport.requests[1])
    #expect(body.keys.sorted() == ["choice", "nonce", "signature", "text"])
    #expect(body["nonce"] as? String == "bm9uY2Utbm9uY2Utbm9uY2U")
    #expect(body["text"] as? String == "Go ahead.")
    let encoded = try #require(body["signature"] as? String)
    let signature = try #require(Base64URL.decode(encoded))
    let message = SignedAnswer.message(
      itemID: ask.id, choice: "a", text: "Go ahead.", nonce: "bm9uY2Utbm9uY2Utbm9uY2U")
    let publicKey = try P256.Signing.PublicKey(x963Representation: key.publicKey)
    #expect(publicKey.isValidSignature(try .init(rawRepresentation: signature), for: message))
  }

  @Test func highRiskAnswerIsNotSentWhenAuthenticationFails() async throws {
    let (store, _, _) = try makeStores()
    auth.result = false
    await transport.enqueue(200, AuthExamples.challenge)
    #expect(!(await store.answer(try highRiskAsk(), choice: "a", text: "")))
    #expect(await transport.paths() == ["GET /api/v1/items/itm_1111111111111111/challenge"])
    #expect(store.errorMessage?.contains("not sent") == true)
  }

  @Test func unknownRiskIsSignedToo() async throws {
    let (store, _, _) = try makeStores()
    var ask = try highRiskAsk()
    ask.risk = .unknown
    auth.result = false
    await transport.enqueue(200, AuthExamples.challenge)
    #expect(!(await store.answer(ask, choice: "a", text: "")))
    #expect(await transport.paths() == ["GET /api/v1/items/itm_1111111111111111/challenge"])
  }

  @Test func contributorHighRiskAnswerIsSigned() async throws {
    let (_, store, _) = try makeStores()
    await transport.enqueue(200, AuthExamples.challenge)
    await transport.enqueue(200, Examples.ask)
    #expect(await store.answer(try highRiskAsk(), choice: nil, text: "Blue"))
    let body = try jsonBody(await transport.requests[1])
    #expect(body.keys.sorted() == ["nonce", "signature", "text"])
  }

  @Test func refusedChallengeSendsNoAnswer() async throws {
    let (store, _, _) = try makeStores()
    await transport.enqueue(409, notOpen)
    #expect(!(await store.answer(try highRiskAsk(), choice: "a", text: "")))
    #expect(await transport.paths() == ["GET /api/v1/items/itm_1111111111111111/challenge"])
    #expect(auth.calls == 0)
    #expect(store.errorMessage == "Item is not open.")
  }

  @Test func lowRiskAnswerIsNotSigned() async throws {
    let (store, _, _) = try makeStores()
    let ask = try WardroomJSON.decoder.decode(Item.self, from: Data(Examples.openAsk.utf8))
    await transport.enqueue(200, Examples.ask)
    #expect(await store.answer(ask, choice: "b", text: ""))
    #expect(await transport.paths().first == "POST /api/v1/items/itm_1111111111111111/answer")
    #expect(try jsonBody(await transport.requests[0]).keys.sorted() == ["choice"])
    #expect(auth.calls == 0)
  }
}
