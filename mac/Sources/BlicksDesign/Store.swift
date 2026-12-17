import AppKit
import SwiftUI
import WebKit

/// What the web page says is on screen (`t: 'state'` from src/ui/shell.ts).
struct PageState: Equatable {
	var view = "home"
	var sessionId = ""
	var siteId = ""
	var title = ""
	var draft = false
	var live = false
	var running = false
	var credits = 0
	var canSend = false
}

/// The preview's own controls (`t: 'preview'`).
struct PreviewState: Equatable {
	var width = "100%"
	var mode = ""
	var canPick = false
	var canEdit = false
	var turns = false
	var draftUrl = ""
	var with: [String] = []
}

@MainActor
final class Store: ObservableObject {
	let server = Server()
	let updater = Updater()
	var api: API { API(base: server.base, token: server.token) }

	@Published var state: AppState?
	@Published var page = PageState()
	@Published var preview = PreviewState()
	@Published var addingSite = false
	@Published var removing: Site?
	@Published var error = ""

	/// The one web view, kept here so commands can reach it.
	private(set) var web: WKWebView?
	private var poll: Task<Void, Never>?

	func boot() async {
		updater.installServer = server
		updater.start()
		await server.start()
		if case .ready = server.phase {
			await refresh()
			startPolling()
		}
	}

	func retry() async {
		await server.restart()
		if case .ready = server.phase {
			web?.load(URLRequest(url: server.base))
			await refresh()
			startPolling()
		}
	}

	func attach(_ view: WKWebView) { web = view }

	/// The sidebar's lists. The page also says when it changed something; this catches the rest
	/// (sub-tasks finishing, the sandbox coming up).
	private func startPolling() {
		poll?.cancel()
		poll = Task { [weak self] in
			while !Task.isCancelled {
				try? await Task.sleep(for: .seconds(4))
				await self?.refresh()
			}
		}
	}

	/// Starts a sandbox that sits stopped or failed, then shows it starting at once.
	func startSandbox(_ id: String) async {
		do {
			try await api.startSandbox(id)
		} catch {
			self.error = error.localizedDescription
		}
		await refresh()
	}

	func refresh() async {
		do {
			let next = try await api.state()
			if state.map({ !same($0, next) }) ?? true { state = next }
		} catch {
			// The server this app attached to was stopped (its terminal closed, say): start its own.
			if server.attached { await retry() }
		}
	}

	private func same(_ a: AppState, _ b: AppState) -> Bool {
		a.sites == b.sites && a.sessions == b.sessions && a.sandbox == b.sandbox && a.cli == b.cli && a.images == b.images
	}

	// MARK: The page

	/// Runs one of the page's commands (see `command.current` in App.tsx and Preview.tsx).
	func send(_ cmd: String, _ arg: String = "") {
		guard let data = try? JSONSerialization.data(withJSONObject: [cmd, arg]), let args = String(data: data, encoding: .utf8) else { return }
		web?.evaluateJavaScript("window.__bdShell && window.__bdShell(...\(args))")
	}

	func received(_ body: Any) {
		guard let m = body as? [String: Any], let t = m["t"] as? String else { return }
		switch t {
		case "state":
			var p = PageState()
			p.view = m["view"] as? String ?? "home"
			p.sessionId = m["sessionId"] as? String ?? ""
			p.siteId = m["siteId"] as? String ?? ""
			p.title = m["title"] as? String ?? ""
			p.draft = m["draft"] as? Bool ?? false
			p.live = m["live"] as? Bool ?? false
			p.running = m["running"] as? Bool ?? false
			p.credits = m["credits"] as? Int ?? 0
			p.canSend = m["canSend"] as? Bool ?? false
			if p.view != "session" { preview = PreviewState() }
			page = p
		case "preview":
			var p = PreviewState()
			p.width = m["width"] as? String ?? "100%"
			p.mode = m["mode"] as? String ?? ""
			p.canPick = m["canPick"] as? Bool ?? false
			p.canEdit = m["canEdit"] as? Bool ?? false
			p.turns = m["turns"] as? Bool ?? false
			p.draftUrl = m["draftUrl"] as? String ?? ""
			p.with = m["with"] as? [String] ?? []
			preview = p
		case "changed":
			Task { await refresh() }
		case "addSite":
			addingSite = true
		case "settings":
			NSApp.sendAction(Selector(("showSettingsWindow:")), to: nil, from: nil)
		case "open":
			if let s = m["url"] as? String, let url = URL(string: s), ["http", "https"].contains(url.scheme ?? "") {
				NSWorkspace.shared.open(url)
			}
		default:
			break
		}
	}

	// MARK: Derived

	var sites: [Site] { state?.sites ?? [] }
	var sessions: [SessionSummary] { state?.sessions ?? [] }
	var currentSite: Site? { sites.first { $0.id == page.siteId } ?? sites.first }
	var inSession: Bool { page.view == "session" }
	var canPublish: Bool { inSession && !page.running && !page.live }

	func site(_ id: String) -> Site? { sites.first { $0.id == id } }

	func remove(_ site: Site) async {
		do {
			try await api.removeSite(site.id)
			await refresh()
			send("removed", site.id)
		} catch {
			self.error = error.localizedDescription
		}
	}
}
