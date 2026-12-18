import Foundation

@testable import WardroomKit

/// Records requests and answers each with the next queued response, or with the fallback when the queue is empty.
actor FakeTransport: HTTPTransport {
  struct Response {
    var status: Int
    var body: String
  }

  private(set) var requests: [URLRequest] = []
  private var queue: [Response] = []
  private var fallback: Response

  init(fallback: Response = Response(status: 200, body: Examples.emptyBriefing)) {
    self.fallback = fallback
  }

  func enqueue(_ status: Int, _ body: String) {
    queue.append(Response(status: status, body: body))
  }

  func setFallback(_ status: Int, _ body: String) {
    fallback = Response(status: status, body: body)
  }

  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    requests.append(request)
    let response = queue.isEmpty ? fallback : queue.removeFirst()
    let http = HTTPURLResponse(
      url: request.url!, statusCode: response.status, httpVersion: "HTTP/1.1",
      headerFields: ["Content-Type": "application/json"])!
    return (Data(response.body.utf8), http)
  }

  func paths() -> [String] {
    requests.map { "\($0.httpMethod ?? "?") \($0.url?.path ?? "")" }
  }
}

/// Fails every request with a URL error, as an unreachable server would.
struct UnreachableTransport: HTTPTransport {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    throw URLError(.cannotConnectToHost)
  }
}

func jsonBody(_ request: URLRequest) throws -> [String: Any] {
  let data = request.httpBody ?? Data()
  return try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
}
