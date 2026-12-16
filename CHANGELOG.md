# Changelog

## 0.1.7

- Read recorded architecture allocations, shared and unallocated functions, and cross-specification item placements with `ellygent context composition --workspace <path>`.
- Use `--json` to read the exact named snapshot and source identities in scripts. Missing data never falls back to Live.

## 0.1.6

- Fix silent installer exits when macOS reports a symlinked temporary path.
- Browse Item Definitions, hazardous events, saved assessments, safety goals and requirements in the terminal. Exact baselines never fall back to Live.
- Inspect saved assessment inputs and classifications, and follow shared traceability links without recalculating ratings.
- Discover exact project and baseline IDs with opt-in `--show-ids`. Existing discovery output is unchanged.
- Submit prose-only Functional Safety change requests tied to reviewed graph revisions, recover receipts by idempotency key, and read or post request comments. Submitting a request does not modify safety data.

## 0.1.5

- Prepare draft Build Briefs from saved requirements and use cases in a synced private workspace.
- Generate grouped Flow Briefs from recorded links and wording, with draft acceptance examples and unresolved decisions cited to saved sources.
- Export individual or grouped briefs to JSON or Markdown without network access or workspace changes.
- Preview explicitly exported web Flow Brief drafts only when the selected project, version and saved source content match the local context.

## 0.1.4

- Browse published Ellygent projects and specifications from the terminal without a PAT.
- List and search public snapshots, then inspect their published documents and items.
- Private project commands still require authentication; public commands do not export bundles.

## 0.1.2 — 2026-11-16

- Fix spaced named-baseline options being consumed as the CLI version action;
  preserve both baseline syntaxes, top-level version and legacy aliases.
- Stage context exports on the destination filesystem, validate before promotion,
  retain the previous export, roll back failed promotion and document recovery.
- Gate releases on lockfile installation, typecheck, build, the full suite and
  executable fixture checks including real cross-filesystem and injected failures.
- Generate and validate installer release assets without private frontend access.
- Correct quickstart, ReqIF, JSON automation and build provenance documentation.

Production authentication, live export, first-time usability and Windows/macOS
filesystem behavior are not established by these local fixture checks.
