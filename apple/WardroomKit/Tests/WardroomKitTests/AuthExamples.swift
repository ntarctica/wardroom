import Foundation

@testable import WardroomKit

/// Authentication bodies in the shapes docs/api.md gives. Names are neutral.
enum AuthExamples {
  static let originString = "https://w.example.dev"
  static let origin = ServerOrigin(url: URL(string: originString)!)!
  static let token = "wdd_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"

  static func person(role: String = "owner", revokedAt: String = "null") -> String {
    #"{"id": "per_0123456789abcdef", "name": "Sam", "role": "\#(role)", "createdAt": "2026-12-18T15:04:05.123Z", "revokedAt": \#(revokedAt)}"#
  }

  static let device = #"""
    {"id": "dev_0123456789abcdef", "label": "Phone", "createdAt": "2026-12-18T15:04:05.123Z",
     "lastSeenAt": null, "revokedAt": null}
    """#

  static func session(role: String = "owner", token: String = token) -> String {
    #"{"token": "\#(token)", "person": \#(person(role: role)), "device": \#(device)}"#
  }

  static func me(role: String = "owner") -> String {
    #"{"person": \#(person(role: role)), "device": \#(device)}"#
  }

  static let challenge = #"{"nonce": "bm9uY2Utbm9uY2Utbm9uY2U", "expiresAt": "2026-12-18T15:09:05.123Z"}"#

  static let personInvitation = #"""
    {"id": "inv_0123456789abcdef", "kind": "person", "role": "contributor", "personId": null,
     "createdBy": "per_0123456789abcdef", "createdAt": "2026-12-18T15:04:05.123Z",
     "expiresAt": "2026-12-25T15:04:05.123Z", "code": "ABCD2345",
     "link": "wardroom://join?server=https%3A%2F%2Fw.example.dev&code=ABCD2345"}
    """#

  static let deviceInvitation = #"""
    {"id": "inv_1111111111111111", "kind": "device", "role": null, "personId": "per_0123456789abcdef",
     "createdBy": "per_0123456789abcdef", "createdByDevice": "dev_0123456789abcdef",
     "createdAt": "2026-12-18T15:04:05.123Z",
     "expiresAt": "2026-12-25T15:04:05.123Z"}
    """#

  static let newAgentKey = #"""
    {"id": "key_0123456789abcdef", "label": "Claude Code", "createdAt": "2026-12-18T15:04:05.123Z",
     "lastUsedAt": null, "revokedAt": null, "key": "wda_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"}
    """#

  static let agentKey = #"""
    {"id": "key_0123456789abcdef", "label": "Claude Code", "createdByDevice": "dev_0123456789abcdef",
     "createdAt": "2026-12-18T15:04:05.123Z",
     "lastUsedAt": "2026-12-18T16:00:00.000Z", "revokedAt": null}
    """#

  static let people = #"""
    {"people": [
      {"id": "per_0123456789abcdef", "name": "Sam", "role": "owner", "createdAt": "2026-12-18T15:04:05.123Z",
       "revokedAt": null, "devices": [\#(device)], "agentKeys": [\#(agentKey)]},
      {"id": "per_2222222222222222", "name": "Alex", "role": "contributor", "createdAt": "2026-12-18T15:05:05.123Z",
       "revokedAt": "2026-12-18T16:05:05.123Z", "devices": [], "agentKeys": []}
    ]}
    """#

  static let invitations = #"{"invitations": [\#(deviceInvitation)]}"#

  static let unauthorized = #"{"error": {"code": "unauthorized", "message": "Missing or invalid credentials."}}"#
}
