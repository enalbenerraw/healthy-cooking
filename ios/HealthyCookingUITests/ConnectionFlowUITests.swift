import XCTest

/// Drives first-run setup against the live API. Needs HC_API_URL and
/// HC_API_TOKEN passed as TEST_RUNNER_HC_API_URL / TEST_RUNNER_HC_API_TOKEN
/// in the xcodebuild environment; skipped otherwise, so the token never
/// lives in the repo.
final class ConnectionFlowUITests: XCTestCase {
    @MainActor
    func testConnectThenShowToday() throws {
        let env = ProcessInfo.processInfo.environment
        guard let url = env["HC_API_URL"], let token = env["HC_API_TOKEN"] else {
            throw XCTSkip("HC_API_URL / HC_API_TOKEN not set")
        }
        let app = XCUIApplication()
        app.launch()

        if app.buttons["Connection"].waitForExistence(timeout: 3) {
            app.buttons["Connection"].tap()
            if app.buttons["Forget connection"].exists { app.buttons["Forget connection"].tap() }
        }

        let urlField = app.textFields.firstMatch
        XCTAssertTrue(urlField.waitForExistence(timeout: 5))
        urlField.tap()
        urlField.typeText(url)
        let tokenField = app.secureTextFields.firstMatch
        tokenField.tap()
        tokenField.typeText(token)

        app.buttons["Test connection"].tap()
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'Connected.'")).firstMatch
            .waitForExistence(timeout: 60), "connection test did not succeed")
        app.buttons["Save"].tap()

        // A sheet dismisses back to Today; first run swaps the root to Today.
        XCTAssertTrue(app.navigationBars["Today"].waitForExistence(timeout: 30))
        // MacroRow combines its children, so match the combined label.
        let calories = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Calories'")).firstMatch
        XCTAssertTrue(calories.waitForExistence(timeout: 30), "Today totals never loaded")
        XCTAssertTrue(calories.label.contains("2,400") || calories.label.contains("2400"), calories.label)
    }
}
