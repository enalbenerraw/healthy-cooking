import XCTest

/// Drives first-run setup against the live API. Needs HC_API_URL and
/// HC_API_TOKEN passed as TEST_RUNNER_HC_API_URL / TEST_RUNNER_HC_API_TOKEN
/// in the xcodebuild environment; skipped otherwise, so the token never
/// lives in the repo.
final class ConnectionFlowUITests: XCTestCase {
    // Stop at the first failed check: the log test must never reach a live
    // write after its test-sheet guard fails.
    override func setUp() {
        continueAfterFailure = false
    }

    @MainActor
    func testConnectThenShowToday() throws {
        let env = ProcessInfo.processInfo.environment
        guard let url = env["HC_API_URL"], let token = env["HC_API_TOKEN"] else {
            throw XCTSkip("HC_API_URL / HC_API_TOKEN not set")
        }
        let app = XCUIApplication()
        app.launch()
        Self.openServerSettings(app)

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

        // iOS offers to save the typed token to Passwords; that system sheet
        // covers the app and swallows taps until answered.
        let notNow = app.buttons["Not Now"]
        if notNow.waitForExistence(timeout: 5) { notNow.tap() }
        XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 5))
        app.buttons["Done"].tap()

        XCTAssertTrue(app.navigationBars["Today"].waitForExistence(timeout: 30))
        // MacroRow combines its children, so match the combined label.
        let calories = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Calories'")).firstMatch
        XCTAssertTrue(calories.waitForExistence(timeout: 30), "Today totals never loaded")
        XCTAssertTrue(calories.label.contains("2,400") || calories.label.contains("2400"), calories.label)
    }

    /// The App Store default: no server, FDA targets, meals on the phone. The
    /// simulator has no App Attest, so a lookup must fail with that reason
    /// (and never fall through to anything else).
    @MainActor
    func testPhoneModeByDefault() throws {
        let app = XCUIApplication()
        app.launch()
        Self.forgetServer(app)

        XCTAssertTrue(app.navigationBars["Today"].waitForExistence(timeout: 10))
        let calories = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label BEGINSWITH 'Calories'")).firstMatch
        XCTAssertTrue(calories.waitForExistence(timeout: 10), "Today totals never loaded")
        XCTAssertTrue(calories.label.contains("2,000") || calories.label.contains("2000"), calories.label)
        XCTAssertFalse(app.switches["Test sheet"].exists, "test sheet toggle is server-only")

        app.buttons["Log a meal"].tap()
        let field = app.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("one banana")
        app.buttons["Prepare"].tap()
        let unsupported = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'App Attest'")).firstMatch
        XCTAssertTrue(unsupported.waitForExistence(timeout: 10), "expected the App Attest message on the simulator")
    }

    /// Settings → the server screen, forgetting any saved connection first.
    @MainActor
    static func openServerSettings(_ app: XCUIApplication) {
        forgetServer(app)
        app.buttons["Settings"].tap()
        app.buttons["Connect your own server"].tap()
    }

    /// Leaves the app on Today with no server connected.
    @MainActor
    static func forgetServer(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 10))
        app.buttons["Settings"].tap()
        if app.buttons["Your server"].waitForExistence(timeout: 2) {
            app.buttons["Your server"].tap()
            app.buttons["Forget connection"].tap()
            app.buttons["BackButton"].tap()
        }
        app.buttons["Done"].tap()
    }

    /// Prepare → edit grams → log, against SHEETS_ID_TEST only (the toggle is
    /// switched on before logging), then confirm Today lists the item.
    @MainActor
    func testLogMealToTestSheet() throws {
        let env = ProcessInfo.processInfo.environment
        guard env["HC_API_URL"] != nil, env["HC_API_TOKEN"] != nil else {
            throw XCTSkip("HC_API_URL / HC_API_TOKEN not set")
        }
        // Runs the full setup first, including "Forget connection" from the
        // sheet: Today must stay usable after that root swap.
        try testConnectThenShowToday()
        let app = XCUIApplication()

        // The toggle sits below the day's items; with a real day logged it is
        // off-screen, and the list doesn't create rows until they scroll in.
        let testToggle = app.switches["Test sheet"]
        XCTAssertTrue(app.staticTexts["Calories"].firstMatch.waitForExistence(timeout: 10)
            || app.navigationBars["Today"].waitForExistence(timeout: 10))
        for _ in 0..<6 where !testToggle.exists || !testToggle.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(testToggle.waitForExistence(timeout: 5))
        // Tap the switch control itself (right edge), not the row's label.
        if testToggle.value as? String != "1" {
            testToggle.switches.firstMatch.tap()
        }
        let on = expectation(for: NSPredicate(format: "value == '1'"), evaluatedWith: testToggle)
        XCTAssertEqual(XCTWaiter.wait(for: [on], timeout: 5), .completed, "must log to the test sheet only")

        app.buttons["Log a meal"].tap()
        XCTAssertTrue(app.navigationBars["Log (test sheet)"].waitForExistence(timeout: 5))
        let field = app.textFields.firstMatch
        field.tap()
        field.typeText("one medium banana for a snack")
        app.buttons["Prepare"].tap()

        let amount = app.textFields.matching(NSPredicate(format: "label CONTAINS 'amount in g'")).firstMatch
        XCTAssertTrue(amount.waitForExistence(timeout: 90), "prepare never returned rows")
        amount.tap()
        amount.press(forDuration: 1.2)
        if app.menuItems["Select All"].waitForExistence(timeout: 2) { app.menuItems["Select All"].tap() }
        amount.typeText(XCUIKeyboardKey.delete.rawValue)
        amount.typeText("150")
        XCTAssertTrue(app.buttons["Reset"].waitForExistence(timeout: 5), "grams edit did not register")

        let review = XCTAttachment(screenshot: app.screenshot())
        review.name = "review"
        review.lifetime = .keepAlways
        add(review)
        app.buttons["Log it to the test sheet"].tap()
        XCTAssertTrue(app.navigationBars["Today"].waitForExistence(timeout: 90))
        let banana = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'banana'")).firstMatch
        XCTAssertTrue(banana.waitForExistence(timeout: 30), "logged item not on Today (test sheet)")
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }
}
