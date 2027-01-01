---
name: test-t3-mobile
description: Test T3 Code's native iOS and Android app through its Device panel and returned AgentDevice command. Use for mobile verification, native-client builds, Metro launch, and mobile pairing against isolated development state.
---

# Test T3 Mobile

Load `$worktrees` for exact-source staging and runtime ownership. Acquire the runtime host's `mobile` lease before native preparation or device interaction, including preparation that only reuses a cache. Follow `$worktrees` when preparing before a pooled device reservation. Keep the upstream Device panel and returned AgentDevice command as the automation path. Release the lease after owned device sessions and processes are closed.

## Open the device

Call `device_list`. Before reserving a pooled device, [prepare the native client](#prepare-the-native-client) with `--prepare` so a cache miss or a Blacksmith build cannot exhaust the device lease. Use the same app and ABI for preparation and installation.

Call `device_open` with the selected host and device IDs. T3 boots the device and shows its live stream in the Device panel. Follow its returned `quickStart`. Store `agentDevice.command` in `agent_device_command` and all `targetArgs` in the Bash array `agent_device_target_args`. Use both on every operation. Use `device_screenshot` to inspect the screen. On Windows the command is a `.cmd` shim, and `cmd.exe` splits its arguments at every unquoted `&`, including deep-link queries; for such arguments run `node` with the `agent-device-launcher.mjs` beside the shim, followed by the same arguments.

A session name and an Android serial are separate identities. Emulator serials can be recycled after shutdown. If opening reports an existing session, inspect its recorded device identity and owner before recovery. Close only a session proven to belong to this task or a terminated task; do not clear the shared session directory or stop the device daemon. After closing it, reopen through `device_open` and retain the newly returned command and target arguments.

If a snapshot reports a missing helper or instrumentation failure while claiming the helper is current, retain the session's request log, verify the helper package on that exact device, and reopen a fresh owned session once. Let AgentDevice install its own helper. A repeated failure is an automation blocker; do not reinstall the T3 app to repair the automation helper.

A Settings snapshot proves device control only. Application verification requires launching the intended T3 binary, pairing its isolated backend, and exercising the requested flow. If T3 exits before JavaScript, collect its native crash trace and resolved build dependencies before changing Metro or package versions.

If T3 device tools or the selected device are unavailable, report the blocker and stop verification. Do not install or switch to another automation system.

## Prepare the native client

On Windows, finish source installs and stop this task's backend, Metro, and other Node watchers in the target checkout before native preparation, including rebuilds during verification. Retain their captured PIDs and confirm their processes and listeners have exited. A non-watch backend can also keep a loaded native dependency such as `bufferutil` locked while pnpm replaces `node_modules`. Keep the checkout idle until the complete `ensure` command succeeds, including every install, prebuild, and Gradle stage. Start backend, fixture scripts, and Metro afterward; a listening server or completed intermediate install is not this completion criterion.

If preparation fails with a pnpm rename `EPERM`, retain the exact path and inspect this task's captured process tree for remaining consumers before retrying the same helper. Stop only confirmed owned consumers and await any previous preparation process's exit. A native Expo prebuild exit such as `3221226505` (`0xC0000409`) is a separate failure: retain its stage, executable, exit code, and full output. After restoring an idle checkout, allow one retry through `ensure`; if the crash repeats, collect Expo debug output and any Windows crash report and report a preparation blocker. The exit code alone does not identify the faulty dependency or justify changing application package versions.

Use the current helper from that host's `main` checkout and explicitly select the source being tested:

```bash
node "<main-worktree>/scripts/mobile-native-client.ts" ensure <ios|android> <device-id> --worktree "<checkout-being-tested>"
```

Select Expo (default) or add `--app nitro` to every helper command for Nitro. Both clients reuse installed or cached artifacts and can request a Blacksmith build for a published HEAD. If `T3_NATIVE_CLIENT_BUILD=remote` or `~/.config/t3-task-cache/remote-only` prevents a local build after a miss, report the helper's failure. Keep the host policy in place.

For a local Android emulator, pass the running ADB serial from `--serial` in `targetArgs` (for example, `emulator-5554`). Only Expo Android normalizes dependencies before fingerprinting. When local builds are allowed, Expo Android builds use `worktree-android-build.ts assemble --abi <abi>` without a device, preserving short CMake staging, dependency ordering, and the bounded Ninja retry. After assembly the helper installs the APK on the selected serial. `x86_64` and `arm64-v8a` caches are distinct. Direct `worktree-android-build.ts build --device <avd-name>` remains a separate Expo build/install path. Follow `$worktrees` to provision a worktree-owned AVD when needed.

For a pooled device, `ensure <ios|android> --prepare --worktree "<checkout-being-tested>"` fetches or builds the artifact before reserving the device. Hold the preparation host's `mobile` lease for that command; a pooled device reservation does not replace host capacity. Android preparation defaults to `x86_64`; add `--abi arm64-v8a` for an ARM target. Install into the owned AgentDevice session with the same ABI and source checkout, using `ensure <ios|android> --session <session> --config <file> --worktree "<checkout-being-tested>"` from that session's directory, passing the `--config` file from `device_open`'s `targetArgs`; without it a device pool's gateway refuses the install. `--metro <url>` also opens the client. When the host permits builds, Expo can use EAS for an iOS simulator if Xcode is unavailable.

Install before starting the bundler unless the user prohibits installation. On failure, follow the helper's recovery instructions. Treat build/cache output and session installation as separate milestones; begin application verification only after installation succeeds.

## Use an isolated backend

Reuse this task's healthy backend if it uses the checkout's isolated `.t3` home.
Otherwise run `vp run dev --home-dir .t3` from the repo root and keep its terminal
session. Read the backend port from the output. Use `.t3` for `<base-dir>` below.
Never run against `~/.t3/userdata`. The Browser panel is optional.

Test with meaningful project and thread data. Read the shared
[SQLite fixture reference](../test-t3-app/references/sqlite-fixtures.md) only
when inspecting or seeding SQLite. Stop the test server before fixture writes.

## Launch and pair

Both the bundler and backend must be reachable. For a backend on the device host,
use `http://127.0.0.1:<server-port>` on iOS or `http://10.0.2.2:<server-port>`
on Android emulators. Otherwise use the device-reachable origin. Keep pairing
credentials out of captures and replies.

### Expo (`apps/mobile`)

Cached iOS simulator clients use `com.t3tools.t3code.dev` with full capabilities; the helper forces `T3CODE_IOS_PERSONAL_TEAM=0`. Set that flag to `0` for Metro as well. Reduced-capability Personal Team builds use the separate local native build and matching Metro setup in [Mobile Apple Development Team](../../../FORK.md#mobile-apple-development-team).

Run `vp run dev:client` in `apps/mobile` or reuse this checkout's Metro with the matching configuration. Open its printed URL
with `open com.t3tools.t3code.dev <url>` and all returned target arguments.
Append `&disableAutoLaunch=1&disableFab=1` if developer chrome obscures the UI.

From the repo root, pass the returned executable and target arguments to the
Expo pairing helper. It creates a fresh credential and opens T3 Code Dev.

```bash
.agents/skills/test-t3-mobile/scripts/pair-client.sh \
  <server-port> <base-dir> <device-reachable-backend-origin> \
  "$agent_device_command" "${agent_device_target_args[@]}"
```

### Nitro (`apps/mobile-nitro`)

Install with `--app nitro`. Run `vp run start` in `apps/mobile-nitro`. Set
`url` to the device-reachable bundler URL. Skip the launch command below only
if a session install with `--metro <url>` already opened Nitro. For local installs
and sessions installed without `--metro`, run the command for your platform.

```bash
# iOS
"$agent_device_command" open com.t3tools.nitrotrial.dev --relaunch \
  --launch-args -NitroUIDevServerURL --launch-args "$url" "${agent_device_target_args[@]}"
# Android
"$agent_device_command" open com.t3tools.nitrotrial --relaunch \
  --launch-args --es --launch-args NitroUIDevServerURL --launch-args "$url" "${agent_device_target_args[@]}"
```

From the repo root, create a fresh link for the isolated backend:

```bash
T3CODE_PORT=<server-port> node apps/server/src/bin.ts auth pairing create \
  --base-dir <base-dir> --base-url <device-reachable-backend-origin> --ttl 15m
```

In [Add environment](../../../apps/mobile-nitro/src/features/settings/AddEnvironmentScreen.tsx),
paste the Pair URL into **Address**, then tap the checkmark to connect.
The Expo helper opens the wrong app here.

## Verify

Confirm the intended projects appear, exercise the affected flow, and capture evidence. Inspect the screenshots with `device_screenshot` for layout, visual hierarchy, touch ergonomics, and flow. Keep the app and environment while iterating. At teardown, remove the disposable connection, close the AgentDevice session, call `device_close`, and stop only your backend and Metro processes. Preserve the helper-managed native artifact cache for reuse across worktrees.

## Accessibility audit

For mobile UI changes, run the local `mobile:audit` CLI on the touched screens
with the session's AgentDevice launcher:

```bash
vp run mobile:audit capture --platform <ios|android> --screen <name> \
  --out /tmp/mobile-audit/after --agent-device "$agent_device_command" \
  -- "${agent_device_target_args[@]}"

# Compare against a base capture (exits non-zero on regressions):
vp run mobile:audit compare --before /tmp/mobile-audit/before \
  --after /tmp/mobile-audit/after --out /tmp/mobile-audit/diff \
  --fail-on-regression

# Or annotate a single capture when there is no baseline:
vp run mobile:audit report --dir /tmp/mobile-audit/after \
  --out /tmp/mobile-audit/report
```

Attach the generated `report.md` summary and annotated PNG(s) to your response
to the user (embedded by absolute file path) and to the PR description (uploaded
via `ghdrop` or forge assets; never commit generated audit artifacts).
