import SwiftUI
import WardroomKit

#if os(iOS)
  import UIKit
#elseif os(macOS)
  import AppKit
#endif

/// Sign-in: one screen for joining with an invitation code, setting up a new workspace with the setup code, or
/// using a server on this device. The server and the code's shape decide which; it shows the server's host and asks
/// before joining or replacing a workspace.
struct JoinView: View {
  /// The server and route submit chose. The request uses these, not whatever the fields hold when it runs.
  struct Attempt: Equatable {
    var origin: ServerOrigin
    var route: SignInRoute
  }

  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  /// Set when opened from an invitation or setup link; fills the server and code.
  var link: JoinLink?
  /// In a sheet: close once signed in.
  var isSheet = false

  @State private var server = ""
  @State private var code = ""
  @State private var name = ""
  /// The code came from a setup link and is held without being shown. Cleared only by the person.
  @State private var codeHidden = false
  /// The server text the hidden code came with. The code is dropped if the server changes, so it never reaches a
  /// server the link did not name.
  @State private var hiddenFor = ""
  /// The code fields are showing for a loopback server: it refused without credentials, or a code was entered.
  /// Stays set until the server changes, so the field being typed in never disappears.
  @State private var codeExpected = false
  @State private var confirming: Attempt?
  @State private var errorMessage: String?
  @State private var working = false

  var body: some View {
    RevealingForm {
      if let notice = model.session.notice, !isSheet {
        Section {
          Label(notice, systemImage: "person.crop.circle.badge.exclamationmark")
        }
      }
      Section {
        TextField("Server", text: $server, prompt: Text(verbatim: "https://wardroom.example.workers.dev"))
          .addressField()
      } header: {
        Text("Server")
      } footer: {
        Text(
          showsCode
            ? "Use the code or link an owner sent you, or the setup code from a new deployment."
            : "A server on this device needs no sign-in.")
      }
      if showsCode {
        Section {
          if codeHidden {
            LabeledContent {
              Button("Clear") {
                codeHidden = false
                code = ""
              }
            } label: {
              Text("Setup code")
              Text("From the deploy script")
            }
          } else {
            TextField("Code", text: $code, prompt: Text("Invitation or setup code"))
              .codeField()
          }
          TextField("Your name", text: $name)
            .textContentType(.name)
            .revealsOnFocus("join-submit", while: name)
        } footer: {
          Text("Your name is used when you're new to this workspace.")
        }
      }
      Section {
        Button(action: submit) {
          if working { ProgressView() } else { Text(buttonTitle) }
        }
        .disabled(working)
        .id("join-submit")
      } footer: {
        if let errorMessage {
          Label(errorMessage, systemImage: "exclamationmark.triangle")
        }
      }
    }
    .navigationTitle(title)
    .toolbar {
      if isSheet {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
      }
    }
    .confirmationDialog(
      confirmationTitle, isPresented: isConfirming, titleVisibility: .visible, presenting: confirming
    ) { attempt in
      Button(confirmButton(attempt)) {
        Task { await register(attempt) }
      }
      Button("Cancel", role: .cancel) {}
    } message: { attempt in
      Text(confirmationMessage(attempt.origin))
    }
    .onChange(of: server) {
      codeExpected = false
      errorMessage = nil
      if codeHidden, server != hiddenFor {
        codeHidden = false
        code = ""
      }
    }
    .onChange(of: code) {
      // An error about the previous attempt no longer describes what is typed.
      errorMessage = nil
      if let link = SignInRoute.link(in: code) {
        server = link.server.description
        code = link.code
      }
      if !code.isEmpty { codeExpected = true }
    }
    .onAppear {
      guard let link else { return }
      let prefill = SignInPrefill(link: link)
      server = prefill.server
      code = prefill.code
      codeHidden = prefill.hidesCode
      hiddenFor = prefill.server
      #if os(macOS)
        // The first owner is usually the person deploying from this Mac.
        if link.kind == .setUp, name.isEmpty { name = NSFullUserName() }
      #endif
    }
  }

  private var title: String {
    switch link?.kind {
    case nil: "Wardroom"
    case .join: "Invitation"
    case .setUp: "Set Up"
    }
  }

