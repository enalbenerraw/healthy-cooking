// Worker bindings for server routes (src/pages/api/*). worker-configuration.d.ts
// is generated env-only (`pnpm cf-typegen`): the full workerd runtime types
// declare their own global Element/Event and break DOM typing in client
// scripts, so the binding types there resolve loosely and this module
// declaration is the only part the server code needs.
declare module 'cloudflare:workers' {
  export const env: Cloudflare.Env;
}
