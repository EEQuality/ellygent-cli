# CLI release process

The release workflow runs GitHub-hosted parser, refresh, build, test,
installer integrity, installed-artifact and native Windows checks. It only
publishes an authorized protected version tag through the `cli-release`
environment, using independently verified evidence from the hosted trusted
builder. See the [trusted publisher runbook](documentation/trusted-cli-publisher-runbook.md)
for configuration, scanning, provenance verification and review. The earlier
v0.1.4 release predates this gate; never move, reuse, or retroactively describe
its tag as attested.

A new version requires matching package/lock versions, release notes and an
explicitly reviewed immutable source commit. Update the trusted installer record
with the exact source commit and lock SHA256, then run
`node scripts/update-installer-runtime-pin.mjs` to refresh both wrapper hashes.
The reviewed source and wrapper-pinning commits may be separate to prevent a
self-referential commit hash. The release tag's application files must match
the pinned source candidate exactly. Don't advertise a new version using an
old installer pin.

The trusted builder does not publish. After its independent scan, provenance
verification, and protected environment review, the publishing job uploads
three installer files, the distribution summary, SHA256SUMS, and the versioned
npm tarball. A missing configuration value, build result, or attestation is a
blocker; don't substitute locally packaged files or release manually around the
gate. Verify the public assets and installed version before mirroring them to
the frontend. Branch verification and local artifact checks do not deploy.
