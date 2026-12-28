import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  GitRefName,
  ForwardCompatibleOptional,
  NonBlankString,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  ChangeRequestState,
  SourceControlProviderError,
  SourceControlProviderInfo,
} from "./sourceControl.ts";
import { VcsDriverKind } from "./vcs.ts";

const TrimmedNonEmptyStringSchema = TrimmedNonEmptyString;
const GitFilePath = Schema.String.check(Schema.isNonEmpty());
const GIT_LIST_BRANCHES_MAX_LIMIT = 200;

export const GitStackedAction = Schema.Literals([
  "commit",
  "push",
  "create_pr",
  "commit_push",
  "commit_push_pr",
]);
export type GitStackedAction = typeof GitStackedAction.Type;
export const GitActionProgressPhase = Schema.Literals(["branch", "commit", "push", "pr"]);
export type GitActionProgressPhase = typeof GitActionProgressPhase.Type;
export const GitActionProgressKind = Schema.Literals([
  "action_started",
  "phase_started",
  "hook_started",
  "hook_output",
  "hook_finished",
  "action_finished",
  "action_failed",
]);
export type GitActionProgressKind = typeof GitActionProgressKind.Type;
export const GitActionProgressStream = Schema.Literals(["stdout", "stderr"]);
export type GitActionProgressStream = typeof GitActionProgressStream.Type;
const GitCommitStepStatus = Schema.Literals([
  "created",
  "skipped_no_changes",
  "skipped_not_requested",
]);
const GitPushStepStatus = Schema.Literals([
  "pushed",
  "skipped_not_requested",
  "skipped_up_to_date",
]);
const GitBranchStepStatus = Schema.Literals(["created", "skipped_not_requested"]);
const GitPrStepStatus = Schema.Literals(["created", "opened_existing", "skipped_not_requested"]);
/** A number, URL or head branch, whose name may end in Unicode whitespace. */
const GitPullRequestReference = GitRefName;
const GitPreparePullRequestThreadMode = Schema.Literals(["local", "worktree"]);
export const GitRunStackedActionToastRunAction = Schema.Struct({
  kind: GitStackedAction,
});
export type GitRunStackedActionToastRunAction = typeof GitRunStackedActionToastRunAction.Type;
const GitRunStackedActionToastCta = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("none"),
  }),
  Schema.Struct({
    kind: Schema.Literal("open_pr"),
    label: TrimmedNonEmptyStringSchema,
    url: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("run_action"),
    label: TrimmedNonEmptyStringSchema,
    action: GitRunStackedActionToastRunAction,
  }),
]);
export type GitRunStackedActionToastCta = typeof GitRunStackedActionToastCta.Type;
const GitRunStackedActionToast = Schema.Struct({
  title: TrimmedNonEmptyStringSchema,
  description: Schema.optional(TrimmedNonEmptyStringSchema),
  cta: GitRunStackedActionToastCta,
});
export type GitRunStackedActionToast = typeof GitRunStackedActionToast.Type;

export const VcsRef = Schema.Struct({
  name: GitRefName,
  isRemote: Schema.optional(Schema.Boolean),
  remoteName: Schema.optional(GitRefName),
  // Full Git ref, for example refs/remotes/origin/feature.
  upstreamRef: Schema.optional(GitRefName),
  upstreamName: Schema.optional(Schema.NullOr(GitRefName)),
  upstreamRemoteName: Schema.optional(GitRefName),
  current: Schema.Boolean,
  isDefault: Schema.Boolean,
  worktreePath: NonBlankString.pipe(Schema.NullOr),
  lastActivityAt: Schema.optional(Schema.NullOr(Schema.String)),
  aheadCount: Schema.optional(NonNegativeInt),
  behindCount: Schema.optional(NonNegativeInt),
  // Local branch tip; lets clients recognize the same branch state across environments.
  sha: Schema.optional(TrimmedNonEmptyStringSchema),
});
export type VcsRef = typeof VcsRef.Type;

const VcsWorktree = Schema.Struct({
  path: NonBlankString,
  refName: GitRefName,
});
const GitResolvedPullRequest = Schema.Struct({
  number: PositiveInt,
  title: TrimmedNonEmptyStringSchema,
  url: Schema.String,
  baseBranch: GitRefName,
  headBranch: GitRefName,
  state: ChangeRequestState,
});
export type GitResolvedPullRequest = typeof GitResolvedPullRequest.Type;

export const VcsStatusInput = Schema.Struct({
  cwd: NonBlankString,
});
export type VcsStatusInput = typeof VcsStatusInput.Type;

