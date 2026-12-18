import SwiftUI
import WardroomKit

/// The owner's home. iPhone: a navigation stack. iPad and Mac: the briefing as sidebar, the item as detail.
struct OwnerView: View {
  @Environment(AppModel.self) private var model
  @State private var selection: String?
  #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
  #endif

  var body: some View {
    Group {
      #if os(iOS)
        if sizeClass == .compact {
          NavigationStack {
            BriefingList(selection: nil)
              .navigationDestination(for: String.self) { id in
                ItemDetailView(itemID: id)
              }
          }
        } else {
          split
        }
      #else
        split
      #endif
    }
    .task { await model.briefing.poll() }
  }

  // Both columns from launch: in iPad portrait the default hides the briefing behind a button, leaving an empty detail.
  @State private var columns = NavigationSplitViewVisibility.all

  private var split: some View {
    NavigationSplitView(columnVisibility: $columns) {
      BriefingList(selection: $selection)
        .navigationSplitViewColumnWidth(min: 260, ideal: 320)
    } detail: {
      NavigationStack {
        if let selection {
          ItemDetailView(itemID: selection)
            .id(selection)
        } else {
          ContentUnavailableView(
            "No Item Selected", systemImage: "sidebar.left",
            description: Text("Choose an item in the briefing to see it here."))
        }
      }
    }
    .navigationSplitViewStyle(.balanced)
  }
}

/// The briefing in three sections. With a selection binding it drives a split view; without one it pushes.
struct BriefingList: View {
  @Environment(AppModel.self) private var model
  let selection: Binding<String?>?
  @State private var showingPeople = false

  private var store: BriefingStore { model.briefing }

  var body: some View {
    content
      .navigationTitle("Briefing")
      .settingsToolbar()
      .toolbar {
        if model.session.connection.managesPeople {
          ToolbarItem(placement: .primaryAction) {
            Button {
              showingPeople = true
            } label: {
              Label("People", systemImage: "person.2")
            }
          }
        }
      }
      .sheet(isPresented: $showingPeople) {
        NavigationStack { PeopleView() }
          .sheetFrame()
      }
      .safeAreaInset(edge: .top) {
        if store.briefing != nil, let message = store.errorMessage {
          ErrorBanner(message: message)
        }
      }
  }

  @ViewBuilder private var content: some View {
    if let briefing = store.briefing {
      if briefing.isEmpty {
        ContentUnavailableView(
          "Nothing Yet", systemImage: "tray",
          description: Text("No agent has asked, decided or reported anything."))
      } else {
        list(briefing)
      }
    } else if let message = store.errorMessage {
      ContentUnavailableView {
        Label("Can't Load the Briefing", systemImage: "exclamationmark.triangle")
      } description: {
        Text(message)
      } actions: {
        Button("Try Again") { Task { await store.refresh() } }
      }
    } else {
      ProgressView("Loading the briefing")
    }
  }

  /// `.refreshable` sits on each List: applied to the conditional content around it, pull to refresh did not run.
  @ViewBuilder private func list(_ briefing: Briefing) -> some View {
    if let selection {
      List(selection: selection) { sections(briefing) }
        .refreshable { await store.refresh() }
    } else {
      List { sections(briefing) }
        .refreshable { await store.refresh() }
    }
  }

  @ViewBuilder private func sections(_ briefing: Briefing) -> some View {
    Section("Needs you") {
      if briefing.needsYou.isEmpty {
        Text("Nothing needs you right now.").foregroundStyle(.secondary)
      }
      ForEach(briefing.needsYou) { row($0) }
    }
    Section("Decided without you") {
      if briefing.decidedWithoutYou.isEmpty {
        Text("No decisions yet.").foregroundStyle(.secondary)
      }
      ForEach(briefing.decidedWithoutYou) { row($0) }
    }
    if briefing.whatChanged.isEmpty {
      Section("What changed") {
        Text("No updates yet.").foregroundStyle(.secondary)
      }
    }
    ForEach(briefing.whatChanged) { group in
      Section("What changed: \(group.project)") {
        ForEach(group.items) { row($0) }
      }
    }
  }

  private func row(_ item: Item) -> some View {
    NavigationLink(value: item.id) {
      ItemRow(item: item)
    }
  }
}

struct ItemRow: View {
  let item: Item

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(item.displayTitle)
        .font(.body)
        .lineLimit(3)
      Label(item.rowSubtitle, systemImage: item.risk == .high ? "exclamationmark.shield" : item.kindSymbol)
        .font(.caption)
        .foregroundStyle(.secondary)
        .labelStyle(.titleAndIcon)
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
  }
}

struct ErrorBanner: View {
  let message: String

  var body: some View {
    Label(message, systemImage: "exclamationmark.triangle")
      .font(.footnote)
      .padding(.horizontal)
      .padding(.vertical, 8)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(.bar)
  }
}

extension Item {
  var kindSymbol: String {
    switch kind {
    case .ask: "questionmark.bubble"
    case .tell: "checkmark.seal"
    case .update: "arrow.triangle.2.circlepath"
    case .proposal: "doc.text"
    case .unknown: "circle"
    }
  }
}
