import SwiftUI

/// One-time setup: the API URL and bearer token, tested before saving.
struct ConnectionView: View {
    @Environment(ConnectionModel.self) private var connection
    @Environment(\.dismiss) private var dismiss

    @State private var baseURL = ""
    @State private var token = ""
    @State private var status: Status = .idle

    enum Status: Equatable {
        case idle, testing
        case ok(String)
        case failed(String)
    }

    private var draft: ConnectionSettings { ConnectionSettings(baseURLString: baseURL, token: token) }

    var body: some View {
        Form {
            Section {
                TextField("https://…run.app", text: $baseURL)
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                SecureField("Bearer token", text: $token)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            } header: {
                Text("API connection")
            } footer: {
                Text("The Cloud Run URL and LOG_ENDPOINT_TOKEN. Stored in this iPhone's Keychain.")
            }

            Section {
                Button("Test connection") { Task { await test() } }
                    .disabled(!draft.isComplete || status == .testing)
                Button("Save") { save() }
                    .disabled(!draft.isComplete)
                if connection.settings != nil {
                    Button("Forget connection", role: .destructive) { forget() }
                }
            }

            switch status {
            case .idle: EmptyView()
            case .testing: Section { ProgressView("Testing…") }
            case let .ok(message): Section { Label(message, systemImage: "checkmark.circle").foregroundStyle(.green) }
            case let .failed(message): Section { Label(message, systemImage: "xmark.octagon").foregroundStyle(.red) }
            }

            if let error = connection.loadError {
                Section("Keychain") { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Connection")
        .onAppear {
            if let saved = connection.settings {
                baseURL = saved.baseURLString
                token = saved.token
            }
        }
    }

    /// `/health` proves the URL; `/today` proves the token.
    private func test() async {
        status = .testing
        let client = APIClient(settings: draft)
        do {
            _ = try await client.health()
            let today = try await client.today(test: false)
            status = .ok("Connected. \(today.date): \(today.totals.itemCount) items logged.")
        } catch {
            status = .failed(error.localizedDescription)
        }
    }

    private func save() {
        do {
            try connection.save(draft)
            dismiss()
        } catch {
            status = .failed(error.localizedDescription)
        }
    }

    private func forget() {
        do {
            try connection.clear()
            baseURL = ""
            token = ""
            status = .idle
        } catch {
            status = .failed(error.localizedDescription)
        }
    }
}
