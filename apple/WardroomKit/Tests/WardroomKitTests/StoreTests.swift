import Foundation
import Testing

@testable import WardroomKit

/// Answers every authentication request with a fixed result and counts the requests.
@MainActor final class FakeAuthenticator: DeviceAuthenticator {
  var result: Bool
  private(set) var calls = 0
  init(result: Bool) { self.result = result }
  func authenticate(reason: String) async -> Bool {
    calls += 1
    return result
  }
}

let localhost = URL(string: "http://localhost:8787")!
let notOpen = #"{"error": {"code": "not_open", "message": "Item is not open."}}"#

@MainActor @Suite struct BriefingStoreTests {
  let transport = FakeTransport()
  let auth = FakeAuthenticator(result: true)

  func makeStore() -> BriefingStore {
    BriefingStore(client: APIClient(baseURL: localhost, transport: transport), authenticator: auth)
  }

  func item(_ json: String) throws -> Item {
    try WardroomJSON.decoder.decode(Item.self, from: Data(json.utf8))
  }

  @Test func refreshLoadsBriefing() async throws {
    await transport.enqueue(200, Examples.briefing)
    let store = makeStore()
    await store.refresh()
    #expect(store.briefing?.needsYou.count == 2)
    #expect(store.errorMessage == nil)
    #expect(store.item(id: "itm_2222222222222222")?.kind == .tell)
  }

  @Test func refreshFailureSurfacesMessageAndKeepsLastBriefing() async throws {
    await transport.enqueue(200, Examples.briefing)
    let store = makeStore()
    await store.refresh()
    await transport.enqueue(500, #"{"error": {"code": "internal", "message": "Boom."}}"#)
    await store.refresh()
    #expect(store.errorMessage == "Boom.")
    #expect(store.briefing?.needsYou.count == 2)
  }

  @Test func unreachableServerHasReadableMessage() async throws {
    let store = BriefingStore(
      client: APIClient(baseURL: localhost, transport: UnreachableTransport()), authenticator: auth)
    await store.refresh()
    #expect(store.errorMessage?.contains("localhost:8787") == true)
  }

  @Test func answerPostsThenRefreshes() async throws {
    let store = makeStore()
    let ask = try item(Examples.openAsk)
    await transport.enqueue(200, Examples.ask)
    let ok = await store.answer(ask, choice: "b", text: "")
    #expect(ok)
    #expect(await transport.paths() == ["POST /api/v1/items/itm_1111111111111111/answer", "GET /api/v1/briefing"])
    #expect(store.item(id: "itm_0123456789abcdef")?.state == .answered)
    #expect(auth.calls == 0)
  }

  @Test func highRiskAnswerRequiresAuthentication() async throws {
    let store = makeStore()
    var ask = try item(Examples.openAsk)
    ask.risk = .high
    auth.result = false
    let ok = await store.answer(ask, choice: "a", text: "")
    #expect(!ok)
    #expect(auth.calls == 1)
    #expect(await transport.requests.isEmpty)
    #expect(store.errorMessage != nil)

    auth.result = true
    await transport.enqueue(200, Examples.ask)
    #expect(await store.answer(ask, choice: "a", text: ""))
    #expect(auth.calls == 2)
    #expect(await transport.paths().first == "POST /api/v1/items/itm_1111111111111111/answer")
  }

  @Test func answerWithUnrecognisedRiskRequiresAuthentication() async throws {
    let store = makeStore()
    var ask = try item(Examples.openAsk)
    ask.risk = .unknown
    auth.result = false
    let ok = await store.answer(ask, choice: "a", text: "")
    #expect(!ok)
    #expect(auth.calls == 1)
    #expect(await transport.requests.isEmpty)
  }

  @Test func emptyAnswerIsRejectedWithoutRequest() async throws {
    let store = makeStore()
    let ok = await store.answer(try item(Examples.openAsk), choice: nil, text: "   ")
    #expect(!ok)
    #expect(await transport.requests.isEmpty)
    #expect(store.errorMessage != nil)
  }

  @Test func actionErrorSurfacesServerMessage() async throws {
    let store = makeStore()
    await transport.enqueue(409, notOpen)
    let ok = await store.answer(try item(Examples.openAsk), choice: "a", text: "")
    #expect(!ok)
    #expect(store.errorMessage == "Item is not open.")
    #expect(await transport.paths() == ["POST /api/v1/items/itm_1111111111111111/answer"])
  }

  @Test func reverseReviewAndFeedbackRefresh() async throws {
    let store = makeStore()
    await transport.enqueue(200, Examples.tell)
    #expect(await store.reverse(try item(Examples.tell), note: "No"))
    await transport.enqueue(200, Examples.proposal)
    #expect(await store.review(try item(Examples.proposal), action: .approve, text: ""))
    await transport.enqueue(200, Examples.update)
    #expect(await store.addFeedback(try item(Examples.update), mark: .unclear))
    #expect(
      await transport.paths() == [
        "POST /api/v1/items/itm_2222222222222222/reverse", "GET /api/v1/briefing",
        "POST /api/v1/items/itm_4444444444444444/review", "GET /api/v1/briefing",
        "POST /api/v1/items/itm_3333333333333333/feedback", "GET /api/v1/briefing",
      ])
    let review = try jsonBody(await transport.requests[2])
    #expect(review["version"] as? Int == 2)
    #expect(review["text"] == nil)
  }

