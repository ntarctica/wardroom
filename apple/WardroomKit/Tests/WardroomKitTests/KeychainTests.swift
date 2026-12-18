import Foundation
import Testing

@testable import WardroomKit

/// Uses the real Keychain with a throwaway service, removed at the end.
@Suite struct KeychainTests {
  @Test func writeReadReplaceDelete() throws {
    let store = KeychainSecretStore()
    let service = "wardroom-test:\(UUID().uuidString)"
    defer { try? store.delete(service: service, account: "session") }
    #expect(try store.read(service: service, account: "session") == nil)
    try store.write(Data("one".utf8), service: service, account: "session")
    #expect(try store.read(service: service, account: "session") == Data("one".utf8))
    try store.write(Data("two".utf8), service: service, account: "session")
    #expect(try store.read(service: service, account: "session") == Data("two".utf8))
    try store.delete(service: service, account: "session")
    #expect(try store.read(service: service, account: "session") == nil)
    try store.delete(service: service, account: "session")
  }
}
