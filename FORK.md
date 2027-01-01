# Custom Branch Changes

> Keep this file readable for humans: do not hard-wrap prose lines; let editors wrap long lines visually. Keep headings, lists, tables, and code blocks structurally formatted.
> Keep these notes a reflection of the current implementation status. History records, such as merge, ports, and update notes, are not meant for this file.
> Each top-level section declares its active worktree branch. `none` means no active worktree owns that section, and subsections inherit the parent section's branch.

## Upstream Baseline

Local feature heads whose associated PRs are closed remain local rebuild inputs; a closed PR is not an inactive-branch marker.

The fork integration boundary is the attached `base/main` control branch, with its Windows worktree at `E:\Projects\t3code.worktrees\base-main`. It advances only by fast-forward to the selected `upstream/main` commit. Each worktree update squashes the assigned branch, including `base/fork`, on its old upstream base, then rebases it onto that control commit while preserving upstream tracking. The completed branch carries one combined customization commit, in addition to follow-up fixes and documentation, directly above the control commit, or equals it if no customizations remain. Customization commits stay on their assigned branches.

For diagnosing existing verification failures, obtain native control results through the main checkout's `scripts/worktree-baseline.ts` `ensure` command; agents must not install or run checks in the control worktree directly. If an earlier failure prevented the relevant test from running, use the helper's `--test <repository-relative-file>` option for separately cached evidence. The helper fingerprints the control commit, host/toolchain, temporary directory, and test selection, and serializes producers sharing the control checkout. A failure seen in a fork worktree is pre-existing only when the same failure appears in the corresponding same-host control check. An unexecuted control check is missing evidence, not a reason to change fork code. Matching environment failures remain recorded without changing `base/main`.

## Fork Documentation And Worktree Orchestration

**Worktree branch:** `none`

`AGENTS.md` points implementation and evaluation work at this file. A task that only orchestrates worktree subagents follows its invoked skill instructions without loading unrelated documentation. Each feature or fix worktree keeps its branch-only contract in `BRANCH_DETAILS.md`, alongside accessory referenced documentation. These files are purposefully git-ignored through the repository's `.git/info/exclude`, not `.gitignore`. `base/fork`, and therefore `main`, consolidates `BRANCH_DETAILS.md` material here and tracks copies of the accessory documentation, but never tracks the branch-specific `BRANCH_DETAILS.md` files themselves. A newly created worktree restores its ignored files from `base/fork`: the branch's section here seeds `BRANCH_DETAILS.md`, and the accessory copies are copied in. A new accessory document joins that exclude block and gains a `base/fork` copy.

Recreate local `main` for each assembly. Feature and fix branches are read-only inputs; mirror `FORK.md` and `AGENTS.md` into `base/fork` as integration documentation changes. Rewind `main` to its latest upstream base, fast-forward to `base/main`, then apply all `base/fork` commits or fast-forward `main` to `base/fork` when equivalent. Cherry-pick each remaining worktree branch's commits onto `main` in turn. Complete its integration glue, focused validation, and affected `FORK.md` updates on `main` before applying the next branch. Reassess these notes against current branch implementations and documentation. Keep documentation with the glue it describes, in the cherry-pick commit for conflict resolutions or in the same follow-up integration commit for subsequent work.

