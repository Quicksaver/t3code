---
name: worktrees
description: Work from an assigned T3 Code worktree, including ordinary task execution, native source checks, upstream-control comparison, exact-source cross-host work, desktop and mobile runtime coordination, isolated devices, and teardown. This is the worktree subagent's contract, not orchestration guidance for dispatching or supervising subagents.
---

# Working in a T3 Code worktree

Ordinary source work, installs, typechecks, automated tests, and non-interactive web requests need no lease. Integrated UI automation uses a desktop or mobile runtime lease.

Shared orchestration lives on local `main` and `base/fork`. Resolve the host's `main` checkout from `git worktree list --porcelain` and run its current helpers against the assigned source checkout. Keep feature and fix branches standalone; report infrastructure failures to the orchestrator instead of copying helper fixes or dependency overrides into those branches. On another host, transfer the current helpers with their owning checkout before using them.

Load the global `$fleet` skill before operating another host. Before mobile native preparation or device interaction, load the main checkout's [$test-t3-mobile](../test-t3-mobile/SKILL.md), including its Windows preparation ordering. Then use the Device panel with its returned AgentDevice command.

## Glossary

- **Assigned worktree:** the Git checkout containing the source for your current task.
- **Runtime:** a host-bound interactive verification resource controlled by a lease. The runtime begins with native or UI preparation and ends after owned teardown. Ordinary source work, installs, focused checks, servers without UI automation, and non-interactive HTTP requests are outside it.
- **Desktop:** integrated web UI automation in one host's controlled browser renderer, regardless of whether the driver is collaborative preview, Playwright, or another fallback. Its resource name is `desktop`.
- **Mobile:** native preparation and interaction using one Android Emulator or iOS Simulator, including the backend, Metro, build, device, logs, and teardown. Its resource name is `mobile`.
- **Candidate:** one host-specific attempt to run a check that either eligible host can satisfy.
- **Request:** one queued attempt identified by a request ID. Equivalent candidates on different hosts share an ID; separate checks and resources use separate IDs.
- **Lease:** the holder record created when a request acquires capacity.
- **Owned:** created, started, opened, acquired, or staged by you for the current task.

## Native source checks and upstream control

Run typechecks and automated tests directly in the assigned worktree on its current host with the repository's normal commands. These checks need no runtime lease, mirror, or source transfer.

Before changing code to fix a typecheck or automated-test failure, obtain the upstream control result from the main checkout on the same host. Resolve `<main-worktree>` from the `git worktree list --porcelain` entry for `branch refs/heads/main`:

```sh
node "<main-worktree>/scripts/worktree-baseline.ts" ensure
```

The script alone installs and runs that host's control worktree. It caches results by control commit and host/toolchain fingerprint; simultaneous callers for the same host baseline wait for that one producer and receive the same manifest. Do not run checks in or otherwise modify the control worktree yourself.

If the control run stopped before the relevant test, ask the helper for that repository-relative file: `node "<main-worktree>/scripts/worktree-baseline.ts" ensure --test scripts/build-desktop-artifact.test.ts`. This runs only the selected file through its package configuration, caches its result separately, and records typechecking as not run. Existing full-control evidence remains intact.

Compare the assigned worktree failure with the same-host manifest and its referenced logs. An unexecuted check is missing evidence, not a passing control. Treat a failure as branch-caused only after the corresponding control check ran without that failure. Host-specific path, permission, process, filesystem, and locale failures remain when they also occur in the control result; leave those failures unchanged. If the match is unclear, compare the specific failure output before editing source or tests.

## Invariants

- Keep scratch files in your harness's session scratchpad, or in a task-named folder under the assigned worktree's ignored `.t3/` when you have none. Before reporting completion, delete the ones you own and list any you could not delete.
- Give each logical queue attempt a request ID in the form `<worktree-slug>-<resource>-<target>-<YYYYMMDDTHHMMSSZ>-<8-hex>`, for example `feature-login-mobile-host-race-20260901T142233Z-a1b2c3d4`. Derive `worktree-slug` from the assigned worktree directory name. Use `desktop` or `mobile` for the resource and `windows`, `mac`, `android`, `ios`, or `host-race` for the target. Normalize those fields to lowercase ASCII letters, digits, and hyphens, replacing any other run with one hyphen and trimming leading or trailing hyphens. Use the current UTC time and generate eight random hexadecimal characters. This format is safe in Git refs and Windows filenames. Equivalent host candidates share the same ID. Every later attempt, separate platform, and separate resource gets a new ID. The command-line helper rejects unscoped acquisition and release.
- Hold at most one runtime lease at a time. A mobile stream may briefly add the desktop lease only while the stream is visible in that renderer.
- Start runtime preparation and UI interaction only after acquisition is confirmed and every other request you own has exited or released a near-simultaneous hold.
- Keep a waiting request unchanged until it acquires. Queue age is never a reason to cancel, replace, or rephase it.
- Run every integrated desktop or web UI driver under that host's `desktop` lease. Collaborative preview, Playwright, Chrome control, and other browser fallbacks follow the same limit.
- Transfer exact source through unique refs and transfer files. Shared `FETCH_HEAD` is never part of concurrent source staging.
- Release a path-scoped lease before deleting the temporary worktree path that owns it.

