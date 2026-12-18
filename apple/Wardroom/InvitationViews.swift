import SwiftUI
import WardroomKit

#if os(iOS)
  import UIKit
#else
  import AppKit
#endif

/// A new invitation: its code, its link and a share sheet. The code is shown only here.
struct InvitationView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let invitation: Invitation
  var personName: String?

  var body: some View {
    Form {
      Section {
        Text(invitation.code ?? "")
          .font(.system(.largeTitle, design: .monospaced))
          .textSelection(.enabled)
          .frame(maxWidth: .infinity)
        CopyButton(title: "Copy Code", text: invitation.code ?? "")
      } header: {
        Text(title)
      } footer: {
        Text(
          "Single use. Expires \(invitation.expiresAt.formatted(.dateTime.day().month().hour().minute())). "
            + "Anyone with the code or link can use it until then, so send it only to the person it is for.")
      }
      if let link = invitation.link, let url = URL(string: link) {
        Section {
          Text(link)
            .font(.system(.footnote, design: .monospaced))
            .textSelection(.enabled)
          ShareLink(item: url, subject: Text("Wardroom invitation"), message: Text(shareMessage)) {
            Label("Share Link", systemImage: "square.and.arrow.up")
          }
          CopyButton(title: "Copy Link", text: link)
        } header: {
          Text("Link")
        } footer: {
          Text("Opening the link in Wardroom fills in the server and code.")
        }
      }
      if let origin = model.session.connection.origin {
        Section {
          Text(origin.description).textSelection(.enabled)
        } header: {
          Text("Server")
        } footer: {
          Text("To join without the link, enter this address and the code in Wardroom.")
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Invitation")
    .toolbar {
      ToolbarItem(placement: .confirmationAction) {
        Button("Done") { dismiss() }
      }
    }
  }

  private var title: String {
    switch invitation.kind {
    case .person: "Invitation for a new \((invitation.role ?? .unknown).title.lowercased())"
    case .device: personName.map { "New device for \($0)" } ?? "New device"
    case .unknown: "Invitation"
    }
  }

  private var shareMessage: String {
    "Join Wardroom with code \(invitation.code ?? "")."
  }
}

/// Create an agent key with a label, then show it once with ready-to-paste setup for Claude Code and Codex.
struct AgentKeyView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var label = ""
  @State private var created: AgentKey?
  @State private var working = false

  var body: some View {
    Form {
      if let created, let key = created.key, let origin = model.session.connection.origin {
        AgentKeySetup(label: created.label, setup: AgentSetup(origin: origin, key: key))
      } else {
        Section {
          TextField("Label", text: $label, prompt: Text("Claude Code on my Mac"))
            .onSubmit(create)
          Button(action: create) {
            if working { ProgressView() } else { Text("Create Key") }
          }
          .disabled(working || label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } header: {
          Text("New agent key")
        } footer: {
          if let message = model.people.errorMessage {
            Label(message, systemImage: "exclamationmark.triangle")
          } else {
            Text("The label names the agent on everything it posts. The key can post and read, never answer.")
          }
        }
      }
    }
    .formStyle(.grouped)
    .navigationTitle("Agent Key")
    .toolbar {
      ToolbarItem(placement: .confirmationAction) {
        Button("Done") { dismiss() }
      }
    }
  }

  private func create() {
    guard !working else { return }
    working = true
    Task {
      created = await model.people.createAgentKey(label: label)
      working = false
    }
  }
}

/// The key, shown once, and the setup lines built from it.
struct AgentKeySetup: View {
  let label: String
  let setup: AgentSetup

  var body: some View {
    Section {
      Snippet(text: setup.key)
    } header: {
      Text("Key for \(label)")
    } footer: {
      Text("Shown only now. Copy it before closing; a lost key is revoked and replaced, not recovered.")
    }
    Section {
      Snippet(text: setup.claudeCode)
    } header: {
      Text("Claude Code")
    } footer: {
      Text("Run in a terminal. The key stays in an environment variable instead of the command line.")
    }
    Section("Claude Code, key inline") {
      Snippet(text: setup.claudeCodeInline)
    }
    Section {
      Snippet(text: setup.exportLine)
      Snippet(text: setup.codexConfig)
    } header: {
      Text("Codex")
    } footer: {
      Text("Add the export line to your shell profile and the table to ~/.codex/config.toml.")
    }
  }
}

/// Monospaced, selectable text with a copy button.
struct Snippet: View {
  let text: String

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(text)
        .font(.system(.footnote, design: .monospaced))
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
      CopyButton(title: "Copy", text: text)
    }
  }
}

struct CopyButton: View {
  let title: String
  let text: String
  @State private var copied = false

  var body: some View {
    Button {
      Clipboard.copy(text)
      copied = true
    } label: {
      Label(copied ? "Copied" : title, systemImage: copied ? "checkmark" : "doc.on.doc")
    }
    .buttonStyle(.borderless)
  }
}

enum Clipboard {
  @MainActor static func copy(_ text: String) {
    #if os(iOS)
      UIPasteboard.general.string = text
    #else
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(text, forType: .string)
    #endif
  }
}
