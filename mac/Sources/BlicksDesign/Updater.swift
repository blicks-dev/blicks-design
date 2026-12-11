import AppKit
import Foundation
import Security

/// A GitHub token for reading releases while the repository is private, kept in the Keychain.
enum GitHubToken {
	private static let service = "dev.blicks.design.github"
	private static let account = "releases"

	static func read() -> String {
		let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
			kSecAttrAccount as String: account, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
		var out: AnyObject?
		guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return "" }
		return String(data: data, encoding: .utf8) ?? ""
	}

	static func save(_ token: String) {
		let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
		SecItemDelete(base as CFDictionary)
		guard !token.isEmpty else { return }
		var add = base
		add[kSecValueData as String] = Data(token.utf8)
		SecItemAdd(add as CFDictionary, nil)
	}
}

struct Release: Decodable, Equatable {
	struct Asset: Decodable, Equatable {
		var name: String
		var url: String
		var size: Int
	}
	var tag_name: String
	var name: String?
	var body: String?
	var html_url: String
	var assets: [Asset]

	var version: String { tag_name.hasPrefix("v") ? String(tag_name.dropFirst()) : tag_name }
	var dmg: Asset? { assets.first { $0.name.hasSuffix(".dmg") } }
}

/// The signed storage link GitHub redirects a download to refuses a request that also carries the
/// token, so the token goes only to GitHub itself.
final class DropAuthOnRedirect: NSObject, URLSessionTaskDelegate {
	func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? {
		var next = request
		if next.url?.host != "api.github.com" { next.setValue(nil, forHTTPHeaderField: "Authorization") }
		return next
	}
}

/// Checks GitHub Releases for a newer version, and installs it: download the DMG, copy the app out,
/// replace this one once it has quit, and open the new one.
@MainActor
final class Updater: ObservableObject {
	static let repo = "blicks-dev/blicks-design"

	enum Phase: Equatable {
		case idle
		case checking
		case current
		case available(Release)
		case downloading(Release)
		case installing(Release)
		case failed(String)
	}

	@Published private(set) var phase: Phase = .idle
	@Published private(set) var lastChecked: Date?
	@Published var autoCheck: Bool {
		didSet { UserDefaults.standard.set(autoCheck, forKey: "autoCheckUpdates") }
	}
	@Published var hasToken = !GitHubToken.read().isEmpty
	/// Set by a check the user asked for, so the window can show what it found.
	@Published var announce = false

	private var timer: Task<Void, Never>?
	/// The server to stop before an unattended test install.
	weak var installServer: Server?

	init() {
		autoCheck = UserDefaults.standard.object(forKey: "autoCheckUpdates") as? Bool ?? true
	}

	/// For testing the updater against a local copy of a release: a URL that answers like GitHub's
	/// latest-release endpoint. With `BLICKS_DESIGN_UPDATE_INSTALL=1` it also installs what it finds.
	static var feed: URL? { ProcessInfo.processInfo.environment["BLICKS_DESIGN_UPDATE_FEED"].flatMap(URL.init(string:)) }

