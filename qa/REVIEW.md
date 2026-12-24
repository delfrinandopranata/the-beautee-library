# Verification record · The Beautee Library

The release procedure checks every packaged file in three automated passes. These results apply to the build kit only.

1. Read every source file. Reject empty files, duplicate paths and symlinks. Check UTF-8, structured syntax, JavaScript parsing, SQLite initialization, fonts, images and SVG markup as applicable.
2. Inspect cross-file consistency and content. Compare 100 unique work items with the case matrix, tracker, master brief and backlog. Resolve local links and asset references. Inspect for stale project names and common credential patterns. Run the 16 Node reference tests and validate the progress table. Rehearse an initial commit and feature worktree from a fresh local Git directory.
3. Compress under a single project folder. Test member CRCs, extract to a clean location, compare all bytes, verify the SHA-256 inventory and rerun the reference suite and tracker on the extracted files.

The SHA-256 manifest lists all files except itself. The archive round-trip checks include the manifest. Recheck the unmodified extraction from its project root with `sha256sum -c qa/SHA256SUMS.txt` or `shasum -a 256 -c qa/SHA256SUMS.txt`. Regenerate the manifest for a new distribution after edits.

## Scope of results

The kit has 16 passing reference tests, 100 open product requirements and zero verified production deliverables. Tests cover pure rules, a local SQLite scheduling example and preview logic in a simulated DOM. Input data and prices are illustrative. The brand concept and sample photo were visually inspected. Full browser rendering, physical devices, hosted D1 behavior, actual payments, a security audit, external account access and live deployment require separate evidence. No file here proves the production release or local regulatory compliance.

## Changes after import

The full-size campaign photograph was removed from this public repository and replaced by `assets/images/salon.webp`. The checksums for `assets/images/salon.png`, `assets/README.md`, `preview/index.html`, `.gitignore` and every tracker file therefore describe the original archive, not this checkout.