export const VcsBranchStatus = Schema.Struct({
  refName: Schema.NullOr(Schema.String),
  /** Absent from older servers, where a removed checkout looks like a detached HEAD. */
  isRepo: Schema.optional(Schema.Boolean),
});
export type VcsBranchStatus = typeof VcsBranchStatus.Type;

export const VcsStatusSubscriptionInput = Schema.Struct({
  ...VcsStatusInput.fields,
  /** Passive observers receive cached remote status without retaining its refresh loop. */
  includeRemote: Schema.optional(Schema.Boolean),
  /** Omit `workingTree.files` from stream payloads; summary counts and digest remain. */
  omitWorkingTreeFiles: Schema.optional(Schema.Boolean),
});
export type VcsStatusSubscriptionInput = typeof VcsStatusSubscriptionInput.Type;

export const VcsPullInput = Schema.Struct({
  cwd: NonBlankString,
});
export type VcsPullInput = typeof VcsPullInput.Type;

export const GitRunStackedActionInput = Schema.Struct({
  actionId: TrimmedNonEmptyStringSchema,
  cwd: NonBlankString,
  action: GitStackedAction,
  commitMessage: Schema.optional(TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(10_000))),
  featureBranch: Schema.optional(Schema.Boolean),
  /** The branch the user confirmed; the action fails if the checkout has moved off it. */
  expectedBranch: Schema.optional(GitRefName),
  filePaths: Schema.optional(Schema.Array(GitFilePath).check(Schema.isMinLength(1))),
  threadId: Schema.optional(ThreadId),
  projectId: Schema.optional(ProjectId),
});
export type GitRunStackedActionInput = typeof GitRunStackedActionInput.Type;

export const VcsListRefsInput = Schema.Struct({
  cwd: NonBlankString,
  query: Schema.optional(GitRefName.check(Schema.isMaxLength(4_096))),
  cursor: Schema.optional(NonNegativeInt),
  includeMatchingRemoteRefs: Schema.optional(Schema.Boolean),
  refKind: Schema.optional(Schema.Literals(["all", "local", "remote"])),
  refresh: Schema.optional(Schema.Boolean),
  limit: Schema.optional(
    PositiveInt.check(Schema.isLessThanOrEqualTo(GIT_LIST_BRANCHES_MAX_LIMIT)),
  ),
});
export type VcsListRefsInput = typeof VcsListRefsInput.Type;

export const VcsCreateWorktreeInput = Schema.Struct({
  cwd: NonBlankString,
  refName: GitRefName,
  newRefName: Schema.optional(GitRefName),
  baseRefName: Schema.optional(GitRefName),
  path: Schema.NullOr(NonBlankString),
  /** Holds it for the next new thread; the request ends once it is used or deleted. */
  ahead: Schema.optional(Schema.Boolean),
  startFromOrigin: Schema.optional(Schema.Boolean),
});
export type VcsCreateWorktreeInput = typeof VcsCreateWorktreeInput.Type;

export const GitPullRequestRefInput = Schema.Struct({
  cwd: NonBlankString,
  reference: GitPullRequestReference,
});
export type GitPullRequestRefInput = typeof GitPullRequestRefInput.Type;

export const GitPreparePullRequestThreadInput = Schema.Struct({
  cwd: NonBlankString,
  reference: GitPullRequestReference,
  mode: GitPreparePullRequestThreadMode,
  threadId: Schema.optional(ThreadId),
});
export type GitPreparePullRequestThreadInput = typeof GitPreparePullRequestThreadInput.Type;

export const VcsRemoveWorktreeInput = Schema.Struct({
  cwd: NonBlankString,
  path: NonBlankString,
  force: Schema.optional(Schema.Boolean),
});
export type VcsRemoveWorktreeInput = typeof VcsRemoveWorktreeInput.Type;

export const VcsCreateRefInput = Schema.Struct({
  cwd: NonBlankString,
  refName: GitRefName,
  switchRef: Schema.optional(Schema.Boolean),
});
export type VcsCreateRefInput = typeof VcsCreateRefInput.Type;

export const VcsCreateRefResult = Schema.Struct({
  refName: GitRefName,
});
export type VcsCreateRefResult = typeof VcsCreateRefResult.Type;

export const VcsSwitchRefInput = Schema.Struct({
  cwd: NonBlankString,
  refName: GitRefName,
});
export type VcsSwitchRefInput = typeof VcsSwitchRefInput.Type;

export const VcsInitInput = Schema.Struct({
  cwd: NonBlankString,
  kind: Schema.optional(VcsDriverKind),
});
export type VcsInitInput = typeof VcsInitInput.Type;

