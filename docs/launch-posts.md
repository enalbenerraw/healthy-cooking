# Launch posts — social copy

Companion content for the launch article (*Why I Built My Own Healthy-Cooking System*).
One post per platform, tailored to that platform's culture. All link back to
the Substack publication.

**Substack URL:** https://blanewarrene.substack.com/
**Image (everywhere with a visual):** `site/public/images/articles/gf-fettucine-shrimp.png`

> Once the Substack post is published, replace `https://blanewarrene.substack.com/`
> with the specific article URL (Substack auto-generates a slug like
> `/p/why-i-built-my-own-healthy-cooking-system`). Substack's
> publication-homepage URL works as a fallback if you post socials before
> the article goes live.

---

## LinkedIn

**Tone:** professional / lesson-framed. ~120 words. Strong opening hook;
short bullets; three takeaways; light CTA. Attach the photo.

```
I logged a meal by talking last night. It was in my food log before I sat down to eat.

Spent ~5 hours this week building a personal healthy-cooking system:

→ Voice → meal → Google Sheet (with USDA FoodData Central nutrition data)
→ Markdown content store with strict frontmatter, validated at build
→ Static site that filters to a published flag — no copy-paste between the two

Three things I learned:

1. Building was faster than evaluating off-the-shelf options.
2. The full system runs at ~$0.06/month at 60 meals.
3. The hardest design call wasn't about AI — it was using gcloud impersonation
   for Google Sheets instead of a long-lived service-account key.

Writing about this as it evolves — building, cooking, mistakes, recipes.
First post is up: https://blanewarrene.substack.com/

#BuildInPublic #HealthyEating #SoftwareEngineering #AI
```

---

## X (Twitter / formerly)

**Two variants — pick one.** Both attach the photo.

### Variant A — single tweet (lower friction, higher repost odds)

```
i logged a meal by talking last night

it was in my food log before i sat down to eat

5 hours of build time, $0.06/month to run

speak a meal → claude parses it → USDA looks up nutrition → row in a google sheet

first post is up:
https://blanewarrene.substack.com/
```

### Variant B — thread (higher engagement, more work)

```
1/ i logged a meal by talking last night. it was in my food log before i sat down to eat.

5 hours of build time. $0.06/month to run.

thread on what i built and why 👇

[attach photo of fettucine]
```

```
2/ the problem: my cooking life lived in 4 places

- articles in notes app
- recipes in browser bookmarks
- research in drive
- meals in my head

nothing connected. things got lost.

so i built one repo that fixes all of it.
```

```
3/ the meal logger is the part i'm most excited about:

mic → whisper.cpp (local) → claude haiku → USDA FDC → confirm → google sheet

speech never leaves the device. only structured text goes to claude. USDA is the only nutrition source — i never let the model invent values when the lookup misses.
```

```
4/ what it took:

→ ~5 hours from empty directory to working pipeline
→ $0.06/month at 60 meals (haiku parsing; everything else free-tier)
→ no long-lived API keys on disk (keychain + short-lived gcloud impersonation)
```

```
5/ writing about this as it evolves — the building, the cooking, mistakes, recipes.

first post just went up on substack:
https://blanewarrene.substack.com/

next post is the recipe for the fettucine above.
```

---

## Facebook

**Tone:** warmer, personal-network voice. ~90 words. Attach the photo.

```
Spent this week building something I've wanted for years: a personal healthy-cooking system.

The new piece is a meal logger I built that I just talk to. "I had homemade fettucine with shrimp," and it lands in a Google Sheet with USDA nutrition data, all in about 30 seconds. The whole system replaces three apps for me and runs for about six cents a month.

Wrote the first post about it — including the photo of last night's dinner:

https://blanewarrene.substack.com/
```

---

## Instagram

**Tone:** photo-first, ~90 words, more hashtags. The photo is the focus;
caption sets context and points to bio link.

```
Gluten-free homemade fettucine with shrimp in extra-virgin olive oil 🍤

This was the first meal logged by my new voice-driven food tracker — speak a meal, it lands in a Google Sheet with USDA nutrition data, all in about 30 seconds.

Built the whole system this week (~5 hours, $0.06/month to run) and started writing about it. Cooking, building, the occasional mistake.

Link in bio.

#homemade #glutenfree #healthycooking #shrimp #pasta #buildinpublic #cookingathome #foodtracking #healthyeating #realfood
```

> Instagram doesn't allow links in captions. Update your IG profile's bio
> link to point at `https://blanewarrene.substack.com/` (or the specific
> article URL once published) before posting.

---

## Posting order

Suggested sequence for maximum reach:

1. **Publish the Substack article first.** Copy the body of `content/articles/welcome.md`
   into Substack's editor; upload the fettucine photo as the hero. Capture
   the published article URL.
2. **Update the social posts** above with the specific article URL (replace
   the publication-homepage URL).
3. **Post in this order, roughly 30–60 minutes apart:**
   - Substack → triggers email to existing subscribers
   - LinkedIn → professional network sees it during business hours
   - X / Twitter → fast feed; benefits from being earliest
   - Facebook → warmer audience; often shares on
   - Instagram → set bio link first, then post photo

Re-share each ~3 days later with a different angle (a quote, a stat, a
behind-the-scenes detail) if engagement is light on the first pass.
