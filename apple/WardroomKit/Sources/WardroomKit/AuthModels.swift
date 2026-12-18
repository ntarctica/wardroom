import Foundation

public enum Role: String, TolerantEnum, CaseIterable, Identifiable {
  case owner, contributor, unknown
  public static var unknownCase: Self { .unknown }
  public static var allCases: [Role] { [.owner, .contributor] }
  public var id: String { rawValue }

  public var title: String {
    switch self {
    case .owner: "Owner"
    case .contributor: "Contributor"
    case .unknown: "Unknown role"
    }
  }
}

public struct Person: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  public var role: Role
  public var createdAt: Date
  public var revokedAt: Date?
}

public struct Device: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var label: String
  public var createdAt: Date
  public var lastSeenAt: Date?
  public var revokedAt: Date?
}

public struct AgentKey: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var label: String
  /// The device it was created on; nil from older servers and for keys created before it was recorded.
  public var createdByDevice: String?
  public var createdAt: Date
  public var lastUsedAt: Date?
  public var revokedAt: Date?
  /// The `wda_` key. Present only in the answer that created it.
  public var key: String?
}

public enum InvitationKind: String, TolerantEnum {
  case person, device, unknown
  public static var unknownCase: Self { .unknown }
}

public struct Invitation: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var kind: InvitationKind
  public var role: Role?
  public var personId: String?
  public var createdBy: String
  /// The device it was created on; nil from older servers and for invitations created before it was recorded.
  public var createdByDevice: String?
  public var createdAt: Date
  public var expiresAt: Date
  /// Present only in the answer that created it.
  public var code: String?
  public var link: String?
}

/// A person in `GET /api/v1/people`, with their devices and agent keys.
public struct Member: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  public var role: Role
  public var createdAt: Date
  public var revokedAt: Date?
  public var devices: [Device]
  public var agentKeys: [AgentKey]

  public var isActive: Bool { revokedAt == nil }
}

/// The answer to setup and join.
public struct SessionGrant: Codable, Hashable, Sendable {
  public var token: String
  public var person: Person
  public var device: Device
}

public struct Account: Codable, Hashable, Sendable {
  public var person: Person
  public var device: Device
}

public struct Challenge: Codable, Hashable, Sendable {
  public var nonce: String
  public var expiresAt: Date
}

/// What an owner can revoke.
public enum Revocable: Equatable, Sendable {
  case person(String)
  case device(String)
  case agentKey(String)
  case invitation(String)

  var path: String {
    switch self {
    case .person(let id): "people/\(id)/revoke"
    case .device(let id): "devices/\(id)/revoke"
    case .agentKey(let id): "agent-keys/\(id)/revoke"
    case .invitation(let id): "invitations/\(id)/revoke"
    }
  }
}

/// A device token and the origin it was issued for.
public struct DeviceCredential: Equatable, Sendable {
  public var origin: ServerOrigin
  public var token: String

  public init(origin: ServerOrigin, token: String) {
    self.origin = origin
    self.token = token
  }
}

/// A signed-in device: the server, its token, and who it belongs to. Stored in the Keychain.
public struct Session: Codable, Equatable, Sendable {
  public var origin: ServerOrigin
  public var token: String
  public var person: Person
  public var device: Device

  public init(origin: ServerOrigin, grant: SessionGrant) {
    self.origin = origin
    token = grant.token
    person = grant.person
    device = grant.device
  }

  public var credential: DeviceCredential { DeviceCredential(origin: origin, token: token) }

  // Storage uses Foundation's default date encoding both ways, independent of the API's ISO 8601 format.
  static func encode(_ session: Session) throws -> Data { try JSONEncoder().encode(session) }
  static func decode(_ data: Data) throws -> Session { try JSONDecoder().decode(Session.self, from: data) }
}
