import SwiftUI

@main
struct HealthyCookingApp: App {
    @State private var connection = ConnectionModel.shared

    init() {
        // Tell Siri about the "Log a meal" phrases on every launch. Without
        // this, a fresh install can answer "I can't log meals in Healthy
        // Cooking" until the system indexes the app on its own.
        HealthyCookingShortcuts.updateAppShortcutParameters()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(connection)
        }
    }
}

/// App-wide state: the phone log and gate (the App Store default), and your
/// own server's connection if one is saved, which then takes over.
@MainActor
@Observable
final class ConnectionModel {
    private(set) var settings: ConnectionSettings?
    private(set) var loadError: String?
    private let store = ConnectionStore()
    let gate = GateClient()
    /// Nil only if the on-device store can't open; `loadError` says why.
    let phoneLog: PhoneLog?

    /// Shared by the app and the Siri intent, so both use one store.
    static let shared = ConnectionModel()

    private init() {
        var problems: [String] = []
        do {
            let log = try PhoneLog()
            #if DEBUG
            if DemoData.mealsRequested { try DemoData.seed(log) }
            #endif
            phoneLog = log
        } catch {
            phoneLog = nil
            problems.append("Couldn't open the meal log on this iPhone: \(error.localizedDescription)")
        }
        do {
            settings = try store.load()
        } catch {
            problems.append(error.localizedDescription)
        }
        loadError = problems.isEmpty ? nil : problems.joined(separator: " ")
    }

    var client: APIClient? { settings.map { APIClient(settings: $0) } }

    /// Your server when one is connected, otherwise the phone.
    func backend(test: Bool = false) -> (any MealBackend)? {
        if let client { return ServerBackend(client: client, test: test) }
        return phoneLog.map { PhoneBackend(gate: gate, log: $0) }
    }

    func save(_ new: ConnectionSettings) throws {
        try store.save(new)
        settings = new
    }

    func clear() throws {
        try store.clear()
        settings = nil
    }
}

struct RootView: View {
    @Environment(ConnectionModel.self) private var connection

    var body: some View {
        NavigationStack {
            TodayView()
        }
    }
}
