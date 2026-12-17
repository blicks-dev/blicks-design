import Foundation

/// The Node server the web app and the agent run in. The Mac app starts it, hands it a token it
/// made itself (so the native views can call the same API), and stops it on quit.
@MainActor
final class Server: ObservableObject {
	enum Phase: Equatable {
		case starting
		case ready
		case failed(String)
	}

	@Published private(set) var phase: Phase = .starting

	/// 4319, as in the browser. `BLICKS_DESIGN_PORT` moves it, to run beside a `pnpm start`.
	let port = Int(ProcessInfo.processInfo.environment["BLICKS_DESIGN_PORT"] ?? "") ?? 4319
	/// The token API calls carry: one this app made for its own server, or the one a server already
	/// running hands its page, when the app attaches to that instead.
	private(set) var token: String = (0..<24).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
	/// True when the app uses a Blicks Design that was already running, from `pnpm start` say: it
	/// did not start that server, so it does not stop it.
	@Published private(set) var attached = false
	var base: URL { URL(string: "http://127.0.0.1:\(port)")! }

	private var process: Process?
	private var stopping = false

	/// The server and Node inside the downloaded app (see package.sh).
	static var bundledRoot: URL? {
		guard let res = Bundle.main.resourceURL?.appendingPathComponent("app"),
			FileManager.default.fileExists(atPath: res.appendingPathComponent("dist/daemon.mjs").path) else { return nil }
		return res
	}
	static var bundledNode: String? {
		guard let path = Bundle.main.resourceURL?.appendingPathComponent("node/node").path,
			FileManager.default.isExecutableFile(atPath: path) else { return nil }
		return path
	}
	/// True in the downloaded app; false in a development build that runs from a checkout.
	static var isBundled: Bool { bundledRoot != nil && bundledNode != nil && ProcessInfo.processInfo.environment["BLICKS_DESIGN_ROOT"] == nil }

	/// The folder the server runs from: the app's own copy, or a checkout for development.
	static var root: URL? {
		if isBundled { return bundledRoot }
		if let env = ProcessInfo.processInfo.environment["BLICKS_DESIGN_ROOT"], !env.isEmpty {
			return URL(fileURLWithPath: env)
		}
		if let path = Bundle.main.object(forInfoDictionaryKey: "BDRoot") as? String {
			return URL(fileURLWithPath: path)
		}
		return nil
	}

	static var logURL: URL {
		let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Blicks Design")
		try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
		return dir.appendingPathComponent("server.log")
	}

	func start() async {
		phase = .starting
		guard let root = Self.root else {
			phase = .failed("This build does not know where Blicks Design is. Build it with mac/build.sh.")
			return
		}
		let entry = root.appendingPathComponent("dist/daemon.mjs")
		guard FileManager.default.fileExists(atPath: entry.path) else {
			phase = .failed(Self.isBundled ? "This copy of the app is incomplete. Download it again." : "The server is not built yet. In \(root.path), run: pnpm install && pnpm build")
			return
		}
		attached = false
		if await answers() {
			// A Blicks Design already running here, most likely `pnpm start`: use it.
			if let running = await runningToken() {
				token = running
				attached = true
				phase = .ready
			} else {
				phase = .failed("Something else is using port \(port). Stop it, or set BLICKS_DESIGN_PORT to another port, then Try again.")
			}
			return
		}

		// A Mac app starts with a bare PATH. The server finds node, the coding CLIs and Chrome
		// through the login shell's environment, so it gets that.
		var env = await Self.loginEnvironment()
		env["BLICKS_DESIGN_PORT"] = String(port)
		env["BLICKS_DESIGN_TOKEN"] = token
		if Self.isBundled, let node = Self.bundledNode {
			launch(node: node, entry: entry, root: root, env: env)
		} else {
			guard let found = Self.which("node", path: env["PATH"] ?? "") else {
				phase = .failed("Node.js 22 or newer is needed and was not found. Install it, then Try again.")
				return
			}
			// `node` on PATH is often a version manager's shim (fnm, lerd, asdf), and a signal sent to
			// a shim may never reach Node. Ask it where Node really is and run that, so quitting stops it.
			launch(node: await Self.realNode(found, env: env) ?? found, entry: entry, root: root, env: env)
		}
		guard process != nil else { return }

		for _ in 0..<120 {
			if await answers() {
				phase = .ready
				return
			}
			if process == nil { return }
			try? await Task.sleep(for: .milliseconds(250))
		}
		phase = .failed("The server did not answer within 30 seconds. \(Self.tail())")
	}

