// swift-tools-version: 6.0
import PackageDescription

let package = Package(
	name: "BlicksDesign",
	platforms: [.macOS("26.0")],
	targets: [
		.executableTarget(
			name: "BlicksDesign",
			path: "Sources/BlicksDesign",
			swiftSettings: [.swiftLanguageMode(.v5)]
		),
	]
)
