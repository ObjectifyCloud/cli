# Changelog

All notable changes to the Objectify CLI will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `login` signs in through the browser: choose one project, and whether the tool may only read. The sign-in is kept in a file that only you can read, is renewed when needed, and is ended by `logout`.
- `--api-key`, `OBJECTIFY_API_KEY` and `OBJECTIFY_API_URL` for one command, and `OBJECTIFY_CONFIG_DIR` for a second sign-in.
- `schema pull`, `schema diff` and `schema push`: the tables, columns and policies of a project as a file.
- `types`: TypeScript types for all tables.
- `import` and `export`: records as CSV or JSON. An import runs in the background, takes as many rows as the plan allows, and can update records that exist (`--match`).
- `records update`, `files upload` (large files too), `keys rotate` and `logs`.
- Tables can be given by name, not only by id.
- Requests are repeated when the API is busy, without writing twice.

### Changed

- `objects` is now `records`. The old name still works.
- `keys` works with the project you are signed in to, and `keys create` needs `--scopes`. It prints only the key to the standard output.
- `files download` without `--output` prints only the link.
- `schema get` takes a table name and shows the columns.
- Needs Node.js 20.3 or later.

### Fixed

- `health` failed against every API.

### Removed

- `tenants`, `login --email`, `login --admin-key`, `schema export` and `keys --tenant`. None of them worked with a project. Each now says what to use.

### Fixed

- `logout` no longer crashes with `require is not defined`; it clears the stored token.
- `keys create` prints the new key's id and one-time token instead of `undefined`.
- `objects search --filter` sends `property_id`, and values may contain `=`.
- `files list`, `objects list` and `objects search` render their tables again.
- Every error now exits with code 1.
