---
title: ""
type: recipe
subtype: original          # original | adapted | found
published: false
date: 2026-05-28
tags: []
# source is required when subtype is "adapted" or "found":
# source:
#   author: ""
#   url: ""
#   license: ""
summary: ""

# meal_type is the default the tracker uses when you log this recipe.
# You can override it at the [y/n/edit] confirm step.
meal_type: breakfast        # breakfast | lunch | dinner | snack

# ingredients drives the tracker's --recipe path. Each entry produces
# one row in the food log with the EXACT grams you've supplied — no
# AI estimation. Keep ingredient names generic ("egg", "spinach") so
# the USDA search hits the canonical whole-food entry.
#
# IMPORTANT: this block is LOGGING DATA. It does NOT render on the
# website. The page shows the BODY below the closing `---`. So if you
# publish (published: true), restate the ingredients in plain prose in
# the body's "## Ingredients" section — otherwise the page is just a
# title. (For logging-only recipes, the body can stay empty.)
#
# qty + unit are for human readability in the sheet. grams is what
# actually scales the per-100g USDA nutrition data.
#
# Convention: grams represent ONE serving. `pnpm log:recipe <slug>`
# logs the recipe as a single meal — if you ate two servings, edit
# the rows at the [y/n/edit] confirm step.
ingredients:
  - name: ""                # e.g. "egg"
    qty: 0                  # e.g. 2
    unit: ""                # piece | slice | cup | tbsp | tsp | oz | g | ml | fl oz
    grams: 0                # exact grams for one serving of this ingredient
---

<!--
  BODY = what the website renders. Everything below this line is the page.
  The frontmatter `ingredients:` above is logging data and is NOT shown here,
  so restate the ingredients as readable prose under "## Ingredients".
  A published recipe with an empty body renders as just a title.
  (Logging-only recipes with published: false can leave this empty.)
-->

_One or two sentences on the dish — what it is and why you make it._

**Serves N. Active time: X min. Total time: Y min.**

## Ingredients

- <!-- e.g. "¼ cup rolled oats" — one line per ingredient, reader-friendly -->

## Method

1. <!-- the steps, in your own words -->

## Notes

- <!-- swaps, make-ahead, tips (optional) -->
