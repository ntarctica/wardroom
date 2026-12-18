import SwiftUI
import WardroomKit

#if os(iOS)
  import UIKit
#endif

/// Sign-in: join a hosted workspace with an invitation code, set up a new one with the setup code, or use a server
/// on this device. Shows the server's host and asks before joining or replacing a workspace.
struct JoinView: View {
  enum Mode: String, CaseIterable, Identifiable {
    case join, setup, local
    var id: String { rawValue }
    var title: String {
      switch self {
      case .join: "Join"
      case .setup: "Set Up"
      case .local: "Local"
      }
    }
  }

  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  /// Set when opened from an invitation link; fills the server and code.
  var link: JoinLink?
  /// In a sheet: close once signed in.
  var isSheet = false

  @State private var mode = Mode.join
  @State private var server = ""
  @State private var code = ""
  @State private var name = ""
  @State private var deviceLabel = DeviceName.current
  @State private var localServer = "localhost:8787"
  @State private var confirming: ServerOrigin?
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
        Picker("Mode", selection: $mode) {
          ForEach(Mode.allCases) { Text($0.title).tag($0) }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
      } footer: {
        Text(explanation)
      }
      fields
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
    .navigationTitle(link == nil ? "Wardroom" : "Invitation")
    .toolbar {
      if isSheet {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
      }
    }
    .confirmationDialog(
      confirmationTitle, isPresented: isConfirming, titleVisibility: .visible, presenting: confirming
    ) { origin in
      Button(confirmButton(origin)) {
        Task { await register(origin) }
      }
      Button("Cancel", role: .cancel) {}
    } message: { origin in
      Text(confirmationMessage(origin))
    }
    .onAppear {
      if let link {
        mode = .join
        server = link.server.description
        code = link.code
      }
    }
  }

  @ViewBuilder private var fields: some View {
    switch mode {
    case .join, .setup:
      Section("Server") {
        TextField("Server", text: $server, prompt: Text("https://wardroom.example.workers.dev"))
          .addressField()
      }
      Section {
        if mode == .join {
          TextField("Invitation code", text: $code, prompt: Text("8 characters"))
            .codeField(uppercase: true)
        } else {
          SecureField("Setup code", text: $code)
            .codeField(uppercase: false)
        }
        TextField("Your name", text: $name)
          .textContentType(.name)
        TextField("This device", text: $deviceLabel)
          .revealsOnFocus("join-submit", while: deviceLabel)
      } footer: {
        if mode == .join {
          Text("Your name is used when you are invited as a new person. A code to add a device ignores it.")
        }
      }
    case .local:
      Section("Server on this device") {
        TextField("Server", text: $localServer, prompt: Text("localhost:8787"))
          .addressField()
      }
    }
  }

  private var explanation: String {
    switch mode {
    case .join: "Join a workspace with the invitation code or link an owner sent you."
    case .setup: "Create the first owner of a new workspace with the setup code from its deployment."
    case .local: "Use a Wardroom server running on this device in local mode. No sign-in."
    }
  }

  private var buttonTitle: String {
    switch mode {
    case .join: "Join Workspace"
    case .setup: "Set Up Workspace"
    case .local: "Use Local Server"
    }
  }

  private var isConfirming: Binding<Bool> {
    Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } })
  }

  private var confirmationTitle: String {
    guard let confirming else { return "" }
    switch mode {
    case .join: return "Join the workspace at \(confirming.displayHost)?"
    case .setup: return "Set up a workspace at \(confirming.displayHost)?"
    case .local: return "Use the local server at \(confirming.displayHost)?"
    }
  }

  private func confirmButton(_ origin: ServerOrigin) -> String {
    switch mode {
    case .join: "Join \(origin.displayHost)"
    case .setup: "Set Up at \(origin.displayHost)"
    case .local: "Use \(origin.displayHost)"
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
    let text = mode == .local ? localServer : server
    switch ServerOrigin.parse(text) {
    case .failure(let error):
      errorMessage = error.message
    case .success(let origin):
      // Local mode has no workspace to join, but leaving a hosted one is confirmed like any replacement.
      if mode == .local, model.session.connection.session == nil {
        Task { await register(origin) }
      } else {
        confirming = origin
      }
    }
  }

  private func register(_ origin: ServerOrigin) async {
    working = true
    defer { working = false }
    let result: Result<Void, ActionFailure> =
      switch mode {
      case .join:
        await model.session.join(server: origin, code: code, name: name, deviceLabel: deviceLabel).map { _ in }
      case .setup:
        await model.session.setUp(server: origin, code: code, name: name, deviceLabel: deviceLabel).map { _ in }
      case .local:
        await model.session.connectLocal(origin)
      }
    switch result {
    case .success:
      model.pendingJoin = nil
      if isSheet { dismiss() }
    case .failure(let failure):
      errorMessage = failure.message
    }
  }
}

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

  /// Invitation codes are case-insensitive and shown uppercase; setup codes are compared exactly.
  fileprivate func codeField(uppercase: Bool) -> some View {
    self
      .autocorrectionDisabled()
      .font(.body.monospaced())
      #if os(iOS)
        .textInputAutocapitalization(uppercase ? .characters : .never)
      #endif
  }
}
