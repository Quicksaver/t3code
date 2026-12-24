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

The process ownership rule in `AGENTS.md` permits cleanup after recovering task ownership. Upstream's spawn-time PID requirement caused repeated approval requests for verified surviving children and detached helpers during parallel worktree runs.

Thread-subscription test fixtures supply the cold-storage readable-thread boundary as well as the upstream transcript methods. The WebSocket RPC factory keeps core and Version Control handler layers separate while serving the complete shared RPC group, schemas and middleware. This bounds TypeScript aggregate requirement inference without casts or manufactured service unions. Preserve inferred handler requirements when adding services; optional Context.Reference defaults must remain optional.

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

The customization inventory retains 10 customization worktrees, including `base/fork`, plus the `base/main` control and the `main` assembly checkout. Project usage breakdown is the only protected tracking branch without a checkout. Both Windows SSH fixes and the parent lifecycle replacement are editable. Preserve concurrent maintainer work by incorporating incoming commits before publishing a fast-forward update. A maintainer push to these three branches does not change ownership. Other maintainer-owned entries remain excluded from branch maintenance but eligible for read-only integration into `main`. Technical review and CI do not establish external contribution eligibility or maintainer approval.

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

The published pre-V2 sequence ends at 68. Standalone `base/fork` retains upstream IDs through 182 and runs `183_DropMagiTables.ts` last. On `main`, keep the cleanup at its published ID 95. Main ID 164 already belongs to `ThreadWorktreeLookupIndex`. Upstream 164–177 map to published main IDs 186–199. Upstream 178–182 map to main IDs 200–204.

| Main ID | Name                                      | Source                                                                                                       |
| ------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 69      | `OrchestrationV2`                         | upstream `055_OrchestrationV2.ts`                                                                            |
| 70      | `RemoveRedundantProjectionIndexes`        | upstream `056_RemoveRedundantProjectionIndexes.ts`                                                           |
| 71      | `ThreadStorageLifecycle`                  | Conversation Data Savings `064_ThreadStorageLifecycle.ts`, through published `071_ThreadStorageLifecycle.ts` |
| 72      | `MagiV2Projections`                       | Published `057_MagiProjections.ts`, representing the standalone Magi schema                                  |
| 73      | `MagiV2ArmClearingAndParticipants`        | main-only `073_MagiV2ArmClearingAndParticipants.ts`                                                          |
| 74      | `ScheduledTaskWebhooks`                   | upstream `057_ScheduledTaskWebhooks.ts`                                                                      |
| 75      | `WebhookRelayDeliveries`                  | upstream `058_WebhookRelayDeliveries.ts`                                                                     |
| 76      | `McpAppModelContext`                      | upstream `059_McpAppModelContext.ts`                                                                         |
| 77      | `ThreadSnapshotWindowIndexes`             | upstream `060_ThreadSnapshotWindowIndexes.ts`                                                                |
| 78      | `PullRequestReviewGuides`                 | upstream `061_PullRequestReviewGuides.ts`                                                                    |
| 79      | `ThreadFailureLookupIndex`                | upstream `062_ThreadFailureLookupIndex.ts`                                                                   |
| 80      | `DropUnusedV1Projections`                 | upstream `063_DropUnusedV1Projections.ts`                                                                    |
| 81      | `CanonicalizeThreadPullRequestLinks`      | upstream `064_CanonicalizeThreadPullRequestLinks.ts`                                                         |
| 82      | `CodexUsageNativeTurnIndex`               | upstream `065_CodexUsageNativeTurnIndex.ts`                                                                  |
| 83      | `RepairClientSettlementTimestamps`        | upstream `066_RepairClientSettlementTimestamps.ts`                                                           |
| 84      | `WebhookDedupe`                           | upstream `067_WebhookDedupe.ts`                                                                              |
| 85      | `ShellStopRequestIndex`                   | upstream `068_ShellStopRequestIndex.ts`                                                                      |
| 86      | `MagiAgentOnly`                           | final standalone Magi cleanup                                                                                |
| 87      | `ThreadMessageSearch`                     | upstream `069_ThreadMessageSearch.ts`                                                                        |
| 88      | `PeerLinks`                               | upstream `070_PeerLinks.ts`                                                                                  |
| 89      | `PeerLinkFence`                           | upstream `071_PeerLinkFence.ts`                                                                              |
| 90      | `WaitingLinkRequestIndex`                 | upstream `072_WaitingLinkRequestIndex.ts`                                                                    |
| 91      | `ActiveTurnItemIndexes`                   | upstream `073_ActiveTurnItemIndexes.ts`                                                                      |
| 92      | `ExcludeAttachmentPlaceholdersFromSearch` | upstream `074_ExcludeAttachmentPlaceholdersFromSearch.ts`                                                    |
| 93      | `SubagentDeliveryState`                   | published fork copy of upstream `075_SubagentDeliveryState.ts`                                               |
| 94      | `ProjectionProjectsPinArchive`            | upstream `076_ProjectionProjectsPinArchive.ts`                                                               |
| 95      | `DropMagiTables`                          | base/fork `183_DropMagiTables.ts`                                                                            |
| 96      | `RepairBooleanSettledOverride`            | upstream `077_RepairBooleanSettledOverride.ts`                                                               |
| 97      | `DropOrchestrationEventCorrelationIndex`  | upstream `078_DropOrchestrationEventCorrelationIndex.ts`                                                     |
| 98      | `DelegatedRecoveryIndexes`                | upstream `079_DelegatedRecoveryIndexes.ts`                                                                   |
| 99      | `ScheduledTaskThreadMode`                 | upstream `080_ScheduledTaskThreadMode.ts`                                                                    |
| 100     | `ProjectionMessageSearchText`             | upstream `081_ProjectionMessageSearchText.ts`                                                                |
| 101     | `TurnItemConversationIndex`               | upstream `082_TurnItemConversationIndex.ts`                                                                  |
| 102     | `CommandReadIndexes`                      | upstream `083_CommandReadIndexes.ts`                                                                         |
| 103     | `LastExecutedRunIndex`                    | upstream `084_LastExecutedRunIndex.ts`                                                                       |
| 104     | `TurnItemCounts`                          | upstream `085_TurnItemCounts.ts`                                                                             |
| 105     | `QueuedTurnInputIndex`                    | upstream `086_QueuedTurnInputIndex.ts`                                                                       |
| 106     | `ProjectionProjectsCustomTitle`           | upstream `087_ProjectionProjectsCustomTitle.ts`                                                              |
| 107     | `TurnItemTypeStatusIndex`                 | upstream `088_TurnItemTypeStatusIndex.ts`                                                                    |
| 108     | `ShellThreadReadIndexes`                  | upstream `089_ShellThreadReadIndexes.ts`                                                                     |
| 109     | `AuthConnectDevices`                      | upstream `090_AuthConnectDevices.ts`                                                                         |
| 110     | `AuthConnectDeniedRequests`               | upstream `091_AuthConnectDeniedRequests.ts`                                                                  |
| 111     | `QueuedTurnInputIndexJsonValid`           | upstream `092_QueuedTurnInputIndexJsonValid.ts`                                                              |
| 112     | `ProviderTurnAttemptIndex`                | upstream `093_ProviderTurnAttemptIndex.ts`                                                                   |
| 113     | `TurnItemMessageOrdinalIndex`             | upstream `094_TurnItemMessageOrdinalIndex.ts`                                                                |
| 114     | `TurnItemInlineWorkOutput`                | upstream `095_TurnItemInlineWorkOutput.ts`                                                                   |
| 115     | `RepairStaleTitleRegeneration`            | upstream `096_RepairStaleTitleRegeneration.ts`                                                               |
| 116     | `IssueTrackerBindings`                    | upstream `097_IssueTrackerBindings.ts`                                                                       |
| 117     | `ActiveShellIndexIndexes`                 | upstream `098_ActiveShellIndexIndexes.ts`                                                                    |
| 118     | `BackgroundRecoveryIndexes`               | upstream `099_BackgroundRecoveryIndexes.ts`                                                                  |
| 119     | `TurnStartReadIndexes`                    | upstream `100_TurnStartReadIndexes.ts`                                                                       |
| 120     | `DelegatedTaskReadIndexes`                | upstream `101_DelegatedTaskReadIndexes.ts`                                                                   |
| 121     | `ThreadItemCounts`                        | upstream `102_ThreadItemCounts.ts`                                                                           |
| 122     | `IssueTrackerAdditionalScopes`            | upstream `103_IssueTrackerAdditionalScopes.ts`                                                               |
| 123     | `ProjectionProjectsTrackedFolders`        | upstream `104_ProjectionProjectsTrackedFolders.ts`                                                           |
| 124     | `TaskFolders`                             | upstream `105_TaskFolders.ts`                                                                                |
| 125     | `CommandReceiptArchiveSource`             | published copy of subagent lifecycle `120_CommandReceiptArchiveSource.ts`                                    |
| 126     | `WorktreePathKeyIndex`                    | upstream `106_WorktreePathKeyIndex.ts`                                                                       |
| 127     | `DeferredSlashCommandIndex`               | upstream `107_DeferredSlashCommandIndex.ts`                                                                  |
| 128     | `AgentFeedback`                           | upstream `108_AgentFeedback.ts`                                                                              |
| 129     | `IssueTrackerAccounts`                    | upstream `109_IssueTrackerAccounts.ts`                                                                       |
| 130     | `Workflows`                               | upstream `110_Workflows.ts`                                                                                  |
| 131     | `SupersededRunAttemptIndex`               | upstream `111_SupersededRunAttemptIndex.ts`                                                                  |
| 132     | `LayoutCommandApprovals`                  | upstream `112_LayoutCommandApprovals.ts`                                                                     |
| 133     | `WorkflowSkippedRuns`                     | upstream `113_WorkflowSkippedRuns.ts`                                                                        |
| 134     | `WorkflowRunIndexes`                      | upstream `114_WorkflowRunIndexes.ts`                                                                         |
| 135     | `WorkflowRunTags`                         | upstream `115_WorkflowRunTags.ts`                                                                            |
| 136     | `ForkHistoryMembership`                   | upstream `116_ForkHistoryMembership.ts`                                                                      |
| 137     | `WorkflowMailSender`                      | upstream `117_WorkflowMailSender.ts`                                                                         |
| 138     | `WorkflowPools`                           | upstream `118_WorkflowPools.ts`                                                                              |
| 139     | `WorkflowRunSubject`                      | upstream `119_WorkflowRunSubject.ts`                                                                         |
| 140     | `PeerLinkReachabilityErrors`              | upstream `120_PeerLinkReachabilityErrors.ts`                                                                 |
| 141     | `AgentFeedbackErrorCode`                  | upstream `121_AgentFeedbackErrorCode.ts`                                                                     |
| 142     | `WorkflowOpenedRunReceipts`               | upstream `122_WorkflowOpenedRunReceipts.ts`                                                                  |
| 143     | `WorkflowRunTagIndex`                     | upstream `123_WorkflowRunTagIndex.ts`                                                                        |
| 144     | `PullRequestThreadIndex`                  | upstream `124_PullRequestThreadIndex.ts`                                                                     |
| 145     | `WorkflowRunReferenceLookup`              | upstream `125_WorkflowRunReferenceLookup.ts`                                                                 |
| 146     | `ScheduledTaskPendingOutcome`             | upstream `126_ScheduledTaskPendingOutcome.ts`                                                                |
| 147     | `ScheduledRunPromptIndex`                 | upstream `127_ScheduledRunPromptIndex.ts`                                                                    |
| 148     | `RunRestartContinuationIndex`             | upstream `128_RunRestartContinuationIndex.ts`                                                                |
| 149     | `PendingSettleScripts`                    | upstream `129_PendingSettleScripts.ts`                                                                       |
| 150     | `CleanMessageSearchIndex`                 | upstream `130_CleanMessageSearchIndex.ts`                                                                    |
| 151     | `WorkflowRunResultPreviews`               | upstream `131_WorkflowRunResultPreviews.ts`                                                                  |
| 152     | `DropCommandReceiptSequenceIndex`         | upstream `132_DropCommandReceiptSequenceIndex.ts`                                                            |
| 153     | `StripStoredToolOutputImageBytes`         | upstream `133_StripStoredToolOutputImageBytes.ts`                                                            |
| 154     | `RefreshLinkLabelSearchText`              | upstream `134_RefreshLinkLabelSearchText.ts`                                                                 |
| 155     | `ScheduledTaskGateScript`                 | upstream `135_ScheduledTaskGateScript.ts`                                                                    |
| 156     | `SubagentParentIndex`                     | fork `156_SubagentParentIndex.ts`                                                                            |
| 157     | `DropUnusedNodeAndTurnItemIndexes`        | upstream `136_DropUnusedNodeAndTurnItemIndexes.ts`                                                           |
| 158     | `FailedCascadeIndex`                      | fork recovery lookup for exhausted subagent jobs                                                             |
| 159     | `EffectClaimIndex`                        | upstream `137_EffectClaimIndex.ts`                                                                           |
| 160     | `ActiveShellIndexDelegatedFrom`           | upstream `138_ActiveShellIndexDelegatedFrom.ts`                                                              |
| 161     | `TurnItemFoldPlanningIndexes`             | upstream `139_TurnItemFoldPlanningIndexes.ts`                                                                |
| 162     | `LimitRecoveryWakeIndex`                  | upstream `140_LimitRecoveryWakeIndex.ts`                                                                     |
| 163     | `PendingHandoffIndex`                     | upstream `141_PendingHandoffIndex.ts`                                                                        |
| 164     | `ThreadWorktreeLookupIndex`               | upstream `142_ThreadWorktreeLookupIndex.ts`                                                                  |
| 165     | `IssueThreadIndex`                        | upstream `143_IssueThreadIndex.ts`                                                                           |
| 166     | `ScheduledTaskSendMode`                   | upstream `144_ScheduledTaskSendMode.ts`                                                                      |
| 167     | `SubagentResultTransferIndex`             | upstream `145_SubagentResultTransferIndex.ts`                                                                |
| 168     | `EffectOutboxPruneIndex`                  | upstream `146_EffectOutboxPruneIndex.ts`                                                                     |
| 169     | `WorkflowStepThreadIndex`                 | upstream `147_WorkflowStepThreadIndex.ts`                                                                    |
| 170     | `HomeWidgets`                             | upstream `148_HomeWidgets.ts`                                                                                |
| 171     | `HomeWidgetInlineWorkOutput`              | upstream `149_HomeWidgetInlineWorkOutput.ts`                                                                 |
| 172     | `ActiveThreadGroupIndex`                  | upstream `150_ActiveThreadGroupIndex.ts`                                                                     |
| 173     | `WebhookTaskDueIndex`                     | upstream `151_WebhookTaskDueIndex.ts`                                                                        |
| 174     | `GuestShareLookupIndex`                   | upstream `152_GuestShareLookupIndex.ts`                                                                      |
| 175     | `RunUpdatedEventIndex`                    | upstream `153_RunUpdatedEventIndex.ts`                                                                       |
| 176     | `WorkflowRunsByWorkflowIndex`             | upstream `154_WorkflowRunsByWorkflowIndex.ts`                                                                |
| 177     | `WorkflowExpiryIndexes`                   | upstream `155_WorkflowExpiryIndexes.ts`                                                                      |
| 178     | `WorkflowRunningStepIndex`                | upstream `156_WorkflowRunningStepIndex.ts`                                                                   |
| 179     | `FreshContextRunIndex`                    | upstream `157_FreshContextRunIndex.ts`                                                                       |
| 180     | `WorkflowRunsParentWaitIndex`             | upstream `158_WorkflowRunsParentWaitIndex.ts`                                                                |
| 181     | `LiveRunForkIndex`                        | upstream `159_LiveRunForkIndex.ts`                                                                           |
| 182     | `ProjectSettledThreadsIndex`              | upstream `160_ProjectSettledThreadsIndex.ts`                                                                 |
| 183     | `TimelineHistoryReadIndexes`              | upstream `161_TimelineHistoryReadIndexes.ts`                                                                 |
| 184     | `LegacyCommandReceiptsIndex`              | upstream `162_LegacyCommandReceiptsIndex.ts`                                                                 |
| 185     | `ThreadMessageCjkSearch`                  | upstream `163_ThreadMessageCjkSearch.ts`                                                                     |
| 186     | `ProviderThreadNativeIdIndex`             | upstream `164_ProviderThreadNativeIdIndex.ts`                                                                |
| 187     | `ProviderTurnUsageIndex`                  | upstream `165_ProviderTurnUsageIndex.ts`                                                                     |
| 188     | `PendingMergeBackTransferIndex`           | upstream `166_PendingMergeBackTransferIndex.ts`                                                              |
| 189     | `RemoteDelegatedTaskIndex`                | upstream `167_RemoteDelegatedTaskIndex.ts`                                                                   |
| 190     | `TurnPlanningIndexes`                     | upstream `168_TurnPlanningIndexes.ts`                                                                        |
| 191     | `LiveWindowReadIndexes`                   | upstream `169_LiveWindowReadIndexes.ts`                                                                      |
| 192     | `TaskFolderBaseBranch`                    | upstream `170_TaskFolderBaseBranch.ts`                                                                       |
| 193     | `DeletedThreadWorktreeIndex`              | upstream `171_DeletedThreadWorktreeIndex.ts`                                                                 |
| 194     | `PullRequestWatchCandidateIndex`          | upstream `172_PullRequestWatchCandidateIndex.ts`                                                             |
| 195     | `RemoteResultIndex`                       | upstream `173_RemoteResultIndex.ts`                                                                          |
| 196     | `DeletedThreadIndex`                      | upstream `174_DeletedThreadIndex.ts`                                                                         |
| 197     | `RunProviderInstanceIndex`                | upstream `175_RunProviderInstanceIndex.ts`                                                                   |
| 198     | `WorkflowStepThreadIndexes`               | upstream `176_WorkflowStepThreadIndexes.ts`                                                                  |
| 199     | `ProviderAutoUpdateReleases`              | upstream `177_ProviderAutoUpdateReleases.ts`                                                                 |
| 200     | `ScheduledTaskCreatedFrom`                | upstream `178_ScheduledTaskCreatedFrom.ts`                                                                   |
| 201     | `ContextHandoffWindowIndex`               | upstream `179_ContextHandoffWindowIndex.ts`                                                                  |
| 202     | `ScopedMessageSearchThreadTriggers`       | upstream `180_ScopedMessageSearchThreadTriggers.ts`                                                          |
| 203     | `RefreshEscapeSearchText`                 | upstream `181_RefreshEscapeSearchText.ts`                                                                    |
| 204     | `WorkflowStepMessage`                     | upstream `182_WorkflowStepMessage.ts`                                                                        |