	static var current: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }

	var available: Release? {
		if case .available(let r) = phase { return r }
		return nil
	}

	/// Soon after launch, then every six hours, while automatic checks are on.
	func start() {
		timer?.cancel()
		timer = Task { [weak self] in
			try? await Task.sleep(for: .seconds(5))
			while !Task.isCancelled {
				if self?.autoCheck == true { await self?.check() }
				try? await Task.sleep(for: .seconds(6 * 3600))
			}
		}
	}

	func setToken(_ token: String) {
		GitHubToken.save(token.trimmingCharacters(in: .whitespacesAndNewlines))
		hasToken = !GitHubToken.read().isEmpty
	}

	func check(userAsked: Bool = false) async {
		if case .downloading = phase { return }
		if case .installing = phase { return }
		phase = .checking
		do {
			let release = try await latest()
			lastChecked = .now
			phase = Self.newer(release.version, than: Self.current) && release.dmg != nil ? .available(release) : .current
			if Self.feed != nil, ProcessInfo.processInfo.environment["BLICKS_DESIGN_UPDATE_INSTALL"] == "1", let r = available, let server = installServer {
				await install(r, server: server)
			}
		} catch {
			phase = .failed(error.localizedDescription)
		}
		if userAsked { announce = true }
	}

	private func request(_ url: URL, accept: String) -> URLRequest {
		var req = URLRequest(url: url)
		req.setValue(accept, forHTTPHeaderField: "Accept")
		req.setValue("2022-11-28", forHTTPHeaderField: "X-GitHub-Api-Version")
		req.setValue("BlicksDesign/\(Self.current)", forHTTPHeaderField: "User-Agent")
		let token = GitHubToken.read()
		if !token.isEmpty { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
		return req
	}

	private func latest() async throws -> Release {
		let url = Self.feed ?? URL(string: "https://api.github.com/repos/\(Self.repo)/releases/latest")!
		let (data, res) = try await URLSession.shared.data(for: request(url, accept: "application/vnd.github+json"))
		switch (res as? HTTPURLResponse)?.statusCode ?? 0 {
		case 200:
			return try JSONDecoder().decode(Release.self, from: data)
		case 401, 403:
			throw APIError(message: "GitHub refused the token. Check it in Settings → Updates: it needs read access to Contents of \(Self.repo).")
		case 404:
			throw APIError(message: hasToken
				? "No release found, or the token cannot see \(Self.repo)."
				: "No release found. While \(Self.repo) is private, add a GitHub token in Settings → Updates.")
		case let code:
			throw APIError(message: "GitHub answered \(code).")
		}
	}

	/// "0.10.0" is newer than "0.9.2".
	static func newer(_ a: String, than b: String) -> Bool {
		let parts = { (v: String) in v.split(separator: "-")[0].split(separator: ".").map { Int($0) ?? 0 } }
		let x = parts(a), y = parts(b)
		for i in 0..<max(x.count, y.count) {
			let l = i < x.count ? x[i] : 0, r = i < y.count ? y[i] : 0
			if l != r { return l > r }
		}
		return false
	}

	/// Why this copy cannot replace itself, or nil when it can.
	var cannotInstall: String? {
		if !Server.isBundled { return "This is a development build. Updates install only in the downloaded app." }
		let app = Bundle.main.bundleURL
		if app.path.contains("/AppTranslocation/") { return "Move Blicks Design to the Applications folder, open it from there, then install the update." }
		if !FileManager.default.isWritableFile(atPath: app.deletingLastPathComponent().path) {
			return "Blicks Design cannot replace itself in \(app.deletingLastPathComponent().path). Download the update from GitHub instead."
		}
		return nil
	}

	/// Downloads and installs the release, then quits; the new version opens by itself.
	func install(_ release: Release, server: Server) async {
		guard cannotInstall == nil, let asset = release.dmg else { return }
		phase = .downloading(release)
		let work = FileManager.default.temporaryDirectory.appendingPathComponent("BlicksDesignUpdate-\(UUID().uuidString)")
		let mount = work.appendingPathComponent("mount")
		do {
			try FileManager.default.createDirectory(at: mount, withIntermediateDirectories: true)

			// The asset's API address answers with a redirect to a signed download link.
			let (file, res) = try await URLSession.shared.download(for: request(URL(string: asset.url)!, accept: "application/octet-stream"), delegate: DropAuthOnRedirect())
			guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw APIError(message: "The download failed (\((res as? HTTPURLResponse)?.statusCode ?? 0)).") }
			let dmg = work.appendingPathComponent(asset.name)
			try FileManager.default.moveItem(at: file, to: dmg)

			phase = .installing(release)
			try await Self.run("/usr/bin/hdiutil", ["attach", dmg.path, "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount.path])
			let staged = work.appendingPathComponent("Blicks Design.app")
			do {
				let inside = mount.appendingPathComponent("Blicks Design.app")
				let info = NSDictionary(contentsOf: inside.appendingPathComponent("Contents/Info.plist"))
				guard info?["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier,
					info?["CFBundleShortVersionString"] as? String == release.version else {
					throw APIError(message: "The download is not Blicks Design \(release.version).")
				}
				try await Self.run("/usr/bin/ditto", [inside.path, staged.path])
			} catch {
				try? await Self.run("/usr/bin/hdiutil", ["detach", mount.path, "-force"])
				throw error
			}
			try await Self.run("/usr/bin/hdiutil", ["detach", mount.path, "-force"])
			try await Self.run("/usr/bin/codesign", ["--verify", "--deep", staged.path])

			// Swapped in by a small script once this process has gone, then opened.
			let dest = Bundle.main.bundleURL.path
			let script = work.appendingPathComponent("install.sh")
			try """
			#!/bin/sh
			while kill -0 \(ProcessInfo.processInfo.processIdentifier) 2>/dev/null; do sleep 0.3; done
			DEST=\(Self.quote(dest))
			NEW=\(Self.quote(staged.path))
			rm -rf "$DEST.old"
			if mv "$DEST" "$DEST.old" && /usr/bin/ditto "$NEW" "$DEST"; then
				rm -rf "$DEST.old"
			else
				rm -rf "$DEST"; mv "$DEST.old" "$DEST"
			fi
			/usr/bin/xattr -dr com.apple.quarantine "$DEST" 2>/dev/null
			/usr/bin/open "$DEST"
			rm -rf \(Self.quote(work.path))
			""".write(to: script, atomically: true, encoding: .utf8)
			let p = Process()
			p.executableURL = URL(fileURLWithPath: "/bin/sh")
			p.arguments = [script.path]
			try p.run()
			NSApp.terminate(nil)
		} catch {
			try? FileManager.default.removeItem(at: work)
			phase = .failed("The update did not install: \(error.localizedDescription)")
		}
	}

	private static func quote(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }

	private static func run(_ tool: String, _ args: [String]) async throws {
		try await Task.detached {
			let p = Process()
			p.executableURL = URL(fileURLWithPath: tool)
			p.arguments = args
			let err = Pipe()
			p.standardOutput = FileHandle.nullDevice
			p.standardError = err
			try p.run()
			p.waitUntilExit()
			if p.terminationStatus != 0 {
				let why = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
				throw APIError(message: "\(URL(fileURLWithPath: tool).lastPathComponent) failed: \(why.trimmingCharacters(in: .whitespacesAndNewlines))")
			}
		}.value
	}
}
