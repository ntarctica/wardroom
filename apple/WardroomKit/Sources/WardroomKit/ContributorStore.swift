import Foundation
import Observation

/// The contributor's ideas and the questions addressed to them.
@MainActor @Observable public final class ContributorStore {
  public var client: APIClient
  public private(set) var view: ContributorView?
  public private(set) var isLoading = false
  public var errorMessage: String?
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
    view = nil
    errorMessage = nil
  }

  public func refresh() async {
    isLoading = true
    defer { isLoading = false }
    let client = client
    switch await run(client, { () throws(APIError) in try await client.contributor() }) {
    case .success(let view):
      self.view = view
      errorMessage = nil
    case .failure(let failure):
      errorMessage = failure.message
    }
  }

  public func poll() async {
    while !Task.isCancelled {
      await refresh()
      do { try await Task.sleep(for: pollInterval) } catch { return }
    }
  }

  public func addIdea(_ text: String) async -> Bool {
    let text = text.trimmed
    guard !text.isEmpty else {
      errorMessage = "Write an idea first."
      return false
    }
    let client = client
    return await finish(await run(client) { () throws(APIError) in try await client.addIdea(text: text) })
  }

  public func answer(_ item: Item, choice: String?, text: String) async -> Bool {
    await finish(
      await sendAnswer(
        item, choice: choice, text: text, client: client, authenticator: authenticator, signer: signer))
  }

  private func finish<T>(_ result: Result<T, ActionFailure>) async -> Bool {
    switch result {
    case .success:
      errorMessage = nil
      await refresh()
      return true
    case .failure(let failure):
      errorMessage = failure.message
      return false
    }
  }
}
