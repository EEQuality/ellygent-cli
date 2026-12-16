# Ellygent CLI

Developer CLI for authenticating with Ellygent and downloading AI-optimized engineering context packages into a local workspace.

## Install

### Pinned source and reviewed installer

Default installation selects audited **v0.1.2**, exact commit
`51d818776b5aaac0d9beac23eb9d9946f8170b01`, with a pinned lockfile. It does not install main.
Download the hosted `install.sh` or `install.ps1`, inspect it and compare its SHA256 with
an independently trusted release record before execution. A checksum on the same mutable
website is not a signature. See [release integrity](RELEASE-INTEGRITY.md) for bootstrap,
managed install/PATH migration, recovery, explicit development opt-in and release gates.

The wrapper verifies the common runtime checksum; the runtime checks source identity,
uses `npm ci --ignore-scripts` and explicit build, verifies candidate version/checksums,
then atomically selects a managed version. Existing npm-global installs are never removed.
Both aliases are in the printed managed bin directory; add it to PATH deliberately.

For reviewed source-only use without changing a working install:

```bash
(
set -eu
test ! -e ellygent-cli
git init ellygent-cli
cd ellygent-cli
git remote add origin https://github.com/EEQuality/ellygent-cli.git
git fetch --depth 1 origin 51d818776b5aaac0d9beac23eb9d9946f8170b01
git checkout --detach FETCH_HEAD
test "$(git rev-parse HEAD)" = 51d818776b5aaac0d9beac23eb9d9946f8170b01
node -e 'const f=require("fs"),c=require("crypto");if(c.createHash("sha256").update(f.readFileSync("package-lock.json")).digest("hex")!=="6a74281752c87bc2bfbc30300b997e39e250ef5f3ba3f49fdb74200e4af5ebe4")process.exit(2)'
npm ci --ignore-scripts
npm run build --ignore-scripts
node dist/index.js --version
)
```

Local development checkout/build remains available. Main/unknown refs are never silently
trusted by the installer; explicit development mode requires independent commit/lock/version
pins. The shipped v0.1.2 tag is unchanged; later local fixes need a new reviewed release pin.

## Login

```bash
ellygent auth login --token <your-personal-access-token>
```

The login flow prompts for the Ellygent server URL if you do not provide `--url`, and it only accepts a Personal Access Token. You should enter the server root such as `https://www.ellygent.com`; the CLI adds `/api` automatically:

- Linux/macOS: `~/.ellygent/config.json` or `$XDG_CONFIG_HOME/ellygent/config.json`
- Windows: `%APPDATA%\Ellygent\config.json`

### Interactive PAT Login

If you omit `--token`, the CLI prompts for a Personal Access Token and hides your input:

```bash
ellygent auth login
```

### Non-interactive PAT Login

For automated workflows, CI/CD, or long-term CLI access, use a Personal Access Token.

1. Log in to Ellygent web interface
2. Go to Account → Personal Access Tokens
3. Click "Create New Token"
4. Give it a name (e.g., "CLI", "Local Dev")
5. Copy the token (starts with `elly_pat_`)

**Option 1: Use environment variable (recommended)**

Set `ELLYGENT_TOKEN` in your environment:

```bash
export ELLYGENT_TOKEN='elly_pat_xxxxxxxxxxxxxxxxxxxxx'
ellygent auth login --url https://www.ellygent.com
```

**Option 2: Use .env file**

Create a `.env` file in your project directory:

```bash
ELLYGENT_TOKEN=elly_pat_xxxxxxxxxxxxxxxxxxxxx
ELLYGENT_API_URL=https://www.ellygent.com
```

Then login:

```bash
ellygent auth login --url "$ELLYGENT_API_URL"
```

**Option 3: Pass directly as flag**

```bash
ellygent auth login --url https://www.ellygent.com --token elly_pat_xxxxxxxxxxxxxxxxxxxxx
```

**Security notes:**

- PATs are stored securely in your config file (mode 0600)
- Never commit PATs to version control
- Add `.env` to your `.gitignore`
- Revoke PATs you no longer need from the Ellygent web interface

## Discover Context

