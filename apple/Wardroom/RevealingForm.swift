import SwiftUI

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
