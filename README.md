# @objectify/cli

The command line tool for [Objectify](https://objectify.cloud) projects: keep the tables in version control, make
TypeScript types, and work with records, files and keys.

## Install

Needs Node.js 20.3 or later.

```bash
npm install -g github:ObjectifyCloud/cli
```

## Quick start

```bash
objectify login                                   # choose the project in the browser
objectify whoami                                  # shows the project's tables

objectify schema pull objectify.json              # tables, columns and policies as a file
objectify schema push objectify.json              # shows what would change, and asks first
objectify types > objectify.d.ts                  # TypeScript types for @objectify/sdk

objectify records search customers --filter status=active
objectify records update customers <id> --data '{"status": "active"}'
objectify import customers customers.csv
```

## Signing in

**Through the browser.** `objectify login` opens a page where you choose one project and whether this tool may only read, or
read and write. `--read-only` asks for reading only, and `--no-browser` prints the address without opening it. The
browser has to be on the same computer. `objectify logout` ends the access.

**With an API key**, for scripts, pipelines and other computers. Make one on the Keys page of the dashboard:

```bash
export OBJECTIFY_API_KEY=obj_...                  # best: it is not saved and not in your shell history
objectify --api-key obj_... schema list           # for one command
objectify login --api-key obj_...                 # saves it
```

A key given with the option wins over the environment variable, and both win over a saved sign-in.

Some commands change the project itself, so they may need a **full-access key** (scope `*`) and not a sign-in through the
browser: `schema pull`, `schema diff`, `schema push`, `keys create`, `keys rotate`, `keys revoke` and `logs`. The tool says
so when that is the case.

The sign-in is kept in a file that only you can read, in your own configuration folder. It is renewed when needed, and it
is never sent to another API than the one it is for. Set `OBJECTIFY_CONFIG_DIR` to another folder to keep a second project
signed in.

## Commands

| Command | What it does |
|---------|--------------|
| `login`, `logout`, `whoami` | Sign in and out, and check the sign-in |
| `schema list`, `schema get <table>` | Show the tables, and the columns of one |
| `schema create --name <name>` | Create an empty table |
| `schema pull <file>` | Save the tables, columns and policies to a file. `--include all` adds forms, roles, dashboards and the rest |
| `schema diff <file>` | Show what `schema push` would change |
| `schema push <file>` | Change the project to match the file. Asks first, unless you add `--yes` |
| `types` | Write TypeScript types for all tables. `--output <file>` saves them |
| `records list\|search\|get\|create\|update\|delete` | Work with records. Give the table by its name or its id |
| `import <table> <file>` | Add the rows of a CSV, JSON or JSON-lines file. `--match <column>` updates records that exist |
| `export <table>` | Save the records as CSV or JSON. `--output <file>`, `--since <date>` |
| `files list\|get\|upload\|download\|delete` | Work with files. `upload` takes large files too |
| `keys list\|create\|rotate\|revoke` | API keys of the project |
| `logs` | Requests to the API that failed. `--status 5xx`, `--method POST`, `--request-id <id>` |
| `health` | Check that the API answers |
| `config set\|get base-url` | Use another API address. `OBJECTIFY_API_URL` does the same for one command |

`objectify <command> --help` shows every option. Commands that print a list take `--json`.

### The project as a file

`schema push` adds and changes. It never deletes: what is in the project but not in the file is only listed. The file names
everything by name, so the same file works for another project, for example to set up a copy for testing. It holds no
records, people or secrets.

### In a pipeline

Every command exits with 0 when it worked and 1 when it did not. `schema diff` exits with 2 when the project differs from
the file. Data goes to the standard output, and messages go to the standard error.

```yaml
- run: objectify schema push objectify.json --yes
  env:
    OBJECTIFY_API_KEY: ${{ secrets.OBJECTIFY_API_KEY }}
```

To check that the types in version control are up to date:

```bash
objectify types | diff - objectify.d.ts
```

### Importing

The first line of a CSV holds the column names. The file is uploaded and imported in the background, so it may hold as many
rows as your plan imports at once. `--match email` updates the records that have the same value in that unique column, and
`--skip-existing` leaves those alone. Rows that fail do not stop the others: the first reasons are shown, `--failed <file>`
saves all of those rows with the reason, and the command exits with 1. Put them right and import that file.

An API key that is limited to some tables cannot import files.

## License

MIT