	private func launch(node: String, entry: URL, root: URL, env: [String: String]) {
		FileManager.default.createFile(atPath: Self.logURL.path, contents: nil)
		let log = try? FileHandle(forWritingTo: Self.logURL)

		let p = Process()
		p.executableURL = URL(fileURLWithPath: node)
		p.arguments = [entry.path]
		p.currentDirectoryURL = root
		p.environment = env
		p.standardOutput = log
		p.standardError = log
		p.terminationHandler = { [weak self] proc in
			Task { @MainActor in
				guard let self, !self.stopping else { return }
				self.process = nil
				self.phase = .failed("The server stopped (exit \(proc.terminationStatus)). \(Self.tail())")
			}
		}
		do {
			try p.run()
		} catch {
			phase = .failed("Could not start the server: \(error.localizedDescription)")
			return
		}
		process = p
	}

	func stop() {
		stopping = true
		// SIGTERM: the server stops the sandbox WordPress before it exits.
		process?.terminate()
		process?.waitUntilExit()
		process = nil
	}

	func restart() async {
		stop()
		stopping = false
		await start()
	}

	/// The token of a Blicks Design server on the port, read from the page it serves, which carries it
	/// for the browser. Nil when what answers is not Blicks Design.
	private func runningToken() async -> String? {
		var req = URLRequest(url: base)
		req.timeoutInterval = 2
		guard let (data, _) = try? await URLSession.shared.data(for: req),
			let html = String(data: data, encoding: .utf8),
			let pattern = try? Regex(#"window\.__BD_TOKEN__ = '([0-9a-f]{32,128})'"#),
			let match = html.firstMatch(of: pattern), let group = match.output[1].substring else { return nil }
		let found = String(group)
		// Check it opens the API before trusting it.
		var probe = URLRequest(url: base.appendingPathComponent("api/state"))
		probe.timeoutInterval = 2
		probe.setValue(found, forHTTPHeaderField: "x-bd-token")
		guard let (_, res) = try? await URLSession.shared.data(for: probe), (res as? HTTPURLResponse)?.statusCode == 200 else { return nil }
		return found
	}

	/// Whether anything answers on the port.
	private func answers() async -> Bool {
		var req = URLRequest(url: base.appendingPathComponent("api/state"))
		req.timeoutInterval = 1
		req.setValue(token, forHTTPHeaderField: "x-bd-token")
		do {
			let (_, res) = try await URLSession.shared.data(for: req)
			return (res as? HTTPURLResponse) != nil
		} catch {
			return false
		}
	}

	private static func tail() -> String {
		let text = (try? String(contentsOf: logURL, encoding: .utf8)) ?? ""
		return text.split(separator: "\n").suffix(3).joined(separator: " ")
	}

	private static func which(_ name: String, path: String) -> String? {
		for dir in path.split(separator: ":") {
			let candidate = "\(dir)/\(name)"
			if FileManager.default.isExecutableFile(atPath: candidate) { return candidate }
		}
		return nil
	}

	/// Node's own binary, through whatever shim `node` is.
	private static func realNode(_ shim: String, env: [String: String]) async -> String? {
		await Task.detached {
			let p = Process()
			p.executableURL = URL(fileURLWithPath: shim)
			p.arguments = ["-p", "process.execPath"]
			p.environment = env
			let out = Pipe()
			p.standardOutput = out
			p.standardError = FileHandle.nullDevice
			guard (try? p.run()) != nil else { return nil }
			let data = out.fileHandleForReading.readDataToEndOfFile()
			p.waitUntilExit()
			let path = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
			return p.terminationStatus == 0 && FileManager.default.isExecutableFile(atPath: path) ? path : nil
		}.value
	}

	/// The environment a login shell has: PATH from Homebrew, nvm or fnm, and the rest.
	private static func loginEnvironment() async -> [String: String] {
		await Task.detached {
			let shell = ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh"
			let p = Process()
			p.executableURL = URL(fileURLWithPath: shell)
			p.arguments = ["-l", "-c", "env -0"]
			let out = Pipe()
			p.standardOutput = out
			p.standardError = FileHandle.nullDevice
			var env = ProcessInfo.processInfo.environment
			do {
				try p.run()
				let data = out.fileHandleForReading.readDataToEndOfFile()
				p.waitUntilExit()
				for entry in data.split(separator: 0) {
					guard let line = String(data: Data(entry), encoding: .utf8), let eq = line.firstIndex(of: "=") else { continue }
					env[String(line[..<eq])] = String(line[line.index(after: eq)...])
				}
			} catch {}
			return env
		}.value
	}
}
