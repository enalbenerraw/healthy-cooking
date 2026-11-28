import SwiftUI

@main
struct HealthyCookingApp: App {
    @State private var connection = ConnectionModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(connection)
        }
    }
}

/// App-wide connection state, loaded from the Keychain at launch.
@MainActor
@Observable
final class ConnectionModel {
    private(set) var settings: ConnectionSettings?
    private(set) var loadError: String?
    private let store = ConnectionStore()

    init() {
        do {
            settings = try store.load()
        } catch {
            loadError = error.localizedDescription
        }
    }

    var client: APIClient? { settings.map { APIClient(settings: $0) } }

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
            if connection.settings != nil {
                TodayView()
            } else {
                ConnectionView()
            }
        }
    }
}
