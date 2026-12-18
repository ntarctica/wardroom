import Foundation

/// Sends one HTTP request. Tests inject a fake; the app uses `URLSessionTransport`.
public protocol HTTPTransport: Sendable {
  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionTransport: HTTPTransport {
  let session: URLSession

  public init(session: URLSession = .shared) {
    self.session = session
  }

  public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    return (data, http)
  }
}

public enum APIError: Error, Equatable, Sendable {
  /// The server answered with an error status. `code` comes from the error body, `.unknown` when it has none.
  case server(status: Int, code: ErrorCode, message: String)
  /// The request did not reach the server.
  case unreachable(String)
  /// The server answered 2xx with a body that does not decode.
  case decoding(String)

  public var code: ErrorCode? {
    if case .server(_, let code, _) = self { return code }
    return nil
  }
}

/// Async client for the REST endpoints in docs/api.md.
public struct APIClient: Sendable {
  public let baseURL: URL
  let transport: any HTTPTransport

  public init(baseURL: URL, transport: any HTTPTransport = URLSessionTransport()) {
    self.baseURL = baseURL
    self.transport = transport
  }

  public func briefing() async throws(APIError) -> Briefing {
    try await get("briefing")
  }

  public func item(id: String) async throws(APIError) -> Item {
    try await get("items/\(id)")
  }

  public func answer(id: String, choice: String?, text: String?) async throws(APIError) -> Item {
    struct Body: Encodable {
      var choice: String?
      var text: String?
    }
    return try await post("items/\(id)/answer", Body(choice: choice, text: text))
  }

  public func reverse(id: String, text: String?) async throws(APIError) -> Item {
    struct Body: Encodable { var text: String? }
    return try await post("items/\(id)/reverse", Body(text: text))
  }

  public func review(id: String, action: ReviewAction, version: Int, text: String?) async throws(APIError) -> Item {
    struct Body: Encodable {
      var action: String
      var version: Int
      var text: String?
    }
    return try await post("items/\(id)/review", Body(action: action.rawValue, version: version, text: text))
  }

  public func feedback(id: String, mark: FeedbackMark) async throws(APIError) -> Item {
    struct Body: Encodable { var mark: String }
    return try await post("items/\(id)/feedback", Body(mark: mark.rawValue))
  }

  public func addIdea(text: String) async throws(APIError) -> Idea {
    struct Body: Encodable { var text: String }
    return try await post("ideas", Body(text: text))
  }

  public func contributor() async throws(APIError) -> ContributorView {
    try await get("contributor")
  }

  // MARK: - Requests

  func url(_ path: String) -> URL {
    baseURL.appending(path: "api/v1").appending(path: path)
  }

  private func get<T: Decodable>(_ path: String) async throws(APIError) -> T {
    var request = URLRequest(url: url(path))
    request.httpMethod = "GET"
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    return try await perform(request)
  }

  private func post<T: Decodable>(_ path: String, _ body: some Encodable) async throws(APIError) -> T {
    var request = URLRequest(url: url(path))
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    // The server refuses a POST whose Content-Type is not application/json.
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    do {
      request.httpBody = try WardroomJSON.encoder.encode(body)
    } catch {
      throw .decoding(String(describing: error))
    }
    return try await perform(request)
  }

  private func perform<T: Decodable>(_ request: URLRequest) async throws(APIError) -> T {
    let data: Data
    let response: HTTPURLResponse
    do {
      (data, response) = try await transport.send(request)
    } catch {
      throw .unreachable(error.localizedDescription)
    }
    guard (200..<300).contains(response.statusCode) else {
      if let body = try? WardroomJSON.decoder.decode(ErrorBody.self, from: data) {
        throw .server(status: response.statusCode, code: body.error.code, message: body.error.message)
      }
      throw .server(status: response.statusCode, code: .unknown, message: "HTTP \(response.statusCode)")
    }
    do {
      return try WardroomJSON.decoder.decode(T.self, from: data)
    } catch {
      throw .decoding(String(describing: error))
    }
  }
}
