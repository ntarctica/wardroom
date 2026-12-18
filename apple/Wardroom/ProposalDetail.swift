import SwiftUI
import WardroomKit

struct ProposalDetail: View {
  @Environment(AppModel.self) private var model
  let item: Item
  @State private var shownIdea: IdeaReference?

  var body: some View {
    TextSection(title: "Title", text: item.title)
    Section {
      if let size = item.size {
        LabeledContent("Size", value: size == .large ? "Large" : "Small")
      }
      if let version = item.version {
        LabeledContent("Version", value: "\(version)")
      }
    }
    TextSection(title: "Problem", text: item.problem)
    Section("In scope") {
      let scope = item.inScope ?? []
      if scope.isEmpty {
        Text("Nothing listed.").foregroundStyle(.secondary)
      }
      ForEach(Array(scope.enumerated()), id: \.offset) { _, entry in
        ScopeRow(entry: entry) { shownIdea = IdeaReference(id: $0) }
      }
    }
    .task { await model.briefing.loadIdeas() }
    .sheet(item: $shownIdea) { reference in
      IdeaSheet(idea: model.briefing.ideasByID[reference.id], id: reference.id)
    }
    ListSection(title: "Out of scope", lines: item.outOfScope)
    TextSection(title: "Design", text: item.design)
    if let decisions = item.openDecisions, !decisions.isEmpty {
      Section("Open decisions") {
        ForEach(Array(decisions.enumerated()), id: \.offset) { _, decision in
          VStack(alignment: .leading, spacing: 4) {
            Text(decision.question)
            ForEach(decision.options, id: \.self) { option in
              Text("• \(option)").foregroundStyle(.secondary)
            }
            Text("Recommended: \(decision.recommendation)").font(.callout)
          }
        }
      }
    }
    TextSection(title: "Done when", text: item.done)
    ReviewHistory(reviews: item.reviews ?? [])
    ReviewControl(item: item)
  }
}

struct IdeaReference: Identifiable {
  let id: String
}

struct ScopeRow: View {
  let entry: ScopeItem
  let show: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(entry.text)
      if entry.addedByAgent {
        Label("Added by the agent", systemImage: "sparkles")
          .font(.caption).foregroundStyle(.secondary)
      }
      ForEach(entry.ideaIds, id: \.self) { id in
        Button {
          show(id)
        } label: {
          Label(id, systemImage: "lightbulb")
            .font(.caption)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Show idea \(id)")
      }
    }
  }
}

struct IdeaSheet: View {
  @Environment(\.dismiss) private var dismiss
  let idea: Idea?
  let id: String

  var body: some View {
    NavigationStack {
      Form {
        if let idea {
          Section("Idea") {
            Text(idea.text).textSelection(.enabled)
          }
          LabeledContent("Status", value: idea.status.label)
        } else {
          Text("This idea isn't loaded. Check the connection and try again.")
        }
      }
      .formStyle(.grouped)
      .navigationTitle(id)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
    }
    .frame(minWidth: 320, minHeight: 240)
  }
}

struct ReviewHistory: View {
  let reviews: [Review]

  var body: some View {
    if !reviews.isEmpty {
      Section("Review history") {
        ForEach(Array(reviews.enumerated()), id: \.offset) { _, review in
          VStack(alignment: .leading, spacing: 2) {
            Text("\(review.action.title), version \(review.version)").font(.headline)
            if !review.text.isEmpty { Text(review.text) }
            Text(review.at, format: .dateTime.day().month().hour().minute())
              .font(.footnote).foregroundStyle(.secondary)
          }
        }
      }
    }
  }
}

/// Approve, Comment and Decline, limited to what the proposal's state allows. Sends the version on screen.
struct ReviewControl: View {
  @Environment(AppModel.self) private var model
  let item: Item
  @State private var text = ""
  @State private var sending = false

  var body: some View {
    let actions = item.availableReviewActions
    if !actions.isEmpty {
      Section {
        TextField(
          actions.contains(.comment) ? "Comment (needed to request changes)" : "Note (optional)",
          text: $text, axis: .vertical
        )
        .lineLimit(2...8)
        ForEach(actions, id: \.self) { action in
          Button(action.title, role: action == .decline ? .destructive : nil) {
            sending = true
            Task {
              if await model.briefing.review(item, action: action, text: text) { text = "" }
              sending = false
            }
          }
          .disabled(sending || !action.canSubmit(text: text))
        }
      } header: {
        Text("Review version \(item.version ?? 1)")
      }
    }
  }
}