## Hosts and exact source

- Windows Desktop normally owns the persistent project worktrees and Android Emulator runtime.
- MacBook Pro retains the main checkout and supplies iOS Simulator verification over SSH.
- A missing checkout on an eligible host does not remove that host from consideration. Materialize the initiating worktree's exact committed and uncommitted state in a task-owned linked worktree there.

Never build an unrelated pre-existing checkout because it is convenient.

### Stage Windows source on the Mac safely

Finish source staging before entering a Mac mobile queue.

1. Record the expected source `HEAD`, `git diff --binary HEAD`, and the untracked-file list from the assigned Windows worktree.
2. Create a request-specific source ref such as `refs/t3-worktree-transfer/<request-id>` and a request-specific bundle path. Point that ref at the expected `HEAD` and bundle the ref:

   ```sh
   git -C "<source-worktree>" update-ref "refs/t3-worktree-transfer/<request-id>" "<expected-sha>"
   git -C "<source-worktree>" bundle create "<request-id>.bundle" "refs/t3-worktree-transfer/<request-id>"
   ```

3. Transfer the uniquely named bundle and any task-owned patch or untracked payload to the Mac.
4. Fetch with `--no-write-fetch-head` into the same unique namespaced ref. Never read or write shared `FETCH_HEAD`:

   ```sh
   git -C ~/Sites/t3code fetch --no-write-fetch-head "/tmp/<request-id>.bundle" "refs/t3-worktree-transfer/<request-id>:refs/t3-worktree-transfer/<request-id>"
   ```

5. Create or recreate the deterministic task worktree from that explicit ref, apply the task-owned patch and untracked payload when present, and register the worktree with T3 Code.
6. Require the Mac worktree `HEAD` to equal the recorded SHA. When the source was dirty, require its binary diff and untracked-file manifest to match the Windows source before requesting capacity.

Include your request ID in every transfer ref and filename. At final teardown, remove your temporary worktree first. Then delete only the refs and transfer artifacts named by your request ID on both hosts.

## Host-local capacities

Run `scripts/worktree-runtime-slot.ts` from the main checkout on the host whose runtime will be used. Each host provides:

- `mobile`: two holders.
- `desktop`: one holder.

When current helpers are staged in a task-owned checkout on another host, make that helper checkout's `.t3` entry a directory link to the existing real `.t3` directory in the persistent host main checkout. Before requesting capacity, verify that the helper entry is the link, the host main entry is the real directory, and both have the same filesystem `realpath`. The helper stores its lease ledger beside its source and replaces the ledger file atomically, so linking only `worktree-runtime-slots.json` does not share coordination. Use the same helper checkout for acquisition, status, cancellation, and release. Keep application runtime state in the assigned source worktree's own `.t3` or an explicitly isolated home outside the helper checkout. At teardown, after releasing every lease, unlink only the helper checkout's `.t3` symlink or junction entry, preserving its target and contents, before removing the helper checkout.

Native helper calls, including `check`, `ensure`, and `ensure ... --prepare`, run under the preparation host's `mobile` lease. On Windows even an Expo Android cache hit can require dependency normalization before fingerprinting. A pooled provider's device reservation is separate from this host lease. Preparing before reserving a pooled device still requires host capacity. For a preparation-only run, release the host lease after the helper and every owned preparation process exit.

The web server itself has no queue. Worktree-local `.t3` state and the actual ports printed by `dev-runner` isolate parallel servers. The `desktop` lease begins when integrated UI automation starts, regardless of the browser driver.

Every acquisition and release uses the same request ID:

```sh
node scripts/worktree-runtime-slot.ts acquire mobile --worktree "<worktree>" --request-id "<request-id>"
node scripts/worktree-runtime-slot.ts release mobile --worktree "<worktree>" --request-id "<request-id>"
node scripts/worktree-runtime-slot.ts acquire desktop --worktree "<worktree>" --request-id "<request-id>"
node scripts/worktree-runtime-slot.ts release desktop --worktree "<worktree>" --request-id "<request-id>"
```

