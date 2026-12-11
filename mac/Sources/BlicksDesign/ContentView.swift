import SwiftUI

struct ContentView: View {
	@ObservedObject var store: Store
	@ObservedObject var server: Server
	@ObservedObject var updater: Updater

	var body: some View {
		NavigationSplitView {
			Sidebar(store: store)
				.navigationSplitViewColumnWidth(min: 210, ideal: 240, max: 320)
		} detail: {
			detail
				.toolbar { toolbar }
		}
		.navigationTitle(title)
		.navigationSubtitle(subtitle)
		.sheet(isPresented: $store.addingSite) { AddSiteSheet(store: store) }
		.alert("Remove \(store.removing?.name ?? "this site")?", isPresented: Binding(get: { store.removing != nil }, set: { if !$0 { store.removing = nil } })) {
			Button("Remove", role: .destructive) {
				if let site = store.removing { Task { await store.remove(site) } }
				store.removing = nil
			}
			Button("Cancel", role: .cancel) { store.removing = nil }
		} message: {
			Text("Its sessions stay in the list but can no longer run.")
		}
		.alert(updateTitle, isPresented: $updater.announce) {
			if let release = updater.available {
				if updater.cannotInstall != nil {
					Button("Open on GitHub") { NSWorkspace.shared.open(URL(string: release.html_url)!) }
					Button("Later", role: .cancel) {}
				} else {
					Button("Install and Relaunch") { Task { await updater.install(release, server: server) } }
					Button("Later", role: .cancel) {}
				}
			} else {
				Button("OK") {}
			}
		} message: {
			Text(updateMessage)
		}
		.alert("Something went wrong", isPresented: Binding(get: { !store.error.isEmpty }, set: { if !$0 { store.error = "" } })) {
			Button("OK") { store.error = "" }
		} message: {
			Text(store.error)
		}
	}

	private var updateTitle: String {
		switch updater.phase {
		case .available(let r): return "Blicks Design \(r.version) is available"
		case .current: return "Blicks Design is up to date"
		case .failed: return "Could not check for updates"
		default: return "Updates"
		}
	}

	private var updateMessage: String {
		switch updater.phase {
		case .available(let r):
			let notes = (r.body ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
			let head = "You have \(Updater.current). The app quits, updates itself and opens again; your chats and sites stay."
			return [head, updater.cannotInstall ?? "", String(notes.prefix(600))].filter { !$0.isEmpty }.joined(separator: "\n\n")
		case .current: return "You have \(Updater.current), the latest version."
		case .failed(let why): return why
		default: return ""
		}
	}

	@ViewBuilder private var detail: some View {
		switch server.phase {
		case .starting:
			ContentUnavailableView {
				Label("Starting Blicks Design", systemImage: "hourglass")
			} description: {
				Text("Starting the local server. The sandbox site takes about 20 seconds the first time.")
			}
		case .failed(let why):
			ContentUnavailableView {
				Label("Blicks Design could not start", systemImage: "exclamationmark.triangle")
			} description: {
				Text(why).textSelection(.enabled)
			} actions: {
				Button("Try Again") { Task { await store.retry() } }.buttonStyle(.borderedProminent)
				Button("Show Server Log") { NSWorkspace.shared.open(Server.logURL) }
			}
		case .ready:
			WebView(store: store)
				.ignoresSafeArea(.container, edges: .bottom)
		}
	}

	private var title: String {
		switch store.page.view {
		case "session": return store.page.title.isEmpty ? "Chat" : store.page.title
		case "new": return "New chat"
		default: return "Home"
		}
	}

	private var subtitle: String {
		guard store.page.view != "home", let site = store.site(store.page.siteId) else { return "" }
		let name = site.isBuiltin ? "Built-in sandbox" : site.name
		return store.page.running ? "\(name) · Working" : name
	}

	@ToolbarContentBuilder private var toolbar: some ToolbarContent {
		if store.inSession {
			ToolbarItem {
				Picker("Preview width", selection: Binding(get: { store.preview.width }, set: { store.send("width", $0) })) {
					Label("Desktop", systemImage: "desktopcomputer").tag("100%")
					Label("Tablet", systemImage: "ipad").tag("782px")
					Label("Phone", systemImage: "iphone").tag("390px")
				}
				.pickerStyle(.segmented)
				.help("Preview width")
			}
			ToolbarItemGroup {
				Toggle(isOn: Binding(get: { store.preview.mode == "pick" }, set: { _ in store.send("pick") })) {
					Label("Point at a block", systemImage: "cursorarrow.rays")
				}
				.disabled(!store.preview.canPick)
				.help(store.preview.canPick ? "Point at a block to refer to it in your message" : "This site's preview cannot be pointed at yet")
				Toggle(isOn: Binding(get: { store.preview.mode == "edit" }, set: { _ in store.send("edit") })) {
					Label("Edit text in the page", systemImage: "character.cursor.ibeam")
				}
				.disabled(!store.preview.canEdit)
				.help("Edit text in the page: click a heading, paragraph, list item or button and type")
				Button { store.send("reload") } label: { Label("Reload the preview", systemImage: "arrow.clockwise") }
					.help("Reload the preview")
				Toggle(isOn: Binding(get: { store.preview.turns }, set: { _ in store.send("turns") })) {
					Label("Turns and undo", systemImage: "clock.arrow.trianglehead.counterclockwise.rotate.90")
				}
				.help("Turns and undo")
			}
			ToolbarItemGroup {
				Button { store.send("editor") } label: { Label("Open in the editor", systemImage: "square.and.pencil") }
					.help("Open in the editor")
				Button { store.send("draft") } label: { Label("Open the draft in the browser", systemImage: "safari") }
					.help("Open the draft in the browser")
					.disabled(store.preview.draftUrl.isEmpty)
				if store.page.credits > 0 {
					Button { store.send("credits") } label: { Label("Photo credits", systemImage: "photo") }
						.help("Photo credits (\(store.page.credits))")
				}
				if store.page.canSend {
					Button { store.send("send") } label: { Label("Send to another site", systemImage: "square.and.arrow.up") }
						.help("Send to another site")
						.disabled(store.page.running)
				}
			}
			ToolbarItem {
				status
			}
			ToolbarItem {
				Button("Publish") { store.send("publish") }
					.buttonStyle(.borderedProminent)
					.disabled(!store.canPublish)
					.help(store.page.live ? "Each write is on the site at once" : "Publish this draft")
			}
		} else {
			ToolbarItem {
				Button { store.send("new", store.currentSite?.id ?? "") } label: { Label("New chat", systemImage: "square.and.pencil") }
					.help("New chat")
			}
		}
	}

	@ViewBuilder private var status: some View {
		HStack(spacing: 6) {
			if !store.preview.with.isEmpty {
				Text("With \(drafts(store.preview.with))")
					.help("The preview shows this page with the drafts its sub-tasks keep. Visitors see the live ones until each is published.")
			}
			if store.page.draft {
				Text("Draft").help("The agent works on a draft copy. The site keeps the original until you publish.")
			} else if store.page.live {
				Text("Live").foregroundStyle(.orange).help("This chat started before drafts, or the site cannot keep one: each write is on the site at once.")
			}
		}
		.font(.caption.weight(.semibold))
		.foregroundStyle(.secondary)
		.padding(.horizontal, 8)
	}

	/// "Header draft", "Footer and Header drafts".
	private func drafts(_ titles: [String]) -> String {
		titles.count > 1 ? "\(titles.dropLast().joined(separator: ", ")) and \(titles.last!) drafts" : "\(titles[0]) draft"
	}
}
