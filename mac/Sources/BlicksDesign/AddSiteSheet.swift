import SwiftUI

/// Add a site: a Blicks Connect connection, or a Blicks site's own approval screen.
struct AddSiteSheet: View {
	@ObservedObject var store: Store
	@Environment(\.dismiss) private var dismiss

	@State private var manual = true
	@State private var name = ""
	@State private var url = "https://"
	@State private var username = ""
	@State private var password = ""
	@State private var busy = false
	@State private var waiting: String?
	@State private var error = ""

	var body: some View {
		VStack(alignment: .leading, spacing: 14) {
			HStack(spacing: 12) {
				Image(systemName: manual ? "link" : "key")
					.font(.title2)
					.frame(width: 40, height: 40)
					.background(.tint.opacity(0.12), in: .rect(cornerRadius: 9))
					.foregroundStyle(.tint)
				VStack(alignment: .leading, spacing: 2) {
					Text(manual ? "Add a site" : "Connect a site").font(.headline)
					Text(manual ? "Through the Blicks Connect plugin on the site." : "For a site with Blicks 2 and MCP access on but no Blicks Connect.")
						.font(.callout).foregroundStyle(.secondary)
				}
			}

			Form {
				if manual {
					TextField("Name", text: $name)
					TextField("Site URL", text: $url)
					TextField("Username", text: $username)
					SecureField("Connection password", text: $password)
				} else {
					TextField("Site URL", text: $url)
					TextField("Name (optional)", text: $name)
				}
			}
			.formStyle(.columns)
			.disabled(busy || waiting != nil)

			Group {
				if let waiting {
					Text("Waiting for you to approve “Blicks Design” on the site, in the browser. ") + Text("[Open it again](\(waiting))")
				} else if manual {
					Text("On the site, open Settings → Blicks Connect and add a connection. It shows the username and password to enter here. The password is saved to the Keychain.")
				} else {
					Text("Opens the site's Blicks Connect approval screen in your browser. Sign in there as usual, choose what the app may do, and approve. The sign-in is kept in the Keychain and renewed by itself.")
				}
			}
			.font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)

			if !error.isEmpty {
				Text(error).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
			}

			HStack {
				Button(manual ? "Blicks site without Connect?" : "Use a Blicks Connect connection") {
					manual.toggle()
					waiting = nil
					error = ""
				}
				.buttonStyle(.link)
				Spacer()
				Button("Cancel", role: .cancel) { dismiss() }
					.keyboardShortcut(.cancelAction)
				Button(manual ? (busy ? "Adding…" : "Add Site") : (waiting != nil ? "Waiting…" : "Open Approval Screen")) {
					Task { manual ? await add() : await connect() }
				}
				.keyboardShortcut(.defaultAction)
				.buttonStyle(.borderedProminent)
				.disabled(busy || waiting != nil || !ready)
			}
		}
		.padding(20)
		.frame(width: 480)
	}

	private var ready: Bool {
		let hasURL = url.count > "https://".count
		return manual ? hasURL && !name.isEmpty && !username.isEmpty && !password.isEmpty : hasURL
	}

	private func add() async {
		busy = true
		error = ""
		do {
			let site = try await store.api.addSite(name: name, url: url, username: username, password: password)
			done(site.id)
		} catch {
			self.error = error.localizedDescription
		}
		busy = false
	}

	private func connect() async {
		busy = true
		error = ""
		do {
			let started = try await store.api.connect(url: url, name: name)
			if let link = URL(string: started.authorizeUrl) { NSWorkspace.shared.open(link) }
			waiting = started.authorizeUrl
			busy = false
			while waiting != nil {
				try await Task.sleep(for: .milliseconds(1500))
				let now = try await store.api.connectStatus(started.state)
				if now.status == "done", let id = now.siteId {
					done(id)
					return
				}
				if now.status != "waiting" {
					waiting = nil
					error = now.status == "rejected" ? "The request was declined on the site." : now.error ?? "It did not connect."
				}
			}
		} catch {
			waiting = nil
			self.error = error.localizedDescription
		}
		busy = false
	}

	/// A new conversation on the site, its panel saying it is connected.
	private func done(_ id: String) {
		waiting = nil
		dismiss()
		Task { await store.refresh() }
		store.send("added", id)
	}
}
