import Foundation

/// Hosted-mode endpoints: setup, join, the caller's account, invitations, people, agent keys and challenges.
extension APIClient {
  public func setup(code: String, name: String, deviceLabel: String, signingKey: String) async throws(APIError)
    -> SessionGrant
  {
    struct Body: Encodable {
      var code: String
      var name: String
      var deviceLabel: String
      var signingKey: String
    }
    return try await post("setup", Body(code: code, name: name, deviceLabel: deviceLabel, signingKey: signingKey))
  }

  /// `name` is needed for a person invitation and ignored for a device invitation.
  public func join(code: String, name: String?, deviceLabel: String, signingKey: String) async throws(APIError)
    -> SessionGrant
  {
    struct Body: Encodable {
      var code: String
      var name: String?
      var deviceLabel: String
      var signingKey: String
    }
    return try await post("join", Body(code: code, name: name, deviceLabel: deviceLabel, signingKey: signingKey))
  }

  public func me() async throws(APIError) -> Account {
    try await get("me")
  }

  public func challenge(id: String) async throws(APIError) -> Challenge {
    try await get("items/\(id)/challenge")
  }

  public func invitePerson(role: Role) async throws(APIError) -> Invitation {
    struct Body: Encodable {
      var kind = "person"
      var role: String
    }
    return try await post("invitations", Body(role: role.rawValue))
  }

  /// A device invitation for `personID`, or for the caller when nil.
  public func inviteDevice(personID: String?) async throws(APIError) -> Invitation {
    struct Body: Encodable {
      var kind = "device"
      var personId: String?
    }
    return try await post("invitations", Body(personId: personID))
  }

  public func invitations() async throws(APIError) -> [Invitation] {
    struct Body: Decodable { var invitations: [Invitation] }
    let body: Body = try await get("invitations")
    return body.invitations
  }

  public func people() async throws(APIError) -> [Member] {
    struct Body: Decodable { var people: [Member] }
    let body: Body = try await get("people")
    return body.people
  }

  public func createAgentKey(label: String) async throws(APIError) -> AgentKey {
    struct Body: Encodable { var label: String }
    return try await post("agent-keys", Body(label: label))
  }

  /// Revokes and discards the returned record; callers reload the lists.
  public func revoke(_ target: Revocable) async throws(APIError) {
    struct Empty: Encodable {}
    struct Ignored: Decodable {}
    let _: Ignored = try await post(target.path, Empty())
  }
}