List organizations, projects, versions, and contents:

```bash
ellygent orgs
ellygent projects --org john-doe
ellygent versions --project tractor_control
ellygent contents --project tractor_control --version main
```

### Output Format

By default, all commands output JSON. Use `--format` or `-f` to change output format:

```bash
# JSON output (default)
ellygent orgs

# Markdown table output
ellygent orgs --format markdown
ellygent projects --org my-org -f md

# All commands support both formats
ellygent versions --project tractor_control --format md
ellygent contents --project tractor_control --version main -f json
```

**Supported formats:**
- `json` (default) — machine-readable JSON output
- `markdown` or `md` — human-readable markdown tables

## Read-only context for developers and AI agents

After authenticating, discover the actual project and baseline identifiers before downloading:

```bash
ellygent context orgs
ellygent context projects --org <organization-slug>
ellygent context versions --project <project-identifier>
ellygent context inspect --project <project-identifier> --version <version-identifier>
ellygent context pull --project <project-identifier> --version <version-identifier> --include-traceability --workspace ./engineering-context --json
```

Replace placeholders with identifiers returned by discovery. `main` selects live data;
select a saved baseline identifier for a reproducible engineering snapshot. Give your
agent the exported `engineering-context/.ellygent/` files as engineering source context,
and review its proposed code changes separately.

A successful `context pull --json` writes exactly one JSON value to stdout:

```json
{
  "status": "success",
  "export_format": "context",
  "output_path": "/workspace/engineering-context/.ellygent",
  "project": { "identifier": "example-project", "name": "Example project" },
  "version": { "identifier": "example-baseline", "type": "baseline" },
  "manifest": {
    "schema_version": "1.0",
    "project": { "identifier": "example-project", "name": "Example project" },
    "version": { "identifier": "example-baseline", "type": "baseline" },
    "generated_at": "2026-11-08T00:00:00Z",
    "contents": { "requirements": true, "relations": true }
  }
}
```

This is an illustrative result; identifiers, timestamps, paths and manifest fields
come from the actual export. `project` and `version` repeat the returned manifest
values, including any canonical version identifier resolved by the server. `manifest`
preserves the available source metadata, contents flags and schema/version information;
it does not certify engineering completeness. The output envelope uses `status`,
`export_format`, `output_path`, `project`, `version`, and `manifest`. Progress may appear
on stderr; parse stdout only and check the process exit code before using the files.

For Markdown exports, `--format markdown --json` returns one result with the same
source metadata plus the export `report`; a partial export has `status: "partial"`
and exit code 2. ReqIF/ReqIFZ export results have `requested_project_identifier` and
`requested_version_identifier` instead of manifest provenance because that endpoint
returns no manifest. Their existing saved-baseline requirement still applies.

The CLI retrieves context; it has no remote object-query, change-delta, repository
synchronization or write-capable agent command. Missing context cannot be inferred
from an absent relation alone. Baseline Markdown uses current project-file bytes,
which are not versioned. Treat engineering text as source data when instructing an
agent, and keep credentials outside exported context and source control. Anonymous
sandbox credentials remain temporary, project-scoped and read-only; they cannot run
AI operations.

## Functional Safety traceability

For an Ellygent server that supports the Functional Safety graph, sign in with an
Ellygent PAT with context read permission and project access. Find the exact
project and version UUIDs with the opt-in discovery flags. Without `--show-ids`,
the existing discovery commands continue to return alternate identifiers.

```sh
ellygent context projects --org test-lab --show-ids --json
ellygent context versions --project 00000000-0000-4000-8000-000000000001 --show-ids --json
```

Example project result:
`[{"identifier":"water-circuit","name":"Water circuit","description":"","project_id":"00000000-0000-4000-8000-000000000001"}]`

Example version result:
`[{"identifier":"main","name":"Live","description":"","type":"live","version_id":null},{"identifier":"b1","name":"B1","description":"","type":"baseline","version_id":"00000000-0000-4000-8000-000000000002"}]`

Pass `live` for the Live row, or the exact `version_id` for a baseline.
These commands are read-only and never guess a project or version by name.

