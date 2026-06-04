---
title: ""                  # e.g. "Week of June 8 — Salmon, Lentils & Tofu"
type: menu
published: false           # true ships to the public /menus section
date: 2026-06-08           # publish date (usually the week_start)
week_start: 2026-06-08     # Monday of the menu week (UTC date)

# The key-ingredient focus you named for the week. At least one required.
focus_ingredients: [salmon, lentils, kale, tofu]

tags: []

summary: ""                # one-line description for the index + meta tags

# Daily nutrition targets used to judge the week. DERIVED FROM YOUR STATS
# (Mifflin–St Jeor for kcal + USDA DRI for macros/fiber) — see docs/menus.md.
# Never invent these; the planner CLI computes them. Optional: omit to render
# the menu without a target comparison.
targets:
  kcal: 0
  protein_g: 0
  carbs_g: 0
  fat_g: 0
  fiber_g: 0

# The week's meals, grouped by day. Each meal is EITHER:
#   - a library recipe:  set `recipe:` to its slug (e.g. original/breakfastsmoothie)
#     — the page links to /recipes/<slug> and you can pull exact per-serving grams; OR
#   - a discovered dish:  set `source:` to the external URL — the page links out.
# Nutrition fields are per-serving totals (FDC-derived). Use null for an FDC
# miss; never fabricate. They render per meal and sum into the day total.
days:
  - label: Monday
    meals:
      - meal_type: breakfast
        title: ""
        recipe: ""         # e.g. original/breakfastsmoothie
        kcal: null
        protein_g: null
        carbs_g: null
        fat_g: null
        fiber_g: null
      - meal_type: dinner
        title: ""
        source: ""         # e.g. https://www.seriouseats.com/...
        kcal: null
        protein_g: null
        carbs_g: null
        fat_g: null
        fiber_g: null

# Optional: slug of the article you write about the week afterward.
# article: my-salmon-week-writeup
---

<!--
  This is your prose intro to the week — why this focus, what you're trying,
  any constraints. The structured `days` above render as the menu itself; this
  body is the headnote. Keep it yours.
-->

A few lines about this week's menu — the focus ingredients, what you're aiming
for nutritionally, and anything you'll be watching.