  @Test func commentNeedsText() async throws {
    let store = makeStore()
    #expect(!(await store.review(try item(Examples.proposal), action: .comment, text: " ")))
    #expect(await transport.requests.isEmpty)
    #expect(store.errorMessage != nil)
  }

  @Test func loadIdeasIndexesById() async throws {
    let store = makeStore()
    await transport.enqueue(200, Examples.contributor)
    await store.loadIdeas()
    #expect(store.ideasByID["idea_0123456789abcdef"]?.status == .inProposal)
  }

  @Test func pollRefreshesUntilCancelled() async throws {
    let store = BriefingStore(
      client: APIClient(baseURL: localhost, transport: transport), authenticator: auth,
      pollInterval: .milliseconds(5))
    let task = Task { await store.poll() }
    for _ in 0..<200 where await transport.requests.count < 3 {
      try await Task.sleep(for: .milliseconds(5))
    }
    task.cancel()
    await task.value
    #expect(await transport.requests.count >= 3)
  }

  @Test func changingClientUsesNewServer() async throws {
    let store = makeStore()
    let other = FakeTransport()
    store.client = APIClient(baseURL: URL(string: "http://127.0.0.1:9000")!, transport: other)
    await store.refresh()
    #expect(await other.requests.first?.url?.absoluteString == "http://127.0.0.1:9000/api/v1/briefing")
    #expect(await transport.requests.isEmpty)
  }
}

@MainActor @Suite struct ContributorStoreTests {
  let transport = FakeTransport(fallback: .init(status: 200, body: Examples.contributor))
  let auth = FakeAuthenticator(result: true)

  func makeStore() -> ContributorStore {
    ContributorStore(client: APIClient(baseURL: localhost, transport: transport), authenticator: auth)
  }

  @Test func refreshLoadsIdeasAndQuestions() async {
    let store = makeStore()
    await store.refresh()
    #expect(store.view?.ideas.count == 1)
    #expect(store.view?.questions.count == 1)
  }

  @Test func addIdeaTrimsPostsAndRefreshes() async throws {
    let store = makeStore()
    await transport.enqueue(201, Examples.idea)
    #expect(await store.addIdea("  Queue  "))
    #expect(await transport.paths() == ["POST /api/v1/ideas", "GET /api/v1/contributor"])
    #expect(try jsonBody(await transport.requests[0])["text"] as? String == "Queue")
  }

  @Test func emptyIdeaIsRejected() async {
    let store = makeStore()
    #expect(!(await store.addIdea("  ")))
    #expect(await transport.requests.isEmpty)
  }

  @Test func answerQuestionRefreshesContributorView() async throws {
    let store = makeStore()
    let ask = try WardroomJSON.decoder.decode(Item.self, from: Data(Examples.openAsk.utf8))
    await transport.enqueue(200, Examples.ask)
    #expect(await store.answer(ask, choice: nil, text: "Blue"))
    #expect(
      await transport.paths() == ["POST /api/v1/items/itm_1111111111111111/answer", "GET /api/v1/contributor"])
  }

  @Test func answerErrorSurfaces() async throws {
    let store = makeStore()
    let ask = try WardroomJSON.decoder.decode(Item.self, from: Data(Examples.openAsk.utf8))
    await transport.enqueue(409, notOpen)
    #expect(!(await store.answer(ask, choice: "a", text: "")))
    #expect(store.errorMessage == "Item is not open.")
  }
}
