#!/usr/bin/env node
import { parseArgs } from 'node:util';

const HELP = `Usage: pnpm discover "<ingredients>" [options]

Discover recipes from the curated favorite-sites list that use the given
ingredients. Candidates are scored by ingredient coverage, filtered by
protein preference, and (on confirmation) written as published:false
drafts to /content/recipes/adapted/.

Arguments:
  "<ingredients>"   Comma-separated ingredient list, e.g. "lentils, kale, lemon"

Options:
  --type <kind>     main | side  (default: any)
  --proteins <list> Comma-separated allowed proteins, e.g. "chicken,tofu"
  --site <host>     Restrict the search to one favorite site (handy for testing)
  --help            Show this message.

Examples:
  pnpm discover "lentils, kale, lemon"
  pnpm discover "chickpeas, spinach" --type=main --proteins=chicken,tofu
  pnpm discover "salmon, asparagus" --site=seriouseats.com

Status: Phase 3.5 scaffold — discovery pipeline not yet implemented.
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      type: { type: 'string' },
      proteins: { type: 'string' },
      site: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
  });

  if (values.help || positionals.length === 0) {
    console.log(HELP);
    return;
  }

  console.log('Discovery pipeline not yet implemented. See PROJECT.md §8.');
  console.log('Args received:', { ingredients: positionals[0], ...values });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
