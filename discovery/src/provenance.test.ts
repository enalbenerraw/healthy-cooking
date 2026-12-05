import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  checkOne,
  extractCheckableProse,
  formatRunResult,
  listSourced,
  looksUnedited,
  runProvenanceCheck,
  type ProvenanceCandidate,
} from './provenance.js';

test('extractCheckableProse (adapted) returns text after ## Notes', () => {
  const body = [
    'Adapted from example.com, normalized 2026-01-01.',
    '',
    '## Ingredients (as imported)',
    '',
    '- 1 cup flour',
    '',
    '## Notes',
    '',
    'This is my own take on it.',
  ].join('\n');
  assert.equal(extractCheckableProse('adapted', body), 'This is my own take on it.');
});

test('extractCheckableProse (adapted) returns null when ## Notes is missing', () => {
  const body = '## Ingredients (as imported)\n\n- 1 cup flour\n';
  assert.equal(extractCheckableProse('adapted', body), null);
});

test('extractCheckableProse (found) strips single- and multi-line HTML comments', () => {
  const body = [
    'This is my go-to weeknight dinner.',
    '',
    '<!-- Do NOT paste the source\'s instructions or headnote here. The page',
    'links out for the full method. -->',
    '',
    'I always double the garlic.',
    '<!-- a user note to self -->',
  ].join('\n');
  const result = extractCheckableProse('found', body);
  assert.match(result!, /This is my go-to weeknight dinner\./);
  assert.match(result!, /I always double the garlic\./);
  assert.doesNotMatch(result!, /Do NOT paste/);
  assert.doesNotMatch(result!, /a user note to self/);
});

test('looksUnedited detects the adapted placeholder', () => {
  const placeholder =
    '_Add your adaptation notes here. The original prose body from the source\nis NOT copied — only the factual ingredient list is fair game._';
  assert.equal(looksUnedited('adapted', placeholder), true);
  assert.equal(looksUnedited('adapted', 'I love the garlic in this one.'), false);
});

test('looksUnedited detects the found placeholder across a line wrap', () => {
  const placeholder =
    'A recipe I keep coming back to, from example.com. _Write a few\nlines here about why you make it, any tweaks, and how it turned out._';
  assert.equal(looksUnedited('found', placeholder), true);
  assert.equal(looksUnedited('found', 'This is my go-to weeknight dinner.'), false);
});

function candidate(overrides: Partial<ProvenanceCandidate> = {}): ProvenanceCandidate {
  return {
    slug: 'test-recipe',
    subtype: 'adapted',
    path: '/tmp/does-not-matter.md',
    sourceUrl: 'https://example.com/recipe',
    published: true,
    ...overrides,
  };
}

async function writeRecipeFile(path: string, body: string): Promise<void> {
  const content = [
    '---',
    'title: "Test Recipe"',
    'published: true',
    'source:',
    '  url: "https://example.com/recipe"',
    '---',
    body,
  ].join('\n');
  await writeFile(path, content, 'utf8');
}

test('checkOne flags empty/near-empty prose without calling fetch or judge', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'provenance-test-'));
  const path = join(dir, 'test-recipe.md');
  await writeRecipeFile(path, '\n## Notes\n\nok\n');

  const verdict = await checkOne(candidate({ path }), {
    fetch: async () => {
      throw new Error('fetch should not have been called');
    },
    judge: async () => {
      throw new Error('judge should not have been called');
    },
  });
  assert.equal(verdict.kind, 'flagged');
});

test('checkOne flags the unedited placeholder without calling fetch or judge', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'provenance-test-'));
  const path = join(dir, 'test-recipe.md');
  await writeRecipeFile(
    path,
    '\n## Notes\n\n_Add your adaptation notes here. The original prose body from the source\nis NOT copied — only the factual ingredient list is fair game._\n',
  );

  const verdict = await checkOne(candidate({ path }), {
    fetch: async () => {
      throw new Error('fetch should not have been called');
    },
    judge: async () => {
      throw new Error('judge should not have been called');
    },
  });
  assert.equal(verdict.kind, 'flagged');
});

test('checkOne passes an unwritten draft without calling fetch or judge', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'provenance-test-'));
  const path = join(dir, 'test-recipe.md');
  await writeRecipeFile(path, '\n## Notes\n\n_Add your adaptation notes here._\n');
  const never = async () => {
    throw new Error('should not have been called');
  };
  const verdict = await checkOne(candidate({ path, published: false }), { fetch: never, judge: never });
  assert.equal(verdict.kind, 'clean');
});

test('checkOne still flags copied prose in a draft', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'provenance-test-'));
  const path = join(dir, 'test-recipe.md');
  await writeRecipeFile(path, '\n## Notes\n\nA long passage lifted word for word from the source page.\n');
  const verdict = await checkOne(candidate({ path, published: false }), {
    fetch: async () => ({ status: 200, body: '<main>Source text.</main>' }),
    judge: async () => ({ too_similar: true, reason: 'Verbatim.' }),
  });
  assert.equal(verdict.kind, 'flagged');
});

test('checkOne returns unverifiable when fetch throws', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'provenance-test-'));
  const path = join(dir, 'test-recipe.md');
  await writeRecipeFile(path, '\n## Notes\n\nA genuinely long enough original note about this dish.\n');

  const verdict = await checkOne(candidate({ path }), {
    fetch: async () => {
      throw new Error('network down');
    },
    judge: async () => {
      throw new Error('judge should not have been called');
    },
  });
  assert.equal(verdict.kind, 'unverifiable');
});

