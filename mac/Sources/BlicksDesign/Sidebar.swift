import SwiftUI

/// A chat with its sub-tasks folded under it.
struct ChatNode: Identifiable, Hashable {
	var chat: SessionSummary
	var kids: [ChatNode]?
	var id: String { chat.id }
}

/// Home, the sites, every chat grouped by site, and Settings at the foot.
struct Sidebar: View {
	@ObservedObject var store: Store
	/// The site groups folded shut, by site id (removed sites: ""). Kept by site, not by position:
	/// the groups reorder as work happens, and a fold kept by position landed on another site.
	@AppStorage("collapsedSiteGroups") private var collapsedRaw = ""

	var body: some View {
		List(selection: selection) {
			Label("Home", systemImage: "house").tag("home")
			Label("New chat", systemImage: "square.and.pencil").tag("new")

			Section("Sites") {
				ForEach(store.sites) { site in
					// A row of the list, so a click selects it as any row does. The site being worked
					// on stays marked while one of its chats is open.
					let active = site.id == store.page.siteId && store.page.view != "home"
					HStack {
						Label {
							Text(site.name).fontWeight(active ? .semibold : .regular)
						} icon: {
							Image(systemName: site.isBuiltin ? "shippingbox" : "globe")
								.foregroundStyle(active ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
						}
						Spacer()
						siteBadge(site)
					}
					.contentShape(Rectangle())
					.tag("site:\(site.id)")
					.help("Start a new chat on \(site.name)")
					.contextMenu {
						Button("New Chat") { store.send("new", site.id) }
						if let box = site.sandbox, box.status == "stopped" || box.status == "error" {
							Button(box.isSetUp ? "Start \(site.name)" : "Set Up \(site.name)") { Task { await store.startSandbox(site.id) } }
						}
						if !site.isBuiltin {
							Divider()
							Button("Remove \(site.name)…", role: .destructive) { store.removing = site }
						}
					}
				}
				Button { store.addingSite = true } label: { Label("Add a site", systemImage: "plus") }
					.buttonStyle(.plain)
					.foregroundStyle(.secondary)
			}

			ForEach(groups, id: \.0) { siteId, nodes in
				Section(isExpanded: expanded(siteId)) {
					OutlineGroup(nodes, children: \.kids) { node in
						row(node.chat).tag(node.chat.id)
					}
				} header: {
					Text(siteId.isEmpty ? "Removed sites" : store.site(siteId)?.name ?? "")
				}
			}
		}
		.listStyle(.sidebar)
		.safeAreaInset(edge: .bottom) {
			VStack(spacing: 0) {
				UpdateRow(updater: store.updater)
			SettingsLink {
				HStack {
					Label("Settings", systemImage: "gearshape")
					Spacer()
					Text(store.state?.cli ?? "").font(.caption).foregroundStyle(.secondary).lineLimit(1)
				}
				.contentShape(Rectangle())
			}
			.buttonStyle(.plain)
			.help("The CLI and model that build, your instructions for every chat, and image sources")
			.padding(.horizontal, 16)
			.padding(.vertical, 10)
			}
			// Opaque, with a rule above, so the chats scroll under it rather than through it.
			.background(.bar)
			.overlay(alignment: .top) { Divider() }
		}
	}

	/// Picking a row opens it in the page; the page's own state decides what is selected.
	private var selection: Binding<String?> {
		Binding {
			switch store.page.view {
			case "session": return store.page.sessionId
			// A new chat on a site marks that site; one with none chosen yet marks New chat.
			case "new": return store.page.siteId.isEmpty ? "new" : "site:\(store.page.siteId)"
			case "home": return "home"
			default: return nil
			}
		} set: { id in
			guard let id else { return }
			switch id {
			case "home": store.send("home")
			case "new": store.send("new", store.currentSite?.id ?? "")
			case let id where id.hasPrefix("site:"): store.send("new", String(id.dropFirst(5)))
			default: if id != store.page.sessionId { store.send("open", id) }
			}
		}
	}

	@ViewBuilder private func siteBadge(_ site: Site) -> some View {
		if site.isBuiltin, let sandbox = site.sandbox ?? (site.id == "sandbox" ? store.state?.sandbox : nil), sandbox.status != "ready" {
			// Each sandbox by its own state. Stopped or failed, a button starts it; never started,
			// it is not set up, and its first start sets it up.
			switch sandbox.status {
			case "starting":
				HStack(spacing: 4) {
					ProgressView().controlSize(.mini)
					Text(sandbox.isSetUp ? "Starting" : "Setting up").font(.caption2.weight(.semibold)).foregroundStyle(.orange)
				}
				.help(sandbox.isSetUp ? "Starting WordPress…" : "Setting up WordPress: about a minute the first time")
			default:
				let failed = sandbox.status == "error"
				Button(failed ? "Try Again" : sandbox.isSetUp ? "Start" : "Set Up") {
					Task { await store.startSandbox(site.id) }
				}
				.controlSize(.mini)
				.buttonStyle(.bordered)
				.tint(failed ? .red : nil)
				.help(failed ? sandbox.error : sandbox.isSetUp ? "Stopped. Start it to build on it." : "Not set up yet. Setting it up takes about a minute the first time.")
			}
		} else {
			let n = store.sessions.filter { $0.siteId == site.id }.count
			if n > 0 { Text("\(n)").font(.caption).foregroundStyle(.secondary) }
		}
	}

	private func row(_ s: SessionSummary) -> some View {
		HStack(spacing: 6) {
			Text(s.title).lineLimit(1)
			Spacer(minLength: 4)
			if s.isRunning {
				ProgressView().controlSize(.mini)
				Text("working").font(.caption).foregroundStyle(.tint)
			} else {
				Text(age(s.updatedAt)).font(.caption).foregroundStyle(.secondary)
			}
		}
		.help(s.title)
	}

	private func expanded(_ siteId: String) -> Binding<Bool> {
		let key = siteId.isEmpty ? "removed" : siteId
		return Binding(
			get: { !collapsedRaw.split(separator: ",").contains(Substring(key)) },
			set: { open in
				var ids = Set(collapsedRaw.split(separator: ",").map(String.init))
				if open { ids.remove(key) } else { ids.insert(key) }
				collapsedRaw = ids.sorted().joined(separator: ",")
			}
		)
	}

	/// Chats by site, the site with the latest work first (the server sends them newest first);
	/// sub-tasks under their chat; chats of removed sites last.
	private var groups: [(String, [ChatNode])] {
		let all = store.sessions
		let ids = Set(all.map(\.id))
		let known = Set(store.sites.map(\.id))
		func node(_ s: SessionSummary) -> ChatNode {
			let kids = all.filter { $0.parentId == s.id }.map(node)
			return ChatNode(chat: s, kids: kids.isEmpty ? nil : kids)
		}
		var order: [String] = []
		var map: [String: [ChatNode]] = [:]
		for s in all where s.parentId.map({ !ids.contains($0) }) ?? true {
			let key = known.contains(s.siteId) ? s.siteId : ""
			if map[key] == nil { order.append(key) }
			map[key, default: []].append(node(s))
		}
		if let i = order.firstIndex(of: "") { order.append(order.remove(at: i)) }
		return order.map { ($0, map[$0] ?? []) }
	}
}

/// Shown above Settings while an update is available or installing.
struct UpdateRow: View {
	@ObservedObject var updater: Updater

	var body: some View {
		switch updater.phase {
		case .available(let r):
			Button { updater.announce = true } label: {
				Label("Update to \(r.version)", systemImage: "arrow.down.circle.fill")
					.frame(maxWidth: .infinity, alignment: .leading)
					.contentShape(Rectangle())
			}
			.buttonStyle(.plain)
			.foregroundStyle(.tint)
			.padding(.horizontal, 16)
			.padding(.top, 8)
		case .downloading(let r), .installing(let r):
			HStack(spacing: 8) {
				ProgressView().controlSize(.small)
				Text(updater.phase == .downloading(r) ? "Downloading \(r.version)…" : "Installing \(r.version)…").font(.callout)
				Spacer()
			}
			.padding(.horizontal, 16)
			.padding(.top, 8)
		default:
			EmptyView()
		}
	}
}
