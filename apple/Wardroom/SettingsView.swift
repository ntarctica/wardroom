import SwiftUI
import WardroomKit

struct SettingsView: View {
  @AppStorage(SettingsKey.serverURL) private var serverURL = ServerURL.defaultString
  @AppStorage(SettingsKey.role) private var role = Role.owner
  @State private var draftURL = ""

  var body: some View {
    Form {
      Section {
        TextField("Server URL", text: $draftURL, prompt: Text(ServerURL.defaultString))
          .textContentType(.URL)
          .autocorrectionDisabled()
          #if os(iOS)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
          #endif
          .onSubmit(save)
        if ServerURL.parse(draftURL) == nil {
          Text("Enter an http or https address, such as \(ServerURL.defaultString).")
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
        Button("Use This Server", action: save)
          .disabled(ServerURL.parse(draftURL) == nil || draftURL == serverURL)
      } header: {
        Text("Server")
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
    .formStyle(.grouped)
    .navigationTitle("Settings")
    .onAppear { draftURL = serverURL }
  }

  private func save() {
    guard ServerURL.parse(draftURL) != nil else { return }
    serverURL = draftURL.trimmingCharacters(in: .whitespacesAndNewlines)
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