  private var parsedServer: ServerOrigin? { try? ServerOrigin.parse(server).get() }

  /// A code already entered always shows (as a field, or as the setup-code row), and a hidden code is dropped when the
  /// server changes, so no code goes anywhere the person did not see.
  private var showsCode: Bool {
    SignInRoute.expectsCode(server: parsedServer, codeExpected: codeExpected || !code.isEmpty)
  }

  private var route: SignInRoute? {
    guard let parsedServer else { return nil }
    return try? SignInRoute.resolve(server: parsedServer, code: code, codeExpected: codeExpected).get()
  }

  private var buttonTitle: String {
    switch route {
    case .local: "Connect"
    case .join: "Join Workspace"
    case .setUp: "Set Up Workspace"
    case nil: "Sign In"
    }
  }

  private var isConfirming: Binding<Bool> {
    Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } })
  }

  private var confirmationTitle: String {
    guard let confirming else { return "" }
    let host = confirming.origin.displayHost
    switch confirming.route {
    case .join: return "Join the workspace at \(host)?"
    case .setUp: return "Set up a workspace at \(host)?"
    case .local: return "Use the server at \(host)?"
    }
  }

  private func confirmButton(_ attempt: Attempt) -> String {
    let host = attempt.origin.displayHost
    switch attempt.route {
    case .join: return "Join \(host)"
    case .setUp: return "Set Up at \(host)"
    case .local: return "Use \(host)"
    }
  }

  private func confirmationMessage(_ origin: ServerOrigin) -> String {
    let check = "Continue only if you expect this server."
    switch model.session.connection {
    case .hosted(let current) where current.origin == origin:
      return "This replaces this device's current sign-in at \(origin.displayHost). \(check)"
    case .hosted(let current):
      return "This replaces your workspace at \(current.origin.displayHost) on this device. \(check)"
    case .local(let current):
      return "This stops using the local server at \(current.displayHost). \(check)"
    case .signedOut:
      return check
    }
  }

  private func submit() {
    errorMessage = nil
    let origin: ServerOrigin
    switch ServerOrigin.parse(server) {
    case .failure(let error):
      errorMessage = error.message
      return
    case .success(let value):
      origin = value
    }
    switch SignInRoute.resolve(server: origin, code: code, codeExpected: codeExpected) {
    case .failure(let error):
      errorMessage = error.message
    case .success(let route):
      let attempt = Attempt(origin: origin, route: route)
      // A local server has no workspace to join, but leaving a hosted one is confirmed like any replacement.
      if route == .local, model.session.connection.session == nil {
        Task { await register(attempt) }
      } else {
        confirming = attempt
      }
    }
  }

  private func register(_ attempt: Attempt) async {
    working = true
    defer { working = false }
    let result = await model.session.signIn(
      server: attempt.origin, route: attempt.route, name: name, deviceLabel: DeviceName.current)
    switch result {
    case .success:
      model.pendingJoin = nil
      if isSheet { dismiss() }
    case .failure(let failure):
      // The server field may have changed while the request ran; its result then describes another server.
      guard parsedServer == attempt.origin else { return }
      if failure.codeRequired { codeExpected = true }
      errorMessage = failure.message
    }
  }
}

/// The label People shows for this device. Without Apple's user-assigned-name entitlement, iOS reports a generic
/// name such as "iPhone"; People also shows when each device was added and last seen.
enum DeviceName {
  @MainActor static var current: String {
    #if os(iOS)
      UIDevice.current.name
    #else
      Host.current().localizedName ?? "Mac"
    #endif
  }
}

extension View {
  fileprivate func addressField() -> some View {
    self
      .textContentType(.URL)
      .autocorrectionDisabled()
      #if os(iOS)
        .keyboardType(.URL)
        .textInputAutocapitalization(.never)
      #endif
  }

  /// No autocapitalization: setup codes are compared exactly. Invitation codes are case-insensitive either way.
  fileprivate func codeField() -> some View {
    self
      .autocorrectionDisabled()
      .font(.body.monospaced())
      #if os(iOS)
        .textInputAutocapitalization(.never)
      #endif
  }
}
