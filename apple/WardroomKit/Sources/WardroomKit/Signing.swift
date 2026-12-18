import CryptoKit
import Foundation
import LocalAuthentication

public enum Base64URL {
  public static func encode(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  public static func decode(_ string: String) -> Data? {
    guard !string.contains("+"), !string.contains("/"), !string.contains("=") else { return nil }
    var base64 = string.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
    return Data(base64Encoded: base64)
  }
}

extension String {
  /// Trimmed as the server trims (JavaScript `String.prototype.trim`), so the signed text is the text it checks.
  public var serverTrimmed: String {
    let scalars = unicodeScalars
    guard let start = scalars.firstIndex(where: { !Self.serverWhitespace.contains($0.value) }) else { return "" }
    let end = scalars.lastIndex(where: { !Self.serverWhitespace.contains($0.value) })!
    return String(scalars[start...end])
  }

  /// ECMAScript WhiteSpace and LineTerminator.
  static let serverWhitespace: Set<UInt32> = Set(
    [0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF]
      + Array(0x2000...0x200A))
}

public enum SignedAnswer {
  /// The bytes a device signs for a high-risk answer, as docs/api.md gives them: five lines joined by `\n`.
  public static func message(itemID: String, choice: String?, text: String?, nonce: String) -> Data {
    let lines = ["wardroom-answer", itemID, choice ?? "", (text ?? "").serverTrimmed, nonce]
    return Data(lines.joined(separator: "\n").utf8)
  }
}

public enum SigningError: Error, Equatable, Sendable {
  case authenticationFailed
  /// This device has no signing key for the server; joining again creates one.
  case noKey
  case failed(String)

  public var message: String {
    switch self {
    case .authenticationFailed: "Authentication failed. The answer was not sent."
    case .noKey: "This device has no signing key for this workspace. Join again with a device invitation."
    case .failed:
      "This device's security key could not be used. Try again, or add this device again with a new invitation."
    }
  }
}

/// Signs answers with this device's key once the device owner confirms.
@MainActor public protocol AnswerSigner: AnyObject {
  /// The 64-byte `r || s` ECDSA P-256 signature of `message`.
  func sign(_ message: Data, reason: String) async throws(SigningError) -> Data
}

/// A device signing key not yet stored, and its public key to register.
public struct DeviceKey: Sendable {
  enum Material: Codable, Sendable {
    /// The Secure Enclave key's `dataRepresentation`: an encrypted handle only this device's enclave can use.
    case secureEnclave(Data)
    /// A software key's `rawRepresentation`, used only after LocalAuthentication succeeds.
    case software(Data)
  }

  let material: Material
  /// The uncompressed point, `0x04 || x || y`.
  public let publicKey: Data

  public var publicKeyBase64URL: String { Base64URL.encode(publicKey) }
}

/// Creates, stores and uses the device signing key for each server. Uses the Secure Enclave when the device has one,
/// with Face ID or Touch ID (or the device password where there is no biometry) required for each signature.
/// Elsewhere (the simulator) it uses a software key in the Keychain, after LocalAuthentication.
@MainActor public final class DeviceKeyring {
  let secrets: any SecretStore
  let authenticator: any DeviceAuthenticator
  let useSecureEnclave: Bool

  public init(
    secrets: any SecretStore, authenticator: any DeviceAuthenticator,
    useSecureEnclave: Bool = DeviceKeyring.secureEnclaveUsable
  ) {
    self.secrets = secrets
    self.authenticator = authenticator
    self.useSecureEnclave = useSecureEnclave
  }

  /// The iOS simulator reports an enclave but refuses keys guarded by Face ID or the passcode (LocalAuthentication
  /// error -1020), so it uses the software key, which still signs only after device authentication.
  public static var secureEnclaveUsable: Bool {
    #if targetEnvironment(simulator)
      false
    #else
      SecureEnclave.isAvailable
    #endif
  }

  /// Whether new keys live in the Secure Enclave.
  public var usesSecureEnclave: Bool { useSecureEnclave }

  public func makeKey() throws(SigningError) -> DeviceKey {
    guard useSecureEnclave else {
      let key = P256.Signing.PrivateKey()
      return DeviceKey(material: .software(key.rawRepresentation), publicKey: key.publicKey.x963Representation)
    }
    do {
      let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: try Self.accessControl())
      return DeviceKey(material: .secureEnclave(key.dataRepresentation), publicKey: key.publicKey.x963Representation)
    } catch {
      throw .failed(String(describing: error))
    }
  }

  /// Biometry when enrolled, so a new fingerprint or face invalidates the key; otherwise the device password.
  static func accessControl() throws -> SecAccessControl {
    var flags: SecAccessControlCreateFlags = [.privateKeyUsage]
    let context = LAContext()
    var error: NSError?
    if context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) {
      flags.insert(.biometryCurrentSet)
    } else {
      flags.insert(.userPresence)
    }
    var cfError: Unmanaged<CFError>?
    guard
      let access = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, &cfError)
    else { throw cfError!.takeRetainedValue() as Error }
    return access
  }

  public func store(_ key: DeviceKey, for origin: ServerOrigin) throws(SigningError) {
    do {
      let data = try JSONEncoder().encode(key.material)
      try secrets.write(data, service: SecretSlot.service(for: origin), account: SecretSlot.signingKey)
    } catch {
      throw .failed(String(describing: error))
    }
  }

  public func deleteKey(for origin: ServerOrigin) {
    try? secrets.delete(service: SecretSlot.service(for: origin), account: SecretSlot.signingKey)
  }

  func material(for origin: ServerOrigin) -> DeviceKey.Material? {
    guard let data = try? secrets.read(service: SecretSlot.service(for: origin), account: SecretSlot.signingKey)
    else { return nil }
    return try? JSONDecoder().decode(DeviceKey.Material.self, from: data)
  }

  public func signer(for origin: ServerOrigin) -> any AnswerSigner {
    KeyringSigner(keyring: self, origin: origin)
  }

  func sign(_ message: Data, origin: ServerOrigin, reason: String) async throws(SigningError) -> Data {
    switch material(for: origin) {
    case nil:
      throw .noKey
    case .software(let raw):
      guard await authenticator.authenticate(reason: reason) else { throw .authenticationFailed }
      do {
        return try P256.Signing.PrivateKey(rawRepresentation: raw).signature(for: message).rawRepresentation
      } catch {
        throw .failed(String(describing: error))
      }
    case .secureEnclave(let handle):
      return try await Self.signInEnclave(handle, message: message, reason: reason)
    }
  }

  /// The enclave shows the Face ID, Touch ID or password prompt during `signature(for:)`, which blocks, so it runs
  /// off the main actor.
  nonisolated static func signInEnclave(_ handle: Data, message: Data, reason: String) async throws(SigningError)
    -> Data
  {
    let result: Result<Data, SigningError> = await Task.detached {
      let context = LAContext()
      context.localizedReason = reason
      do {
        let key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: handle, authenticationContext: context)
        return .success(try key.signature(for: message).rawRepresentation)
      } catch {
        // A cancelled or failed prompt, and a key invalidated by a change to enrolled biometry, all end here.
        return .failure(.authenticationFailed)
      }
    }.value
    return try result.get()
  }
}

@MainActor final class KeyringSigner: AnswerSigner {
  let keyring: DeviceKeyring
  let origin: ServerOrigin

  init(keyring: DeviceKeyring, origin: ServerOrigin) {
    self.keyring = keyring
    self.origin = origin
  }

  func sign(_ message: Data, reason: String) async throws(SigningError) -> Data {
    try await keyring.sign(message, origin: origin, reason: reason)
  }
}