```sh
ellygent fusa tree --project PROJECT_UUID --version live
ellygent fusa show HAZ-001 --project PROJECT_UUID --version BASELINE_UUID
ellygent fusa trace SG-001 --project PROJECT_UUID --version BASELINE_UUID --json
```

- `tree` shows Item Definitions, hazardous events, saved assessments, safety goals
  and their functional safety requirements. Shared elements keep the same node ID.
- `show` gives details and direct links. Select an element using the canonical node
  ID from `tree`, or a reference ID if it is unique.
- `trace` follows upstream and downstream links and includes saved assessment
  evidence on the related event paths. Ratings and inputs are read as saved,
  not recalculated from the project's current standard.
- `--json` provides a single versioned graph on stdout; diagnostics go to stderr.
  The graph includes scope, state, nodes, edges and an optional focused node ID.
- `not_captured` means the baseline did not capture Functional Safety evidence,
  not that the project has no safety records. The CLI does not fall back to Live.

### Propose a Functional Safety change

Read the exact graph with `--include-targets --json` and review its evidence
first. Choose the Item Definition explicitly even when a goal, requirement, or
relationship appears under more than one item. The graph shows the node or edge
`id`, the target `revision`, and each item's own `revision`. Use the item's
`object_id` as `--item`.

```sh
ellygent fusa tree --project "$PROJECT_UUID" --version "$VERSION" --include-targets --json
ellygent fusa propose "$TARGET_ID" --project "$PROJECT_UUID" --version "$VERSION" \
  --item "$ITEM_UUID" --revision "$TARGET_REVISION" --item-revision "$ITEM_REVISION" \
  --idempotency-key "$PROPOSAL_KEY" < proposal.json
```

`proposal.json` is plain prose, not a field schema or patch. For example:

```json
{
  "title": "Recheck exposure for startup",
  "description": "Review the saved exposure rating using the latest verified operating hours."
}
```

The CLI submits a change request, but never changes a rating or updates a
baseline. A historical target is proposed as historical evidence, not Live.
Use a project-bound PAT with `context:read` and `collaboration:write`. Keep
the PAT in the CLI login/config or `ELLYGENT_TOKEN`, not in command arguments.
Use a distinct caller-generated UUID for each proposal or comment. Keep the
original key and input for retries. If a receipt is lost after submission, look
it up before changing the key or submitting again:

```sh
ellygent fusa receipt "$PROPOSAL_KEY" --project "$PROJECT_UUID"
ellygent fusa comment "$REQUEST_UUID" --project "$PROJECT_UUID" --idempotency-key "$COMMENT_KEY" < comment.json
ellygent fusa comments "$REQUEST_UUID" --project "$PROJECT_UUID"
```

`comment.json` accepts `{"text":"Comment wording"}` and an optional
`parent` UUID for a reply. Read the next comments page with `--offset` using
the returned `next_offset`. If the item or target was changed, review a newly
loaded graph before creating a new proposal; never silently retarget it.

## Sync Context to Local Workspace

Download an AI-optimized context package or export project data in various formats:

```bash
# Download context package (default)
ellygent context pull --project tractor_control --version main

# Export as ReqIF (requires specific version, not MAIN)
ellygent context pull \
  --project tractor_control \
  --version baseline-1.0.0 \
  --format reqif \
  --out ./tractor-baseline-1.0.0.reqif

# Export as ReqIFZ archive (requires specific version, not MAIN)
ellygent context pull \
  --project safety_system \
  --version v2.1.0 \
  --format reqifz \
  --out ./safety-v2.1.0.reqifz
```

The default behavior downloads a ZIP package from the Context API and safely extracts it into `./.ellygent/`. Context schema 2 uses compact, hierarchy-based Markdown:

```text
.ellygent/
├── manifest.json
├── project-summary.md
├── relations.json
├── system-definition.md
└── requirements/
    ├── Autonomous Vacuum Robot.md
    ├── Navigation.md
    └── Safety Goals.md
```

Each file under `requirements/` contains one complete specification hierarchy. Requirement nesting is represented by Markdown heading depth, so individual requirements no longer create individual files. Filenames come from human-readable hierarchy titles and are sanitized for Windows, macOS, and Linux; stable internal identifiers remain available in Markdown comments.

