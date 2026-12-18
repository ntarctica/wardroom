import SwiftUI
import WardroomKit

/// Hosted: the workspace this device joined, adding another device, leaving. Local: the server and the role.
struct SettingsView: View {
  @Environment(AppModel.self) private var model
  @AppStorage(SettingsKey.role) private var role = Role.owner
  @State private var draftServer = ""
  @State private var serverError: String?
  @State private var joining = false
  @State private var confirmingLeave = false
  @State private var invitation: Invitation?
  @State private var inviteError: String?

  var body: some View {
    Form {
      switch model.session.connection {
      case .hosted(let session): hosted(session)
      case .local(let origin): local(origin)
      case .signedOut:
        Section {
          Text("Not signed in to a workspace.").foregroundStyle(.secondary)
        }
      }
      Section {
        Button("Join a Workspace…") { joining = true }
      } footer: {
        Text("Join or set up a hosted workspace, or use a local server. You confirm before anything is replaced.")
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Settings")
    .onAppear { draftServer = model.session.connection.origin?.displayHost ?? "" }
    .sheet(isPresented: $joining) {
      NavigationStack { JoinView(isSheet: true) }
        .sheetFrame()
    }
    .sheet(item: $invitation) { invitation in
      NavigationStack { InvitationView(invitation: invitation) }
        .sheetFrame()
    }
    .confirmationDialog("Leave this workspace?", isPresented: $confirmingLeave, titleVisibility: .visible) {
      Button("Leave Workspace", role: .destructive) { model.session.signOut() }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("This device forgets its sign-in and signing key. An owner can revoke it in People.")
    }
  }

  @ViewBuilder private func hosted(_ session: Session) -> some View {
    Section("Workspace") {
      LabeledContent("Server", value: session.origin.displayHost)
      LabeledContent("Name", value: session.person.name)
      LabeledContent("Role", value: session.person.role.title)
      LabeledContent("This device", value: session.device.label)
      LabeledContent(
        "Answer signing",
        value: model.session.keyring.usesSecureEnclave ? "Secure Enclave" : "Software key")
    }
    Section {
      Button("Add Another of My Devices", action: inviteMyDevice)
    } footer: {
      if let inviteError {
        Label(inviteError, systemImage: "exclamationmark.triangle")
      } else {
        Text("Makes a single-use code to sign in on your other iPhone, iPad or Mac as yourself.")
      }
    }
    Section {
      Button("Leave This Workspace", role: .destructive) { confirmingLeave = true }
    }
  }

  @ViewBuilder private func local(_ origin: ServerOrigin) -> some View {
    Section {
      TextField("Server", text: $draftServer, prompt: Text("localhost:8787"))
        .textContentType(.URL)
        .autocorrectionDisabled()
        #if os(iOS)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
        #endif
        .onSubmit(useServer)
      Button("Use This Server", action: useServer)
        .disabled(draftServer.trimmingCharacters(in: .whitespacesAndNewlines) == origin.displayHost)
    } header: {
      Text("Local server")
    } footer: {
      Text(serverError ?? "Local mode needs no sign-in and works only with a server on this device.")
    }
    Section {
      Picker("Role", selection: $role) {
        ForEach(Role.allCases) { role in
          Text(role.title).tag(role)
        }
      }
    } header: {
      Text("Role")
    } footer: {
      Text("Owners see the briefing. Contributors add ideas and answer questions for them.")
    }
  }

  private func useServer() {
    serverError = nil
    switch ServerOrigin.parse(draftServer) {
    case .failure(let error): serverError = error.message
    case .success(let origin):
      Task {
        if case .failure(let failure) = await model.session.connectLocal(origin) { serverError = failure.message }
      }
    }
  }

  /// Calls the API directly: the people list behind `PeopleStore` is for owners, and anyone may add their own device.
  private func inviteMyDevice() {
    inviteError = nil
    let client = model.session.client()
    Task {
      do throws(APIError) {
        invitation = try await client.inviteDevice(personID: nil)
      } catch {
        inviteError = error.message(baseURL: client.baseURL)
      }
    }
  }
}

/// Adds a Settings toolbar button. iOS has no Settings scene, so it opens a sheet; on Mac it opens the Settings window.
struct SettingsToolbar: ViewModifier {
  @State private var showingSettings = false

  func body(content: Content) -> some View {
    content
      .toolbar {
        #if os(iOS)
          ToolbarItem(placement: .topBarLeading) {
            Button {
              showingSettings = true
            } label: {
              Label("Settings", systemImage: "gearshape")
            }
          }
        #else
          ToolbarItem(placement: .automatic) {
            SettingsLink {
              Label("Settings", systemImage: "gearshape")
            }
          }
        #endif
      }
      #if os(iOS)
        .sheet(isPresented: $showingSettings) {
          NavigationStack {
            SettingsView()
            .toolbar {
              ToolbarItem(placement: .confirmationAction) {
                Button("Done") { showingSettings = false }
              }
            }
          }
        }
      #endif
  }
}

extension View {
  func settingsToolbar() -> some View { modifier(SettingsToolbar()) }
}
