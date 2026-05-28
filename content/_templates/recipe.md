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

**Serves N. Active time: X min. Total time: Y min.**

## Ingredients

-

## Method

1.

## Notes

-