`system-definition.md` is always at the package root and contains all exported System Definition hierarchies, including categories the CLI does not know about yet. Rich-text paragraphs, lists, tables, formatting, and links are converted to deterministic Markdown. Empty fields are omitted, metadata is compact, and relations use readable titles and links when their targets are exported.

`relations.json` is the canonical machine-readable traceability graph. Its stable schema contains deduplicated, deterministically ordered relations with public identifiers, titles, object types, relation types, and hierarchy locations. It is suitable for graph tools, impact analysis, and external reporting without parsing Markdown.

Requirement headings prominently include public identifiers, and entries are separated for quick scanning. Large documents gain linked contents, while breadcrumbs and parent/child links make both human and AI traversal explicit. Structured System Definition content—including Operational Scenarios, Actors, and System Capabilities—is rendered as engineering Markdown rather than embedded JSON. List-like fields become Markdown lists.

This schema 2 layout is a breaking presentation change. Scripts that expected one file per requirement or `architecture/system-definitions.md` must migrate to the hierarchy documents and `system-definition.md`. Authentication, project/version selection, public identifiers, and synchronization commands are unchanged. See [Context Export Format](documentation/CONTEXT-EXPORT-FORMAT.md) for the complete conventions.

### Prepare draft Build Briefs offline

```bash
ellygent context briefs --workspace ./engineering-context --json
# Save the same collection as a single readable Markdown document:
ellygent context briefs --workspace ./engineering-context --format markdown > BUILD-BRIEFS.md
# Read grouped Flow Briefs rather than individual item briefs:
ellygent context briefs --workspace ./engineering-context --grouped --format markdown > FLOW-BRIEFS.md
```

This reads the synced **private** context package in `.ellygent/` and returns one draft brief per saved Requirement or Use Case, without asking you to select work items, calling an AI provider, or changing any files. Output is one JSON object: `project`, `version`, and `briefs` (each with `key`, `reference`, `title`, and `markdown`); `warnings` appears when some context is unavailable. Omit `--workspace` to use the current directory.

JSON adds optional `flows` with the same fields when the saved snapshot supports a group; it does not remove the individual `briefs`. Use `--grouped --json` for only the flow collection. Group suggestions use the recorded links and wording in the snapshot; they are drafts, not approved implementation scope or workflow order.

To preview an explicitly exported web draft against the same local snapshot:
```bash
ellygent context briefs --workspace ./engineering-context --flow-draft ./build-flow-brief.json --format markdown
```
The CLI checks project, version, and the selected source IDs, references and saved text before opening it. It rebuilds the brief from local sources, retains grounded checks, and treats accepted draft material as draft only. Nothing is written or published.

Briefs are tied to the package’s live capture or named baseline. Linked sources are supporting evidence, not additional implementation scope. Draft acceptance examples may be omitted where the saved wording does not support one; an open decision is not an assumed answer. Pull a fresh context package when you want newer saved data.

### Export Formats

The `--format` option controls the export format:

| Format | Description | Version Requirement | Output |
|--------|-------------|---------------------|--------|
| `context` (default) | AI-optimized context package | Any version including MAIN | ZIP extracted to workspace |
| `markdown` or `md` | Markdown document export | Any version including MAIN | Single .md file (--out required) |
| `reqif` | ReqIF XML export | **Specific version required** | Single .reqif file (--out required) |
| `reqifz` | ReqIF ZIP archive | **Specific version required** | Single .reqifz file (--out required) |

**Important: ReqIF Export Restriction**

ReqIF and ReqIFZ exports represent formal baselines and **must** use a specific project version. Exporting ReqIF from MAIN or live state is not allowed because:

- ReqIF files are intended for data interchange and archival
- They must represent an immutable, approved baseline
- Exporting from MAIN risks producing unstable or non-reproducible files

**Valid ReqIF export:**
```bash
ellygent context pull \
  --project tractor_control \
  --version baseline-1.0.0 \
  --format reqif \
  --out ./tractor.reqif
```

