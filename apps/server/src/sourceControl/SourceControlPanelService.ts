import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import {
  GitCommandError,
  type VcsPanelAddRemoteInput,
  type VcsPanelBranchActionInput,
  type VcsPanelBranchCommitsInput,
  type VcsPanelBranchCommitsResult,
  type VcsPanelBranchDetails,
  type VcsPanelBranchDetailsInput,
  type VcsPanelCommitActionInput,
  type VcsPanelCommitInput,
  type VcsPanelCommitFilesInput,
  type VcsPanelCommitFilesResult,
  type VcsPanelCompareInput,
  type VcsPanelCompareResult,
  type VcsPanelDeleteBranchInput,
  type VcsPanelFileActionInput,
  type VcsPanelFileChange,
  type VcsPanelFileDiffInput,
  type VcsPanelFileDiffResult,
  type VcsPanelFetchAllRemotesInput,
  type VcsPanelRemoteInput,
  type VcsPanelRefActionInput,
  type VcsPanelSnapshotInput,
  type VcsPanelSnapshotResult,
  type VcsPanelStashDetails,
  type VcsPanelStashDetailsInput,
  type VcsPanelStashInput,
  type VcsPanelUndoCommitInput,
  type VcsPanelWorktreeChangeSet,
  type VcsPanelWorkingTreeFileEnrichmentInput,
  type VcsPanelWorkingTreeFileEnrichmentResult,
  type VcsPullResult,
  type VcsRef,
} from "@t3tools/contracts/git";
import { DEFAULT_SOURCE_CONTROL_ALL_REMOTES_FETCH_INTERVAL } from "@t3tools/contracts/settings";
import {
  getBackgroundActivityPresetSettings,
  resolveServerBackgroundActivitySettings,
} from "@t3tools/shared/backgroundActivitySettings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as KeyedLock from "@t3tools/shared/KeyedLock";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import { sanitizeErrorCause } from "../diagnostics/ErrorCause.ts";
import { canonicalizeExistingPath } from "../utils/CanonicalPath.ts";
import { GitWorkflowService } from "../git/GitWorkflowService.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import {
  makeSourceControlRepositoryInstructionReader,
  makeSourceControlWritingPolicyResolver,
} from "../textGeneration/SourceControlWriting.ts";
import {
  GitVcsDriver,
  type ExecuteGitInput,
  type ExecuteGitProgress,
  type ExecuteGitResult,
} from "../vcs/GitVcsDriver.ts";
import {
  readGitOperationPaths,
  upstreamRefreshEnvironment,
  watchPrePushHook,
} from "../vcs/GitVcsDriverCore.ts";
import * as VcsStatusBroadcaster from "../vcs/VcsStatusBroadcaster.ts";
import { panelFetchOverridesHostLock } from "./SourceControlPanelFetchPolicy.ts";
import { SourceControlProviderRegistry } from "./SourceControlProviderRegistry.ts";
import { makeSourceControlPanelActions } from "./SourceControlPanelActions.ts";
import {
  parseFileChangesFromNumstat,
  parseLocalBranches,
  parseNameStatus,
  parseRemoteBranches,
  parseRemoteVerbose,
  parseStashes,
  parseWorktreeBranchEntries,
  parseWorktreeBranchPaths,
  uniquePaths,
  type WorktreeBranchEntry,
} from "./SourceControlPanelParsers.ts";
import { GitManager, type GitBranchPullRequest } from "../git/GitManager.ts";
import { makeSourceControlPanelReaders } from "./SourceControlPanelReaders.ts";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import {
  mergeNumstats,
  panelStatusFromLocal,
  parseNumstat,
  fileChangesRelativeToCwd,
  untrackedPathsFromPorcelain,
  unstagedFilesFromPorcelainStatus,
} from "./SourceControlPanelStatusParsers.ts";
const isGitCommandError = Schema.is(GitCommandError);
const SNAPSHOT_PULL_REQUEST_REFRESH_BUDGET = Duration.seconds(1);
const SIBLING_READ_BUDGET = Duration.seconds(2);
const LOCAL_BRANCHES_WITH_WORKTREE_PATH_ARGS = [
  "branch",
  "--format=%(refname:lstrip=2)%09%(HEAD)%09%(worktreepath)%09%(committerdate:iso-strict)%09%(upstream:lstrip=2)%09%(upstream:track)%09%(upstream:remotename)%09%(objectname)",
] as const;
const LOCAL_BRANCHES_WITHOUT_WORKTREE_PATH_ARGS = [
  "branch",
  "--format=%(refname:lstrip=2)%09%(HEAD)%09%09%(committerdate:iso-strict)%09%(upstream:lstrip=2)%09%(upstream:track)%09%(upstream:remotename)%09%(objectname)",
] as const;

interface PanelSnapshotCacheState {
  readonly nextRequestId: number;
  readonly latestRequestByCwd: ReadonlyMap<string, number>;
  readonly latestFullRequestByCwd: ReadonlyMap<string, number>;
  readonly completedFullRequestByCwd: ReadonlyMap<string, number>;
  readonly snapshotsByCwd: ReadonlyMap<string, VcsPanelSnapshotResult>;
}

const PANEL_SNAPSHOT_CACHE_CAPACITY = 64;

function setBoundedMapEntry<K, V>(
  source: ReadonlyMap<K, V>,
  key: K,
  value: V,
  capacity: number,
): ReadonlyMap<K, V> {
  const next = new Map(source);
  next.delete(key);
  next.set(key, value);
  while (next.size > capacity) {
    const oldestKey = next.keys().next().value;
    if (oldestKey === undefined) break;
    next.delete(oldestKey);
  }
  return next;
}

