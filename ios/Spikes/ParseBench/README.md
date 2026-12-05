# ParseBench

A spike that answers one question before the App Store build: can Apple's
on-device model (FoundationModels) replace Claude Haiku in the two places the
meal logger uses a model?

1. **Parse:** a dictated meal becomes items with quantity, unit, and grams.
2. **Pick:** the USDA entry for each item is chosen from the search results.

`run.mts` sends each logged meal through the tracker's real `prepareLog` twice:
once as shipped (Claude), once with `ParseBench` (Swift) answering both model
calls with the same prompts. The USDA search, the "none" retry, and the
nutrient math are shared, so the only difference is the model. Neither run
uses the pick cache. `score.py` compares both against the rows you confirmed.

Meal logs are personal health data, so they never enter this repo: the CSV
comes from `healthy-cooking-data`, and results are written there too.

## Run

Needs a Mac with Apple Intelligence enabled (macOS 26 or later).

```sh
(cd ios/Spikes/ParseBench && swift build -c release)
cd tracker && pnpm exec tsx ../ios/Spikes/ParseBench/run.mts \
  ../../healthy-cooking-data/log-backup/<week>.csv \
  ../../healthy-cooking-data/spikes/parsebench/results.json
python3 ../ios/Spikes/ParseBench/score.py ../../healthy-cooking-data/spikes/parsebench/results.json
```

`LIMIT=2` before `pnpm exec` runs only the first two meals.

## Pass bar (set before the first run)

| Measure | To pass |
|---|---|
| Meal calories within ±15% of what was logged | 80% of meals |
| Items found | 90% of items |
| Grams within ±20% | 80% of matched items |
| Same USDA food | 85% of matched items |
| Model time per meal | under 5 s |
