import SwiftUI
import WardroomKit

/// The contributor's view: add an idea, see ideas and their status, answer questions.
struct ContributorScreen: View {
  @Environment(AppModel.self) private var model
  @State private var ideaText = ""
  @State private var sending = false

  private var store: ContributorStore { model.contributor }

  var body: some View {
    NavigationStack {
      content
        .navigationTitle("Ideas")
        .navigationDestination(for: String.self) { id in
          ContributorQuestionView(itemID: id)
        }
        .refreshable { await store.refresh() }
        .settingsToolbar()
    }
    .task { await store.poll() }
  }

  private var content: some View {
    List {
      Section {
        TextField("An idea, in your own words", text: $ideaText, axis: .vertical)
          .lineLimit(1...6)
        Button("Add Idea") {
          sending = true
          Task {
            if await store.addIdea(ideaText) { ideaText = "" }
            sending = false
          }
        }
        .disabled(sending || ideaText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      } header: {
        Text("New idea")
      } footer: {
        if let message = store.errorMessage {
          Label(message, systemImage: "exclamationmark.triangle")
        }
      }

      if let view = store.view {
        Section("Questions for you") {
          if view.questions.isEmpty {
            Text("No questions for you.").foregroundStyle(.secondary)
          }
          ForEach(view.questions) { question in
            NavigationLink(value: question.id) {
              ItemRow(item: question)
            }
          }
        }
        Section("Your ideas") {
          if view.ideas.isEmpty {
            Text("No ideas yet. Add one above.").foregroundStyle(.secondary)
          }
          ForEach(view.ideas) { idea in
            VStack(alignment: .leading, spacing: 4) {
              Text(idea.text).lineLimit(5)
              Text(idea.status.label).font(.caption).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
          }
        }
      } else if store.errorMessage == nil {
        Section {
          ProgressView("Loading")
        }
      } else {
        Section {
          Text("Can't load ideas and questions.")
          Button("Try Again") { Task { await store.refresh() } }
        }
      }
    }
  }
}

struct ContributorQuestionView: View {
  @Environment(AppModel.self) private var model
  let itemID: String

  var body: some View {
    let store = model.contributor
    Group {
      if let item = store.view?.questions.first(where: { $0.id == itemID }) {
        Form {
          if let message = store.errorMessage {
            Section {
              Label(message, systemImage: "exclamationmark.triangle")
            }
          }
          AskSections(item: item) { choice, text in
            await store.answer(item, choice: choice, text: text)
          }
        }
        .formStyle(.grouped)
      } else {
        ContentUnavailableView(
          "Question Not Found", systemImage: "questionmark.bubble",
          description: Text("This question is no longer in your list."))
      }
    }
    .navigationTitle("Question")
  }
}
