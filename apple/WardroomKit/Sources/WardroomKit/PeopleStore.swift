import Foundation
import Observation

/// An owner's view of the workspace: people with their devices and agent keys, and pending invitations.
@MainActor @Observable public final class PeopleStore {
  public var client: APIClient
  public private(set) var members: [Member] = []
  public private(set) var invitations: [Invitation] = []
  public private(set) var isLoading = false
  public var errorMessage: String?

  public init(client: APIClient) {
    self.client = client
  }

  public func reset() {
    members = []
    invitations = []
    errorMessage = nil
  }

  public func refresh() async {
    isLoading = true
    defer { isLoading = false }
    let client = client
    switch await run(client, { () throws(APIError) in try await client.people() }) {
    case .success(let members): self.members = members
    case .failure(let failure):
      errorMessage = failure.message
      return
    }
    switch await run(client, { () throws(APIError) in try await client.invitations() }) {
    case .success(let invitations):
      self.invitations = invitations
      errorMessage = nil
    case .failure(let failure): errorMessage = failure.message
    }
  }

  public func member(id: String) -> Member? { members.first { $0.id == id } }

  public func invitePerson(role: Role) async -> Invitation? {
    let client = client
    return await created(await run(client) { () throws(APIError) in try await client.invitePerson(role: role) })
  }

  /// A device invitation for `personID`, or for this device's own person when nil.
  public func inviteDevice(personID: String?) async -> Invitation? {
    let client = client
    return await created(
      await run(client) { () throws(APIError) in try await client.inviteDevice(personID: personID) })
  }

  /// The new key, with its secret, which the server shows only this once.
  public func createAgentKey(label: String) async -> AgentKey? {
    let label = label.trimmed
    guard !label.isEmpty else {
      errorMessage = "Enter a label for the key."
      return nil
    }
    let client = client
    return await created(await run(client) { () throws(APIError) in try await client.createAgentKey(label: label) })
  }

  public func revoke(_ target: Revocable) async -> Bool {
    let client = client
    switch await run(client, { () throws(APIError) in try await client.revoke(target) }) {
    case .success:
      errorMessage = nil
      await refresh()
      return true
    case .failure(let failure):
      errorMessage = failure.message
      return false
    }
  }

  private func created<T>(_ result: Result<T, ActionFailure>) async -> T? {
    switch result {
    case .success(let value):
      errorMessage = nil
      await refresh()
      return value
    case .failure(let failure):
      errorMessage = failure.message
      return nil
    }
  }
}

/// Ready-to-paste setup for an agent key. The key is shown once; these are built from it while it is on screen.
public struct AgentSetup: Equatable, Sendable {
  public let origin: ServerOrigin
  public let key: String

  public init(origin: ServerOrigin, key: String) {
    self.origin = origin
    self.key = key
  }

  public var mcpURL: String { "\(origin)/mcp" }

  public var exportLine: String { "export WARDROOM_KEY=\(key)" }

  /// The key in an environment variable, so the `claude mcp add` line itself holds no secret.
  public var claudeCode: String {
    """
    \(exportLine)
    claude mcp add --transport http wardroom \(mcpURL) --header "Authorization: Bearer ${WARDROOM_KEY}"
    """
  }

  public var claudeCodeInline: String {
    #"claude mcp add --transport http wardroom \#(mcpURL) --header "Authorization: Bearer \#(key)""#
  }

  /// For `~/.codex/config.toml`. Codex reads the key from `WARDROOM_KEY` when it starts.
  public var codexConfig: String {
    """
    [mcp_servers.wardroom]
    url = "\(mcpURL)"
    bearer_token_env_var = "WARDROOM_KEY"
    """
  }
}
