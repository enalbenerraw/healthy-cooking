import SwiftUI
import WidgetKit

/// Type or dictate (keyboard mic) a meal, review the parsed rows, adjust
/// amounts, then log once. Changing *what* was eaten means editing the
/// transcript and preparing again, which keeps the parser's full context.
struct LogView: View {
    let useTestSheet: Bool
    var onLogged: () -> Void = {}

    @Environment(ConnectionModel.self) private var connection
    @Environment(\.dismiss) private var dismiss

    @State private var transcript = ""
    @State private var meal: PreparedMeal?
    @State private var phase: Phase = .composing
    @State private var error: String?
    @FocusState private var transcriptFocused: Bool

    enum Phase: Equatable { case composing, preparing, reviewing, committing }

    var body: some View {
        Form {
            if let error {
                Section { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
            }

            if let meal = Binding($meal), phase == .reviewing || phase == .committing {
                review(meal)
            } else {
                compose
            }
        }
        .navigationTitle(useTestSheet ? "Log (test sheet)" : "Log a meal")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { dismiss() }.disabled(phase == .committing)
            }
        }
        .interactiveDismissDisabled(phase == .committing)
        .onAppear { transcriptFocused = meal == nil }
    }

    // MARK: Compose

    private var compose: some View {
        Section {
            TextField("Two eggs and toast for breakfast", text: $transcript, axis: .vertical)
                .lineLimit(3...8)
                .focused($transcriptFocused)
            Button {
                Task { await prepare() }
            } label: {
                if phase == .preparing {
                    HStack { ProgressView(); Text("Preparing…") }
                } else {
                    Text("Prepare")
                }
            }
            .disabled(transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || phase == .preparing)
        } footer: {
            Text("Tap the mic on the keyboard to dictate. Nothing is written until you tap Log it.")
        }
    }

    // MARK: Review

    @ViewBuilder
    private func review(_ meal: Binding<PreparedMeal>) -> some View {
        Section {
            Picker("Meal", selection: meal.mealType) {
                ForEach(MealType.allCases, id: \.self) { Text($0.rawValue.capitalized).tag($0) }
            }
        }

        Section {
            ForEach(meal.edits) { $edit in
                RowEditView(edit: $edit)
            }
            .onDelete { offsets in meal.wrappedValue.edits.remove(atOffsets: offsets) }
        } header: {
            Text("Items")
        } footer: {
            if !meal.wrappedValue.misses.isEmpty {
                Text("No USDA match for \(meal.wrappedValue.misses.joined(separator: ", ")). Logged with blank nutrition, never guessed.")
            }
        }

        Section {
            LabeledContent("Total", value: "\(Int(meal.wrappedValue.totalKcal.rounded())) kcal · \(Int(meal.wrappedValue.totalProtein.rounded())) g protein")
            Button {
                Task { await commit() }
            } label: {
                if phase == .committing {
                    HStack { ProgressView(); Text("Logging…") }
                } else {
                    Text(useTestSheet ? "Log it to the test sheet" : "Log it").bold()
                }
            }
            .disabled(meal.wrappedValue.edits.isEmpty || phase == .committing)
            Button("Edit what I ate") {
                transcript = meal.wrappedValue.transcript
                self.meal = nil
                phase = .composing
                transcriptFocused = true
            }
            .disabled(phase == .committing)
        }
    }

    // MARK: Actions

    private func prepare() async {
        guard let client = connection.client else { return }
        let text = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        phase = .preparing
        error = nil
        do {
            let response = try await client.prepare(transcript: text)
            if response.rows.isEmpty {
                error = "Nothing to log was found in that description."
                phase = .composing
                return
            }
            meal = PreparedMeal(transcript: text, response: response)
            phase = .reviewing
        } catch {
            self.error = error.localizedDescription
            phase = .composing
        }
    }

    /// One attempt only. On failure the rows stay on screen; check Today
    /// before trying again, because the write may have landed.
    private func commit() async {
        guard let client = connection.client, let rows = meal?.rowsToCommit, !rows.isEmpty else { return }
        phase = .committing
        error = nil
        do {
            _ = try await client.commit(rows: rows, test: useTestSheet)
            WidgetCenter.shared.reloadAllTimelines()
            onLogged()
            dismiss()
        } catch {
            self.error = "\(error.localizedDescription) Check Today before retrying: the meal may already be logged."
            phase = .reviewing
        }
    }
}

struct RowEditView: View {
    @Binding var edit: RowEdit

    var body: some View {
        let row = edit.row
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(row.item).font(.body.weight(.medium))
                Spacer()
                if let kcal = row.kcal {
                    Text("\(kcal, format: .number.precision(.fractionLength(0))) kcal").monospacedDigit()
                } else {
                    Text("no match").font(.caption).foregroundStyle(.orange)
                }
            }
            if edit.isEditable {
                HStack {
                    TextField("Amount", value: $edit.amount, format: .number.precision(.fractionLength(0...1)))
                        .keyboardType(.decimalPad)
                        .frame(maxWidth: 90)
                        .textFieldStyle(.roundedBorder)
                        .accessibilityLabel("\(row.item) amount in \(edit.amountUnit)")
                    Text(edit.amountUnit).foregroundStyle(.secondary)
                    Spacer()
                    if edit.factor != 1 {
                        Button("Reset") { edit.factor = 1 }.font(.caption).buttonStyle(.borderless)
                    }
                }
            }
            Text("\(row.qty, format: .number) \(row.unit) · \(row.grams, format: .number.precision(.fractionLength(0))) g · \(row.proteinG ?? 0, format: .number.precision(.fractionLength(0))) g protein")
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(row.nutritionSource)
                .font(.caption)
                .foregroundStyle(row.matchDiffersFromItem ? .orange : .secondary)
        }
        .padding(.vertical, 2)
    }
}
