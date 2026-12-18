import Foundation
import Testing

@testable import WardroomKit

@Suite struct PresentationTests {
  func item(_ json: String) throws -> Item {
    try WardroomJSON.decoder.decode(Item.self, from: Data(json.utf8))
  }

  @Test func displayTitleByKind() throws {
    #expect(try item(Examples.ask).displayTitle == "Drop the legacy bookings table?")
    #expect(try item(Examples.tell).displayTitle == "Use SQLite.")
    #expect(try item(Examples.update).displayTitle == "Docs site deployed.")
    #expect(try item(Examples.proposal).displayTitle == "Waitlist for full slots")
  }

  @Test func answerDraftNeedsChoiceOrText() {
    #expect(!AnswerDraft().canSubmit)
    #expect(!AnswerDraft(choice: nil, text: "  \n").canSubmit)
    #expect(AnswerDraft(choice: "a", text: "").canSubmit)
    #expect(AnswerDraft(choice: nil, text: "Yes").canSubmit)
  }

  @Test func reviewNeedsTextOnlyForComment() {
    #expect(ReviewAction.approve.canSubmit(text: ""))
    #expect(ReviewAction.decline.canSubmit(text: ""))
    #expect(!ReviewAction.comment.canSubmit(text: " "))
    #expect(ReviewAction.comment.canSubmit(text: "Add email."))
  }

  @Test func reviewActionsFollowProposalState() throws {
    var proposal = try item(Examples.proposal)
    proposal.state = .pending
    #expect(proposal.availableReviewActions == [.approve, .comment, .decline])
    proposal.state = .changesRequested
    #expect(proposal.availableReviewActions == [.decline])
    proposal.state = .approved
    #expect(proposal.availableReviewActions.isEmpty)
    proposal.state = .declined
    #expect(proposal.availableReviewActions.isEmpty)
    #expect(try item(Examples.ask).availableReviewActions.isEmpty)
  }

  @Test func ideaStatusLabels() {
    #expect(IdeaStatus.heard.label == "Heard")
    #expect(IdeaStatus.inProposal.label == "In a proposal")
    #expect(IdeaStatus.planned.label == "Planned")
  }

  @Test func feedbackMarksHaveTitlesAndAllFour() {
    #expect(FeedbackMark.allMarks == [.didntNeedToAsk, .shouldHaveAsked, .unclear, .openedCode])
    #expect(FeedbackMark.allMarks.allSatisfy { !$0.title.isEmpty })
  }

  @Test func menuSummaryCountsNeedsYouAndListsFirstTitles() throws {
    let briefing = try WardroomJSON.decoder.decode(Briefing.self, from: Data(Examples.briefing.utf8))
    let summary = MenuSummary(briefing: briefing, limit: 1)
    #expect(summary.count == 2)
    #expect(summary.titles == ["Drop the legacy bookings table?"])
    #expect(MenuSummary(briefing: nil).count == 0)
  }

  @Test func optionLabelForAnswerChoice() throws {
    let ask = try item(Examples.ask)
    #expect(ask.option(id: "a")?.label == "Drop it")
    #expect(ask.option(id: "z") == nil)
  }

  @Test func serverURLParsing() {
    #expect(ServerURL.parse("http://localhost:8787")?.absoluteString == "http://localhost:8787")
    #expect(ServerURL.parse("  localhost:8787 ")?.absoluteString == "http://localhost:8787")
    #expect(ServerURL.parse("") == nil)
    #expect(ServerURL.parse("ftp://x") == nil)
  }

  @Test func ideaLabelShowsTextOrPlaceholder() throws {
    let idea = try WardroomJSON.decoder.decode(Idea.self, from: Data(Examples.idea.utf8))
    let ideas = [idea.id: idea]
    #expect(Idea.label(for: "idea_0123456789abcdef", in: ideas) == "Let people queue for full slots.")
    #expect(Idea.label(for: "idea_ffffffffffffffff", in: ideas) == "Idea")
    #expect(Idea.label(for: "idea_0123456789abcdef", in: [:]) == "Idea")
    var blank = idea
    blank.text = "  \n"
    #expect(Idea.label(for: blank.id, in: [blank.id: blank]) == "Idea")
  }

  @Test func rowSubtitleByKind() throws {
    let ask = try item(Examples.ask)
    #expect(ask.rowSubtitle == "Question · slot-booking · High risk · Answered")
    #expect(try item(Examples.tell).rowSubtitle == "Decision · slot-booking · Reversed")
    #expect(try item(Examples.update).rowSubtitle == "Update · docs")
    #expect(try item(Examples.proposal).rowSubtitle == "Proposal · Small · v2 · Changes requested")
  }

  @Test func proposalSubtitleSkipsMissingSizeAndVersion() throws {
    var proposal = try item(Examples.proposal)
    proposal.size = .large
    proposal.state = .pending
    #expect(proposal.rowSubtitle == "Proposal · Large · v2 · Pending")
    proposal.size = nil
    proposal.version = nil
    #expect(proposal.rowSubtitle == "Proposal · Pending")
  }

  @Test func projectIsHiddenOnlyForProposals() throws {
    #expect(try item(Examples.ask).showsProject)
    #expect(try item(Examples.update).showsProject)
    #expect(try !item(Examples.proposal).showsProject)
  }

  @Test func proposalSizeLabels() {
    #expect(ProposalSize.small.label == "Small")
    #expect(ProposalSize.large.label == "Large")
    #expect(ProposalSize.unknown.label == nil)
  }
}
