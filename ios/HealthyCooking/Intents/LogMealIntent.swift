import AppIntents
import WidgetKit

/// "Log a meal in Healthy Cooking": Siri asks what you ate, reads back the
/// parsed items and macros, and logs to the live sheet only after you confirm.
struct LogMealIntent: AppIntent {
    static let title: LocalizedStringResource = "Log a Meal"
    static let description = IntentDescription(
        "Say what you ate. Healthy Cooking looks up USDA nutrition, reads it back, and logs it after you confirm."
    )
    static let openAppWhenRun = false

    /// Optional so the intent can start warming the API before asking.
    @Parameter(title: "What you ate")
    var meal: String?

    enum IntentError: Error, CustomLocalizedStringResourceConvertible {
        case notConnected

        var localizedStringResource: LocalizedStringResource {
            switch self {
            case .notConnected: "Open Healthy Cooking and save the API connection first."
            }
        }
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let settings = try ConnectionStore().load() else { throw IntentError.notConnected }
        let client = APIClient(settings: settings)
        let parameter = $meal

        let flow = MealLogFlow(
            ask: { try await parameter.requestValue("What did you eat?") },
            prepare: { try await client.prepare(transcript: $0) },
            confirm: { text in
                try await requestConfirmation(
                    actionName: .log,
                    dialog: IntentDialog(stringLiteral: text)
                )
            },
            commit: { rows in
                _ = try await client.commit(rows: rows, test: false)
                WidgetCenter.shared.reloadAllTimelines()
            },
            today: { try await client.today(test: false) }
        )

        switch try await flow.run(meal: meal) {
        case let .logged(text):
            return .result(dialog: IntentDialog(stringLiteral: text))
        case .nothingToLog:
            return .result(dialog: "I couldn't find any food to log in that.")
        }
    }
}

struct HealthyCookingShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: LogMealIntent(),
            phrases: [
                "Log a meal in \(.applicationName)",
                "Log food in \(.applicationName)",
            ],
            shortTitle: "Log a Meal",
            systemImageName: "fork.knife"
        )
    }
}
