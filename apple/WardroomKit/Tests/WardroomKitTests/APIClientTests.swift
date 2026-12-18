import Foundation
import Testing

@testable import WardroomKit

@Suite struct APIClientTests {
  let transport = FakeTransport()
  var client: APIClient {
    APIClient(baseURL: URL(string: "http://localhost:8787")!, transport: transport)
  }

  @Test func briefingGetsBriefing() async throws {
    await transport.enqueue(200, Examples.briefing)
    let briefing = try await client.briefing()
    #expect(briefing.needsYou.count == 2)
    let request = try #require(await transport.requests.first)
    #expect(request.httpMethod == "GET")
    #expect(request.url?.absoluteString == "http://localhost:8787/api/v1/briefing")
    #expect(request.httpBody == nil)
  }

  @Test func baseURLWithPathAndTrailingSlash() async throws {
    let client = APIClient(baseURL: URL(string: "http://localhost:8787/w/")!, transport: transport)
    await transport.enqueue(200, Examples.briefing)
    _ = try await client.briefing()
    #expect(await transport.requests.first?.url?.absoluteString == "http://localhost:8787/w/api/v1/briefing")
  }

  @Test func itemGetsItem() async throws {
    await transport.enqueue(200, Examples.tell)
    let item = try await client.item(id: "itm_2222222222222222")
    #expect(item.kind == .tell)
    #expect(await transport.paths() == ["GET /api/v1/items/itm_2222222222222222"])
  }

  @Test func answerPostsChoiceAndText() async throws {
    await transport.enqueue(200, Examples.ask)
    _ = try await client.answer(id: "itm_1", choice: "a", text: "Go ahead.")
    let request = try #require(await transport.requests.first)
    #expect(await transport.paths() == ["POST /api/v1/items/itm_1/answer"])
    #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
    let body = try jsonBody(request)
    #expect(body["choice"] as? String == "a")
    #expect(body["text"] as? String == "Go ahead.")
  }

  @Test func answerOmitsMissingChoice() async throws {
    await transport.enqueue(200, Examples.ask)
    _ = try await client.answer(id: "itm_1", choice: nil, text: "Only text")
    let body = try jsonBody(try #require(await transport.requests.first))
    #expect(body.keys.sorted() == ["text"])
  }

  @Test func reversePostsText() async throws {
    await transport.enqueue(200, Examples.tell)
    _ = try await client.reverse(id: "itm_2", text: "Use Postgres.")
    #expect(await transport.paths() == ["POST /api/v1/items/itm_2/reverse"])
    let body = try jsonBody(try #require(await transport.requests.first))
    #expect(body["text"] as? String == "Use Postgres.")
  }

  @Test func reviewPostsActionVersionAndText() async throws {
    await transport.enqueue(200, Examples.proposal)
    _ = try await client.review(id: "itm_4", action: .comment, version: 2, text: "Add email.")
    #expect(await transport.paths() == ["POST /api/v1/items/itm_4/review"])
    let body = try jsonBody(try #require(await transport.requests.first))
    #expect(body["action"] as? String == "comment")
    #expect(body["version"] as? Int == 2)
    #expect(body["text"] as? String == "Add email.")
  }

  @Test func feedbackPostsMark() async throws {
    await transport.enqueue(200, Examples.update)
    _ = try await client.feedback(id: "itm_3", mark: .didntNeedToAsk)
    #expect(await transport.paths() == ["POST /api/v1/items/itm_3/feedback"])
    let body = try jsonBody(try #require(await transport.requests.first))
    #expect(body["mark"] as? String == "didnt_need_to_ask")
  }

  @Test func addIdeaPostsText() async throws {
    await transport.enqueue(201, Examples.idea)
    let idea = try await client.addIdea(text: "Queue for full slots")
    #expect(idea.id == "idea_0123456789abcdef")
    #expect(await transport.paths() == ["POST /api/v1/ideas"])
    let body = try jsonBody(try #require(await transport.requests.first))
    #expect(body["text"] as? String == "Queue for full slots")
  }

  @Test func contributorGetsView() async throws {
    await transport.enqueue(200, Examples.contributor)
    let view = try await client.contributor()
    #expect(view.ideas.count == 1)
    #expect(await transport.paths() == ["GET /api/v1/contributor"])
  }

  @Test func everyPostSendsJSONContentTypeAndNoOrigin() async throws {
    _ = try? await client.answer(id: "i", choice: "a", text: nil)
    _ = try? await client.reverse(id: "i", text: "")
    _ = try? await client.review(id: "i", action: .decline, version: 1, text: nil)
    _ = try? await client.feedback(id: "i", mark: .unclear)
    _ = try? await client.addIdea(text: "x")
    let requests = await transport.requests
    #expect(requests.count == 5)
    for request in requests {
      #expect(request.httpMethod == "POST")
      #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
      #expect(request.value(forHTTPHeaderField: "Origin") == nil)
    }
  }

  @Test func errorBodyMapsToTypedError() async throws {
    await transport.enqueue(409, #"{"error": {"code": "stale_version", "message": "Version is 3."}}"#)
    do {
      _ = try await client.review(id: "itm_4", action: .approve, version: 2, text: nil)
      Issue.record("expected an error")
    } catch let error as APIError {
      #expect(error == .server(status: 409, code: .staleVersion, message: "Version is 3."))
      #expect(error.code == .staleVersion)
    }
  }

  @Test(arguments: [
    ("invalid", ErrorCode.invalid), ("not_found", .notFound), ("method_not_allowed", .methodNotAllowed),
    ("wrong_kind", .wrongKind), ("not_open", .notOpen), ("not_active", .notActive),
    ("not_pending", .notPending), ("stale_version", .staleVersion), ("forbidden_host", .forbiddenHost),
    ("forbidden_origin", .forbiddenOrigin), ("unsupported_media_type", .unsupportedMediaType),
    ("brand_new", .unknown),
  ])
  func errorCodesMap(raw: String, code: ErrorCode) async throws {
    await transport.enqueue(400, #"{"error": {"code": "\#(raw)", "message": "m"}}"#)
    await #expect(throws: APIError.server(status: 400, code: code, message: "m")) {
      _ = try await client.item(id: "itm_x")
    }
  }

  @Test func nonJSONErrorBodyKeepsStatus() async throws {
    await transport.enqueue(502, "Bad gateway")
    await #expect(throws: APIError.server(status: 502, code: .unknown, message: "HTTP 502")) {
      _ = try await client.briefing()
    }
  }

  @Test func undecodableSuccessIsDecodingError() async throws {
    await transport.enqueue(200, "{}")
    do {
      _ = try await client.briefing()
      Issue.record("expected an error")
    } catch let error as APIError {
      guard case .decoding = error else {
        Issue.record("expected decoding, got \(error)")
        return
      }
    }
  }

  @Test func transportFailureIsUnreachable() async throws {
    let client = APIClient(baseURL: URL(string: "http://localhost:1")!, transport: UnreachableTransport())
    do {
      _ = try await client.briefing()
      Issue.record("expected an error")
    } catch let error as APIError {
      guard case .unreachable = error else {
        Issue.record("expected unreachable, got \(error)")
        return
      }
    }
  }
}
