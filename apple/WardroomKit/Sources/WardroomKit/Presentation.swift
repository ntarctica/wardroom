import Foundation

extension Item {
  /// The line shown in lists: the question, decision, summary or title.
  public var displayTitle: String {
    let title: String? =
      switch kind {
      case .ask: question
      case .tell: decision
      case .update: summary
      case .proposal: title
      case .unknown: nil
      }
    return title ?? id
  }

  public func option(id: String?) -> AskOption? {
    options?.first { $0.id == id }
  }

  /// Review actions the server accepts in the proposal's current state.
  public var availableReviewActions: [ReviewAction] {
    guard kind == .proposal else { return [] }
    switch state {
    case .pending: return [.approve, .comment, .decline]
    case .changesRequested: return [.decline]
    default: return []
    }
  }

  public var kindLabel: String {
    switch kind {
    case .ask: "Question"
    case .tell: "Decision"
    case .update: "Update"
    case .proposal: "Proposal"
    case .unknown: "Item"
    }
  }

  /// Every proposal has the fixed project `ideas`, which means nothing to a person.
  public var showsProject: Bool { kind != .proposal }

  /// The line under the title in lists: kind, then project (or size and version for a proposal), risk and state.
  public var rowSubtitle: String {
    var parts = [kindLabel]
    if kind == .proposal {
      if let size = size?.label { parts.append(size) }
      if let version { parts.append("v\(version)") }
    } else if !project.isEmpty {
      parts.append(project)
    }
    if risk == .high { parts.append(risk.label) }
    if kind != .update { parts.append(stateLabel) }
    return parts.joined(separator: " · ")
  }

  public var stateLabel: String {
    switch state {
    case .open: "Open"
    case .answered: "Answered"
    case .active: "Active"
    case .reversed: "Reversed"
    case .posted: "Posted"
    case .pending: "Pending"
    case .changesRequested: "Changes requested"
    case .approved: "Approved"
    case .declined: "Declined"
    case .unknown: "Unknown"
    }
  }
}

extension String {
  var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// An answer being written: an option, text, or both.
public struct AnswerDraft: Equatable, Sendable {
  public var choice: String?
  public var text: String

  public init(choice: String? = nil, text: String = "") {
    self.choice = choice
    self.text = text
  }

  public var canSubmit: Bool { choice != nil || !text.trimmed.isEmpty }
}

extension ReviewAction {
  public func canSubmit(text: String) -> Bool {
    self != .comment || !text.trimmed.isEmpty
  }

  public var title: String {
    switch self {
    case .approve: "Approve"
    case .comment: "Comment"
    case .decline: "Decline"
    case .unknown: "Review"
    }
  }
}

extension IdeaStatus {
  public var label: String {
    switch self {
    case .heard: "Heard"
    case .inProposal: "In a proposal"
    case .planned: "Planned"
    case .unknown: "Unknown"
    }
  }
}

extension ProposalSize {
  public var label: String? {
    switch self {
    case .small: "Small"
    case .large: "Large"
    case .unknown: nil
    }
  }
}

extension Idea {
  public static let placeholderLabel = "Idea"

  /// The words shown for an idea a proposal cites: its text, or a neutral placeholder while ideas load or when the id
  /// is unknown. Never the raw id.
  public static func label(for id: String, in ideas: [String: Idea]) -> String {
    guard let text = ideas[id]?.text.trimmed, !text.isEmpty else { return placeholderLabel }
    return text
  }
}

extension FeedbackMark {
  public var title: String {
    switch self {
    case .didntNeedToAsk: "Didn't need to ask"
    case .shouldHaveAsked: "Should have asked"
    case .unclear: "Unclear"
    case .openedCode: "Opened the code"
    case .unknown: "Other"
    }
  }
}

extension Risk {
  public var label: String {
    switch self {
    case .low: "Low risk"
    case .high: "High risk"
    case .unknown: "Unknown risk"
    }
  }
}

/// What the Mac menu bar shows: the number of items that need the owner and the first few titles.
public struct MenuSummary: Equatable, Sendable {
  public var count: Int
  public var titles: [String]

  public init(briefing: Briefing?, limit: Int = 3) {
    let items = briefing?.needsYou ?? []
    count = items.count
    titles = items.prefix(limit).map(\.displayTitle)
  }
}

public enum ServerURL {
  public static let defaultString = "http://localhost:8787"

  /// Parses what a person typed in Settings. A missing scheme means http.
  public static func parse(_ string: String) -> URL? {
    var text = string.trimmed
    guard !text.isEmpty else { return nil }
    if !text.contains("://") { text = "http://" + text }
    guard let url = URL(string: text), let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https", url.host() != nil
    else { return nil }
    return url
  }
}

extension APIError {
  /// A sentence for an error banner.
  public func message(baseURL: URL) -> String {
    switch self {
    case .server(_, _, let message): message
    case .unreachable:
      "Can't reach the server at \(baseURL.host() ?? baseURL.absoluteString)\(baseURL.port.map { ":\($0)" } ?? "")."
    case .decoding: "The server sent a response this app doesn't understand."
    }
  }
}
