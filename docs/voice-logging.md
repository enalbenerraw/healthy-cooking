# Voice meal logging

How to dictate a meal at the terminal and land it as a nutrition-enriched row
in your Google Sheet. The voice path runs on-device (whisper.cpp); only the
meal parsing (Claude Haiku) and nutrition lookup (USDA FDC) leave your laptop.

## One-time setup

You only have to do these once per machine.

1. **Install `sox`** (the mic recorder).
   ```sh
   brew install sox
   ```
2. **Store secrets in Keychain** — Anthropic, USDA FDC, and (optionally)
   the Google Sheets service-account JSON.
   ```sh
   bash scripts/setup-secrets.sh
   ```
3. **Build whisper.cpp + download the model** (~140 MB).
   ```sh
   bash scripts/setup-whisper.sh
   ```
4. **Pick a Google Sheets auth path** — see
   [docs/google-sheets-setup.md](./google-sheets-setup.md). The cleanest
   option is impersonation via `gcloud` (no long-lived key on disk).
5. **Add the sheet IDs to `.env`** at the repo root:
   ```env
   SHEETS_ID=<your-live-sheet-id>
   SHEETS_ID_TEST=<your-scratch-sheet-id>   # optional but recommended
   SHEETS_TAB=Log                           # optional; defaults to first tab
   ```

The first time you record, macOS will prompt to grant your terminal mic
access. Approve it once and you're set.

## The default voice flow

From the repo root:

```sh
pnpm log
```

What happens, in order:

1. **🎤 Record.** You'll see `Speak your meal. Press any key to stop`. Talk
   like a human — *"two scrambled eggs, a slice of whole-wheat toast with
   a teaspoon of butter, and a small banana for breakfast"*. Press any key
   when you're done. Ctrl+C cancels without writing anything.
2. **🎯 Transcribe.** whisper.cpp runs locally against the WAV file in
   `tracker/.cache/`. The transcript is printed back so you can sanity-check.
3. **🤖 Parse.** Claude Haiku turns the transcript into structured items
   (`name`, `qty`, `unit`, estimated `grams`) and tags a `meal_type`
   (`breakfast` / `lunch` / `dinner` / `snack`).
4. **🍎 Look up nutrition.** Each item is queried against USDA FoodData
   Central. Hits print the FDC id, description, and per-row macros. Misses
   print a warning — the row will have `null` nutrients rather than guesses.
5. **Confirm `[y/n/edit]`.** You see every row before anything is written.
   - `y` — append to the live sheet.
   - `n` — discard. Nothing is written.
   - `edit` (or `e`) — opens the rows as JSON in `$EDITOR`. Save and close
     to come back to the prompt.
6. **✅ Write.** Rows are appended to `SHEETS_ID`. You get back the
   spreadsheet id, tab name, and row count.

## Variants worth knowing

| Command | What it does |
|---|---|
| `pnpm log` | Voice → live sheet. The default. |
| `pnpm log --test` | Same flow, but writes to `SHEETS_ID_TEST`. Use this when you're trying something out. |
| `pnpm log --dry-run` | Parse + look up nutrition, print the would-write rows, **never touch Sheets**. Great for "does whisper hear me OK?" checks. |
| `pnpm log --text "a banana and black coffee"` | Skip the mic + whisper entirely. The string becomes the transcript. Handy on a noisy day or when you already typed it in Notes. |
| `pnpm log:recipe <slug>` | Load `content/recipes/original/<slug>.md` and log its `ingredients` frontmatter with **exact grams** (no AI estimation). Use this for repeating meals where you measured once. |
| `pnpm log --date 2026-06-03 --text "..."` | Backdate a missed meal to that day instead of now. The entry is anchored at **noon local** so it buckets onto the right calendar day in `--today` and the summaries. Must be today or earlier; combines with any input or write mode. |
| `pnpm log --yes` | Skip the confirmation loop. Combine with care — typically only with `--text` or `--recipe` where you trust the input. |
| `pnpm log --help` | The same flag list, from the CLI itself. |

`--dry-run` and `--test` are mutually exclusive. So are `--text` and
`--recipe`. `--date` can't be combined with the read-only `--today` /
`--backup` modes.

**Catching up on missed days.** If you forget to log for a day or two, add
`--date <YYYY-MM-DD>` to any normal logging command and the row lands on
that day. Run it once per meal you missed — `meal_type` (breakfast/lunch/
dinner) still comes from what you say; `--date` only sets the day.

For meals you eat constantly, save them as recipe files and log them by
slug instead of dictating — see
[docs/recipe-logging.md](./recipe-logging.md).

## Mentioning a saved recipe out loud

You don't have to switch to `--recipe` to log a recipe you've saved. Just
**name it in normal speech** and the logger recognizes it:

> "I had my lemon herb chicken and an apple for dinner."