const VcsStatusChangeRequest = Schema.Struct({
  number: PositiveInt,
  title: TrimmedNonEmptyStringSchema,
  url: Schema.String,
  baseRef: GitRefName,
  headRef: GitRefName,
  state: ChangeRequestState,
  /** Optional for compatibility with older servers and providers. */
  isDraft: Schema.optional(Schema.Boolean),
  updatedAt: Schema.optional(Schema.NullOr(Schema.String)),
});

const VcsStatusLocalShape = {
  isRepo: Schema.Boolean,
  sourceControlProvider: Schema.optional(SourceControlProviderInfo),
  hasPrimaryRemote: Schema.Boolean,
  isDefaultRef: Schema.Boolean,
  refName: Schema.NullOr(GitRefName),
  headSha: Schema.optional(TrimmedNonEmptyString),
  hasWorkingTreeChanges: Schema.Boolean,
  workingTree: Schema.Struct({
    // Absolute worktree root on the environment that every files[].path is
    // relative to. Absent when the server could not resolve it.
    rootPath: Schema.optional(GitFilePath),
    files: Schema.Array(
      Schema.Struct({
        path: GitFilePath,
        insertions: NonNegativeInt,
        deletions: NonNegativeInt,
      }),
    ),
    filesOmitted: Schema.optional(Schema.Boolean),
    fileCount: Schema.optional(NonNegativeInt),
    filesDigest: Schema.optional(TrimmedNonEmptyString),
    insertions: NonNegativeInt,
    deletions: NonNegativeInt,
  }),
  branchChanges: Schema.optional(
    Schema.Struct({
      baseRef: Schema.NullOr(GitRefName),
      insertions: NonNegativeInt,
      deletions: NonNegativeInt,
    }),
  ),
};

const VcsStatusRemoteShape = {
  hasUpstream: Schema.Boolean,
  aheadCount: NonNegativeInt,
  behindCount: NonNegativeInt,
  aheadOfDefaultCount: Schema.optional(NonNegativeInt),
  pr: Schema.NullOr(VcsStatusChangeRequest),
  // Changes when the server sees the repository's refs move, including by a background fetch.
  refsRevision: Schema.optional(NonNegativeInt),
};

export const VcsStatusLocalResult = Schema.Struct(VcsStatusLocalShape);
export type VcsStatusLocalResult = typeof VcsStatusLocalResult.Type;

export const VcsStatusRemoteResult = Schema.Struct(VcsStatusRemoteShape);
export type VcsStatusRemoteResult = typeof VcsStatusRemoteResult.Type;

export const VcsStatusResult = Schema.Struct({
  ...VcsStatusLocalShape,
  ...VcsStatusRemoteShape,
});
export type VcsStatusResult = typeof VcsStatusResult.Type;

export const VcsRefreshStatusResult = Schema.Struct({
  ...VcsStatusResult.fields,
  // Digest of the repository's refs after the refresh; absent when they could not be read.
  refsDigest: Schema.optional(TrimmedNonEmptyString),
});
export type VcsRefreshStatusResult = typeof VcsRefreshStatusResult.Type;

const VcsRefreshStatusOmittedResult = Schema.Struct({
  omitted: Schema.Literal(true),
  refsDigest: Schema.optional(TrimmedNonEmptyString),
});

export const VcsRefreshStatusResponse = Schema.Union([
  VcsRefreshStatusResult,
  VcsRefreshStatusOmittedResult,
]);
export type VcsRefreshStatusResponse = typeof VcsRefreshStatusResponse.Type;

export const VcsStatusStreamEvent = Schema.Union([
  Schema.TaggedStruct("snapshot", {
    local: VcsStatusLocalResult,
    remote: Schema.NullOr(VcsStatusRemoteResult),
  }),
  Schema.TaggedStruct("localUpdated", {
    local: VcsStatusLocalResult,
  }),
  Schema.TaggedStruct("remoteUpdated", {
    remote: Schema.NullOr(VcsStatusRemoteResult),
  }),
]);
export type VcsStatusStreamEvent = typeof VcsStatusStreamEvent.Type;

export const VcsListRefsResult = Schema.Struct({
  isAtRepositoryRoot: Schema.optional(Schema.Boolean),
  refs: Schema.Array(VcsRef),
  isRepo: Schema.Boolean,
  hasPrimaryRemote: Schema.Boolean,
  nextCursor: NonNegativeInt.pipe(Schema.NullOr),
  totalCount: NonNegativeInt,
});
export type VcsListRefsResult = typeof VcsListRefsResult.Type;

export const VcsCreateWorktreeResult = Schema.Struct({
  worktree: VcsWorktree,
});
export type VcsCreateWorktreeResult = typeof VcsCreateWorktreeResult.Type;

export const GitResolvePullRequestResult = Schema.Struct({
  pullRequest: GitResolvedPullRequest,
});
export type GitResolvePullRequestResult = typeof GitResolvePullRequestResult.Type;

