# API Endpoints

> Every API call that the command line tool makes. All of them go through `src/api.ts`, except where noted.

## Sign-in (`src/oauth.ts`)

| Method | Path | Used by |
|--------|------|---------|
| GET | `/.well-known/oauth-authorization-server` | login, logout, refresh |
| (browser) | `/oauth/authorize`, as discovery names it | login |
| POST | `/oauth/token` | login, refresh |
| POST | `/oauth/revoke` | logout, login over an older sign-in |

## Project

| Method | Path | Used by |
|--------|------|---------|
| GET | `/health` | health (no sign-in) |
| GET | `/v1/object-types` | schema list, whoami, types, every command that takes a table |
| POST | `/v1/object-types` | schema create |
| GET | `/v1/object-types/:id/properties` | schema get, types |
| GET | `/v1/setup` | schema pull |
| POST | `/v1/setup/preview` | schema diff, schema push |
| POST | `/v1/setup/apply` | schema push |
| GET | `/v1/objects/:type/list` | records list |
| POST | `/v1/objects/:type/search` | records search |
| POST | `/v1/objects/:type` | records create |
| GET, PATCH, DELETE | `/v1/objects/:type/:id` | records get, update, delete |
| POST | `/v1/data/imports` | import |
| GET | `/v1/data/imports/:id` | import, while it waits |
| GET | `/v1/data/imports/:id/errors` | import, when rows failed |
| POST | `/v1/data/export` | export |
| GET | `/v1/data/export/:id` | export |
| POST | `/v1/files/search` | files list |
| POST | `/v1/files/upload` | files upload and import, up to 25 MB |
| POST | `/v1/files/uploads` | files upload, larger files |
| PUT | `/v1/files/uploads/:id/parts/:n` | files upload, larger files |
| POST | `/v1/files/uploads/:id/complete` | files upload, larger files |
| DELETE | `/v1/files/uploads/:id` | files upload, when it stops |
| GET, PATCH, DELETE | `/v1/files/:id` | files get, upload (folder of a larger file), delete |
| POST | `/v1/files/:id/signed-url` | files download |
| GET, POST | `/v1/keys` | keys list, create |
| POST | `/v1/keys/:id/rotate` | keys rotate |
| DELETE | `/v1/keys/:id` | keys revoke |
| GET | `/v1/request-logs` | logs |