On assembled `main`, `apps/server/src/persistence/Migrations.ts` lazily imports the source files under these IDs. Upstream ledger entries relocate to their canonical main IDs with their timestamps and existing schema work preserved. The normalizer removes exact divergent upstream markers, replays missing fork migrations in order, and records relocated markers in one transaction. Reconcile upstream preview ledgers before that normalization. The startup guard refuses missing or mismatched V2 migrations instead of silently skipping schema.

Standalone preview checks derive the expected migrations from the manifest starting at 53, excluding V2 at 55. On assembled main, replay the fork sequence from 35 through 68 and retain the preview's V2 marker at 69. Check imported progress and timestamps before a second startup.

Published IDs include cold storage at 71, Magi schema at 72 and 73, agent cleanup at 86, table cleanup at 95 and boolean-settlement repair at 96. Upstream migration 86 (main 105) now guards the index with `json_valid`. Upstream 92 (main 111) repairs databases that ran the unguarded version. Keep those IDs in the regression test. For assembly, map upstream 137–182 to main 159–204 after the published cascade index. Use the relocated IDs for long-running migration warnings, including 161 for the turn item indexes, 171 for inline widget output, 175 for run updates, 183 for timeline history, 185 for CJK message search, 187 for provider turn usage, 190 for turn planning and 203 for escape search text. The service preflight deadline threshold uses main ID 161 for upstream 139. The migration prefetch checks use main IDs 161, 171 and 175 for upstream 139, 149 and 153.

Read-only preflight validates the matching upstream or fork ledger before opening a writer and rejects unknown newer migrations. Startup reports progress while applying pending migrations. The frozen historical prompt helper uses Effect's Digest service while preserving its SHA-256 output. No published fork SQL body changes. Verify fresh databases, upgrades from main 185, 195, 199 and 203, relocation through upstream 182, previews, rollback and repeated startup. `seedUpstreamLedger` prepares actual upstream schemas and ledgers for those controls. The npm launcher reads canonical IDs from the migration registry, since historical source filenames do not represent the published fork ledger.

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

- A linked Git worktree defaults development state to its own ignored `<worktree>/.t3/userdata`, even when the parent environment exports `T3CODE_HOME`. An explicit `--home-dir` overrides the default. The runner treats an explicit live `~/.t3` home as unset when choosing backend state and the Electron profile. The main checkout retains the implicit `~/.t3/dev` default, and submodules are not treated as linked worktrees.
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

Metro excludes the worktree's `.t3` directory itself and its descendants with either path separator. The watcher must not enter runtime state, where atomic cache writes can remove a file between discovery and watch registration. Windows native preparation runs before the test backend and Metro start so their watchers cannot hold dependency directories open during installation.

Primary files:

- `.agents/skills/test-t3-mobile/SKILL.md`
- `.agents/skills/test-t3-mobile/scripts/pair-client.sh`
- `.agents/skills/worktrees/SKILL.md`
- `scripts/mobile-native-client.ts`
- `scripts/worktree-runtime-slot.ts`
- `scripts/worktree-android-build.ts`
- `scripts/worktree-android-dependencies.ts`
- `scripts/worktree-android-avd.ts`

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

