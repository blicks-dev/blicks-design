import AppKit
import SwiftUI
import WebKit

/// The chat and the preview: the web app, in a web view that talks to the native shell.
struct WebView: NSViewRepresentable {
	@ObservedObject var store: Store

	func makeCoordinator() -> Coordinator { Coordinator(store: store) }

	func makeNSView(context: Context) -> WKWebView {
		let config = WKWebViewConfiguration()
		config.userContentController.add(WeakHandler(context.coordinator), name: "shell")
		let view = WKWebView(frame: .zero, configuration: config)
		view.navigationDelegate = context.coordinator
		view.uiDelegate = context.coordinator
		view.isInspectable = true
		view.setValue(false, forKey: "drawsBackground")
		view.allowsBackForwardNavigationGestures = false
		store.attach(view)
		view.load(URLRequest(url: store.server.base))
		return view
	}

	func updateNSView(_ nsView: WKWebView, context: Context) {}

	/// WebKit keeps a strong hold on message handlers; this breaks the loop.
	final class WeakHandler: NSObject, WKScriptMessageHandler {
		weak var target: WKScriptMessageHandler?
		init(_ target: WKScriptMessageHandler) { self.target = target }
		func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
			target?.userContentController(c, didReceive: message)
		}
	}

	final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
		let store: Store
		init(store: Store) { self.store = store }

		func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
			let body = message.body
			Task { @MainActor in self.store.received(body) }
		}

		/// The app's own pages stay here, and so does the preview's frame. Any other page the main
		/// frame is sent to opens in the default browser.
		func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
			let url = action.request.url
			let mainFrame = action.targetFrame?.isMainFrame ?? true
			if !mainFrame || url?.host == "127.0.0.1" && url?.port == store.server.port || url?.scheme == "about" {
				decisionHandler(.allow)
				return
			}
			if let url, ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
			decisionHandler(.cancel)
		}

		/// `target="_blank"` links and `window.open`: the default browser.
		func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
			if let url = action.request.url, ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
			return nil
		}

		/// Attach a file: the file input opens a native panel.
		func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
			let panel = NSOpenPanel()
			panel.allowsMultipleSelection = parameters.allowsMultipleSelection
			panel.canChooseDirectories = false
			panel.beginSheetModal(for: webView.window ?? NSApp.keyWindow!) { response in
				completionHandler(response == .OK ? panel.urls : nil)
			}
		}

		func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
			let alert = NSAlert()
			alert.messageText = message
			alert.runModal()
			completionHandler()
		}

		func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
			let alert = NSAlert()
			alert.messageText = message
			alert.addButton(withTitle: "OK")
			alert.addButton(withTitle: "Cancel")
			completionHandler(alert.runModal() == .alertFirstButtonReturn)
		}
	}
}