test('checkOne maps judge too_similar:true/false to flagged/clean', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'provenance-test-'));
  const path = join(dir, 'test-recipe.md');
  await writeRecipeFile(path, '\n## Notes\n\nA genuinely long enough original note about this dish.\n');

  const fetch = async () => ({ status: 200, body: '<main>Some source page text.</main>' });

  const flagged = await checkOne(candidate({ path }), {
    fetch,
    judge: async () => ({ too_similar: true, reason: 'Matches the source almost word for word.' }),
  });
  assert.equal(flagged.kind, 'flagged');

  const clean = await checkOne(candidate({ path }), {
    fetch,
    judge: async () => ({ too_similar: false, reason: 'Original wording throughout.' }),
  });
  assert.equal(clean.kind, 'clean');
});

test('listSourced includes drafts and excludes source-less recipes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'provenance-list-test-'));
  const adapted = join(root, 'adapted');
  const found = join(root, 'found');
  await mkdir(adapted, { recursive: true });
  await mkdir(found, { recursive: true });

  await writeRecipeFile(join(adapted, 'published-with-source.md'), '\n## Notes\n\nHi.\n');
  await writeFile(
    join(adapted, 'unpublished.md'),
    ['---', 'title: "x"', 'published: false', 'source:', '  url: "https://example.com/a"', '---', ''].join('\n'),
    'utf8',
  );
  await writeFile(
    join(adapted, 'no-source.md'),
    ['---', 'title: "x"', 'published: true', '---', ''].join('\n'),
    'utf8',
  );
  await writeFile(
    join(found, 'found-published.md'),
    ['---', 'title: "y"', 'published: true', 'source:', '  url: "https://example.com/b"', '---', ''].join('\n'),
    'utf8',
  );

  const candidates = await listSourced({ dirs: { adapted, found } });
  const slugs = candidates.map((c) => c.slug).sort();
  assert.deepEqual(slugs, ['found-published', 'published-with-source', 'unpublished']);
  assert.equal(candidates.find((c) => c.slug === 'unpublished')!.published, false);
});

test('listSourced: undefined slugs means everything, [] means nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'provenance-scope-test-'));
  const adapted = join(root, 'adapted');
  const found = join(root, 'found');
  await mkdir(adapted, { recursive: true });
  await mkdir(found, { recursive: true });
  await writeRecipeFile(join(adapted, 'a.md'), '\n## Notes\n\nHi.\n');

  const everything = await listSourced({ dirs: { adapted, found } });
  assert.equal(everything.length, 1);

  // An empty diff (the pre-push hook found zero changed recipe files) must
  // scope to nothing — not be mistaken for "no restriction given."
  const nothing = await listSourced({ slugs: [], dirs: { adapted, found } });
  assert.equal(nothing.length, 0);
});

test('runProvenanceCheck / formatRunResult aggregate clean, flagged, and unverifiable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'provenance-run-test-'));
  const clean = join(dir, 'clean-recipe.md');
  const flagged = join(dir, 'flagged-recipe.md');
  await writeRecipeFile(clean, '\n## Notes\n\nA genuinely long enough original note about this dish.\n');
  await writeRecipeFile(flagged, '\n## Notes\n\n_Add your adaptation notes here._\n');

  const candidates: ProvenanceCandidate[] = [
    candidate({ slug: 'clean-recipe', path: clean }),
    candidate({ slug: 'flagged-recipe', path: flagged }),
  ];

  // runProvenanceCheck resolves candidates via listSourced, which
  // reads from the real content dirs by default — scope to our two fixture
  // slugs isn't possible without real files there, so exercise checkOne
  // directly per candidate and assemble the RunResult the same way
  // runProvenanceCheck does. Fake fetch/judge keep this hermetic — the
  // "flagged" candidate never reaches them (placeholder short-circuits),
  // and the "clean" one would otherwise hit the real network + Anthropic API.
  const fakeOpts = {
    fetch: async () => ({ status: 200, body: '<main>Some unrelated source text.</main>' }),
    judge: async () => ({ too_similar: false, reason: 'Original wording.' }),
  };
  const result = { clean: [] as string[], flagged: [] as { slug: string; reason: string }[], unverifiable: [] as { slug: string; reason: string }[] };
  for (const c of candidates) {
    const verdict = await checkOne(c, fakeOpts);
    if (verdict.kind === 'clean') result.clean.push(c.slug);
    else if (verdict.kind === 'flagged') result.flagged.push({ slug: c.slug, reason: verdict.reason });
    else result.unverifiable.push({ slug: c.slug, reason: verdict.reason });
  }

  assert.deepEqual(result.clean, ['clean-recipe']);
  assert.equal(result.flagged.length, 1);
  assert.equal(result.flagged[0]!.slug, 'flagged-recipe');

  const text = formatRunResult(result);
  assert.match(text, /✗ flagged-recipe/);
  assert.match(text, /✓ Clean: clean-recipe/);
});

test('runProvenanceCheck returns an empty result when nothing matches', async () => {
  const result = await runProvenanceCheck({ slugs: ['definitely-does-not-exist'] });
  assert.deepEqual(result, { clean: [], flagged: [], unverifiable: [] });
  assert.equal(formatRunResult(result), '✓ Nothing to check.');
});
