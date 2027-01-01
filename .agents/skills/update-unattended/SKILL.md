---
name: update-unattended
description: Use for an unattended update of all worktrees, pick into main, and build all dists to get ready to update whole fleet.
disable-model-invocation: true
---

Invoking this skill is explicit approval to force-push fork-owned branches rewritten by this run's squash, rebase or rebuild, including those with open PRs. Use an exact `--force-with-lease` against the last published head you reviewed. If the lease fails, incorporate the new commits instead of overwriting them. Pass this approval to every subagent that pushes.

Follow these steps sequentially:

- use `$update-worktrees`. On blockers, report and do not proceed;
- use `$update-prs` to update open PRs; do not open new ones;
- use `$babysit-worktrees`. Contrarily to that skill's final instructions, do not cherrypick any new commits onto `main` yet as we will be entirely rebuilding in the next step;
- use `$rebuild-main`. If unsuccessful, report and do not proceed;
- push tracked branches to origin with explicit refspecs, excluding maintainer-owned branches as both sources and destinations; do not use `--all` or `--mirror`;
- cleanup all temporary and leftover branches and stashes created during this process
- use `$build-fleet`.

## When finished

Provide an upstream changelog report: since we're outside the usual app update process, I need a sort of "Release notes" or "Changelog" summary of the changes that affect me and my usage of T3 Code, even if they don't affect my customizations. Base yourself on titles and bodies of commits only, do not deep dive into diffs; group by type. I don't need a commit-by-commit technical report, I want a summary of the changes in chat that I can glance through quickly.

Similarly, summarize also the changes made during this run to each branch's work in light of the incoming upstream updates, derived from conflict resolution, from Magi review recommendations, and from PR reviews. Group these by branch and state what changed and why.

Skip reporting on unchanged behavior, clean merges with no conflicts, lack of needed action/follow-up on successful and uneventful updates, or any obvious or already documented main integration changes; i.e. "Combined X with Y in `main`" or "Kept behavior X in light of Y" is obvious, I don't care.
