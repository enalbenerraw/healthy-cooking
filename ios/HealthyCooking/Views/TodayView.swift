import SwiftUI

/// Today's totals against targets, then the day's items grouped by meal.
struct TodayView: View {
    @Environment(ConnectionModel.self) private var connection
    @State private var today: TodayResponse?
    @State private var error: String?
    @State private var loading = false
    @State private var useTestSheet = false
    @State private var showingConnection = false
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
                            }
                        }
                    }
                }
            } else if loading {
                Section { ProgressView() }
            }

            Section {
                Toggle("Test sheet", isOn: $useTestSheet)
            }
        }
        .navigationTitle("Today")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Connection", systemImage: "gearshape") { showingConnection = true }
            }
            ToolbarItem(placement: .bottomBar) {
                Button("Log a meal", systemImage: "plus.circle.fill") { showingLog = true }
                    .labelStyle(.titleAndIcon)
                    .font(.headline)
            }
        }
        .sheet(isPresented: $showingConnection) {
            NavigationStack { ConnectionView() }
        }
        .sheet(isPresented: $showingLog) {
            NavigationStack {
                LogView(useTestSheet: useTestSheet) { Task { await load() } }
            }
        }
        .refreshable { await load() }
        .task(id: useTestSheet) { await load() }
    }

    private func load() async {
        guard let client = connection.client else { return }
        loading = true
        defer { loading = false }
        do {
            today = try await client.today(test: useTestSheet)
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