export const GitPreparePullRequestThreadResult = Schema.Struct({
  pullRequest: GitResolvedPullRequest,
  branch: GitRefName,
  worktreePath: NonBlankString.pipe(Schema.NullOr),
  /** False when local commits or edits prevented a reused worktree from reaching the PR head. */
  isOnPullRequestHead: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
});
export type GitPreparePullRequestThreadResult = typeof GitPreparePullRequestThreadResult.Type;

export const VcsSwitchRefResult = Schema.Struct({
  refName: Schema.NullOr(GitRefName),
});
export type VcsSwitchRefResult = typeof VcsSwitchRefResult.Type;

export const GitRunStackedActionResult = Schema.Struct({
  action: GitStackedAction,
  branch: Schema.Struct({
    status: GitBranchStepStatus,
    name: Schema.optional(GitRefName),
  }),
  commit: Schema.Struct({
    status: GitCommitStepStatus,
    commitSha: Schema.optional(TrimmedNonEmptyStringSchema),
    subject: Schema.optional(TrimmedNonEmptyStringSchema),
  }),
  push: Schema.Struct({
    status: GitPushStepStatus,
    branch: Schema.optional(GitRefName),
    upstreamBranch: Schema.optional(GitRefName),
    setUpstream: Schema.optional(Schema.Boolean),
  }),
  pr: Schema.Struct({
    status: GitPrStepStatus,
    url: Schema.optional(Schema.String),
    number: Schema.optional(PositiveInt),
    baseBranch: Schema.optional(GitRefName),
    headBranch: Schema.optional(GitRefName),
    title: Schema.optional(TrimmedNonEmptyStringSchema),
  }),
  toast: GitRunStackedActionToast,
});
export type GitRunStackedActionResult = typeof GitRunStackedActionResult.Type;

export const VcsPullResult = Schema.Struct({
  status: Schema.Literals(["pulled", "skipped_up_to_date"]),
  refName: GitRefName,
  upstreamRef: GitRefName.pipe(Schema.NullOr),
});
export type VcsPullResult = typeof VcsPullResult.Type;

export const VcsPanelFileStatus = Schema.Literals([
  "added",
  "modified",
  "deleted",
  "renamed",
  "copied",
  "untracked",
  "conflicted",
]);
export type VcsPanelFileStatus = typeof VcsPanelFileStatus.Type;

export const VcsPanelChangeGroupKind = Schema.Literals(["staged", "unstaged", "conflicts"]);
export type VcsPanelChangeGroupKind = typeof VcsPanelChangeGroupKind.Type;

export const VcsPanelFileChange = Schema.Struct({
  path: GitFilePath,
  originalPath: Schema.NullOr(GitFilePath),
  status: VcsPanelFileStatus,
  insertions: NonNegativeInt,
  deletions: NonNegativeInt,
});
export type VcsPanelFileChange = typeof VcsPanelFileChange.Type;

export const VcsPanelChangeGroup = Schema.Struct({
  kind: VcsPanelChangeGroupKind,
  files: Schema.Array(VcsPanelFileChange),
});
export type VcsPanelChangeGroup = typeof VcsPanelChangeGroup.Type;

export const VcsPanelWorktreeChangeSet = Schema.Struct({
  branchName: GitRefName,
  worktreePath: TrimmedNonEmptyStringSchema,
  current: Schema.Boolean,
  lastActivityAt: Schema.optional(Schema.NullOr(Schema.String)),
  changeGroups: Schema.Array(VcsPanelChangeGroup),
});
export type VcsPanelWorktreeChangeSet = typeof VcsPanelWorktreeChangeSet.Type;

export const VcsPanelRemote = Schema.Struct({
  name: GitRefName,
  fetchUrl: Schema.NullOr(TrimmedNonEmptyStringSchema),
  pushUrl: Schema.NullOr(TrimmedNonEmptyStringSchema),
  provider: Schema.NullOr(SourceControlProviderInfo),
  branches: Schema.Array(
    Schema.Struct({
      name: GitRefName,
      fullRefName: GitRefName,
      isDefaultRemoteHead: Schema.Boolean,
      lastActivityAt: Schema.optional(Schema.NullOr(Schema.String)),
      // Remote-tracking ref tip; clients send it back as a force push's expectedRemoteSha.
      sha: Schema.optional(TrimmedNonEmptyStringSchema),
    }),
  ),
});
export type VcsPanelRemote = typeof VcsPanelRemote.Type;