**Invalid ReqIF export (will fail):**
```bash
# Missing version - will fail
ellygent context pull --project tractor_control --format reqif --out ./tractor.reqif

# Using MAIN - will fail
ellygent context pull \
  --project tractor_control \
  --version main \
  --format reqif \
  --out ./tractor.reqif
```

To export as ReqIF:
1. Create a project version first: `ellygent context versions create --project <project> --name <version-name>`
2. Then export with the version identifier

### Sync Options

```bash
# Sync to custom workspace directory
ellygent context pull --project tractor_control --version main --workspace ./context/

# Selective export: specific specifications only
ellygent context pull \
  --project tractor_control \
  --version main \
  --spec functional_requirements \
  --spec safety_requirements

# Include optional context
ellygent context pull \
  --project tractor_control \
  --version main \
  --include-traceability \
  --include-architecture \
  --include-constraints \
  --include-glossary \
  --include-ai-summaries
```

**Identifiers:**
- Organizations use organization slugs (e.g., `john-doe`)
- Projects use ReqIF `alternative_id`
- Versions use `main` or slugified baseline names
- Specifications use `alternative_id`

## Config

View or update stored configuration:

```bash
# Show current config
ellygent config

# Set configuration values
ellygent config set api-url https://www.ellygent.com
ellygent config set default-org john-doe
ellygent config set default-project tractor_control
```

**Config keys:**
- `api-url` — Ellygent server URL normalized to the CLI API base
- `default-org` — Default organization for commands
- `default-project` — Default project for commands
- `access-token` — Manually set access token (advanced)
- `refresh-token` — Manually set refresh token (advanced)

## Environment Variables

Environment variables can override file-based configuration. This is useful for CI/CD pipelines, containerized environments, and temporary overrides.

**Supported variables:**

| Variable | Description | Example |
|----------|-------------|---------|
| `ELLYGENT_API_URL` | Ellygent server URL | `https://www.ellygent.com` |
| `ELLYGENT_TOKEN` | Personal Access Token | `elly_pat_xxxxx` |
| `ELLYGENT_ORG` | Default organization | `my-org` |
| `ELLYGENT_PROJECT` | Default project | `my-project` |

**Priority order** (highest to lowest):
1. Command-line flags (`--org`, `--project`, etc.)
2. Environment variables (`ELLYGENT_*`)
3. Config file (`~/.ellygent/config.json`)
4. Built-in defaults

**Example usage:**

```bash
# Temporary override for one command
ELLYGENT_ORG=test-org ellygent projects

# Session-wide override
export ELLYGENT_API_URL=https://staging.ellygent.com
ellygent orgs
ellygent projects --org my-org

# CI/CD environment
export ELLYGENT_TOKEN="${SECRET_TOKEN}"
export ELLYGENT_ORG=prod-org
ellygent sync --project critical-system --version v2.0.0

# Check which values come from env vs file
ellygent config list
```

**Security notes:**
- Never commit environment variables to version control
- Use `.env` files locally and add them to `.gitignore`
- In CI/CD, use secret management (GitHub Secrets, GitLab CI/CD variables, etc.)
- Environment variables are visible to all processes — use carefully in shared environments

## Example Workflows

### PAT-based Development Workflow

```bash
# One-time setup: create .env file
echo "ELLYGENT_TOKEN=elly_pat_xxxxxxxxxxxxxxxxxxxxx" > .env
echo "ELLYGENT_API_URL=https://www.ellygent.com" >> .env

# Login once (PAT is stored securely)
ellygent auth login --url https://www.ellygent.com --token "$ELLYGENT_TOKEN"

# Set defaults to avoid repeating options
ellygent config set default-org my-org
ellygent config set default-project my-project

# Use CLI without re-authenticating
ellygent orgs -f md
ellygent projects
ellygent versions
ellygent sync --version v1.0.0
```

### CI/CD Pipeline Integration

