import Foundation
import LocalAuthentication

/// Confirms the device owner is present. Faked in tests.
@MainActor public protocol DeviceAuthenticator: AnyObject {
  func authenticate(reason: String) async -> Bool
}

/// Face ID, Touch ID or the device passcode, through LocalAuthentication.
@MainActor public final class LocalDeviceAuthenticator: DeviceAuthenticator {
  public init() {}

  public func authenticate(reason: String) async -> Bool {
    let context = LAContext()
    var error: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { return false }
    do {
      return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
    } catch {
      return false
    }
  }
}