export const VcsPanelActionableForkBranch = Schema.Struct({
  pr: Schema.optional(VcsStatusChangeRequest),
  localBranchName: GitRefName,
  remoteName: GitRefName,
  remoteBranchName: GitRefName,
  remoteRefName: GitRefName,
  aheadCount: NonNegativeInt,
  behindCount: NonNegativeInt,
  lastActivityAt: Schema.optional(Schema.NullOr(Schema.String)),
});
export type VcsPanelActionableForkBranch = typeof VcsPanelActionableForkBranch.Type;

export const VcsPanelStash = Schema.Struct({
  refName: GitRefName,
  sha: Schema.NullOr(TrimmedNonEmptyStringSchema),
  createdAt: Schema.optional(Schema.NullOr(Schema.String)),
  message: TrimmedNonEmptyStringSchema,
});
export type VcsPanelStash = typeof VcsPanelStash.Type;

export const VcsPanelCommitFilesInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  sha: Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{40,64}$/)),
});
export type VcsPanelCommitFilesInput = typeof VcsPanelCommitFilesInput.Type;
export const VcsPanelCommitFilesResult = Schema.Struct({ files: Schema.Array(VcsPanelFileChange) });
export type VcsPanelCommitFilesResult = typeof VcsPanelCommitFilesResult.Type;

export const VcsPanelCommitSummary = Schema.Struct({
  filesDeferred: Schema.optional(Schema.Boolean),
  fileStats: Schema.optional(
    Schema.Struct({
      fileCount: NonNegativeInt,
      insertions: NonNegativeInt,
      deletions: NonNegativeInt,
    }),
  ),
  sha: TrimmedNonEmptyStringSchema,
  shortSha: TrimmedNonEmptyStringSchema,
  message: TrimmedNonEmptyStringSchema,
  authorName: Schema.NullOr(Schema.String),
  authorEmail: Schema.NullOr(Schema.String),
  authorAvatarUrl: Schema.NullOr(Schema.String),
  authoredAt: Schema.NullOr(Schema.String),
  headRefs: Schema.Array(GitRefName),
  tags: Schema.Array(GitRefName),
  files: Schema.Array(VcsPanelFileChange),
  // Branch commit lists only: the commit is missing from the branch's upstream (or the default
  // compare ref without one), so it can still be undone without rewriting published history.
  unsynced: Schema.optional(Schema.Boolean),
});
export type VcsPanelCommitSummary = typeof VcsPanelCommitSummary.Type;

export const VcsPanelBranchDetails = Schema.Struct({
  name: GitRefName,
  fullRefName: GitRefName,
  isRemote: Schema.Boolean,
  remoteName: Schema.NullOr(GitRefName),
  current: Schema.Boolean,
  isDefault: Schema.Boolean,
  worktreePath: TrimmedNonEmptyStringSchema.pipe(Schema.NullOr),
  upstreamRef: GitRefName.pipe(Schema.NullOr),
  baseRef: GitRefName.pipe(Schema.NullOr),
  // Older clients read Undo eligibility here; it lists only the returned commits flagged unsynced.
  unsyncedCommitShas: Schema.Array(TrimmedNonEmptyStringSchema),
  aheadCommits: Schema.Array(VcsPanelCommitSummary),
  aheadCommitsRemaining: NonNegativeInt,
  behindCommits: Schema.Array(VcsPanelCommitSummary),
  behindCommitsRemaining: NonNegativeInt,
  compareCommits: Schema.Array(VcsPanelCommitSummary),
  compareCommitsRemaining: NonNegativeInt,
  commits: Schema.Array(VcsPanelCommitSummary),
  commitsRemaining: NonNegativeInt,
  compareFiles: Schema.Array(VcsPanelFileChange),
});
export type VcsPanelBranchDetails = typeof VcsPanelBranchDetails.Type;

export const VcsPanelBranchDetailsInput = Schema.Struct({
  deferCommitFiles: Schema.optional(Schema.Boolean),
  cwd: TrimmedNonEmptyStringSchema,
  branch: VcsRef,
  defaultCompareRef: GitRefName.pipe(Schema.NullOr),
  compareBaseRef: Schema.optional(GitRefName),
});
export type VcsPanelBranchDetailsInput = typeof VcsPanelBranchDetailsInput.Type;

export const VcsPanelBranchCommitsInput = Schema.Struct({
  deferCommitFiles: Schema.optional(Schema.Boolean),
  cwd: TrimmedNonEmptyStringSchema,
  branch: VcsRef,
  baseRef: Schema.optional(GitRefName.pipe(Schema.NullOr)),
  kind: Schema.optional(Schema.Literals(["history", "compare-history", "ahead", "behind"])),
  // Flags unsynced commits on branches without an upstream, as in branch details.
  defaultCompareRef: Schema.optional(GitRefName.pipe(Schema.NullOr)),
  skip: NonNegativeInt,
  limit: PositiveInt.check(Schema.isLessThanOrEqualTo(50)),
});
export type VcsPanelBranchCommitsInput = typeof VcsPanelBranchCommitsInput.Type;

