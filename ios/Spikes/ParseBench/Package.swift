// swift-tools-version: 6.2
// Spike: does Apple's on-device model parse meals and pick USDA foods as well
// as Claude Haiku? Driven by run.ts; see README.md.
import PackageDescription

let package = Package(
  name: "ParseBench",
  platforms: [.macOS(.v26)],
  targets: [.executableTarget(name: "ParseBench")]
)
