import Foundation
import Observation

/// Why an action was not sent or did not succeed, as a sentence for the person.
public struct ActionFailure: Error, Equatable, Sendable {
  public var message: String
  /// The server refused a sign-in without credentials; the sign-in screen then asks for a code.
  public var codeRequired = false

  public init(message: String, codeRequired: Bool = false) {
    self.message = message
    self.codeRequired = codeRequired
  }
}

/// Answers an ask. Any answer not known to be low risk is sent only after the device owner authenticates, so a
/// missing or unrecognised risk value fails closed. With a signer (hosted mode) that authentication is the signature
/// over a server challenge; otherwise it is LocalAuthentication.
@MainActor func sendAnswer(
  _ item: Item, choice: String?, text: String, client: APIClient, authenticator: any DeviceAuthenticator,
  signer: (any AnswerSigner)?
) async -> Result<Item, ActionFailure> {
  let draft = AnswerDraft(choice: choice, text: text)
  guard draft.canSubmit else { return .failure(ActionFailure(message: "Choose an option or write an answer.")) }
  let trimmed = text.serverTrimmed
  let sentText = trimmed.isEmpty ? nil : trimmed
  let reason = "Confirm your answer to a high-risk question."
  if item.risk != .low, let signer {
    let challenge: Challenge
    switch await run(client, { () throws(APIError) in try await client.challenge(id: item.id) }) {
    case .success(let value): challenge = value
    case .failure(let failure): return .failure(failure)
    }
    let message = SignedAnswer.message(itemID: item.id, choice: choice, text: sentText, nonce: challenge.nonce)
    let signature: Data
    do {
      signature = try await signer.sign(message, reason: reason)
    } catch {
      return .failure(ActionFailure(message: error.message))
    }
    return await run(client) { () throws(APIError) in
      try await client.answer(
        id: item.id, choice: choice, text: sentText, nonce: challenge.nonce, signature: Base64URL.encode(signature))
    }
  }
  if item.risk != .low {
    guard await authenticator.authenticate(reason: reason) else {
      return .failure(ActionFailure(message: "Authentication failed. The answer was not sent."))
    }
  }
  return await run(client) { () throws(APIError) in
    try await client.answer(id: item.id, choice: choice, text: sentText)
  }
}

@MainActor func run<T>(_ client: APIClient, _ operation: () async throws(APIError) -> T) async -> Result<
  T, ActionFailure
> {
  do {
    return .success(try await operation())
  } catch {
    return .failure(ActionFailure(message: error.message(baseURL: client.baseURL)))
  }
}

/// The owner's briefing, refreshed on demand and on a timer while visible, with the owner's actions.
@MainActor @Observable public final class BriefingStore {
  public var client: APIClient
  public private(set) var briefing: Briefing?
  public private(set) var isLoading = false
  public var errorMessage: String?
  /// Ideas by id, for showing the ideas a proposal cites. Loaded by `loadIdeas()`.
  public private(set) var ideasByID: [String: Idea] = [:]
  /// Items seen in the briefing or returned by an action, so a detail stays visible after it leaves the briefing.
  private var known: [String: Item] = [:]
  @ObservationIgnored let authenticator: any DeviceAuthenticator
  /// Signs high-risk answers in hosted mode. Nil in local mode.
  @ObservationIgnored public var signer: (any AnswerSigner)?
  @ObservationIgnored let pollInterval: Duration

  public init(
    client: APIClient, authenticator: any DeviceAuthenticator, pollInterval: Duration = .seconds(15)
  ) {
    self.client = client
    self.authenticator = authenticator
    self.pollInterval = pollInterval
  }

  /// Forgets everything loaded from the previous server.
  public func reset() {
    briefing = nil
    ideasByID = [:]
    known = [:]
    errorMessage = nil
  }

  public func item(id: String) -> Item? { known[id] }

  public var menuSummary: MenuSummary { MenuSummary(briefing: briefing) }

  public func refresh() async {
    isLoading = true
    defer { isLoading = false }
    switch await run(client, { () throws(APIError) in try await client.briefing() }) {
    case .success(let briefing):
      self.briefing = briefing
      for item in briefing.allItems { known[item.id] = item }
      errorMessage = nil
    case .failure(let failure):
      errorMessage = failure.message
    }
  }

  /// Refreshes now and every `pollInterval` until the calling task is cancelled.
  public func poll() async {
    while !Task.isCancelled {
      await refresh()
      do { try await Task.sleep(for: pollInterval) } catch { return }
    }
  }

  /// Fetches one item, for a detail opened from somewhere other than the briefing.
  public func loadItem(id: String) async {
    if case .success(let item) = await run(client, { () throws(APIError) in try await client.item(id: id) }) {
      known[item.id] = item
    }
  }

  public func loadIdeas() async {
    switch await run(client, { () throws(APIError) in try await client.contributor() }) {
    case .success(let view):
      ideasByID = Dictionary(view.ideas.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    case .failure(let failure):
      errorMessage = failure.message
    }
  }

  public func answer(_ item: Item, choice: String?, text: String) async -> Bool {
    await finish(
      await sendAnswer(
        item, choice: choice, text: text, client: client, authenticator: authenticator, signer: signer))
  }

  public func reverse(_ item: Item, note: String) async -> Bool {
    let client = client
    let text = note.trimmed
    return await finish(await run(client) { () throws(APIError) in try await client.reverse(id: item.id, text: text) })
  }

  /// Reviews the version the person is looking at, so a newer version posted meanwhile is refused as stale.
  public func review(_ item: Item, action: ReviewAction, text: String) async -> Bool {
    guard action.canSubmit(text: text) else {
      errorMessage = "Write a comment first."
      return false
    }
    let client = client
    let text = text.trimmed
    let version = item.version ?? 1
    return await finish(
      await run(client) { () throws(APIError) in
        try await client.review(id: item.id, action: action, version: version, text: text.isEmpty ? nil : text)
      })
  }

  public func addFeedback(_ item: Item, mark: FeedbackMark) async -> Bool {
    let client = client
    return await finish(await run(client) { () throws(APIError) in try await client.feedback(id: item.id, mark: mark) })
  }

  private func finish(_ result: Result<Item, ActionFailure>) async -> Bool {
    switch result {
    case .success(let item):
      known[item.id] = item
      errorMessage = nil
      await refresh()
      return true
    case .failure(let failure):
      errorMessage = failure.message
      return false
    }
  }
}
