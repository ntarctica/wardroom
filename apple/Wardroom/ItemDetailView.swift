import SwiftUI
import WardroomKit

/// One item, by kind, with the feedback menu.
struct ItemDetailView: View {
  @Environment(AppModel.self) private var model
  let itemID: String

  private var store: BriefingStore { model.briefing }

  var body: some View {
    Group {
      if let item = store.item(id: itemID) {
        RevealingForm {
          if let message = store.errorMessage {
            Section {
              Label(message, systemImage: "exclamationmark.triangle")
            }
          }
          if item.kind == .proposal {
            ProposalHeadline(item: item)
          }
          ItemHeader(item: item)
          switch item.kind {
          case .ask: AskDetail(item: item)
          case .tell: TellDetail(item: item)
          case .update: UpdateDetail(item: item)
          case .proposal: ProposalDetail(item: item)
          case .unknown:
            Text("This app doesn't know how to show this kind of item yet.")
          }
        }
        .toolbar {
          ToolbarItem(placement: .primaryAction) {
            FeedbackMenu(item: item)
          }
        }
      } else {
        ContentUnavailableView(
          "Item Not Loaded", systemImage: "questionmark.folder",
          description: Text("This item is not in the briefing. Wardroom is trying to load it."))
      }
    }
    .navigationTitle(store.item(id: itemID)?.kindLabel ?? "Item")
    #if os(iOS)
      // A proposal's own title is the headline row, so the screen title stays small.
      .navigationBarTitleDisplayMode(store.item(id: itemID)?.kind == .proposal ? .inline : .automatic)
    #endif
    .task { await store.loadItem(id: itemID) }
  }
}

/// A grouped form that scrolls a row into view when a field in it gains focus, so on iPhone the field and the
/// buttons under it stay above the keyboard. Rows opt in with `revealsOnFocus(_:while:)`.
struct RevealingForm<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    ScrollViewReader { proxy in
      Form { content }
        .formStyle(.grouped)
        .environment(
          \.revealRow,
          RowRevealer { id in
            // .center, not .bottom: the form's bottom edge can sit behind the keyboard, which hid the last buttons.
            withAnimation { proxy.scrollTo(id, anchor: .center) }
          })
    }
  }
}

/// Scrolls the enclosing `RevealingForm` to the row with an id. Does nothing outside one.
struct RowRevealer: Equatable {
  var scroll: @MainActor (String) -> Void = { _ in }

  @MainActor func callAsFunction(_ id: String) { scroll(id) }

  // The proxy a revealer captures stays valid for its reader's life, so any two compare equal and a new closure on
  // each update does not invalidate the rows that read it.
  static func == (_: Self, _: Self) -> Bool { true }
}

extension EnvironmentValues {
  @Entry var revealRow = RowRevealer()
}

extension View {
  /// On iOS, scrolls the row with id `target` into view when this field gains focus and while `value` changes.
  func revealsOnFocus(_ target: String, while value: some Equatable) -> some View {
    modifier(RevealOnFocus(target: target, value: value))
  }
}

struct RevealOnFocus<Value: Equatable>: ViewModifier {
  @Environment(\.revealRow) private var reveal
  @FocusState private var focused: Bool
  let target: String
  let value: Value

  func body(content: Content) -> some View {
    #if os(iOS)
      content
        .focused($focused)
        .onChange(of: focused) { _, isFocused in
          guard isFocused else { return }
          // Wait for the keyboard to finish appearing so the scroll accounts for its height.
          Task {
            try? await Task.sleep(for: .milliseconds(350))
            reveal(target)
          }
        }
        .onChange(of: value) {
          if focused { reveal(target) }
        }
    #else
      content
    #endif
  }
}

struct ItemHeader: View {
  let item: Item

  var body: some View {
    Section {
      if item.showsProject {
        LabeledContent("Project", value: item.project)
      }
      LabeledContent("Posted by", value: item.agent)
      LabeledContent("Status", value: item.stateLabel)
      if item.kind == .ask || item.kind == .tell {
        LabeledContent("Risk") {
          Label(item.risk.label, systemImage: item.risk == .high ? "exclamationmark.shield" : "shield")
        }
      }
      LabeledContent("Posted") {
        Text(item.createdAt, format: .dateTime.day().month().hour().minute())
      }
    }
  }
}

/// The four feedback marks. A check marks those already set; the server only adds marks.
struct FeedbackMenu: View {
  @Environment(AppModel.self) private var model
  let item: Item

  var body: some View {
    Menu {
      ForEach(FeedbackMark.allMarks, id: \.self) { mark in
        Button {
          Task { await model.briefing.addFeedback(item, mark: mark) }
        } label: {
          if item.feedback.contains(mark) {
            Label(mark.title, systemImage: "checkmark")
          } else {
            Text(mark.title)
          }
        }
        .accessibilityAddTraits(item.feedback.contains(mark) ? .isSelected : [])
      }
    } label: {
      Label("Feedback", systemImage: "flag")
    }
  }
}

/// A titled block of text, skipped when empty.
struct TextSection: View {
  let title: String
  let text: String?

  var body: some View {
    if let text, !text.isEmpty {
      Section(title) {
        Text(text).textSelection(.enabled)
      }
    }
  }
}

/// A titled list of strings, skipped when empty.
struct ListSection: View {
  let title: String
  let lines: [String]?

  var body: some View {
    if let lines, !lines.isEmpty {
      Section(title) {
        ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
          Text(line).textSelection(.enabled)
        }
      }
    }
  }
}

struct TellDetail: View {
  @Environment(AppModel.self) private var model
  let item: Item
  @State private var note = ""
  @State private var sending = false
  @State private var confirming = false

  var body: some View {
    TextSection(title: "Decision", text: item.decision)
    TextSection(title: "Reason", text: item.reason)
    ListSection(title: "Rejected options", lines: item.rejected)
    if let reversal = item.reversal {
      Section("Reversed") {
        Text(reversal.text.isEmpty ? "Reversed without a note." : reversal.text)
        Text(reversal.at, format: .dateTime.day().month().hour().minute())
          .font(.footnote).foregroundStyle(.secondary)
      }
    } else if item.state == .active {
      Section {
        TextField("Note for the agent (optional)", text: $note, axis: .vertical)
          .lineLimit(2...6)
          .revealsOnFocus("reverse-button", while: note)
        Button("Reverse Decision", role: .destructive) { confirming = true }
          .disabled(sending)
          .id("reverse-button")
          .confirmationDialog("Reverse this decision?", isPresented: $confirming) {
            Button("Reverse", role: .destructive) {
              sending = true
              Task {
                if await model.briefing.reverse(item, note: note) { note = "" }
                sending = false
              }
            }
          }
      } header: {
        Text("Reverse")
      } footer: {
        Text("The agent sees the reversal and your note.")
      }
    }
  }
}

struct UpdateDetail: View {
  let item: Item

  var body: some View {
    TextSection(title: "Summary", text: item.summary)
    if let link = item.link, let url = URL(string: link) {
      Section("Link") {
        Link(destination: url) {
          Label(link, systemImage: "link")
        }
      }
    }
  }
}
