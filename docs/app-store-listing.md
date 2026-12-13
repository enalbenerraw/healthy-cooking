# App Store listing: Healthy Cooking 1.0

Paste-ready fields for App Store Connect (record "Healthy Cooking Log",
SKU `healthy-cooking-ios`). Character limits are Apple's; counts are given
where a field has one.

## App information

| Field | Value |
|---|---|
| Name (30) | Healthy Cooking Log |
| Subtitle (30) | Say a meal, get USDA nutrition |
| Primary category | Health & Fitness |
| Secondary category | Food & Drink |
| Content rights | Does not contain third-party content requiring rights (USDA data is public domain) |
| Age rating | 4+ (answer "None" to every question; no unrestricted web access) |
| Price | Free, no in-app purchases |
| Copyright | 2026 Blane Warrene |
| Support URL | https://thedigitalwell.com/support |
| Marketing URL | https://thedigitalwell.com |
| Privacy Policy URL | https://thedigitalwell.com/privacy |

## Version 1.0

**Promotional text (170):**

> Say or type what you ate. Every food is matched to USDA FoodData Central, shown to you, and logged on your iPhone once you confirm. No account, no ads, no tracking.

**Keywords (100):**

```
food log,calorie counter,macros,protein,nutrition,USDA,meal tracker,diet,voice,Siri
```

**Description (4,000):**

```
Log a meal by saying it. "Two eggs and toast for breakfast" becomes two items, each matched to USDA FoodData Central with its calories, protein, carbs, fat, and fiber. You see every match before anything is saved.

HOW IT WORKS
• Type or dictate a meal, or say "Log a meal in Healthy Cooking" to Siri.
• Check each item, its USDA match, and the grams. Adjust any amount and the nutrition follows.
• Tap Log it. Today shows your totals against your daily targets.

HONEST NUMBERS
• Nutrition comes only from USDA FoodData Central. If a food has no match, it is logged blank and flagged, never guessed.
• Daily targets start at the FDA Daily Values and are yours to change.

PRIVATE BY DESIGN
• Your log stays on your iPhone. No account, no ads, no analytics, no tracking.
• Only the meal you look up leaves the phone, to identify the foods, and it isn't stored.

FREE
• Six meal lookups per iPhone in any 24 hours. Logged meals never count against it.

OPEN SOURCE
The app and its service are open source at github.com/enalbenerraw/healthy-cooking. If you run your own copy of the service, you can connect the app to it in Settings.

Not medical advice. Set your targets with your doctor or a registered dietitian.
```

**What's New:** First release.

**Screenshots (6.9-inch, 1320 x 2868):** `1-today.png`, `2-review.png`
(from the simulator with real USDA lookups; see "Screenshots" below).

## App Review information

**Sign-in required:** No.

**Notes:**

```
No account is needed. Tap the + button, type "two eggs and toast for breakfast", tap Prepare, then Log it.

Meal lookups are verified with Apple App Attest, so they work on a physical iPhone, not the simulator. Each iPhone gets 6 lookups in any 24 hours; if review needs more, email blane@blanewarrene.com and the limit can be raised for the review period.

Settings > "Connect your own server" is optional, for people who run their own copy of the open-source service (github.com/enalbenerraw/healthy-cooking). The app is fully usable without it.

Siri: "Log a meal in Healthy Cooking".
```

**Contact:** Blane Warrene, blane@blanewarrene.com (add a phone number in App Store Connect).

## App Privacy ("nutrition label")

Tracking: **No.** Data linked to the user: **None.**

| Data type | Collected? | Purpose | Linked to user | Tracking |
|---|---|---|---|---|
| Other User Content (the meal text you look up) | Yes | App Functionality | No | No |
| Identifiers: Device ID (the App Attest key id) | Yes | App Functionality (fraud prevention) | No | No |
| Everything else (contact info, location, health records, usage data, diagnostics) | No | | | |

Why declare the first two: meal text passes to Anthropic, which may retain
API data for a limited period under its terms, and the App Attest key id is
stored by the gate. Neither is linked to a person. The meal log itself never
leaves the phone, so it is not "collected".

## Screenshots

Debug builds only: launch with `-demoMeals` (fills today's log) or
`-demoReview` (opens the review screen). The rows are real `/prepare`
output captured 2026-12-11 (`ios/HealthyCooking/App/DemoData.swift`).

```sh
S=<iPhone 18 Pro Max simulator UDID>
xcrun simctl status_bar $S override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
xcrun simctl launch --terminate-running-process $S com.thedigitalwell.HealthyCooking -demoMeals
xcrun simctl io $S screenshot 1-today.png
```
