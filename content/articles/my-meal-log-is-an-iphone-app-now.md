---
title: My Meal Log Is an iPhone App Now, and It Stopped Guessing What I Ate
type: article
published: true
date: 2026-11-30
tags: [building-in-public, healthy-cooking, voice-logging, iphone, nutrition]
summary: I built a real iPhone app for my meal log. Siri logs a meal in one sentence, a widget shows the day on my home screen, and the nutrition matching stopped borrowing calories from the wrong food. It's in TestFlight now. The plan is to use it every day, fix what bugs me, and then take it to the App Store.
---

My meal log is a real iPhone app now. I say "Log a meal in Healthy Cooking," tell Siri what I ate, hear the calories and protein read back, and say yes. A widget on my home screen shows where the day stands. It's installed on my phone through TestFlight, Apple's channel for test builds, with exactly one tester: me. The plan from here is simple: use it every day through the winter, fix whatever annoys me, and then take it to the App Store.

## Why build an app when the browser version worked?

The browser version did work. I could [log a meal by voice][1] from the iPhone, and the pages at /app showed the day's totals. The trouble was me. Logging lapsed over the summer, because every log meant opening a browser, finding the page, and typing or dictating. Each step was small. Together they were enough to skip.

The fix was fewer steps, and the steps I wanted only exist in a native app:

- **Siri** can run an app's action by voice, with no screen at all.
- **Widgets** put the day's numbers on the home screen and the Lock Screen, so I see them without opening anything.
- **The phone's own Keychain** holds my connection details safely, shared between the app and its widget.

So I built it in Apple's own tools, SwiftUI, and kept everything else the same. The app talks to the same service the browser version uses, and meals still land in the same Google Sheet.

## What does it do today?

Four things, all of which I use daily:

1. **Today.** Calories, protein, carbs, fat, and fiber against my targets, with each item grouped under its meal.
2. **Log.** Type or dictate a meal, review every item before anything is saved, adjust an amount if the guess was off, and log once.
3. **Siri.** "Log a meal in Healthy Cooking." Siri asks what I ate, reads back the items and the totals, and logs only after I confirm.
4. **Widgets.** Small and medium home screen sizes plus two for the Lock Screen. They refresh on their own and update right after a log.

The review screen does one quietly important thing. Under each item it shows which nutrition entry it matched, so I can see that "potato salad" became "Potato salad, home-prepared" before I save it. When the matched name doesn't line up with what I said, it turns orange.

## What went wrong the first week?

Two things, and both were instructive.

First, Siri. It read back my meal perfectly, then said "we've had a problem, please try again." The meal had actually logged. The app was waiting to fetch the updated day totals after saving, and that extra wait pushed past how long Siri will sit on an answer. Now the app fetches the totals while I'm still confirming, and saving is the last thing it does.

Second, and more important, the numbers. That orange highlight earned its keep on day one.

## Why did potato salad count as coleslaw dressing?

All my nutrition comes from the USDA's FoodData Central, the government's public food database. I never let an AI make up calories, and that rule hasn't changed. But a database search returns a list, and something has to pick the right entry from it. Mine used to pick by counting shared words, and words lie. "Potato salad" shared "salad" with "Salad dressing, coleslaw," which won.

**By the numbers, one lunch:**

- **Logged as coleslaw dressing:** 424 calories
- **Actual potato salad:** 150 calories
- **That day's total:** 1,091 calories reported, 817 real

Now a small, fast AI model (Anthropic's Claude Haiku) reads the USDA's list and picks the entry that's the same food. It can only choose from that list or answer "none of these," so it still can't invent a number. "None of these" is a real answer: tomato aspic isn't in the USDA's database, so it logs as unknown instead of borrowing the calories of fresh tomatoes. I'd rather see a gap than a wrong number.

I ran every food I've ever logged or cooked, 314 of them, through the new matching and checked the picks by hand. It fixed potato salad, mayonnaise, spinach, salmon, soy sauce, cherry tomatoes, and Gruyère, and I couldn't find a single food it made worse.

Two follow-ups came straight out of using it:

- **Whole milk kept missing.** The USDA's search buried it under 25 cheeses and yogurts "made with whole milk." When the first search comes up empty, the app now searches again by the USDA's own name for the food ("Milk, whole"), which finds it first.
- **Rice was three times too high.** I eat rice cooked, but the match was dry rice. A cup of cooked brown rice logged at 581 calories instead of 194. Grains, pasta, oats, beans, meat, and fish now match the cooked entry when I log a meal, and stay raw in recipes, where ingredient amounts are measured raw.

Each new food costs about a tenth of a cent to match, once. After that the answer is remembered.

## What has to be true before it goes in the App Store?

TestFlight is the right place for this today. Before it's ready for anyone else, five things have to be true, roughly in this order:

1. **I use it every day for a month without fixing a log by hand.** If I'm still opening the spreadsheet to correct a row, it isn't done. One known issue already: a dish like "spaghetti with marinara" sometimes logs as the dish and its parts, which counts it twice.
2. **It works for someone who isn't me.** Today it writes to my own Google Sheet with my own key. A public app needs real accounts and a private log for each person. This is the biggest piece of work on the list.
3. **It treats food logs like the health data they are.** That means a plain-language privacy policy, a way to export your log, and a way to delete your account and everything in it.
4. **It stays cheap to run.** The AI steps cost about a tenth of a cent per meal and per new food. That's fine for one person and needs a real budget for many.
5. **It passes Apple's review.** Apple turns away apps that are just a website in a wrapper. Siri and the widgets are a big part of why this one isn't, and the review will tell me if that's enough.

Items 1 and 2 decide the timeline. Item 1 is a month of breakfasts. Item 2 is real engineering.

## Where this is heading

The theme hasn't changed since I started: make it quiet and trustworthy enough that I reach for it without thinking. A sentence to Siri instead of a browser tab. A home screen that shows the day without asking. Numbers I don't have to second-guess. I'm logging every meal again, and that's the real test.

I'll write up what a month of daily use teaches me, and what it takes to get from one tester to the App Store. If that's your thing, [subscribe][2]. Roughly weekly, no filler.

[1]:	/articles/knows-my-recipes-by-name
[2]:	https://blanewarrene.substack.com/subscribe
Publish