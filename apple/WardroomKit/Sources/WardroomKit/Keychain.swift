import Foundation
import Security

public struct KeychainError: Error, Equatable, Sendable {
  public var status: OSStatus
}

/// Small secrets by service and account. The app uses the Keychain; tests use memory.
public protocol SecretStore: Sendable {
  func read(service: String, account: String) throws(KeychainError) -> Data?
  func write(_ data: Data, service: String, account: String) throws(KeychainError)
  /// Deleting something absent is not an error.
  func delete(service: String, account: String) throws(KeychainError)
}

/// Generic passwords, readable after first unlock and never synced or restored to another device.
///
/// On macOS the data protection keychain needs a signed `keychain-access-groups` or `application-identifier`
/// entitlement, which an ad-hoc signed build lacks (`errSecMissingEntitlement`). There the store falls back to the
/// file-based login keychain; `backend` says which one this process uses.
public struct KeychainSecretStore: SecretStore {
  public enum Backend: String, Sendable {
    case dataProtection = "data protection keychain"
    case fileBased = "file-based login keychain"
  }

  public init() {}

  public static let backend: Backend = {
    #if os(macOS)
      // Only writes report the missing entitlement; a read of an absent item answers errSecItemNotFound either way.
      let query = baseQuery(service: "wardroom-probe", account: UUID().uuidString, backend: .dataProtection)
      var add = query
      add[kSecValueData as String] = Data()
      let status = SecItemAdd(add as CFDictionary, nil)
      SecItemDelete(query as CFDictionary)
      return status == errSecMissingEntitlement ? .fileBased : .dataProtection
    #else
      return .dataProtection
    #endif
  }()

  static func baseQuery(service: String, account: String, backend: Backend = backend) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    if backend == .dataProtection {
      query[kSecUseDataProtectionKeychain as String] = true
    }
    return query
  }

  public func read(service: String, account: String) throws(KeychainError) -> Data? {
    var query = Self.baseQuery(service: service, account: account)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw KeychainError(status: status) }
    return result as? Data
  }

  public func write(_ data: Data, service: String, account: String) throws(KeychainError) {
    let query = Self.baseQuery(service: service, account: account)
    let update = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if update == errSecSuccess { return }
    guard update == errSecItemNotFound else { throw KeychainError(status: update) }
    var add = query
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(add as CFDictionary, nil)
    guard status == errSecSuccess else { throw KeychainError(status: status) }
  }

  public func delete(service: String, account: String) throws(KeychainError) {
    let status = SecItemDelete(Self.baseQuery(service: service, account: account) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError(status: status) }
  }
}

extension SecretStore {
  /// Whether this store can write and delete an item under `service`. An unsigned build lacks the entitlement the
  /// Keychain needs and fails here (-34018) instead of after the server has accepted a single-use code.
  func canStore(service: String) -> Bool {
    do {
      try write(Data(), service: service, account: SecretSlot.probe)
      try delete(service: service, account: SecretSlot.probe)
      return true
    } catch {
      return false
    }
  }
}

/// Where the session and signing key for one server live: one Keychain service per origin.
enum SecretSlot {
  static func service(for origin: ServerOrigin) -> String { "wardroom:\(origin)" }
  static let session = "session"
  static let signingKey = "signing-key"
  static let probe = "probe"
}
