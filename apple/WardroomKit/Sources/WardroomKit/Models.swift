import Foundation

/// A string enum that decodes values it does not know as `unknown`, so a newer server does not break decoding.
public protocol TolerantEnum: RawRepresentable, Codable, Hashable, Sendable where RawValue == String {
  static var unknownCase: Self { get }
}

extension TolerantEnum {
  public init(from decoder: any Decoder) throws {
    let raw = try decoder.singleValueContainer().decode(String.self)
    self = Self(rawValue: raw) ?? Self.unknownCase
  }
}

public enum ItemKind: String, TolerantEnum {
  case ask, tell, update, proposal, unknown
  public static var unknownCase: Self { .unknown }
}

public enum Risk: String, TolerantEnum {
  case low, high, unknown
  public static var unknownCase: Self { .unknown }
}

/// Every state of every kind. Ask: open, answered. Tell: active, reversed. Update: posted.
/// Proposal: pending, changes_requested, approved, declined.
public enum ItemState: String, TolerantEnum {
  case open, answered, active, reversed, posted, pending, approved, declined, unknown
  case changesRequested = "changes_requested"
  public static var unknownCase: Self { .unknown }
}

public enum Audience: String, TolerantEnum {
  case owner, contributor, unknown
  public static var unknownCase: Self { .unknown }
}

public enum FeedbackMark: String, TolerantEnum {
  case didntNeedToAsk = "didnt_need_to_ask"
  case shouldHaveAsked = "should_have_asked"
  case unclear
  case openedCode = "opened_code"
  case unknown
  public static var unknownCase: Self { .unknown }
  /// The marks the server accepts, in menu order.
  public static let allMarks: [FeedbackMark] = [.didntNeedToAsk, .shouldHaveAsked, .unclear, .openedCode]
}

public enum ProposalSize: String, TolerantEnum {
  case small, large, unknown
  public static var unknownCase: Self { .unknown }
}

public enum ReviewAction: String, TolerantEnum {
  case approve, comment, decline, unknown
  public static var unknownCase: Self { .unknown }
}

public enum IdeaStatus: String, TolerantEnum {
  case heard
  case inProposal = "in_proposal"
  case planned
  case unknown
  public static var unknownCase: Self { .unknown }
}

public struct AskOption: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var label: String
  public var consequence: String
}

public struct Recommendation: Codable, Hashable, Sendable {
  public var option: String
  public var reason: String
}

public struct Answer: Codable, Hashable, Sendable {
  public var choice: String?
  public var text: String
  public var at: Date
}

public struct Reversal: Codable, Hashable, Sendable {
  public var text: String
  public var at: Date
}

public struct ScopeItem: Codable, Hashable, Sendable {
  public var text: String
  public var ideaIds: [String]
  public var addedByAgent: Bool

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    text = try c.decode(String.self, forKey: .text)
    ideaIds = try c.decodeIfPresent([String].self, forKey: .ideaIds) ?? []
    addedByAgent = try c.decodeIfPresent(Bool.self, forKey: .addedByAgent) ?? false
  }
}

public struct OpenDecision: Codable, Hashable, Sendable {
  public var question: String
  public var options: [String]
  public var recommendation: String
}

public struct Review: Codable, Hashable, Sendable {
  public var action: ReviewAction
  public var version: Int
  public var text: String
  public var at: Date
}

