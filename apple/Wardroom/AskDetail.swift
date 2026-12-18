import SwiftUI
import WardroomKit

/// An ask for the owner: the question, the answer control while open, the answer once answered.
struct AskDetail: View {
  @Environment(AppModel.self) private var model
  let item: Item

  var body: some View {
    AskSections(item: item) { choice, text in
      await model.briefing.answer(item, choice: choice, text: text)
    }
  }
}

/// The sections of an ask, shared by the owner and the contributor. `submit` sends an answer and reports success.
struct AskSections: View {
  let item: Item
  let submit: (String?, String) async -> Bool

  var body: some View {
    TextSection(title: "Question", text: item.question)
    TextSection(title: "Context", text: item.context)
    if item.state == .open {
      AnswerControl(item: item, submit: submit)
    } else if let answer = item.answer {
      Section("Answer") {
        if let option = item.option(id: answer.choice) {
          LabeledContent("Chosen", value: option.label)
        }
        if !answer.text.isEmpty {
          Text(answer.text).textSelection(.enabled)
        }
        Text(answer.at, format: .dateTime.day().month().hour().minute())
          .font(.footnote).foregroundStyle(.secondary)
      }
    } else {
      OptionsSection(item: item, selection: nil)
    }
    ListSection(title: "Evidence", lines: item.evidence)
    ListSection(title: "Depends on", lines: item.dependsOn)
    TextSection(title: "Unknowns", text: item.unknowns)
    TextSection(title: "If unanswered", text: item.ifUnanswered)
  }
}

/// Options with their consequences. With a selection binding each option is a button that picks it.
struct OptionsSection: View {
  let item: Item
  let selection: Binding<String?>?

  var body: some View {
    if let options = item.options, !options.isEmpty {
      Section("Options") {
        ForEach(options) { option in
          if let selection {
            let selected = selection.wrappedValue == option.id
            Button {
              selection.wrappedValue = selected ? nil : option.id
            } label: {
              HStack(alignment: .firstTextBaseline) {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                  .accessibilityHidden(true)
                OptionText(option: option)
              }
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected ? [.isSelected] : [])
          } else {
            OptionText(option: option)
          }
        }
      }
    }
  }
}

struct OptionText: View {
  let option: AskOption

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(option.label).font(.body)
      Text(option.consequence).font(.callout).foregroundStyle(.secondary)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Pick an option and/or write an answer. The recommendation stays hidden until asked for, so it does not anchor
/// the answer. High-risk answers ask for device authentication, which the store enforces.
struct AnswerControl: View {
  let item: Item
  let submit: (String?, String) async -> Bool
  @State private var draft = AnswerDraft()
  @State private var showRecommendation = false
  @State private var sending = false

  var body: some View {
    OptionsSection(item: item, selection: $draft.choice)
    if let recommendation = item.recommendation {
      Section {
        if showRecommendation {
          let label = item.option(id: recommendation.option)?.label ?? recommendation.option
          LabeledContent("Recommended", value: label)
          Text(recommendation.reason)
        } else {
          Button("Show Recommendation") { showRecommendation = true }
        }
      }
    }
    Section {
      TextField("Answer in your own words (optional with an option)", text: $draft.text, axis: .vertical)
        .lineLimit(2...8)
        .revealsOnFocus("send-answer", while: draft.text)
      Button {
        sending = true
        Task {
          if await submit(draft.choice, draft.text) { draft = AnswerDraft() }
          sending = false
        }
      } label: {
        if sending {
          ProgressView()
        } else {
          Text("Send Answer")
        }
      }
      .disabled(!draft.canSubmit || sending)
      .id("send-answer")
    } header: {
      Text("Your answer")
    } footer: {
      if item.risk == .high {
        Label(
          "High risk: you confirm with Face ID, Touch ID or your passcode before the answer is sent.",
          systemImage: "lock")
      }
    }
  }
}