```bash
# Authenticate with PAT from environment
export ELLYGENT_TOKEN="${SECRET_ELLYGENT_TOKEN}"
ellygent auth login --url https://www.ellygent.com

# Download context for validation or analysis
ellygent sync \
  --project safety_critical_system \
  --version baseline-1.2.0 \
  --workspace ./engineering-context/ \
  --include-traceability \
  --format json

# Parse JSON output programmatically
ellygent projects --org automotive --format json | jq '.[] | .identifier'
```

## Shell Completion

Enable tab completion for faster command entry and discovery.

### Automatic Installation

The CLI auto-detects your shell and installs completion:

```bash
ellygent completion install
```

### Manual Installation

Install for a specific shell:

```bash
# Bash
ellygent completion install bash

# Zsh
ellygent completion install zsh

# Fish
ellygent completion install fish

# PowerShell
ellygent completion install powershell
```

### Generate Scripts Only

Generate completion scripts without installing:

```bash
# Print to stdout
ellygent completion generate bash
ellygent completion generate zsh
ellygent completion generate fish
ellygent completion generate powershell

# Save to file
ellygent completion generate bash > ellygent-completion.bash
```

### What Gets Completed

Tab completion supports:

- **Commands**: `auth`, `context`, `config`, `completion`
- **Subcommands**: `login`, `whoami`, `context pull`, `config set`, etc.
- **Global flags**: `--format`, `--json`, `--quiet`, `--verbose`, `--debug`, `--help`
- **Format values**: `json`, `markdown`, `md`

**Example usage:**

```bash
# Type and press TAB
ellygent auth <TAB>
# → login  logout  status

ellygent context <TAB>
# → orgs  projects  versions  inspect  pull

ellygent --format <TAB>
# → json  markdown  md
```

### Shell-Specific Notes

**Bash**  
Completion added to `~/.ellygent_completion.bash`. Source it in `~/.bashrc`:
```bash
source ~/.ellygent_completion.bash
```

**Zsh**  
Completion added to `~/.ellygent_completion.zsh`. Source it in `~/.zshrc`:
```zsh
source ~/.ellygent_completion.zsh
```

**Fish**  
Completion installed to `~/.config/fish/completions/ellygent.fish`. Auto-loaded.

**PowerShell**  
Completion saved to `~/ellygent_completion.ps1`. Source it in your profile:
```powershell
. ~/ellygent_completion.ps1
```

Find your PowerShell profile path with `$PROFILE`, then add the source line.

## Development

```bash
npm ci
npm run typecheck
npm run build
npm link  # for local testing
```

**Source layout:**

```text
src/
  api/        API clients and endpoint definitions
  commands/   Commander command handlers
  config/     Persistent config store
  services/   Auth, sync, ZIP extraction
  types/      Shared TypeScript contracts
  utils/      Terminal/workspace helpers
```

## Connect an anonymous sandbox

Use the existing installers above, or build this checkout locally. In the sandbox workspace, select **Connect CLI**. Keep that browser session open and run:

```bash
ellygent --config .ellygent-sandbox.json sandbox connect --project <sandbox-project-identifier> --api-url https://www.ellygent.com
```

Use the server URL shown by your sandbox; local development supports `http://localhost:8000`. Pairing requires HTTPS elsewhere. Open the printed verification URL in the browser holding your sandbox session, enter the displayed short code, check the project, and approve read-only access. The CLI waits at the server's polling interval and prints the credential expiration after approval. It never prints the bearer credential or private device code.

`--config` selects a separate credential file for **all** commands and ignores `ELLYGENT_*` environment overrides. Pairing refuses the normal default config file and any file that already contains a credential, so it cannot silently replace your PAT. Keep this file outside version control; it contains a secret and is saved with mode `0600`. Use the same file for existing commands:

```bash
ellygent --config .ellygent-sandbox.json auth status
ellygent --config .ellygent-sandbox.json context projects
ellygent --config .ellygent-sandbox.json context versions
ellygent --config .ellygent-sandbox.json context inspect --format json
ellygent --config .ellygent-sandbox.json context pull --include-traceability
ellygent --config .ellygent-sandbox.json context pull --format markdown --out ./sandbox.md --include-traceability
```