The parser is shown your recipe library, so "my lemon herb chicken" is
matched to that recipe and logged as **one line carrying the recipe's own
computed nutrition** (summed from its ingredients, no AI guessing), while the
apple is looked up normally. Say "two servings of …" and the recipe's
nutrition scales ×2.

```
   lemon herb chicken … → 📖 recipe "lemon-herb-chicken-…" × 1 serving (547 kcal)
   apple                → fdc:171689 "Apples, raw, without skin"
```

This is the conversational counterpart to `pnpm log:recipe <slug>`: the flag
is exact and explicit (and breaks the recipe into per-ingredient rows); saying
the name is hands-free and mixes with whatever else you ate. If a name doesn't
match a saved recipe, it's just logged as an ordinary food — nothing breaks.
To see a recipe's per-serving macros without logging, use
`pnpm log:recipe <slug> --nutrition`.

## A typical session

```text
$ pnpm log
🎤 Speak your meal. Press any key to stop (Ctrl+C to cancel)...
🎯 Transcribing...
   "Two scrambled eggs, one slice of whole wheat toast with a teaspoon of butter, and a small banana for breakfast."
🤖 Parsing into structured items...
   meal_type: breakfast
     - 2 large scrambled eggs (≈100g)
     - 1 slice whole wheat toast (≈28g)
     - 1 tsp butter (≈5g)
     - 1 small banana (≈90g)
🍎 Looking up nutrition (USDA FoodData Central)...
   scrambled eggs              → fdc:323697 "Egg, whole, cooked, scrambled" [foundation]
      kcal:166  P:11.1g  C:1.6g  F:12.2g
   whole wheat toast           → fdc:325871 "Bread, whole-wheat, toasted" [foundation]
      kcal:71   P:3.9g   C:13.0g F:1.1g
   butter                      → fdc:173410 "Butter, salted" [sr_legacy]
      kcal:36   P:0.04g  C:0.003g F:4.1g
   small banana                → fdc:173944 "Bananas, raw" [sr_legacy]
      kcal:80   P:0.98g  C:20.5g  F:0.3g

Review 4 row(s) to log to LIVE sheet:
   {"timestamp":"2026-05-23T13:42:11.094Z","meal_type":"breakfast", ...}
   ...
Log to LIVE sheet? [y/n/edit] y
✅ Logged 4 row(s) to LIVE sheet (1AbC...XyZ, tab "Log").
```

## Tips for clean transcripts

- **Speak in one breath per meal.** whisper.cpp handles full sentences
  better than a stream of fragments.
- **Name foods explicitly.** *"a slice of whole wheat toast"* beats
  *"toast"* — both for whisper and for the FDC lookup.
- **Give a portion cue when it matters.** *"a small banana"*, *"two
  tablespoons of peanut butter"*, *"a 6-ounce salmon fillet"*. The parser
  will use those to set `qty` / `unit` and pick a grams estimate.
- **Don't worry about the meal label.** *"...for breakfast"* (or lunch /
  dinner / snack) at the end is enough; if you skip it, the parser infers
  from the time of day and the items.
- **Trust the FDC misses.** If something doesn't match, the row is written
  with `null` macros rather than fabricated ones — fix it later in the
  sheet, or use `edit` at the confirm prompt to swap the item name to
  something FDC indexes.

## Troubleshooting

- **`sox is not installed`** — `brew install sox`. macOS doesn't ship it.
- **`whisper.cpp not built`** — re-run `bash scripts/setup-whisper.sh`.
- **`Recording failed.`** with size 0 — usually the terminal hasn't been
  granted microphone access. Open System Settings → Privacy & Security →
  Microphone and enable your terminal (Terminal, iTerm, Ghostty, etc.),
  then retry.
- **`stdin is not a TTY`** — you're inside something that wraps stdio
  (a non-interactive shell, certain pnpm wrappers). Either run
  `tsx tracker/src/cli.ts` directly, or use `--text "..."`.
- **`Could not load the default credentials`** — Google Sheets auth isn't
  set up yet. See [docs/google-sheets-setup.md](./google-sheets-setup.md).
- **Whisper heard the wrong thing** — use `edit` at the `[y/n/edit]`
  prompt to fix items in place before writing, or `n` to discard and try
  again. The original transcript is preserved in the `raw_transcript`
  column either way.

## Privacy notes

- The mic clip lives at `tracker/.cache/clip-<timestamp>.wav` on your
  laptop and is not uploaded anywhere. Delete the cache directory
  whenever you want — it's regenerated on the next run.
- Transcription is fully local (whisper.cpp).
- The **transcript text** is sent to Anthropic for parsing and to USDA
  FDC for the food-name search. The audio is not.
- The **row** (item, grams, macros, raw transcript) is what lands in your
  Google Sheet.
