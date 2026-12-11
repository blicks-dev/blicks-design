import AppKit
import SwiftUI

@main
struct BlicksDesignApp: App {
	@NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
	@StateObject private var store = Store()

	var body: some Scene {
		Window("Blicks Design", id: "main") {
			ContentView(store: store, server: store.server, updater: store.updater)
				.task {
					delegate.store = store
					await store.boot()
				}
		}
		.defaultSize(width: 1280, height: 820)
		.windowToolbarStyle(.unified)
		.commands { AppCommands(store: store) }

		Settings {
			SettingsView(store: store)
		}
	}
}

final class AppDelegate: NSObject, NSApplicationDelegate {
	weak var store: Store?

	func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

	/// The server, and the sandbox WordPress with it, stop when the app does.
	func applicationWillTerminate(_ notification: Notification) {
		MainActor.assumeIsolated { store?.server.stop() }
	}
}

/// The menu bar: every toolbar and sidebar action, with a shortcut.
struct AppCommands: Commands {
	@ObservedObject var store: Store

	var body: some Commands {
		SidebarCommands()

		CommandGroup(after: .appInfo) {
			Button("Check for Updates…") { Task { await store.updater.check(userAsked: true) } }
		}

		CommandGroup(replacing: .newItem) {
			Button("New Chat") { store.send("new", store.currentSite?.id ?? "") }
				.keyboardShortcut("n")
			Button("New Sub-task") { store.send("subtask") }
				.keyboardShortcut("n", modifiers: [.command, .shift])
				.disabled(!store.inSession)
			Button("Add a Site…") { store.addingSite = true }
				.keyboardShortcut("a", modifiers: [.command, .shift])
			Divider()
			Button("Home") { store.send("home") }
				.keyboardShortcut("h", modifiers: [.command, .shift])
		}

		CommandGroup(after: .newItem) {
			Divider()
			Button("Open in the Editor") { store.send("editor") }
				.keyboardShortcut("e")
				.disabled(!store.inSession)
			Button("Open Draft in Browser") { store.send("draft") }
				.keyboardShortcut("o", modifiers: [.command, .option])
				.disabled(store.preview.draftUrl.isEmpty)
			Button("Send to Another Site…") { store.send("send") }
				.disabled(!store.page.canSend || store.page.running)
			Button("Photo Credits…") { store.send("credits") }
				.disabled(store.page.credits == 0)
			Divider()
			Button("Publish…") { store.send("publish") }
				.keyboardShortcut("p", modifiers: [.command, .shift])
				.disabled(!store.canPublish)
		}

		CommandGroup(after: .sidebar) {
			Button("Hide or Show the Chat") { store.send("chat") }
				.keyboardShortcut("c", modifiers: [.command, .option])
				.disabled(!store.inSession)
			Divider()
			Button("Desktop") { store.send("width", "100%") }.keyboardShortcut("1").disabled(!store.inSession)
			Button("Tablet") { store.send("width", "782px") }.keyboardShortcut("2").disabled(!store.inSession)
			Button("Phone") { store.send("width", "390px") }.keyboardShortcut("3").disabled(!store.inSession)
			Divider()
			Button("Point at a Block") { store.send("pick") }
				.keyboardShortcut("b", modifiers: [.command, .option])
				.disabled(!store.preview.canPick)
			Button("Edit Text in Page") { store.send("edit") }
				.keyboardShortcut("t", modifiers: [.command, .option])
				.disabled(!store.preview.canEdit)
			Button("Reload Preview") { store.send("reload") }
				.keyboardShortcut("r")
				.disabled(!store.inSession)
			Button("Turns and Undo") { store.send("turns") }
				.keyboardShortcut("u", modifiers: [.command, .option])
				.disabled(!store.inSession)
			Divider()
		}

		CommandMenu("Chat") {
			Button("Stop the Agent") { store.send("stop") }
				.keyboardShortcut(".")
				.disabled(!store.page.running)
		}

		CommandMenu("Site") {
			ForEach(store.sites) { site in
				Button {
					store.send("new", site.id)
				} label: {
					if site.id == store.page.siteId { Label(site.name, systemImage: "checkmark") } else { Text(site.name) }
				}
			}
			Divider()
			Button("Add a Site…") { store.addingSite = true }
			if let site = store.currentSite, !site.isBuiltin {
				Button("Remove \(site.name)…") { store.removing = site }
			}
		}

		CommandGroup(replacing: .help) {
			Button("Blicks Design on GitHub") { NSWorkspace.shared.open(URL(string: "https://github.com/blicks-dev/blicks-design")!) }
			Button("Blicks Connect") { NSWorkspace.shared.open(URL(string: "https://github.com/blicks-dev/blicks-connect")!) }
			Divider()
			Button("Show Server Log") { NSWorkspace.shared.open(Server.logURL) }
		}
	}
}
