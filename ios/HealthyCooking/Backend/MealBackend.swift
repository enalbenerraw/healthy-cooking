import Foundation
import WidgetKit

/// Where meals are parsed and logged. The App Store app uses the phone
/// (`PhoneBackend`); connecting your own server in Settings switches to it
/// (`ServerBackend`), which logs to that server's Google Sheet.
@MainActor
protocol MealBackend: Sendable {
    /// Shown on the log button and in Siri's errors.
    var destination: String { get }
    /// Whether logged items can be removed from Today.
    var canDelete: Bool { get }
    /// Logging goes to your server's test sheet (labeled on screen so a test
    /// run can confirm it before writing).
    var isTest: Bool { get }
    func prepare(_ transcript: String) async throws -> PrepareResponse
    /// One attempt only: a server write isn't idempotent.
    func commit(_ rows: [MealRow]) async throws
    func today() async throws -> TodayResponse
    func delete(_ row: MealRow) async throws
}

/// The App Store default: parse through the App Attest gate, log on the phone.
struct PhoneBackend: MealBackend {
    let gate: GateClient
    let log: PhoneLog
    var targets = TargetsStore()

    var destination: String { "this iPhone" }
    var canDelete: Bool { true }
    var isTest: Bool { false }

    func prepare(_ transcript: String) async throws -> PrepareResponse {
        try await gate.parse(transcript)
    }

    func commit(_ rows: [MealRow]) async throws {
        try log.add(rows)
        WidgetCenter.shared.reloadAllTimelines()
    }

    func today() async throws -> TodayResponse {
        try log.today(targets: targets.load())
    }

    func delete(_ row: MealRow) async throws {
        try log.delete(row)
        WidgetCenter.shared.reloadAllTimelines()
    }
}

/// Your own healthy-cooking server (the Cloud Run API and its Google Sheet).
struct ServerBackend: MealBackend {
    let client: APIClient
    var test = false

    var destination: String { test ? "the test sheet" : "your sheet" }
    var canDelete: Bool { false }
    var isTest: Bool { test }

    func prepare(_ transcript: String) async throws -> PrepareResponse {
        try await client.prepare(transcript: transcript)
    }

    func commit(_ rows: [MealRow]) async throws {
        _ = try await client.commit(rows: rows, test: test)
        WidgetCenter.shared.reloadAllTimelines()
    }

    func today() async throws -> TodayResponse {
        try await client.today(test: test)
    }

    func delete(_ row: MealRow) async throws {}
}