export class SourceControlPanelService extends Context.Service<
  SourceControlPanelService,
  {
    readonly snapshot: (
      input: VcsPanelSnapshotInput,
    ) => Effect.Effect<VcsPanelSnapshotResult, GitCommandError>;
    readonly branchDetails: (
      input: VcsPanelBranchDetailsInput,
    ) => Effect.Effect<VcsPanelBranchDetails, GitCommandError>;
    readonly commitFiles: (
      input: VcsPanelCommitFilesInput,
    ) => Effect.Effect<VcsPanelCommitFilesResult, GitCommandError>;
    readonly branchCommits: (
      input: VcsPanelBranchCommitsInput,
    ) => Effect.Effect<VcsPanelBranchCommitsResult, GitCommandError>;
    readonly stashDetails: (
      input: VcsPanelStashDetailsInput,
    ) => Effect.Effect<VcsPanelStashDetails, GitCommandError>;
    readonly stageFiles: (input: VcsPanelFileActionInput) => Effect.Effect<void, GitCommandError>;
    readonly unstageFiles: (input: VcsPanelFileActionInput) => Effect.Effect<void, GitCommandError>;
    readonly discardFiles: (input: VcsPanelFileActionInput) => Effect.Effect<void, GitCommandError>;
    readonly enrichWorkingTreeFiles: (
      input: VcsPanelWorkingTreeFileEnrichmentInput,
    ) => Effect.Effect<VcsPanelWorkingTreeFileEnrichmentResult, GitCommandError>;
    readonly readFileDiff: (
      input: VcsPanelFileDiffInput,
    ) => Effect.Effect<VcsPanelFileDiffResult, GitCommandError>;
    readonly commitStaged: (input: VcsPanelCommitInput) => Effect.Effect<void, GitCommandError>;
    readonly pullBranch: (
      input: VcsPanelBranchActionInput,
    ) => Effect.Effect<VcsPullResult, GitCommandError>;
    readonly pushBranch: (input: VcsPanelBranchActionInput) => Effect.Effect<void, GitCommandError>;
    readonly deleteBranch: (
      input: VcsPanelDeleteBranchInput,
    ) => Effect.Effect<void, GitCommandError>;
    readonly undoLatestCommit: (
      input: VcsPanelUndoCommitInput,
    ) => Effect.Effect<void, GitCommandError>;
    readonly revertCommit: (
      input: VcsPanelCommitActionInput,
    ) => Effect.Effect<void, GitCommandError>;
    readonly checkoutCommit: (
      input: VcsPanelCommitActionInput,
    ) => Effect.Effect<{ readonly refName: string }, GitCommandError>;
    readonly createBranchFromCommit: (
      input: VcsPanelCommitActionInput,
    ) => Effect.Effect<{ readonly refName: string }, GitCommandError>;
    readonly mergeBranchIntoCurrent: (
      input: VcsPanelRefActionInput,
    ) => Effect.Effect<void, GitCommandError>;
    readonly rebaseCurrentOnto: (
      input: VcsPanelRefActionInput,
    ) => Effect.Effect<void, GitCommandError>;
    readonly fetchBranch: (
      input: VcsPanelBranchActionInput,
    ) => Effect.Effect<void, GitCommandError>;
    readonly fetchRemote: (input: VcsPanelRemoteInput) => Effect.Effect<void, GitCommandError>;
    readonly fetchAllRemotes: (
      input: VcsPanelFetchAllRemotesInput,
    ) => Effect.Effect<boolean, GitCommandError>;
    readonly addRemote: (input: VcsPanelAddRemoteInput) => Effect.Effect<void, GitCommandError>;
    readonly removeRemote: (input: VcsPanelRemoteInput) => Effect.Effect<void, GitCommandError>;
    readonly createStash: (input: VcsPanelStashInput) => Effect.Effect<void, GitCommandError>;
    readonly applyStash: (input: VcsPanelStashInput) => Effect.Effect<void, GitCommandError>;
    readonly popStash: (input: VcsPanelStashInput) => Effect.Effect<void, GitCommandError>;
    readonly dropStash: (input: VcsPanelStashInput) => Effect.Effect<void, GitCommandError>;
    readonly compare: (
      input: VcsPanelCompareInput,
    ) => Effect.Effect<VcsPanelCompareResult, GitCommandError>;
  }
>()("t3/sourceControl/SourceControlPanelService") {}

function commandLabel(args: readonly string[]): string {
  return `git ${args.join(" ")}`;
}

function gitError(
  operation: string,
  cwd: string,
  args: readonly string[],
  detail: string,
  cause?: unknown,
) {
  return new GitCommandError({
    operation,
    command: commandLabel(args),
    cwd,
    detail,
    ...(cause === undefined ? {} : { cause: sanitizeErrorCause(cause) }),
  });
}

function asGitCommandError(operation: string, cwd: string, args: readonly string[]) {
  return (cause: unknown) =>
    isGitCommandError(cause)
      ? cause
      : gitError(operation, cwd, args, "Source control operation failed.", cause);
}

const MAX_GIT_FAILURE_DETAIL_LENGTH = 2_000;
// Userinfo may itself contain `@`; everything up to the last one before the host goes.
const URL_WITH_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/]+@/giu;

/**
 * Builds the user-facing failure for a nonzero Git exit from Git's own explanation. Output can
 * echo credential-bearing remote URLs, and Git explains the outcome last, so keep a redacted tail.
 */
function nonZeroExitError(
  operation: string,
  cwd: string,
  args: readonly string[],
  result: ExecuteGitResult,
  hookFailure?: string | null,
) {
  const output = (result.stderr.trim() || result.stdout.trim()).replace(URL_WITH_USERINFO, "$1");
  return new GitCommandError({
    operation,
    command: commandLabel(args),
    cwd,
    ...(hookFailure ? { reason: "push_hook_failed" as const } : {}),
    detail:
      hookFailure ??
      (output.length === 0
        ? "Git command exited with a non-zero status."
        : output.length <= MAX_GIT_FAILURE_DETAIL_LENGTH
          ? output
          : `…${output.slice(-MAX_GIT_FAILURE_DETAIL_LENGTH)}`),
    exitCode: result.exitCode,
    stdoutLength: result.stdout.length,
    stderrLength: result.stderr.length,
  });
}

function isUnsupportedWorktreePathFormat(detail: string) {
  detail = detail.toLowerCase();
  return detail.includes("worktreepath") && detail.includes("unknown field");
}

export interface PanelGitOptions {
  readonly allowNonZeroExit?: boolean;
  readonly stdin?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly progress?: ExecuteGitProgress;
  readonly privateLfs?: boolean;
  readonly displayDiff?: NonNullable<ExecuteGitInput["displayDiff"]>;
}

export type RunPanelGit = (
  operation: string,
  cwd: string,
  args: readonly string[],
  options?: PanelGitOptions,
) => Effect.Effect<string, GitCommandError>;