export const VcsPanelBranchCommitsResult = Schema.Struct({
  commits: Schema.Array(VcsPanelCommitSummary),
  remaining: NonNegativeInt,
});
export type VcsPanelBranchCommitsResult = typeof VcsPanelBranchCommitsResult.Type;

export const VcsPanelStashDetailsInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  stashRef: GitRefName,
});
export type VcsPanelStashDetailsInput = typeof VcsPanelStashDetailsInput.Type;

export const VcsPanelStashDetails = Schema.Struct({
  refName: GitRefName,
  files: Schema.Array(VcsPanelFileChange),
});
export type VcsPanelStashDetails = typeof VcsPanelStashDetails.Type;

export const VcsPanelSnapshotInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  refresh: Schema.optional(Schema.Literals(["full", "working-tree"])),
});
export type VcsPanelSnapshotInput = typeof VcsPanelSnapshotInput.Type;

export const VcsPanelFetchAllRemotesInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  force: Schema.optional(Schema.Boolean),
});
export type VcsPanelFetchAllRemotesInput = typeof VcsPanelFetchAllRemotesInput.Type;

export const VcsPanelSnapshotResult = Schema.Struct({
  refsFingerprint: Schema.optional(Schema.String),
  status: Schema.Struct({
    isRepo: VcsStatusLocalShape.isRepo,
    sourceControlProvider: VcsStatusLocalShape.sourceControlProvider,
    hasPrimaryRemote: VcsStatusLocalShape.hasPrimaryRemote,
    isDefaultRef: VcsStatusLocalShape.isDefaultRef,
    refName: VcsStatusLocalShape.refName,
    hasWorkingTreeChanges: VcsStatusLocalShape.hasWorkingTreeChanges,
    hasUpstream: VcsStatusRemoteShape.hasUpstream,
    aheadCount: VcsStatusRemoteShape.aheadCount,
    behindCount: VcsStatusRemoteShape.behindCount,
  }),
  changeGroups: Schema.Array(VcsPanelChangeGroup),
  worktreeChangeSets: Schema.Array(VcsPanelWorktreeChangeSet),
  localBranches: Schema.Array(VcsRef),
  branchDetails: Schema.Array(VcsPanelBranchDetails),
  remotes: Schema.Array(VcsPanelRemote),
  actionableForkBranches: Schema.Array(VcsPanelActionableForkBranch),
  stashes: Schema.Array(VcsPanelStash),
  defaultCompareRef: Schema.NullOr(GitRefName),
});
export type VcsPanelSnapshotResult = typeof VcsPanelSnapshotResult.Type;

export const VcsPanelFileActionInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  paths: Schema.Array(GitFilePath).check(Schema.isMinLength(1)),
  staged: Schema.optional(Schema.Boolean),
});
export type VcsPanelFileActionInput = typeof VcsPanelFileActionInput.Type;

export const VcsPanelWorkingTreeFileEnrichmentInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  paths: Schema.Array(GitFilePath).check(Schema.isMinLength(1)),
});
export type VcsPanelWorkingTreeFileEnrichmentInput =
  typeof VcsPanelWorkingTreeFileEnrichmentInput.Type;

export const VcsPanelWorkingTreeFileEnrichmentResult = Schema.Struct({
  files: Schema.Array(VcsPanelFileChange),
  hiddenPaths: Schema.Array(GitFilePath),
});
export type VcsPanelWorkingTreeFileEnrichmentResult =
  typeof VcsPanelWorkingTreeFileEnrichmentResult.Type;

const VcsPanelFileDiffSource = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("working-tree"),
    staged: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("commit"),
    sha: TrimmedNonEmptyStringSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("compare"),
    baseRef: GitRefName,
    refName: GitRefName,
  }),
  Schema.Struct({
    kind: Schema.Literal("stash"),
    stashRef: GitRefName,
  }),
]);

export const VcsPanelFileDiffInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  path: GitFilePath,
  originalPath: Schema.optional(GitFilePath),
  staged: Schema.optional(Schema.Boolean),
  source: Schema.optional(VcsPanelFileDiffSource),
});
export type VcsPanelFileDiffInput = typeof VcsPanelFileDiffInput.Type;

export const VcsPanelFileDiffResult = Schema.Struct({
  path: GitFilePath,
  staged: Schema.Boolean,
  patch: Schema.String,
});
export type VcsPanelFileDiffResult = typeof VcsPanelFileDiffResult.Type;

