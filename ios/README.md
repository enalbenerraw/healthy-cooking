# Healthy Cooking iOS app

A personal SwiftUI client of the healthy-cooking API (`endpoint/`), shipped
through TestFlight only. `project.yml` is the source of truth; the
`.xcodeproj` is generated and gitignored.

## Build and test

```sh
cd ios
xcodegen generate
xcodebuild -project HealthyCooking.xcodeproj -scheme HealthyCooking \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro' \
  -derivedDataPath build CODE_SIGN_IDENTITY=- test
```

Keep `CODE_SIGN_IDENTITY=-` (ad-hoc signing). Building with
`CODE_SIGNING_ALLOWED=NO` strips entitlements, and every Keychain call then
fails with `-34018`, so the connection can't be saved.

The UI test (`HealthyCookingUITests`) enters the connection against the live
API and is skipped unless both of these are exported before `xcodebuild`:

```sh
export TEST_RUNNER_HC_API_URL=https://voice-log-<project-number>.us-central1.run.app
export TEST_RUNNER_HC_API_TOKEN=$(gcloud secrets versions access latest --secret=log-endpoint-token)
```

The token is typed into the simulator, so it appears in the `.xcresult`
under `build/`. That folder is gitignored; delete the result bundle after a
run.

## What's here

- `HealthyCooking/API/`: `Models.swift` mirrors the endpoint's JSON
  (snake_case on the wire), `APIClient.swift` adds the bearer token.
- `HealthyCooking/Storage/ConnectionStore.swift`: the API URL and token
  stored as one Keychain item.
- `HealthyCooking/Logging/RowEdit.swift`: the amount-edit math. Edits always
  scale from the row `/prepare` returned (grams for USDA rows, servings for
  recipe rows), qty and grams move together, and missing nutrients stay null.
- `HealthyCooking/Views/`: Connection setup, the Today screen (totals vs
  targets, items grouped by meal, test-sheet toggle), and Log (type or
  dictate, review and adjust, log once; `/commit` is never retried).

The log UI test writes a banana row to `SHEETS_ID_TEST` on every run, and only
after it confirms the test-sheet toggle is on. iOS shows "Save Password?"
after the token is entered; the test answers "Not Now".