[PR #54381](https://github.com/pingdotgg/t3code/pull/54381) replaces closed [#36709](https://github.com/pingdotgg/t3code/pull/36709). The editable branch tracks `origin/fix/ssh-device-host-commands-v2`. Preserve the existing npm startup fix and any incoming maintainer commits. This transport requires a POSIX shell and a compatible Node and npm installation on the non-interactive path. A nonzero process exit propagates as a failure, although PowerShell can map the specific code to 1. Both forwarding watchdogs derive their timeout from the same heartbeat interval and missed-heartbeat count. The Windows shell exits on EOF or silence without signaling its login shell. Live Windows sshd cleanup after a silent disconnect still needs verification.

The historical `fix/ssh-device-host-commands` source for closed, unmerged [PR #18172](https://github.com/pingdotgg/t3code/pull/18172) remains only on origin at `c616c4f0454375f8ab9a67049b6263db2157ec8c`, preserving its maintainer history and attribution. Its local branch, branch configuration, named backup refs and obsolete protection entry/installer seed were removed on both hosts. Do not recreate it as a local input or alter the origin branch or closed PR. Historical [native acceptance requirements](https://github.com/pingdotgg/t3code/pull/18172#issuecomment-6259889788) are not proof of the replacement.

SSH hub startup uses upstream's token-required mode and forwards the announced token to hub operations and the proxy. Known npm startup failures receive bounded, actionable guidance during probe, hub start, and agent start. The diagnostic keeps remote paths in the underlying error. SSH exit and timeout warnings log stream lengths and omit raw command output, arguments and identity-file paths. Upstream's SSH exit-255 handling still takes precedence. Diagnostics tests enable devices and agent access through upstream’s shared settings service. The maintainer deferred the open hub-stop review to separate lifecycle work. Its ownership check and hub record handling match upstream.

SSH bootstrap and device commands send their shell scripts through stdin to `sh -s`, so a Windows PowerShell login shell cannot reinterpret POSIX quoting, variables, or the Node version check. Command input is supplied inside that script with `printf %b`, escaping backslashes, carriage returns, and NUL bytes so quotes, line breaks, CRLF, NUL, and the absence of a trailing newline arrive byte-for-byte. Bootstrap and ordinary commands share the Node version check. It reads from `/dev/null` so a shim cannot consume the script. The stdin transport wraps the generated Node script, and the same SSH request retains `keepErrorOutputTail`. Optional command input is encoded inside the script instead of replacing that request stdin. Local SSH fixtures use the upstream `HostProcess.Platform` service; generated scripts still use the remote Node process. Main preserves upstream hub operations and host-local command cwd while transporting the command over stdin. Its fixture runs the transport with inherited PATH and its own HOME and keeps failure-tail assertions separate from native shell dispatch. The Windows test adapter runs the production shell command without correcting its exit status. npm fixtures resolve package files independently of version-manager shims.

Windows and macOS SSH emulators default to `-gpu host` before user flags, so explicit GPU selections take precedence. Local device hosts can use Android Platform-Tools alone. SSH bootstrap still requires the full Android SDK. SSH device hosts use one npm invocation path for connection probes and pinned tool installation. Windows allows up to 10 seconds for each candidate check within a shared 30-second search deadline. Empty or malformed npm versions disqualify that candidate. Installation retains its 600-second timeout. Windows skips candidate-local package read, parse, engine-metadata, and bundled-semver failures and continues discovery. It checks adjacent npm before PATH candidates, validates npm's declared Node requirement with its bundled semver, preserves compatible sibling runtimes, and runs `npm-cli.js` through the selected executable. An unsupported sibling does not exclude a compatible bootstrap Node. The normalized PATH begins with the selected Node directory so npm's lifecycle children use the same runtime. Paths and arguments containing spaces remain intact. Non-interactive POSIX setup appends fallback tool directories so an existing Node/npm pair keeps priority. Both paths restore fallback-directory precedence if the selected Node is missing or older than 22.12, then apply the configured SDK and JVM paths so their tools keep priority. Git for Windows shells use `cygpath -u` for drive-letter PATH entries and leave the native home variables intact for Node. Unsupported-runtime errors include the detected version and executable path. Missing npm, launch failures, signals, and nonzero process exits retain distinct diagnostics, with a bounded stdout fallback when stderr is empty.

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

On Windows the hub and agent start outside the SSH process tree. The bootstrap relays the result once, preserving the hub token and the daemon’s separate credentials. Probe and stop use the direct path. The detached worker handles startup only. The forwarding connection owns the heartbeat watchdog. Both paths use the command transport’s Node and npm discovery, SDK checks and diagnostics. The npm fixture runs the generated worker in its isolated test home, and s’s SDK filenames.

## Project Usage Breakdown (externally owned)

**Worktree branch:** `t3/project-usage-breakdown`

[PR #29931](https://github.com/pingdotgg/t3code/pull/29931) is open and **externally owned / pull-only**. The published source is `saphid/t3code:t3/project-usage-breakdown` at `594090e8481`, based on upstream `797fc4471c1`. The protected local ref tracks `upstream/pr-29931` without a checkout. Its ownership records are in the Git common directory under `maintainer-protection/branches/t3--project-usage-breakdown/`.

Usage offers Project beside Model and Day on web and desktop. On mobile, Model and Project share a selector below the upstream token and cost categories. The Model view retains provider icons and spoken totals. The shared provider filter removes hidden providers from project totals, buckets and sources on web and mobile. Usage limits remain independent. All clients support Cost and Tokens, including legacy Grok usage. Attribution follows T3 sessions and their recovered history. Ambiguous or unattributed activity remains in No project. The rows reconcile with usage totals and respect the selected environments, period, models, and upstream's usage permissions. Costs remain API-equivalent estimates. Project attribution leaves cache savings partial or unavailable when cached input pricing is incomplete.

Apply the published delta against the merge commit’s upstream parent. Preserve the current Usage access guidance for Antigravity and the project attribution explanation. On main, canonicalize Pi session directories before matching transcript paths to project rows. Retain the archived Codex transcript roots and the shared output and reasoning token split when grouping costs by project. The concurrent project lookup retains upstream’s provisional pricing decision. Only reuse a persisted summary with project totals when the upstream fingerprint matches, including the incremental scan journal. Exercise attribution and temporary project lookup failures through the in-memory SQLite projection tables.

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

Archiving, restoring, or deleting a thread cascades through eligible same-project provider-native and app-owned subagents, including subagents of embedded side chats. Ordinary forks stay independent. Restore preserves independent archives and later choices. The walk stops at a child moved to another project and observes the caller's runtime and interaction mode limits. Archive and restore report incomplete child work after trying healthy siblings. Web, desktop and mobile keep the parent’s committed result when child updates fail and offer Retry with the original command ID and limits. Optimistic archive and deletion can hide the row before acknowledgment. An interrupted initial request rolls back that preview. Retry uses the committed parent sequence without a second optimistic change. A successful walk records completion under the source lock before returning, including deliberate skips. A later archive, restore or deletion cancels older cascades, including exhausted ones, for threads it actually changes. If a restore skips an over-limit side chat, that chat stays archived and its unfinished job can still run when eligible. Archive queues provider detach and terminal cleanup before the child job. The worker checks for durable completion before it tries to settle a cascade under its lease. If the parent archives again, a later permitted restore recognizes the earlier generated receipt from the same parent and reopens the chat and its eligible children. Both mobile clients collect pending bulk archives in one dialog so a concurrent result cannot replace another thread’s retry. Web and Expo resolve Retry through upstream’s message APIs. Expo queues concurrent Android retry dialogs and resolves grouped warnings using the current locale. A superseding action retires the affected mobile retry without hiding unrelated failures in a mixed selection. Native prompts already shown on iOS or Nitro remain until dismissal, but their stale actions cannot retry the old request. Web and desktop dismiss superseded warnings after a committed Undo or successful deletion of the matching parent. Restart gives exhausted cascades another bounded set of attempts. An unused-only close leaves descendants alone when the target has been used or deleted, and lets an already committed side-chat cascade finish.

Upstream [#45963](https://github.com/pingdotgg/t3code/pull/45963) owns ordinary deletion. A retry checks for an accepted delete under the parent lock before reading descendants, so a failed read cannot invalidate a committed result. Pending archives may include new children. A completed archive leaves later children alone. Deletion discovers each generation under its parent's lock and keeps the locks through the transaction. The parent-lineage index includes archived and deleted threads. Deleted intermediates remain in lineage discovery but receive no second deletion or effect cancellation. Discovery checks project membership and mode limits under each lock before listing descendants. A moved embedded side chat follows its parent, but the cascade stops before that side chat’s descendants. Native child creation takes the same immediate parent lock and drops new offers after parent deletion. The ordered provider stream remembers refused thread IDs so a later run-owned update cannot restore routing or write child state. If the provider announced the task on its parent first, the task can still finish. The parent node, subagent, timeline and background task snapshots lose the refused child links. Pending tasks stay visible alongside healthy siblings. Claude announces members before offering their threads. Later coordinator updates clear refused member links without losing results. The initial enrollment snapshot is unchanged. Child creation is a control event outside the SQL snapshot batch. The deletion and creation paths take thread locks before entering the writer. Deletion has no separate cascade job. s’s `177_ProviderAutoUpdateReleases.ts`. On main the receipt column is published at 125 and the parent index at 156. The failed cascade index is already published at 158.

Archive and restore use the same committed requests for the command reply and worker recovery. They recheck the embedding project and preserve the original command sequence through nested side chats. Locked side chats respect the caller's limits before mutation. Every inline archive or restore records a generated receipt in the parent transaction, even if the chat has no eligible subagents. Receipts survive outbox and event pruning. When a parent archives again before restore finishes, a descendant still archived by that same parent can be restored. An independent side-chat archive stays separate. Delivery checks for intervening inline changes even when there were no children in the project to receive a job. A busy child can retry without consuming its derived command ID. Failed child discovery and failed reads of the parent, side chat or earlier archive owner during restore planning leave the command ID available. If a replay cannot read the outbox or embedded receipt after acceptance, the error preserves the committed sequence. Outbox and generated receipt collisions roll back the transaction. Replays of generated receipts must match their original operation. Checkpoint capture and provider reconciliation require accepted receipts for the same thread and command type. Recovery uses the partial index for failed cascades created by the standalone receipt migration. MCP reports the committed parent sequence and pending subagent updates. A fresh archive counts once even if delivery is pending. Housekeeping workers run cascades through the shared per-thread queue. The managed runtime ceiling narrows a supplied caller limit. Owner housekeeping without a caller limit stays unrestricted. Replay distinguishes an unverifiable result from pending delivery and recognizes an accepted unused-only close before checking usage again. If all 33 derived IDs are occupied after commit, that child remains pending. Pending errors send the committed sequence and fixed recovery guidance without the raw cause. Creation-time inheritance and provider approval ordering are outside this contribution.

## Subagent creation lifecycle (Currently Inactive)

**Worktree branch:** `none`

Retired at the user's request after replacement [PR #36670](https://github.com/pingdotgg/t3code/pull/36670) closed unmerged. Upstream could not reproduce the bug on current main with the real Codex provider, and our fixture-based evidence did not establish a reachable real sequence. No active worktree, local source branch, protected ownership record or assembly input remains for this customization. Unattended updates must not restore or integrate it without a new user request.

Recovery sources remain on origin: `fix/subagent-creation-lifecycle` at `c5e91fb122924fd9b2b29cc5d53a02be003435d6` for closed, unmerged [PR #20074](https://github.com/pingdotgg/t3code/pull/20074), and `fix/subagent-lifecycle-inheritance` at `91555bd53d04c731b7c8fc4b52389ca03312202b` for #36670.

## Archive Settings UX

**Worktree branch:** `feat/archive-settings-ux`

Web Archive project and machine names use the Settings text direction rules for mixed scripts. Archive retains upstream's native refresh wrapper, settlement behavior and web announcements alongside scoped action reservations and permanent draft cleanup. Bulk failures use localized action errors on mobile. Web deletion of live threads can proceed while the session stops. Archive skips that stop and rechecks eligibility after the worktree prompt. Web and Expo bind snapshot receipts and pending actions to the selected environment and `eventLogId`. Restore and delete reject stale selections after recovery, and web checks the log before opening a worktree prompt. Title regeneration uses the shared regenerateTitle command. Nitro uses the shared archive snapshot for Retry. Keep the environmentShell import for live row filtering when removing the duplicate snapshot factory.

The native grouped Archive list uses upstream's cross-platform scroll wrapper and shared AppBar refresh menu. Successful permanent parent deletion also discards its side-chat drafts. Archive resolves family support when the confirmed operation executes, so capabilities arriving while confirmation is open are respected. Archive retains its Settings layout, standalone search, tag-filtered snapshots and scoped action reservations.

The current Settings layouts use the shared worktree cleanup flow and keep Archive search, sorting and project grouping. On Android, the shared dialog queue keeps separate project retries available. On mobile a project restore groups incomplete child updates in the same Retry dialog as a bulk archive. Ordinary failures share that message without joining the retry. Single actions retain their own alerts. Archive uses the shared tooltip for row and project actions. Web retains upstream Settings scopes and both Archive views use the shared relative-time formatters. Permanent deletion clears retained panels and previews, and unarchive invalidates stale Archive Undo. Native Archive confirms its actions, and Undo for an offline Settle can restore a queued snooze. Archive reservations use collision-safe keys and scoped thread identities. The Archive controls, dialogs, and action results use the shared translation catalogs, including Polish.

Both clients run explicitly selected side-chat actions before their parents and reserve affected side chats under the same scoped keys. The archive uses one side-chat lookup per operation. Successful deletion clears the affected drafts and upload references. Confirmation and outcome text use the standard localization catalogs and disclose the cascade. Successful receipts suppress stale rows until Archive reaches the commit sequence. Before dispatch, a held Delete checks the latest complete Archive snapshot and authoritative live shell so a conversation restored elsewhere stays active.

The Archive panel follows the shared Settings sections, cards and rows. Native Archive uses the shared Settings row layout in virtualized project sections, retaining swipe actions, long-press menus and header controls.

Expected behavior:

- Archived conversations are grouped by project, and each project group is collapsed by default.
- In global Settings scope, the Archive panel fetches archived thread snapshots from all configured environments, not only environments that currently have active projects, so archived-only workspaces remain visible, while active rows returned in those snapshots remain excluded from archive content and empty-state counts. Partial environment failures remain visible above successfully loaded project groups with their error and a keyboard- and screen-reader-accessible retry action. A total failure does not also render a misleading empty archive state, while a search miss over successfully loaded archives still shows the no-match state beside a partial-failure alert, and retry reloads every configured environment. Web environment, project, and checkout Settings scopes narrow fetched environments and filter both archived project shells and threads before grouping, empty-state counts, search, and bulk actions.
- Web project headers show environment labels whenever multiple environments are configured and keep a sole remote environment labeled, while a sole primary environment remains implicit. Their `ProjectFavicon` receives the complete archived snapshot project record with environment identity through its `project` prop, so the saved title, icon override, favicon path, and workspace root stay together and configured emoji or Lucide icons and automatic fallback icons match current upstream project lists. Native project sections render the snapshot favicon or configured project icon and pair visible environment labels with the environment's machine-kind glyph. Native header controls can filter the archive to all environments or one configured environment, and both those environment options and the project headers take their machine-kind symbol from upstream's shared `useEnvironmentSymbol` hook. Upstream's compact iOS mail-search toolbar (used at iPhone widths) drops menu item icons, so the icons show only where the regular header menu renders; the branch deliberately leaves upstream `AppBar` unchanged. The Archive screen keeps its own `AppBar` menu combining archive search, environment, sort, and refresh controls. Upstream's `useSettingsEnvironmentMenu` supplies the broader Settings filter, so Archive retains its archive-specific environment selection.
- Native Settings retains upstream's concern-based section order and workspace/split navigation. `SettingsRouteScreen.tsx` exposes `Archive` in the final unheaded section after Maintenance, Labs and About, and Settings search indexes its archive/restore terms. `Connections` shows `Environments` and adds account controls when T3 Connect is configured. `apps/mobile/src/Stack.tsx` registers the customized Archive through the v5 native-navigation screen builder in the header-owning settings content stack and retains the legacy `SettingsWaitlist` alias to `SettingsAuth` in the outer auth stack.
- Web Settings search opens Archive and focuses its search field for keyboard and pointer selection. Clearing the target hash or canceling a pending route load keeps focus when the Archive panel stays mounted. Project groups use the upstream chunked rendering and keyboard menu handling.
- Native `apps/mobile/src/features/archive/ArchivedThreadsScreen.tsx` uses upstream `AppBar`, `SettingsScreenContent`, a non-collapsable root, and `LegendList`. `AppBar` and `SettingsScreenContent` supply the settings frame. The Archive screen mounts the non-collapsable root, list, pull-to-refresh control, and Android header refresh action. The customization retains inline archive search, environment filtering, all four Archived/Created sort choices in the shared header menu, and inline project sort controls without remounting the list during search.
- Native initial loading and action busy states use upstream `AppActivityIndicator`; Android uses its MD3 implementation and iOS keeps the native indicator.
- The upstream search controls filter archived thread titles across all projects using shared case and Latin accent folding. Matching stays literal so query syntax cannot widen a bulk deletion. Each matching term must occur in the folded title without fuzzy subsequence matching, because matching-scoped bulk actions act on exactly those results. Multi-word searches match any term, rank exact phrase matches first, rank titles matching every term ahead of partial term matches, and rank partial matches by distinct matched-token count before the earliest token position. Phrase and all-token scores remain bounded within their relevance tiers so a long-title position penalty cannot demote a stronger match below a weaker tier. Search auto-opens matching project groups while active. Native incremental search updates the existing list without remounting it for every keystroke, preserving scroll position and transient row state.
- Expanded project groups expose `Archived` and `Created` sort controls; selecting either toggles ascending/descending order for the conversations inside each group, with `Archived` descending as the default.
- Native project-section ordering follows the selected archive sort field and direction. Archived snapshots carry V2 thread shells whose timestamps are decoded `DateTime` values, so both surfaces present them through upstream's `presentThreadShell` (directly on web, through `scopeThreadShell` on native) and sort and display the resulting ISO strings without an invalid-timestamp fallback.
- Native Archive rows forward upstream's `ThreadSwipeAccessibility` actions to both the long-press `Menu` and the row inside it, because iOS exposes the menu to VoiceOver instead of the row. Both carry one label with the title, environment, branch and ages. Read-only, reserved and busy rows offer no such actions.
- Native read-only rows retain their rounded layout without swipe or long-press actions, and project action menus are disabled. The Archive route checks each target environment's task permission before row or project confirmation. Its action executor checks that permission again before dispatch and preserves the failed result and suppressed-alert failure message for bulk summaries. Native row and bulk actions share collision-safe per-thread reservations and action-executor identity keys, reserve bulk targets before confirmation, expose busy state only after confirmation, disable overlapping swipe/menu controls while reserved, and distinguish rows skipped because the same thread action is already in progress from commands that actually fail. In `apps/mobile/src/features/home/useThreadListActions.ts`, reservation keys remain JSON tuples while lifecycle dismissal uses `scopedThreadKey` to match the identity registered by both live rows and `ArchivedThreadsScreen.tsx`. This keeps exit animations ahead of mutations without weakening action deduplication.
- Web row and project actions in `apps/web/src/components/settings/ArchivedThreadsPanel.tsx` dispatch the `threadEnvironment.unarchive` and `threadEnvironment.delete` commands through upstream `useOrchestrationCommand`, so the Archive panel owns archived-snapshot refresh timing without extending the shared `useThreadActions` interface. Row and project restores recheck task permission before invalidating the affected thread's Archive Undo and dispatch using its scoped thread identity, leaving other action kinds and environments untouched. Cancelled project restores and restores denied after permission is revoked retain Undo. Archive row and project controls subscribe to each target environment's task permission; retained callbacks and project actions recheck that grant before opening confirmations. Read-only connections can still browse, search, and sort. Successful row actions refresh the affected environment immediately. Project actions reserve collision-safe per-thread locks before confirmation, expose busy state only for threads owned by actions that have started after confirmation, disable overlapping controls while mutations run, give explicit feedback for rejected duplicates, and refresh the affected environment once after the bulk attempt instead of between concurrent mutations. Successful raw deletes use the same `permanentlyDiscardComposerDraft` operation as live-thread deletion, releasing image and file/video uploads before clearing every draft reference, and clear the thread's persisted terminal UI state and saved preview sessions, without coupling Archive actions to the rest of the live-thread delete lifecycle.
- Web and native rows use their shared Settings typography and spacing. Titles wrap, and labeled relative Archived/Created ages remain visible below them. Web row actions stay visible beside the content and stack at narrow widths; native retains swipe actions and the standard long-press context menu. The web panel refreshes ages once a minute because they never show seconds. Native rows retain the upstream grouped-card surface and pass it explicitly to the shared `ThreadSwipeable`.
- Archived conversations can be deleted directly from the Archive panel without unarchiving first. Web delete actions respect the shared `confirmThreadDelete` client setting, while native keeps its standard guarded delete flow through the shared themed `Dialog`.
- Restoring an archived thread that has since been deleted fails instead of succeeding. This is upstream V2 behavior: `dispatchThreadMutation` in `apps/server/src/orchestration-v2/Orchestrator.ts` rejects every thread mutation on a deleted thread after command receipts are checked, so the branch carries no server changes.
- Archived-row context-menu action IDs and presentation metadata come from shared Archive settings logic. Unarchive uses the archive-restore icon, Delete uses the trash icon and destructive styling, and `separatorBefore` distinguishes permanent deletion from restoration in both the web fallback and Electron native menu.
- The web project menu focuses its trigger without scrolling before opening so the fallback menu can report its expanded state even when Safari leaves focus elsewhere.
- Project group context menus expose `unarchive all` and `delete all` actions. While search is active, those bulk actions apply to the visible matching archived conversations and use matching-specific menu labels; otherwise they apply to all archived conversations in the project. Delete confirmations respect `confirmThreadDelete` on web and remain explicitly guarded on native; unarchive bulk actions remain guarded on both surfaces, and partial failures surface as not-fully-completed feedback instead of implying every archived thread failed.
- Web single and project delete confirmations use the shared themed dialog's destructive variant, while project unarchive confirmations keep the default variant.
- Shared archive search ranking, timestamps, sort state, and action locks live in `packages/client-runtime/src/state/archivedThreadList.ts`. Platform-specific grouping and project bulk-action concurrency remain in `apps/web/src/components/settings/ArchiveSettings.logic.ts` on web and `apps/mobile/src/features/archive/archivedThreadList.ts` on native so Archive behavior stays covered without growing the React components. Web project groups retain the complete archived-snapshot project shell plus environment identity so the customized header can read shell metadata directly without a reduced field projection. Project groups expose and reuse collision-safe keys so project ids containing separator characters do not collapse expansion state or React row identity. Bulk actions stop scheduling new work after thrown failures, wait for active workers to settle, preserve the completed success/failure/skipped outcome counts, show incomplete-operation feedback, and surface the underlying exception messages instead of only a generic aggregate error. The Archive surfaces refresh only the affected environment after bulk unarchive/delete attempts, even when the action runner throws. Native bulk actions suppress per-row alerts but collect each command failure message through the action executor's `onFailure` option and append the distinct messages to the aggregate summary.
- The user guide documents Archive as a reversible thread-lifecycle action, covers the web, desktop, and mobile controls and safeguards, and explains that search scopes project bulk actions to visible matches. The guide states that Unarchive returns a thread to the live list with its pre-archive settled, snoozed, or pinned state; because snooze placement is derived from the current time, a snooze that ended while archived does not resume. The guide and internal glossary distinguish settled threads, which remain live in the thread list's `Settled` section and return to the active list when un-settled or new work begins, from archived threads, which leave the thread list for Archive until restored or deleted. The glossary also distinguishes Archive from permanent deletion, and the documentation index links the guide.

Primary files:

- `apps/web/src/components/settings/ArchivedThreadsPanel.tsx`
- `apps/web/src/components/settings/ArchiveSettings.logic.ts`
- `apps/web/src/components/settings/ArchiveSettings.logic.test.ts`
- `apps/web/src/components/settings/SettingsPanels.tsx`
- `apps/web/src/lib/composerDraftUploads.ts`
- `apps/web/src/lib/composerDraftUploads.store.test.ts`
- `apps/mobile/src/features/archive/ArchivedThreadsRouteScreen.tsx`
- `apps/mobile/src/features/archive/ArchivedThreadsScreen.tsx`
- `apps/mobile/src/features/archive/archivedThreadList.ts`
- `apps/mobile/src/features/home/useThreadListActions.ts`
- `docs/user/archive.md`
- `docs/internals/00_glossary.md`
- `docs/user/README.md`

Archive lists retain their current standalone presentation. Descendant lifecycle propagation is a backend concern; no obsolete parent-child list filtering is restored.

Settings search and all Settings scopes reach the dedicated Archive component. Keep that extracted component as the sole web Archive list when cold-storage integration changes upstream SettingsPanels; its reservations own refresh and Undo timing through the complete server command.

Shared lifecycle fixtures expose permanent draft discard and archive-image cleanup through one mock, so one setup cannot replace the other.

Nitro uses the shared snapshot API with its live environment shell. Its snapshot source stays in thread state so successful mutations refresh the same archive the screen displays.

## Conversation Data Savings

**Worktree branch:** `feat/conversation-data-savings`

Upstream owns the SQLite writer worker, reader pool, graceful close and writer backstop. Archive WAL inspection, PASSIVE checkpointing and BUSY deferral run in that worker; the earlier main-writer checkpoint-admission override is superseded. Restoring an older cold bundle derives missing message search text through upstream readableSearchText, preserving existing text and newer hot rows. Ordinary messages bypass citation JSON decoding. Upstream turn-item count triggers remain authoritative.

Cold storage retains upstream pending-question cache safeguards and query persistence. Mobile cache writes retain upstream removal ordering and invalidation. Snapshot fixtures share the runtime-driven availability predicate while preserving socket-first delivery. The main connection cache uses IndexedDB version 8 to add the query store to installed version-7 profiles.

Upstream run-count reads take a cold-storage lease. Restoring older bundles reconstructs missing inline-output flags and uses upstream's archive membership column. Older frozen link prompts refresh once under upstream's completed-run rule. A refreshed manifest records the rule it used, so later reads can use the cold snapshot directly.

Archived conversations move out of the active database (`userdata/statev2.sqlite`) into gzip chunks in `userdata/archivev2.sqlite`, and come back whenever something reads or changes them. `apps/server/src/orchestration-v2/ThreadColdStorage.ts` owns every transition and runs each one under the thread's `ThreadCommandExecutor` lock, so it is serialized with command dispatch for that thread.

Pre-cold-storage binaries cannot read histories already moved into `archivev2.sqlite`. Unarchive needed conversations with a cold-capable version before downgrading; `docs/user/background-service.md` says so. The pre-V2 branch stored V1 bundles in `archive.sqlite`; this code never opens that file, and no recovery path exists for those bundles.

- What moves: the thread's run, attempt, node, provider-turn, runtime-request, message, plan, turn-item, turn-item-position, checkpoint and context-handoff projection rows; its event stream (including copied V1 events) except the `thread.*` lifecycle events and the newest event; the V1 rows of a migrated conversation that V2 no longer reads once its transcript is imported (messages and legacy command receipts); and its attachment files, including pages published by the `html_render` tool and captured MCP App documents. Provider logs and their numeric rotations are deleted, never stored; upstream's `terminal.cleanup` already deletes terminal history on archive.
- What stays hot: the thread shell row, its retained `thread.*` events. Upstream pruning may remove old lifecycle events and receipts, and replay boundaries then require authoritative snapshots, the newest event of the stream (so later events keep a unique `stream_version`), V2 command receipts, the V1 thread, pull-request and session rows (shell import and repair, and the settings migration, read them), provider sessions and bindings, subagent links and context transfers.
- V1 rows: upstream `063_DropUnusedV1Projections` removes activities, plans, turns and approvals before runtime. Old bundle chunks for exactly those four tables are decoded for integrity before obsolete rows are discarded; other unknown tables and corrupt obsolete rows still fail restoration and preserve the bundle. `apps/server/src/orchestration-v2/legacy/LegacyV1ThreadTables.ts` lists the moved V1 tables beside the importer, and the cold move runs the importer's transcript hydration first, so an archived pre-V2 conversation leaves `statev2.sqlite` like any other. Upstream removed `V1ImportBoundary.test.ts`; main preserves that deletion.
- Archived shells derive activity fields (latest run, latest user message, latest user-authored message, item counts, status) from child rows. Frozen summaries also retain `latestRunBackgroundWake`, so cold conversations preserve the upstream background-wake status without restoring history. Before moving rows, the service freezes the computed shell into `thread_archive_manifests.shell_json`, and `ProjectionStore.readShellSnapshot`/`getThreadShell` overlay those derived fields for cold threads. `storageCleanup.ts` therefore keeps the same inactivity clock for archived worktrees, and the Archive list keeps its rows unchanged.
- Eligibility: a thread stays hot (`kept-hot`) while it has a non-terminal run, while a fork reads from it (an undeleted fork, or a deleted fork not yet purged, through any chain of forks), or while it is a subagent child of a live parent (result recovery reads its runs). The final `moving` transaction rechecks runs and references, so a run or fork that appeared while the bundle was written keeps the thread hot.
- Leases: `withHot(threadId, use)` runs a read or command against hot rows and holds an in-memory lease while it runs. A hot thread takes its lease without the thread lock; a cold thread, a move in progress, or an unarchive goes through the lock, so it waits for any move and restores first. A move or purge starts only when no lease is held (otherwise its effect requeues itself after `RECOLD_DELAY_MS`) and reserves the thread against new leases while it runs; both checks are synchronous steps, so a lease and a move or purge never overlap. Nested leases on a hot thread never take the lock. Force stop restores cold histories before acquiring the thread lock and retains its lease through settlement and bounded provider release, so moved run rows cannot falsely report that the target was superseded.
- Housekeeping workers handle cold archive and storage purge alongside lifecycle cascades.
- Archive: the `thread.archive` handler in `Orchestrator.ts` queues a durable `thread.cold-archive` effect after the provider detaches and `terminal.cleanup`. The subagent cascade runs after cold storage so a retry cannot stall that thread’s archive. The lifecycle tests drain both cleanup jobs before claiming the cascade and check the storage purge effect when deletion cancels a delayed archive. The effect hydrates any pending V1 transcript first and writes the complete bundle in commits of about 2 MB. A main-only transaction then rechecks eligibility and marks the manifest `moving`, which hands the thread's reads and shell overlay to the bundle; the hot rows go afterwards in commits of at most 500 rows, then its attachment files and provider logs, and only then is it marked `cold`, so an interrupted cleanup resumes from `moving`. Attached WAL databases do not commit atomically together, so the bundle is always complete before rows go. Bundle chunks are deleted in short commits too, each counting its deleted rows inside the same transaction, header last. Every archive and purge starts on a fresh event-loop turn and yields between commits, so convergence of a large archive never holds the loop for one whole conversation.
- Restore: `ThreadManagementService` runs reads (snapshots, paged history, records with fields, the WebSocket thread subscription's snapshot or replay through `withThreadReadable`) and dispatched commands (one lease per thread the command reads) inside `withHot`. A restore first checks the bundle header and version, failing the read and keeping the manifest when the bundle is missing or newer. It marks the manifest `moving` (so an interrupted restore is finished as a move by startup reconcile), writes attachment files outside any transaction, then inserts rows one page of chunks per commit with `INSERT OR IGNORE` against the current columns (newer hot rows win, older bundles survive compatible migrations), and in a final commit marks the manifest `restored` and queues a delayed re-cold effect (`RECOLD_DELAY_MS`, two minutes). Readers keep waiting until that commit. Clients therefore never see a cold thread as missing, and the client's not-found parking and retry backoff need no cold-storage handling.
- Attachments: `AssetAccess` asks `ensureAttachmentHot` before signing or serving an attachment; when the file is missing it finds the bundle chunk by file name (indexed `kind`) and restores that conversation. A file a concurrent move removes right after that check gets one more restore before the request counts as not found. Inline tool-output image signing and serving also take a `withHot` lease around the stored turn-item read, so screenshots remain available after archive and after a re-cold between signing and serving. `server.ts` merges `ThreadColdStorage.layerWithReconcile` into the runtime for this, so routes resolve the live service.
- Unarchive: dispatching `thread.unarchive` restores the thread and cancels any queued re-cold so later effects for the active thread are not held behind it. After the command, failed or not, `scheduleArchive` queues a cold-archive effect off the command's path: it drops the bundle (in short commits) and manifest of the unarchived thread, or moves a still-archived thread back. Free pages are reclaimed by that effect's compaction, not on the unarchive path. Deletion skips restore entirely, and shell-only record reads (`getThreadRecords(id, [])`) never restore.
- Delete: `planThreadDeletion` (shared by `thread.delete` and project removal, including the CLI) ends with a `thread.storage-purge` effect. While a fork still reads the deleted thread (checked after the purge reserves the thread) the purge waits; the fork's own purge queues the source's purge again, and startup reconcile retries it. A fork's purge also queues a cold-archive for an archived source it kept hot. Otherwise it removes attachment files listed in the bundle and the messages, provider logs, the cold bundle, the moved tables (including the V1 rows), provider threads, bindings, subagent links, launch workflows and `provider_session_runtime` rows, and provider sessions with no binding left whose owner is this thread or already purged, rediscovered on every attempt so an interrupted purge cannot strand one. It keeps the deleted shell row, its `thread.*` events, V2 command receipts and outbox rows, which `storageCleanup.ts` worktree-on-delete cleanup and projection replay depend on.
- Startup: building `ThreadColdStorage.layerWithReconcile` starts `reconcile`, parked until activation (`forkParked`), so it always runs against the live service; startup code outside the orchestration layer would resolve the keep-hot default instead. It queues cold-archive effects for archived threads without a manifest, left `restored`, stopped `moving`, or `kept-hot` (the blocker may be gone), and for unarchived threads that still have a manifest; and purges for deleted threads not yet `purged`. It skips threads with unsettled lifecycle effects and uses one identity per startup, so work whose earlier effect failed for good runs again. Upgraded databases converge without migration-time queueing.
- Compaction never runs a full `VACUUM` on the server connection; that rewrites the whole file synchronously. Lifecycle cleanup shares the paced incremental vacuum loop with periodic main database cleanup. Each schema starts with its own free-page budget. Oversized WALs pause reclamation. Compaction runs outside the thread execution queue. When paused with pages left, the archive worker retries independently every minute while lifecycle work is idle, even if main cleanup failed or is still running. This needs `auto_vacuum = INCREMENTAL`, which SQLite only changes through a full rewrite, so the branch preserves upstream's empty-database guard and sets it where a rewrite already happens or the file is new: `persistence/Sqlite.ts` sets it before creating a fresh database, and upstream's `initializeV2Database.ts` makes the one-time V1 to V2 copy with `VACUUM INTO` in a worker thread, so the copy is compacted, incremental, and off the event loop. The branch only sets `auto_vacuum = INCREMENTAL` on NONE-mode sources inside that worker, because changing an already-enabled mode writes the read-only source and fails the copy. A database already on V2 in `NONE` mode is never converted: freed pages are reused but the file does not shrink. Upstream sets main-database `synchronous = NORMAL`; archive storage retains its default FULL synchronization. The shared checkpoint worker includes attached archive WALs, refreshes late-enabled WAL state, and defers only SQLite BUSY primary and extended categories until its next existing check. Other schema-refresh errors retain the writer fallback. Checkpoints retain their thresholds, idle handling and shutdown ownership.
- Standalone migration `182_ThreadStorageLifecycle` follows upstream `181_RefreshEscapeSearchText` and creates `thread_archive_manifests`. The bundle tables live in `archivev2.sqlite` and are created by the service. Previously published fork databases retain their existing schema and IDs.
- `apps/server/scripts/t3-sqlite-state.ts` derives both database paths from the shared server configuration and accepts `--database archive` for bundle queries. Archive and restore behavior should use application commands rather than direct bundle writes.
- `ThreadColdStorage` is a `Context.Reference` whose default keeps everything hot; `server.ts` provides `ThreadColdStorage.layerWithReconcile` next to `ResourceCleanupService.layer` and merges it into the runtime, so thread management, the effect executor and asset routes resolve the live service. `ThreadColdStorage.layer` is the service without startup reconciliation, for tests. `docs/internals/overview.md` ("Archived conversation storage") records the cross-component constraints.

Transcript export uses the leased `getThreadSnapshot` before building upstream's complete transcript, retaining UTF-8 header/row accounting and the typed size-limit error. Each lazy search-stream pull takes its own read lease. `CommandOutputHub` restores only its initial persisted lookup; consuming the output stream holds no storage lease. Upstream `DatabaseStorage` owns periodic main-database reclamation, while lifecycle compaction also reclaims the archive after due work drains; broader ownership consolidation remains deferred.

`McpAppRequests.resolveApp` reads the raw stored item through `ThreadManagementService.withThreadReadable`, preserving its captured app reference while restoring a cold conversation and leasing the lookup. Model-context updates can therefore resolve a cold app without starting or requiring a provider session. Cold-storage coverage verifies restoration and persisted model context with the session service unavailable.

MCP App model-context rows stay hot during archive and are removed by permanent storage purge with a thread-scoped predicate, alongside the other purge-only rows. The purge test verifies that archive retains the context and deletion removes it.

Known limits: commands that bypass `ThreadManagementService` and dispatch straight to the orchestrator on an archived thread (pull-request link sync, internal workers) see the cold thread's shell only; they touch thread payload fields, not conversation rows. A `kept-hot` thread is re-evaluated when it is archived again, when the last fork keeping it hot is purged, or at the next startup.

`apps/server/src/orchestration-v2/ThreadColdStorage.test.ts` covers move, shell overlay, read restore and re-cold, unarchive followed by the bundle drop, stream versions after cold-time events, the V1 rows of a migrated conversation, eligibility, purge, reconcile (including retries after failed effects and kept-hot re-evaluation), startup convergence when the live service is built, compaction in bounded steps that let the event loop run, resuming an interrupted `moving` move, an interrupted restore finished as a move, a move and a purge deferred by a lease, a fork admitted during a move, the reference recheck before `moving`, a missing bundle, cold attachment restore, HTML tool-page bytes and turn-item round trips, deferred fork-source purges and the archived fork source moved cold after its last fork, leftover attachment files, shared provider sessions, and bundle restores across column changes. `apps/server/src/persistence/initializeV2Database.test.ts` covers the V1 copy's auto-vacuum mode for each source mode. `ThreadManagementService.test.ts` covers the read, command, delete and unarchive gates.

### Stop and delegated children

`stopDelegatedTasks` in `ThreadManagementService.ts` first asks upstream's `ProjectionStore.listIdleAppOwnedChildThreadIds` which children have no work, and skips them. For every other child without an active task it holds one `withProjection` lease across the narrow child-stop query and the follow-up lookup for runs that may have rolled back. This includes a cold child whose parent was unarchived separately.

- A `moving` or `cold` child has no reliable run or item rows in the main database, so an empty result does not prove it is idle. It is skipped only when its frozen summary has `idleForStop: true` and the query's live clauses also pass. Those cover the thread payload, subagents, provider threads and any rows added since the move.
- `moveCold` sets the marker with `ProjectionStore.isIdleForStop`, inside the transaction that marks the manifest `moving`. It runs the same idle query while the rows are hot, and also requires that none of the thread's nodes owns a provider thread, because that link cannot be traced once the nodes move.
- The other frozen shell fields cannot replace the marker. They omit owed delegated deliveries and link requests hidden by a later reply.
- Stop restores and checks a child whose marker is missing or `false`. Summaries written before the marker existed get one at their next move to cold storage. Nothing refreshes them in bulk.
- A new check in the idle query needs a new marker name only if it reads rows that move, directly or by joining hot rows through them. Otherwise saved answers would skip children that were never checked for it. Checks that read only hot rows also run for cold children and need no new name.

### Client cache consistency

Nitro uses the optional `EnvironmentCacheStore.scheduleThreadSave` hook to defer a thread save for 1,200 ms, wait for scrolling to stop and encode the snapshot outside the per-thread eviction lock. The encoder can pause for scrolling between work slices and after processing uncached rows. A newer save for the same environment and thread, thread removal or an environment clear invalidates pending preparation. The shared runtime retains the thread state throughout preparation and rechecks the epoch, generation, eviction and pending save under the lock before writing the file or removing an oversized entry. A native operation that passes this check completes before eviction. Web and Expo take the lock directly when the shared persistence queue calls them.

Persisted web and mobile thread details are fast-paint caches, not an archive source of truth, and archived details are never cached (`shouldPersistThread` in `packages/client-runtime/src/state/threads.ts`). A `thread.archived` detail event, an authoritative archived detail snapshot (socket or HTTP), successful local archive acknowledgement, or shell removal evicts the persisted detail through `packages/client-runtime/src/state/threadCache.ts`. The archive command in `packages/client-runtime/src/state/threadCommands.ts` (`archiveThreadAndEvictCache`) evicts after the interruptible server command and keeps the handoff masked from cancellation; it holds the thread's cache state across dispatch and skips the eviction when a revival (an authoritative unarchive) moved the generation meanwhile. Per-thread cache generations, eviction tombstones, and write locks prevent queued or finalizer writes (V2's `runCachePersistence` queue carries the generation) from recreating the snapshot. A failed disk removal keeps a body-free tombstone even with no subscriber retaining the state, until a later removal succeeds or the thread is revived. Shell additions and `thread.unarchived` events revive the cache while invalidating only writes captured during the tombstoned generation. `thread.archived` and `thread.unarchived` apply in event order before the detail writer persists the result. Replay can publish one final projection for a batch that contains both events. Web IndexedDB migration version 6 and mobile SQLite migration version 2 each clear legacy thread-detail caches once.

The five-minute `ThreadResumeCache` retains the archive generation and eviction listener after its detail subscription closes; eviction clears the warm body and blocks stale republishing, while body-free deletion tombstones are retained. Detail subscriptions check resume-cache ownership, so an obsolete subscription cannot clear its successor's cache or tombstone. Shell synchronization (`packages/client-runtime/src/state/shell.ts`) diffs authoritative snapshots: removed threads are evicted (failed removals stay pending and retry while the thread stays absent) and added threads are revived; the set diff is skipped when the thread ids are unchanged and nothing is pending. On each authoritative snapshot it also lists the saved details (`EnvironmentCacheStore.listThreadIds`, implemented by the web IndexedDB and mobile SQLite stores; IndexedDB listing uses the shared connection handle and retries once after a silent close) and evicts those whose thread is not in the active list and has no live cache state, so details stranded by a failed removal before a restart, or with an empty shell cache, are still removed. Shell resubscription retains upstream persisted cursor resume and origin age. When its first cached replay completes without a fresh snapshot, it reconciles saved details against the resulting full or partial shell, retaining membership capability checks. Cold storage keeps lifecycle events hot so resume still observes archive and unarchive.

A thread that an applied shell item removed from the active list (`thread.removed`, or an archive-location update) and that is active again at the end of the same batch gets `restoreCachedThread`, which always bumps its generation, so a late archive acknowledgement for it skips eviction. Reconciliation of saved details skips only threads with an open detail subscription (`retainLiveCachedThread`), not warm or command retainers.

The server also coalesces shell events per thread within a window (`coalesceShellApplicationEvents` in `ws.ts`), so an archive and an unarchive can arrive as one active update with no removal. Each applied authoritative active observation (an active `thread.updated` newer than the snapshot, or an authoritative snapshot listing the thread) records its sequence in the thread's cache state without touching the persistence generation; every archive eviction passes the archive's sequence (the acknowledgement's receipt sequence, the detail stream's `thread.archived` event sequence, or an archived detail snapshot's sequence) and, under the eviction lock, skips eviction when a newer active observation exists; a thread evicted by a sequenced archive is revived when a later active observation arrives, even after its detail closed. Deletions and shell-membership removals pass no sequence and are never revived this way (shell removals revive through the membership paths instead). An eviction retried on a tombstone never weakens its marker: an unsequenced one stays unsequenced and otherwise the greater archive sequence is kept, so a late older acknowledgement cannot make a newer archive or a deletion revivable. Archive receipts, detail sequences and shell sequences all come from `orchestration_events.sequence`. An authoritative snapshot lower than the applied shell snapshot means the server's sequence space was replaced: it advances a per-environment epoch, drops recorded active observations, and marks old eviction sequences older than any new one, so a thread the new snapshot lists as active is revived; an archive acknowledgement dispatched before the reset, or a detail archive eviction applied before it and still waiting on the cache permit, skips its eviction, since its sequence is not comparable. Known limit: a reset that lands while an admitted eviction is already removing the saved detail can revive that tombstone early, which costs a cache miss until the next save.

Coverage: `packages/client-runtime/src/state/threads-sync.test.ts`, `threads-atoms.test.ts`, `shell-sync.test.ts`, `threadCommands.archive.test.ts`, `apps/web/src/connection/storage.test.ts`, and the mobile storage/database tests. Protocol-only tests build sessions through `packages/client-runtime/src/rpc/testUtils/rpcSession.ts`.

### Client archive surfaces

The web Archive panel tracks each in-flight unarchive by environment-scoped thread key, because unarchive restores the conversation before the server acknowledges the command: `apps/web/src/components/settings/ArchivedThreadsPanel.tsx` disables that row's button and context menu and shows `Unarchiving`. Mobile needs no branch state: upstream's swipe actions (`withThreadDismissal` in `apps/mobile/src/features/home/thread-dismissal.ts`) collapse the archived row until the command settles, and the action executor ignores repeated taps for the same thread. Upstream's failed-unarchive path shows an error but leaves the collapsed row hidden until the Archive screen refreshes; that is upstream behavior, unchanged by this branch.

On mobile, threads on a settlement-capable server offer Settle instead of Archive, so archiving from a phone goes through another client or an agent's thread-lifecycle MCP tool; the mobile Archive screen still unarchives and permanently deletes cold threads. Main retains the Archive customization's shared AppActivityIndicator for its initial and action loading states.

Unsent composer drafts remain local when their thread is archived. Archive releases only the draft's image uploads (`releaseArchivedComposerDraftUploads` in `apps/web/src/lib/composerDraftUploads.ts`): images keep their bytes in the draft and upload again when it reopens, while a draft file's upload can be its only byte copy after a reload (`file: null` with `uploadedAttachmentId`), so file uploads, completed or in flight, are kept; the pending-upload sweep bounds leftovers. Discarding a draft still releases everything. `apps/web/src/hooks/useThreadActions.ts` calls the archive release after a successful local archive acknowledgement, and `apps/web/src/threadRemovalCleanupObserver.tsx` (mounted once in `AppRoot.tsx`, covering web and desktop) runs one reconciliation per shell change and, for each thread an authoritative live shell stopped listing (archives by another client), releases those uploads and clears `previewStateStore` and `previewMiniPlayerStore` state. It uses `apps/web/src/authoritativeThreadLifecycle.ts`, which keeps the last authoritative per-environment baseline while a shell synchronizes and discards it when the environment leaves the catalog.

### Integration on main

The `ThreadStorageLifecycle` schema is published at main migration 71. Published fork migrations 35, 41 and 47 created pre-V2 tables under the same names, so migration 71 retains those tables under `legacy_v1_*` names before creating the V2 schema. Its SQL body and every other published migration remain frozen. Restore needed pre-V2 `archive.sqlite` histories with a compatible pre-V2 build before upgrading.

The one-time V1 database copy runs `VACUUM INTO` in a worker thread and preserves its complete ledger. Only databases with auto-vacuum disabled receive the incremental-mode pragma. Normal upgrades apply pending migrations individually. The main normalizer relocates divergent upstream ledger entries in one transaction.

The connection cache opens at IndexedDB version 8 so installed version-7 profiles acquire upstream's query store and environment-updated index. The guarded version-7 archive-eviction boundary remains unchanged. Upstream pending-question safeguards remain in force. Buffered detail events and snapshots keep their receipt epoch across shell resets. Cache mutations recheck it under the permit, and an unarchive finishes cache revival before publishing active detail. A refused save or detail batch overtaken by a reset requests a current-epoch snapshot. Partial shell snapshots do not establish archive membership: capability-gated membership checks validate omitted saved and visible threads without warming cold history, and cache-generation checks protect revived details from stale removal retries.

Web uses the Archive customization's dedicated `ArchivedThreadsPanel`, whose scoped snapshots, row reservations and refresh ownership cover the full server command. Native uses its customized Settings layout and shared action reservations. Their unarchive ownership supersedes the upstream panel's separate in-flight state. Archive releases recreatable image uploads while retaining surviving file uploads; permanent deletion releases all uploads and clears every matching draft record. These behaviors retain independent fixture modules and shared lifecycle mocks expose both operations.

Deletion finds descendants under their parents’ locks in the same transaction. Each deleted thread queues a storage purge, including its cold attachments. Before dropping a bundle, restore checkpoint scopes and rows so Git cleanup retains the ref prefixes of nested repositories. A cold or moving manifest defers checkpoint deletion while a partial purge could replay these rows. Pending content purges from older builds use the same cleanup. Restoring a subagent or embedded chat through a parent queues reconciliation before dispatching its descendants’ jobs. An active conversation still marked cold or moving regains its rows and files before its bundle is retired. Optimistic row hiding keeps thread IDs in the shell. Wait for a receipt or authoritative lifecycle event before discarding cached detail or uploads. A parent archive receipt still evicts its cached detail when a descendant needs Retry. The generation and sequence checks protect a later restore. Background snapshot saves must recheck archive state before writing to avoid repopulating an evicted cache. Partial snapshot membership validation shares a five-second budget and resumes deferred checks after synchronization.

On restore, settled messages archived before main migration 185 get their missing CJK search pairs from refreshed or stored search text, falling back to the original message. Existing values, including null, are preserved.

Cold items miss the Home Screen widget backfill at fork migration 171. Restore recomputes missing or zero inline output flags with the projection predicate and retains positive flags. Widget records stay hot. Step retention leases hot threads for each page of pruning, output expiry and node cleanup. Expiry holds the lease through the progress write. Skipping cold and transitioning threads prevents a later restore from resurrecting pruned items. Restores also recompute escaped search text for older bundles.

Fresh archives enable incremental vacuum before WAL initialization. Cleanup reclaims pages in bounded batches. Existing archives with auto-vacuum disabled reuse freed pages internally. Cold attachments include extracted-document sidecars for both RTF extraction formats. Removal deduplicates overlapping candidates and retains sidecars when their primary file is absent. Provider-log cleanup uses upstream's SHA-256 names for long thread IDs and removes numeric rotations without claiming ownership of historical pre-hash files.

## Default Sidebar Archive Controls

**Worktree branch:** `feat/sidebar-v2-archive-controls` at `d86c5f5eb5` above `base/main`.

### Archive lifecycle

Archive remains separate from settle. Settled rows in the default sidebar expose adjacent un-settle and archive controls on hover or keyboard focus. The Settled shelf offers Archive all for the complete settled partition in the current project scope, including unloaded older pages and pinned threads classified as settled.

Eligibility uses upstream's `threadRuntimeCanArchive(thread.runtime)` and the destination environment's `AuthOrchestrationOperateScope`. This applies to settled-row archive, default-sidebar and chat-header root menus, selected-thread Archive and Archive all. Upstream's archive command detaches the provider session and stops remaining background work. It rejects parents with active app-owned delegated tasks until they finish or are canceled. The fork uses that authoritative command. A delegated-task rejection uses the existing failure notice and stops a bulk mutation while preserving completed archives. Eligible side chats follow the parent's upstream archive and Undo operation. They are excluded from direct Archive all targets and counts. Root menu composition, labels, ordering and runtime-disabled state remain owned by `threadActionMenu.logic.ts`. The shared archive action uses upstream's translated confirmations, permission notices and outcome messages. The settled-row controls, bulk action and Undo fallback are registered with GT, with English fallback for new keys. Compact relative timestamps use upstream's locale-aware formatter. Subagent rows omit root lifecycle actions.

An unavailable settled-row archive control stays focusable, exposes `aria-disabled`, explains "Cannot archive while the provider is active." through the styled tooltip, stops propagation and dispatches no archive action. Un-settle uses upstream's triage permission and queues offline when the environment supports settlement. Archive requires the live operate grant. Read-only connections omit both settled-row lifecycle controls and preserve timestamps on hover. Archive all subscribes to grants for the settled environments and admits only writable, eligible targets. Shared coordination checks grants before and after confirmation. Upstream checks the destination grant at each mutation.

Individual and bulk actions honor archive confirmation and use the existing archive command, archived-snapshot refresh and per-thread Undo notices. Each successful archive immediately clears that row from selection. A thread restored by Undo and reselected during the remaining batch keeps its new selection. Completed archives survive a later mutation or navigation failure, and outcome notices distinguish those failures without implying rollback. A mutation failure stops the batch; a failure after a completed archive is reported while remaining targets continue. Live eligibility skips do not abort the batch and produce a warning.

### Complete targets and live scope

`apps/web/src/state/settledArchiveTargets.ts` uses upstream's lazy settled-page atoms and row mounts only for an explicit Archive all request. Ordinary browsing keeps upstream paging. Admitted environments load concurrently, and their readiness is revalidated together before target collection. Page failure, offline cached state, reconnect invalidation or a stalled page aborts before mutation. The 30-second inactivity bound resets when pages arrive, so a progressing chain can take longer. Failure cancels outstanding waiters and releases timers, subscriptions and mounts. Successful loading retains mounts through confirmation and mutation, then releases them.

An environment excluded for lack of permission cannot join the pending batch after gaining permission. Targets use upstream's `isListedThreadLineage` predicate to exclude subagents, workflow steps and side chats, and exclude running or snoozed threads, threads outside the admitted project scope and connections without operate permission. An empty eligible set reports "No settled threads to archive". When older rows are still unloaded, the header action remains available with an unnumbered accessible label until collection establishes the complete count.

Complete collection reads upstream’s `readVisibleThreadShells()` after the older pages and row mounts are ready. The shared visible shell atom applies parent-aware tag visibility and drops a moved copy whose destination confirms its continuation is gone. Within the full project scope, `listedArchiveScopeThreads` uses upstream's `filterVisibleThreadListThreads` to omit a departed copy when its continuation is listed. Apply that step before filtering by settlement, runtime or permission. An active or read-only continuation can still hide a copy. During the batch only departed shells need this list check again. Live tag checks use `readHiddenThreadKeys()` and the NUL-separated `threadKey` from client-runtime, distinct from the colon-separated reservation key.

Hidden tagged roots and delegated work following hidden parents stay out of Archive all. A delegated thread follows its parent's visibility even when its own tags differ. Parents outside the archive project scope or in another environment still determine visibility. While any environment hides tags, upstream also hides a child whose parent is not loaded. Preserve these semantics by reading the shared atom rather than filtering tags or parents within the archive scope.

The loaded target set is the batch upper bound. `settledScopesRef` in `Sidebar.tsx` is refreshed in the layout effect and supplies the currently committed derived sidebar scope to `useSidebarArchiveActions.ts` after loading, reservation waits and confirmation, and before each mutation. Scope includes upstream's project grouping, readiness and route-reveal widening. Opening a thread outside the project filter adds that thread's project to the filter, or shows all projects when it has no pickable project, and Archive all follows the widened filter; reading the current router thread alone cannot replace it. Membership uses project identity, so loaded older rows qualify before React renders them.

The coordinator freezes the confirmed subset. Scope narrowing removes targets; widening adds neither unloaded nor unconfirmed targets. The `isInScope` predicate in `useSidebarArchiveActions.ts` rereads upstream's hidden keys after loading, after reservation waits, after confirmation and before each mutation. A thread omitted from the confirmation subset because it is hidden cannot rejoin that batch when made visible during confirmation. Newly hidden targets are skipped. Before each Archive all mutation, the live shell must still exist, be visible, settled and unsnoozed, satisfy upstream's runtime rule and remain inside current scope. A stale or unmounted sidebar cannot archive a thread that left the shelf. The visibility constraint is specific to Archive all; individual and selected-thread archive keep their existing policies.

### Concurrent archive actions

`apps/web/src/components/threadArchive.logic.ts` owns one process-wide reservation pool keyed by environment-scoped thread identity. `createThreadArchiveActions.ts` shares it between the default sidebar, chat header and current-thread command palette. Menu invocations await the archive operation. `useSidebarArchiveActions.ts` adds selected-thread and all-settled policies.

Every flow synchronously queues all its targets behind their existing holders in start order. Waits therefore point only to older flows and cannot form a cycle. An uncontested flow starts synchronously. Waiters omit targets their predecessor archived or intentionally skipped after a live eligibility check, and retry targets whose predecessor canceled or failed.

A flow's first own completion detaches that thread's queue from fresh lookups. A new request after Undo can start immediately while already queued waiters still inherit the completed result. Inherited or repeated completions and cleanup remove only their own reservation entry, preserving newer queues. Completed archives and intentional skips are published to waiters even when a later mutation or navigation fails.

### Integration with the pinned upstream sidebar

The archive controls extend upstream's extracted row, list markers and derived sidebar state. Upstream owns row subscriptions, clocks, sizing, pinning, dragging, search-result rows, multi-project filtering, optional project folders, keyboard navigation and route reveal. The row shows the current provider after a handoff and upstream reconnecting status when the live connection drops. Archive continues to use upstream runtime eligibility and the live operate grant. The archive scope comes from the resulting committed project scope, including multiple selected projects. Settled shelf controls remain outside the project folders.

`Sidebar.tsx` keeps upstream's presentation roles on the list and its group. Thread rows use `role="button"` with `tabIndex={0}`, and section toggles are native buttons. `apps/web/src/lib/sidebarTree.ts` owns arrow-key navigation, keyboard context menus and focus restoration through `data-sidebar-row`, `data-sidebar-parent` and `data-sidebar-action-for` markers. Despite the helper's name, it does not impose a tree role or roving Tab stop. Tab reaches each row and its actions; row handlers own Enter and Space. Keep the settled lifecycle buttons and the separate Archive all button in that ordinary Tab order.

- `apps/web/src/components/Sidebar.tsx` retains `useEnvironmentScope` for rename permissions alongside `useEnvironmentsWithScope` for archive permissions. Its Settled header uses upstream's plain label and separate count, plus the fork's Archive all trailing action. Archive routing uses the shared factory while upstream's stable handlers, derived scope and search behavior remain intact. Upstream owns Undo in the footer, independently of the shelves and search state.
- `apps/web/src/components/sidebar/SidebarListMarkers.tsx` forwards the optional trailing action while retaining upstream's muted, emphasized and accent tones, always-visible separate count and upstream keyboard navigation markers.
- `apps/web/src/components/ui/collapsible-section-header.tsx` adds a trailing slot outside the toggle button. Only callers supplying that slot gain the flex wrapper. Upstream's label truncation remains intact inside it. Upstream's count-rule visibility, chevron behavior and other callers' DOM remain intact, and Archive all is never nested in the toggle button.
- `apps/web/src/components/sidebar/SidebarThreadRow.tsx` renders `SidebarSettledLifecycleControls` in the slim settled row. Settled members of thread groups use the same controls in outline rows. On hover or keyboard focus the buttons take their own space so they do not cover the grouped row’s details. Group collapse and pagination do not limit Archive all. Upstream's card-row transition choices, multiline project-folder wrapper, shared metadata line and provider placement remain intact. Folder variants affect active rows; ungrouped rows in the common Settled shelf still use slim rows. The row’s `hoverControlRenders` predicate checks the actual settled actions so a read-only timestamp stays visible. Keyboard focus also hides the timestamp when the controls appear. Upstream excludes settled threads from Woke and owns its blue snooze button and Dismiss action on active rows. Disabled archive controls retain their explanation tooltip. Upstream's keyboard jump hints replace the status slot while active, and the active-row Settle tooltip remains intact.
- `apps/web/src/components/SidebarArchiveControls.tsx` uses `SharedTooltipTrigger` with right-side placement for both lifecycle buttons. It shares the app tooltip with upstream's Settle controls and keeps the unavailable Archive button focusable so users can read its explanation.

The empty Settled header is static, but the Archive all button remains mounted as the count drops to zero. Archive all uses `aria-disabled` and `aria-busy` rather than native disabling to retain keyboard focus, and an in-flight guard rejects repeat activation. The action and Settled header stay mounted until the batch completes even when every partition is empty; empty-state copy waits until completion. Search replaces the lifecycle list with navigation and drag-to-composer results; clearing search restores the shelf and archive controls. Project-folder rows can also drag onto the composer, while in-list folder reordering remains disabled. Both row forms retain upstream's branch-only VCS query and branch revalidation mount.

`createThreadArchiveActions.ts` is a plain factory without React hooks so calling hooks can be compiler-memoized. Fork-specific eligibility and notices stay in `SidebarArchiveControls.logic.ts` and `threadArchive.logic.ts`. The archive workflow does not add provider, wire-contract, server, native-mobile or Electron IPC behavior. Web and desktop share the affected renderer. `docs/user/thread-sidebar.md` describes settled-row archive and Archive all in its settle section.

### Undo return navigation

`apps/web/src/hooks/useThreadActions.ts` uses upstream’s `waitForThreadShell` before returning to an unarchived thread. If the route changes while waiting, Undo leaves the new route alone. The fork also handles the timeout result. Upstream's archive navigation checks the requesting route before opening a draft, and its lifecycle Undo expiry remains intact. A command receipt can precede live shell restoration. During that gap, the route can still see archived detail and redirect away from the restored thread. The helper has its existing five-second bound. If shell data does not arrive, restoration remains complete, navigation stays put and the notice explains the missing client data. Unarchive without return navigation does not wait.

Upstream’s `useThreadActions.undo.test.ts` exercises the interval between a successful command and the restored shell, including the decision to navigate. The branch also covers timeout feedback and Undo without return navigation there. `threadRoutes.test.ts` covers the route guard for missing, archived and unlisted threads.

### Development constraints

Keep fixed web port `5743` and server port `13783`. Authorized development launches use the assigned source through `E:/Projects/t3code/scripts/dev-runner.ts` with `T3CODE_PORT_OFFSET=10`, an isolated home and `--share`. Preserve these ports instead of accepting shifted ports. Load `E:/Projects/t3code/.agents/skills/worktrees/SKILL.md` directly before any desktop or mobile integrated verification. Native mobile is outside this customization.

### Current upstream integration

The sidebar retains upstream's shown thread behind Settings or Usage, draft-promotion launch overlay, shifted-row click protection, reveal cleanup, event-time shortcut context and retained pagination focus. Search and draft rows retain upstream’s empty-state behavior. On main, the ChatView browser tests advance the clock past the initial row movement guard before exercising composer focus and F2 rename. Its project-filter empty state and Show all projects action use the current upstream location and remain suppressed while Archive all is in flight. Title regeneration uses upstream's dedicated command and outcome notices; rename preserves upstream's original-title snapshot. Removed-checkout presentation, natural snooze-menu details, pin announcements and lifecycle row-action counters remain upstream-owned.

Selected-thread Archive uses the selection produced by upstream's modifier click and range selection, including the open row when it is listed. The selection menu counts only rows it can settle and offers Mark unread for completed runs that can be marked unread. Archive keeps its own count and eligibility. A completed delegated thread can settle while its parent is active. Archive all still only targets listed lineage, so independently settled subagents stay outside the batch.

Upstream maps an open delegated thread to its listed ancestor, supplies the project scope for projects with tracked folders, and owns the row's stable rename and click-time pull-request panel callbacks, row status that settles opened failures to ready, server-clock working durations, row title accessibility, settle Undo's restored Active position, side-chat cleanup on delete and the removal of copy-success toasts from sidebar and header menus. The sidebar passes `attemptArchiveStable` to the row to isolate other rows when jump hints or the active thread change. The Settings row layout preview supplies the same no-op as its other sample actions. The archive hook releases loaded pages with Promise.finally after the asynchronous batch, allowing React Compiler to memoize the hook. Selection Archive appears alongside Delete in the removal section of upstream's grouped menu. Thread group headings retain their own upstream actions.

### Integration on main

Each sidebar and chat-header archive uses the shared archive command. Completed parent archives evict cached detail even if descendants need Retry. Archive releases regenerable uploads while deletion clears the draft. The Archive panel maintains separate row reservations. Bulk actions limit direct targets to listed roots, then the server applies the same subagent and side-chat rules as individual archive and Undo. Upstream can hide rows before acknowledgment. Keep the busy header visible until the batch finishes. Undo restores only confirmed archives, even if additional rows have already disappeared. The sidebar guide links to the searchable Archive panel. Tests exercise merged visible pages, cancellation and the browser confirmation queue.

## Cross-environment Project Actions

**Worktree branch:** `feat/cross-environment-project-actions` at `3829f392f1` above `base/main`.

### Shared action selection and execution

`packages/client-runtime/src/projectActions.ts` finds saved scripts in connected environments using the shared logical project key and grouping settings. Scratch conversations, disconnected environments and destinations without matching scripts are excluded. The connection catalog supplies each environment label. The matched project's root supplies the checkout and runtime environment, including for projects tracking additional repositories. The default checkout for new conversations does not change this selection.

Each launch uses a unique terminal ID in the destination's stable `project-actions:<project-id>` namespace. The destination grant governs execution. After the preview permission check, a current destination server recognizes PROJECT_ACTION_THREAD_PREFIX and routes HTTP links opened with the T3 browser helper to the host browser. The helper also prints the URL. Remote actions have no local conversation to own a preview tab. Errors name the destination and never trigger a local fallback. `packages/contracts/src/clientRpcPermissions.ts` guards terminal open, write and close alongside the upstream provider permissions. All providers use existing terminal RPCs with optional fields for conditional close. The branch requires no server migration, desktop IPC or provider adapter changes. Settings, primary-action shortcuts and the command palette retain their local behavior. Local conversation scripts retain stop-on-settle handling. Project-scoped remote terminals have no saved destination conversation and keep `stopOnSettle: false`.

### Launch input

`packages/client-runtime/src/state/terminalInput.ts` supplies `writeTerminalInitialInput` to both `projectActions.ts` and `state/terminal.ts`. Saved project commands can exceed the 4,096-unit limit on `t3.json` imports. The leading space and final carriage return leave room for a 65,534-unit command in one 65,536-unit UTF-16 terminal write. Longer input uses the contract's surrogate-safe chunks and sequential plain-write phases. Failed sequences return the original failure. The launching client reveals the terminal only after successful submission. Other clients can discover its ID in the destination session list earlier.

For split destination launches on servers with conditional writes, all phases including abort carry the PID returned by open. A missing PID fails before writing. When the destination also advertises `supportsInitialWriteClose`, the launcher marks each phase with `initialWrite` and requests a single-terminal close with `expectedPid` on a failed start or continuation. Under the thread lock, the manager checks the running PID and the caller's active initial write as it clears the process, before releasing queued input. Expiry, a different connection or a later ordinary paste prevents destructive cleanup. If guarded close fails or is unavailable, the launcher attempts abort only. A lost final reply also gets abort only because the command may be running. Abort releases framing and can leave a partial line in the shell. Cleanup cannot undo earlier submitted lines.

### Web and desktop

`apps/web/src/components/chat/ThreadDetailsPanel.tsx` supplies the saved thread and project to the configurable Scripts card. `ProjectScriptsControl.tsx` and `RemoteProjectActionItems.tsx` show local scripts, groups such as `From MacBookPro`, local `From t3.json` imports and finally Add project script. Opening the menu refreshes the local imports. A failed import preserves newer editor input. The trigger uses the shared tooltip. Local and remote saved actions use `ProjectScriptMenuLabel.tsx` to isolate the script name from translated setup and settle text. Remote group headings, launch errors and terminal titles isolate mixed-direction names independently. The right panel stores the original combined label and passes it unchanged to Add to chat. For both restored and new panels, `projectActionLabels.ts` recognizes the exact trailing environment suffix so either name can contain a middle dot. Only displayed titles and confirmations add directional isolates. Destination identity and commands use the original values. Web and mobile use General Translation v12 tagged templates for dynamic labels and errors, preserving user-supplied names.

`rightPanelStore.ts` keeps the destination on each terminal surface. If a conversation becomes a side chat during launch, completion and focus resolve its current panel host. Embedded composers retain their own shortcuts. Agent preview reveal leaves keyboard focus alone. `PersistentThreadTerminals.tsx` loads the terminal drawer lazily and reconciles each owner's local and destination sessions separately. A missing session can remove a background pane only after the same manager listed it in that namespace. New terminal allocation skips server-listed IDs.

`useChatTerminalActions.ts` and `lib/cycleThreadTerminal.ts` cycle within the focused drawer or right panel, selecting the tab and pane together. Cycling skips missing destination projects and terminals without an operate grant. The app's cycle bindings determine which keys reach the shell. Settings resolves translated cycling labels. Destination viewports retain upstream paste cleanup checks against the process ID and release terminal reply ownership on close. Desktop forwards localhost links through the terminal's owning environment.

### Delayed destination focus

A launch waits for the destination to open the terminal and accept the command before it shows the tab. `RemoteProjectActionItems.tsx` calls `startPanelOpen` at the click and opens the tab through the function it returns. If a workflow run starts showing the conversation during that wait, the tab opens in the conversation's panel and the app stays on the run's page. Calling `openTerminal` directly would leave that page. If a conversation becomes a side chat during launch, completion and focus resolve its current panel host.

Side-chat and terminal focus share the active panel selector. The panel owner can differ from the destination terminal thread, so resolve both keys before focusing a launch. Upstream owns PowerShell input normalization and restores workspace focus. An expired panel request must leave focus in the destination terminal when the user has already moved there.

`apps/web/src/lib/workspaceFocus.ts` marks synchronous fallback to main content in the owning document. When opening a panel removes the focused Scripts button, the composer can temporarily receive that fallback. `lib/terminalFocus.ts` preserves the explicit destination request until the lazy viewport mounts. Typing, clicking or explicitly focusing the composer still cancels it. `lib/terminalFocus.browser.test.ts` removes the focused control, waits for composer recovery and mounts the destination with and without intervening typing.

Composer paste and beforeinput events cancel both the terminal request and the pending workspace retry, including edits without a renderer keydown. Focus uses both the terminal ID and scoped thread identity, so a local terminal with the same ID cannot take the request. A pending request survives updates to the same mounted conversation while its selected panel owns the destination. Leaving or remounting drops stale requests. Returning to a conversation restores a remembered remote terminal only while that destination remains visible.

### Closing terminals

Single-close confirmation uses the owning window and original panel owner across navigation. It resolves the saved destination, checks its current grant and calls `closeTerminalSession` with the destination namespace and typed `exit` fallback. `apps/web/src/hooks/useRightPanelSurfaceClose.ts` handles bulk close through the guarded destination RPC. Close selected, Close all, Close others and Close to the right honor the confirmation setting, dismiss tabs in one store update and recheck each destination grant before releasing the selected sessions. The active browser session closes last so Reopen restores it first. Side-chat cleanup and pull request reveal retain upstream behavior.

### Mobile

`apps/mobile/src/features/threads/ThreadGitControls.tsx` uses the shared AppBar builder in `features/terminal/terminalMenu.ts`. Sessions and Open new terminal precede saved local actions and labeled destination groups. Without local terminal access, permitted destination groups remain available. Drafts expose no saved-thread actions.

Each destination group in `terminalMenu.ts` is a submenu on iOS and Android, titled `From <environment>` with that environment's machine icon. `features/threads/useRemoteProjectActions.ts` gets the icons through upstream's `environmentSymbol`. It selects them from `presentationsAtom` as one string. The upstream `useEnvironmentSymbol` hook reads every saved environment's status, which would re-render the whole thread screen on each change. Do not set `inline` on these groups, because iOS draws an inline group's title without its icon. The icon reaches iOS through `convertMenu` in `native/V5StackHeader.ios.tsx`, which forwards the icon of every header submenu, including the pull request menus.

On a macOS destination, a destination action can fail with a terminal resize error the first time that install opens a terminal. The command does not run, and launching it again works. On the first run of node-pty's `spawn-helper`, macOS security-scans it, which delays the shell by about 0.2 seconds. The launcher writes the command as soon as `terminal.open` returns. In the server, a write during the scan makes the PTY read side report end of file, so node-pty closes the terminal and the shell exits with code 126. Why the server gets that end of file is unknown: a standalone node-pty script does not. Unmodified upstream fails the same way for an immediate open and write, which is the sequence its web project actions use. Upstream's local mobile actions write later, after the terminal screen attaches and resizes, and do not fail. To reproduce, re-sign `spawn-helper` with a new ad-hoc identifier before a launch. The fix belongs in the server's terminal startup, so the branch leaves it alone.

`features/threads/useRemoteProjectActions.ts` launches through the shared runtime. `features/terminal/ThreadTerminalRouteScreen.tsx` and `useTerminalExitNavigation.ts` preserve the destination project, environment and label through reconnect, terminal replacement and exit. Clipboard paste, selection, keyboard accessories, Android hardware input and native close operate on the selected destination. The final shell exit returns to the source conversation.

### Integration on main

Web shortcuts and the shared project action menus subscribe to the configuration they use. The mobile terminal reads the destination host OS through the same configuration map as ordinary terminals.

Web and native retain the archive controls and destination script translations together. Terminal cycling and bulk close use the destination’s live grants and session owner. Conditional close passes the viewer identity through the terminal RPC handler and requires the same process and active initial write. Server setup and settle scripts have no viewer, so their cleanup checks just the expected PID and leaves replacement sessions alone. Close the active browser last so it reopens first. Completion follows the current side-chat host and leaves fresh composer input alone.

## Version Control Panel Work

**Worktree branch:** `feat/version-control-panel-work` at `c4b5786024` above `base/main`.

Version Control is a singleton right-panel surface on web and desktop. It lists pending or conflicting changes across worktrees, actionable branches, change requests and stashes. The panel combines connected environments for one logical project. Mobile uses its native Git sheets and Review. Project scripts, preparation and their settings belong to thread details and Settings.

### Resolved integration boundaries

- `ws.ts` registers the panel layer alongside the extracted WebSocket groups. It derives the panel tags from WsVcsPanelRpcGroup and uses pickServerWsRpcGroup to reuse the instrumented requests. The extracted tag set and type exclude these methods from the remaining handler split. The benchmark and socket tests now instantiate subsets directly, so they no longer need a panel service mock.

- The panel passes the active `useMessages()` resolver to errors and force confirmations. Pure helpers use `mSource` as a source-language default. The shared sidebar status component keeps the duration and working indicator. Woke dismissal follows the upstream snooze menu.
- Recent subjects, panel history, stash labels and reflog reads force UTF-8 to match the server decoder. GitHub keeps upstream branch batching and rate-limit reserve policy. Provider calls without a head selector still use repository history. Upstream now handles fork worktree selection and concurrent fetches directly.
- The watcher tests use the shared typed workflow fixture and signal readiness for nonrecursive HEAD discovery independently of recursive worktree events. Without the readiness callback, subscriptions never reach the working tree assertions.

### Panel entry points and navigation

- `apps/web/src/components/ChatView.tsx` shares a single Git availability observation with the composer. The query revision includes environment, checkout cwd and workspace revision. The session cache covers pending reads. `ChatView.sourceControl.ts` gates live and retained surfaces on repository availability and the server's `sourceControlPanel` capability. A known non-Git checkout drops the panel while retaining File and pull-request tabs. A grouped project can still offer Diff for other repositories.
- `rightPanelSurfaceActions.ts` and `RightPanelTabs.tsx` share launcher ordering, availability and keyboard handling. Version Control follows Diff and uses `V` with the shared physical-key fallback. Subagents, Side chat and pull-request actions retain their individual availability and preload behavior. `chat/ThreadDetailsPanel.tsx` and `GitActionsControl.tsx` gate the entire Changes split control on `showChanges`. Its primary action opens Diff and its menu opens Version Control, including in a Git-backed draft. A clean draft with no pending Git action can hide Changes. The launcher remains available. `showActions` separately gates Git actions and publish discovery.
- `apps/web/src/rightPanelStore.ts` owns tab identity and per-thread maximize state. `ChatView.tsx` uses store-backed presence for retained panels and popouts. `chat/RightPanelSurfaceContent.tsx` lazy-loads the panel keyed by environment, thread and Git cwd. `rightPanelBrowserTabState.ts` handles browser tabs and mini-player reconciliation independently. `chat/useDraftEnvironmentRouting.ts` transfers an open panel after the destination workspace resolves.
- `diffFileActions.ts` leaves selection and reveal in Diff. Explicit file opens use a File tab. `rightPanelStore.ts`, `components/files/FilePreviewPanel.tsx` and `reopenClosedView.ts` preserve the checkout cwd and relative path through navigation, preview promotion, pending edits, rehydration and reopening. The shared reveal sequence distinguishes successive requests. Sibling worktrees can show different files with the same relative path. Copy path in `RightPanelTabs.tsx` passes the file checkout to `chat/useRightPanelActions.ts` so it resolves the absolute path against that checkout before falling back to the active thread or project.
- `ChatView.sourceControl.ts` serializes metadata writes per scoped thread and rejects stale results. Draft metadata stays local. Server threads use `thread.metadata.update` and `apps/server/src/orchestration-v2/WorktreeBranchSync.ts` reconciles linked threads under branch and checkout guards. `chat/ChatBannerLane.tsx` supports provider refresh and panel error dismissal. Only persisted provider errors receive a session dismissal key.

### Environment identity and synchronization

- `apps/web/src/components/source-control/SourceControlPanel.tsx` orders the active environment first. `SourceControlEnvironmentPanel.tsx` creates one controller per connected, capable target. `SourceControlPanelView.tsx` displays one list, a Fetch action for all targets and environment-specific errors. No separate Remotes section or environment toggles are present. `SourceControlItemEnvironments.tsx` shows each machine's icon and label, including the active machine, on rows and in hover cards.
- `SourceControlPanel.logic.ts` merges branches only when normalized remote identity, remote branch, local tip and tracking tip match. The first matching target owns the row. Working trees, unpublished branches and stashes stay separate. Reads, subscriptions, diffs, editor launches and mutations use the owner's environment and cwd. Only the active instance has the thread ref needed for a standalone File tab or thread metadata changes.
- A normal push can originate on any machine. `pushBranchAndSyncPeers` checks matching tracked branches before the push and reads fresh snapshots again before fast-forwarding. A peer can own the branch in its project checkout, a sibling worktree or no checkout. Skip dirty, ahead, differently tracked or disconnected copies. Peer errors cannot turn a completed source push into a failure. Fetch and pull on merged rows reach the matching peers. Forced operations, publish and diverged choices stay with the owner.
- `apps/web/src/state/sourceControlPanel.ts` uses environment-scoped commands for authoritative post-mutation snapshot and detail reads. These must not join an older in-flight query. `useSourceControlPanelRefresh.ts` prioritizes full refreshes over working-tree refreshes. Comparison hydration prefers the explicit base, then the detail-key override, then the branch-name override. Request IDs reject stale details and pages. `CommitFileChanges.tsx` retries against the owning query's inner cache.
- Panel cache identity includes environment, thread, cwd and worktree path. `SourceControlVirtualList.tsx` shares the containing scroll area. File enrichment runs independently of mounted rows, in batches of at most 64 paths per cwd. The controller discards obsolete generations and releases timers on unmount.

### Git status, background work and mutation safety

Panel fetches are noninteractive and honor the Git credential helper opt-in. GitHub history and avatar requests use the account selected for the repository. Avatar rate limits apply separately to each account.

- `apps/server/src/vcs/VcsStatusBroadcaster.ts` separates branch-only reads from detailed subscriptions. It combines HEAD observation, bounded delivery and checkout-aware cache validation with recursive panel watchers. `VcsLocalWatch.ts` filters Git internals and debounces file events. `background/BackgroundPolicy.ts` supplies scoped snapshots and demand changes. Test layers that supply this service must include both `subscribe` and `hasDemand`, even when the consumer only checks opportunistic work. Sibling watchers exist only while a panel retains `git-refs` demand and are shared by canonical path. Subscription teardown releases each destination independently.
- A shared queued read must agree with the latest HEAD observation and cover requested detail. When it does, `forcePublish` still publishes a local update for same-summary or sibling edits. Checkout changes clear stale remote status before publishing local status. Remote reads spanning a checkout are discarded. `orchestration-v2/RunFinalizationService.ts` requests passive workspace refresh and forced local publication at turn end. A post-fetch refresh with `refreshUpstream: false` bypasses the fetch-enabled queue.
- `apps/web/src/state/sourceControlPanel.ts` waits for the activity report before automatic all-remotes requests. `SourceControlPanelFetchPolicy.ts` checks whether foreground demand can override a host lock while respecting other host and client constraints. An active remote viewer can keep the panel eligible on a locked host. Performance, Balanced and Battery saver use one minute, five minutes and disabled for all remotes. `VcsAutomaticFetchInterval.ts` controls current-upstream polling independently. `BackgroundActivitySettings.tsx` exposes both intervals. `backgroundActivityOverrideSettings` in `packages/client-runtime/src/providerAdvanced.ts` includes the all-remotes interval, so saving another background activity override from web or mobile keeps it. Manual Fetch bypasses automatic scheduling.
- `packages/client-runtime/src/rpc/backgroundActivity.ts` owns subscription scopes for the shared clients. There is no separate mobile scope implementation. `state/vcsCommandScheduler.ts` separates status polling, remote refresh and mutations. `state/vcs.ts` retains operation start and success handling and refreshes affected caches on settlement, including interruption and partial failure. Server-side actions use the driver's shared `invalidateRefs`. The client and server require `source-control:write` for protected mutations. Read-only inspection remains available.
- `apps/server/src/sourceControl/SourceControlPanelService.ts` checks operation state in `withTemporarySelectedIndex` before allocating the temporary index. Git reports relative paths from the physical project directory. `canonicalizeExistingPath` resolves a symlink or Windows junction to that directory before checking `MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD` and `sequencer`. The panel and `vcs/GitVcsDriverCore.ts` have independent guards with the same path semantics. Reftable checks accept only an exact pseudo-ref, so a same-named branch or tag is harmless. `SourceControlPanelService.Core.test.ts` covers an alias to a nested folder, preservation of HEAD, index, working state and operation metadata, full merge completion and a subsequent selected-file commit.
- Status reads in `apps/server/src/vcs/GitVcsDriverCore.ts` wait up to four seconds for a locked index before reporting it. This covers the retry in upstream’s `releaseIndexLock` in `apps/server/src/vcs/gitIndexLock.ts`, which can take just over three seconds on Windows. No test links the two durations, so recheck the wait if upstream changes the retry.
- Git metadata paths retain embedded newlines. Resolve the index and operation markers relative to the same physical checkout, even through nested aliases. Selected commits seed an isolated index from the real index with `read-tree --reset HEAD` to preserve stat data when possible. `SourceControlPanelActions.ts` reconciles selected entries only after a durable commit. If reconciliation fails, the recovery command targets the checkout that received the commit with `git -C`. Stashes use immutable SHA and common-directory serialization. `GitVcsDriverCore.ts` takes the shared-configuration lock outside the process semaphore. `GitVcsDriver.ts` and `GitCommandTimeout.ts` apply command-specific timeouts. The driver owns process defaults, push-hook authorization and environment inheritance. The panel supplies only `GIT_INDEX_FILE` for temporary indexes.
- `SourceControlPanelService.ts` starts sibling reads alongside PR discovery. A snapshot waits up to two seconds per sibling and one second for a PR lookup with a cached answer. Late sibling changes trigger a forced root update. Patch rendering preserves blank context and short gitlink summaries. History and commit-backed reads suppress signature output. Generated messages use repository-wide diffs and the resolved project ID.

### Provider and client boundaries

- `apps/server/src/sourceControl/sourceControlDefinitions.ts` supplies canonical repository identity. `git/GitManager.ts` owns automatic PR discovery and cached provider selection. Panel sync can omit PR lookup. Git actions with the default writer defer provider lookup until repository conventions need to identify a custom Claude instance. Explicit writer selection and style resolution reuse the same provider snapshot. PR worktree reuse follows upstream's resolved local branch. Fork PRs use their PR-specific branch even when a sibling worktree holds the same head name. `packages/source-control-core/src/server/SourceControlProvider.ts` allows repository-wide listing without a head selector. Provider packages and `SourceControlHost` own authentication, host selection, cooldowns and sanitized failures.
- `AzureDevOpsCli.ts` keeps the selected organization, project and repository and encodes a source branch only when supplied. `GitLabCli.ts` preserves repository routing and optional source filtering across pages. `ForgejoSourceControlProvider.ts` supports unfiltered paging and normalized selected-head matching. `OriginSourceControlProvider.ts` omits the head query for repository-wide reads. `TanStackSourceSourceControlProvider.ts` pages by cursor and keeps state and owner filtering. Bitbucket Data Center supports repository-wide listings when no source branch is selected. Provider avatar lookup is opt-in for GitHub, GitLab, Azure DevOps and Bitbucket. `SourceControlSettings.tsx` and the publish dialog use the owning environment's offered providers.
- `sidebar/conversationItemStyles.ts`, `ThreadHoverCard.tsx` and `ui/tooltip.tsx` supply row states, metadata, anchored hover cards and wrapping. A checked file stays visually idle until hovered or expanded. `sidebar/SidebarThreadRow.tsx` uses `WorkingIndicator` once per working row and leaves announcements to `BackgroundThreadAnnouncer.tsx`. `HistorySwipeNavigation.tsx` respects the panel's `data-history-swipe="disabled"` boundary while allowing wheel scrolling.
- Machine labels in rows and hover cards as well as commit and stash titles use `textDirection`. The commit and stash message fields use automatic direction while typing. Panel copy uses tagged messages and plural helpers in all 11 web catalogs. Paths, commit text and server errors display verbatim. Ref labels and confirmations escape non-ASCII whitespace. Mobile's atom callbacks retain their registry typing and `use-selected-thread-git-actions.ts` suppresses error toasts for interruption-only results.
- `oxlint-plugin-t3code/legacy-mock-soup-allowlist.json` covers the five panel service suites, the panel fetch browser suite and the Bitbucket and Cursor Origin provider suites. Keep new tests free of new mocks.

See [SOURCE_CONTROL.md](SOURCE_CONTROL.md) for precise rules on selected paths, force sync, branch deletion, history, pagination and errors.

### Integration on main

Cross-environment Project Actions supplies action targets, destination checks and terminal focus. Version Control has no separate environment script menu. The shared v17 layout carries checkout-scoped File tabs and selected destination panes. Core RPC groups retain archive membership lookups and conditional terminal writes alongside a separate Version Control group with the same authorization and instrumentation. The web catalogs contain both sets of messages. Version Control uses the shared `writeTextToClipboard` fallback for paths, refs, commit details and errors when browser clipboard writes fail.

Fetch-all compares refs inside the shared cache. Equal readings expire the branch lists without resetting idle polling, including when a remote exits with an error. Changed symbolic targets, uncertain readings and interruptions require full invalidation. The final scan remains interruptible. Panel failures retain Git error details and hook-specific guidance. Recovery warnings survive refresh and point at the affected checkout. Read-only scans isolate LFS writes and remove temporary storage on cancellation. Panel tests use the shared background policy layer and typed VCS stories.

Returning to rendered Markdown clears only the current reveal request for that path and checkout. The panel retains selected-path operation checks even through linked folders. A full staged merge remains available. The branch’s `SOURCE_CONTROL.md` is tracked on main and base/fork.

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

This branch points local iOS development signing at Apple team `6JGX8M7Z3L` instead of upstream's T3 Tools team. This is local-development glue, independent of the Version Control panel customization and the Expo/EAS project ownership above.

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

If upstream changes the mobile Apple team id or Personal Team build path, preserve team `6JGX8M7Z3L`, the `com.quicksaver.t3code.dev` local development bundle id, and the reduced-capability Personal Team behavior unless the fork intentionally moves to another Apple team. Keep this ownership override separate from Version Control panel documentation and behavior.

Primary file:

- `apps/mobile/app.config.ts`

Mobile configuration tests preserve the fork signing team independently of upstream hosted app-link associations. Upstream hosted domains authorize upstream-signed apps; a locally signed fork is not added to those associations by its configuration.

## Human Preview Screenshot Restoration (Retired)

**Worktree branch:** `none`

[PR #36671](https://github.com/pingdotgg/t3code/pull/36671) merged on 2026-11-14 as `8a45c51d8b2796ebda1621e51becef1645e41f70`. This human Screenshot customization is retired from local fork assembly. Do not restore its worktree, protection or integration input without a new user request.

Origin retains `fix/desktop-human-background-screenshots` at the final maintainer head `dab0ad7d715a5027c010735b6c9cc89bf71b6c97`, `fix/restore-preview-background-screenshots` at `e89758f287e5d01953bafebbd26fb53765f37613`, and the original `fix/preview-background-screenshots`. Earlier exact source revisions, including the superseded unpublished review fix, are recoverable under `origin/recovery/screenshot-retirement-20261114/`. These are historical recovery sources, not fork assembly inputs.

## Detachable Panels

**Worktree branch:** `feat/detachable-panels` at `014582ebcc` above `base/main`, with tracking intentionally unset.

### Ownership and movement

A thread has one workspace and can have several independent panel windows. Each panel belongs to an environment, thread and surface. The location of the chat can change without changing the panel's identity, bounds or native window.

- **Detach first.** Open a tab in its own window, then pop out the thread. The tab's placeholder follows the thread. **Re-attach** selects the tab, opens the right panel and raises the pop-out, even if the main window now shows a different chat.
- **Pop out first.** Detach a tab from the pop-out, then choose **Return to main window** or **Bring back here**. The tab's window stays separate. **Re-attach** now targets the main window.
- Closing a thread pop-out leaves the main window on its current route. If it shows the same thread, the detached panels stay visible. Otherwise they hide until the thread is visible again. Switching the main chat, opening a draft or visiting Issues or Pull Requests leaves other visible pop-outs' panels alone. Settings and Usage overlay the chat and keep its panel windows visible.
- Explicitly opening an already detached file or panel, selecting its tab, choosing **Show window** or requesting another detach focuses the existing window. An agent reveal or automatic pull request relink can restore a minimized window without taking focus. An open from a workflow run first leads to the thread’s page, then focuses the detached window once that page’s chat owns it. **Move back to panel** and **Re-attach** have the same effect.
- Closing a panel window requests the tab's normal close, including any terminal confirmation in that window. Reopening an eligible closed tab restores its detached state and bounds. Quitting, reloading or losing the renderer closes native windows without closing their tabs. On relaunch, a thread restores its windows when first shown. Archiving or deleting the thread removes its detached entries.

Detaching is available for a server thread's terminal, Files, individual files, diffs, pull requests, Linked items, browser tabs and connected devices. Drafts, embedded conversations, background chats, browser and device pickers, side chats, subagents, linked threads and issues have no detach action. A browser or device can float over chat only while attached. On macOS, showing a panel while T3 Code is in full screen can switch to the panel's own full-screen space.

### Native windows and renderer lifetime

- `apps/desktop/src/window/DesktopWindow.ts` uses the existing `allowThreadPopout(name)` IPC for both window types. The main renderer's top frame authorizes one named `about:blank` open. The open handler consumes that name before choosing window options. Cancelling a pending detach retires its name through the normal panel close request. Committed navigation clears unused names. A panel prefix alone gives no permission.
- `DetachedPanelWindows.ts` handles admitted `t3-detached-panel:` names and denies opens during quit. A panel has its own native frame, no parent, no app preload, context isolation, sandboxing and webview support. Restored bounds must leave the title bar on a connected display. `sync` shows windows without focus and preserves minimization across hiding. `focus` restores and raises a window. An app-initiated close bypasses the user close request.
- `backgroundThrottling.ts` keeps a set of named holds per main `WebContents`. `first-reveal`, `thread-popouts`, `frame-capture` and `detached-panels` release independently. The panel hold covers any visible, non-minimized panel. Chromium can throttle the main page only after the last hold ends because that page drives every portal.
- `apps/web/src/detachedPanels/DetachedPanelsHost.tsx` tracks threads shown this session separately from currently mounted owners. Each visible `ChatView` registers its own close handler by scoped thread key. This keeps native windows alive as ownership moves and routes close requests to the right chat. Pending opens are deduplicated by window name. An open failure returns the tab to the panel.
- `detachedPanelStore.ts` persists scoped thread key, surface ID and bounds in `t3code:detached-panels:v1`. Components subscribe to membership so window moves do not redraw the chat. `rightPanelStore.surfaceActivation` signals explicit opens and repeated selections. A change to the same thread’s user action revision distinguishes a focus request from an agent reveal. A user open for a thread that no visible chat owns waits in `windowsToFocus` until a chat claims it. Upstream’s `openPanelInPlace` only stops the move to the thread’s page and does not mark an open as automatic, so the pull request relink also passes `automatic`. For in-place file or folder navigation, `replaces` transfers detachment and bounds before the old surface is pruned. For successive single clicks in a detached explorer, check the final tab list after preview substitution to identify the replaced source. A docked explorer reuses only a docked preview. Each detached preview reuses its own slot. Reattaching a preview keeps the returning file if another reusable preview is already docked. An already-detached destination keeps its own window.

### Documents, input and browser guests

Tab and Shift+Tab traverse each detached browser toolbar and page within their own document. The separate webview root stays out of the application tab order.

Browser title changes update the owning detached frame. Clipboard retry, tooltip focus, PNG export and terminal resize use the active document. Detached windows participate in broadcast privacy, concealment, quit shortcuts and quit confirmation.

- `apps/web/src/lib/popupDocument.ts` mirrors stylesheet links, inline styles in document order, theme CSS and root attributes into both popup types. Each document needs its own constructed theme sheet. Thread pop-outs track their own window controls overlay and create nodes through the main document for cross-window type checks. Panels mirror body attributes and keep native element factories for Electron webviews and Pierre custom elements.
- `DetachedPanelSurfaces.tsx` renders the existing panel content with its own surface ID and visibility. `DetachedPanelPortal.tsx` supplies the owner window, popup container and shared tooltip provider. The app-lifetime panel host keeps each window's confirmation queue mounted when its chat moves or returns. Closing the panel or hiding it because its thread is no longer shown cancels pending confirmations. Dialog focus restoration captures the opener in the active document, including buttons adopted into thread pop-outs. Keep input composition tracking in both guest hosts. Use the owning document for selection, clipboard, fonts, pixel ratio, resize observation and animation frames. `detachedCustomElements.ts` registers Pierre's diff element and local styles in each panel. The Pierre patch creates CodeView hosts in the preview document. Upstream’s virtualized `SourceSelection` serves file previews and diffs, and its ranges and tree walkers must come from the row’s document.
- `ChatView.tsx` routes panel shortcuts in the originating window. Terminal operations require terminal focus and permission. Splitting acts on that surface. A new terminal opens in the owning chat. Detached destination terminals format their mixed-direction action labels for close confirmation in the originating window. `lib/cycleThreadTerminal.ts` follows tab and split order from the focused terminal, preserves the docked selection when cycling between detached windows, and opens the owning panel for a docked destination. Native menu filtering keeps app-wide accelerators from acting on the main window.
- Electron destroys a webview moved between documents. `browser/ElectronBrowserHost.tsx` keeps a desktop-hosted page in the main document while attached or in the panel's independent webview root while detached. Moving or hiding the thread leaves that guest alive. Explicitly detaching or reattaching the browser reloads the page. A reattached browser in a thread pop-out therefore shows the same fallback as any attached desktop-hosted tab.
- `browser/BrowserSurfaceSlot.tsx` offers **Open in new window** to view the browser separately or **Return to main window to view browser** to bring the thread to the existing guest. Server-streamed pages use a separate rendering path. `previewMiniPlayerStore.ts` excludes detached sources. Detaching a browser also closes its floating preview by environment, source thread and surface, even on a side chat’s former host.
- `apps/desktop/src/preview/Manager.ts` registers detached webview hosts with the same guest protections as the main window. Detached URL focus and unhandled find and zoom commands carry the runtime tab ID. `PreviewView.tsx` and `previewActionBus.ts` dispatch to the owning window. A visible guest reports capture readiness on its own animation frames. Hidden guests use the main window's frames to avoid waiting on a suspended document.

### Integration on main

Detached panels and thread windows dispose their document’s pen tracking and active contacts when they close. Ghostty creates accessible output and its live region in the canvas’s own document. Detached tooltip tests include pointer movement over the trigger.

The shared panel renderer supplies the docked Version Control surface and uses the active Git ref to refresh files in docked and detached windows. A detached Files window follows the replaced surface using checkout-scoped file IDs. The custom frontend protocol fixture supplies the same panel API as other window fixtures. The replacement tests follow two previews in a sibling checkout and distinguish detached previews from docked previews after reload. Detached terminal actions address the originating surface, its destination grant, project, checkout and shell. `launchTerminal` in `apps/web/src/components/terminal/useThreadTerminalActions.ts` takes that destination. The panels branch does not touch this file, so a rebuild can lose the parameter without a conflict. Cycling between windows identifies a pane by its surface and terminal ID and skips unavailable destinations. Closing a split confirms in the originating window and retains focus in the surviving pane.

## Magi Skill System

**Worktree branch:** `none`

Magi weighted consensus no longer has fork code. It runs entirely as the `$magi` skill system in `~/.codex/skills` (`magi`, its review workflows and the `personality-*` lenses), whose `scripts/magi.ts` keeps each run in a per-machine store and dispatches participants as ordinary T3 delegated tasks. With its branch retired, keep registering the published Magi migrations when assembling main, with bodies taken from the previous main tip: IDs 72 `MagiV2Projections`, 73 `MagiV2ArmClearingAndParticipants` and 86 `MagiAgentOnly`, as listed under Published Database Compatibility. Fresh databases replay the same sequence. Standalone `base/fork` runs `183_DropMagiTables.ts` after upstream 182 `WorkflowStepMessage`. The cleanup keeps its published ID 95 on assembled `main`. Migration 86 keeps its published prompt conversion in `Migrations/magiArbitratorPrompt.ts`, including the frozen default text, so replay does not depend on the retired Magi runtime or current contracts.

After every upstream update, recheck that system for incompatibilities or stale instructions introduced by the update: `orchestrator_capabilities` targets and options, async `delegate_task` dispatch and completion waking, fresh delegates for each review and confirming turn with prior findings and objections carried in the brief, and participants' ability to run `magi.ts respond` and write its run directory. Adjust the skills or the script in `~/.codex` when any of these changed.

## Upstream Update Guidance

When updating from upstream, keep these local behaviors unless upstream has an equivalent implementation:

1. Version Control remains a web/desktop singleton beside pull-request, File, Device, and preview/browser state. Preserve its web/desktop merged multi-environment list with deduplicated tracked branches and spread fetch/pull, coordinated clean-peer fast-forward after push, stat-preserving selected-commit index, cwd-correct File routing, context-keyed state, subscription-acknowledged metadata queue, request-scoped errors, process-shared caches, and transport-safe error wrapping unless `upstream/main` is equivalent; use `SOURCE_CONTROL.md` as the source of truth.
2. Version Control idle-power safeguards retain native-first canonical path identity, exact 15-second, 30-second, or disabled Git status intervals, one-minute, five-minute, or disabled all-remotes intervals, shared lock and power/visibility/activity gating, ignored `.git` churn, batched ignored-path classification, batched snapshot-wide enrichment, and explicit Fetch.
3. Version Control checked-out branch labels preserve worktree paths through porcelain-first parsing and old-Git fallbacks; sync and undo target the owning checkout, while checkout and deletion stay disabled for branches owned by an existing worktree; deletion limits stale worktree cleanup to the selected branch and only removes registrations whose directory is gone.
4. Thread source-control metadata update failures remain visible without clearing unrelated thread errors.
5. Mobile EAS owner, project id, and OTA updates URL remain pointed at the same local Expo project used for installable preview builds unless deliberately changed.
6. Mobile iOS development signing remains pointed at Apple team `6JGX8M7Z3L` unless deliberately changed.
7. Source Control default branch detection honors the status-reported default branch before falling back to `main` or `master`.
8. Pending-task edit/submit helpers keep edited queued tasks from being resurrected after deletion/delivery, keep edit-session ownership from racing across reopen/exit, persist unsendable cleared edits instead of sending stale text after restart, and avoid reusing stale queued workspace metadata when a pending task is retargeted.
9. Source-control metadata writes are serialized per thread and only the newest enqueued request applies, so stale Git-action results cannot overwrite newer branch/worktree metadata; V2's `thread.metadata.update` has no expected-branch compare-and-swap.
10. Desktop and mobile verification retain host-local capacities and request-scoped cross-host racing. Web servers remain unconstrained, while integrated web UI automation uses one desktop slot on its browser host.
11. Persisted generation-aware Git ref caching and mutation invalidation, interruption-safe preview listener acknowledgements, listener-specific projections, exact known-server polling cadence, incremental Version Control snapshots, and common-directory fetch deduplication retain their branch ownership unless upstream is equivalent.
12. Core projection migrations preserve published ids 33 through 68, ensure lineage before the id-34 root backfill, normalize only exact divergent markers before canonical replay, and register upstream and branch migrations after 68 as listed under Published Database Compatibility. All migrations use `effect_sql_migrations`; migration 60 removes the abandoned experimental Magi ledger after restoring any missing canonical Magi rows.
13. Worktree-local dev state, single-origin browser proxying, Tailscale sharing, and browser-safe port selection remain integrated with the fork's IPv4 desktop/server paths, explicit desktop HMR URL handling, and desktop/mobile runtime coordination.
14. Mobile verification uses the Device panel, exact AgentDevice target arguments, Expo deep-link or Nitro in-app pairing, and host-local leases through cache preparation and teardown. Local Windows Expo builds retain the wrapper's short-path and dependency-order safeguards for ABI-specific assembly; direct Expo emulator builds remain available. Cached Expo iOS simulator clients keep upstream's bundle id and full capabilities; Personal Team local builds keep their matching native/Metro configuration.
15. Preview cleanup follows authoritative archive/delete/unarchive and generation-aware shell lifecycle signals, while background mini-player presentation remains independent from the singleton Source Control surface.
16. An open pairing page accepts each new pairing link delivered to it and serializes tokens that arrive while an exchange is pending.
17. Archive remains distinct from settle and root-only in the default Sidebar and chat header, using upstream's `threadRuntimeCanArchive` eligibility. One process-wide coordinator holds reservations from confirmation through mutation; `Archive all` covers the complete settled scope, including paged and pinned-settled rows. Waiters receive completed successes and eligibility skips while failed, cancelled, and unattempted work stays retryable.
18. Mobile Git checkout failures remain visible and retryable, while interrupt-only outcomes stay silent.

## Retirement Criteria

If `NotReadableError` is reported during preview captures, alert the user to check whether the retired patch on `origin/fix/preview-recording-unreadable-start` at `9d684819d592` would address it.

These local patches can be removed when upstream provides the equivalent, superseding, or overriding behavior. Retiring a customization removes its entire section and cross-references from this file.

When retiring the local changes, remove the corresponding tests; expect upstream behavior to be tested by upstream incoming tests as well; we do not test or concern ourselves with validating upstream.
