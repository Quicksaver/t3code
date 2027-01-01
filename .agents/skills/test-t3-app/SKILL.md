---
name: test-t3-app
description: Test T3 Code's web and desktop UI through its built-in Browser panel against isolated development state. Use for browser verification, browser pairing recovery, and test fixtures. Use test-t3-mobile for native mobile verification.
---

# Test T3 web and desktop

Use T3's built-in Browser panel for verification. Follow the recovery steps
below before declaring it unavailable. Do not install or switch to another
automation system. For native mobile testing, use
[test-t3-mobile](../test-t3-mobile/SKILL.md).

Load `$worktrees` for host selection, exact-source staging, and runtime ownership. Acquire the selected browser host's `desktop` lease before integrated UI interaction, and release it after closing owned tabs. Starting a server alone needs no lease.

## Start the app

Reuse this task's healthy dev server if it uses the checkout's isolated `.t3` home. Otherwise run `vp run dev --home-dir .t3` from the repository root and retain its terminal session. When verifying a standalone feature worktree, invoke `node "<main-worktree>/scripts/dev-runner.ts" dev --home-dir .t3` from that worktree so current orchestration launches its source without copying infrastructure changes into the branch. Use the worktree's ignored `.t3` state and read the actual ports and pairing URL from the dev-runner output. Never run against `~/.t3/userdata` or set `VITE_HTTP_URL` or `VITE_WS_URL`.

Test with meaningful project and thread data. Read
[references/sqlite-fixtures.md](references/sqlite-fixtures.md) only when
inspecting or seeding SQLite. Stop the test server before direct fixture writes.

## Drive agent turns for free

Do not spend a paid model to see a turn render. `vp run dev` registers the
`Replay (dev)` provider, which replays recorded turns with simulated streaming
through the real adapter and orchestration. Its models are scenarios:
`showcase` covers thinking, a plan, tool calls, an approval, and markdown.
Press `Ctrl+Alt+Shift+R` for a picker (GNOME takes that key for screen
recording), call `window.t3dev.replay("showcase")`
with `preview_evaluate`, or run
`node apps/server/src/bin.ts thread start --base-dir .t3 --provider devReplay --model showcase <project> "go"`.
When the test needs real provider behavior, use that provider's cheapest
model, such as Haiku for Claude or Luna for Codex.

## Use the Browser panel

Follow the host selection in `$worktrees` before the first control call. Native subagent callers have independent preview contexts while their tabs remain visible in the main conversation. Keep returned tab IDs for this test; an explicit `tabId` deliberately shares a target, so use only owned tabs during verification. Providers that omit native caller metadata share their credential's default context.

Call `preview_status`. If no tab can be automated, call `preview_open`, including
when status reports `available: false` or `tabId: null`. Status can report
unavailable simply because no tab exists yet; opening a tab needs no user action.
Stop verification and explain the blocker only if the tools are absent or
`preview_open` reports unavailable or fails.

Use the dev server's startup URL once unless it belongs to the user. Never open
the user's link. For a separate or replacement URL, run
`node apps/server/src/bin.ts pair --base-dir .t3` from the same repo root.
Omitting the base directory in a plain clone can target the live database.
Use `preview_navigate` once per link, then `preview_snapshot` and T3's interaction
tools in the same tab.

## Verify and retain

Exercise the affected flow and capture the state that proves it works. Actually
look at the rendered result and think as a user using the feature—check layout,
visual hierarchy, alignment, and end-to-end flow—and iterate on anything that
feels awkward or unfinished until you are satisfied before handing back. Keep
the server, state, and panel available while the user inspects or iterates.
An assistant turn ending is not teardown. Stop only processes you started,
using retained terminal sessions or captured PIDs.

For sharing, follow [Working locally](../../../AGENTS.md#working-locally).
Keep other credentials out of screenshots, commits, and replies.

### Route a worktree server through collaborative preview

When driving a Windows-hosted `vp run dev` through T3 Code's collaborative preview, treat the preview as another tailnet consumer and launch with `--share` from the outset. Read the actual `webPort` and shared HTTPS origin from the current `[dev-runner]` line. Call `preview_status` first; if no automation-capable tab exists, call `preview_open` without a URL and retain its returned tab id. Navigate that tab to the shared origin and confirm the app loads before pairing, then navigate the same tab to a fresh shared pairing URL reserved for this test.

If the shared origin returns 502 while loopback HTTP is healthy, compare the Vite listener with `tailscale serve status --json`. Current dev runs bind Vite and share it on `127.0.0.1`. An older worktree may bind only on `::1`. If the mapping targets IPv4 and the older Vite listener only accepts IPv6, stop the test-owned runner. When the checkout supports built mode and the test does not require HMR, run `node "<main-worktree>/scripts/dev-runner.ts" dev --home-dir .t3 --share --built` from the target checkout to share the backend directly. Verify the bare shared origin before pairing. If built mode is unsuitable or the origin still fails, report the mismatch and leave the token unused.

The environment-port bridge can translate the Windows loopback URL to the host's tailnet IP while Vite remains bound only to `127.0.0.1`. The translated URL then refuses the connection, the preview eventually reports `chrome-error://chromewebdata/`, and `preview_navigate` may time out even though loopback HTTP is healthy. Do not retry that route or diagnose the app; restart the test-owned stack with `--share` if it was not already shared, issue a fresh token, and use the verified shared HTTPS origin.

On a host where the preview and worktree have a verified direct environment route, read the actual `webPort` from `[dev-runner]` and use the environment-port bridge. Call `preview_status` first; if no automation-capable tab exists, call `preview_open` without a URL and retain its returned tab id. Navigate the initialized tab with `preview_navigate`:

```json
{
  "tabId": "<returned-tab-id>",
  "target": {
    "kind": "environment-port",
    "port": 5733,
    "path": "/pair#token=<token>"
  }
}
```

Replace `5733` with the selected worktree web port. Preserve the complete pairing path and fragment, navigate it exactly once, and continue in the same tab. For an already authenticated tab, use the same target with the required non-secret path.

Do not pass a loopback pairing URL such as `http://127.0.0.1:<web-port>/pair#token=...` directly to `preview_open` or `preview_navigate`. Use `--share` whenever the controlled preview, a human, or another device is not in the checkout host's direct network namespace.
Retain the `tabId` of each tab created for this test. At final teardown, close only those owned tabs with `preview_close`, passing each `tabId` explicitly, before stopping the test environment. Confirm each close returns `tabId: null`.

### Diagnose transport failures

For HTTP 431, retain the Vite warning and compare the same request path with and without a synthetic cookie header of the observed byte length. Record only sizes and cookie names, never credential values. Cookies are scoped by hostname, not port, so concurrent worktrees on one host accumulate cookies. The current main dev runner supplies a 64 KiB Node header limit while honoring an explicit `NODE_OPTIONS` limit. Restart only the task-owned stack through that runner when an older branch still uses Node's default. Clearing all browser cookies would disrupt unrelated worktrees.

For a snapshot timeout, retain the request ID and determine whether the renderer received it and whether desktop capture began. A host connection dropping before capture is not proof of a native capture failure. Recheck the selected host after it reconnects and retry once on an owned tab; report a repeated stall with the request stages instead of restarting the user's desktop or changing feature code.
