import AppIntents
import SwiftUI
import WidgetKit

@main
struct HealthyCookingWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
    }
}

/// No options; AppIntentConfiguration is used for its async timeline API.
struct TodayWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Today"
    static let description = IntentDescription("Today's calories and protein against your targets.")
}

struct TodayEntry: TimelineEntry {
    enum State {
        case loaded(TodayResponse)
        case failed(String)
    }

    let date: Date
    let state: State
}

struct TodayProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TodayEntry {
        TodayEntry(date: .now, state: .loaded(.placeholder))
    }

    func snapshot(for configuration: TodayWidgetIntent, in context: Context) async -> TodayEntry {
        context.isPreview ? placeholder(in: context) : await fetch()
    }

    func timeline(for configuration: TodayWidgetIntent, in context: Context) async -> Timeline<TodayEntry> {
        Timeline(entries: [await fetch()], policy: .after(Self.nextRefresh(after: .now)))
    }

    /// Your server's day when one is connected, otherwise this iPhone's log
    /// (shared with the app through the App Group).
    private func fetch() async -> TodayEntry {
        do {
            let today: TodayResponse
            if let settings = try ConnectionStore().load() {
                today = try await APIClient(settings: settings).today(test: false)
            } else {
                today = try await MainActor.run { try PhoneLog().today(targets: TargetsStore().load()) }
            }
            return TodayEntry(date: .now, state: .loaded(today))
        } catch {
            return TodayEntry(date: .now, state: .failed(error.localizedDescription))
        }
    }

    /// Every 30 minutes, and just after local midnight so a new day starts at
    /// zero. Logging from the app or Siri also reloads the timeline directly.
    static func nextRefresh(after now: Date, calendar: Calendar = .current) -> Date {
        let halfHour = now.addingTimeInterval(30 * 60)
        guard let midnight = calendar.nextDate(
            after: now, matching: DateComponents(hour: 0, minute: 1), matchingPolicy: .nextTime
        ) else { return halfHour }
        return min(halfHour, midnight)
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "TodayWidget", intent: TodayWidgetIntent.self, provider: TodayProvider()) { entry in
            TodayWidgetView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Today")
        .description("Calories and protein against your daily targets.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryCircular])
    }
}

struct TodayWidgetView: View {
    let entry: TodayEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch entry.state {
        case let .loaded(today):
            loaded(today)
        case .failed:
            message("Couldn't reach the API. Pull to refresh in the app.")
        }
    }

    @ViewBuilder
    private func loaded(_ today: TodayResponse) -> some View {
        let t = today.totals, g = today.targets
        switch family {
        case .accessoryCircular:
            Gauge(value: min(t.kcal, g.kcal), in: 0...max(g.kcal, 1)) {
                Text("kcal")
            } currentValueLabel: {
                Text(t.kcal, format: .number.precision(.fractionLength(0)))
            }
            .gaugeStyle(.accessoryCircularCapacity)
        case .accessoryRectangular:
            VStack(alignment: .leading) {
                Text("\(Int(t.kcal.rounded())) / \(Int(g.kcal.rounded())) kcal").font(.headline)
                Text("\(Int(t.proteinG.rounded())) / \(Int(g.proteinG.rounded())) g protein")
            }
        case .systemMedium:
            VStack(alignment: .leading, spacing: 6) {
                Text("Today").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                WidgetBar(label: "Calories", value: t.kcal, target: g.kcal, unit: "kcal")
                WidgetBar(label: "Protein", value: t.proteinG, target: g.proteinG, unit: "g")
                WidgetBar(label: "Carbs", value: t.carbsG, target: g.carbsG, unit: "g")
                WidgetBar(label: "Fiber", value: t.fiberG, target: g.fiberG, unit: "g")
            }
        default:
            VStack(alignment: .leading, spacing: 4) {
                Text("Today").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Text(t.kcal, format: .number.precision(.fractionLength(0)))
                    .font(.system(size: 34, weight: .bold, design: .rounded))
                    .minimumScaleFactor(0.6)
                Text("of \(Int(g.kcal.rounded())) kcal").font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                WidgetBar(label: "Protein", value: t.proteinG, target: g.proteinG, unit: "g")
            }
        }
    }

    private func message(_ text: String) -> some View {
        Text(text).font(.caption).foregroundStyle(.secondary)
    }
}

struct WidgetBar: View {
    let label: String
    let value: Double
    let target: Double
    let unit: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(label).font(.caption2)
                Spacer()
                Text("\(Int(value.rounded()))/\(Int(target.rounded())) \(unit)")
                    .font(.caption2).monospacedDigit().foregroundStyle(.secondary)
            }
            ProgressView(value: min(value, target), total: max(target, 1))
                .tint(value > target ? .orange : .accentColor)
        }
    }
}

extension TodayResponse {
    /// Sample data for the widget gallery placeholder only, never shown as real.
    static let placeholder = TodayResponse(
        date: "2026-01-01",
        rows: [],
        totals: DayTotals(kcal: 1450, proteinG: 72, carbsG: 180, fatG: 50, fiberG: 22, itemCount: 6, missingNutrition: 0),
        targets: DailyTargets(kcal: 2400, proteinG: 100, carbsG: 320, fatG: 80, fiberG: 34)
    )
}
