// JSON examples written from docs/api.md. Golden fixtures from the server replace or extend these later.
enum Examples {
  static let ask = """
    {
      "id": "itm_0123456789abcdef",
      "kind": "ask",
      "project": "slot-booking",
      "agent": "Claude Code",
      "risk": "high",
      "state": "answered",
      "createdAt": "2026-12-18T15:04:05.123Z",
      "updatedAt": "2026-12-18T15:10:00.000Z",
      "feedback": ["unclear", "opened_code"],
      "to": "owner",
      "question": "Drop the legacy bookings table?",
      "context": "It has no readers since March.",
      "options": [
        {"id": "a", "label": "Drop it", "consequence": "Frees 2 GB."},
        {"id": "b", "label": "Keep it", "consequence": "Nothing changes."}
      ],
      "recommendation": {"option": "a", "reason": "No readers."},
      "evidence": ["grep shows no queries"],
      "dependsOn": ["itm_aaaaaaaaaaaaaaaa"],
      "unknowns": "Backups may reference it.",
      "ifUnanswered": "I keep it.",
      "answer": {"choice": "a", "text": "Go ahead.", "at": "2026-12-18T15:10:00.000Z"},
      "someFutureField": {"nested": true}
    }
    """

  static let openAsk = """
    {
      "id": "itm_1111111111111111",
      "kind": "ask",
      "project": "slot-booking",
      "agent": "Agent",
      "risk": "low",
      "state": "open",
      "createdAt": "2026-12-18T15:04:05.123Z",
      "updatedAt": "2026-12-18T15:04:05.123Z",
      "feedback": [],
      "to": "contributor",
      "question": "Which colour?",
      "context": "",
      "options": [
        {"id": "a", "label": "Red", "consequence": "Bold."},
        {"id": "b", "label": "Blue", "consequence": "Calm."}
      ],
      "recommendation": {"option": "b", "reason": "Matches the logo."},
      "evidence": [],
      "dependsOn": [],
      "unknowns": "",
      "ifUnanswered": "Blue.",
      "answer": null
    }
    """

  static let tell = """
    {
      "id": "itm_2222222222222222",
      "kind": "tell",
      "project": "slot-booking",
      "agent": "Codex",
      "risk": "low",
      "state": "reversed",
      "createdAt": "2026-12-18T14:00:00.000Z",
      "updatedAt": "2026-12-18T14:30:00.500Z",
      "feedback": ["should_have_asked"],
      "decision": "Use SQLite.",
      "rejected": ["Postgres", "Files"],
      "reason": "Already in the stack.",
      "reversal": {"text": "Use Postgres.", "at": "2026-12-18T14:30:00.500Z"}
    }
    """

  static let update = """
    {
      "id": "itm_3333333333333333",
      "kind": "update",
      "project": "docs",
      "agent": "Agent",
      "risk": "low",
      "state": "posted",
      "createdAt": "2026-12-18T13:00:00.000Z",
      "updatedAt": "2026-12-18T13:00:00.000Z",
      "feedback": [],
      "summary": "Docs site deployed.",
      "link": "https://example.com/docs"
    }
    """

  static let proposal = """
    {
      "id": "itm_4444444444444444",
      "kind": "proposal",
      "project": "ideas",
      "agent": "Claude Code",
      "risk": "low",
      "state": "changes_requested",
      "createdAt": "2026-12-18T12:00:00.000Z",
      "updatedAt": "2026-12-18T12:30:00.000Z",
      "feedback": [],
      "title": "Waitlist for full slots",
      "size": "small",
      "problem": "Full slots turn people away.",
      "inScope": [
        {"text": "Join a waitlist", "ideaIds": ["idea_0123456789abcdef"], "addedByAgent": false},
        {"text": "Email on opening", "ideaIds": [], "addedByAgent": true}
      ],
      "outOfScope": ["SMS"],
      "design": "A table and a button.",
      "openDecisions": [
        {"question": "Cap the list?", "options": ["10", "No cap"], "recommendation": "10"}
      ],
      "done": "A user can join and is emailed.",
      "version": 2,
      "ideaIds": ["idea_0123456789abcdef"],
      "reviews": [
        {"action": "comment", "version": 1, "text": "Add email.", "at": "2026-12-18T12:10:00.000Z"}
      ]
    }
    """

  static let idea = """
    {"id": "idea_0123456789abcdef", "text": "Let people queue for full slots.", "status": "in_proposal",
     "createdAt": "2026-12-18T11:00:00.000Z"}
    """

  static var briefing: String {
    """
    {
      "needsYou": [\(ask), \(proposal)],
      "decidedWithoutYou": [\(tell)],
      "whatChanged": [{"project": "docs", "items": [\(update)]}],
      "generatedAt": "2026-12-18T16:00:00.000Z"
    }
    """
  }

  static var contributor: String {
    """
    {"ideas": [\(idea)], "questions": [\(openAsk)]}
    """
  }

  static let emptyBriefing = """
    {"needsYou": [], "decidedWithoutYou": [], "whatChanged": [], "generatedAt": "2026-12-18T16:00:00Z"}
    """
}
