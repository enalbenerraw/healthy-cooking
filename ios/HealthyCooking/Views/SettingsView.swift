import SwiftUI

/// Daily targets for the phone log, and the optional connection to your own
/// healthy-cooking server (which replaces the phone log while connected).
struct SettingsView: View {
    @Environment(ConnectionModel.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @State private var targets = TargetsStore().load()
    #if DEBUG
    @State private var fixture: Fixture?
    @State private var fixtureError: String?
    #endif

    var body: some View {
        Form {
            if connection.settings == nil {
                Section {
                    TargetField(label: "Calories", unit: "kcal", value: $targets.kcal)
                    TargetField(label: "Protein", unit: "g", value: $targets.proteinG)
                    TargetField(label: "Carbs", unit: "g", value: $targets.carbsG)
                    TargetField(label: "Fat", unit: "g", value: $targets.fatG)
                    TargetField(label: "Fiber", unit: "g", value: $targets.fiberG)
                    Button("Reset to FDA Daily Values") { targets = TargetsStore.fdaDailyValues }
                } header: {
                    Text("Daily targets")
                } footer: {
                    Text("Starts at the FDA Daily Values for a 2,000-calorie diet. Set your own with your doctor or dietitian. Your meals stay on this iPhone.")
                }
            }

            Section {
                NavigationLink(connection.settings == nil ? "Connect your own server" : "Your server") {
                    ConnectionView()
                }
            } footer: {
                Text(connection.settings == nil
                    ? "For people running their own copy of the open-source healthy-cooking API. Not needed to use the app."
                    : "Connected: meals log to your server's sheet instead of this iPhone, and the widget shows your server's day.")
            }

            #if DEBUG
            Section("Developer") {
                Button("Capture App Attest fixture") { Task { await captureFixture() } }
                if let fixture {
                    ShareLink(item: fixture.text, preview: SharePreview("app-attest-fixture.json"))
                }
                if let fixtureError { Text(fixtureError).foregroundStyle(.red) }
            }
            #endif
        }
        .navigationTitle("Settings")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Done") { dismiss() }
            }
        }
        .onChange(of: targets) { TargetsStore().save(targets) }
    }

    #if DEBUG
    private struct Fixture { var text: String }

    private func captureFixture() async {
        do {
            fixture = Fixture(text: String(decoding: try await AttestFixture.capture(), as: UTF8.self))
            fixtureError = nil
        } catch {
            fixtureError = error.localizedDescription
        }
    }
    #endif
}

private struct TargetField: View {
    let label: String
    let unit: String
    @Binding var value: Double

    var body: some View {
        LabeledContent(label) {
            HStack {
                TextField(label, value: $value, format: .number.precision(.fractionLength(0)))
                    .keyboardType(.numberPad)
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 90)
                Text(unit).foregroundStyle(.secondary)
            }
        }
    }
}