[Protect the running app](AGENTS.md#protect-the-running-app) limits cleanup to processes started by the thread or its delegated tasks. Prefer captured PIDs. Before stopping a surviving child or detached helper without a captured PID, verify both its identity and which task started it. A matching name or worktree path alone is insufficient. Ask if ownership or the impact on other work remains unclear.

The repository-local orchestration skills divide responsibilities as follows:

- `$worktrees` is the worker contract for exact-worktree execution, same-host control comparison, runtime leases, cross-host source transfer, Android and iOS isolation, and owned teardown.
- `$spawn-worktree` dispatches one worker to one absolute worktree path with only its branch task and required skills. It requires the worker to read that worktree's git-ignored `BRANCH_DETAILS.md`, supervises runtime ownership without leaking orchestration context into the child prompt, and performs exact-worktree lease cleanup only after the worker is terminal.
- `$spawn-worktrees` inventories active non-`main` worktrees and dispatches through `$spawn-worktree`, explicitly excluding the `base/main` control worktree and inactive or maintainer-owned worktrees from worker tasks.
- `$update-worktree` squashes and rebases one assigned branch at the control boundary, assesses only the interaction between incoming upstream work and that branch's customizations, and adds adaptations and documentation as follow-ups on top.
- `$update-worktrees` first fetches upstream and fast-forwards a clean attached `base/main` to the selected `upstream/main` boundary. Only after verifying that exact control state does it dispatch the individual branch updates; it does not mutate the other worktrees itself.
- `$rebuild-main` rebuilds only local `main` from the control boundary and `base/fork`, then applies each remaining worktree branch with its integration glue and `FORK.md` updates before proceeding to the next. Feature and fix branches are read-only throughout this workflow; `base/fork` receives the mirrored documentation commits.
- `$babysit-worktrees` delegates each branch's pull-request comments through `$babysit`, then invokes `$rebuild-main` when fixes were produced. `$update-prs` delegates pull-request publication through `$pr` without doing branch work in the orchestrator.
- `$update-unattended` sequences the full maintenance run: update all worktrees, integrate them, push tracked branches, synchronize the Windows and Mac checkouts, and build the configured Windows, macOS, and Android artifacts. Its per-platform command recipes remain authoritative in that skill.

A branch section whose heading is marked `(Currently Inactive)` and that names a worktree branch describes a deferred branch. Its worktree stays in place, but worktree orchestration skips it until the mark is removed: it is not updated, its pull request is not checked or babysat, and `$rebuild-main` does not integrate it unless it is maintainer-owned. Maintainer-owned branches remain read-only integration inputs under the refresh and commit-selection rules in `$rebuild-main`. `$spawn-worktrees` enforces the exclusion; the other orchestration skills dispatch through it.

Every repository-local skill above includes matching `agents/openai.yaml` metadata for its user-facing name, description, and invocation policy. Keep that metadata paired with the corresponding `SKILL.md` when a skill is renamed, added, or removed.

The fork has five customization worktrees including `base/fork`, plus the `base/main` control and the `main` assembly checkout. We maintain project usage breakdown, both Windows SSH fixes and the parent lifecycle replacement. Preserve concurrent maintainer work by incorporating incoming commits before publishing a fast-forward update. A maintainer push to either SSH fix or the parent lifecycle branch does not change ownership. Technical review and CI do not establish external contribution eligibility or maintainer approval.

Primary files:

- `AGENTS.md`
- `.agents/skills/worktrees/SKILL.md`
- `.agents/skills/spawn-worktree/SKILL.md`
- `.agents/skills/spawn-worktrees/SKILL.md`
- `.agents/skills/update-worktree/SKILL.md`
- `.agents/skills/update-worktrees/SKILL.md`
- `.agents/skills/rebuild-main/SKILL.md`
- `.agents/skills/babysit-worktrees/SKILL.md`
- `.agents/skills/update-prs/SKILL.md`
- `.agents/skills/update-unattended/SKILL.md`

### Upstream maintainer ownership

Externally owned / pull-only contributions use the same ownership records, Git guards, refresh rules and read-only integration policy as maintainer-owned inputs. Their contributor ownership does not imply upstream maintainer approval.

A customization marked **maintainer-owned / pull-only** is excluded from local edits, squashing, rebasing, commits, pushes, PR title/description updates and automated review fixes. Only fetch/pull the maintainer's published branch. Its published source and PR link remain registered; a protected local tracking branch may be retained without a checkout. Do not start implementation, verification, review, commit or publication work on these branches. Only inspect or fetch/pull published maintainer source and maintain local ownership records unless the user explicitly changes this restriction. A new evidence comment requires an explicit user request and must not rewrite the original description. Check the ownership marker in the branch's ignored BRANCH_DETAILS.md and .piz/pr.md before any workflow; for a source registered without a checkout, use its records under `<git-common-dir>/maintainer-protection/branches/`. This restriction takes precedence over publication and update procedures above. Older implementation and verification details describe the local integration input until a maintainer revision is pulled; they are not proof of that revision. An unpublished rebuild supplied as a patch is not obtained by pulling the original PR branch. Synchronizing published history, including forced resynchronization after a maintainer rebase, is allowed. Integration fixes and validation belong on `main`; documentation commits belong on `main` and `base/fork`.

Local Git guards enforce commit and push protection on Windows and Mac across each clone's linked worktrees. The shared Git configuration includes `<git-common-dir>/maintainer-protection/config`; its repeated `t3.maintainerOwnedBranch` values are the protected branch registry, readable with `git config --get-all t3.maintainerOwnedBranch`. The guards reject commits, amendments and outgoing updates involving a protected branch as either source or destination, including force pushes and remote deletion. Existing Vite hooks still run. Incoming history synchronization remains allowed, including fetching rebased maintainer history and resetting the local branch to its published head. Keep this registry aligned with the ownership records above; agents must not bypass the guards to work on a maintainer-owned branch.

When tearing down a maintainer-owned worktree, remove its branch from the guard registry on every clone where protection was installed, alongside removing its ownership records and entire customization section from this file. Use `git config --file <git-common-dir>/maintainer-protection/config --fixed-value --unset-all t3.maintainerOwnedBranch <branch>` and verify that the branch is absent from the effective registry. Preserve the other protected branches and the retiring branch's remote counterpart on `origin`. If this is the last protected branch, first remove only the `maintainer-protection/config` include with `git config --local --fixed-value --unset-all include.path maintainer-protection/config`; verify that `core.hooksPath` resolves to the previous hooks, then remove the now-unused guard files. Never leave the guard hooks active with an empty registry.

## Published Database Compatibility

**Worktree branch:** `none`

Preserve every published fork migration ID and body when assembling `main`, including the historical lineage, archive and Magi schema. The table gives the assembly mapping. To determine which migrations an installation has applied, inspect its `effect_sql_migrations` ledger and schema read-only. Verify upgrades on isolated copies.

The published pre-V2 sequence ends at 68. Standalone `base/fork` retains upstream IDs through 192 and runs `193_DropMagiTables.ts` last. On `main`, keep the cleanup at its published ID 95. Main ID 164 already belongs to `ThreadWorktreeLookupIndex`. Upstream 164–177 map to published main IDs 186–199. Upstream 178–191 map to main IDs 200–213. Main 214 adds the archive folder activity index to the published schema. Upstream 192 replaces the run instance index at main 215.

| Main ID | Name                                      | Source                                                                      |
| ------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| 69      | `OrchestrationV2`                         | upstream `055_OrchestrationV2.ts`                                           |
| 70      | `RemoveRedundantProjectionIndexes`        | upstream `056_RemoveRedundantProjectionIndexes.ts`                          |
| 71      | `ThreadStorageLifecycle`                  | published fork `071_ThreadStorageLifecycle.ts`                              |
| 72      | `MagiV2Projections`                       | Published `057_MagiProjections.ts`, representing the standalone Magi schema |
| 73      | `MagiV2ArmClearingAndParticipants`        | main-only `073_MagiV2ArmClearingAndParticipants.ts`                         |
| 74      | `ScheduledTaskWebhooks`                   | upstream `057_ScheduledTaskWebhooks.ts`                                     |
| 75      | `WebhookRelayDeliveries`                  | upstream `058_WebhookRelayDeliveries.ts`                                    |
| 76      | `McpAppModelContext`                      | upstream `059_McpAppModelContext.ts`                                        |
| 77      | `ThreadSnapshotWindowIndexes`             | upstream `060_ThreadSnapshotWindowIndexes.ts`                               |
| 78      | `PullRequestReviewGuides`                 | upstream `061_PullRequestReviewGuides.ts`                                   |
| 79      | `ThreadFailureLookupIndex`                | upstream `062_ThreadFailureLookupIndex.ts`                                  |
| 80      | `DropUnusedV1Projections`                 | upstream `063_DropUnusedV1Projections.ts`                                   |
| 81      | `CanonicalizeThreadPullRequestLinks`      | upstream `064_CanonicalizeThreadPullRequestLinks.ts`                        |
| 82      | `CodexUsageNativeTurnIndex`               | upstream `065_CodexUsageNativeTurnIndex.ts`                                 |
| 83      | `RepairClientSettlementTimestamps`        | upstream `066_RepairClientSettlementTimestamps.ts`                          |
| 84      | `WebhookDedupe`                           | upstream `067_WebhookDedupe.ts`                                             |
| 85      | `ShellStopRequestIndex`                   | upstream `068_ShellStopRequestIndex.ts`                                     |
| 86      | `MagiAgentOnly`                           | final standalone Magi cleanup                                               |
| 87      | `ThreadMessageSearch`                     | upstream `069_ThreadMessageSearch.ts`                                       |
| 88      | `PeerLinks`                               | upstream `070_PeerLinks.ts`                                                 |
| 89      | `PeerLinkFence`                           | upstream `071_PeerLinkFence.ts`                                             |
| 90      | `WaitingLinkRequestIndex`                 | upstream `072_WaitingLinkRequestIndex.ts`                                   |
| 91      | `ActiveTurnItemIndexes`                   | upstream `073_ActiveTurnItemIndexes.ts`                                     |
| 92      | `ExcludeAttachmentPlaceholdersFromSearch` | upstream `074_ExcludeAttachmentPlaceholdersFromSearch.ts`                   |
| 93      | `SubagentDeliveryState`                   | published fork copy of upstream `075_SubagentDeliveryState.ts`              |
| 94      | `ProjectionProjectsPinArchive`            | upstream `076_ProjectionProjectsPinArchive.ts`                              |
| 95      | `DropMagiTables`                          | base/fork `193_DropMagiTables.ts`                                           |
| 96      | `RepairBooleanSettledOverride`            | upstream `077_RepairBooleanSettledOverride.ts`                              |
| 97      | `DropOrchestrationEventCorrelationIndex`  | upstream `078_DropOrchestrationEventCorrelationIndex.ts`                    |
| 98      | `DelegatedRecoveryIndexes`                | upstream `079_DelegatedRecoveryIndexes.ts`                                  |
| 99      | `ScheduledTaskThreadMode`                 | upstream `080_ScheduledTaskThreadMode.ts`                                   |
| 100     | `ProjectionMessageSearchText`             | upstream `081_ProjectionMessageSearchText.ts`                               |
| 101     | `TurnItemConversationIndex`               | upstream `082_TurnItemConversationIndex.ts`                                 |
| 102     | `CommandReadIndexes`                      | upstream `083_CommandReadIndexes.ts`                                        |
| 103     | `LastExecutedRunIndex`                    | upstream `084_LastExecutedRunIndex.ts`                                      |
| 104     | `TurnItemCounts`                          | upstream `085_TurnItemCounts.ts`                                            |
| 105     | `QueuedTurnInputIndex`                    | upstream `086_QueuedTurnInputIndex.ts`                                      |
| 106     | `ProjectionProjectsCustomTitle`           | upstream `087_ProjectionProjectsCustomTitle.ts`                             |
| 107     | `TurnItemTypeStatusIndex`                 | upstream `088_TurnItemTypeStatusIndex.ts`                                   |
| 108     | `ShellThreadReadIndexes`                  | upstream `089_ShellThreadReadIndexes.ts`                                    |
| 109     | `AuthConnectDevices`                      | upstream `090_AuthConnectDevices.ts`                                        |
| 110     | `AuthConnectDeniedRequests`               | upstream `091_AuthConnectDeniedRequests.ts`                                 |
| 111     | `QueuedTurnInputIndexJsonValid`           | upstream `092_QueuedTurnInputIndexJsonValid.ts`                             |
| 112     | `ProviderTurnAttemptIndex`                | upstream `093_ProviderTurnAttemptIndex.ts`                                  |
| 113     | `TurnItemMessageOrdinalIndex`             | upstream `094_TurnItemMessageOrdinalIndex.ts`                               |
| 114     | `TurnItemInlineWorkOutput`                | upstream `095_TurnItemInlineWorkOutput.ts`                                  |
| 115     | `RepairStaleTitleRegeneration`            | upstream `096_RepairStaleTitleRegeneration.ts`                              |
| 116     | `IssueTrackerBindings`                    | upstream `097_IssueTrackerBindings.ts`                                      |
| 117     | `ActiveShellIndexIndexes`                 | upstream `098_ActiveShellIndexIndexes.ts`                                   |
| 118     | `BackgroundRecoveryIndexes`               | upstream `099_BackgroundRecoveryIndexes.ts`                                 |
| 119     | `TurnStartReadIndexes`                    | upstream `100_TurnStartReadIndexes.ts`                                      |
| 120     | `DelegatedTaskReadIndexes`                | upstream `101_DelegatedTaskReadIndexes.ts`                                  |
| 121     | `ThreadItemCounts`                        | upstream `102_ThreadItemCounts.ts`                                          |
| 122     | `IssueTrackerAdditionalScopes`            | upstream `103_IssueTrackerAdditionalScopes.ts`                              |
| 123     | `ProjectionProjectsTrackedFolders`        | upstream `104_ProjectionProjectsTrackedFolders.ts`                          |
| 124     | `TaskFolders`                             | upstream `105_TaskFolders.ts`                                               |
| 125     | `CommandReceiptArchiveSource`             | published copy of subagent lifecycle `120_CommandReceiptArchiveSource.ts`   |
| 126     | `WorktreePathKeyIndex`                    | upstream `106_WorktreePathKeyIndex.ts`                                      |
| 127     | `DeferredSlashCommandIndex`               | upstream `107_DeferredSlashCommandIndex.ts`                                 |
| 128     | `AgentFeedback`                           | upstream `108_AgentFeedback.ts`                                             |
| 129     | `IssueTrackerAccounts`                    | upstream `109_IssueTrackerAccounts.ts`                                      |
| 130     | `Workflows`                               | upstream `110_Workflows.ts`                                                 |
| 131     | `SupersededRunAttemptIndex`               | upstream `111_SupersededRunAttemptIndex.ts`                                 |
| 132     | `LayoutCommandApprovals`                  | upstream `112_LayoutCommandApprovals.ts`                                    |
| 133     | `WorkflowSkippedRuns`                     | upstream `113_WorkflowSkippedRuns.ts`                                       |
| 134     | `WorkflowRunIndexes`                      | upstream `114_WorkflowRunIndexes.ts`                                        |
| 135     | `WorkflowRunTags`                         | upstream `115_WorkflowRunTags.ts`                                           |
| 136     | `ForkHistoryMembership`                   | upstream `116_ForkHistoryMembership.ts`                                     |
| 137     | `WorkflowMailSender`                      | upstream `117_WorkflowMailSender.ts`                                        |
| 138     | `WorkflowPools`                           | upstream `118_WorkflowPools.ts`                                             |
| 139     | `WorkflowRunSubject`                      | upstream `119_WorkflowRunSubject.ts`                                        |
| 140     | `PeerLinkReachabilityErrors`              | upstream `120_PeerLinkReachabilityErrors.ts`                                |
| 141     | `AgentFeedbackErrorCode`                  | upstream `121_AgentFeedbackErrorCode.ts`                                    |
| 142     | `WorkflowOpenedRunReceipts`               | upstream `122_WorkflowOpenedRunReceipts.ts`                                 |
| 143     | `WorkflowRunTagIndex`                     | upstream `123_WorkflowRunTagIndex.ts`                                       |
| 144     | `PullRequestThreadIndex`                  | upstream `124_PullRequestThreadIndex.ts`                                    |
| 145     | `WorkflowRunReferenceLookup`              | upstream `125_WorkflowRunReferenceLookup.ts`                                |
| 146     | `ScheduledTaskPendingOutcome`             | upstream `126_ScheduledTaskPendingOutcome.ts`                               |
| 147     | `ScheduledRunPromptIndex`                 | upstream `127_ScheduledRunPromptIndex.ts`                                   |
| 148     | `RunRestartContinuationIndex`             | upstream `128_RunRestartContinuationIndex.ts`                               |
| 149     | `PendingSettleScripts`                    | upstream `129_PendingSettleScripts.ts`                                      |
| 150     | `CleanMessageSearchIndex`                 | upstream `130_CleanMessageSearchIndex.ts`                                   |
| 151     | `WorkflowRunResultPreviews`               | upstream `131_WorkflowRunResultPreviews.ts`                                 |
| 152     | `DropCommandReceiptSequenceIndex`         | upstream `132_DropCommandReceiptSequenceIndex.ts`                           |
| 153     | `StripStoredToolOutputImageBytes`         | upstream `133_StripStoredToolOutputImageBytes.ts`                           |
| 154     | `RefreshLinkLabelSearchText`              | upstream `134_RefreshLinkLabelSearchText.ts`                                |
| 155     | `ScheduledTaskGateScript`                 | upstream `135_ScheduledTaskGateScript.ts`                                   |
| 156     | `SubagentParentIndex`                     | fork `156_SubagentParentIndex.ts`                                           |
| 157     | `DropUnusedNodeAndTurnItemIndexes`        | upstream `136_DropUnusedNodeAndTurnItemIndexes.ts`                          |
| 158     | `FailedCascadeIndex`                      | fork recovery lookup for exhausted subagent jobs                            |
| 159     | `EffectClaimIndex`                        | upstream `137_EffectClaimIndex.ts`                                          |
| 160     | `ActiveShellIndexDelegatedFrom`           | upstream `138_ActiveShellIndexDelegatedFrom.ts`                             |
| 161     | `TurnItemFoldPlanningIndexes`             | upstream `139_TurnItemFoldPlanningIndexes.ts`                               |
| 162     | `LimitRecoveryWakeIndex`                  | upstream `140_LimitRecoveryWakeIndex.ts`                                    |
| 163     | `PendingHandoffIndex`                     | upstream `141_PendingHandoffIndex.ts`                                       |
| 164     | `ThreadWorktreeLookupIndex`               | upstream `142_ThreadWorktreeLookupIndex.ts`                                 |
| 165     | `IssueThreadIndex`                        | upstream `143_IssueThreadIndex.ts`                                          |
| 166     | `ScheduledTaskSendMode`                   | upstream `144_ScheduledTaskSendMode.ts`                                     |
| 167     | `SubagentResultTransferIndex`             | upstream `145_SubagentResultTransferIndex.ts`                               |
| 168     | `EffectOutboxPruneIndex`                  | upstream `146_EffectOutboxPruneIndex.ts`                                    |
| 169     | `WorkflowStepThreadIndex`                 | upstream `147_WorkflowStepThreadIndex.ts`                                   |
| 170     | `HomeWidgets`                             | upstream `148_HomeWidgets.ts`                                               |
| 171     | `HomeWidgetInlineWorkOutput`              | upstream `149_HomeWidgetInlineWorkOutput.ts`                                |
| 172     | `ActiveThreadGroupIndex`                  | upstream `150_ActiveThreadGroupIndex.ts`                                    |
| 173     | `WebhookTaskDueIndex`                     | upstream `151_WebhookTaskDueIndex.ts`                                       |
| 174     | `GuestShareLookupIndex`                   | upstream `152_GuestShareLookupIndex.ts`                                     |
| 175     | `RunUpdatedEventIndex`                    | upstream `153_RunUpdatedEventIndex.ts`                                      |
| 176     | `WorkflowRunsByWorkflowIndex`             | upstream `154_WorkflowRunsByWorkflowIndex.ts`                               |
| 177     | `WorkflowExpiryIndexes`                   | upstream `155_WorkflowExpiryIndexes.ts`                                     |
| 178     | `WorkflowRunningStepIndex`                | upstream `156_WorkflowRunningStepIndex.ts`                                  |
| 179     | `FreshContextRunIndex`                    | upstream `157_FreshContextRunIndex.ts`                                      |
| 180     | `WorkflowRunsParentWaitIndex`             | upstream `158_WorkflowRunsParentWaitIndex.ts`                               |
| 181     | `LiveRunForkIndex`                        | upstream `159_LiveRunForkIndex.ts`                                          |
| 182     | `ProjectSettledThreadsIndex`              | upstream `160_ProjectSettledThreadsIndex.ts`                                |
| 183     | `TimelineHistoryReadIndexes`              | upstream `161_TimelineHistoryReadIndexes.ts`                                |
| 184     | `LegacyCommandReceiptsIndex`              | upstream `162_LegacyCommandReceiptsIndex.ts`                                |
| 185     | `ThreadMessageCjkSearch`                  | upstream `163_ThreadMessageCjkSearch.ts`                                    |
| 186     | `ProviderThreadNativeIdIndex`             | upstream `164_ProviderThreadNativeIdIndex.ts`                               |
| 187     | `ProviderTurnUsageIndex`                  | upstream `165_ProviderTurnUsageIndex.ts`                                    |
| 188     | `PendingMergeBackTransferIndex`           | upstream `166_PendingMergeBackTransferIndex.ts`                             |
| 189     | `RemoteDelegatedTaskIndex`                | upstream `167_RemoteDelegatedTaskIndex.ts`                                  |
| 190     | `TurnPlanningIndexes`                     | upstream `168_TurnPlanningIndexes.ts`                                       |
| 191     | `LiveWindowReadIndexes`                   | upstream `169_LiveWindowReadIndexes.ts`                                     |
| 192     | `TaskFolderBaseBranch`                    | upstream `170_TaskFolderBaseBranch.ts`                                      |
| 193     | `DeletedThreadWorktreeIndex`              | upstream `171_DeletedThreadWorktreeIndex.ts`                                |
| 194     | `PullRequestWatchCandidateIndex`          | upstream `172_PullRequestWatchCandidateIndex.ts`                            |
| 195     | `RemoteResultIndex`                       | upstream `173_RemoteResultIndex.ts`                                         |
| 196     | `DeletedThreadIndex`                      | upstream `174_DeletedThreadIndex.ts`                                        |
| 197     | `RunProviderInstanceIndex`                | upstream `175_RunProviderInstanceIndex.ts`                                  |
| 198     | `WorkflowStepThreadIndexes`               | upstream `176_WorkflowStepThreadIndexes.ts`                                 |
| 199     | `ProviderAutoUpdateReleases`              | upstream `177_ProviderAutoUpdateReleases.ts`                                |
| 200     | `ScheduledTaskCreatedFrom`                | upstream `178_ScheduledTaskCreatedFrom.ts`                                  |
| 201     | `ContextHandoffWindowIndex`               | upstream `179_ContextHandoffWindowIndex.ts`                                 |
| 202     | `ScopedMessageSearchThreadTriggers`       | upstream `180_ScopedMessageSearchThreadTriggers.ts`                         |
| 203     | `RefreshEscapeSearchText`                 | upstream `181_RefreshEscapeSearchText.ts`                                   |
| 204     | `WorkflowStepMessage`                     | upstream `182_WorkflowStepMessage.ts`                                       |
| 205     | `DeletedThreadCleanupClaims`              | upstream `183_DeletedThreadCleanupClaims.ts`                                |
| 206     | `LatestAuthoredMessageIndex`              | upstream `184_LatestAuthoredMessageIndex.ts`                                |
| 207     | `FewerEventIndexWrites`                   | upstream `185_FewerEventIndexWrites.ts`                                     |
| 208     | `ResumingMessageIndex`                    | upstream `186_ResumingMessageIndex.ts`                                      |
| 209     | `RunningNativeSubagentIndex`              | upstream `187_RunningNativeSubagentIndex.ts`                                |
| 210     | `RefreshMultilineInlineCodeSearchText`    | upstream `188_RefreshMultilineInlineCodeSearchText.ts`                      |
| 211     | `SharedSessionSubagentIndexes`            | upstream `189_SharedSessionSubagentIndexes.ts`                              |
| 212     | `LaunchNotices`                           | upstream `190_LaunchNotices.ts`                                             |
| 213     | `SubagentThreadIndex`                     | upstream `191_SubagentThreadIndex.ts`                                       |
| 214     | `ArchiveFolderRuns`                       | published fork `214_ArchiveFolderRuns.ts`                                   |
| 215     | `RunInstanceExecutionOrder`               | upstream `192_RunInstanceExecutionOrder.ts`                                 |

On assembled `main`, `apps/server/src/persistence/Migrations.ts` lazily imports the source files under these IDs. Upstream ledger entries relocate to their canonical main IDs with their timestamps and existing schema work preserved. The normalizer removes exact divergent upstream markers, replays missing fork migrations in order, and records relocated markers in one transaction. Reconcile upstream preview ledgers before that normalization. The startup guard refuses missing or mismatched V2 migrations instead of silently skipping schema.

Standalone preview checks derive the expected migrations from the manifest starting at 53, excluding V2 at 55. On assembled main, replay the fork sequence from 35 through 68 and retain the preview's V2 marker at 69. Check imported progress and timestamps before a second startup.

Published IDs include cold storage at 71, Magi schema at 72 and 73, agent cleanup at 86, table cleanup at 95 and boolean-settlement repair at 96. Upstream migration 86 (main 105) now guards the index with `json_valid`. Upstream 92 (main 111) repairs databases that ran the unguarded version. Keep those IDs in the regression test. Upstream 137–191 follow the published cascade index as main 159–213. Use the relocated IDs for long-running migration warnings, including 161 for the turn item indexes, 171 for inline widget output, 175 for run updates, 183 for timeline history, 185 for CJK message search, 187 for provider turn usage, 190 for turn planning, 203 for escape search text, 206 for the authored message index, 207 for event index writes, 208 for the resuming message index and 210 for multiline inline code search text. The service preflight deadline threshold uses main ID 161 for upstream 139. The migration prefetch checks use main IDs 161, 171, 175 and 207 for upstream 139, 149, 153 and 185.

Read-only preflight validates the matching upstream or fork ledger before opening a writer and rejects unknown newer migrations. Startup reports progress while applying pending migrations. The frozen historical prompt helper uses Effect's Digest service while preserving its SHA-256 output. No published fork SQL body changes. Verify fresh databases, upgrades from main 185, 195, 199, 203, 204, 212 and 214, relocation through upstream 192, previews, rollback and repeated startup. `seedUpstreamLedger` prepares actual upstream schemas and ledgers for those controls. The npm launcher reads canonical IDs from the migration registry, since historical source filenames do not represent the published fork ledger.

### One-time archive conversion

Before using the assembled fork with a database that has compressed V2 archives, stop the old server after storage work has drained. Back up the entire userdata directory, including both SQLite databases, their sidecars and attachments. With the published schema at 214, run `node apps/server/scripts/restore-archived-threads.ts --offline-userdata <absolute-path-to-userdata>` from the checkout. Run against a copy first. Allow space for the expanded database and its transaction log at the same time. The archive file size alone underestimates both.

The temporary tool on `base/fork` reads `archivev2.sqlite` and restores the supported tables into `statev2.sqlite` in one transaction. It keeps archive status, timestamps and lineage unchanged. The archive stays intact. The tool does not add a ledger entry or enable tool-call deletion. Rerunning it after a successful conversion reports zero restored threads. Attachment files written before a rollback are safe to reuse when their contents match. Verify counts, attachments and archived histories before retiring the backup. The new server refuses to open a database that still depends on compressed bundles. Never restart the old archiving server on the converted data. Preserve published migrations 71 and 214 even after removing the temporary tool and startup check.

## Installed Profile Startup Compatibility

**Worktree branch:** `base/fork`

The compatibility implementations and focused regression tests live in `base/fork`, so rebuilding `main` carries them forward before feature branches are integrated.

Historical V1 `thread.created` payloads with `parentRelation.kind = "subagent"` need no fork decoder. `apps/server/src/persistence/OrchestrationEventStore.ts` decodes only project events and version-2 thread events. The upstream legacy importer builds V2 conversations from projection tables, and compaction removes imported V1 rows without decoding their payloads.

`apps/server/src/persistence/initializeV2Database.ts` seeds a missing `statev2.sqlite` from a read-only `state.sqlite` connection with upstream's worker-thread `VACUUM INTO` snapshot. It publishes only a complete snapshot and preserves an existing V2 database. The copied legacy tables and migration ledger remain upstream-owned; retain the fork's installed client-profile compatibility without restoring a V1 event decoder or database-copy override.

The shipped web and desktop connection cache has already reached IndexedDB version 7, including archive-time thread-cache eviction. The current schema uses version 8 so those installed profiles also create upstream's query store and its environment-updated index. Preserve this version floor when integrating standalone branches. Requesting an older version prevents cache access even when the server and its SQLite database are healthy. IndexedDB opens lazily and recovers closed connections, while the desktop catalog can load independently through its secure bridge. Store creation and the version-7 archive-eviction hook stay inside the guarded open path; upgrading from version 7 preserves thread snapshots. Regression coverage exercises an installed-profile upgrade, query reads, thread-cache reads and catalog loading. Verify upgrades with an existing client profile as well as server data.

Focused regression coverage:

```sh
vp test run apps/web/src/connection/storage.test.ts
```

## Local Rust Toolchain Overrides

**Worktree branch:** `none`

Rust toolchain selection for desktop artifact builds is machine-local setup, not mergeable branch state. The native resource monitor currently requires Rust `1.95.0`, while the host's global default may remain on another version. Install the required toolchain alongside the global default, then persist directory overrides for the main checkout and the shared linked-worktree parent:

```sh
rustup toolchain install 1.95.0 --profile minimal
rustup override set --path /Users/luismiguelsousa/Sites/t3code 1.95.0
rustup override set --path /Users/luismiguelsousa/Sites/t3code.worktrees 1.95.0
```

The main override applies only to the main checkout. The `t3code.worktrees` override applies to all current and future linked worktrees beneath that directory. These overrides persist across shell and application sessions, and every worktree reuses the one installed toolchain.

Re-evaluate both overrides whenever the project's minimum supported Rust version changes or the host's global Rust version changes. A directory override takes precedence over the global default, so a global update alone does not change the toolchain used in these directories. If the project needs a new pinned version, install it once and set both overrides again with that version. If the global default becomes suitable and a separate project pin is no longer wanted, remove both overrides:

```sh
rustup override unset --path /Users/luismiguelsousa/Sites/t3code
rustup override unset --path /Users/luismiguelsousa/Sites/t3code.worktrees
```

After setting, updating, or removing the overrides, verify `rustup show active-toolchain` from the main checkout and from one representative linked worktree.

## Development Worktree Isolation And Sharing

**Worktree branch:** `none`

Load `$worktrees`.

The fork retains upstream's worktree-local development state, stable preferred port selection, single-origin browser development, and Tailscale sharing while preserving the small amount of host-local runtime coordination still needed for desktop and mobile verification.

Expected behavior:

- A linked Git worktree defaults development state to its own ignored `<worktree>/.t3/userdata`, even when the parent environment exports `T3CODE_HOME`. An explicit `--home-dir` overrides the default. The runner normalizes both paths and treats an explicit live `~/.t3` home with or without a trailing slash as unset when choosing backend state and the Electron profile. The main checkout retains the implicit `~/.t3/dev` default, and submodules are not treated as linked worktrees.
- Worktrees derive a stable preferred port offset from their path. The dev runner advances the server and web ports together when either required port is occupied, and it skips web ports blocked by the Fetch standard. The printed `[dev-runner]` ports are authoritative.
- Browser `dev` and `dev:web` modes are single-origin. They omit baked `VITE_HTTP_URL` and `VITE_WS_URL` values and mark that intent explicitly so repository environment files cannot revive them. Vite proxies the shared backend paths to numeric loopback. An explicit IPv6 loopback or wildcard uses `[::1]`, and the default and IPv4 binds use `127.0.0.1`. Vite forwards the client Host on all proxied paths, including `/api`, so OAuth metadata, session origin checks, and mobile DPoP pairing use the origin the client requested.
- `vp run dev --share` publishes the selected web port through `tailscale serve`, builds pairing and development URLs from the tailnet origin, replaces stale mappings, preserves mappings to another running server, and removes the owned mapping when the runner exits. The Vite listener, announced URL and sharing target use `127.0.0.1` so sharing cannot reach a different listener via IPv6. Built mode shares the backend directly on its matching numeric loopback.
- `$test-t3-app` covers older worktrees where Tailscale and Vite use different loopback families. If the older listener only accepts IPv6 and the checkout supports built mode, use `--share --built` when HMR is unnecessary. Verify the bare shared origin before pairing.
- Development authentication accepts configured remote origins, scopes browser session cookie names by port, and gives startup pairing credentials a 24-hour lifetime so concurrent or remotely shared worktrees do not overwrite each other's browser sessions.
- The dev runner defaults Node HTTP headers to 64 KiB and preserves an explicitly configured `NODE_OPTIONS` header limit. Port-scoped worktree cookies still share a hostname and accumulate across ports; the default Node 16 KiB limit can reject those requests before Vite routes them.
- Browser development leaves Vite HMR origin-derived so tailnet and LAN clients connect back to the page origin. The desktop runner pins the default Vite host to `127.0.0.1` and forwards an explicit `--dev-url` through `VITE_DEV_SERVER_URL`. Server-only backend URLs follow the selected loopback family.
- Web servers have no runtime queue. Worktree-local state, path-derived preferred ports, and the actual ports printed by `dev-runner` let independent worktrees run concurrently. Integrated web UI automation still holds the selected host's desktop lease, regardless of browser driver.
- Verification workers record and remove their exact disposable state directories, temporary repositories, source snapshots, and linked worktrees after owned processes stop and leases are released. Worktree-owned Android AVDs and ordinary path-keyed Xcode DerivedData remain reusable.
- The fork extends upstream `$test-t3-app` with collaborative-preview routing for worktree web servers, including direct environment-port navigation when the preview has a verified route and `--share` fallback for Windows or other tailnet consumers.
- The dev runner loads environment files from its process working directory, so invoking main's current helper in an assigned worktree preserves that worktree's environment overrides.
- Each assigned worktree remains authoritative on its host. Typechecks and automated tests run directly there with the repository's normal host-native commands and need no verification lease or source snapshot. Failures are compared with the cached upstream-control result produced on the same host before they are treated as branch regressions.

Primary files:

- `packages/shared/src/devHome.ts`
- `packages/shared/src/devProxy.ts`
- `scripts/dev-runner.ts`
- `scripts/lib/dev-share.ts`
- `apps/web/vite.config.ts`
- `apps/server/src/auth/EnvironmentAuthPolicy.ts`
- `apps/server/src/auth/SessionStore.ts`
- `apps/server/src/config.ts`
- `.agents/skills/test-t3-app/SKILL.md`

Focused regression coverage:

```sh
vp test run scripts/dev-runner.test.ts scripts/lib/dev-share.test.ts
```

## Mobile Testing Harness Reliability And Isolation

**Worktree branch:** `none`

Mobile verification uses upstream's Device panel and the exact AgentDevice command and target arguments returned by `device_open`. Host-local mobile leases cover native helper calls, including cache reuse and `--prepare`, device interaction, Metro/backend lifetime, and teardown. Preparing before a pooled provider's device reservation still requires the preparation host's lease. Concurrent jobs select distinct devices and test their assigned checkout or exact-source remote snapshot; `.agents/skills/worktrees/SKILL.md` owns the lease and source-transfer contract.

`scripts/mobile-native-client.ts` retains upstream's installed-client checks, local/shared artifact caches, session installation, and iOS EAS fallback. The fork adds `--worktree` selection for both Expo and Nitro. Only Expo Android uses the Windows dependency normalization before fingerprinting, including cache hits. Nitro uses its own native projects, fingerprint, and cache keys. Both clients honor upstream remote-only build policy. Session commands locate the target worktree's package-local or root-hoisted `agent-device` entrypoint after dependency preparation, while keeping the session owner's working directory. Completed artifacts live in the helper-managed `~/.cache/t3code/native-clients/artifacts` cache; preserve it during task teardown. Android cache keys separate `x86_64` and `arm64-v8a`. On a cache miss the helper retains upstream's Blacksmith workflow dispatch or join when the selected checkout's HEAD is published and GitHub access permits; the workflow's expected-fingerprint guard rejects native edits absent from that commit. When local builds are allowed, Expo Android on Windows invokes `scripts/worktree-android-build.ts assemble --abi <abi>` without a device, verifies the fingerprint before publication, then installs the APK on the selected ADB serial. Failed assembly never publishes an APK left by an earlier build.

`scripts/worktree-android-build.ts` keeps its separate `build --device <avd-name>` path through the target checkout's Expo CLI. Both modes retain the ordered install, no-install clean prebuild, owned short CMake staging, hoisted dependency preparation, and one bounded Ninja retry. Artifact assembly calls Gradle directly with the requested ABI; direct emulator builds use Expo `run:android --no-bundler`. The clean prebuild retains upstream's Gradle/native cache handling without preserving generated app build output. Worktree-owned API 36 AVDs remain reusable and are opened through the Device panel.

For Expo on iOS, the helper reuses a compatible installed client or cached arm64 simulator artifact before a permitted Xcode or EAS build. Local Xcode builds use scoped temporary DerivedData. The helper forces full capabilities and `com.t3tools.t3code.dev` through `T3CODE_IOS_PERSONAL_TEAM=0`; Metro must use that same mode. The separate Personal Team native/Metro workflow remains under Mobile Apple Development Team. The Device panel owns streaming and screenshots. Use the mobile skill's deep-link helper for Expo. For Nitro, pair through Add Environment in the running Nitro client. On Windows the returned AgentDevice command is upstream's `.cmd` shim, which `cmd.exe` runs by re-parsing the whole command line, so an unquoted `&` in a deep-link query ends the command early; no batch-file change can prevent that. The pairing helper and any `&`-bearing argument therefore run the `agent-device-launcher.mjs` beside the shim with `node` instead. Close owned AgentDevice sessions and Device panels before releasing leases, and remove temporary source worktrees afterward.

Upstream's native highlighting module replaces Shiki and removes the dependency that required an fbjni override. The Windows wrapper follows the target's native dependency policy without adding an ABI constraint, and native-client compatibility uses the target's Expo fingerprint.

Expo Widgets 58.0.29 supplies Windows drive-letter and UNC resolution through `path.win32.isAbsolute` and real-path handling for the layout-registry script entrypoint. Keep its upstream iOS widget patch; Windows builds need no fork resolver patch, entrypoint patch, or installed-package rewrite in `scripts/worktree-android-build.ts`.

The resolver block list in `apps/mobile/metro.base.js` excludes the worktree's `.t3` directory itself and its descendants with either path separator. Keep the exclusion in that base file; `metro.config.js` loads it and only generates the license, build-info and stream modules. The watcher must not enter runtime state, where atomic cache writes can remove a file between discovery and watch registration. Windows native preparation runs before the test backend and Metro start so their watchers cannot hold dependency directories open during installation.

Primary files:

- `.agents/skills/test-t3-mobile/SKILL.md`
- `.agents/skills/test-t3-mobile/scripts/pair-client.sh`
- `.agents/skills/worktrees/SKILL.md`
- `scripts/mobile-native-client.ts`
- `scripts/worktree-runtime-slot.ts`
- `scripts/worktree-android-build.ts`
- `scripts/worktree-android-dependencies.ts`
- `scripts/worktree-android-avd.ts`
- `apps/mobile/metro.base.js`

## Multi-Environment Verification

**Worktree branch:** `none`

The verification suite can combine results from the Windows Desktop and the MacBook Pro. A platform requirement selects the host for that check; it does not by itself make the check unavailable or require a project-specific testing skill change.

Expected behavior:

- Run typechecks and automated tests directly in the assigned worktree on its current host. Obtain that host's native cached upstream-control result before changing code for a failure. Path, permission, process, filesystem, or locale failures that also appear in the same-host control manifest are upstream behavior for that environment, not fork regressions.
- Run iPhone Simulator checks on the MacBook Pro. When the initiating checkout is on another machine, connect through `ssh macbook-pro` and transfer its code, including uncommitted changes, as a task-owned source snapshot in an isolated Mac worktree. Build that snapshot rather than an unrelated pre-existing Mac checkout; no commit or push is required. When the suite is already running on the Mac against the intended local checkout or worktree, use it directly—do not SSH to the same machine or create a redundant copy.
- Run Xcode, CocoaPods, Metro, the backend, and simulator-facing services on the Mac, using Mac paths and an explicit simulator UDID. Keep simulator-facing endpoints on `127.0.0.1`; the Mac cannot reach its own Tailscale Serve or MagicDNS endpoint through self-hairpin routing. The selected Mac Device-panel host must be connected and its device tools available.
- Run Android Emulator checks on the Windows Desktop. When the initiating checkout is on another machine, connect through `ssh windows-desktop` and transfer its code, including uncommitted changes, as a task-owned source snapshot in an isolated Windows worktree. Build that snapshot rather than an unrelated pre-existing Windows checkout; no commit or push is required. When the suite is already running on Windows against the intended local checkout or worktree, use it directly—do not SSH to the same machine or create a redundant copy.
- Headless Android verification is available over SSH through Windows Hypervisor Platform and ADB; the Android 16/API 36 x86_64 AVD has completed a full boot through the MacBook Pro-to-Windows SSH path. Run Gradle, Metro, the backend, and emulator-facing services on Windows with Windows paths. Use `10.0.2.2` for emulator-to-host backend traffic and ADB port reversal for Metro. Drive the selected emulator through the Device panel's returned AgentDevice command, and capture evidence with `device_screenshot`.
- Treat results as host-scoped evidence. A successful macOS permission assertion can complement but does not erase the expected Windows mode-reporting mismatch, and a mobile pass applies only to the exact local checkout or transferred snapshot that was tested.
- Runtime leases are machine-local. Acquire and release them on the host running desktop or mobile interaction, following `$worktrees`; commands issued over SSH use the destination host's main and worktree paths. Non-interactive web checks need no lease, while integrated web UI automation uses the browser host's desktop lease.

This section is the shared routing policy for full verification runs. Keep platform availability and expected outcomes here instead of duplicating them in individual test skills.

## SSH Device Host Commands

**Worktree branch:** `fix/ssh-device-host-commands-v2`

[PR #54381](https://github.com/pingdotgg/t3code/pull/54381) replaces closed [#36709](https://github.com/pingdotgg/t3code/pull/36709). The editable branch tracks `origin/fix/ssh-device-host-commands-v2`. Preserve the existing npm startup fix and any incoming maintainer commits. This transport requires a POSIX shell and Node 24 or newer and a compatible npm installation on the non-interactive path. A nonzero process exit propagates as a failure, although PowerShell can map the specific code to 1. Both forwarding watchdogs derive their timeout from the same heartbeat interval and missed-heartbeat count. The Windows shell exits on EOF or silence without signaling its login shell. Live Windows sshd cleanup after a silent disconnect still needs verification.

The historical `fix/ssh-device-host-commands` source for closed, unmerged [PR #18172](https://github.com/pingdotgg/t3code/pull/18172) remains only on origin at `c616c4f0454375f8ab9a67049b6263db2157ec8c`, preserving its maintainer history and attribution. Its local branch, branch configuration, named backup refs and obsolete protection entry/installer seed were removed on both hosts. Do not recreate it as a local input or alter the origin branch or closed PR. Historical [native acceptance requirements](https://github.com/pingdotgg/t3code/pull/18172#issuecomment-6259889788) are not proof of the replacement.

SSH hub startup uses upstream's token-required mode and forwards the announced token to hub operations and the proxy. Known npm startup failures receive bounded, actionable guidance during probe, hub start, and agent start. The diagnostic keeps remote paths in the underlying error. SSH exit and timeout warnings log stream lengths and omit raw command output, arguments and identity-file paths. Upstream's SSH exit-255 handling still takes precedence. Diagnostics tests enable devices and agent access through upstream’s shared settings service. The maintainer deferred the open hub-stop review to separate lifecycle work. Its ownership check and hub record handling match upstream.

SSH bootstrap and device commands send their shell scripts through stdin to `sh -s`, so a Windows PowerShell login shell cannot reinterpret POSIX quoting, variables, or the Node version check. Command input is supplied inside that script with `printf %b`, escaping backslashes, carriage returns, and NUL bytes so quotes, line breaks, CRLF, NUL, and the absence of a trailing newline arrive byte-for-byte. Bootstrap and ordinary commands share the Node version check. It reads from `/dev/null` so a shim cannot consume the script. The stdin transport wraps the generated Node script, and the same SSH request retains `keepErrorOutputTail`. Optional command input is encoded inside the script instead of replacing that request stdin. Local SSH fixtures use the upstream `HostProcess.Platform` service; generated scripts still use the remote Node process. Main preserves upstream hub operations and host-local command cwd while transporting the command over stdin. Its fixture runs the transport with inherited PATH and its own HOME and keeps failure-tail assertions separate from native shell dispatch. The Windows test adapter runs the production shell command without correcting its exit status. npm fixtures resolve package files independently of version-manager shims.

Windows and macOS SSH emulators default to `-gpu host` before user flags, so explicit GPU selections take precedence. Local device hosts can use Android Platform-Tools alone. SSH bootstrap requires the full Android SDK. When no platform is available and the startup error matches the probe, the host summary reports the missing Android tools. SSH device hosts use one npm invocation path for connection probes and pinned tool installation. Windows allows up to 10 seconds for each candidate check within a shared 30-second search deadline. Empty or malformed npm versions disqualify that candidate. Installation retains its 600-second timeout. Windows skips candidate-local package read, parse, engine-metadata, and bundled-semver failures and continues discovery. It checks adjacent npm before PATH candidates, validates npm's declared Node requirement with its bundled semver, preserves compatible sibling runtimes, and runs `npm-cli.js` through the selected executable. An unsupported sibling does not exclude a compatible bootstrap Node. The normalized PATH begins with the selected Node directory so npm's lifecycle children use the same runtime. Paths and arguments containing spaces remain intact. Non-interactive POSIX setup appends fallback tool directories so an existing Node/npm pair keeps priority. Both paths restore fallback-directory precedence if the selected Node is missing or older than 24, then apply the configured SDK and JVM paths so their tools keep priority. Git for Windows shells use `cygpath -u` for drive-letter PATH entries and leave the native home variables intact for Node. Unsupported-runtime errors include the detected version and executable path. Missing npm, launch failures, signals, and nonzero process exits retain distinct diagnostics, with a bounded stdout fallback when stderr is empty.

Primary files:

- `apps/server/src/device/sshDeviceScript.ts`
- `apps/server/src/device/sshDevice.raw.cjs`
- `apps/server/src/device/SshDeviceHost.ts`
- `apps/server/src/device/DeviceService.ts`
- `docs/user/devices.md`

Focused regression coverage:

```sh
vp test run apps/server/src/device/sshDeviceScript.test.ts apps/server/src/device/SshDeviceHost.test.ts apps/server/src/device/DeviceService.test.ts
```

Regression coverage executes bootstrap and device-command payloads through the native login shell, including PowerShell on Windows, and checks quoted arguments, exact stdin, and failure propagation. Native Windows subprocess coverage checks paths containing spaces, npm PATH fallback, probe and install dispatch, missing npm, and actual npm failure diagnostics. POSIX-only shell and lifecycle fixtures require a POSIX host; their bodies do not execute on Windows. The supported/old-Node PATH case is one `it.effect.each` table, as upstream's `t3code/no-test-in-loop` lint rule forbids declaring tests inside loops. The supported/old-Node PATH-selection and SDK/JVM precedence cases were additionally verified with isolated Git Bash shell fixtures on Windows. Over a real Mac-to-Windows SSH connection, the previous payloads failed the probe with a false missing-npm error and silently dropped a quoted device command; the current payloads return the probe result and deliver the argument and stdin byte-for-byte.

## Windows SSH device bootstrap

**Worktree branch:** `fix/windows-ssh-device-bootstrap`

[PR #54883](https://github.com/pingdotgg/t3code/pull/54883) replaces [#54379](https://github.com/pingdotgg/t3code/pull/54379) and adapts [@tzachbon’s #24370](https://github.com/pingdotgg/t3code/pull/24370). The branch tracks `origin/fix/windows-ssh-device-bootstrap` and remains editable alongside maintainer contributions. The Windows launcher in `sshDeviceLauncher.raw.cjs` passes the working directory and environment to the worker. The standalone hub-start test verifies that the SSH session can finish without starting an agent. The three agent-start scenarios cover a successful response, a worker error and premature exit. The PowerShell launcher doubles U+0027 and U+2018 through U+201B in single-quoted arguments so the worker receives the original path and working directory.

Upstream [does not support Windows as an SSH device host](https://github.com/pingdotgg/t3code/issues/24367#issuecomment-8024536504), so the fork carries this support itself while the PR stays open.

On Windows the hub and agent start outside the SSH process tree. The bootstrap relays the result once, preserving the hub token and the daemon’s separate credentials. Probe and stop use the direct path. The detached worker handles startup only. The forwarding connection owns the heartbeat watchdog. Both paths use the command transport’s Node and npm discovery, SDK checks and diagnostics. The npm fixture runs the generated worker in its isolated test home.

## Project Usage Breakdown

**Worktree branch:** `feat/project-usage-breakdown`

We maintain [this branch](https://github.com/Quicksaver/t3code/tree/feat/project-usage-breakdown) on `origin` alongside the other fork customizations. Keep it current with `base/main` and address feedback on [saphid’s original PR #29931](https://github.com/pingdotgg/t3code/pull/29931). We have no upstream PR for our branch yet. Either contributor is welcome to resume maintenance.

[Codinci’s port](https://github.com/codinci/t3code/commit/9f28c22c11ab9361651ed9bc9f5edcfafdebb4d8) builds on saphid’s design and implementation. [Codinci agreed to the handoff](https://github.com/pingdotgg/t3code/pull/29931#issuecomment-8257230627). Preserve codinci as the port’s Git author and `Co-authored-by: Alex Southwell <4596216+saphid@users.noreply.github.com>` in the final trailer block through rebases and squashes. Credit subsequent contributors for their own changes.

Usage offers Project alongside Model and Day on web and desktop and a By project section on both mobile clients. The server matches provider sessions and run attempts to projects through existing thread projections. Sessions with missing or conflicting project claims and usage from older servers fall under Unattributed so project rows reconcile with the selected cost or token total.

Integrate only `feat/project-usage-breakdown`. The protected `feat/usage-by-project` ref is retained solely for provenance and is excluded from automated refresh, integration and publication. No migration is required.

## Pairing Token Navigation

**Worktree branch:** `base/fork`

An open pairing page accepts each new pairing link delivered to it, so a desktop or preview host can pair again without a reload or a second window.

Expected behavior:

- The primary pairing route reads its initial credential lazily and watches for later URL-fragment changes while it remains mounted. Its effect uses React's `useEffectEvent` to call the current submission handler without reinstalling the listener on renders. Navigating an already-loaded `/pair` document to `/pair#token=...` claims each new token once, removes the secret fragment, and runs the normal pairing exchange without requiring a reload or a second desktop window. Multiple tokens received while an exchange is pending are serialized, and the submitting state remains active until every queued exchange settles. Each exchange uses the message resolver from the pairing page to display translated errors.

Primary files:

- `apps/web/src/components/auth/PairingRouteSurface.logic.ts`
- `apps/web/src/components/auth/PairingRouteSurface.tsx`

Focused regression coverage:

```sh
vp test run apps/web/src/components/auth/PairingRouteSurface.logic.test.ts
```

## Development Desktop Isolation

**Worktree branch:** `base/fork`

When `dev:desktop` selects an explicit non-live home, `scripts/dev-runner.ts` sets `T3CODE_DESKTOP_USER_DATA_DIR` to `<resolved base dir>/userdata/electron`. Otherwise the runner clears that variable. This keeps worktree dev desktops from sharing an installed profile or another worktree's profile lock.

Upstream's development-only `userDataDirectoryOverride` handles this variable in `DesktopConfig` and `DesktopEnvironment`. Both the Clerk bridge and app identity use `DesktopUserData.resolveUserDataPath` to resolve the override before probing legacy profiles. Packaged profile selection and dock icon handling stay upstream-owned.

Focused regression coverage:

```sh
vp test run scripts/dev-runner.test.ts
```

## Worktree Runtime And Native Baseline Coordination

**Worktree branch:** `none`

The fork keeps host-local coordination for interactive desktop and mobile verification. Source checks run directly in each assigned worktree without a lease, while one deterministic script per host owns native verification of that host's upstream control branch. Shared orchestration changes stay on `main` and `base/fork`; standalone feature branches use the current main helpers against their own source. The native-client helper accepts `--worktree`, keeps fingerprinting and builds in that target, and resolves its Android preparation helpers beside itself.

Expected behavior:

- `scripts/worktree-runtime-slot.ts` exposes `mobile` capacity two and `desktop` capacity one on each host. Version 1-3 state migrates to the version 4 shape and obsolete web holders or requests are discarded. Command-line acquisition and release require a request id; interrupted acquisition cancels that request and releases a matching near-simultaneous holder.
- `scripts/worktree-baseline.ts` computes host-native upstream-control install, typecheck, and bounded-test results once for an exact commit and host/toolchain fingerprint. The manifest records Astro under `marketingTypecheck` and `effect-tsgo vp check --no-fmt` under `typecheck`. Running them separately keeps workspace type diagnostics available after an Astro failure. It invokes pnpm through the Windows command processor on Windows and directly on macOS or Linux. Concurrent cache misses on one host coalesce behind one producer. The script alone operates that host's control worktree and writes logs and the manifest atomically under ignored `.t3/research/worktree-baselines`; interrupted and out-of-memory runs are not cached.
- Baseline waiters leave a live producer's lock and reclamation directory untouched. Startup and failed-task fixtures drain their owned asynchronous work before removing temporary files.
- Android preparation resolves Expo and autolinking in a fresh Node process after dependency installation, so changing to a hoisted layout cannot retain the previous process's module-resolution cache.
- Staged macOS helper checkouts link their entire `.t3` directory to the persistent main coordinator directory. Linking only the ledger file fails when the coordinator atomically replaces it. Teardown unlinks the helper's directory link and preserves the canonical coordinator.
- Candidate workers run source checks normally in their assigned worktrees without a lease. Before changing code or tests for a failure, they compare its exact output with the same-host control manifest and logs. Shared host-specific and locale failures remain unchanged.
- Web servers have no runtime queue. Each worktree uses its own ignored `.t3` state and reads the actual server and web ports from `[dev-runner]`. Integrated UI automation, including standalone browser fallbacks, uses the selected host's desktop lease.
- Workers enter every ready desktop and mobile queue concurrently, run the first eligible acquisition, cancel their other requests, and re-enter the remaining queues after releasing the winner. Each worker holds one runtime lease at a time except while a mobile stream briefly uses a desktop renderer.
- Representative mobile verification races the Windows Android and macOS iOS hosts. Integrated web UI verification uses an available Browser renderer, explicitly pinned to its actual host and protected by that host's desktop lease. Record the renderer separately from the environment serving the application. Request-scoped cancellation safely releases a losing near-simultaneous acquisition. Queue age never triggers cancellation, replacement, reprioritization, or coordinated handoff.
- The host-local capacities permit two Android and two iOS verifications simultaneously across the fleet. Desktop permits one interaction block per renderer host at a time.
- `node "<main-worktree>/scripts/mobile-native-client.ts" ensure android <adb-serial> --worktree "<assigned-worktree>"` is the Windows operator entrypoint. For Nitro add `--app nitro`. Report any remote-only miss for either client. For Expo it prepares hoisted dependencies before fingerprinting, reuses an already prepared layout, and delegates permitted local APK assembly to `scripts/worktree-android-build.ts assemble --abi <abi>`. The wrapper retains its separate `build --device <avd-name>` mode for direct emulator builds. The wrapper orders the normal install and no-install Expo clean prebuild before `scripts/worktree-android-dependencies.ts`, then patches the generated app Gradle file to use Android Gradle's `buildStagingDirectory` at `<worktree-drive>:\.t3code-android-cxx\<worktree-hash>`. That short path prevents app-level CMake object paths from crossing Windows' 260-character boundary; a canonical-worktree ownership marker keeps every staging cache isolated. The same generated block passes `-DCMAKE_OBJECT_PATH_MAX=250` to the app's CMake, and a marked `subprojects` block the wrapper appends to the generated root `build.gradle` gives every `com.android.library` module its own staging subdirectory and the same argument, because libraries such as React Native Reanimated configure separate CMake projects beneath the worktree's `node_modules`. Both blocks are rewritten after every clean prebuild, so no generated file needs hand editing. AGP passes 1024, so CMake otherwise names objects for sources outside a module's CMake directory, such as React Native Gesture Handler 3's `../shared/shadowNodes`, after their mangled absolute path, and Ninja rejects the resulting build-relative path as longer than 260 characters regardless of the staging root. At CMake's Windows default of 250, CMake hashes those names to fit beneath the short staging root. Retire the app and library arguments when AGP stops overriding the limit or the long object paths leave the app's autolinked and the libraries' own CMake projects. The wrapper uses the target checkout's Expo and React Native autolinking results to discover native source directories and validates their paths. Artifact assembly invokes Gradle directly with the requested ABI; direct emulator builds resolve Expo from the target's `apps/mobile` and invoke it without the bundler. Neither path re-enters Vite+ between dependency preparation and the native build. On the exact Ninja dirty-manifest failure it waits for the failed build to exit, removes only generated `.cxx`, CMake intermediates, and the contents of that worktree's marked staging directory, revalidates, and retries once. The retry keeps the canonical worktree path rather than substituting a drive whose removal can corrupt an active Gradle build. `scripts/worktree-android-dependencies.ts` removes stale package-level dependency links only inside the selected Windows worktree and performs the frozen worktree-local hoisted install. The ordinary pnpm content store remains tool-managed and no virtual store or native staging directory is shared between worktrees. Windows Android verification keeps its disposable backend state and seeded project outside Metro's watched worktree because atomic cache replacement can otherwise terminate Metro's fallback file watcher on a transient path.
- `scripts/worktree-android-avd.ts` lazily provisions one persistent API 36 AVD per canonical Windows worktree. It invokes Windows batch SDK tools through an explicit command shell, refuses to install a missing system image without authorization, records ownership, disables Quick Boot snapshot load/save, and supports verified removal before the owning Git worktree is deleted.
- macOS creates a deterministic temporary linked worktree for Windows-originated source, including uncommitted changes. Concurrent transfers use request-specific refs and bundle files, fetch with `--no-write-fetch-head`, and verify the exact expected `HEAD` and dirty-state manifest before requesting runtime capacity. A local Xcode build uses scoped temporary DerivedData; completed simulator artifacts remain in the helper-managed cache.
- Each iOS verification selects a distinct simulator through the Device panel and retains its exact AgentDevice target arguments. The native-client helper owns native compatibility and build/install.
- Mobile host races materialize exact source state on both candidates before acquisition. The first eligible host to acquire wins; the losing request exits before runtime work starts.

Primary files:

- `.agents/skills/spawn-worktree/SKILL.md`
- `.agents/skills/worktrees/SKILL.md`
- `.agents/skills/test-t3-app/SKILL.md`
- `.agents/skills/test-t3-mobile/SKILL.md`
- `scripts/worktree-runtime-slot.ts`
- `scripts/worktree-runtime-slot.test.ts`
- `scripts/worktree-baseline.ts`
- `scripts/worktree-baseline.test.ts`
- `scripts/worktree-android-build.ts`
- `scripts/worktree-android-build.test.ts`
- `scripts/worktree-android-dependencies.ts`
- `scripts/worktree-android-dependencies.test.ts`
- `scripts/worktree-android-avd.ts`
- `scripts/worktree-android-avd.test.ts`

Focused regression coverage:

```sh
vp test run scripts/worktree-runtime-slot.test.ts scripts/worktree-baseline.test.ts scripts/worktree-android-build.test.ts scripts/worktree-android-dependencies.test.ts scripts/worktree-android-avd.test.ts scripts/mobile-native-client.test.ts
```

## Installable Build Commands

Use these commands from the repository root when producing local installable artifacts for this customized branch.

### Desktop App

Upstream's `scripts/lib/cli-external-packages.ts` owns detection of plain package-path headers and older `#region` markers. The fork needs no separate detector or detector regression; it retains the local artifact commands and certificate-signing behavior in `scripts/build-desktop-artifact.ts` and `scripts/sign-local-macos.ts`.

Build a macOS arm64 DMG using the same desktop artifact path used for this branch:

```sh
pnpm run dist:desktop:dmg:arm64
```

Build a local macOS arm64 DMG, then hand the install step to Terminal.app so it can finish after the running T3 Code app quits:

```sh
scripts/install-desktop-dmg-from-t3.zsh
```

The macOS `dist:desktop:dmg` commands use `--local-signing` to sign the application and its helpers with an Apple Development certificate during packaging, before creating the DMG and updater ZIP. The build selects the sole valid Apple Development identity, or the exact certificate SHA-1 specified by `T3CODE_MACOS_SIGNING_IDENTITY` in the environment or root `.env`. Missing or ambiguous identities fail the build. Keep that identity consistent across builds so macOS retains Keychain and protected-folder permissions. These local builds do not require notarization or the release passkey provisioning profile; the separate `--signed` release pipeline and Windows builds retain their existing behavior. An SSH session may be unable to access the login keychain even when the same signing operation works in the logged-in macOS session.

Local signing preserves upstream’s macOS update packaging. The build unpacks matching Office fonts and engines into separate ZIP entries, pins asset timestamps and uses UTC so the updater can reuse unchanged assets. The macOS after-pack hook also prepares the server compile cache.

The macOS handoff selects the newest arm64 DMG under `release`, launches a separately titled Terminal tab, and mounts the image read-only in a task-owned temporary directory. Before quitting the installed app, it requires a valid certificate signature and checks compatibility with an existing certificate-signed installation. It replaces only `/Applications/T3 Code (Alpha).app`, preserves and verifies the build's signature, detaches the image, relaunches the app, and closes the owned Terminal window. It never repairs or ad-hoc signs an application. Moving from the previous ad-hoc builds may require one final authorization round. Stale mount cleanup is limited to the script's `t3-code-dmg.*` temporary directories.

The Windows installer keeps bytecode for the server, the CLI and up to 30 of the largest remaining chunks of at least 8 KiB. The 122-file limit allows 90 files for the upstream payload, including unpacked large web assets, and 32 for bytecode. Node compiles the remaining modules on demand.

Build a local Windows x64 installer, then hand the install step to a temporary per-user scheduled task so it can finish after the running T3 Code app and its terminal process tree quit:

```powershell
pnpm run dist:desktop:win:x64
scripts/install-desktop-exe-from-t3.ps1
```

The Windows handoff selects the newest x64 installer under `release` and starts one interactive-user scheduled task at the caller's current elevation level so installation survives shutdown of the originating T3 Code terminal and can close an elevated desktop process. Before closing the app it verifies the desktop process by PID, start time, and executable path to prevent PID-reuse mistakes. It waits for every process using that exact executable path, force-stops only those matching processes after the graceful deadline, runs the selected installer silently, and unregisters the one-time task. The task writes a temporary transcript, and a failed update attempts to restart the exact previous executable.

### Mobile App

Build the installable Android preview APK locally, avoiding the EAS cloud worker queue, then install it directly over USB:

```sh
cd apps/mobile
JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ANDROID_HOME=/opt/homebrew/share/android-commandlinetools ANDROID_SDK_ROOT=/opt/homebrew/share/android-commandlinetools PATH="/opt/homebrew/opt/openjdk@17/bin:/opt/homebrew/share/android-commandlinetools/platform-tools:$PATH" EAS_SKIP_AUTO_FINGERPRINT=1 EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP=1 pnpm dlx eas-cli@latest build --profile preview -p android --local --output ./build/android/t3-code-preview.apk
adb install -r ./build/android/t3-code-preview.apk
```

Upload the local APK to EAS when a shareable install link is needed:

```sh
cd apps/mobile
pnpm dlx eas-cli@latest upload -p android --build-path ./build/android/t3-code-preview.apk --non-interactive
```

This branch carries local conversation-rendering and orchestration changes that are not assumed to exist upstream. Keep this file current when changing local behavior so future upstream updates can preserve the intended UX, and so these patches can be removed when upstream covers the same behavior.

## Subagent parent lifecycle (user-resumed ownership)

**Worktree branch:** `fix/subagent-lifecycle-cascade-20072`

[PR #54382](https://github.com/pingdotgg/t3code/pull/54382) replaces [#36730](https://github.com/pingdotgg/t3code/pull/36730). The branch tracks `origin/fix/subagent-lifecycle-cascade-20072` and accepts concurrent maintainer work. The original `fix/subagent-parent-lifecycle` branch remains on origin as a recovery source for [#20072](https://github.com/pingdotgg/t3code/pull/20072).

Archiving, restoring, or deleting a thread cascades through eligible same-project provider-native and app-owned subagents, including subagents of embedded side chats. Ordinary forks stay independent. Restore preserves independent archives and later choices. The walk skips a subagent in another project and its descendants and observes the caller's runtime and interaction mode limits. Archive and restore report incomplete child work after trying healthy siblings. Web, desktop and mobile keep the parent’s committed result when child updates fail and offer Retry with the original command ID and limits. Optimistic archive and deletion can hide the row before acknowledgment. An interrupted initial request rolls back that preview. Retry uses the committed parent sequence without a second optimistic change. A successful walk records completion under the source lock before returning, including deliberate skips. A later archive, restore or deletion cancels older cascades, including exhausted ones, for threads it actually changes. If a restore skips an over-limit side chat, that chat stays archived and its unfinished job can still run when eligible. Upstream's archive path ends a starting or running turn the way Stop does and marks its run interrupted. This applies to the parent, its embedded side chats and each archived subagent. Archive then queues provider detach and terminal cleanup before the child job. The same transaction cancels older cascades and any provider turn start or restart that the interrupt abandoned, for the parent and each side chat it archived or restored. The worker checks for durable completion before it tries to settle a cascade under its lease. If the parent archives again, a later permitted restore recognizes the earlier generated receipt from the same parent and reopens the chat and its eligible children. Both mobile clients collect pending bulk archives in one dialog so a concurrent result cannot replace another thread’s retry. Web and Expo resolve Retry through upstream’s message APIs. Expo queues concurrent Android retry dialogs and resolves grouped warnings using the current locale. A superseding action retires the affected mobile retry without hiding unrelated failures in a mixed selection. Native prompts already shown on iOS or Nitro remain until dismissal, but their stale actions cannot retry the old request. Web and desktop dismiss superseded warnings after a committed Undo or successful deletion of the matching parent. Restart gives exhausted cascades another bounded set of attempts. An unused-only close leaves descendants alone when the target has been used or deleted, and lets an already committed side-chat cascade finish.

Upstream [#45963](https://github.com/pingdotgg/t3code/pull/45963) owns ordinary deletion. A retry checks for an accepted delete under the parent lock before reading descendants, so a failed read cannot invalidate a committed result. Pending archives may include new children. A completed archive leaves later children alone. Deletion discovers each generation under its parent's lock and keeps the locks through the transaction. The parent-lineage index includes archived and deleted threads. Deleted intermediates remain in lineage discovery but receive no second deletion or effect cancellation. Discovery checks project membership and mode limits under each lock before listing descendants. Upstream lets a side chat change projects only through `recoverToScratch`, which moves it to No project when its folder is missing. Its existing subagents stay in the old project, and moving a parent leaves its side chats behind too. An embedded side chat in a different project follows its parent, but the cascade stops before that side chat’s descendants. Native child creation takes the same immediate parent lock and drops new offers after parent deletion. The ordered provider stream remembers refused thread IDs so a later run-owned update cannot restore routing or write child state. `routeProviderEvent` in RunExecutionService.ts returns `[accepted, routing, event]`. The third element is the event without its refused child links, and ingestion must use it instead of the offered event. If the provider announced the task on its parent first, the task can still finish. The parent node, subagent, timeline and background task snapshots lose the refused child links. Pending tasks stay visible alongside healthy siblings. Claude announces members before offering their threads. Later coordinator updates clear refused member links without losing results. The initial enrollment snapshot is unchanged. Child creation is a control event outside the SQL snapshot batch. The deletion and creation paths take thread locks before entering the writer. Deletion has no separate cascade job. When the user deletes a thread, the web client asks about removing its worktree only if every other thread on that worktree is deleted too. useThreadActions.ts applies the same project rule as the server. A subagent left in another project survives and keeps the worktree, as do the descendants of a side chat in another project. Automatic cleanup with **Delete worktrees with deleted threads** on leaves these worktrees to the survivors' own project rules. Expo, Nitro and client-runtime have no worktree prompt. The branch's single `193_CommandReceiptArchiveSource.ts` is not registered on `main`, where its receipt column, parent index and failed cascade index are already published as 125, 156 and 158.

Archive and restore use the same committed requests for the command reply and worker recovery. They recheck the embedding project and preserve the original command sequence through nested side chats. Locked side chats respect the caller's limits before mutation. Every inline archive or restore records a generated receipt in the parent transaction, even if the chat has no eligible subagents. Receipts survive outbox and event pruning. When a parent archives again before restore finishes, a descendant still archived by that same parent can be restored. An independent side-chat archive stays separate. Delivery checks for intervening inline changes even when there were no children in the project to receive a job. A busy child can retry without consuming its derived command ID. Failed child discovery and failed reads of the parent, side chat or earlier archive owner during restore planning leave the command ID available. If a replay cannot read the outbox or embedded receipt after acceptance, the error preserves the committed sequence. Outbox and generated receipt collisions roll back the transaction. Replays of generated receipts must match their original operation. Checkpoint capture and provider reconciliation require accepted receipts for the same thread and command type. Recovery uses the partial index for failed cascades created by the standalone receipt migration. MCP reports the committed parent sequence and pending subagent updates. A fresh archive counts once even if delivery is pending. Housekeeping workers run cascades through the shared per-thread queue. The managed runtime ceiling narrows a supplied caller limit. Owner housekeeping without a caller limit stays unrestricted. Replay distinguishes an unverifiable result from pending delivery and recognizes an accepted unused-only close before checking usage again. If all 33 derived IDs are occupied after commit, that child remains pending. Pending errors send the committed sequence and fixed recovery guidance without the raw cause. Creation-time inheritance and provider approval ordering are outside this contribution.

Project command IDs still reject ordinary thread commands. A cascade can select a fresh child ID after the project receipt lookup. Refusing a child after deletion suppresses later links. A child handed off to another run remains eligible there.

The standalone migration 193 adds the archive receipt column and both cascade indexes. Main registers the receipt column at 125 and the indexes at 156 and 158. On Nitro and Expo iOS, a queued restore can supersede an open retry prompt. Retry rechecks ownership before sending a command, so dismissing the stale prompt leaves unrelated failures available.

### Conflict-sensitive files

- Orchestrator.ts, archive and restore: upstream owns the interrupt of a live turn ([#66816](https://github.com/pingdotgg/t3code/pull/66816)). `dispatchThreadMutation` returns the effect types that the interrupt abandoned, or `"skipped"` for a side chat waiting on delegated tasks. The `thread.archive` and `thread.unarchive` plan adds those types to `subagent-threads.cascade` in one `cancelUnsettledEffects`. A skipped side chat stays out of that cancellation.
- Orchestrator.ts, `thread.unarchive` in `dispatchThreadMutation`: upstream turns off an auto-resume more than a day overdue ([#70073](https://github.com/pingdotgg/t3code/pull/70073)). Embedded side chats and cascaded subagents must keep restoring through this function so none of them restarts an agent.
- Orchestrator.ts and ProjectionStore.ts, deletion: `lockDeletionFamily` and `listNestedThreadIds` replace upstream's `liveDeletionCascadeIds` and `listLiveNestedThreads`. The upstream pair ignores projects and mode limits and stops at deleted intermediates.
- useThreadActions.ts: the `removedIds` walk mirrors `lockDeletionFamily`. Upstream's version mirrors `liveDeletionCascadeIds` and counts every nested subagent as deleted. Change both sides together. The server also refuses to remove a worktree that a thread still uses.
- storageCleanup.ts: `deletedWorktreeOwner` wraps upstream's `worktreeOwner` for a deleted thread. It gives up ownership when a live occupant is in another project, or when the deleted thread is a side chat with live occupants. The occupants' own project rules then decide about removal and about freeing packages ([#64547](https://github.com/pingdotgg/t3code/pull/64547)), and the notice reaches a live thread. The selection and the check under the lease both use it. Upstream needs no such rule because its deletion takes every nested subagent. A same-project subagent of an ordinary deleted thread still shares that thread's worktree, as in upstream's `native subagent` case. No shipped caller deletes with a mode limit. One that does must also decide who owns the worktree of a skipped same-project subagent.
- RunExecutionService.ts: the first two elements of the `routeProviderEvent` result are upstream's tuple, so upstream callers and OpenCode2Adapter.test.ts need no changes. Ingestion receives both `onChildRefused` and upstream's delayed-write options.
- Orchestrator.ts, failed planning: a raw `ProjectionStoreReadError` or receipt store error returns before upstream's `isPlanningReadFailure` check ([#67045](https://github.com/pingdotgg/t3code/pull/67045)) and records no rejection. The first becomes an `OrchestratorProjectionError` and the second an `OrchestratorDispatchError`. LaunchNotices.ts retries both, so keep those error types.
- ProviderEventIngestor.ts: creating a subagent thread waits for its parent's command lock. Upstream's `whileProviderTurnsStopped` write in EventSink.ts waits for turn reports that can sit behind that creation ([#67131](https://github.com/pingdotgg/t3code/pull/67131)). Its only caller, ProviderTurnStartService.ts, runs from the effect worker without the parent's lock. A caller that holds the lock can deadlock.
- EffectOutbox.ts: `succeed` accepts a foreground cascade without a worker lease. It wakes waiting work through upstream's `wakeAfterSettling`.
- ws.ts: a pending cascade error carries `pendingCascade.sequence` alongside upstream's `code`, and omits the raw cause.
- ThreadLifecycle.story.ts: archiving a parent also unloads its finished subagent. The restarting-turn story from #66816 expects both unloads.

## Subagent creation lifecycle (Currently Inactive)

**Worktree branch:** `none`

Retired at the user's request after replacement [PR #36670](https://github.com/pingdotgg/t3code/pull/36670) closed unmerged. Upstream could not reproduce the bug on current main with the real Codex provider, and our fixture-based evidence did not establish a reachable real sequence. No active worktree, local source branch, protected ownership record or assembly input remains for this customization. Unattended updates must not restore or integrate it without a new user request.

Recovery sources remain on origin: `fix/subagent-creation-lifecycle` at `c5e91fb122924fd9b2b29cc5d53a02be003435d6` for closed, unmerged [PR #20074](https://github.com/pingdotgg/t3code/pull/20074), and `fix/subagent-lifecycle-inheritance` at `91555bd53d04c731b7c8fc4b52389ca03312202b` for #36670.

## Mobile EAS Project Ownership

**Worktree branch:** `none`

This branch points the mobile Expo/EAS project at the local `quicksaver` owner instead of upstream's `pingdotgg` owner so installable internal mobile builds can be produced without requiring access to the upstream Expo organization.

Expected behavior:

- `apps/mobile/app.config.ts` uses `owner: "quicksaver"` for EAS project ownership.
- `apps/mobile/app.config.ts` uses EAS project id `c65ac46d-6488-49af-b61e-ab9bef78f96e`.
- `apps/mobile/app.config.ts` uses OTA updates URL `https://u.expo.dev/c65ac46d-6488-49af-b61e-ab9bef78f96e`, matching the local EAS project id.

Upstream update rule:

If upstream changes the mobile EAS project metadata, preserve the local `quicksaver` owner, project id, and matching OTA updates URL unless this branch intentionally switches back to the upstream Expo organization or to a new local EAS project. Re-check this triplet before resolving conflicts in `apps/mobile/app.config.ts`, because mixing upstream and fork values can make local builds fail authorization or route OTA updates to the wrong Expo project.

Primary file:

- `apps/mobile/app.config.ts`

## Mobile Apple Development Team

**Worktree branch:** `none`

This branch points local iOS development signing at Apple team `6JGX8M7Z3L` instead of upstream's T3 Tools team. This is local-development glue, independent of the Expo/EAS project ownership above.

Expected behavior:

- `apps/mobile/app.config.ts` uses `ios.appleTeamId: "6JGX8M7Z3L"` so Expo prebuild/run commands and generated Xcode projects select the fork owner's Apple team.
- Personal Team development builds set `T3CODE_IOS_PERSONAL_TEAM=1` and use `T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.quicksaver.t3code.dev` so the local bundle id does not collide with upstream's registered identifiers.
- The existing Personal Team build mode omits unsupported app-group, widget, share-extension, push, and native Sign in with Apple capabilities; this reduction is local-development glue and must not change full-capability EAS/release builds.
- Physical-device builds use a valid Apple Development certificate, its private key, and an Xcode-managed development provisioning profile for team `6JGX8M7Z3L`.
- Simulator builds use Xcode's ad-hoc `Sign to Run Locally` identity and do not exercise physical-device certificates or provisioning profiles. Reduced-capability Personal Team simulator builds use the explicit `ios:dev` workflow below.

The cached Expo simulator helper in `scripts/mobile-native-client.ts` follows upstream's full-capability policy, forces `T3CODE_IOS_PERSONAL_TEAM=0`, and expects `com.t3tools.t3code.dev`. Use that mode for its Metro process as well. The `development-simulator` EAS profile in `apps/mobile/eas.json` remains upstream-owned; the fork's owner, project id, OTA URL, and Apple team remain in `apps/mobile/app.config.ts`. Personal Team flags belong to the explicit local workflow below, without changing cached simulator or EAS/release capabilities. `scripts/mobile-native-client.test.ts` loads the real app configuration to protect the helper's fixed identity and widget policy without a native build.

Apply the Personal Team values to both Metro and the explicit local native build. Expo serves the development manifest from Metro, so starting Metro without these values would report the full-capability configuration to JavaScript even though the native binary was built without App Groups and extensions.

In one terminal:

```sh
cd apps/mobile
T3CODE_IOS_PERSONAL_TEAM=1 T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.quicksaver.t3code.dev vp run dev:client
```

Then build/run from another terminal with the same values:

```sh
cd apps/mobile
T3CODE_IOS_PERSONAL_TEAM=1 T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.quicksaver.t3code.dev vp run ios:dev
```

Upstream update rule:

If upstream changes the mobile Apple team id or Personal Team build path, preserve team `6JGX8M7Z3L`, the `com.quicksaver.t3code.dev` local development bundle id, and the reduced-capability Personal Team behavior unless the fork intentionally moves to another Apple team.

Primary file:

- `apps/mobile/app.config.ts`

Mobile configuration tests preserve the fork signing team independently of upstream hosted app-link associations. Upstream hosted domains authorize upstream-signed apps; a locally signed fork is not added to those associations by its configuration.

## Human Preview Screenshot Restoration (Retired)

**Worktree branch:** `none`

[PR #36671](https://github.com/pingdotgg/t3code/pull/36671) merged on 2026-11-14 as `8a45c51d8b2796ebda1621e51becef1645e41f70`. This human Screenshot customization is retired from local fork assembly. Do not restore its worktree, protection or integration input without a new user request.

Origin retains `fix/desktop-human-background-screenshots` at the final maintainer head `dab0ad7d715a5027c010735b6c9cc89bf71b6c97`, `fix/restore-preview-background-screenshots` at `e89758f287e5d01953bafebbd26fb53765f37613`, and the original `fix/preview-background-screenshots`. Earlier exact source revisions, including the superseded unpublished review fix, are recoverable under `origin/recovery/screenshot-retirement-20261114/`. These are historical recovery sources, not fork assembly inputs.

## Magi Skill System

**Worktree branch:** `none`

Magi weighted consensus no longer has fork code. It runs entirely as the `$magi` skill system in `~/.codex/skills` (`magi`, its review workflows and the `personality-*` lenses), whose `scripts/magi.ts` keeps each run in a per-machine store and dispatches participants as ordinary T3 delegated tasks. With its branch retired, keep registering the published Magi migrations when assembling main, with bodies taken from the previous main tip: IDs 72 `MagiV2Projections`, 73 `MagiV2ArmClearingAndParticipants` and 86 `MagiAgentOnly`, as listed under Published Database Compatibility. Fresh databases replay the same sequence. Standalone `base/fork` runs `193_DropMagiTables.ts` after upstream 192 `RunInstanceExecutionOrder`. The cleanup keeps its published ID 95 on assembled `main`. Migration 86 keeps its published prompt conversion in `Migrations/magiArbitratorPrompt.ts`, including the frozen default text, so replay does not depend on the retired Magi runtime or current contracts.

After every upstream update, recheck that system for incompatibilities or stale instructions introduced by the update: `orchestrator_capabilities` targets and options, async `delegate_task` dispatch and completion waking, fresh delegates for each review and confirming turn with prior findings and objections carried in the brief, and participants' ability to run `magi.ts respond` and write its run directory. Adjust the skills or the script in `~/.codex` when any of these changed.

## Upstream Update Guidance

When updating from upstream, keep these local behaviors unless upstream has an equivalent implementation:

1. Mobile EAS owner, project id, and OTA updates URL remain pointed at the same local Expo project used for installable preview builds unless deliberately changed.
2. Mobile iOS development signing remains pointed at Apple team `6JGX8M7Z3L` unless deliberately changed.
3. Pending-task edit/submit helpers keep edited queued tasks from being resurrected after deletion/delivery, keep edit-session ownership from racing across reopen/exit, persist unsendable cleared edits instead of sending stale text after restart, and avoid reusing stale queued workspace metadata when a pending task is retargeted.
4. Desktop and mobile verification retain host-local capacities and request-scoped cross-host racing. Web servers remain unconstrained, while integrated web UI automation uses one desktop slot on its browser host.
5. Core projection migrations preserve published ids 33 through 68, ensure lineage before the id-34 root backfill, normalize only exact divergent markers before canonical replay, and register upstream and branch migrations after 68 as listed under Published Database Compatibility. All migrations use `effect_sql_migrations`; migration 60 removes the abandoned experimental Magi ledger after restoring any missing canonical Magi rows.
6. Worktree-local dev state, single-origin browser proxying, Tailscale sharing, and browser-safe port selection remain integrated with the fork's IPv4 desktop/server paths, explicit desktop HMR URL handling, and desktop/mobile runtime coordination.
7. Mobile verification uses the Device panel, exact AgentDevice target arguments, Expo deep-link or Nitro in-app pairing, and host-local leases through cache preparation and teardown. Local Windows Expo builds retain the wrapper's short-path and dependency-order safeguards for ABI-specific assembly; direct Expo emulator builds remain available. Cached Expo iOS simulator clients keep upstream's bundle id and full capabilities; Personal Team local builds keep their matching native/Metro configuration.
8. An open pairing page accepts each new pairing link delivered to it and serializes tokens that arrive while an exchange is pending.
9. Mobile Git checkout failures remain visible and retryable, while interrupt-only outcomes stay silent.

## Retirement Criteria

If `NotReadableError` is reported during preview captures, alert the user to check whether the retired patch on `origin/fix/preview-recording-unreadable-start` at `9d684819d592` would address it.

These local patches can be removed when upstream provides the equivalent, superseding, or overriding behavior. Retiring a customization removes its entire section and cross-references from this file.

When retiring the local changes, remove the corresponding tests; expect upstream behavior to be tested by upstream incoming tests as well; we do not test or concern ourselves with validating upstream.
