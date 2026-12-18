import Foundation
import Testing

@testable import WardroomKit

@Suite struct ModelsTests {
  func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
    try WardroomJSON.decoder.decode(type, from: Data(json.utf8))
  }

  @Test func decodesAsk() throws {
    let item = try decode(Item.self, Examples.ask)
    #expect(item.id == "itm_0123456789abcdef")
    #expect(item.kind == .ask)
    #expect(item.risk == .high)
    #expect(item.state == .answered)
    #expect(item.agent == "Claude Code")
    #expect(item.feedback == [.unclear, .openedCode])
    #expect(item.to == .owner)
    #expect(item.question == "Drop the legacy bookings table?")
    #expect(item.options?.map(\.id) == ["a", "b"])
    #expect(item.options?.first?.consequence == "Frees 2 GB.")
    #expect(item.recommendation == Recommendation(option: "a", reason: "No readers."))
    #expect(item.evidence == ["grep shows no queries"])
    #expect(item.dependsOn == ["itm_aaaaaaaaaaaaaaaa"])
    #expect(item.unknowns == "Backups may reference it.")
    #expect(item.ifUnanswered == "I keep it.")
    #expect(item.answer?.choice == "a")
    #expect(item.answer?.text == "Go ahead.")
    let created = try #require(item.createdAt.timeIntervalSince1970 as Double?)
    #expect(abs(created - 1_797_606_245.123) < 0.0005)
  }

  @Test func decodesOpenAskWithNullAnswer() throws {
    let item = try decode(Item.self, Examples.openAsk)
    #expect(item.state == .open)
    #expect(item.to == .contributor)
    #expect(item.answer == nil)
    #expect(item.feedback.isEmpty)
  }

  @Test func decodesTell() throws {
    let item = try decode(Item.self, Examples.tell)
    #expect(item.kind == .tell)
    #expect(item.state == .reversed)
    #expect(item.decision == "Use SQLite.")
    #expect(item.rejected == ["Postgres", "Files"])
    #expect(item.reason == "Already in the stack.")
    #expect(item.reversal?.text == "Use Postgres.")
    #expect(item.feedback == [.shouldHaveAsked])
  }

  @Test func decodesUpdate() throws {
    let item = try decode(Item.self, Examples.update)
    #expect(item.kind == .update)
    #expect(item.state == .posted)
    #expect(item.summary == "Docs site deployed.")
    #expect(item.link == "https://example.com/docs")
  }

  @Test func decodesProposal() throws {
    let item = try decode(Item.self, Examples.proposal)
    #expect(item.kind == .proposal)
    #expect(item.state == .changesRequested)
    #expect(item.title == "Waitlist for full slots")
    #expect(item.size == .small)
    #expect(item.problem == "Full slots turn people away.")
    #expect(item.inScope?.count == 2)
    #expect(item.inScope?.first?.ideaIds == ["idea_0123456789abcdef"])
    #expect(item.inScope?.last?.addedByAgent == true)
    #expect(item.outOfScope == ["SMS"])
    #expect(item.design == "A table and a button.")
    #expect(item.openDecisions?.first?.options == ["10", "No cap"])
    #expect(item.openDecisions?.first?.recommendation == "10")
    #expect(item.done == "A user can join and is emailed.")
    #expect(item.version == 2)
    #expect(item.ideaIds == ["idea_0123456789abcdef"])
    #expect(item.reviews?.first?.action == .comment)
    #expect(item.reviews?.first?.version == 1)
  }

  @Test func toleratesUnknownEnumValuesAndMissingOptionalKeys() throws {
    let json = """
      {"id": "itm_5555555555555555", "kind": "poll", "project": "x", "agent": "A", "risk": "medium",
       "state": "thinking", "createdAt": "2026-12-18T15:04:05Z", "updatedAt": "2026-12-18T15:04:05Z",
       "feedback": ["new_mark"]}
      """
    let item = try decode(Item.self, json)
    #expect(item.kind == .unknown)
    #expect(item.risk == .unknown)
    #expect(item.state == .unknown)
    #expect(item.feedback == [.unknown])
  }

  @Test func decodesIdea() throws {
    let idea = try decode(Idea.self, Examples.idea)
    #expect(idea.status == .inProposal)
    #expect(idea.text == "Let people queue for full slots.")
  }

  @Test func decodesBriefing() throws {
    let briefing = try decode(Briefing.self, Examples.briefing)
    #expect(briefing.needsYou.map(\.kind) == [.ask, .proposal])
    #expect(briefing.decidedWithoutYou.map(\.kind) == [.tell])
    #expect(briefing.whatChanged.first?.project == "docs")
    #expect(briefing.whatChanged.first?.items.first?.kind == .update)
  }

  @Test func decodesEmptyBriefingWithoutFractionalSeconds() throws {
    let briefing = try decode(Briefing.self, Examples.emptyBriefing)
    #expect(briefing.isEmpty)
  }

  @Test func decodesContributorView() throws {
    let view = try decode(ContributorView.self, Examples.contributor)
    #expect(view.ideas.map(\.id) == ["idea_0123456789abcdef"])
    #expect(view.questions.first?.to == .contributor)
  }

  @Test func decodesErrorBody() throws {
    let body = try decode(ErrorBody.self, #"{"error": {"code": "not_open", "message": "Item is answered."}}"#)
    #expect(body.error.code == .notOpen)
    #expect(body.error.message == "Item is answered.")
  }
}
