---
title: Why I Built My Own Healthy-Cooking System
type: article
published: true
date: 2026-05-22
tags: [launch, healthy-cooking, building-in-public, voice-logging]
summary: A voice-driven meal logger, a markdown content store, and a system that gets out of the way. Built in 5 hours; runs at $0.06/month.
---

![Gluten-free homemade fettucine with shrimp in extra-virgin olive oil, plated on a deep red ceramic dish with chives, parmesan, and red pepper flakes](/images/articles/gf-fettucine-shrimp.png)

*Gluten-free homemade fettucine with shrimp in extra-virgin olive oil — and the first meal logged by my new voice-driven food tracker.*

This dish was in my food log before I sat down to eat it. I logged it by talking.

I'm Blane. I cook a lot — mostly seafood and chicken, lots of vegetables, the occasional adapted recipe from someone better at this than me. The cooking itself is great. What hasn't been great is *everything around* it: the writing, the recipes, the research, the daily meal data. Until this week, all four of those lived in different places. Notes app. Browser bookmarks. Drive. My head. Nothing connected.

So I built one repo that fixes all of it.

## The problem

I wanted a system that:

- **Stops fragmenting my content.** Articles I write, recipes I love, research I gather — all in one source of truth, not four.
- **Removes the friction from daily logging.** Existing food-tracking apps are slow and error-prone for macros. Entering a real meal accurately takes more effort than the insight is worth.
- **Lets me publish selectively.** Most of what I write should stay private. Some pieces deserve a public URL. There's no clean way to do that today without copy-paste.

## What I built

A single private repo doing four things, three of them working today:

1. **A content store** — articles, research, and recipes as markdown with strict frontmatter. Bad frontmatter fails the build, so the structure stays clean by force.
2. **A voice-driven meal logger** (the thing that captured the fettucine above). Speak a meal → structured row in Google Sheets, enriched with USDA FoodData Central nutrition data. Currently working end-to-end on macOS.
3. **A public static site** (built, not yet deployed). Filters to `published: true` only. Same markdown files as the content store. No copy-paste.
4. **An ingredient-driven recipe discoverer** (planned). Will query my ten favorite cooking sites by ingredients and protein preference, then write candidate adaptations into the repo as drafts.

The meal logger is the part I'm most excited about. The pipeline:

```
mic → whisper.cpp (local) → Claude Haiku → USDA FDC → [y/n/edit] → Google Sheets
```

Speech never leaves the device. Only the parsed text goes to Claude for structuring. Nutrition comes from the USDA, which I trust as authoritative — and I never let the model invent values when the lookup misses. Every row passes through my eyes before it lands in the sheet.

## What it cost

**~5 hours** from empty directory to a working voice → sheet pipeline. **$0.06 per month** at sixty meals (Claude Haiku parsing; free tiers cover everything else).

No long-lived API keys touch the filesystem. Secrets live in macOS Keychain. Google auth uses short-lived impersonated tokens instead of a downloaded service-account key — the kind of detail that doesn't matter until the day someone steals your laptop.

I'm telling you the cost because I think people overestimate what building your own tools takes. This system replaces three apps for me, and it cost less than a cup of coffee to set up.

## Why this is durable

The pieces don't depend on each other. Markdown files in git aren't trapped by my site generator — they'll work with any future one, any AI tool, any editor. The food log is in Google Sheets today, but the row schema is a TypeScript type, so tomorrow it could be Notion, SQLite, or Postgres without rewriting the capture path. The tracker, the site, and the recipe discoverer can all evolve at different rates without breaking each other.

That separation is the part I'd defend if anyone asked.

## Why I'm writing here

I'm going to write about this project as it evolves — the building, the cooking, what surprises me, what fails. Some posts will be technical. Some will be recipes (the next one is the fettucine above). Most will be both.

If that sounds interesting, [subscribe](https://blanewarrene.substack.com/subscribe). Roughly weekly. No filler.