export const VcsPanelCommitInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  message: Schema.optional(TrimmedNonEmptyStringSchema.check(Schema.isMaxLength(10_000))),
  push: Schema.optional(Schema.Boolean),
  paths: Schema.optional(Schema.Array(GitFilePath).check(Schema.isMinLength(1))),
});
export type VcsPanelCommitInput = typeof VcsPanelCommitInput.Type;

export const VcsPanelBranchActionInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  branchName: GitRefName,
  remoteName: Schema.optional(GitRefName),
  force: Schema.optional(Schema.Boolean),
  merge: Schema.optional(Schema.Boolean),
  // Forced pushes only: the remote branch tip the user saw when confirming the overwrite.
  expectedRemoteSha: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{40,64}$/))),
});
export type VcsPanelBranchActionInput = typeof VcsPanelBranchActionInput.Type;

export const VcsPanelDeleteBranchInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  branchName: GitRefName,
  remoteName: Schema.optional(GitRefName),
  force: Schema.optional(Schema.Boolean),
});
export type VcsPanelDeleteBranchInput = typeof VcsPanelDeleteBranchInput.Type;

export const VcsPanelCommitActionInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  sha: TrimmedNonEmptyStringSchema,
  branchName: Schema.optional(GitRefName),
});
export type VcsPanelCommitActionInput = typeof VcsPanelCommitActionInput.Type;

export const VcsPanelUndoCommitInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  branchName: Schema.optional(GitRefName),
  sha: Schema.optional(TrimmedNonEmptyStringSchema),
});
export type VcsPanelUndoCommitInput = typeof VcsPanelUndoCommitInput.Type;

export const VcsPanelRefActionInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  refName: GitRefName,
});
export type VcsPanelRefActionInput = typeof VcsPanelRefActionInput.Type;

export const VcsPanelRemoteInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  remoteName: GitRefName,
});
export type VcsPanelRemoteInput = typeof VcsPanelRemoteInput.Type;

export const VcsPanelAddRemoteInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  name: GitRefName,
  url: TrimmedNonEmptyStringSchema,
});
export type VcsPanelAddRemoteInput = typeof VcsPanelAddRemoteInput.Type;

export const VcsPanelStashInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  stashRef: Schema.optional(GitRefName),
  expectedSha: Schema.optional(
    Schema.NullOr(Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{40,64}$/))),
  ),
  message: Schema.optional(TrimmedNonEmptyStringSchema),
  includeUntracked: Schema.optional(Schema.Boolean),
  mode: Schema.optional(Schema.Literals(["all", "staged", "unstaged"])),
  paths: Schema.optional(Schema.Array(GitFilePath).check(Schema.isMinLength(1))),
});
export type VcsPanelStashInput = typeof VcsPanelStashInput.Type;

const VcsPanelCompareTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("working-tree") }),
  Schema.Struct({ kind: Schema.Literal("branch"), refName: GitRefName }),
  Schema.Struct({ kind: Schema.Literal("stash"), refName: GitRefName }),
]);

export const VcsPanelCompareInput = Schema.Struct({
  cwd: TrimmedNonEmptyStringSchema,
  left: VcsPanelCompareTarget,
  right: VcsPanelCompareTarget,
});
export type VcsPanelCompareInput = typeof VcsPanelCompareInput.Type;

export const VcsPanelCompareResult = Schema.Struct({
  patch: Schema.String,
});
export type VcsPanelCompareResult = typeof VcsPanelCompareResult.Type;

// RPC / domain errors

// Git stderr can echo credentials from argv and remote URLs. Only a fixed
// reason and a missing worktree's folder reach the error; newer, unknown reasons
// decode as absent through GitCommandError.
export const GitCommandFailureReason = Schema.Literals([
  "authentication_failed",
  "branch_already_exists",
  "branch_checked_out_in_worktree",
  "config_locked",
  "host_key_unverified",
  "not_a_repository",
  "path_already_exists",
  "push_hook_failed",
  "push_rejected_by_remote",
  "push_rejected_non_fast_forward",
  "ref_name_conflict",
  "ref_not_found",
  "remote_unreachable",
  "tag_would_be_clobbered",
]);
export type GitCommandFailureReason = typeof GitCommandFailureReason.Type;

export class GitCommandError extends Schema.TaggedError<GitCommandError>()("GitCommandError", {
  operation: Schema.String,
  command: Schema.String,
  cwd: Schema.String,
  argumentCount: Schema.optional(Schema.Number),
  exitCode: Schema.optional(Schema.Number),
  stdoutLength: Schema.optional(Schema.Number),
  stderrLength: Schema.optional(Schema.Number),
  outputLength: Schema.optional(Schema.Number),
  reason: ForwardCompatibleOptional(GitCommandFailureReason),
  /** A temporary network failure: the same command can succeed later with nothing changed. */
  retryable: Schema.optional(Schema.Boolean),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    const reason = this.reason === undefined ? "" : ` (${this.reason})`;
    return `Git command failed in ${this.operation} (${this.cwd}): ${this.detail}${reason}`;
  }
}

