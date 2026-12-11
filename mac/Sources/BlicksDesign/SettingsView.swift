import SwiftUI

/// The Settings window (⌘,): the same three sections as the web app's Settings screen.
struct SettingsView: View {
	@ObservedObject var store: Store

	var body: some View {
		TabView {
			Tab("Models and providers", systemImage: "terminal") { ProvidersPane(store: store) }
			Tab("Instructions", systemImage: "text.alignleft") { InstructionsPane(store: store) }
			Tab("Image sources", systemImage: "photo.on.rectangle") { ImagesPane(store: store) }
			Tab("Updates", systemImage: "arrow.down.circle") { UpdatesPane(updater: store.updater, server: store.server) }
		}
		.frame(width: 620, height: 520)
	}
}

private struct Lead: View {
	var text: String
	var body: some View {
		Text(text).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
	}
}

struct ProvidersPane: View {
	@ObservedObject var store: Store
	@State private var reply: SettingsReply?
	@State private var models: [String: String] = [:]
	@State private var busy = ""
	@State private var error = ""

	var body: some View {
		Form {
			Section {
				Lead(text: "The coding CLI that builds your pages, and the model it uses. Each one uses its own sign-in and its own plan; the app only starts it.")
			}
			if let reply {
				Section {
					ForEach(reply.providers) { p in provider(p, inUse: reply.settings.provider == p.id) }
				} footer: {
					HStack {
						Text("\(reply.providers.filter(\.installed).count) of \(reply.providers.count) found on this Mac.")
						Spacer()
						Button(busy == "look" ? "Looking…" : "Look Again") { Task { await run("look") { try await store.api.settings(fresh: true) } } }
							.disabled(!busy.isEmpty)
					}
				}
				Section {
					Lead(text: "Any model name the CLI accepts can be typed. Rewording text on the page always uses Claude Code. A change applies from the next message.")
				}
			} else if error.isEmpty {
				Text("Looking for the CLIs on this Mac…").foregroundStyle(.secondary)
			}
			if !error.isEmpty { Text(error).foregroundStyle(.red) }
		}
		.formStyle(.grouped)
		.task { await run("") { try await store.api.settings() } }
	}

	@ViewBuilder private func provider(_ p: ProviderInfo, inUse: Bool) -> some View {
		VStack(alignment: .leading, spacing: 6) {
			HStack {
				Text(p.name).font(.headline)
				Text(p.by).foregroundStyle(.secondary)
				if p.state == "experimental" {
					Text("Experimental").font(.caption.weight(.semibold)).foregroundStyle(.orange)
						.help("Driven through its command line and the app's own tool server. Written from its documentation and not yet tried on a real install.")
				}
				Spacer()
				if inUse {
					Label("In use", systemImage: "checkmark.circle.fill").foregroundStyle(.green).font(.callout)
				} else if p.installed {
					Button("Use") { Task { await run("use") { try await store.api.saveSettings(["provider": p.id]) } } }
						.disabled(!busy.isEmpty)
				} else {
					Text("Not installed").foregroundStyle(.secondary).font(.callout)
				}
			}
			if p.installed {
				Text(p.path.isEmpty ? "Comes with the app. Uses your Claude Code sign-in." : "\(p.version.isEmpty ? "" : "Version \(p.version) · ")\(p.path)")
					.font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
				HStack {
					TextField("Model", text: Binding(get: { models[p.id] ?? "" }, set: { models[p.id] = $0 }), prompt: Text("The CLI's own default"))
						.onSubmit { save(p.id) }
					if !p.models.isEmpty {
						Menu("Models") {
							ForEach(p.models, id: \.self) { m in Button(m) { models[p.id] = m; save(p.id) } }
						}
						.fixedSize()
					}
				}
			} else {
				(Text("Install it, sign in once in a terminal, then Look Again: ") + Text(p.install).font(.caption.monospaced()) + Text(" ") + Text("[About \(p.name)](\(p.url))"))
					.font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
			}
		}
		.padding(.vertical, 4)
	}