Invoke each acquisition once and retain the yielded process. `Ctrl+C` is an interruption, not a queue-management technique. The helper cancels a request-scoped acquisition on `SIGINT` or `SIGTERM`; inspect `status` before continuing after any interrupted command.

Hold `mobile` from native preparation through device, backend, Metro, application, and log teardown. Hold `desktop` for the complete integrated UI interaction block, including pairing and fallback automation.

## Opportunistic scheduling

Enter all queues for checks that are ready to run instead of completing one resource class before joining another.

For example, when you still need desktop and mobile verification, concurrently submit the Windows desktop request plus the eligible mobile candidates. The first confirmed acquisition selects the next check:

1. Treat the first acquisition as provisional. Do not start its runtime yet.
2. Cancel every other pending request you own. If another candidate acquired nearly simultaneously, cancellation must release that matching holder.
3. Wait until every losing acquisition reports `Cancelled` and verify that you hold only the selected lease.
4. Run and tear down the selected check, then release its lease.
5. Re-enter the queues for every required check still missing.

This applies when both Android and iOS are required. Submit platform-specific requests concurrently, run whichever acquires first, then requeue the other platform after releasing the winner. Release every other lease before starting the selected runtime.

Cancellation is appropriate only because another request you own won, the corresponding check is no longer required, or the task was explicitly stopped. Contention and non-FIFO service are normal. Leave the original request and acquisition process alive for any length of wait.

## Equivalent-host races

For representative mobile verification, race Windows Android against macOS iOS. Generate one request ID for the equivalent candidates and start the same resource acquisition concurrently on both host-local paths.

When one host acquires, retain the other acquisition until the provisional winner passes its host-readiness check. Then cancel the loser with the exact request ID:

```sh
node scripts/worktree-runtime-slot.ts cancel <mobile|desktop> --worktree "<losing-host-worktree>" --request-id "<request-id>"
```

Wait for `Cancelled`, including when both hosts acquired nearly simultaneously. Start the winner only after the losing holder is absent.

For a platform-specific requirement, acquire only that host. When Android and iOS are both required, use separate platform request IDs and the opportunistic scheduling rule above.

## Android worktree AVDs

After acquiring Windows mobile capacity, provision or resolve the selected worktree's persistent AVD from Windows main:

```powershell
Set-Location -LiteralPath '<windows-main>'
$avdName = node scripts\worktree-android-avd.ts ensure --worktree '<windows-worktree>'
```

The AVD helper derives a stable name from the canonical worktree path, uses the already-installed Android 16/API 36 Google APIs x86_64 image, records exact ownership, and disables Quick Boot snapshot loading and saving. It fails without installing anything when the required system image is absent. A missing system-image `devices.xml` warning is non-blocking when `ensure` returns an AVD name. Find that AVD through `device_list` and open its exact host/device entry with `device_open`. Retain the returned AgentDevice command and target arguments. Use the actual ADB serial for native-client checks; never infer it from an emulator port.

The AVD's user data persists for that worktree. Clear only the T3 Code Dev package data when the test needs clean app state. At teardown close the owned AgentDevice session and Device panel with `device_close`, preserve the worktree AVD, and stop only owned backend and Metro processes.

After the Device panel opens the AVD, verify or build its native client from the assigned worktree:

```powershell
node "<main-worktree>/scripts/mobile-native-client.ts" ensure android <adb-serial> --worktree "<assigned-worktree>"
```

For Nitro, add `--app nitro` to Android and iOS helper commands and use the Nitro launch and pairing instructions in `$test-t3-mobile`. Nitro uses its own native projects. For either client, report an unresolved remote-only miss from the helper. `T3_NATIVE_CLIENT_BUILD=remote` or `~/.config/t3-task-cache/remote-only` can prevent local builds.

For Expo Android, the native-client helper checks the installed binary, then reuses an artifact from the local or shared cache before building. Windows dependency normalization precedes fingerprinting even when assembly can be skipped. Artifact keys include the native fingerprint and Android ABI, so `x86_64` and `arm64-v8a` APKs stay distinct. When the helper builds Expo Android locally, it invokes `worktree-android-build.ts assemble --worktree <path> --abi <abi>` without a device; after successful assembly and fingerprint verification the helper caches the APK and installs it on the selected ADB serial. Failed assembly never publishes a leftover APK.

