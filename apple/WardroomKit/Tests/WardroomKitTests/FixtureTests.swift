import Foundation
import Testing

@testable import WardroomKit

/// Decodes the golden fixtures that the server's contract suite checks against live responses
/// (`contract/fixtures/` at the repository root), so the app and the server agree on every field.
@Suite struct FixtureTests {
  // #filePath is apple/WardroomKit/Tests/WardroomKitTests/FixtureTests.swift; five levels up is the repository root.
  static let directory = (0..<5).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
    .appendingPathComponent("contract/fixtures")

  func load<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
    let data = try Data(contentsOf: Self.directory.appendingPathComponent("\(name).json"))
    return try WardroomJSON.decoder.decode(type, from: data)
  }

  /// Fails when a value the server sends is one the app does not know, which tolerant decoding would hide.
  func expectKnown(_ item: Item) {
    #expect(item.kind != .unknown, "\(item.id) kind")
    #expect(item.risk != .unknown, "\(item.id) risk")
    #expect(item.state != .unknown, "\(item.id) state")
    #expect(!item.agent.isEmpty, "\(item.id) agent")
  }

  @Test func askFixturesDecode() throws {
    for name in ["item-ask-answered", "item-ask-open", "item-ask-contributor"] {
      let item = try load(Item.self, name)
      expectKnown(item)
      #expect(item.kind == .ask)
      #expect(item.question?.isEmpty == false)
      #expect((item.options?.count ?? 0) >= 2)
      #expect(item.recommendation != nil)
      #expect(item.ifUnanswered?.isEmpty == false)
    }
    let answered = try load(Item.self, "item-ask-answered")
    #expect(answered.state == .answered)
    #expect(answered.answer != nil)
    #expect(try load(Item.self, "item-ask-contributor").to == .contributor)
  }

  @Test func tellFixturesDecode() throws {
    let active = try load(Item.self, "item-tell")
    expectKnown(active)
    #expect(active.decision?.isEmpty == false)
    #expect(active.reversal == nil)
    let reversed = try load(Item.self, "item-tell-reversed")
    expectKnown(reversed)
    #expect(reversed.reversal != nil)
  }

  @Test func updateAndProposalFixturesDecode() throws {
    let update = try load(Item.self, "item-update")
    expectKnown(update)
    #expect(update.summary?.isEmpty == false)
    let proposal = try load(Item.self, "item-proposal")
    expectKnown(proposal)
    #expect(proposal.title?.isEmpty == false)
    #expect((proposal.inScope?.count ?? 0) >= 1)
    #expect(proposal.version == 2)
    #expect(proposal.reviews?.isEmpty == false)
  }

  @Test func briefingAndContributorFixturesDecode() throws {
    let briefing = try load(Briefing.self, "briefing")
    let items = briefing.needsYou + briefing.decidedWithoutYou + briefing.whatChanged.flatMap(\.items)
    #expect(!items.isEmpty)
    items.forEach(expectKnown)
    let contributor = try load(ContributorView.self, "contributor")
    #expect(!contributor.ideas.isEmpty)
    #expect(contributor.ideas.allSatisfy { $0.status != .unknown })
    contributor.questions.forEach(expectKnown)
  }
}
