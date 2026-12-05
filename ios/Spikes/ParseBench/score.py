"""Score run.mts results against the rows you confirmed. Prints a markdown report.

    python3 ios/Spikes/ParseBench/score.py ../healthy-cooking-data/spikes/parsebench/results.json

Pass bar (set before the run): meal kcal within 15% for 80% of meals; 90% of
items found; grams within 20% for 80% of matched items; same USDA food for 85%
of matched items; under 5 s per meal on the model.
"""
import json
import re
import statistics
import sys

UNIT_WORDS = {
    "slice", "slices", "piece", "pieces", "cup", "cups", "tbsp", "tsp", "oz", "ounce", "ounces",
    "of", "a", "an", "the", "g", "gram", "grams", "ml", "my", "and", "with", "half",
}


def tokens(name):
    words = re.findall(r"[a-z]+", name.lower())
    return {w.rstrip("s") for w in words if w not in UNIT_WORDS}


def similarity(a, b):
    ta, tb = tokens(a), tokens(b)
    return len(ta & tb) / len(ta | tb) if ta and tb else 0.0


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def match(truth, pred):
    """Greedy best-name pairing; pairs below 0.34 similarity don't count."""
    pairs, used = [], set()
    scored = sorted(
        ((similarity(t["item"], p["item"]), i, j) for i, t in enumerate(truth) for j, p in enumerate(pred)),
        reverse=True,
    )
    taken_t = set()
    for s, i, j in scored:
        if s < 0.34 or i in taken_t or j in used:
            continue
        taken_t.add(i)
        used.add(j)
        pairs.append((truth[i], pred[j]))
    return pairs, len(pred) - len(used)


def score(meals, model):
    kcal_ok = kcal_n = found = truth_items = extras = 0
    grams_ok = fdc_ok = fdc_n = matched = 0
    worst, errors, ms = [], 0, []
    for m in meals:
        run = m[model]
        ms.append(run["ms"])
        if "error" in run:
            errors += 1
            continue
        truth, pred = m["truth"], run["rows"]
        pairs, extra = match(truth, pred)
        truth_items += len(truth)
        found += len(pairs)
        extras += extra
        for t, p in pairs:
            matched += 1
            tg, pg = num(t["grams"]), num(p["grams"])
            if tg and pg and abs(pg - tg) / tg <= 0.20:
                grams_ok += 1
            if t["fdc_id"]:
                fdc_n += 1
                fdc_ok += str(p["fdc_id"]) == t["fdc_id"]
        t_kcal = sum(num(r["kcal"]) or 0 for r in truth)
        p_kcal = sum(p["kcal"] or 0 for p in pred)
        if t_kcal > 0:
            kcal_n += 1
            err = (p_kcal - t_kcal) / t_kcal
            kcal_ok += abs(err) <= 0.15
            worst.append((abs(err), err, t_kcal, p_kcal, m["transcript"], truth, pred))
    worst.sort(key=lambda w: w[0], reverse=True)
    pct = lambda a, b: 100 * a / b if b else 0
    return {
        "kcal": pct(kcal_ok, kcal_n), "kcal_n": kcal_n,
        "found": pct(found, truth_items), "extras": extras,
        "grams": pct(grams_ok, matched), "fdc": pct(fdc_ok, fdc_n),
        "median_ms": statistics.median(ms), "errors": errors, "worst": worst,
    }


def main(path):
    data = json.load(open(path))
    meals = data["meals"]
    other = sys.argv[2] if len(sys.argv) > 2 else "apple"
    c, a = score(meals, "claude"), score(meals, other)
    agree = n_agree = 0
    for m in meals:
        if "error" in m["claude"] or "error" in m[other]:
            continue
        cl = [dict(r, item=r["item"]) for r in m["claude"]["rows"]]
        pairs, _ = match(cl, m[other]["rows"])
        for cr, ar in pairs:
            if cr["fdc_id"] is not None or ar["fdc_id"] is not None:
                n_agree += 1
                agree += cr["fdc_id"] == ar["fdc_id"]
    apple_parse = [x["ms"] for x in data["appleMs"] if x["op"] in ("parse", "parse2")]
    apple_select = [x["ms"] for x in data["appleMs"] if x["op"] == "select"]

    def row(label, key, bar, fmt="{:.0f}%"):
        verdict = "pass" if (a[key] >= bar if key != "median_ms" else a[key] <= bar) else "FAIL"
        print(f"| {label} | {fmt.format(c[key])} | {fmt.format(a[key])} | {verdict} |")

    print(f"## ParseBench: {len(meals)} meals\n")
    print("| Measure | Claude Haiku | Apple on-device | Apple vs bar |")
    print("|---|---|---|---|")
    row("Meal kcal within 15% (bar 80%)", "kcal", 80)
    row("Items found (bar 90%)", "found", 90)
    row("Grams within 20% (bar 80%)", "grams", 80)
    row("Same USDA food as logged (bar 85%; logged picks predate current selector)", "fdc", 85)
    print(f"| Same USDA food as today's Claude, same item | | {100*agree/max(n_agree,1):.0f}% ({agree}/{n_agree}) | |")
    print(f"| Extra items invented | {c['extras']} | {a['extras']} | |")
    print(f"| Errors | {c['errors']} | {a['errors']} | |")
    print(f"| Median wall time per meal, incl. USDA | {c['median_ms']/1000:.1f} s | {a['median_ms']/1000:.1f} s | |")
    print(f"\nApple model time: parse median {statistics.median(apple_parse)/1000:.1f} s, "
          f"select median {statistics.median(apple_select)/1000:.1f} s over {len(apple_select)} picks.\n")
    for model, s in ((other, a), ("Claude", c)):
        print(f"### {model}: five worst meals by calorie error\n")
        for _, err, tk, pk, transcript, truth, pred in s["worst"][:5]:
            print(f"- **{err:+.0%}** ({pk:.0f} vs {tk:.0f} kcal): \"{transcript[:110]}\"")
            print(f"  - logged: {', '.join(f'{t['item']} {num(t['grams']) or 0:.0f}g' for t in truth)}")
            print(f"  - {model.lower()}: {', '.join(f'{p['item']} {p['grams']:.0f}g' for p in pred)}")
        print()


if __name__ == "__main__":
    main(sys.argv[1])