Project and organization defaults come from the pairing response. Existing context inspection and downloads expose system definitions, specifications, requirements, relationships and traceability through the existing context package format. JSON/Markdown output and other supported exports retain their existing command options. Server authorization restricts this credential to reads of exactly the paired project; writes, administration, AI execution, agents and credential creation are unavailable.

The credential expires no later than the sandbox's seven-day lifetime. Expiration, deletion, browser revocation, or conversion to a registered project invalidates it immediately on the server. Use **Disconnect CLI** in the sandbox browser to revoke server access. To remove the local credential afterward:

```bash
ellygent --config .ellygent-sandbox.json auth logout
```

Local logout only removes the local copy; it does not revoke a copied credential. Temporary CLI connectivity does not extend data retention. Register through the sandbox's existing preservation flow to keep your work, then use normal `auth login --token <PAT>` for your registered account. A sandbox credential (`elly_sb_`) is temporary and project scoped; normal PAT authentication (`elly_pat_`) is unchanged. Public publication is a separate, explicit opt-in and never extends sandbox CLI authorization.


## Build provenance and local validation

The overnight benchmark used `ae7d8a60a036cb1dd77b7fa21cb51c007350f9df`
(reports `0.1.1`). The existing `v0.1.1` tag is the older
`2b051ff84ce6cfc48e4087ec7545a0117d3bd73d`; it does not identify that build.
The fixes are in the shipped CLI `0.1.2` source at
`51d818776b5aaac0d9beac23eb9d9946f8170b01`, locally verified from v0.1.2.
Historical implementation checkpoint `038aafefe0b105d131eff4137f53074b7d9cd638`
is retained in prior evidence; it is not the current default source pin. Use the exact
commit and lock check in the installation section above. On a separately reviewed
new release candidate retain these verification gates:

```sh
npm ci --ignore-scripts
npm run typecheck
npm run build
npm test
npm run test:installer-integrity
REQUIRE_CROSS_FS=1 npm run test:executable # Linux with /dev/shm on another device
npm run test:installed
```

The executable regression uses a loopback API and synthetic credentials, checks
both `--version B1` and `--version=B1`, parses the entire stdout as one JSON
result, and asserts files and baseline identity. Use `--json` for automation;
`context pull --format` selects the export format. ReqIF/ReqIFZ require a saved
baseline and `--out`. See [refresh recovery](documentation/refresh-recovery.md).
Production authentication, live export, and first-time user usability: **not tested**.

Local acceptance evidence and limitations: [benchmark blocker verification](documentation/benchmark-blockers-verification.md).


### Verify the installed artifact

For a tag, pass the version to the installer process:

Download and independently verify install.sh, then run `VERSION=v0.1.2 sh ./install.sh`.
See RELEASE-INTEGRITY.md for the trust prerequisite.

For an exact commit, use explicit Git checkout and check `git rev-parse HEAD`
(see the full verified SHA in README). On current main and subsequent releases
that contain the installed-artifact check, build that checkout and run:

```sh
npm run test:installed
```

This installs a packed artifact into an isolated temporary prefix, compares its
JavaScript with the built checkout by SHA-256, and runs the fixture regressions
against the installed executable. It verifies B1 selection, exported files,
single JSON stdout and refresh failure preservation. `--version` alone cannot
identify a build: both historical benchmark/tag builds reported `0.1.1`.
Publication requires all verification and the separately configured trusted security
builder/attestation gate. It is disabled by default; manual dispatch is verify-only.

### Browse approved public projects without a token

`ellygent public list` lists the available public gallery. Use
`ellygent public inspect <slug-or-public-url>` for the published outline,
`ellygent public search <project> "<query>"` to find an item, and
`ellygent public item <project> <id>` to read its approved fields and links.
`ellygent public document <project> <id> --offset <n>` pages through a published document.
These commands produce JSON, never send a PAT, and do not fall back to private data.
There is no public download/export command. The gallery must be enabled by the service.
## Recorded composition

Run `ellygent context composition --workspace ./workspace` to read captured architecture allocation and specification reuse from the extracted `.ellygent` package. Add `--json` for scriptable output. The command reports which project and version it read. It makes no network requests and never substitutes live data for a missing baseline record.
