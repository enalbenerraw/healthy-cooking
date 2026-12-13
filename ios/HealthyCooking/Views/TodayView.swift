import SwiftUI

/// Today's totals against targets, then the day's items grouped by meal.
struct TodayView: View {
    @Environment(ConnectionModel.self) private var connection
    @State private var today: TodayResponse?
    @State private var error: String?
    @State private var loading = false
    @State private var useTestSheet = false
    @State private var showingSettings = false
    @State private var showingLog = false

    var body: some View {
        List {
            if let error {
                Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
            }
            if let today {
                Section {
                    MacroRow(label: "Calories", value: today.totals.kcal, target: today.targets.kcal, unit: "kcal")
                    MacroRow(label: "Protein", value: today.totals.proteinG, target: today.targets.proteinG, unit: "g")
                    MacroRow(label: "Carbs", value: today.totals.carbsG, target: today.targets.carbsG, unit: "g")
                    MacroRow(label: "Fat", value: today.totals.fatG, target: today.targets.fatG, unit: "g")
                    MacroRow(label: "Fiber", value: today.totals.fiberG, target: today.targets.fiberG, unit: "g")
                } header: {
                    Text(Self.heading(for: today.date))
                } footer: {
                    if today.totals.missingNutrition > 0 {
                        Text("\(today.totals.missingNutrition) item(s) had no USDA match and count as 0, so these totals are a floor.")
                    }
                }

                if today.rows.isEmpty {
                    Section { Text("No meals logged today.").foregroundStyle(.secondary) }
                } else {
                    ForEach(MealType.allCases, id: \.self) { meal in
                        let rows = today.rows.filter { $0.mealType == meal }
                        if !rows.isEmpty {
                            Section(meal.rawValue.capitalized) {
                                ForEach(rows, id: \.self) { MealRowView(row: $0) }
                                    .onDelete(perform: backend?.canDelete == true ? { offsets in
                                        Task { await delete(offsets.map { rows[$0] }) }
                                    } : nil)
                            }
                        }
                    }
                }
            } else if loading {
                Section { ProgressView() }
            }

            if connection.settings != nil {
                Section {
                    Toggle("Test sheet", isOn: $useTestSheet)
                }
            }
        }
        .navigationTitle("Today")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Settings", systemImage: "gearshape") { showingSettings = true }
            }
            ToolbarItem(placement: .bottomBar) {
                Button("Log a meal", systemImage: "plus.circle.fill") { showingLog = true }
                    .labelStyle(.titleAndIcon)
                    .font(.headline)
            }
        }
        .sheet(isPresented: $showingSettings, onDismiss: { Task { await load() } }) {
            NavigationStack { SettingsView() }
        }
        .sheet(isPresented: $showingLog) {
            if let backend {
                NavigationStack {
                    LogView(backend: backend) { Task { await load() } }
                }
            }
        }
        #if DEBUG
        .onAppear { if DemoData.reviewRequested { showingLog = true } }
        #endif
        .refreshable { await load() }
        .task(id: TaskKey(test: useTestSheet, server: connection.settings)) { await load() }
    }

    private struct TaskKey: Equatable {
        var test: Bool
        var server: ConnectionSettings?
    }

    private var backend: (any MealBackend)? { connection.backend(test: useTestSheet) }

    private func delete(_ rows: [MealRow]) async {
        guard let backend else { return }
        do {
            for row in rows { try await backend.delete(row) }
        } catch {
            self.error = error.localizedDescription
        }
        await load()
    }

    private func load() async {
        guard let backend else {
            error = connection.loadError
            return
        }
        loading = true
        defer { loading = false }
        do {
            today = try await backend.today()
            error = nil
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// "Sat, Nov 28" from the API's YYYY-MM-DD (parsed as a plain calendar date).
    static func heading(for date: String) -> String {
        let parser = DateFormatter()
        parser.calendar = Calendar(identifier: .gregorian)
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy-MM-dd"
        guard let day = parser.date(from: date) else { return date }
        return day.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }
}

struct MacroRow: View {
    let label: String
    let value: Double
    let target: Double
    let unit: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(label)
                Spacer()
                Text("\(value, format: .number.precision(.fractionLength(0))) / \(target, format: .number.precision(.fractionLength(0))) \(unit)")
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
            }
            ProgressView(value: min(value, target), total: max(target, 1))
                .tint(value > target ? .orange : .accentColor)
        }
        .accessibilityElement(children: .combine)
    }
}

struct MealRowView: View {
    let row: MealRow

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading) {
                Text(row.item)
                Text("\(row.qty, format: .number) \(row.unit) · \(row.grams, format: .number.precision(.fractionLength(0))) g")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            if let kcal = row.kcal {
                Text("\(kcal, format: .number.precision(.fractionLength(0))) kcal").monospacedDigit()
            } else {
                Text("no match").font(.caption).foregroundStyle(.orange)
            }
        }
    }
}
