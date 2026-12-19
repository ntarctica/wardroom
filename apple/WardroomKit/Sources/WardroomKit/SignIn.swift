import Foundation

public enum SignInCodeError: Error, Equatable, Sendable {
  case empty
  case unrecognized

  public var message: String {
    switch self {
    case .empty: "Enter the invitation code or setup code."
    case .unrecognized: "Enter the 8-character invitation code, or the setup code from the deployment."
    }
  }
}

/// What one sign-in screen does with a server and a code. The code's shape tells an invitation from a setup code,
/// so the person never picks a mode.
public enum SignInRoute: Equatable, Sendable {
  /// A server on this device that answers without credentials.
  case local
  case join(code: String)
  case setUp(code: String)

  static let invitationLength = 8
  /// The deploy script makes 43 characters; anything this long cannot be an invitation code.
  static let minimumSetupLength = 22

  /// `codeExpected`: the code fields are showing for a loopback server, because it refused without credentials or a
  /// code was entered. A blank code is then an error, not local mode, so nothing is retried unchanged.
  public static func resolve(server: ServerOrigin, code: String, codeExpected: Bool = false) -> Result<
    SignInRoute, SignInCodeError
  > {
    let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return server.isLoopback && !codeExpected ? .success(.local) : .failure(.empty) }
    // A pasted link is long enough to pass for a setup code; sending it would spend a guess against the rate limit.
    if trimmed.contains("://") { return .failure(.unrecognized) }
    if trimmed.count == invitationLength { return .success(.join(code: InvitationCode.normalize(trimmed))) }
    // Setup codes are compared exactly, so their case is kept.
    if trimmed.count >= minimumSetupLength { return .success(.setUp(code: trimmed)) }
    return .failure(.unrecognized)
  }

  /// Whether the screen shows the code, name and device fields. Only a loopback server that has not asked for a
  /// code goes without them.
  public static func expectsCode(server: ServerOrigin?, codeExpected: Bool) -> Bool {
    server?.isLoopback != true || codeExpected
  }

  /// An invitation or setup link pasted into the code field, so the screen can fill the server and code from it.
  public static func link(in text: String) -> JoinLink? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.contains("://"), let url = URL(string: trimmed) else { return nil }
    return try? JoinLink.parse(url).get()
  }
}

/// What the sign-in screen starts with when a link opens it.
public struct SignInPrefill: Equatable, Sendable {
  public var server: String
  public var code: String
  /// A setup code from the deploy script is held but not shown: it grants the first owner, and the person never
  /// needs to read or type it.
  public var hidesCode: Bool

  public init(server: String, code: String, hidesCode: Bool) {
    self.server = server
    self.code = code
    self.hidesCode = hidesCode
  }

  public init(link: JoinLink) {
    self.init(server: link.server.description, code: link.code, hidesCode: link.kind == .setUp)
  }
}

extension SessionController {
  public func signIn(server: ServerOrigin, route: SignInRoute, name: String, deviceLabel: String) async -> Result<
    Void, ActionFailure
  > {
    switch route {
    case .local:
      await connectLocal(server)
    case .join(let code):
      await join(server: server, code: code, name: name, deviceLabel: deviceLabel).map { _ in }
    case .setUp(let code):
      await setUp(server: server, code: code, name: name, deviceLabel: deviceLabel).map { _ in }
    }
  }
}
