# Objectify CLI

> Command-line interface for the Objectify Objects Platform API. Works on one project: tables as a file, TypeScript types, records, import and export, files, keys and logs.

**Package:** `@objectify/cli`
**Type:** Node.js CLI (ESM)
**Stack:** Commander.js, Chalk, Ora, Conf

---

## Project Structure

```
src/
  index.ts          # Entry point: runs program.ts
  program.ts        # All commands, and --api-key
  config.ts         # Settings and the saved sign-in (Conf, file mode 0600), environment variables
  oauth.ts          # Sign-in through the browser (PKCE, loopback), refresh with a lock, revoke
  api.ts            # Calls to /v1: signed in, retried, without the envelope; tables by name
  run.ts            # Wraps every command: explains an error and exits with 1
  sdk/              # Copies of api/sdk/{http,upload,table-types}.ts. Never edit them here
  utils/            # Output, prompt, browser, commands that were taken out
  commands/         # One file per command
test/
  helpers.ts        # objectify(...args) runs the tool against a stand-in for the API
```

---

## Development

```bash
npm install
npm run dev -- health              # Run locally via tsx
npm run build                      # Compile to dist/
npm test                           # Run tests
npm run lint                       # ESLint
```

---

## Key Patterns

- Wrap every action in `run()`. Throw an `Error` with what to do; never call `process.exit`.
- Data goes to the standard output (`printTable`, `printJson`, `writeOut`), messages to the standard error (`note`), so
  output can be piped.
- Only `/v1` and `/oauth` routes. A sign-in or a key belongs to one project, so nothing asks for a project.
- A refresh token works once. Refresh only through `savedToken()`, which takes a lock over all running commands.
- `src/sdk` is a copy. Change `api/sdk` first, then copy; `test/sdk-copy.test.ts` compares them when `../api/sdk` or
  `OBJECTIFY_SDK_DIR` is there. Once the vendored `@objectify/sdk` tarball exports these, import them from it instead.
- When a command calls another route, add it to `ENDPOINTS.md`.

---

## Testing

```bash
npm test                           # All tests
npm run test:watch                 # Watch mode
```

Tests use vitest. Test files live in `test/`.

---

## Coding Standards

- TypeScript strict mode
- ESLint with `@typescript-eslint`
- Prettier — single quotes, trailing commas, 120 print width, 2-space indent
- Commit prefixes: `feat:`, `fix:`, `chore:`, `docs:`, `test:`
