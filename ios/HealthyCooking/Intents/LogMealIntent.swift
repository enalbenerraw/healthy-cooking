import AppIntents

/// "Log a meal in Healthy Cooking": Siri asks what you ate, reads back the
/// parsed items and macros, and logs only after you confirm: to this iPhone,
/// or to your server's live sheet when one is connected.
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
        case logUnavailable

        var localizedStringResource: LocalizedStringResource {
            switch self {
            case .logUnavailable: "Open Healthy Cooking: the meal log on this iPhone couldn't be opened."
            }
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog {
        // Siri always logs for real: the test sheet is an in-app toggle only.
        guard let backend = ConnectionModel.shared.backend() else { throw IntentError.logUnavailable }
        let parameter = $meal

        let flow = MealLogFlow(
            ask: { try await parameter.requestValue("What did you eat?") },
            prepare: { try await backend.prepare($0) },
            confirm: { text in
                try await requestConfirmation(
                    actionName: .log,
                    dialog: IntentDialog(stringLiteral: text)
                )
            },
            commit: { try await backend.commit($0) },
            today: { try await backend.today() }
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