const make = Effect.fn("makeSourceControlPanelService")(function* () {
  const platform = yield* HostProcess.Platform;
  const digest = yield* Digest.Digest;
  const fileSystem = yield* FileSystem.FileSystem;
  const git = yield* GitVcsDriver;
  const path = yield* Path.Path;
  const workflow = yield* GitWorkflowService;
  const gitManager = yield* GitManager;
  const serverSettings = yield* ServerSettingsService;
  const sourceControlProviders = Option.getOrUndefined(
    yield* Effect.serviceOption(SourceControlProviderRegistry),
  );
  const sourceControlRateLimits = Option.getOrUndefined(
    yield* Effect.serviceOption(SourceControlRateLimit.SourceControlRateLimit),
  );
  const textGeneration = Option.getOrUndefined(yield* Effect.serviceOption(TextGeneration));
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const projects = Option.getOrUndefined(yield* Effect.serviceOption(ProjectStore.ProjectStoreV2));
  const statusBroadcaster = yield* VcsStatusBroadcaster.VcsStatusBroadcaster;
  const backgroundPolicy = yield* BackgroundPolicy.BackgroundPolicy;

  const runResult = (
    operation: string,
    cwd: string,
    args: readonly string[],
    options?: PanelGitOptions & { readonly pushes?: boolean },
  ) =>
    git
      .execute({
        operation,
        cwd,
        args,
        ...options,
        maxOutputBytes: 8 * 1024 * 1024,
        appendTruncationMarker: true,
      })
      .pipe(Effect.mapError(asGitCommandError(operation, cwd, args)));

  // The driver rejects a nonzero exit without its output, so always request the raw result and
  // apply the caller's failure policy here, where Git's explanation is still available.
  const run = Effect.fnUntraced(function* (
    operation: string,
    cwd: string,
    args: readonly string[],
    options?: PanelGitOptions,
  ) {
    const prePush =
      args[0] === "push"
        ? watchPrePushHook(
            options?.progress,
            operation === "vcs.panel.deleteRemoteBranch"
              ? "Retry deleting the remote branch from a terminal to see the hook's output."
              : undefined,
          )
        : null;
    const result = yield* runResult(operation, cwd, args, {
      ...options,
      ...(prePush ? { pushes: true, progress: prePush.progress } : {}),
      allowNonZeroExit: true,
    });
    if (options?.allowNonZeroExit || result.exitCode === 0) return result.stdout;
    return yield* nonZeroExitError(operation, cwd, args, result, prePush?.failedDetail());
  });

  const snapshotCacheRef = yield* Ref.make<PanelSnapshotCacheState>({
    nextRequestId: 0,
    latestRequestByCwd: new Map(),
    latestFullRequestByCwd: new Map(),
    completedFullRequestByCwd: new Map(),
    snapshotsByCwd: new Map(),
  });

  const sourceControlAllRemotesFetchInterval = serverSettings.getSettings.pipe(
    Effect.map(
      (settings) =>
        resolveServerBackgroundActivitySettings(settings).sourceControlAllRemotesFetchInterval,
    ),
    Effect.orElseSucceed(() => DEFAULT_SOURCE_CONTROL_ALL_REMOTES_FETCH_INTERVAL),
  );

  const fetchAllRemotesCache = yield* Cache.makeWith(
    (gitCommonDir: string) => {
      const fetchCwd =
        path.basename(gitCommonDir) === ".git" ? path.dirname(gitCommonDir) : gitCommonDir;
      return Effect.gen(function* () {
        const interval = yield* sourceControlAllRemotesFetchInterval;
        const refsBefore = yield* git.readStatusRefreshRefs(fetchCwd);
        const operation = "vcs.panel.fetchAllRemotes";
        const args = [
          "--git-dir",
          gitCommonDir,
          "fetch",
          "--all",
          // Repeated panel refreshes must not restart failed repacks on every fetch.
          "--no-auto-gc",
        ];
        const { result } = yield* Effect.gen(function* () {
          // A nonzero Git exit can still move some remotes. Compare before reporting the error.
          const result = yield* runResult(operation, fetchCwd, args, {
            env: yield* upstreamRefreshEnvironment,
            allowNonZeroExit: true,
          });
          const refsAfter = refsBefore === null ? null : yield* git.readStatusRefreshRefs(fetchCwd);
          return { result, refsAfter };
        }).pipe(
          // A coalesced list can predate an external fetch even when ours moved nothing.
          Effect.onExit((exit) =>
            git.invalidateRefs(fetchCwd, {
              listOnly:
                Exit.isSuccess(exit) && refsBefore !== null && exit.value.refsAfter === refsBefore,
            }),
          ),
        );
        if (result.exitCode !== 0)
          return yield* nonZeroExitError(operation, fetchCwd, args, result);
        return interval;
      });
    },
    {
      capacity: 128,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? exit.value : Duration.seconds(5)),
    },
  );

  // Cached fetches expire by the interval they ran under, so only a new interval drops them.
  yield* Stream.concat(
    Stream.fromEffect(sourceControlAllRemotesFetchInterval),
    serverSettings.streamChanges.pipe(
      Stream.map(
        (settings) =>
          resolveServerBackgroundActivitySettings(settings).sourceControlAllRemotesFetchInterval,
      ),
    ),
  ).pipe(
    Stream.changes,
    Stream.drop(1),
    Stream.runForEach(() => Cache.invalidateAll(fetchAllRemotesCache)),
    Effect.forkScoped,
  );

  const resolveGitCommonDir = Effect.fn("SourceControlPanelService.resolveGitCommonDir")(function* (
    cwd: string,
  ) {
    const commonDir = (yield* run("vcs.panel.resolveGitCommonDir", cwd, [
      "rev-parse",
      "--git-common-dir",
    ])).trim();
    return path.isAbsolute(commonDir) ? commonDir : path.resolve(cwd, commonDir);
  });

  const stashLocks = yield* KeyedLock.make<string>();
  const withStashMutation = Effect.fn("SourceControlPanel.withStashMutation")(function* <A, E>(
    cwd: string,
    effect: Effect.Effect<A, E>,
  ) {
    const commonDir = yield* canonicalizeExistingPath(fileSystem, yield* resolveGitCommonDir(cwd));
    return yield* stashLocks.withLock(commonDir, effect);
  });

  const fetchAllRemotes: SourceControlPanelService["Service"]["fetchAllRemotes"] = Effect.fn(
    "fetchAllRemotes",
  )(function* (input) {
    if (input.force !== true) {
      const interval = yield* sourceControlAllRemotesFetchInterval;
      if (Duration.isZero(interval)) return false;
    }
    const gitCommonDir = yield* resolveGitCommonDir(input.cwd);
    if (input.force === true) {
      yield* Cache.invalidate(fetchAllRemotesCache, gitCommonDir);
    } else if (Option.isSome(yield* Cache.getOption(fetchAllRemotesCache, gitCommonDir))) {
      return false;
    }
    yield* Cache.get(fetchAllRemotesCache, gitCommonDir);
    return true;
  });

  const withTemporaryIntentToAddIndex = Effect.fn(
    "SourceControlPanel.withTemporaryIntentToAddIndex",
  )(function* <A, E>(
    input: {
      readonly cwd: string;
      readonly paths: readonly string[];
      readonly operations: {
        readonly gitIndexPath: string;
        readonly tempIndexReadTree: string;
        readonly tempIndexIntentToAdd: string;
      };
    },
    body: (env: NodeJS.ProcessEnv) => Effect.Effect<A, E>,
  ) {
    const gitIndexPath = (yield* run(input.operations.gitIndexPath, input.cwd, [
      "rev-parse",
      "--git-path",
      "index",
    ])).trim();
    const sourceIndexPath = path.isAbsolute(gitIndexPath)
      ? gitIndexPath
      : path.resolve(input.cwd, gitIndexPath);
    const tempDir = yield* fileSystem.makeTempDirectory({ prefix: "t3-vcs-index-" });
    return yield* Effect.gen(function* () {
      const tempIndexPath = path.join(tempDir, "index");
      const env = { GIT_INDEX_FILE: tempIndexPath } satisfies NodeJS.ProcessEnv;
      yield* fileSystem.copyFile(sourceIndexPath, tempIndexPath).pipe(
        Effect.catch(() =>
          run(input.operations.tempIndexReadTree, input.cwd, ["read-tree", "HEAD"], {
            env,
          }).pipe(Effect.ignore),
        ),
      );
      yield* run(
        input.operations.tempIndexIntentToAdd,
        input.cwd,
        ["--literal-pathspecs", "add", "-N", "--pathspec-from-file=-", "--pathspec-file-nul"],
        // A deleted row can compare against thousands of untracked rename candidates.
        // Keep those literal paths off the platform-limited process command line.
        { env, stdin: `${input.paths.join("\0")}\0` },
      ).pipe(Effect.asVoid);
      return yield* body(env);
    }).pipe(
      Effect.ensuring(
        fileSystem.remove(tempDir, { recursive: true, force: true }).pipe(Effect.ignore),
      ),
    );
  });

  // A HEAD-only index read from a tree carries no stat data, so every later status, diff, or commit
  // hook rehashes the whole checkout (minutes on large Windows repositories). Single-tree reset keeps
  // the real index's stat data for unchanged entries. The copy keeps the source's older timestamp so
  // Git still re-checks entries written in the same second (racy-clean files).
  const seedIndexAtHead = Effect.fn("SourceControlPanel.seedIndexAtHead")(function* (
    cwd: string,
    physicalCwd: string,
    tempIndexPath: string,
    env: NodeJS.ProcessEnv,
  ) {
    return yield* Effect.gen(function* () {
      const gitIndexPath = (yield* run("vcs.panel.commitStaged.indexPath", cwd, [
        "rev-parse",
        "--git-path",
        "index",
      ])).replace(/\n$/, "");
      const sourceIndexPath = path.resolve(physicalCwd, gitIndexPath);
      const { mtime } = yield* fileSystem.stat(sourceIndexPath);
      if (Option.isNone(mtime)) return false;
      const indexTime = Math.floor((mtime.value.getTime() - 1) / 1000);
      if (indexTime <= 0) return false;
      yield* fileSystem.copyFile(sourceIndexPath, tempIndexPath);
      yield* fileSystem.utimes(tempIndexPath, indexTime, indexTime);
      yield* run(
        "vcs.panel.commitStaged.tempIndexResetToHead",
        cwd,
        ["-c", "core.splitIndex=false", "read-tree", "--reset", "HEAD"],
        { env },
      );
      yield* fileSystem.utimes(tempIndexPath, indexTime, indexTime);
      return true;
    }).pipe(
      // The caller's plain tree read replaces whatever a failed seed left in the temporary index.
      Effect.orElseSucceed(() => false),
    );
  });

  const withTemporarySelectedIndex = Effect.fn("SourceControlPanel.withTemporarySelectedIndex")(
    function* <A, E>(
      cwd: string,
      paths: readonly string[],
      body: (env: NodeJS.ProcessEnv) => Effect.Effect<A, E>,
    ) {
      const operationHeads = [
        { head: "MERGE_HEAD", operation: "merge" },
        { head: "CHERRY_PICK_HEAD", operation: "cherry-pick" },
        { head: "REVERT_HEAD", operation: "revert" },
        // A conflicted multi-commit `cherry-pick --no-commit` writes only the sequencer.
        { head: "sequencer", operation: "cherry-pick or revert" },
      ] as const;
      const headPaths = yield* readGitOperationPaths(operationHeads, (args) =>
        run("vcs.panel.commitStaged.mergeHead", cwd, args),
      );
      // Git resolves relative operation paths from the physical directory behind a project symlink.
      const physicalCwd = yield* canonicalizeExistingPath(fileSystem, cwd);
      // Reftable keeps CHERRY_PICK_HEAD and REVERT_HEAD as refs with no file under .git. A
      // same-named branch resolves to its full name; an ambiguity warning would blank stdout.
      const operationRefs = new Set<string>(["CHERRY_PICK_HEAD", "REVERT_HEAD"]);
      const isOperationRef = (head: string) =>
        run(
          "vcs.panel.commitStaged.operationRef",
          cwd,
          [
            "-c",
            "core.warnAmbiguousRefs=false",
            "rev-parse",
            "--verify",
            "--quiet",
            "--symbolic-full-name",
            head,
          ],
          { allowNonZeroExit: true },
        ).pipe(Effect.map((ref) => ref.trim() === head));
      const inProgress = yield* Effect.findFirst(operationHeads, ({ head }, index) =>
        fileSystem.exists(path.resolve(physicalCwd, headPaths[index] ?? "")).pipe(
          Effect.filterOrElse(
            (exists) => exists || !operationRefs.has(head),
            () => isOperationRef(head),
          ),
        ),
      ).pipe(
        Effect.mapError((cause) =>
          gitError(
            "vcs.panel.commitStaged.mergeHead",
            cwd,
            ["commit"],
            "Could not check whether a merge, cherry-pick or revert is in progress.",
            cause,
          ),
        ),
      );
      if (Option.isSome(inProgress)) {
        const { operation } = inProgress.value;
        return yield* new GitCommandError({
          operation: "vcs.panel.commitStaged",
          cwd,
          command: "git commit",
          detail: `Cannot commit selected files during a ${operation}. Commit all files to finish the ${operation}.`,
        });
      }
      const tempDir = yield* fileSystem
        .makeTempDirectory({ prefix: "t3-vcs-selected-index-" })
        .pipe(
          Effect.mapError(asGitCommandError("vcs.panel.commitStaged.tempIndex", cwd, ["commit"])),
        );
      return yield* Effect.gen(function* () {
        const tempIndexPath = path.join(tempDir, "index");
        const env = { GIT_INDEX_FILE: tempIndexPath } satisfies NodeJS.ProcessEnv;
        const headResult = yield* runResult(
          "vcs.panel.commitStaged.tempIndexResolveHead",
          cwd,
          ["rev-parse", "--verify", "HEAD"],
          { allowNonZeroExit: true, env },
        );
        const seededFromIndex =
          headResult.exitCode === 0 &&
          (yield* seedIndexAtHead(cwd, physicalCwd, tempIndexPath, env));
        if (!seededFromIndex) {
          yield* run(
            "vcs.panel.commitStaged.tempIndexReadTree",
            cwd,
            headResult.exitCode === 0 ? ["read-tree", "HEAD"] : ["read-tree", "--empty"],
            { env },
          ).pipe(Effect.asVoid);
        }
        // A staged deletion can still exist on disk (git rm --cached), often newly ignored.
        // Preserve that intent instead of adding the file back from the working tree.
        const deletedRepositoryPaths = (yield* run(
          "vcs.panel.commitStaged.selectedDeletions",
          cwd,
          ["diff", "--cached", "--no-relative", "--name-only", "--diff-filter=D", "-z"],
        ))
          .split("\0")
          .filter((file) => file.length > 0);
        // Git lists deletions from the repository root; selections are relative to the panel cwd.
        const prefix =
          deletedRepositoryPaths.length === 0
            ? ""
            : (yield* run("vcs.panel.commitStaged.selectedDeletionsPrefix", cwd, [
                "rev-parse",
                "--show-prefix",
              ])).replace(/\r?\n$/u, "");
        const deleted = new Set(
          fileChangesRelativeToCwd(
            deletedRepositoryPaths.map((file) => ({
              path: file,
              originalPath: null,
              status: "deleted",
              insertions: 0,
              deletions: 0,
            })),
            prefix,
          ).map((file) => file.path),
        );
        const selectedDeletions = paths.filter((file) => deleted.has(file));
        const selectedFiles = paths.filter((file) => !deleted.has(file));
        if (selectedDeletions.length > 0) {
          yield* run(
            "vcs.panel.commitStaged.tempIndexRemoveSelected",
            cwd,
            ["update-index", "--force-remove", "-z", "--stdin"],
            { env, stdin: `${selectedDeletions.join("\0")}\0` },
          );
        }
        if (selectedFiles.length > 0) {
          yield* run(
            "vcs.panel.commitStaged.tempIndexAddSelected",
            cwd,
            ["--literal-pathspecs", "add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"],
            { env, stdin: `${selectedFiles.join("\0")}\0` },
          );
        }
        return yield* body(env);
      }).pipe(
        Effect.ensuring(
          fileSystem.remove(tempDir, { recursive: true, force: true }).pipe(Effect.ignore),
        ),
      );
    },
  );

  const branchWithExistingWorktreePath = (branch: VcsRef) => {
    if (!branch.worktreePath) return Effect.succeed(branch);
    return fileSystem.exists(branch.worktreePath).pipe(
      Effect.map((exists) => (exists ? branch : { ...branch, worktreePath: null })),
      Effect.orElseSucceed(() => ({ ...branch, worktreePath: null })),
    );
  };

  // An expired provider lookup blocks every full snapshot on the network for seconds. Once a branch
  // has an answer, a slow refresh finishes in the background and the snapshot keeps that answer.
  const serviceScope = yield* Effect.scope;
  const lastKnownPullRequests = new Map<string, GitBranchPullRequest | null>();
  const branchPullRequestForSnapshot = Effect.fn("SourceControlPanel.branchPullRequestForSnapshot")(
    function* (input: { readonly cwd: string; readonly branch: string }) {
      const key = `${input.cwd}\0${input.branch}`;
      const lookup = yield* gitManager.branchPullRequest(input).pipe(
        Effect.tap((pullRequest) => Effect.sync(() => lastKnownPullRequests.set(key, pullRequest))),
        Effect.forkIn(serviceScope),
      );
      if (!lastKnownPullRequests.has(key)) return yield* Fiber.join(lookup);
      const fresh = yield* Fiber.join(lookup).pipe(
        Effect.timeoutOption(SNAPSHOT_PULL_REQUEST_REFRESH_BUDGET),
      );
      return Option.isSome(fresh) ? fresh.value : (lastKnownPullRequests.get(key) ?? null);
    },
  );

  const resolveWritingPolicy = makeSourceControlWritingPolicyResolver({
    runGit: (cwd, args) => run("vcs.panel.writingStyleRecentCommitSubjects", cwd, args),
    readRepositoryInstructions: makeSourceControlRepositoryInstructionReader(fileSystem, path),
  });

  const {
    actionableForkBranches,
    commitFiles,
    branchCommits,
    branchDetails,
    changeGroupsHaveFiles,
    generatedCommitMessage,
    generatedStashMessage,
    readWorkingTreeChangeGroups: readRawWorkingTreeChangeGroups,
    refExists,
    stashDetails,
    upstreamForRef,
  } = makeSourceControlPanelReaders({
    run,
    resolvePath: path.resolve,
    listWorktreePaths: git.listWorktreePaths,
    branchPullRequest: branchPullRequestForSnapshot,
    serverSettings,
    sourceControlProviders,
    sourceControlRateLimits,
    textGeneration,
    getProviders: providerRegistry.getProviders,
    resolveWritingPolicy,
    ...(projects
      ? {
          projectIdForWorkspace: (cwd: string) =>
            projects
              .findActiveByWorkspaceRoot(path.resolve(cwd))
              .pipe(Effect.map((project) => Option.getOrNull(project)?.projectId ?? null)),
        }
      : {}),
  });
  const unstagedFilesWithUntrackedRenames = Effect.fn(
    "SourceControlPanel.unstagedFilesWithUntrackedRenames",
  )(
    function* (cwd: string, untrackedPaths: readonly string[], prefix: string) {
      if (untrackedPaths.length === 0) return null;

      return yield* withTemporaryIntentToAddIndex(
        {
          cwd,
          paths: untrackedPaths,
          operations: {
            gitIndexPath: "vcs.panel.gitIndexPath",
            tempIndexReadTree: "vcs.panel.tempIndexReadTree",
            tempIndexIntentToAdd: "vcs.panel.tempIndexIntentToAdd",
          },
        },
        (env) =>
          Effect.gen(function* () {
            const [nameStatus, numstat] = yield* Effect.all(
              [
                run(
                  "vcs.panel.unstagedNameStatusWithUntracked",
                  cwd,
                  ["diff", "--no-relative", "--name-status", "-z", "--find-renames=20%"],
                  { env, privateLfs: true },
                ),
                run(
                  "vcs.panel.unstagedNumstatWithUntracked",
                  cwd,
                  ["diff", "--no-relative", "--numstat", "-z", "--find-renames=20%"],
                  { displayDiff: "worktree", env, privateLfs: true },
                ),
              ],
              { concurrency: "unbounded" },
            );
            return fileChangesRelativeToCwd(
              parseFileChangesFromNumstat({
                numstat,
                statuses: parseNameStatus(nameStatus),
              }),
              prefix,
            );
          }),
      );
    },
    Effect.orElseSucceed(() => null),
  );

  // Commit objects are immutable. Share reads across pages, panels, and clients.
  const commitFilesCache = yield* Cache.makeWith(
    (key: string) => {
      const [cwd, sha] = JSON.parse(key) as [string, string];
      return commitFiles(cwd, sha);
    },
    {
      capacity: 128,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.minutes(10) : Duration.zero),
    },
  );

  // Scrolling may request several batches before Git finishes one status scan.
  const enrichmentStatusCache = yield* Cache.makeWith(
    (cwd: string) =>
      Effect.all(
        [
          run(
            "vcs.panel.enrichWorkingTreeFiles.statusPorcelain",
            cwd,
            ["-c", "status.relativePaths=true", "status", "--porcelain=2", "--branch", "-uall"],
            { privateLfs: true },
          ),
          run(
            "vcs.panel.enrichWorkingTreeFiles.unstagedNumstat",
            cwd,
            ["diff", "--no-relative", "--numstat", "-z", "--find-renames=20%"],
            { displayDiff: "worktree", privateLfs: true },
          ),
          run("vcs.panel.workingTreePrefix", cwd, ["rev-parse", "--show-prefix"]).pipe(
            Effect.map((output) => output.replace(/\r?\n$/u, "")),
          ),
        ],
        { concurrency: "unbounded" },
      ),
    {
      capacity: 64,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.seconds(1) : Duration.zero),
    },
  );

  const readWorkingTreeChangeGroups = (cwd: string) =>
    readRawWorkingTreeChangeGroups(cwd, platform).pipe(
      Effect.tap((result) =>
        Cache.set(enrichmentStatusCache, path.resolve(cwd), [
          result.porcelain,
          result.unstagedNumstat,
          result.prefix,
        ] satisfies [string, string, string]),
      ),
    );

  const enrichWorkingTreeFiles: SourceControlPanelService["Service"]["enrichWorkingTreeFiles"] =
    Effect.fn("enrichWorkingTreeFiles")(function* (input) {
      const requestedPaths = uniquePaths(input.paths);
      const [porcelain, unstagedNumstat, prefix] = yield* Cache.get(
        enrichmentStatusCache,
        path.resolve(input.cwd),
      );

      const requestedPathSet = new Set(requestedPaths);
      const untrackedPaths = untrackedPathsFromPorcelain(porcelain, platform);
      const untrackedPathSet = new Set(untrackedPaths);
      const unstagedFiles = unstagedFilesFromPorcelainStatus({
        platform,
        status: porcelain,
        unstagedStats: parseNumstat(unstagedNumstat, prefix),
      });
      const deletedPathSet = new Set(
        unstagedFiles.filter((file) => file.status === "deleted").map((file) => file.path),
      );
      const requestedUntrackedPaths = requestedPaths.filter((path) => untrackedPathSet.has(path));
      const requestedDeletedPaths = requestedPaths.filter((path) => deletedPathSet.has(path));
      const renameCandidateUntrackedPaths =
        requestedDeletedPaths.length > 0 ? untrackedPaths : requestedUntrackedPaths;

      const [untrackedStats, renameCandidates] = yield* Effect.all(
        [
          Effect.forEach(
            requestedUntrackedPaths,
            (path) =>
              run(
                "vcs.panel.enrichWorkingTreeFiles.untrackedNumstat",
                input.cwd,
                ["diff", "--no-index", "--numstat", "-z", "--", "/dev/null", path],
                { displayDiff: "worktree", allowNonZeroExit: true, privateLfs: true },
              ).pipe(
                Effect.map(parseNumstat),
                Effect.orElseSucceed(() => new Map()),
              ),
            { concurrency: 4 },
          ).pipe(Effect.map((stats) => mergeNumstats(stats))),
          unstagedFilesWithUntrackedRenames(input.cwd, renameCandidateUntrackedPaths, prefix),
        ],
        { concurrency: "unbounded" },
      );

      const filesByPath = new Map<string, VcsPanelFileChange>();
      const hiddenPaths = new Set<string>();
      for (const file of renameCandidates ?? []) {
        if (file.status !== "renamed" || !file.originalPath) continue;
        if (!requestedPathSet.has(file.path) && !requestedPathSet.has(file.originalPath)) continue;
        filesByPath.set(file.path, file);
        hiddenPaths.add(file.originalPath);
      }

      for (const path of requestedUntrackedPaths) {
        if (filesByPath.has(path)) continue;
        const stats = untrackedStats.get(path);
        filesByPath.set(path, {
          path,
          originalPath: null,
          status: "untracked",
          insertions: stats?.insertions ?? 0,
          deletions: stats?.deletions ?? 0,
        });
      }
      for (const file of unstagedFiles) {
        if (file.status !== "deleted") continue;
        if (
          !requestedPathSet.has(file.path) ||
          hiddenPaths.has(file.path) ||
          filesByPath.has(file.path)
        ) {
          continue;
        }
        filesByPath.set(file.path, file);
      }

      return {
        files: [...filesByPath.values()].toSorted((left, right) =>
          left.path.localeCompare(right.path),
        ),
        hiddenPaths: [...hiddenPaths].toSorted((left, right) => left.localeCompare(right)),
      };
    });

  // A cold sibling checkout can take tens of seconds to scan, so a snapshot shows its last known
  // changes instead of waiting. Each snapshot still starts its own read (an older one may miss an
  // edit), serialized per checkout, and a late read that changes the list asks the panel to re-read.
  const siblingReadLocks = yield* KeyedLock.make<string>();
  const siblingReads = yield* Semaphore.make(4);
  const lastKnownSiblingChangeSets = new Map<string, VcsPanelWorktreeChangeSet | null>();
  const siblingChangeSetForSnapshot = Effect.fn("SourceControlPanel.siblingChangeSetForSnapshot")(
    function* (cwd: string, branch: VcsRef) {
      const worktreePath = branch.worktreePath!;
      const key = `${worktreePath}\0${branch.name}`;
      const read = readWorkingTreeChangeGroups(worktreePath).pipe(
        Effect.map((result): VcsPanelWorktreeChangeSet | null =>
          // An empty set keeps peer sync from pulling a dirty sibling whose only files are hidden NULs.
          changeGroupsHaveFiles(result.changeGroups) ||
          (platform === "win32" && /^\? /mu.test(result.porcelain))
            ? {
                branchName: branch.name,
                worktreePath,
                current: false,
                lastActivityAt: branch.lastActivityAt ?? null,
                changeGroups: result.changeGroups,
              }
            : null,
        ),
        Effect.orElseSucceed(() => null),
        siblingReads.withPermits(1),
        (effect) => siblingReadLocks.withLock(key, effect),
        Effect.tap((changeSet) =>
          Effect.sync(() => lastKnownSiblingChangeSets.set(key, changeSet)),
        ),
      );
      const fiber = yield* Effect.forkIn(read, serviceScope);
      const fresh = yield* Fiber.join(fiber).pipe(Effect.timeoutOption(SIBLING_READ_BUDGET));
      if (Option.isSome(fresh)) return fresh.value;
      const shown = lastKnownSiblingChangeSets.get(key) ?? null;
      yield* Fiber.join(fiber).pipe(
        Effect.flatMap((changeSet) =>
          JSON.stringify(changeSet) === JSON.stringify(shown)
            ? Effect.void
            : statusBroadcaster.refreshLocalStatus(cwd, { forcePublish: true }),
        ),
        Effect.ignore,
        Effect.forkIn(serviceScope),
      );
      return shown;
    },
  );

  const readWorktreeChangeSets = Effect.fn("readWorktreeChangeSets")(function* (
    cwd: string,
    localBranches: ReadonlyArray<VcsRef>,
    worktreeBranchEntries: ReadonlyArray<WorktreeBranchEntry> | null,
  ) {
    return yield* Effect.forEach(
      localBranches.filter((branch) => {
        if (branch.current || !branch.worktreePath) return false;
        if (path.resolve(branch.worktreePath) === path.resolve(cwd)) return false;
        return (
          worktreeBranchEntries === null ||
          worktreeBranchEntries.some(
            (entry) =>
              entry.branchName === branch.name && entry.worktreePath === branch.worktreePath,
          )
        );
      }),
      (branch) => siblingChangeSetForSnapshot(cwd, branch),
      { concurrency: "unbounded" },
    ).pipe(
      Effect.map((sets) =>
        sets
          .filter((set): set is VcsPanelWorktreeChangeSet => set !== null)
          .toSorted((left, right) => {
            const leftTime = Date.parse(left.lastActivityAt ?? "");
            const rightTime = Date.parse(right.lastActivityAt ?? "");
            const activity =
              (Number.isFinite(rightTime) ? rightTime : 0) -
              (Number.isFinite(leftTime) ? leftTime : 0);
            return activity !== 0 ? activity : left.branchName.localeCompare(right.branchName);
          }),
      ),
    );
  });

  const readFullSnapshot = Effect.fn("readFullSnapshot")(function* (cwd: string) {
    const [
      localStatus,
      localBranchesOutput,
      worktreeListOutput,
      workingTree,
      remotesOutput,
      stashes,
    ] = yield* Effect.all(
      [
        workflow
          .localStatus({ cwd })
          .pipe(Effect.mapError(asGitCommandError("vcs.panel.status", cwd, ["status"]))),
        runResult("vcs.panel.localBranches", cwd, LOCAL_BRANCHES_WITH_WORKTREE_PATH_ARGS, {
          allowNonZeroExit: true,
        }).pipe(
          Effect.flatMap((result) => {
            if (result.exitCode === 0) return Effect.succeed(result.stdout);
            return isUnsupportedWorktreePathFormat(result.stderr.trim() || result.stdout.trim())
              ? run("vcs.panel.localBranches", cwd, LOCAL_BRANCHES_WITHOUT_WORKTREE_PATH_ARGS)
              : Effect.fail(
                  nonZeroExitError(
                    "vcs.panel.localBranches",
                    cwd,
                    LOCAL_BRANCHES_WITH_WORKTREE_PATH_ARGS,
                    result,
                  ),
                );
          }),
        ),
        run("vcs.panel.worktrees", cwd, ["worktree", "list", "--porcelain"], {
          allowNonZeroExit: true,
        }),
        readWorkingTreeChangeGroups(cwd),
        run("vcs.panel.remotes", cwd, ["remote", "-v"]),
        run("vcs.panel.stashes", cwd, [
          "stash",
          "list",
          "--encoding=UTF-8",
          "--format=%gd%x09%H%x09%cI%x09%gs",
        ]),
      ],
      { concurrency: "unbounded" },
    );

    const localBranches = yield* Effect.forEach(
      parseLocalBranches(
        localBranchesOutput,
        parseWorktreeBranchPaths(worktreeListOutput),
        localStatus.isDefaultRef ? localStatus.refName : null,
      ),
      branchWithExistingWorktreePath,
      { concurrency: "unbounded" },
    );
    const remotes = parseRemoteVerbose(remotesOutput);
    const remotesWithBranches = yield* Effect.forEach(
      remotes,
      (remote) =>
        run("vcs.panel.remoteBranches", cwd, [
          "branch",
          "-r",
          "--list",
          `${remote.name}/*`,
          "--format=%(refname:lstrip=2)%09%(committerdate:iso-strict)%09%(objectname)",
        ]).pipe(
          Effect.map((branchesOutput) => ({
            ...remote,
            branches: parseRemoteBranches(branchesOutput, remote.name),
          })),
          Effect.orElseSucceed(() => remote),
        ),
      { concurrency: "unbounded" },
    );
    const defaultCompareRef =
      localBranches.find((ref) => ref.isDefault)?.name ??
      localBranches.find((ref) => !ref.current)?.name ??
      null;
    // Provider PR discovery waits on the network, so sibling checkouts are read meanwhile.
    const [forkBranches, worktreeChangeSets] = yield* Effect.all(
      [
        actionableForkBranches(cwd, localBranches, remotesWithBranches),
        readWorktreeChangeSets(cwd, localBranches, parseWorktreeBranchEntries(worktreeListOutput)),
      ],
      { concurrency: "unbounded" },
    );
    return {
      status: panelStatusFromLocal(localStatus, workingTree.porcelain),
      changeGroups: workingTree.changeGroups,
      worktreeChangeSets,
      localBranches,
      branchDetails: [],
      remotes: remotesWithBranches,
      actionableForkBranches: forkBranches,
      stashes: parseStashes(stashes),
      defaultCompareRef,
    };
  });

  const readWorkingTreeSnapshot = Effect.fn("readWorkingTreeSnapshot")(function* (
    cwd: string,
    cached: VcsPanelSnapshotResult,
  ) {
    const [localStatus, workingTree, worktreeList] = yield* Effect.all(
      [
        workflow
          .localStatus({ cwd })
          .pipe(Effect.mapError(asGitCommandError("vcs.panel.status", cwd, ["status"]))),
        readWorkingTreeChangeGroups(cwd),
        runResult("vcs.panel.worktrees", cwd, ["worktree", "list", "--porcelain"], {
          allowNonZeroExit: true,
        }),
      ],
      { concurrency: "unbounded" },
    );
    // Switching branches in a sibling worktree, or adding one, leaves every ref unchanged, so
    // return null when worktree identity no longer matches the cached branches. Without a
    // worktree list, keep trusting the cached worktree paths. Like the full snapshot, ignore
    // registrations whose directory is missing, including locked ones Git never prunes.
    const worktreeBranchEntries =
      worktreeList.exitCode === 0
        ? yield* Effect.filter(
            parseWorktreeBranchEntries(worktreeList.stdout),
            (entry) =>
              fileSystem.exists(entry.worktreePath).pipe(Effect.orElseSucceed(() => false)),
            { concurrency: "unbounded" },
          )
        : null;
    const cachedWorktreeBranches = cached.localBranches.filter((branch) => branch.worktreePath);
    if (
      worktreeBranchEntries !== null &&
      (worktreeBranchEntries.length !== cachedWorktreeBranches.length ||
        !worktreeBranchEntries.every((entry) =>
          cachedWorktreeBranches.some(
            (branch) =>
              branch.name === entry.branchName && branch.worktreePath === entry.worktreePath,
          ),
        ))
    ) {
      return null;
    }
    const status = panelStatusFromLocal(localStatus, workingTree.porcelain);
    const worktreeChangeSets = yield* readWorktreeChangeSets(
      cwd,
      cached.localBranches,
      worktreeBranchEntries,
    );
    return { status, workingTree, worktreeChangeSets };
  });

  const repositoryStatusChanged = (
    left: VcsPanelSnapshotResult["status"],
    right: VcsPanelSnapshotResult["status"],
  ): boolean =>
    left.isRepo !== right.isRepo ||
    left.hasPrimaryRemote !== right.hasPrimaryRemote ||
    left.isDefaultRef !== right.isDefaultRef ||
    left.refName !== right.refName ||
    left.hasUpstream !== right.hasUpstream ||
    left.aheadCount !== right.aheadCount ||
    left.behindCount !== right.behindCount ||
    JSON.stringify(left.sourceControlProvider ?? null) !==
      JSON.stringify(right.sourceControlProvider ?? null);

  const snapshot: SourceControlPanelService["Service"]["snapshot"] = Effect.fn("snapshot")(
    function* (input) {
      const cacheKey = path.resolve(input.cwd);
      yield* Cache.invalidate(enrichmentStatusCache, cacheKey);
      // A registered full request must complete however this request ends; a pending one
      // promotes every later working-tree refresh to a full snapshot.
      const registerRequest = Ref.modify(snapshotCacheRef, (state) => {
        const requestId = state.nextRequestId + 1;
        const cached = state.snapshotsByCwd.get(cacheKey) ?? null;
        const latestFullRequest = state.latestFullRequestByCwd.get(cacheKey) ?? 0;
        const completedFullRequest = state.completedFullRequestByCwd.get(cacheKey) ?? 0;
        const full =
          input.refresh !== "working-tree" ||
          cached === null ||
          latestFullRequest > completedFullRequest;
        const latestRequestByCwd = setBoundedMapEntry(
          state.latestRequestByCwd,
          cacheKey,
          requestId,
          PANEL_SNAPSHOT_CACHE_CAPACITY,
        );
        const latestFullRequestByCwd = full
          ? setBoundedMapEntry(
              state.latestFullRequestByCwd,
              cacheKey,
              requestId,
              PANEL_SNAPSHOT_CACHE_CAPACITY,
            )
          : state.latestFullRequestByCwd;
        return [
          {
            requestId,
            cached,
            full,
          },
          { ...state, nextRequestId: requestId, latestRequestByCwd, latestFullRequestByCwd },
        ] as const;
      });
      const request = yield* Effect.acquireRelease(registerRequest, (request) =>
        request.full
          ? Ref.update(snapshotCacheRef, (state) => ({
              ...state,
              completedFullRequestByCwd: setBoundedMapEntry(
                state.completedFullRequestByCwd,
                cacheKey,
                Math.max(state.completedFullRequestByCwd.get(cacheKey) ?? 0, request.requestId),
                PANEL_SNAPSHOT_CACHE_CAPACITY,
              ),
            }))
          : Effect.void,
      );

      const refsFingerprint = yield* digest
        .digest(
          Digest.sha256,
          new TextEncoder().encode(
            yield* run("vcs.panel.refsFingerprint", input.cwd, [
              "for-each-ref",
              "--format=%(refname)%09%(objectname)",
            ]),
          ),
        )
        .pipe(Effect.map(Hex.encode), Effect.orDie);
      let nextSnapshot: VcsPanelSnapshotResult;
      if (
        !request.full &&
        request.cached !== null &&
        request.cached.refsFingerprint === refsFingerprint
      ) {
        const incremental = yield* readWorkingTreeSnapshot(input.cwd, request.cached);
        nextSnapshot =
          incremental === null || repositoryStatusChanged(request.cached.status, incremental.status)
            ? yield* readFullSnapshot(input.cwd)
            : {
                ...request.cached,
                status: incremental.status,
                changeGroups: incremental.workingTree.changeGroups,
                worktreeChangeSets: incremental.worktreeChangeSets,
              };
      } else {
        nextSnapshot = yield* readFullSnapshot(input.cwd);
      }

      nextSnapshot = { ...nextSnapshot, refsFingerprint };
      yield* Ref.update(snapshotCacheRef, (state) => {
        if (state.latestRequestByCwd.get(cacheKey) !== request.requestId) {
          return state;
        }
        const snapshotsByCwd = setBoundedMapEntry(
          state.snapshotsByCwd,
          cacheKey,
          nextSnapshot,
          PANEL_SNAPSHOT_CACHE_CAPACITY,
        );
        return { ...state, snapshotsByCwd };
      });
      return nextSnapshot;
    },
    Effect.scoped,
  );

  const actions = makeSourceControlPanelActions({
    generatedCommitMessage,
    generatedStashMessage,
    invalidateRefs: git.invalidateRefs,
    wouldStripCommitMessage: git.wouldStripCommitMessage,
    refExists,
    run,
    upstreamForRef,
    withTemporaryIntentToAddIndex,
    withTemporarySelectedIndex,
    withStashMutation,
    workflow,
    // A drive that hangs or cannot be read does not prove the folder is gone.
    worktreeFolderExists: (folder) =>
      fileSystem.exists(folder).pipe(
        Effect.timeout("5 seconds"),
        Effect.orElseSucceed(() => true),
      ),
  });

  // Mutations publish fresh VCS status in the background without delaying their result.
  const refreshStatus = (cwd: string, options?: { readonly refreshUpstream?: boolean }) =>
    statusBroadcaster
      .refreshStatus(cwd, options)
      .pipe(Effect.ignoreCause({ log: true }), Effect.forkDetach, Effect.asVoid);
  const refreshingStatus =
    <I extends { readonly cwd: string }, A, E>(
      mutate: (input: I) => Effect.Effect<A, E>,
      options?: { readonly refreshUpstream?: boolean },
    ) =>
    (input: I) =>
      mutate(input).pipe(Effect.tap(() => refreshStatus(input.cwd, options)));

  // Automatic fetches follow the shared background policy, except that a foreground client
  // retaining this cwd keeps remote refs fresh while the host is locked.
  const automaticFetchAllowed = Effect.fn("automaticFetchAllowed")(function* (cwd: string) {
    const decisions = yield* Effect.all([
      backgroundPolicy.shouldRunScopeWork({ type: "git-refs", cwd }),
      backgroundPolicy.shouldRunScopeWork({ type: "vcs-status", cwd }),
    ]);
    if (decisions.some(Boolean)) return true;
    return panelFetchOverridesHostLock({
      policy: yield* backgroundPolicy.snapshot,
      settings: yield* serverSettings.getSettings.pipe(
        Effect.map(resolveServerBackgroundActivitySettings),
        Effect.orElseSucceed(() => getBackgroundActivityPresetSettings("balanced")),
      ),
      cwd,
    });
  });
  const fetchAllRemotesWhenAllowed: SourceControlPanelService["Service"]["fetchAllRemotes"] =
    Effect.fn("fetchAllRemotesWhenAllowed")(function* (input) {
      if (input.force !== true && !(yield* automaticFetchAllowed(input.cwd))) return false;
      const fetched = yield* fetchAllRemotes(input);
      if (fetched) yield* refreshStatus(input.cwd, { refreshUpstream: false });
      return fetched;
    });

  return SourceControlPanelService.of({
    snapshot,
    branchDetails: Effect.fn("SourceControlPanelService.branchDetails")(function (input) {
      return branchDetails(
        input.cwd,
        input.branch,
        input.defaultCompareRef,
        input.compareBaseRef,
        input.deferCommitFiles,
      );
    }),
    commitFiles: Effect.fn("SourceControlPanelService.commitFiles")(function (input) {
      return Cache.get(commitFilesCache, JSON.stringify([path.resolve(input.cwd), input.sha])).pipe(
        Effect.map((files) => ({ files })),
      );
    }),
    branchCommits: Effect.fn("SourceControlPanelService.branchCommits")(function (input) {
      return branchCommits(
        input.cwd,
        input.branch,
        input.baseRef,
        input.kind,
        input.skip,
        input.limit,
        input.deferCommitFiles,
        input.defaultCompareRef,
      );
    }),
    stashDetails: Effect.fn("SourceControlPanelService.stashDetails")(function (input) {
      return stashDetails(input.cwd, input.stashRef);
    }),
    enrichWorkingTreeFiles,
    ...actions,
    commitStaged: refreshingStatus(actions.commitStaged),
    stageFiles: refreshingStatus(actions.stageFiles),
    unstageFiles: refreshingStatus(actions.unstageFiles),
    discardFiles: refreshingStatus(actions.discardFiles),
    pullBranch: refreshingStatus(actions.pullBranch),
    pushBranch: refreshingStatus(actions.pushBranch),
    deleteBranch: refreshingStatus(actions.deleteBranch),
    undoLatestCommit: refreshingStatus(actions.undoLatestCommit),
    revertCommit: refreshingStatus(actions.revertCommit),
    checkoutCommit: refreshingStatus(actions.checkoutCommit),
    createBranchFromCommit: refreshingStatus(actions.createBranchFromCommit),
    mergeBranchIntoCurrent: refreshingStatus(actions.mergeBranchIntoCurrent),
    rebaseCurrentOnto: refreshingStatus(actions.rebaseCurrentOnto),
    fetchBranch: refreshingStatus(actions.fetchBranch, { refreshUpstream: false }),
    fetchRemote: refreshingStatus(actions.fetchRemote, { refreshUpstream: false }),
    fetchAllRemotes: fetchAllRemotesWhenAllowed,
    addRemote: refreshingStatus(actions.addRemote),
    removeRemote: refreshingStatus(actions.removeRemote),
    createStash: refreshingStatus(actions.createStash),
    applyStash: refreshingStatus(actions.applyStash),
    popStash: refreshingStatus(actions.popStash),
    dropStash: refreshingStatus(actions.dropStash),
  });
});

export const layer = Layer.effect(SourceControlPanelService, make());