export class TextGenerationError extends Schema.TaggedError<TextGenerationError>()(
  "TextGenerationError",
  {
    operation: Schema.String,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Text generation failed in ${this.operation}: ${this.detail}`;
  }
}

/** Why GitManager, not the host, refused to open a pull request. Reported in analytics. */
export const GitManagerFailureReason = Schema.Literals([
  "branch-missing",
  "branch-not-checked-out",
  "worktree-stale",
  "head-moved",
  "detached-head",
  "head-is-base",
  "not-pushed",
  "unpushed-commits",
  "push-failed",
  "upstream-not-recorded",
  "push-hooks-unreadable",
  "private-unsupported",
  "body-not-written",
]);
export type GitManagerFailureReason = typeof GitManagerFailureReason.Type;

export class GitManagerError extends Schema.TaggedError<GitManagerError>()("GitManagerError", {
  operation: Schema.String,
  cwd: Schema.String,
  reason: ForwardCompatibleOptional(GitManagerFailureReason),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `Git manager failed in ${this.operation}: ${this.detail}`;
  }
}

export class GitPullRequestMaterializationError extends Schema.TaggedError<GitPullRequestMaterializationError>()(
  "GitPullRequestMaterializationError",
  {
    cwd: NonBlankString,
    pullRequestNumber: PositiveInt,
    headRepository: Schema.NullOr(TrimmedNonEmptyStringSchema),
    headBranch: GitRefName,
    localBranch: GitRefName,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to materialize pull request #${this.pullRequestNumber} branch ${this.headBranch} as ${this.localBranch}.`;
  }
}

export const GitManagerServiceError = Schema.Union([
  GitManagerError,
  GitPullRequestMaterializationError,
  GitCommandError,
  SourceControlProviderError,
  TextGenerationError,
]);
export type GitManagerServiceError = typeof GitManagerServiceError.Type;

const GitActionProgressBase = Schema.Struct({
  actionId: TrimmedNonEmptyStringSchema,
  cwd: NonBlankString,
  action: GitStackedAction,
});

const GitActionStartedEvent = Schema.Struct({
  ...GitActionProgressBase.fields,
  kind: Schema.Literal("action_started"),
  phases: Schema.Array(GitActionProgressPhase),
});
const GitActionPhaseStartedEvent = Schema.Struct({
  ...GitActionProgressBase.fields,
  kind: Schema.Literal("phase_started"),
  phase: GitActionProgressPhase,
  label: TrimmedNonEmptyStringSchema,
  createdBranch: Schema.optional(GitRefName),
});
const GitActionHookStartedEvent = Schema.Struct({
  ...GitActionProgressBase.fields,
  kind: Schema.Literal("hook_started"),
  hookName: TrimmedNonEmptyStringSchema,
});
const GitActionHookOutputEvent = Schema.Struct({
  ...GitActionProgressBase.fields,
  kind: Schema.Literal("hook_output"),
  hookName: Schema.NullOr(TrimmedNonEmptyStringSchema),
  stream: GitActionProgressStream,
  text: TrimmedNonEmptyStringSchema,
});
const GitActionHookFinishedEvent = Schema.Struct({
  ...GitActionProgressBase.fields,
  kind: Schema.Literal("hook_finished"),
  hookName: TrimmedNonEmptyStringSchema,
  exitCode: Schema.NullOr(Schema.Int),
  durationMs: Schema.NullOr(NonNegativeInt),
});
const GitActionFinishedEvent = Schema.Struct({
  ...GitActionProgressBase.fields,
  kind: Schema.Literal("action_finished"),
  result: GitRunStackedActionResult,
});
const GitActionFailedEvent = Schema.Struct({
  ...GitActionProgressBase.fields,
  kind: Schema.Literal("action_failed"),
  phase: Schema.NullOr(GitActionProgressPhase),
  message: TrimmedNonEmptyStringSchema,
  createdBranch: Schema.optional(GitRefName),
});

export const GitActionProgressEvent = Schema.Union([
  GitActionStartedEvent,
  GitActionPhaseStartedEvent,
  GitActionHookStartedEvent,
  GitActionHookOutputEvent,
  GitActionHookFinishedEvent,
  GitActionFinishedEvent,
  GitActionFailedEvent,
]);
export type GitActionProgressEvent = typeof GitActionProgressEvent.Type;