Both wrapper modes run the ordinary install and no-install Expo clean prebuild, configure owned short CMake staging, prepare worktree-local hoisted dependencies, and verify the target checkout's autolinked native paths. `assemble --abi` then invokes Gradle's `app:assembleDebug` with the requested architecture. The separate `build --device <avd-name>` mode resolves the target checkout's Expo CLI and calls `run:android --no-bundler` for that AVD. Keep preparation immediately before the final Gradle or Expo invocation; the ordinary pnpm content store remains tool-managed.

Use the wrapper as one operation. A Vite+ task, package-manager install, or another clean prebuild between dependency preparation and Gradle can recreate long `.pnpm` paths. The wrapper recognizes the exact `build.ninja still dirty after 100 tries` failure only after Gradle exits, removes only generated CMake state owned by that worktree, verifies dependency paths again, and retries the direct build once. A second failure is final. Keep the canonical worktree path throughout; drive-letter substitution does not shorten paths already recorded by CMake and removing that drive while Gradle runs corrupts its outputs.

Only direct `build --device` takes an AVD name. The cache helper installs its artifact using the selected ADB serial. Use AgentDevice for UI interaction and deep links. Put disposable backend state and seeded projects in the Windows system temporary directory outside Metro's watched worktree.

For Expo Android, start Metro separately with `--max-workers 2` to limit Windows file pressure. Wait for its listening URL before opening the development-client deep link.

If Expo Android's Metro reports `EMFILE: too many open files` after the first bundle, restart only the affected worktree's Metro. Match the listener on the selected port to a command line containing that worktree and `expo start`. A terminal interrupt can leave the Expo child alive, so stop that verified child when the port remains occupied. Restart Metro from the same worktree with the same development identity, port, and `--max-workers 2`, wait for `/status` to report `packager-status:running`, then reopen the exact development-client URL. Keep the existing Metro cache unless the restarted process proves it stale or corrupt. Close an open Expo developer menu with its close control. **Reload** requests another bundle.

Generated Android projects, intermediate APK outputs, Metro caches, and dependencies remain checkout-local or tool-managed. The wrapper's CMake staging directory at `<worktree-drive>:/.t3code-android-cxx/<worktree-hash>` has an ownership marker and may persist as the worktree's build cache. Completed native artifacts live in the helper-managed `~/.cache/t3code/native-clients/artifacts` cache and may be reused across checkouts. Preserve that cache during task teardown; keep native build inputs and staging tied to the assigned source.

## iOS worktree assets

Select an available simulator on the Mac through `device_list`. Concurrent jobs use distinct simulator IDs. After acquiring mobile capacity, call `device_open` and retain its exact AgentDevice command and target arguments. The Device panel owns streaming; use `device_screenshot` for evidence.

Run `node "<main-worktree>/scripts/mobile-native-client.ts" ensure ios <udid> --worktree "<exact-source-checkout>"` on the Mac. The helper reuses a compatible installed client or a cached arm64 simulator artifact. For Nitro, add `--app nitro` and follow `$test-t3-mobile` for launch and pairing. Report an unresolved remote-only miss for either client. When local builds are allowed, the Expo helper owns clean prebuild, CocoaPods, Xcode assembly, and scoped temporary DerivedData. Generated `ios` and Pods remain checkout-local. Without Xcode, Expo can use the `development-simulator` EAS profile.

The cached Expo helper forces `T3CODE_IOS_PERSONAL_TEAM=0` and uses `com.t3tools.t3code.dev` with full capabilities. Set the same flag to `0` for Metro and use `vp run dev:client` from `apps/mobile`. The fork's reduced-capability Personal Team workflow uses the explicit local native build and matching Metro configuration documented under [Mobile Apple Development Team](../../../FORK.md#mobile-apple-development-team).

At teardown, remove the disposable connection, close the owned AgentDevice session and Device panel, then stop owned backend and Metro processes before releasing the lease. Remove a temporary source worktree only after release. Preserve pre-existing simulators and unrelated build caches.

## Teardown order

Apply this order on success, failure, blocker, or explicit stop:

1. Close owned AgentDevice sessions and Device panels for mobile devices. Stop only owned backend, Metro, build, stream, log, preview, and browser processes.
2. Verify owned ports, tabs, devices, and mappings are gone.
3. Release every held lease with its exact resource, worktree path, and request ID. Confirm that you have no holder or request in the host ledger.
4. Remove the temporary source worktree only after release succeeds.
5. Remove your temporary ref and transfer artifacts.

If release reports that the worktree is not active, recreate the same exact-path worktree from the pinned ref, release the matching request, and remove the worktree again. Use only request-scoped cleanup while another one of your checks is live.

## Destructive Git experiments

When browser or preview debugging requires destructive Git experiments, use `$disposable-git` for the sandbox and deletion boundary.
