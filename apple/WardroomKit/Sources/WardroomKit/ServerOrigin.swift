import Foundation

public enum ServerAddressError: Error, Equatable, Sendable {
  case empty
  case invalid
  /// Plain `http` to a host other than this device.
  case insecure

  public var message: String {
    switch self {
    case .empty: "Enter the server address."
    case .invalid: "Enter a server address such as https://wardroom.example.workers.dev."
    case .insecure: "The server must use https. Plain http is allowed only for a server on this device."
    }
  }
}

/// A server's scheme, host and port. A device token is tied to the origin it was issued for.
/// Only `https`, or `http` to this device (loopback), is ever an origin.
public struct ServerOrigin: Hashable, Sendable, Codable, CustomStringConvertible {
  public let scheme: String
  /// Lowercased; IPv6 without brackets.
  public let host: String
  /// Nil for the scheme's default port.
  public let port: Int?

  static let loopbackHosts: Set<String> = ["localhost", "127.0.0.1", "::1"]

  /// The origin of `url`, ignoring path, query and fragment. Nil for other schemes, a missing host, or plain
  /// `http` to a host that is not loopback.
  public init?(url: URL) {
    guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
      var host = url.host(percentEncoded: false)?.lowercased(), !host.isEmpty
    else { return nil }
    if host.hasPrefix("["), host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
    guard scheme == "https" || Self.loopbackHosts.contains(host) else { return nil }
    let defaultPort = scheme == "https" ? 443 : 80
    self.scheme = scheme
    self.host = host
    self.port = url.port == defaultPort ? nil : url.port
  }

  public var isLoopback: Bool { Self.loopbackHosts.contains(host) }

  /// Host and port, as a person reads it: `w.example.dev`, `localhost:8787`, `[::1]:8787`.
  public var displayHost: String {
    let name = host.contains(":") ? "[\(host)]" : host
    return port.map { "\(name):\($0)" } ?? name
  }

  public var url: URL { URL(string: description)! }

  public var description: String { "\(scheme)://\(displayHost)" }

  /// Parses what a person typed or a link carried. A missing scheme means `https`, or `http` for loopback.
  public static func parse(_ text: String) -> Result<ServerOrigin, ServerAddressError> {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return .failure(.empty) }
    var candidate = text
    if !text.contains("://") {
      let host = URL(string: "https://" + text)?.host(percentEncoded: false)?.lowercased() ?? ""
      let bare = host.trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
      candidate = (loopbackHosts.contains(bare) ? "http://" : "https://") + text
    }
    guard let url = URL(string: candidate), let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https", let host = url.host(percentEncoded: false), !host.isEmpty
    else { return .failure(.invalid) }
    guard let origin = ServerOrigin(url: url) else { return .failure(.insecure) }
    return .success(origin)
  }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.singleValueContainer()
    let string = try container.decode(String.self)
    guard let url = URL(string: string), let origin = ServerOrigin(url: url) else {
      throw DecodingError.dataCorruptedError(in: container, debugDescription: "Not a server origin: \(string)")
    }
    self = origin
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.singleValueContainer()
    try container.encode(description)
  }
}

public enum JoinLinkError: Error, Equatable, Sendable {
  case notJoinLink
  case missingCode
  case invalidCode
  case server(ServerAddressError)

  public var message: String {
    switch self {
    case .notJoinLink: "This is not a Wardroom invitation or setup link."
    case .missingCode: "This link has no code."
    case .invalidCode: "This link's code is not a setup code. Run verbs/deploy --new-setup-code for a new link."
    case .server(let error): error.message
    }
  }
}

/// `wardroom://join?server=...&code=...`, the link in an invitation, or `wardroom://setup?server=...&code=...`, the
/// link the deploy script opens to set up the first owner.
public struct JoinLink: Equatable, Sendable {
  public enum Kind: Sendable, Equatable {
    case join
    case setUp
  }

  public var server: ServerOrigin
  public var code: String
  public var kind: Kind

  public init(server: ServerOrigin, code: String, kind: Kind = .join) {
    self.server = server
    self.code = code
    self.kind = kind
  }

  public static func parse(_ url: URL) -> Result<JoinLink, JoinLinkError> {
    let kinds: [String: Kind] = ["join": .join, "setup": .setUp]
    guard url.scheme?.lowercased() == "wardroom", let kind = url.host().flatMap({ kinds[$0.lowercased()] }),
      url.path().isEmpty || url.path() == "/",
      let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
      let server = items.first(where: { $0.name == "server" })?.value
    else { return .failure(.notJoinLink) }
    let raw = items.first(where: { $0.name == "code" })?.value ?? ""
    // Setup codes are compared exactly, so only invitation codes are uppercased.
    let code = kind == .join ? InvitationCode.normalize(raw) : raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !code.isEmpty else { return .failure(.missingCode) }
    // The screen hides a setup link's code, so it must be one: a shorter code would route to join or to an error
    // about a field the person cannot see.
    if kind == .setUp, code.count < SignInRoute.minimumSetupLength { return .failure(.invalidCode) }
    return ServerOrigin.parse(server).map { JoinLink(server: $0, code: code, kind: kind) }.mapError { .server($0) }
  }
}

public enum InvitationCode {
  /// Codes are case-insensitive and the server trims them; the app shows and sends them uppercased.
  public static func normalize(_ code: String) -> String {
    code.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
  }
}
