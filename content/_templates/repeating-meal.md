---
title: ""
type: recipe
subtype: original
published: false
date: 2026-05-23
tags: []
summary: ""

# meal_type is the default the tracker uses when you log this recipe.
# You can override it at log time via the [y/n/edit] step.
meal_type: breakfast        # breakfast | lunch | dinner | snack

# ingredients drives the tracker's --recipe path. Each entry produces
# one row in the food log with the EXACT grams you've supplied — no
# AI estimation. Keep ingredient names generic ("egg", "spinach") so
# the USDA search hits the canonical whole-food entry.
#
# qty + unit are for human readability in the sheet. grams is what
# actually scales the per-100g USDA nutrition data.
ingredients:
  - name: ""                # e.g. "egg"
    qty: 0                  # e.g. 2
    unit: ""                # piece | slice | cup | tbsp | tsp | oz | g | ml | fl oz
    grams: 0                # exact total grams for this row (qty × per-unit weight)
---

**Serves N.**

## Method

(Optional — for your own reference when you open this file later.
The tracker doesn't read anything below the frontmatter.)

1.

## Notes

-