	private func save(_ id: String) {
		Task { await run("model") { try await store.api.saveSettings(["models": [id: models[id] ?? ""]]) } }
	}

	private func run(_ what: String, _ call: () async throws -> SettingsReply) async {
		busy = what
		error = ""
		do {
			let next = try await call()
			reply = next
			models = next.settings.models
			await store.refresh()
		} catch {
			self.error = error.localizedDescription
		}
		busy = ""
	}
}

struct InstructionsPane: View {
	@ObservedObject var store: Store
	@State private var text = ""
	@State private var saved = ""
	@State private var loaded = false
	@State private var error = ""

	var body: some View {
		VStack(alignment: .leading, spacing: 10) {
			Lead(text: "Rules the agent follows in every chat, on every site: your tone of voice, spelling, things to always or never do.")
			TextEditor(text: $text)
				.font(.body.monospaced())
				.scrollContentBackground(.hidden)
				.padding(8)
				.background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 8))
				.overlay(alignment: .topLeading) {
					if text.isEmpty && loaded {
						Text("Write in British English.\nNo exclamation marks.\nEvery page ends with a contact section.")
							.font(.body.monospaced()).foregroundStyle(.tertiary).padding(13).allowsHitTesting(false)
					}
				}
				.disabled(!loaded)
			HStack {
				Text("\(text.count) of 8000 characters").font(.caption).foregroundStyle(text.count > 8000 ? .red : .secondary)
				if !error.isEmpty { Text(error).font(.caption).foregroundStyle(.red) }
				Spacer()
				Button("Save") { Task { await save() } }
					.keyboardShortcut("s")
					.disabled(text == saved || text.count > 8000)
			}
		}
		.padding(20)
		.task {
			if let reply = try? await store.api.settings() {
				text = reply.settings.instructions
				saved = text
			}
			loaded = true
		}
		.onDisappear { if text != saved { Task { await save() } } }
	}

	private func save() async {
		do {
			let reply = try await store.api.saveSettings(["instructions": text])
			saved = reply.settings.instructions
			text = saved
			error = ""
		} catch {
			self.error = error.localizedDescription
		}
	}
}

struct ImagesPane: View {
	@ObservedObject var store: Store
	@State private var keys: [String: String] = [:]
	@State private var busy = ""
	@State private var error = ""

	private let sources: [(id: String, name: String, keyUrl: String)] = [
		("pexels", "Pexels", "https://www.pexels.com/api/"),
		("pixabay", "Pixabay", "https://pixabay.com/api/docs/"),
	]

	var body: some View {
		Form {
			Section {
				Lead(text: "Where the agent finds free photos for a build. It copies the ones it uses into the site's media library and keeps each photographer's credit.")
			}
			Section {
				VStack(alignment: .leading, spacing: 4) {
					HStack { Text("Openverse").font(.headline); Spacer(); Label("Always on", systemImage: "checkmark.circle.fill").foregroundStyle(.green).font(.callout) }
					Text("No key needed. Public-domain photos only, so none needs a credit.").font(.caption).foregroundStyle(.secondary)
				}
				ForEach(sources, id: \.id) { s in
					let has = store.state?.images[s.id] ?? false
					VStack(alignment: .leading, spacing: 6) {
						HStack {
							Text(s.name).font(.headline)
							Spacer()
							if has {
								Label("Connected", systemImage: "checkmark.circle.fill").foregroundStyle(.green).font(.callout)
							} else {
								Text("Not set").foregroundStyle(.secondary).font(.callout)
							}
							Link("Get a free key", destination: URL(string: s.keyUrl)!).font(.callout)
						}
						HStack {
							SecureField(s.name + " API key", text: Binding(get: { keys[s.id] ?? "" }, set: { keys[s.id] = $0 }), prompt: Text(has ? "Paste a new key to replace it" : "Paste the API key"))
								.labelsHidden()
								.onSubmit { Task { await set(s.id) } }
							Button(busy == s.id ? "Checking…" : "Save") { Task { await set(s.id) } }
								.disabled((keys[s.id] ?? "").isEmpty || !busy.isEmpty)
							if has {
								Button(role: .destructive) { Task { await remove(s.id) } } label: { Image(systemName: "trash") }
									.help("Remove this key")
									.disabled(!busy.isEmpty)
							}
						}
					}
				}
			} footer: {
				Text("A key is checked with one search, then kept in the macOS Keychain. It is sent only to the service it belongs to.")
			}
			if !error.isEmpty { Text(error).foregroundStyle(.red) }
		}
		.formStyle(.grouped)
	}

