import type { MessageResolver } from "~/i18n/messages";
import { mSource, msg, plural, part } from "gt-react";
import {
  trimAsciiWhitespace,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts/baseSchemas";
import { type EnvironmentMachineKind } from "@t3tools/contracts/environment";
import {
  type VcsPanelActionableForkBranch,
  type VcsPanelBranchDetails,
  type VcsPanelChangeGroup,
  type VcsPanelFileChange,
  type VcsPanelFileDiffInput,
  type VcsPanelStash,
  type VcsPanelSnapshotResult,
  type VcsRef,
} from "@t3tools/contracts/git";
import { type LocalApi } from "@t3tools/contracts/ipc";
import { normalizeGitRemoteUrl } from "@t3tools/shared/git";
import { shouldIncludeBranchPickerItem } from "../BranchToolbar.logic";

const nonAsciiRefWhitespace = /(?! )[\p{Z}\u0085\uFEFF]/gu;

export function formatPanelRefLabel(refName: string): string {
  // Git forbids backslashes in ref names, so the escapes cannot collide with literal names.
  return refName.replace(
    nonAsciiRefWhitespace,
    (character) => `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`,
  );
}

export function filterCompareBaseRefs(refs: readonly string[], query: string): string[] {
  const normalizedQuery = trimAsciiWhitespace(query).toLowerCase();
  if (normalizedQuery.includes("\\")) {
    return refs.filter((refName) =>
      formatPanelRefLabel(refName).toLowerCase().includes(normalizedQuery),
    );
  }
  if (normalizedQuery.search(nonAsciiRefWhitespace) !== -1) {
    return refs.filter((refName) => refName.toLowerCase().includes(normalizedQuery));
  }
  return refs.filter((itemValue) =>
    shouldIncludeBranchPickerItem({
      itemValue,
      normalizedQuery,
      createBranchItemValue: null,
      checkoutPullRequestItemValue: null,
    }),
  );
}

export type AttentionKind = "conflicts" | "diverged" | "behind" | "unpushed" | "dirty" | "stale";

export type BranchSyncState = "fetch" | "pull" | "push" | "publish" | "diverged";

export interface PanelChangedFile extends VcsPanelFileChange {
  readonly hasStagedChanges: boolean;
  readonly hasUnstagedChanges: boolean;
  readonly hasConflicts: boolean;
}

function mergedPanelFileStatus(
  statuses: ReadonlySet<VcsPanelFileChange["status"]>,
): VcsPanelFileChange["status"] {
  if (statuses.has("conflicted")) return "conflicted";
  if (statuses.has("deleted")) return "deleted";
  if (statuses.has("renamed")) return "renamed";
  if (statuses.has("copied")) return "copied";
  if (statuses.has("added")) return "added";
  if (statuses.has("untracked")) return "untracked";
  return "modified";
}

export function mergePanelChangeGroups(groups: readonly VcsPanelChangeGroup[]): PanelChangedFile[] {
  const files = new Map<
    string,
    {
      originalPath: string | null;
      statuses: Set<VcsPanelFileChange["status"]>;
      insertions: number;
      deletions: number;
      hasStagedChanges: boolean;
      hasUnstagedChanges: boolean;
      hasConflicts: boolean;
    }
  >();

  for (const group of groups) {
    for (const file of group.files) {
      const existing = files.get(file.path) ?? {
        originalPath: file.originalPath,
        statuses: new Set<VcsPanelFileChange["status"]>(),
        insertions: 0,
        deletions: 0,
        hasStagedChanges: false,
        hasUnstagedChanges: false,
        hasConflicts: false,
      };
      existing.originalPath ??= file.originalPath;
      existing.statuses.add(file.status);
      existing.insertions += file.insertions;
      existing.deletions += file.deletions;
      existing.hasStagedChanges ||= group.kind === "staged";
      existing.hasUnstagedChanges ||= group.kind === "unstaged";
      existing.hasConflicts ||= group.kind === "conflicts";
      files.set(file.path, existing);
    }
  }

  return [...files.entries()]
    .map(([path, file]) => ({
      path,
      originalPath: file.originalPath,
      status: mergedPanelFileStatus(file.statuses),
      insertions: file.insertions,
      deletions: file.deletions,
      hasStagedChanges: file.hasStagedChanges,
      hasUnstagedChanges: file.hasUnstagedChanges,
      hasConflicts: file.hasConflicts,
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
}

export function panelBranchSyncCounts(
  branch: VcsRef,
  snapshot: VcsPanelSnapshotResult,
): { readonly aheadCount: number; readonly behindCount: number } {
  if (branch.current) {
    return {
      aheadCount: snapshot.status.aheadCount,
      behindCount: snapshot.status.behindCount,
    };
  }
  return {
    aheadCount: branch.aheadCount ?? 0,
    behindCount: branch.behindCount ?? 0,
  };
}

export function panelBranchHasUpstream(branch: VcsRef, snapshot: VcsPanelSnapshotResult): boolean {
  const upstreamName = branch.upstreamName;
  if (!upstreamName) return branch.current && snapshot.status.hasUpstream;
  if (
    !branch.upstreamRemoteName ||
    branch.upstreamRemoteName === "." ||
    !snapshot.remotes.some((remote) => remote.name === branch.upstreamRemoteName)
  ) {
    return false;
  }
  return upstreamName === `${branch.upstreamRemoteName}/${branch.name}`;
}

/**
 * The remote branch tip a push of `branch` to `remoteName` (default: its same-name upstream)
 * would replace, as `snapshot` showed it. Forced pushes send it as `expectedRemoteSha` so they
 * overwrite only that commit.
 */
export function panelBranchPushTargetSha(
  branch: VcsRef,
  snapshot: VcsPanelSnapshotResult,
  remoteName?: string,
): string | undefined {
  const targetRemoteName =
    remoteName ??
    (panelBranchHasUpstream(branch, snapshot) ? branch.upstreamRemoteName : undefined);
  if (!targetRemoteName) return undefined;
  return snapshot.remotes
    .find((remote) => remote.name === targetRemoteName)
    ?.branches.find((remoteBranch) => remoteBranch.name === branch.name)?.sha;
}

export function panelBranchSyncState(
  branch: VcsRef,
  snapshot: VcsPanelSnapshotResult,
): BranchSyncState {
  const hasUpstream = panelBranchHasUpstream(branch, snapshot);
  const { aheadCount, behindCount } = panelBranchSyncCounts(branch, snapshot);
  if (!hasUpstream) return "publish";
  if (aheadCount > 0 && behindCount > 0) return "diverged";
  if (behindCount > 0) return "pull";
  if (aheadCount > 0) return "push";
  return "fetch";
}

export function panelBranchOperationCwd(branch: VcsRef, fallbackCwd: string): string {
  return branch.worktreePath ?? fallbackCwd;
}

export function panelBranchAttention(
  branch: VcsRef,
  snapshot: VcsPanelSnapshotResult,
): AttentionKind {
  const hasUpstream = panelBranchHasUpstream(branch, snapshot);
  const { aheadCount, behindCount } = panelBranchSyncCounts(branch, snapshot);
  if (!hasUpstream) return "unpushed";
  if (aheadCount > 0 && behindCount > 0) return "diverged";
  if (behindCount > 0) return "behind";
  if (aheadCount > 0) return "unpushed";
  return "stale";
}

/** Detail identity excludes working-tree changes, which cannot change committed history. */
export function panelBranchDetailsFingerprint(snapshot: VcsPanelSnapshotResult): string {
  return JSON.stringify([
    snapshot.refsFingerprint,
    snapshot.status.refName,
    snapshot.localBranches,
    snapshot.remotes,
    snapshot.actionableForkBranches,
    snapshot.defaultCompareRef,
  ]);
}

type PanelRefreshMode = "full" | "working-tree";

export function confirmSourceControlPanelMutation(
  confirm: LocalApi["dialogs"]["confirm"],
  message: string,
): Promise<boolean> {
  return confirm(message, { variant: "destructive" });
}

export interface SourceControlEnvironmentCandidate {
  readonly projectId?: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly isPrimary: boolean;
  readonly machine: EnvironmentMachineKind;
  readonly cwd: string;
  readonly connected: boolean;
}

export interface FederatedSourceControlTarget extends SourceControlEnvironmentCandidate {
  readonly active: boolean;
  readonly worktreePath: string | null;
}

export interface SourceControlPeerSyncTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

export function branchNeedsRepositoryPublish(
  branch: VcsRef,
  snapshot: VcsPanelSnapshotResult,
): boolean {
  return snapshot.remotes.length === 0 && !panelBranchHasUpstream(branch, snapshot);
}

export function resolveFederatedSourceControlTargets(input: {
  readonly activeEnvironmentId: EnvironmentId;
  readonly activeCwd: string;
  readonly activeWorktreePath: string | null;
  readonly candidates: readonly SourceControlEnvironmentCandidate[];
}): FederatedSourceControlTarget[] {
  const targetByEnvironmentId = new Map<EnvironmentId, FederatedSourceControlTarget>();
  for (const candidate of input.candidates) {
    if (!candidate.connected || targetByEnvironmentId.has(candidate.environmentId)) continue;
    const active = candidate.environmentId === input.activeEnvironmentId;
    targetByEnvironmentId.set(candidate.environmentId, {
      ...candidate,
      active,
      cwd: active ? input.activeCwd : candidate.cwd,
      worktreePath: active ? input.activeWorktreePath : null,
    });
  }

  return [...targetByEnvironmentId.values()].toSorted((left, right) => {
    if (left.active !== right.active) return left.active ? -1 : 1;
    if (left.isPrimary !== right.isPrimary) return left.isPrimary ? -1 : 1;
    return left.label.localeCompare(right.label);
  });
}

interface TrackedBranchRemote {
  readonly branchName: string;
  readonly remoteKey: string;
}

function trackedBranchRemote(
  branch: VcsRef,
  snapshot: VcsPanelSnapshotResult,
  direction: "fetch" | "push",
): TrackedBranchRemote | null {
  const upstreamName = branch.upstreamName;
  if (!upstreamName || !branch.upstreamRemoteName || branch.upstreamRemoteName === ".") return null;

  const remote = snapshot.remotes.find((candidate) => candidate.name === branch.upstreamRemoteName);
  if (!remote || !upstreamName.startsWith(`${remote.name}/`)) return null;

  const remoteUrl =
    direction === "push"
      ? (remote.pushUrl ?? remote.fetchUrl)
      : (remote.fetchUrl ?? remote.pushUrl);
  if (!remoteUrl) return null;

  return {
    branchName: upstreamName.slice(remote.name.length + 1),
    remoteKey: normalizeGitRemoteUrl(remoteUrl),
  };
}

/**
 * Identity of a tracked branch state that is the same in every environment holding it: the same
 * remote branch, local tip and remote-tracking tip. The panel shows such a branch once.
 */
export function federatedBranchIdentity(
  branch: VcsRef,
  snapshot: VcsPanelSnapshotResult,
): string | null {
  const remote = trackedBranchRemote(branch, snapshot, "fetch");
  if (!remote || !branch.sha) return null;
  const upstreamSha = snapshot.remotes
    .find((candidate) => candidate.name === branch.upstreamRemoteName)
    ?.branches.find((candidate) => candidate.fullRefName === branch.upstreamName)?.sha;
  return JSON.stringify(["branch", remote.remoteKey, remote.branchName, branch.sha, upstreamSha]);
}

/** Identity of a branch compared with a fork's remote branch, as for `federatedBranchIdentity`. */
export function federatedForkIdentity(
  fork: VcsPanelActionableForkBranch,
  branch: VcsRef,
  snapshot: VcsPanelSnapshotResult,
): string | null {
  const remote = snapshot.remotes.find((candidate) => candidate.name === fork.remoteName);
  const remoteUrl = remote?.fetchUrl ?? remote?.pushUrl;
  if (!remote || !remoteUrl || !branch.sha) return null;
  const remoteSha = remote.branches.find(
    (candidate) => candidate.fullRefName === fork.remoteRefName,
  )?.sha;
  return JSON.stringify([
    "fork",
    normalizeGitRemoteUrl(remoteUrl),
    fork.remoteBranchName,
    branch.sha,
    remoteSha,
  ]);
}

export interface FederatedItem<T> {
  readonly environmentId: EnvironmentId;
  readonly item: T;
  /** The same item in other environments, which share its fetches and pulls. */
  readonly peers: readonly { readonly environmentId: EnvironmentId; readonly item: T }[];
}

/** Merges environment item lists in order; the first environment holding an identity owns it. */
export function mergeFederatedItems<T>(
  groups: readonly {
    readonly environmentId: EnvironmentId;
    readonly entries: readonly { readonly item: T; readonly identity: string | null }[];
  }[],
): FederatedItem<T>[] {
  const merged: Array<FederatedItem<T> & { peers: Array<FederatedItem<T>["peers"][number]> }> = [];
  const byIdentity = new Map<string, (typeof merged)[number]>();
  for (const group of groups) {
    for (const { item, identity } of group.entries) {
      const owner = identity === null ? undefined : byIdentity.get(identity);
      if (owner && owner.environmentId !== group.environmentId) {
        owner.peers.push({ environmentId: group.environmentId, item });
        continue;
      }
      const entry = { environmentId: group.environmentId, item, peers: [] };
      merged.push(entry);
      if (identity !== null && !owner) byIdentity.set(identity, entry);
    }
  }
  return merged;
}

function panelBranchCheckoutIsDirty(branch: VcsRef, snapshot: VcsPanelSnapshotResult): boolean {
  if (branch.current) return snapshot.status.hasWorkingTreeChanges;
  return snapshot.worktreeChangeSets.some(
    (changeSet) =>
      changeSet.branchName === branch.name && changeSet.worktreePath === branch.worktreePath,
  );
}

/**
 * The peer's copy of a pushed branch when it can only fast-forward. It may be checked out in the
 * peer's panel cwd, in a sibling worktree, or nowhere; the panel cwd differs between the active
 * environment (the thread's checkout) and the others (the project root).
 */
function eligiblePeerBranch(input: {
  readonly snapshot: VcsPanelSnapshotResult;
  readonly cwd: string;
  readonly branchName: string;
  readonly remote: TrackedBranchRemote;
}): { readonly branch: VcsRef; readonly cwd: string } | null {
  if (!input.snapshot.status.isRepo) return null;

  const branch = input.snapshot.localBranches.find(
    (candidate) => candidate.name === input.branchName,
  );
  if (
    !branch ||
    !panelBranchHasUpstream(branch, input.snapshot) ||
    panelBranchCheckoutIsDirty(branch, input.snapshot)
  ) {
    return null;
  }

  const trackedRemote = trackedBranchRemote(branch, input.snapshot, "fetch");
  if (
    !trackedRemote ||
    trackedRemote.remoteKey !== input.remote.remoteKey ||
    trackedRemote.branchName !== input.remote.branchName
  ) {
    return null;
  }

  const counts = panelBranchSyncCounts(branch, input.snapshot);
  if (counts.aheadCount > 0) return null;
  return { branch, cwd: panelBranchOperationCwd(branch, input.cwd) };
}

/**
 * Push one branch and then fast-forward its local copies on every other connected environment,
 * the active one included when another environment pushes. A push failure rejects immediately
 * without touching peers. Peer reads and mutations are best-effort because their availability
 * must not turn a successful source push into a reported push failure.
 */
export async function pushBranchAndSyncPeers(options: {
  readonly sourceEnvironmentId: EnvironmentId;
  readonly sourceBranch: VcsRef;
  readonly sourceSnapshot: VcsPanelSnapshotResult;
  readonly force: boolean;
  readonly peerTargets: readonly SourceControlPeerSyncTarget[];
  readonly push: () => Promise<void>;
  readonly readPeerSnapshot: (
    target: SourceControlPeerSyncTarget,
  ) => Promise<VcsPanelSnapshotResult>;
  readonly fetchPeerBranch: (
    target: SourceControlPeerSyncTarget,
    branchName: string,
  ) => Promise<void>;
  readonly pullPeerBranch: (
    target: SourceControlPeerSyncTarget,
    branchName: string,
  ) => Promise<void>;
  readonly onPeerError?: (target: SourceControlPeerSyncTarget, error: unknown) => void;
}): Promise<void> {
  const sourceRemote = trackedBranchRemote(options.sourceBranch, options.sourceSnapshot, "push");
  const shouldSyncPeers =
    !options.force &&
    sourceRemote !== null &&
    panelBranchSyncState(options.sourceBranch, options.sourceSnapshot) === "push";

  if (!shouldSyncPeers) {
    await options.push();
    return;
  }

  const peerTargets = options.peerTargets.filter(
    (target) => target.environmentId !== options.sourceEnvironmentId,
  );
  // Peer eligibility reads run beside the push so a slow environment never delays it; peers are
  // only fetched and fast-forwarded once the push has succeeded.
  const pushed = options.push();
  const peerSyncs = peerTargets.map(async (target) => {
    let fetchCwd: string;
    try {
      const eligible = eligiblePeerBranch({
        snapshot: await options.readPeerSnapshot(target),
        cwd: target.cwd,
        branchName: options.sourceBranch.name,
        remote: sourceRemote,
      });
      if (!eligible) return;
      fetchCwd = eligible.cwd;
    } catch (error) {
      options.onPeerError?.(target, error);
      return;
    }
    try {
      await pushed;
    } catch {
      // The caller reports the push failure itself.
      return;
    }
    try {
      await options.fetchPeerBranch({ ...target, cwd: fetchCwd }, options.sourceBranch.name);
      const snapshot = await options.readPeerSnapshot(target);
      const eligible = eligiblePeerBranch({
        snapshot,
        cwd: target.cwd,
        branchName: options.sourceBranch.name,
        remote: sourceRemote,
      });
      if (!eligible) return;
      if (panelBranchSyncCounts(eligible.branch, snapshot).behindCount > 0) {
        await options.pullPeerBranch({ ...target, cwd: eligible.cwd }, options.sourceBranch.name);
      }
    } catch (error) {
      options.onPeerError?.(target, error);
    }
  });

  await pushed;
  await Promise.all(peerSyncs);
}

export interface PanelRefreshRequest {
  readonly mode: PanelRefreshMode;
  // Authoritative reads never join a snapshot request that began before the caller's mutation.
  readonly authoritative: boolean;
}

interface QueuedPanelRefresh extends PanelRefreshRequest {
  readonly settle: readonly (() => void)[];
}

export interface PanelRefreshQueue {
  inFlight: boolean;
  queued: QueuedPanelRefresh | null;
}

/**
 * Queue a refresh behind the running one. The returned promise settles once the queued run that
 * covers this request completes or fails, so callers can hold their busy state until then.
 */
export function enqueuePanelRefresh(
  queue: PanelRefreshQueue,
  request: PanelRefreshRequest,
): Promise<void> {
  return new Promise((resolve) => {
    const current = queue.queued;
    queue.queued = {
      mode: current?.mode === "full" || request.mode === "full" ? "full" : "working-tree",
      authoritative: (current?.authoritative ?? false) || request.authoritative,
      settle: [...(current?.settle ?? []), resolve],
    };
  });
}

/** Run a refresh, then every refresh queued while it ran, merging requests queued together. */
export async function drainPanelRefreshQueue(
  queue: PanelRefreshQueue,
  initial: PanelRefreshRequest,
  options: {
    readonly run: (request: PanelRefreshRequest) => Promise<void>;
    readonly onError: (error: unknown) => void;
  },
): Promise<void> {
  queue.inFlight = true;
  try {
    let request = initial;
    let settle: readonly (() => void)[] = [];
    while (true) {
      try {
        await options.run(request);
      } catch (error) {
        options.onError(error);
      }
      for (const resolve of settle) resolve();
      const queued = queue.queued;
      queue.queued = null;
      if (queued === null) return;
      request = { mode: queued.mode, authoritative: queued.authoritative };
      settle = queued.settle;
    }
  } finally {
    queue.inFlight = false;
  }
}

type PanelActionResult =
  | { readonly status: "success" }
  | { readonly status: "failure"; readonly error: unknown };

export async function runPanelActionAndReconcile(options: {
  readonly action: () => Promise<void>;
  readonly reconcile: () => Promise<void>;
}): Promise<PanelActionResult> {
  let result: PanelActionResult;
  try {
    await options.action();
    result = { status: "success" };
  } catch (error) {
    result = { status: "failure", error };
  }
  try {
    await options.reconcile();
  } catch (error) {
    return result.status === "failure" ? result : { status: "failure", error };
  }
  return result;
}

export async function resolveBranchSyncSnapshot(options: {
  readonly snapshot: VcsPanelSnapshotResult;
  readonly fetchFirst: boolean;
  readonly fetch: () => Promise<void>;
  readonly refreshSnapshot: () => Promise<VcsPanelSnapshotResult>;
}): Promise<VcsPanelSnapshotResult> {
  if (!options.fetchFirst) return options.snapshot;
  await options.fetch();
  return options.refreshSnapshot();
}

export function beginPanelAction(runningActionKeys: Set<string>, actionKey: string): boolean {
  if (runningActionKeys.has(actionKey)) return false;
  // Stash mutations can renumber every stash ref, so only one can run at a time.
  if (
    actionKey.startsWith("stash-mutation:") &&
    [...runningActionKeys].some((key) => key.startsWith("stash-mutation:"))
  )
    return false;
  runningActionKeys.add(actionKey);
  return true;
}

export function beginPanelDetailRequest(requestsByKey: Map<string, number>, key: string): number {
  const requestId = (requestsByKey.get(key) ?? 0) + 1;
  requestsByKey.set(key, requestId);
  return requestId;
}

/**
 * Advances every tracked key outside `keptKeys`, so reads still running for them can no longer
 * land. Returns the superseded keys.
 */
export function supersedePanelDetailRequests(
  requestsByKey: Map<string, number>,
  keptKeys: ReadonlySet<string>,
): string[] {
  const superseded = [...requestsByKey.keys()].filter((key) => !keptKeys.has(key));
  for (const key of superseded) beginPanelDetailRequest(requestsByKey, key);
  return superseded;
}

export function isLatestPanelDetailRequest(
  requestsByKey: ReadonlyMap<string, number>,
  key: string,
  requestId: number,
): boolean {
  return requestsByKey.get(key) === requestId;
}

export function branchIsCheckedOut(branch: VcsRef | undefined): boolean {
  return branch?.current === true || branch?.worktreePath != null;
}

export type ForcedBranchSyncSide = "push" | "pull";

export interface ForcedBranchSyncConfirmation {
  readonly side: ForcedBranchSyncSide;
  readonly message: string;
}

// Shift-click sync forces whichever direction the branch needs, so the prompt
// names what will be overwritten; states where force changes nothing skip it.
// Force may only be applied to the confirmed side.
export function forcedBranchSyncConfirmation(
  branch: VcsRef,
  state: BranchSyncState,
  fetchFirst: boolean,
  m: MessageResolver = mSource,
): ForcedBranchSyncConfirmation | null {
  const branchLabel = formatPanelRefLabel(branch.name);
  const reset = {
    side: "pull",
    message: branchIsCheckedOut(branch)
      ? m(
          msg`Reset ${{ branch: branchLabel }} to its upstream? Uncommitted changes and local commits are discarded.`,
        )
      : m(
          msg`Reset ${{ branch: branchLabel }} to its upstream? Local commits on it are discarded.`,
        ),
  } as const;
  switch (state) {
    case "publish":
    case "push":
      return {
        side: "push",
        message: m(
          msg`Force push ${{ branch: branchLabel }}? The remote branch is replaced with your local commits.`,
        ),
      };
    case "pull":
      return reset;
    case "fetch":
      return branch.current && fetchFirst ? reset : null;
    case "diverged":
      return null;
  }
}

/**
 * After fetch-first, the branch may need the other direction than the one the user confirmed.
 * Returns the confirmation for the side that would actually be forced, or null when the
 * confirmed side still applies or nothing would be forced.
 */
export function forcedBranchSyncReconfirmation(
  branch: VcsRef,
  confirmedSide: ForcedBranchSyncSide | null,
  stateAfterFetch: BranchSyncState,
  m: MessageResolver = mSource,
): ForcedBranchSyncConfirmation | null {
  if (confirmedSide === null) return null;
  const confirmation = forcedBranchSyncConfirmation(branch, stateAfterFetch, false, m);
  return confirmation && confirmation.side !== confirmedSide ? confirmation : null;
}

export function namedBranchOperationCwd(
  branches: readonly VcsRef[],
  branchName: string,
  fallbackCwd: string,
): string {
  const branch = branches.find((candidate) => candidate.name === branchName);
  return branch ? panelBranchOperationCwd(branch, fallbackCwd) : fallbackCwd;
}

export type PanelFileDiffLoadState =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly patch: string }
  | { readonly status: "error"; readonly message: string };

export function vcsPanelSnapshotFingerprint(cwd: string, snapshot: VcsPanelSnapshotResult): string {
  return `${cwd}\0${JSON.stringify(snapshot)}`;
}

export function stashIdentityKey(stash: VcsPanelStash): string {
  return stash.sha ? `sha:${stash.sha}` : `ref:${stash.refName}`;
}

// Reads target the immutable stash commit; mutations keep the positional ref plus expectedSha.
export function stashReadRef(stash: VcsPanelStash): string {
  return stash.sha ?? stash.refName;
}

type PanelFileDiffSource = NonNullable<VcsPanelFileDiffInput["source"]>;

// Commit and stash-commit patches never change, so a loaded one can be reused on reopen.
export function isImmutableFileDiffSource(source: PanelFileDiffSource): boolean {
  switch (source.kind) {
    case "commit":
      return true;
    case "stash":
      return !source.stashRef.startsWith("stash@{");
    case "compare":
    case "working-tree":
      return false;
  }
}

/** Compare-diff sources for loaded branch details, which are stored under several alias keys. */
export function branchCompareFileDiffRequests(details: Iterable<VcsPanelBranchDetails>): {
  readonly file: VcsPanelFileChange;
  readonly source: Extract<PanelFileDiffSource, { readonly kind: "compare" }>;
}[] {
  const seen = new Set<string>();
  return [...details].flatMap((detail) => {
    const baseRef = detail.baseRef;
    if (!baseRef) return [];
    const identity = `${baseRef}\0${detail.name}`;
    if (seen.has(identity)) return [];
    seen.add(identity);
    return detail.compareFiles.map((file) => ({
      file,
      source: { kind: "compare" as const, baseRef, refName: detail.name },
    }));
  });
}

export function beginPanelFileDiffLoad(
  current: PanelFileDiffLoadState | undefined,
  options: { readonly preserveLoaded?: boolean } = {},
): PanelFileDiffLoadState {
  if (options.preserveLoaded && current?.status === "loaded") return current;
  return { status: "loading" };
}

export function completePanelFileDiffLoad(
  current: PanelFileDiffLoadState | undefined,
  patch: string,
): PanelFileDiffLoadState {
  if (current?.status === "loaded" && current.patch === patch) return current;
  return { status: "loaded", patch };
}

export function failPanelFileDiffLoad(
  current: PanelFileDiffLoadState | undefined,
  message: string,
  options: { readonly preserveLoaded?: boolean } = {},
): PanelFileDiffLoadState {
  if (options.preserveLoaded && current?.status === "loaded") return current;
  return { status: "error", message };
}

export function formatRelativeDate(
  value: string | null | undefined,
  now = Date.now(),
  resolve: MessageResolver = mSource,
): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const elapsedMs = now - time;
  if (elapsedMs < 60_000) return resolve(msg("just now"));
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60)
    return resolve(
      msg`${plural({ count: minutes }, { one: part`${{ count: minutes }} minute ago`, other: part`${{ count: minutes }} minutes ago` })}`,
    );
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return resolve(
      msg`${plural({ count: hours }, { one: part`${{ count: hours }} hour ago`, other: part`${{ count: hours }} hours ago` })}`,
    );
  const days = Math.floor(hours / 24);
  if (days === 1) return resolve(msg("yesterday"));
  if (days < 7)
    return resolve(
      msg`${plural({ count: days }, { one: part`${{ count: days }} day ago`, other: part`${{ count: days }} days ago` })}`,
    );
  const weeks = Math.floor(days / 7);
  if (weeks === 1) return resolve(msg("last week"));
  if (days < 30)
    return resolve(
      msg`${plural({ count: weeks }, { one: part`${{ count: weeks }} week ago`, other: part`${{ count: weeks }} weeks ago` })}`,
    );
  const months = Math.min(11, Math.floor(days / 30));
  if (days < 365)
    return resolve(
      msg`${plural({ count: months }, { one: part`${{ count: months }} month ago`, other: part`${{ count: months }} months ago` })}`,
    );
  const years = Math.floor(days / 365);
  return resolve(
    msg`${plural({ count: years }, { one: part`${{ count: years }} year ago`, other: part`${{ count: years }} years ago` })}`,
  );
}

/** Match the item being acted on, including operations on its expanded children. */
export function panelItemActivity(
  runningActions: ReadonlyMap<string, string>,
  keys: readonly string[],
  prefixes: readonly string[] = [],
): string | null {
  for (const [key, label] of runningActions) {
    if (keys.includes(key) || prefixes.some((prefix) => key.startsWith(prefix))) return label;
  }
  return null;
}
