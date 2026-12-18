import SwiftUI
import WardroomKit

/// Owners only: people with their devices and agent keys, pending invitations, and the actions on them.
struct PeopleView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var shownInvitation: Invitation?
  @State private var creatingKey = false
  @State private var pendingRevoke: RevokeRequest?

  private var store: PeopleStore { model.people }
  private var me: Session? { model.session.connection.session }

  var body: some View {
    List {
      if let message = store.errorMessage {
        Section {
          Label(message, systemImage: "exclamationmark.triangle")
        }
      }
      ForEach(store.members) { member in
        memberSection(member)
      }
      Section("Pending invitations") {
        if store.invitations.isEmpty {
          Text("No pending invitations.").foregroundStyle(.secondary)
        }
        ForEach(store.invitations) { invitation in
          invitationRow(invitation)
        }
      }
    }
    .overlay {
      if store.members.isEmpty && store.isLoading {
        ProgressView("Loading people")
      }
    }
    .navigationTitle("People")
    .refreshable { await store.refresh() }
    .task { await store.refresh() }
    .toolbar {
      ToolbarItem(placement: .confirmationAction) {
        Button("Done") { dismiss() }
      }
      ToolbarItem(placement: .primaryAction) {
        Menu {
          Button("Invite an Owner") { invite { await store.invitePerson(role: .owner) } }
          Button("Invite a Contributor") { invite { await store.invitePerson(role: .contributor) } }
          Button("Add Another of My Devices") { invite { await store.inviteDevice(personID: nil) } }
          Divider()
          Button("New Agent Key") { creatingKey = true }
        } label: {
          Label("Add", systemImage: "plus")
        }
      }
    }
    .sheet(item: $shownInvitation) { invitation in
      NavigationStack {
        InvitationView(invitation: invitation, personName: invitation.personId.flatMap { store.member(id: $0)?.name })
      }
      .sheetFrame()
    }
    .sheet(isPresented: $creatingKey) {
      NavigationStack { AgentKeyView() }
        .sheetFrame()
    }
    .confirmationDialog(
      pendingRevoke?.title ?? "", isPresented: isConfirmingRevoke, titleVisibility: .visible,
      presenting: pendingRevoke
    ) { request in
      Button(request.button, role: .destructive) {
        Task { _ = await store.revoke(request.target) }
      }
      Button("Cancel", role: .cancel) {}
    } message: { request in
      Text(request.message)
    }
  }

  private func memberSection(_ member: Member) -> some View {
    Section {
      ForEach(member.devices) { device in
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            Text(device.id == me?.device.id ? "\(device.label) (this device)" : device.label)
            Text(deviceDetail(device)).font(.caption).foregroundStyle(.secondary)
          }
          Spacer()
          if device.revokedAt == nil {
            revokeButton(
              RevokeRequest(
                target: .device(device.id), title: "Revoke \(device.label)?",
                message: (device.id == me?.device.id
                  ? "This device is signed out at once. " : "That device is signed out at once. ")
                  + "Also revokes the agent keys and cancels the invitations created on this device.",
                button: "Revoke Device"))
          }
        }
      }
      ForEach(member.agentKeys) { key in
        HStack {
          VStack(alignment: .leading, spacing: 2) {
            Label(key.label, systemImage: "key")
            Text(keyDetail(key)).font(.caption).foregroundStyle(.secondary)
          }
          Spacer()
          if key.revokedAt == nil {
            revokeButton(
              RevokeRequest(
                target: .agentKey(key.id), title: "Revoke the key \(key.label)?",
                message: "Agents using this key can no longer post or read.", button: "Revoke Key"))
          }
        }
      }
      if member.isActive {
        Button("Add This Person's Device") { invite { await store.inviteDevice(personID: member.id) } }
        if member.id != me?.person.id {
          Button("Revoke \(member.name)", role: .destructive) {
            pendingRevoke = RevokeRequest(
              target: .person(member.id), title: "Revoke \(member.name)?",
              message: "Signs out every device of \(member.name), revokes their agent keys, and cancels "
                + "invitations they made.", button: "Revoke Person")
          }
        }
      }
    } header: {
      Text(memberHeader(member))
    }
  }

  private func invitationRow(_ invitation: Invitation) -> some View {
    HStack {
      VStack(alignment: .leading, spacing: 2) {
        Text(invitationTitle(invitation))
        Text("Expires \(invitation.expiresAt.formatted(.dateTime.day().month().hour().minute()))")
          .font(.caption).foregroundStyle(.secondary)
      }
      Spacer()
      revokeButton(
        RevokeRequest(
          target: .invitation(invitation.id), title: "Cancel this invitation?",
          message: "Its code stops working.", button: "Cancel Invitation"), label: "Cancel")
    }
  }

  private func revokeButton(_ request: RevokeRequest, label: String = "Revoke") -> some View {
    Button(label, role: .destructive) { pendingRevoke = request }
      .buttonStyle(.borderless)
  }

  private func invite(_ create: @escaping () async -> Invitation?) {
    Task {
      if let invitation = await create() { shownInvitation = invitation }
    }
  }

  private var isConfirmingRevoke: Binding<Bool> {
    Binding(get: { pendingRevoke != nil }, set: { if !$0 { pendingRevoke = nil } })
  }

  private func memberHeader(_ member: Member) -> String {
    var parts = [member.name, member.role.title]
    if member.id == me?.person.id { parts.append("You") }
    if !member.isActive { parts.append("Revoked") }
    return parts.joined(separator: " · ")
  }

  private func deviceDetail(_ device: Device) -> String {
    if device.revokedAt != nil { return "Revoked" }
    guard let seen = device.lastSeenAt else { return "Not used yet" }
    return "Last used \(seen.formatted(.relative(presentation: .named)))"
  }

  private func keyDetail(_ key: AgentKey) -> String {
    if key.revokedAt != nil { return "Revoked" }
    guard let used = key.lastUsedAt else { return "Agent key · not used yet" }
    return "Agent key · last used \(used.formatted(.relative(presentation: .named)))"
  }

  private func invitationTitle(_ invitation: Invitation) -> String {
    switch invitation.kind {
    case .person: "New \((invitation.role ?? .unknown).title.lowercased())"
    case .device:
      "Device for \(invitation.personId.flatMap { store.member(id: $0)?.name } ?? "a person")"
    case .unknown: "Invitation"
    }
  }
}

struct RevokeRequest: Equatable {
  var target: Revocable
  var title: String
  var message: String
  var button: String
}

extension View {
  /// Sheets on Mac size to their content, which is too small for a form; iOS ignores this.
  func sheetFrame() -> some View {
    #if os(macOS)
      frame(minWidth: 480, idealWidth: 560, minHeight: 420, idealHeight: 620)
    #else
      self
    #endif
  }
}