/// One item of any kind. Common fields are required; kind-specific fields are optional because items are flat
/// and carry only their own kind's fields.
public struct Item: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var kind: ItemKind
  public var project: String
  public var agent: String
  public var risk: Risk
  public var state: ItemState
  public var createdAt: Date
  public var updatedAt: Date
  public var feedback: [FeedbackMark]

  // ask
  public var to: Audience?
  public var question: String?
  public var context: String?
  public var options: [AskOption]?
  public var recommendation: Recommendation?
  public var evidence: [String]?
  public var dependsOn: [String]?
  public var unknowns: String?
  public var ifUnanswered: String?
  public var answer: Answer?

  // tell
  public var decision: String?
  public var rejected: [String]?
  public var reason: String?
  public var reversal: Reversal?

  // update
  public var summary: String?
  public var link: String?

  // proposal
  public var title: String?
  public var size: ProposalSize?
  public var problem: String?
  public var inScope: [ScopeItem]?
  public var outOfScope: [String]?
  public var design: String?
  public var openDecisions: [OpenDecision]?
  public var done: String?
  public var version: Int?
  public var ideaIds: [String]?
  public var reviews: [Review]?

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    kind = try c.decode(ItemKind.self, forKey: .kind)
    project = try c.decodeIfPresent(String.self, forKey: .project) ?? ""
    agent = try c.decodeIfPresent(String.self, forKey: .agent) ?? "Agent"
    risk = try c.decodeIfPresent(Risk.self, forKey: .risk) ?? .low
    state = try c.decode(ItemState.self, forKey: .state)
    createdAt = try c.decode(Date.self, forKey: .createdAt)
    updatedAt = try c.decodeIfPresent(Date.self, forKey: .updatedAt) ?? createdAt
    feedback = try c.decodeIfPresent([FeedbackMark].self, forKey: .feedback) ?? []
    to = try c.decodeIfPresent(Audience.self, forKey: .to)
    question = try c.decodeIfPresent(String.self, forKey: .question)
    context = try c.decodeIfPresent(String.self, forKey: .context)
    options = try c.decodeIfPresent([AskOption].self, forKey: .options)
    recommendation = try c.decodeIfPresent(Recommendation.self, forKey: .recommendation)
    evidence = try c.decodeIfPresent([String].self, forKey: .evidence)
    dependsOn = try c.decodeIfPresent([String].self, forKey: .dependsOn)
    unknowns = try c.decodeIfPresent(String.self, forKey: .unknowns)
    ifUnanswered = try c.decodeIfPresent(String.self, forKey: .ifUnanswered)
    answer = try c.decodeIfPresent(Answer.self, forKey: .answer)
    decision = try c.decodeIfPresent(String.self, forKey: .decision)
    rejected = try c.decodeIfPresent([String].self, forKey: .rejected)
    reason = try c.decodeIfPresent(String.self, forKey: .reason)
    reversal = try c.decodeIfPresent(Reversal.self, forKey: .reversal)
    summary = try c.decodeIfPresent(String.self, forKey: .summary)
    link = try c.decodeIfPresent(String.self, forKey: .link)
    title = try c.decodeIfPresent(String.self, forKey: .title)
    size = try c.decodeIfPresent(ProposalSize.self, forKey: .size)
    problem = try c.decodeIfPresent(String.self, forKey: .problem)
    inScope = try c.decodeIfPresent([ScopeItem].self, forKey: .inScope)
    outOfScope = try c.decodeIfPresent([String].self, forKey: .outOfScope)
    design = try c.decodeIfPresent(String.self, forKey: .design)
    openDecisions = try c.decodeIfPresent([OpenDecision].self, forKey: .openDecisions)
    done = try c.decodeIfPresent(String.self, forKey: .done)
    version = try c.decodeIfPresent(Int.self, forKey: .version)
    ideaIds = try c.decodeIfPresent([String].self, forKey: .ideaIds)
    reviews = try c.decodeIfPresent([Review].self, forKey: .reviews)
  }
}

public struct Idea: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var text: String
  public var status: IdeaStatus
  public var createdAt: Date
}

public struct ProjectGroup: Codable, Hashable, Sendable, Identifiable {
  public var project: String
  public var items: [Item]
  public var id: String { project }
}

public struct Briefing: Codable, Hashable, Sendable {
  public var needsYou: [Item]
  public var decidedWithoutYou: [Item]
  public var whatChanged: [ProjectGroup]
  public var generatedAt: Date

  public var isEmpty: Bool { needsYou.isEmpty && decidedWithoutYou.isEmpty && whatChanged.isEmpty }

  /// Every item in the briefing, in section order.
  public var allItems: [Item] { needsYou + decidedWithoutYou + whatChanged.flatMap(\.items) }
}

public struct ContributorView: Codable, Hashable, Sendable {
  public var ideas: [Idea]
  public var questions: [Item]
}

public enum ErrorCode: String, TolerantEnum {
  case invalid
  case notFound = "not_found"
  case methodNotAllowed = "method_not_allowed"
  case wrongKind = "wrong_kind"
  case notOpen = "not_open"
  case notActive = "not_active"
  case notPending = "not_pending"
  case staleVersion = "stale_version"
  case forbiddenHost = "forbidden_host"
  case forbiddenOrigin = "forbidden_origin"
  case unsupportedMediaType = "unsupported_media_type"
  case unauthorized
  case forbiddenRole = "forbidden_role"
  case invalidCode = "invalid_code"
  case setupUnavailable = "setup_unavailable"
  case signatureRequired = "signature_required"
  case invalidSignature = "invalid_signature"
  case rateLimited = "rate_limited"
  case staleChallenge = "stale_challenge"
  case notHighRisk = "not_high_risk"
  case lastOwner = "last_owner"
  case unknown
  public static var unknownCase: Self { .unknown }
}

public struct ErrorBody: Codable, Hashable, Sendable {
  public struct Detail: Codable, Hashable, Sendable {
    public var code: ErrorCode
    public var message: String
  }
  public var error: Detail
}

public enum WardroomJSON {
  private static let fractional = Date.ISO8601FormatStyle(includingFractionalSeconds: true)

  /// Parses ISO 8601 with or without fractional seconds.
  public static let decoder: JSONDecoder = {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .custom { decoder in
      let container = try decoder.singleValueContainer()
      let string = try container.decode(String.self)
      if let date = try? Date(string, strategy: fractional) { return date }
      if let date = try? Date(string, strategy: .iso8601) { return date }
      throw DecodingError.dataCorruptedError(in: container, debugDescription: "Not an ISO 8601 date: \(string)")
    }
    return decoder
  }()

  public static let encoder: JSONEncoder = {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    return encoder
  }()
}
