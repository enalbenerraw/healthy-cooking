# Household & dietary profile

Standing context for menu planning. Read this before any meal planning,
recipe development, or menu-content task in this repo — the constraints below
are non-negotiable, not suggestions. The planner CLI (`pnpm menu`,
[docs/menus.md](./menus.md)) targets Blane's solo biometric/calorie targets
only (`planner/src/targets.config.ts`); it does not yet encode household
composition or the framework below, so a human (or Claude Code) applies this
layer on top when planning lunches and dinners.

## Who this is for

Two-person household. Blane is the primary cook and the only fish eater. His
wife shares chicken and seafood dinners. Lunches are solo (Blane only).

## Dietary profile

### Proteins

| Protein | Shared | Solo |
|---|---|---|
| Chicken thighs (preferred cut) | Yes | Yes |
| Shrimp | Yes | Yes |
| Scallops | Yes | Yes |
| Salmon | No | Blane only |
| Cod | No | Blane only |
| Trout | No | Blane only |
| Savory pork sausage | Occasionally | Occasionally |
| All beans / lentils / chickpeas | Yes | Yes |
| Eggs | Yes | Yes |

### Dairy and alternatives

- Oat milk exclusively — no dairy milk
- Fine with cheese as an ingredient
- Nutritional yeast used as the healthier cheese alternative
- Fine with feta, parmesan as accents
- Exception: buttermilk is fine in baking and marinades (decided 2026-11-14)

### Spice ceiling

Jalapeños and banana peppers are the upper limit. Do not exceed.

### What to avoid

- Hotter chiles (serrano, habanero, etc.)
- Dairy milk in any form (buttermilk in baking and marinades is the exception)

## Standing pantry

Always stocked unless flagged otherwise:

- **Grains:** White rice, brown rice
- **Legumes:** All beans (black, white, cannellini, chickpeas, lentils — most
  varieties on hand)
- **Pantry staples:** Olive oil, broth (chicken and vegetable), soy sauce /
  tamari, canned tomatoes, standard spices
- **Fresh veg:** Well stocked across most categories; frequently roasts
  zucchini, peppers, onion, sweet potato
- **Other:** Nutritional yeast, eggs, assorted cheeses
- **Makes his own:** Vinaigrette dressings (house standard for salads and
  bowls)

### Restock watch items

- Arugula (tends to run out — flag in grocery lists)
- Sweet potato (add to roasting sheet by default)
- Fresh green beans (low-prep mid-week addition)

## Breakfast (fixed — do not plan these)

| Days | Meal |
|---|---|
| Weekdays (5) | Breakfast smoothie |
| Weekend (2) | Overnight oats |

Breakfast is a fixed routine. Menu planning covers **lunches and dinners
only**.

## Meal planning framework

### Planning unit: 5-day blocks

- **Lunches:** 5 meals, solo (Blane only), mix of salads and bowls
- **Dinners:** 5 meals, two people, shared plate with protein split where
  needed

### Default dinner protein split (5-day week)

- 2x chicken thigh-based
- 1x seafood (shrimp or scallops)
- 1x fish (Blane) / vegetarian (wife) — split plate from shared prep
- 1x vegetarian (both)

### Lunch format split

- Mix of salads and bowls
- Bias toward plant proteins: beans, lentils, chickpeas, eggs
- Vinaigrette always house-made

### Prep day structure

Two prep days per 5-day block. Target 1-2 hours active time total per day.

**Prep Day 1 (typically Sunday)**

- Cook brown rice batch (covers lunches Days 1-2, dinner Day 3)
- Cook white rice batch (dinners Days 1 and 4)
- Roast sheet pan: zucchini, peppers, onion, sweet potato
- Cook beans or chickpeas (or rinse canned)
- Marinate chicken thighs (two dinners worth)
- Make vinaigrette batch #1

**Prep Day 2 (typically mid-week, e.g. Wednesday)**

- Chop fresh salad bases (romaine, arugula, cucumber, tomato)
- Cook lentils or white beans for Days 4-5
- Make vinaigrette batch #2 (doubles for dinner use)

### Overlap rule

Lunches and dinners may share prep-day base ingredients (grains, roasted veg,
beans). Some overlap is intentional and desirable — maximize prep efficiency
without making meals feel repetitive.

## Applying this when planning

1. **Always reference the dietary profile first.** Protein assignments, spice
   limits, and the oat milk / nutritional yeast preferences are
   non-negotiable constraints, not suggestions.
2. **Respect the split-plate pattern.** Thursday-style dinners (fish for
   Blane, vegetarian for wife) should share a common prep base to minimize
   kitchen effort.
3. **Grocery lists** should flag arugula and sweet potato as regular restock
   items.
4. **Prep day tasks** should fit within 1-2 hours active time. Do not
   over-schedule a single prep day.
5. **Weekly plans** follow the 5-day block structure above. When generating a
   new week, carry forward the dinner protein split ratio unless instructed
   otherwise.
6. **Content for thedigitalwell.com** derived from meal plans should reflect
   the home cook voice — practical, time-aware, ingredient-efficient —
   consistent with the site's healthy cooking positioning.

---

Source of truth for this context is the Claude Context Hub (Notion); update
there first when dietary preferences or household context change, then sync
this file to match.