	private func set(_ id: String) async {
		await run(id) { _ = try await store.api.setImageKey(id, key: keys[id] ?? "") }
		if error.isEmpty { keys[id] = "" }
	}

	private func remove(_ id: String) async {
		await run(id) { _ = try await store.api.removeImageKey(id) }
	}

	private func run(_ id: String, _ call: () async throws -> Void) async {
		busy = id
		error = ""
		do {
			try await call()
			await store.refresh()
		} catch {
			self.error = error.localizedDescription
		}
		busy = ""
	}
}

struct UpdatesPane: View {
	@ObservedObject var updater: Updater
	@ObservedObject var server: Server
	@State private var token = ""

	var body: some View {
		Form {
			Section {
				LabeledContent("Version", value: Updater.current)
				LabeledContent("Status") { Text(status).multilineTextAlignment(.trailing).foregroundStyle(statusIsError ? .red : .secondary) }
				HStack {
					Toggle("Check for updates automatically", isOn: $updater.autoCheck)
					Spacer()
					Button("Check Now") { Task { await updater.check() } }
						.disabled(updater.phase == .checking)
				}
				if let release = updater.available {
					HStack {
						Text("Blicks Design \(release.version) is ready to install.")
						Spacer()
						if updater.cannotInstall == nil {
							Button("Install and Relaunch") { Task { await updater.install(release, server: server) } }
								.buttonStyle(.borderedProminent)
						} else {
							Link("Open on GitHub", destination: URL(string: release.html_url)!)
						}
					}
					if let why = updater.cannotInstall { Text(why).font(.caption).foregroundStyle(.secondary) }
				}
			} footer: {
				Text("Updates come from GitHub Releases of \(Updater.repo). Installing one quits the app, replaces it and opens the new version. Your chats, sites and settings stay.")
			}
			Section {
				HStack {
					SecureField("GitHub token", text: $token, prompt: Text(updater.hasToken ? "Saved. Paste a new one to replace it" : "github_pat_…"))
						.onSubmit(save)
					Button("Save", action: save).disabled(token.isEmpty)
					if updater.hasToken {
						Button(role: .destructive) { updater.setToken("") } label: { Image(systemName: "trash") }
							.help("Remove the token")
					}
				}
			} header: {
				Text("GitHub token")
			} footer: {
				Text("Needed only while the repository is private. Make a fine-grained token with read access to Contents of \(Updater.repo). It is kept in the macOS Keychain and sent only to GitHub.")
			}
		}
		.formStyle(.grouped)
	}

	private func save() {
		updater.setToken(token)
		token = ""
		Task { await updater.check() }
	}

	private var statusIsError: Bool {
		if case .failed = updater.phase { return true }
		return false
	}

	private var status: String {
		let when = updater.lastChecked.map { " Checked \($0.formatted(date: .omitted, time: .shortened))." } ?? ""
		switch updater.phase {
		case .idle: return "Not checked yet."
		case .checking: return "Checking…"
		case .current: return "Up to date." + when
		case .available(let r): return "\(r.version) is available." + when
		case .downloading(let r): return "Downloading \(r.version)…"
		case .installing(let r): return "Installing \(r.version)…"
		case .failed(let why): return why
		}
	}
}
