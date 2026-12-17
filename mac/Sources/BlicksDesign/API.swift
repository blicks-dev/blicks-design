import Foundation

// The server's own types, as far as the native views need them. See src/shared/types.ts.

struct Site: Codable, Identifiable, Hashable {
	var id: String
	var name: String
	var url: String
	var username: String
	var builtin: Bool?
	var kind: String?
	var blicks: Bool?
	/// A sandbox's own state: the built-in one's and each added one's.
	var sandbox: SandboxState?
	var isBuiltin: Bool { builtin ?? false }
}

struct SessionSummary: Codable, Identifiable, Hashable {
	var id: String
	var siteId: String
	var title: String
	var updatedAt: String
	var parentId: String?
	var running: Bool?
	var turns: Int?
	var isRunning: Bool { running ?? false }
}

struct SandboxState: Codable, Hashable {
	var status: String
	var error: String
	var url: String
	/// Its WordPress is on disk; an added sandbox never started has none until its first start.
	var installed: Bool?
	var isSetUp: Bool { installed ?? true }
}

struct AppState: Codable {
	var sites: [Site]
	var sessions: [SessionSummary]
	var sandbox: SandboxState
	var images: [String: Bool]
	var cli: String
}

struct AppSettings: Codable {
	var provider: String
	var models: [String: String]
	var instructions: String
}

struct ProviderInfo: Codable, Identifiable {
	var id: String
	var name: String
	var by: String
	var state: String
	var installed: Bool
	var version: String
	var path: String
	var install: String
	var url: String
	var models: [String]
}

struct SettingsReply: Codable {
	var settings: AppSettings
	var providers: [ProviderInfo]
}

struct APIError: LocalizedError {
	var message: String
	var errorDescription: String? { message }
}

/// Calls to the local server, with the token this app gave it.
struct API {
	let base: URL
	let token: String

	private func call<T: Decodable>(_ method: String, _ path: String, _ body: [String: Any]? = nil, as: T.Type = T.self) async throws -> T {
		var req = URLRequest(url: URL(string: "\(base.absoluteString)/api\(path)")!)
		req.httpMethod = method
		req.setValue(token, forHTTPHeaderField: "x-bd-token")
		req.setValue("application/json", forHTTPHeaderField: "content-type")
		if let body { req.httpBody = try JSONSerialization.data(withJSONObject: body) }
		let (data, res) = try await URLSession.shared.data(for: req)
		let code = (res as? HTTPURLResponse)?.statusCode ?? 0
		guard (200..<300).contains(code) else {
			let error = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
			throw APIError(message: error ?? "The server answered \(code).")
		}
		return try JSONDecoder().decode(T.self, from: data)
	}

	private struct Empty: Decodable {}
	struct Added: Decodable { var site: Site }
	struct Connecting: Decodable { var state: String; var authorizeUrl: String }
	struct ConnectStatus: Decodable { var status: String; var siteId: String?; var error: String? }
	struct Images: Decodable { var images: [String: Bool] }

	func state() async throws -> AppState { try await call("GET", "/state") }
	func settings(fresh: Bool = false) async throws -> SettingsReply { try await call("GET", fresh ? "/settings?look=fresh" : "/settings") }
	func saveSettings(_ change: [String: Any]) async throws -> SettingsReply { try await call("POST", "/settings", change) }
	func addSite(name: String, url: String, username: String, password: String) async throws -> Site {
		try await call("POST", "/sites", ["name": name, "url": url, "username": username, "password": password], as: Added.self).site
	}
	func connect(url: String, name: String) async throws -> Connecting { try await call("POST", "/sites/approve", ["url": url, "name": name]) }
	func connectStatus(_ state: String) async throws -> ConnectStatus { try await call("GET", "/sites/approve/\(state)") }
	func removeSite(_ id: String) async throws { _ = try await call("DELETE", "/sites/\(id)", as: Empty.self) }
	func startSandbox(_ id: String) async throws { _ = try await call("POST", "/sandboxes/\(id)/start", as: Empty.self) }
	func setImageKey(_ provider: String, key: String) async throws -> [String: Bool] { try await call("POST", "/images/\(provider)", ["key": key], as: Images.self).images }
	func removeImageKey(_ provider: String) async throws -> [String: Bool] { try await call("DELETE", "/images/\(provider)", as: Images.self).images }
}

/// "now", "12m", "3h", "9d", as the web app says it.
func age(_ iso: String, now: Date = .now) -> String {
	let f = ISO8601DateFormatter()
	f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
	guard let date = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
	let minutes = max(0, Int((now.timeIntervalSince(date) / 60).rounded()))
	if minutes < 1 { return "now" }
	if minutes < 60 { return "\(minutes)m" }
	return minutes < 1440 ? "\(Int((Double(minutes) / 60).rounded()))h" : "\(Int((Double(minutes) / 1440).rounded()))d"
}
