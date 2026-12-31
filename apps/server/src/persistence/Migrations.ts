import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Migrator from "effect/sql/Migrator";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import * as CliError from "effect/cli/CliError";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";
import {
  DATABASE_MIGRATIONS_FINISHED_MESSAGE,
  DATABASE_MIGRATIONS_STARTED_MESSAGE,
  formatDatabaseMigrationProgress,
} from "@t3tools/shared/databaseMigrationLog";
import {
  reconciledV2PreviewHistory,
  reconcileV2PreviewMigration,
} from "./reconcileV2PreviewMigration.ts";

export const migrationEntries = [
  [1, "OrchestrationEvents", () => import("./Migrations/001_OrchestrationEvents.ts")],
  [
    2,
    "OrchestrationCommandReceipts",
    () => import("./Migrations/002_OrchestrationCommandReceipts.ts"),
  ],
  [3, "CheckpointDiffBlobs", () => import("./Migrations/003_CheckpointDiffBlobs.ts")],
  [4, "ProviderSessionRuntime", () => import("./Migrations/004_ProviderSessionRuntime.ts")],
  [5, "Projections", () => import("./Migrations/005_Projections.ts")],
  [
    6,
    "ProjectionThreadSessionRuntimeModeColumns",
    () => import("./Migrations/006_ProjectionThreadSessionRuntimeModeColumns.ts"),
  ],
  [
    7,
    "ProjectionThreadMessageAttachments",
    () => import("./Migrations/007_ProjectionThreadMessageAttachments.ts"),
  ],
  [
    8,
    "ProjectionThreadActivitySequence",
    () => import("./Migrations/008_ProjectionThreadActivitySequence.ts"),
  ],
  [9, "ProviderSessionRuntimeMode", () => import("./Migrations/009_ProviderSessionRuntimeMode.ts")],
  [
    10,
    "ProjectionThreadsRuntimeMode",
    () => import("./Migrations/010_ProjectionThreadsRuntimeMode.ts"),
  ],
  [
    11,
    "OrchestrationThreadCreatedRuntimeMode",
    () => import("./Migrations/011_OrchestrationThreadCreatedRuntimeMode.ts"),
  ],
  [
    12,
    "ProjectionThreadsInteractionMode",
    () => import("./Migrations/012_ProjectionThreadsInteractionMode.ts"),
  ],
  [
    13,
    "ProjectionThreadProposedPlans",
    () => import("./Migrations/013_ProjectionThreadProposedPlans.ts"),
  ],
  [
    14,
    "ProjectionThreadProposedPlanImplementation",
    () => import("./Migrations/014_ProjectionThreadProposedPlanImplementation.ts"),
  ],
  [
    15,
    "ProjectionTurnsSourceProposedPlan",
    () => import("./Migrations/015_ProjectionTurnsSourceProposedPlan.ts"),
  ],
  [
    16,
    "CanonicalizeModelSelections",
    () => import("./Migrations/016_CanonicalizeModelSelections.ts"),
  ],
  [
    17,
    "ProjectionThreadsArchivedAt",
    () => import("./Migrations/017_ProjectionThreadsArchivedAt.ts"),
  ],
  [
    18,
    "ProjectionThreadsArchivedAtIndex",
    () => import("./Migrations/018_ProjectionThreadsArchivedAtIndex.ts"),
  ],
  [
    19,
    "ProjectionSnapshotLookupIndexes",
    () => import("./Migrations/019_ProjectionSnapshotLookupIndexes.ts"),
  ],
  [20, "AuthAccessManagement", () => import("./Migrations/020_AuthAccessManagement.ts")],
  [21, "AuthSessionClientMetadata", () => import("./Migrations/021_AuthSessionClientMetadata.ts")],
  [
    22,
    "AuthSessionLastConnectedAt",
    () => import("./Migrations/022_AuthSessionLastConnectedAt.ts"),
  ],
  [
    23,
    "ProjectionThreadShellSummary",
    () => import("./Migrations/023_ProjectionThreadShellSummary.ts"),
  ],
  [
    24,
    "BackfillProjectionThreadShellSummary",
    () => import("./Migrations/024_BackfillProjectionThreadShellSummary.ts"),
  ],
  [
    25,
    "CleanupInvalidProjectionPendingApprovals",
    () => import("./Migrations/025_CleanupInvalidProjectionPendingApprovals.ts"),
  ],
  [
    26,
    "CanonicalizeModelSelectionOptions",
    () => import("./Migrations/026_CanonicalizeModelSelectionOptions.ts"),
  ],
  [
    27,
    "ProviderSessionRuntimeInstanceId",
    () => import("./Migrations/027_ProviderSessionRuntimeInstanceId.ts"),
  ],
  [
    28,
    "ProjectionThreadSessionInstanceId",
    () => import("./Migrations/028_ProjectionThreadSessionInstanceId.ts"),
  ],
  [
    29,
    "ProjectionThreadDetailOrderingIndexes",
    () => import("./Migrations/029_ProjectionThreadDetailOrderingIndexes.ts"),
  ],
  [
    30,
    "ProjectionThreadShellArchiveIndexes",
    () => import("./Migrations/030_ProjectionThreadShellArchiveIndexes.ts"),
  ],
  [31, "AuthAuthorizationScopes", () => import("./Migrations/031_AuthAuthorizationScopes.ts")],
  [
    32,
    "AuthPairingProofKeyThumbprint",
    () => import("./Migrations/032_AuthPairingProofKeyThumbprint.ts"),
  ],
  [
    33,
    "ProjectionThreadParentRelation",
    () => import("./Migrations/033_ProjectionThreadParentRelation.ts"),
  ],
  [
    34,
    "BackfillEmptyProjectionThreadRootIds",
    () => import("./Migrations/034_BackfillEmptyProjectionThreadRootIds.ts"),
  ],
  [35, "ThreadColdArchive", () => import("./Migrations/035_ThreadColdArchive.ts")],
  [36, "DeletedThreadCleanupQueue", () => import("./Migrations/036_DeletedThreadCleanupQueue.ts")],
  [37, "SubagentColdArchiveGlue", () => import("./Migrations/037_SubagentColdArchiveGlue.ts")],
  [38, "ProjectionThreadsSettled", () => import("./Migrations/038_ProjectionThreadsSettled.ts")],
  [39, "ProjectionThreadsSnoozed", () => import("./Migrations/039_ProjectionThreadsSnoozed.ts")],
  [
    40,
    "ProjectionThreadTitleRegeneration",
    () => import("./Migrations/040_ProjectionThreadTitleRegeneration.ts"),
  ],
  [
    41,
    "ThreadColdArchiveCompatibility",
    () => import("./Migrations/041_ThreadColdArchiveCompatibility.ts"),
  ],
  [42, "ProjectionThreadsPinned", () => import("./Migrations/042_ProjectionThreadsPinned.ts")],
  [
    43,
    "ProjectionTurnsKeysetIndex",
    () => import("./Migrations/043_ProjectionTurnsKeysetIndex.ts"),
  ],
  [
    44,
    "ProjectionThreadsPinOrderKey",
    () => import("./Migrations/044_ProjectionThreadsPinOrderKey.ts"),
  ],
  [
    45,
    "ProjectionProjectsDefaultThreadEnvMode",
    () => import("./Migrations/045_ProjectionProjectsDefaultThreadEnvMode.ts"),
  ],
  [
    46,
    "ProjectionProjectFaviconPath",
    () => import("./Migrations/046_ProjectionProjectFaviconPath.ts"),
  ],
  [
    47,
    "ThreadStorageLifecycleCompatibility",
    () => import("./Migrations/047_ThreadStorageLifecycleCompatibility.ts"),
  ],
  [48, "MagiProjections", () => import("./Migrations/048_MagiProjections.ts")],
  [
    49,
    "MagiActiveConversationUniqueness",
    () => import("./Migrations/049_MagiActiveConversationUniqueness.ts"),
  ],
  [50, "MagiProposalTerminology", () => import("./Migrations/050_MagiProposalTerminology.ts")],
  [51, "MagiThreadColdArchiveGlue", () => import("./Migrations/051_MagiThreadColdArchiveGlue.ts")],
  [
    52,
    "AuthSessionClientConnection",
    () => import("./Migrations/052_AuthSessionClientConnection.ts"),
  ],
  [
    53,
    "ProjectionThreadLinkedPullRequest",
    () => import("./Migrations/053_ProjectionThreadLinkedPullRequest.ts"),
  ],
  [
    54,
    "ProjectionThreadsUnsettledAt",
    () => import("./Migrations/054_ProjectionThreadsUnsettledAt.ts"),
  ],
  [
    55,
    "ClearAutomaticProjectModelDefaults",
    () => import("./Migrations/055_ClearAutomaticProjectModelDefaults.ts"),
  ],
  [
    56,
    "ProjectionProjectsAutoPull",
    () => import("./Migrations/056_ProjectionProjectsAutoPull.ts"),
  ],
  [
    57,
    "ProjectionThreadLineageConvergenceAfterUpstreamTail",
    () => import("./Migrations/057_ProjectionThreadLineageConvergenceAfterUpstreamTail.ts"),
  ],
  [
    58,
    "RepairAutomaticSettlementTimestamps",
    () => import("./Migrations/058_RepairAutomaticSettlementTimestamps.ts"),
  ],
  [59, "ProjectionProjectIcon", () => import("./Migrations/059_ProjectionProjectIcon.ts")],
  [
    60,
    "MagiCoreMigrationCompatibility",
    () => import("./Migrations/060_MagiCoreMigrationCompatibility.ts"),
  ],
  [
    61,
    "ProjectionThreadBranchPullRequest",
    () => import("./Migrations/061_ProjectionThreadBranchPullRequest.ts"),
  ],
  [
    62,
    "ProjectionThreadsActiveOrderKey",
    () => import("./Migrations/062_ProjectionThreadsActiveOrderKey.ts"),
  ],
  [
    63,
    "ProjectionThreadPullRequests",
    () => import("./Migrations/063_ProjectionThreadPullRequests.ts"),
  ],
  [
    64,
    "ProjectionThreadMessageContext",
    () => import("./Migrations/064_ProjectionThreadMessageContext.ts"),
  ],
  [
    65,
    "ProjectionThreadTitleState",
    () => import("./Migrations/065_ProjectionThreadTitleState.ts"),
  ],
  [66, "PullRequestFilesViewed", () => import("./Migrations/066_PullRequestFilesViewed.ts")],
  [
    67,
    "ProjectionThreadsAutoSettleDisabledAt",
    () => import("./Migrations/067_ProjectionThreadsAutoSettleDisabledAt.ts"),
  ],
  [68, "MagiNativeOwnerUniqueness", () => import("./Migrations/068_MagiNativeOwnerUniqueness.ts")],
  // Upstream 55 and 56. Upstream V2 previews released OrchestrationV2 as 53 and 54;
  // reconcileV2PreviewMigration and the upstream-ledger normalization below preserve
  // their ledger. Preserve this migration's schema. Future V2 schema changes need new
  // migrations.
  [69, "OrchestrationV2", () => import("./Migrations/055_OrchestrationV2.ts")],
  [
    70,
    "RemoveRedundantProjectionIndexes",
    () => import("./Migrations/056_RemoveRedundantProjectionIndexes.ts"),
  ],
  [71, "ThreadStorageLifecycle", () => import("./Migrations/071_ThreadStorageLifecycle.ts")],
  [72, "MagiV2Projections", () => import("./Migrations/057_MagiProjections.ts")],
  [
    73,
    "MagiV2ArmClearingAndParticipants",
    () => import("./Migrations/073_MagiV2ArmClearingAndParticipants.ts"),
  ],
  [74, "ScheduledTaskWebhooks", () => import("./Migrations/057_ScheduledTaskWebhooks.ts")],
  [75, "WebhookRelayDeliveries", () => import("./Migrations/058_WebhookRelayDeliveries.ts")],
  [76, "McpAppModelContext", () => import("./Migrations/059_McpAppModelContext.ts")],
  [
    77,
    "ThreadSnapshotWindowIndexes",
    () => import("./Migrations/060_ThreadSnapshotWindowIndexes.ts"),
  ],
  [78, "PullRequestReviewGuides", () => import("./Migrations/061_PullRequestReviewGuides.ts")],
  [79, "ThreadFailureLookupIndex", () => import("./Migrations/062_ThreadFailureLookupIndex.ts")],
  [80, "DropUnusedV1Projections", () => import("./Migrations/063_DropUnusedV1Projections.ts")],
  [
    81,
    "CanonicalizeThreadPullRequestLinks",
    () => import("./Migrations/064_CanonicalizeThreadPullRequestLinks.ts"),
  ],
  [82, "CodexUsageNativeTurnIndex", () => import("./Migrations/065_CodexUsageNativeTurnIndex.ts")],
  [
    83,
    "RepairClientSettlementTimestamps",
    () => import("./Migrations/066_RepairClientSettlementTimestamps.ts"),
  ],
  [84, "WebhookDedupe", () => import("./Migrations/067_WebhookDedupe.ts")],
  [85, "ShellStopRequestIndex", () => import("./Migrations/068_ShellStopRequestIndex.ts")],
  [86, "MagiAgentOnly", () => import("./Migrations/086_MagiAgentOnly.ts")],
  [87, "ThreadMessageSearch", () => import("./Migrations/069_ThreadMessageSearch.ts")],
  [88, "PeerLinks", () => import("./Migrations/070_PeerLinks.ts")],
  [89, "PeerLinkFence", () => import("./Migrations/071_PeerLinkFence.ts")],
  [90, "WaitingLinkRequestIndex", () => import("./Migrations/072_WaitingLinkRequestIndex.ts")],
  [91, "ActiveTurnItemIndexes", () => import("./Migrations/073_ActiveTurnItemIndexes.ts")],
  [
    92,
    "ExcludeAttachmentPlaceholdersFromSearch",
    () => import("./Migrations/074_ExcludeAttachmentPlaceholdersFromSearch.ts"),
  ],
  [93, "SubagentDeliveryState", () => import("./Migrations/093_SubagentDeliveryState.ts")],
  [
    94,
    "ProjectionProjectsPinArchive",
    () => import("./Migrations/076_ProjectionProjectsPinArchive.ts"),
  ],
  [95, "DropMagiTables", () => import("./Migrations/136_DropMagiTables.ts")],
  [
    96,
    "RepairBooleanSettledOverride",
    () => import("./Migrations/077_RepairBooleanSettledOverride.ts"),
  ],
  [
    97,
    "DropOrchestrationEventCorrelationIndex",
    () => import("./Migrations/078_DropOrchestrationEventCorrelationIndex.ts"),
  ],
  [98, "DelegatedRecoveryIndexes", () => import("./Migrations/079_DelegatedRecoveryIndexes.ts")],
  [99, "ScheduledTaskThreadMode", () => import("./Migrations/080_ScheduledTaskThreadMode.ts")],
  [
    100,
    "ProjectionMessageSearchText",
    () => import("./Migrations/081_ProjectionMessageSearchText.ts"),
  ],
  [101, "TurnItemConversationIndex", () => import("./Migrations/082_TurnItemConversationIndex.ts")],
  [102, "CommandReadIndexes", () => import("./Migrations/083_CommandReadIndexes.ts")],
  [103, "LastExecutedRunIndex", () => import("./Migrations/084_LastExecutedRunIndex.ts")],
  [104, "TurnItemCounts", () => import("./Migrations/085_TurnItemCounts.ts")],
  [105, "QueuedTurnInputIndex", () => import("./Migrations/086_QueuedTurnInputIndex.ts")],
  [
    106,
    "ProjectionProjectsCustomTitle",
    () => import("./Migrations/087_ProjectionProjectsCustomTitle.ts"),
  ],
  [107, "TurnItemTypeStatusIndex", () => import("./Migrations/088_TurnItemTypeStatusIndex.ts")],
  [108, "ShellThreadReadIndexes", () => import("./Migrations/089_ShellThreadReadIndexes.ts")],
  [109, "AuthConnectDevices", () => import("./Migrations/090_AuthConnectDevices.ts")],
  [110, "AuthConnectDeniedRequests", () => import("./Migrations/091_AuthConnectDeniedRequests.ts")],
  [
    111,
    "QueuedTurnInputIndexJsonValid",
    () => import("./Migrations/092_QueuedTurnInputIndexJsonValid.ts"),
  ],
  [112, "ProviderTurnAttemptIndex", () => import("./Migrations/093_ProviderTurnAttemptIndex.ts")],
  [
    113,
    "TurnItemMessageOrdinalIndex",
    () => import("./Migrations/094_TurnItemMessageOrdinalIndex.ts"),
  ],
  [114, "TurnItemInlineWorkOutput", () => import("./Migrations/095_TurnItemInlineWorkOutput.ts")],
  [
    115,
    "RepairStaleTitleRegeneration",
    () => import("./Migrations/096_RepairStaleTitleRegeneration.ts"),
  ],
  [116, "IssueTrackerBindings", () => import("./Migrations/097_IssueTrackerBindings.ts")],
  [117, "ActiveShellIndexIndexes", () => import("./Migrations/098_ActiveShellIndexIndexes.ts")],
  [118, "BackgroundRecoveryIndexes", () => import("./Migrations/099_BackgroundRecoveryIndexes.ts")],
  [119, "TurnStartReadIndexes", () => import("./Migrations/100_TurnStartReadIndexes.ts")],
  [120, "DelegatedTaskReadIndexes", () => import("./Migrations/101_DelegatedTaskReadIndexes.ts")],
  [121, "ThreadItemCounts", () => import("./Migrations/102_ThreadItemCounts.ts")],
  [
    122,
    "IssueTrackerAdditionalScopes",
    () => import("./Migrations/103_IssueTrackerAdditionalScopes.ts"),
  ],
  [
    123,
    "ProjectionProjectsTrackedFolders",
    () => import("./Migrations/104_ProjectionProjectsTrackedFolders.ts"),
  ],
  [124, "TaskFolders", () => import("./Migrations/105_TaskFolders.ts")],
  [
    125,
    "CommandReceiptArchiveSource",
    () => import("./Migrations/106_CommandReceiptArchiveSource.ts"),
  ],
  [126, "WorktreePathKeyIndex", () => import("./Migrations/106_WorktreePathKeyIndex.ts")],
  [127, "DeferredSlashCommandIndex", () => import("./Migrations/107_DeferredSlashCommandIndex.ts")],
  [128, "AgentFeedback", () => import("./Migrations/108_AgentFeedback.ts")],
  [129, "IssueTrackerAccounts", () => import("./Migrations/109_IssueTrackerAccounts.ts")],
  [130, "Workflows", () => import("./Migrations/110_Workflows.ts")],
  [131, "SupersededRunAttemptIndex", () => import("./Migrations/111_SupersededRunAttemptIndex.ts")],
  [132, "LayoutCommandApprovals", () => import("./Migrations/112_LayoutCommandApprovals.ts")],
  [133, "WorkflowSkippedRuns", () => import("./Migrations/113_WorkflowSkippedRuns.ts")],
  [134, "WorkflowRunIndexes", () => import("./Migrations/114_WorkflowRunIndexes.ts")],
  [135, "WorkflowRunTags", () => import("./Migrations/115_WorkflowRunTags.ts")],
  [136, "ForkHistoryMembership", () => import("./Migrations/116_ForkHistoryMembership.ts")],
  [137, "WorkflowMailSender", () => import("./Migrations/117_WorkflowMailSender.ts")],
  [138, "WorkflowPools", () => import("./Migrations/118_WorkflowPools.ts")],
  [139, "WorkflowRunSubject", () => import("./Migrations/119_WorkflowRunSubject.ts")],
  [
    140,
    "PeerLinkReachabilityErrors",
    () => import("./Migrations/120_PeerLinkReachabilityErrors.ts"),
  ],
  [141, "AgentFeedbackErrorCode", () => import("./Migrations/121_AgentFeedbackErrorCode.ts")],
  [142, "WorkflowOpenedRunReceipts", () => import("./Migrations/122_WorkflowOpenedRunReceipts.ts")],
  [143, "WorkflowRunTagIndex", () => import("./Migrations/123_WorkflowRunTagIndex.ts")],
  [144, "PullRequestThreadIndex", () => import("./Migrations/124_PullRequestThreadIndex.ts")],
  [
    145,
    "WorkflowRunReferenceLookup",
    () => import("./Migrations/125_WorkflowRunReferenceLookup.ts"),
  ],
  [
    146,
    "ScheduledTaskPendingOutcome",
    () => import("./Migrations/126_ScheduledTaskPendingOutcome.ts"),
  ],
  [147, "ScheduledRunPromptIndex", () => import("./Migrations/127_ScheduledRunPromptIndex.ts")],
  [
    148,
    "RunRestartContinuationIndex",
    () => import("./Migrations/128_RunRestartContinuationIndex.ts"),
  ],
  [149, "PendingSettleScripts", () => import("./Migrations/129_PendingSettleScripts.ts")],
  [150, "CleanMessageSearchIndex", () => import("./Migrations/130_CleanMessageSearchIndex.ts")],
  [151, "WorkflowRunResultPreviews", () => import("./Migrations/131_WorkflowRunResultPreviews.ts")],
  [
    152,
    "DropCommandReceiptSequenceIndex",
    () => import("./Migrations/132_DropCommandReceiptSequenceIndex.ts"),
  ],
  [
    153,
    "StripStoredToolOutputImageBytes",
    () => import("./Migrations/133_StripStoredToolOutputImageBytes.ts"),
  ],
  [
    154,
    "RefreshLinkLabelSearchText",
    () => import("./Migrations/134_RefreshLinkLabelSearchText.ts"),
  ],
  [155, "ScheduledTaskGateScript", () => import("./Migrations/135_ScheduledTaskGateScript.ts")],
  [156, "SubagentParentIndex", () => import("./Migrations/156_SubagentParentIndex.ts")],
  [
    157,
    "DropUnusedNodeAndTurnItemIndexes",
    () => import("./Migrations/136_DropUnusedNodeAndTurnItemIndexes.ts"),
  ],
  [158, "FailedCascadeIndex", () => import("./Migrations/158_FailedCascadeIndex.ts")],
  [159, "EffectClaimIndex", () => import("./Migrations/137_EffectClaimIndex.ts")],
  [
    160,
    "ActiveShellIndexDelegatedFrom",
    () => import("./Migrations/138_ActiveShellIndexDelegatedFrom.ts"),
  ],
  [
    161,
    "TurnItemFoldPlanningIndexes",
    () => import("./Migrations/139_TurnItemFoldPlanningIndexes.ts"),
  ],
  [162, "LimitRecoveryWakeIndex", () => import("./Migrations/140_LimitRecoveryWakeIndex.ts")],
  [163, "PendingHandoffIndex", () => import("./Migrations/141_PendingHandoffIndex.ts")],
  [164, "ThreadWorktreeLookupIndex", () => import("./Migrations/142_ThreadWorktreeLookupIndex.ts")],
  [165, "IssueThreadIndex", () => import("./Migrations/143_IssueThreadIndex.ts")],
  [166, "ScheduledTaskSendMode", () => import("./Migrations/144_ScheduledTaskSendMode.ts")],
  [
    167,
    "SubagentResultTransferIndex",
    () => import("./Migrations/145_SubagentResultTransferIndex.ts"),
  ],
  [168, "EffectOutboxPruneIndex", () => import("./Migrations/146_EffectOutboxPruneIndex.ts")],
  [169, "WorkflowStepThreadIndex", () => import("./Migrations/147_WorkflowStepThreadIndex.ts")],
  [170, "HomeWidgets", () => import("./Migrations/148_HomeWidgets.ts")],
  [
    171,
    "HomeWidgetInlineWorkOutput",
    () => import("./Migrations/149_HomeWidgetInlineWorkOutput.ts"),
  ],
  [172, "ActiveThreadGroupIndex", () => import("./Migrations/150_ActiveThreadGroupIndex.ts")],
  [173, "WebhookTaskDueIndex", () => import("./Migrations/151_WebhookTaskDueIndex.ts")],
  [174, "GuestShareLookupIndex", () => import("./Migrations/152_GuestShareLookupIndex.ts")],
  [175, "RunUpdatedEventIndex", () => import("./Migrations/153_RunUpdatedEventIndex.ts")],
  [
    176,
    "WorkflowRunsByWorkflowIndex",
    () => import("./Migrations/154_WorkflowRunsByWorkflowIndex.ts"),
  ],
  [177, "WorkflowExpiryIndexes", () => import("./Migrations/155_WorkflowExpiryIndexes.ts")],
  [178, "WorkflowRunningStepIndex", () => import("./Migrations/156_WorkflowRunningStepIndex.ts")],
  [179, "FreshContextRunIndex", () => import("./Migrations/157_FreshContextRunIndex.ts")],
  [
    180,
    "WorkflowRunsParentWaitIndex",
    () => import("./Migrations/158_WorkflowRunsParentWaitIndex.ts"),
  ],
  [181, "LiveRunForkIndex", () => import("./Migrations/159_LiveRunForkIndex.ts")],
  [
    182,
    "ProjectSettledThreadsIndex",
    () => import("./Migrations/160_ProjectSettledThreadsIndex.ts"),
  ],
  [
    183,
    "TimelineHistoryReadIndexes",
    () => import("./Migrations/161_TimelineHistoryReadIndexes.ts"),
  ],
  [
    184,
    "LegacyCommandReceiptsIndex",
    () => import("./Migrations/162_LegacyCommandReceiptsIndex.ts"),
  ],
  [185, "ThreadMessageCjkSearch", () => import("./Migrations/163_ThreadMessageCjkSearch.ts")],
  [
    186,
    "ProviderThreadNativeIdIndex",
    () => import("./Migrations/164_ProviderThreadNativeIdIndex.ts"),
  ],
  [187, "ProviderTurnUsageIndex", () => import("./Migrations/165_ProviderTurnUsageIndex.ts")],
  [
    188,
    "PendingMergeBackTransferIndex",
    () => import("./Migrations/166_PendingMergeBackTransferIndex.ts"),
  ],
  [189, "RemoteDelegatedTaskIndex", () => import("./Migrations/167_RemoteDelegatedTaskIndex.ts")],
  [190, "TurnPlanningIndexes", () => import("./Migrations/168_TurnPlanningIndexes.ts")],
  [191, "LiveWindowReadIndexes", () => import("./Migrations/169_LiveWindowReadIndexes.ts")],
  [192, "TaskFolderBaseBranch", () => import("./Migrations/170_TaskFolderBaseBranch.ts")],
  [
    193,
    "DeletedThreadWorktreeIndex",
    () => import("./Migrations/171_DeletedThreadWorktreeIndex.ts"),
  ],
  [
    194,
    "PullRequestWatchCandidateIndex",
    () => import("./Migrations/172_PullRequestWatchCandidateIndex.ts"),
  ],
  [195, "RemoteResultIndex", () => import("./Migrations/173_RemoteResultIndex.ts")],
  [196, "DeletedThreadIndex", () => import("./Migrations/174_DeletedThreadIndex.ts")],
  [197, "RunProviderInstanceIndex", () => import("./Migrations/175_RunProviderInstanceIndex.ts")],
  [198, "WorkflowStepThreadIndexes", () => import("./Migrations/176_WorkflowStepThreadIndexes.ts")],
  [
    199,
    "ProviderAutoUpdateReleases",
    () => import("./Migrations/177_ProviderAutoUpdateReleases.ts"),
  ],
  [200, "ScheduledTaskCreatedFrom", () => import("./Migrations/178_ScheduledTaskCreatedFrom.ts")],
  [201, "ContextHandoffWindowIndex", () => import("./Migrations/179_ContextHandoffWindowIndex.ts")],
  [
    202,
    "ScopedMessageSearchThreadTriggers",
    () => import("./Migrations/180_ScopedMessageSearchThreadTriggers.ts"),
  ],
  [203, "RefreshEscapeSearchText", () => import("./Migrations/181_RefreshEscapeSearchText.ts")],
  [204, "WorkflowStepMessage", () => import("./Migrations/182_WorkflowStepMessage.ts")],
  [
    205,
    "DeletedThreadCleanupClaims",
    () => import("./Migrations/183_DeletedThreadCleanupClaims.ts"),
  ],
  [
    206,
    "LatestAuthoredMessageIndex",
    () => import("./Migrations/184_LatestAuthoredMessageIndex.ts"),
  ],
  [207, "FewerEventIndexWrites", () => import("./Migrations/185_FewerEventIndexWrites.ts")],
  [208, "ResumingMessageIndex", () => import("./Migrations/186_ResumingMessageIndex.ts")],
  [
    209,
    "RunningNativeSubagentIndex",
    () => import("./Migrations/187_RunningNativeSubagentIndex.ts"),
  ],
  [
    210,
    "RefreshMultilineInlineCodeSearchText",
    () => import("./Migrations/188_RefreshMultilineInlineCodeSearchText.ts"),
  ],
  [
    211,
    "SharedSessionSubagentIndexes",
    () => import("./Migrations/189_SharedSessionSubagentIndexes.ts"),
  ],
  [212, "LaunchNotices", () => import("./Migrations/190_LaunchNotices.ts")],
  [213, "SubagentThreadIndex", () => import("./Migrations/191_SubagentThreadIndex.ts")],
  [214, "ArchiveFolderRuns", () => import("./Migrations/214_ArchiveFolderRuns.ts")],
  [215, "RunInstanceExecutionOrder", () => import("./Migrations/192_RunInstanceExecutionOrder.ts")],
] as const;

/** The last migration id recorded by published fork builds before orchestration V2. */
const PUBLISHED_FORK_MIGRATION_ID = 68;
const ORCHESTRATION_V2_MIGRATION_ID = 69;

// Upstream ledger entries that main records at later ids. Their work is kept; only
// the ledger id moves.
const relocatedUpstreamMigrations = [
  [55, "OrchestrationV2", ORCHESTRATION_V2_MIGRATION_ID],
  [56, "RemoveRedundantProjectionIndexes", 70],
  [57, "ScheduledTaskWebhooks", 74],
  [58, "WebhookRelayDeliveries", 75],
  [59, "McpAppModelContext", 76],
  [60, "ThreadSnapshotWindowIndexes", 77],
  [61, "PullRequestReviewGuides", 78],
  [62, "ThreadFailureLookupIndex", 79],
  [63, "DropUnusedV1Projections", 80],
  [64, "CanonicalizeThreadPullRequestLinks", 81],
  [65, "CodexUsageNativeTurnIndex", 82],
  [66, "RepairClientSettlementTimestamps", 83],
  [67, "WebhookDedupe", 84],
  [68, "ShellStopRequestIndex", 85],
  [69, "ThreadMessageSearch", 87],
  [70, "PeerLinks", 88],
  [71, "PeerLinkFence", 89],
  [72, "WaitingLinkRequestIndex", 90],
  [73, "ActiveTurnItemIndexes", 91],
  [74, "ExcludeAttachmentPlaceholdersFromSearch", 92],
  [75, "SubagentDeliveryState", 93],
  [76, "ProjectionProjectsPinArchive", 94],
  [77, "RepairBooleanSettledOverride", 96],
  [78, "DropOrchestrationEventCorrelationIndex", 97],
  [79, "DelegatedRecoveryIndexes", 98],
  [80, "ScheduledTaskThreadMode", 99],
  [81, "ProjectionMessageSearchText", 100],
  [82, "TurnItemConversationIndex", 101],
  [83, "CommandReadIndexes", 102],
  [84, "LastExecutedRunIndex", 103],
  [85, "TurnItemCounts", 104],
  [86, "QueuedTurnInputIndex", 105],
  [87, "ProjectionProjectsCustomTitle", 106],
  [88, "TurnItemTypeStatusIndex", 107],
  [89, "ShellThreadReadIndexes", 108],
  [90, "AuthConnectDevices", 109],
  [91, "AuthConnectDeniedRequests", 110],
  [92, "QueuedTurnInputIndexJsonValid", 111],
  [93, "ProviderTurnAttemptIndex", 112],
  [94, "TurnItemMessageOrdinalIndex", 113],
  [95, "TurnItemInlineWorkOutput", 114],
  [96, "RepairStaleTitleRegeneration", 115],
  [97, "IssueTrackerBindings", 116],
  [98, "ActiveShellIndexIndexes", 117],
  [99, "BackgroundRecoveryIndexes", 118],
  [100, "TurnStartReadIndexes", 119],
  [101, "DelegatedTaskReadIndexes", 120],
  [102, "ThreadItemCounts", 121],
  [103, "IssueTrackerAdditionalScopes", 122],
  [104, "ProjectionProjectsTrackedFolders", 123],
  [105, "TaskFolders", 124],
  [106, "WorktreePathKeyIndex", 126],
  [107, "DeferredSlashCommandIndex", 127],
  [108, "AgentFeedback", 128],
  [109, "IssueTrackerAccounts", 129],
  [110, "Workflows", 130],
  [111, "SupersededRunAttemptIndex", 131],
  [112, "LayoutCommandApprovals", 132],
  [113, "WorkflowSkippedRuns", 133],
  [114, "WorkflowRunIndexes", 134],
  [115, "WorkflowRunTags", 135],
  [116, "ForkHistoryMembership", 136],
  [117, "WorkflowMailSender", 137],
  [118, "WorkflowPools", 138],
  [119, "WorkflowRunSubject", 139],
  [120, "PeerLinkReachabilityErrors", 140],
  [121, "AgentFeedbackErrorCode", 141],
  [122, "WorkflowOpenedRunReceipts", 142],
  [123, "WorkflowRunTagIndex", 143],
  [124, "PullRequestThreadIndex", 144],
  [125, "WorkflowRunReferenceLookup", 145],
  [126, "ScheduledTaskPendingOutcome", 146],
  [127, "ScheduledRunPromptIndex", 147],
  [128, "RunRestartContinuationIndex", 148],
  [129, "PendingSettleScripts", 149],
  [130, "CleanMessageSearchIndex", 150],
  [131, "WorkflowRunResultPreviews", 151],
  [132, "DropCommandReceiptSequenceIndex", 152],
  [133, "StripStoredToolOutputImageBytes", 153],
  [134, "RefreshLinkLabelSearchText", 154],
  [135, "ScheduledTaskGateScript", 155],
  [136, "DropUnusedNodeAndTurnItemIndexes", 157],
  [137, "EffectClaimIndex", 159],
  [138, "ActiveShellIndexDelegatedFrom", 160],
  [139, "TurnItemFoldPlanningIndexes", 161],
  [140, "LimitRecoveryWakeIndex", 162],
  [141, "PendingHandoffIndex", 163],
  [142, "ThreadWorktreeLookupIndex", 164],
  [143, "IssueThreadIndex", 165],
  [144, "ScheduledTaskSendMode", 166],
  [145, "SubagentResultTransferIndex", 167],
  [146, "EffectOutboxPruneIndex", 168],
  [147, "WorkflowStepThreadIndex", 169],
  [148, "HomeWidgets", 170],
  [149, "HomeWidgetInlineWorkOutput", 171],
  [150, "ActiveThreadGroupIndex", 172],
  [151, "WebhookTaskDueIndex", 173],
  [152, "GuestShareLookupIndex", 174],
  [153, "RunUpdatedEventIndex", 175],
  [154, "WorkflowRunsByWorkflowIndex", 176],
  [155, "WorkflowExpiryIndexes", 177],
  [156, "WorkflowRunningStepIndex", 178],
  [157, "FreshContextRunIndex", 179],
  [158, "WorkflowRunsParentWaitIndex", 180],
  [159, "LiveRunForkIndex", 181],
  [160, "ProjectSettledThreadsIndex", 182],
  [161, "TimelineHistoryReadIndexes", 183],
  [162, "LegacyCommandReceiptsIndex", 184],
  [163, "ThreadMessageCjkSearch", 185],
  [164, "ProviderThreadNativeIdIndex", 186],
  [165, "ProviderTurnUsageIndex", 187],
  [166, "PendingMergeBackTransferIndex", 188],
  [167, "RemoteDelegatedTaskIndex", 189],
  [168, "TurnPlanningIndexes", 190],
  [169, "LiveWindowReadIndexes", 191],
  [170, "TaskFolderBaseBranch", 192],
  [171, "DeletedThreadWorktreeIndex", 193],
  [172, "PullRequestWatchCandidateIndex", 194],
  [173, "RemoteResultIndex", 195],
  [174, "DeletedThreadIndex", 196],
  [175, "RunProviderInstanceIndex", 197],
  [176, "WorkflowStepThreadIndexes", 198],
  [177, "ProviderAutoUpdateReleases", 199],
  [178, "ScheduledTaskCreatedFrom", 200],
  [179, "ContextHandoffWindowIndex", 201],
  [180, "ScopedMessageSearchThreadTriggers", 202],
  [181, "RefreshEscapeSearchText", 203],
  [182, "WorkflowStepMessage", 204],
  [183, "DeletedThreadCleanupClaims", 205],
  [184, "LatestAuthoredMessageIndex", 206],
  [185, "FewerEventIndexWrites", 207],
  [186, "ResumingMessageIndex", 208],
  [187, "RunningNativeSubagentIndex", 209],
  [188, "RefreshMultilineInlineCodeSearchText", 210],
  [189, "SharedSessionSubagentIndexes", 211],
  [190, "LaunchNotices", 212],
  [191, "SubagentThreadIndex", 213],
  [192, "RunInstanceExecutionOrder", 215],
] as const;

export const migrationManifest = migrationEntries.map(([id, name]) => [id, name] as const);

// Each of these scans or rewrites every turn item, event, or message: upstream 139 (fork 161) took 38s on a 10 GB
// database while the rest took milliseconds. Startup screens warn before these, so tag new ones.
const LONG_MIGRATION_IDS: ReadonlySet<number> = new Set([
  77, 79, 81, 83, 85, 87, 90, 91, 100, 101, 104, 105, 107, 111, 113, 114, 118, 150, 153, 154, 161,
  171, 175, 183, 185, 187, 190, 203, 206, 207, 208, 210,
]);

// The newest migration that can outlast the fixed 30-minute deadline of older service launchers on
// a large database. Under one, a remote update refuses a large database with it pending. Move this
// to a newer migration that rebuilds indexes over every turn item, event, or message.
export const LATEST_DEADLINE_BREAKING_MIGRATION_ID = 161;

// Node accounts for the process's cgroup limit. Leave room for the WAL and other allocations.
export const migrationPrefetchBytes = (availableBytes: number) => Math.floor(availableBytes * 0.75);

// SQLite skips overflow pages during index builds, defeating filesystem read-ahead.
// Closing another descriptor here would drop SQLite's POSIX locks. Only a child opens the file.
const migrationPrefetch = Effect.fn("migrationPrefetch")(
  function* () {
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin" && platform !== "linux") return;
    const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
    if (Option.isNone(spawner)) return;
    const sql = yield* SqlClient.SqlClient;
    const [db] = yield* sql<{ file: string; bytes: number }>`
      SELECT file, page_count * page_size AS bytes
      FROM pragma_database_list, pragma_page_count, pragma_page_size
      WHERE name = 'main'
    `;
    const MiB = 1024 * 1024;
    if (!db?.file || db.bytes < 128 * MiB) return;
    const readCommand = (skip: number, count: number) =>
      ChildProcess.make(
        "/bin/dd",
        [`if=${db.file}`, "of=/dev/null", `bs=${MiB}`, `skip=${skip}`, `count=${count}`],
        {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          ...(platform === "linux" ? { forceKillAfter: "2 seconds" } : {}),
        },
      );

    if (platform === "darwin") {
      const totalMemory = yield* HostProcess.TotalMemoryBytes;
      yield* spawner.value.spawn(readCommand(0, Math.floor(totalMemory() / 2 / MiB)));
      return;
    }

    const available = yield* HostProcess.AvailableMemoryBytes;
    const count = Math.min(
      Math.ceil(db.bytes / (4 * MiB)),
      Math.floor(migrationPrefetchBytes(available()) / (4 * MiB)),
    );
    if (count < 1) return;
    // exitCode scopes each child to its read so a failure stops the other readers before migrations run.
    const read = Effect.fn("Migrations.readRange")(function* (skip: number) {
      const code = yield* spawner.value.exitCode(readCommand(skip, count));
      if (code !== 0) return yield* Effect.fail(code);
    });
    return Effect.forEach([0, count, 2 * count, 3 * count], read, {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.ignore);
  },
  Effect.catch(() => Effect.undefined),
);

const makeMigrationLoader = (throughId?: number): Migrator.Loader<never> =>
  Effect.succeed(
    migrationEntries
      .filter(([id]) => throughId === undefined || id <= throughId)
      .map(([id, name, load]) => [id, name, Effect.promise(load)] as const),
  );

const manifestNames = new Map<number, string>(migrationManifest);
export const BUILD_MIGRATION_HEAD = Math.max(...migrationManifest.map(([id]) => id));
type MigrationRow = { readonly id: number; readonly name: string };

// A track switch is safe only when this build knows the recorded V2 history. Older
// databases can have site-local migrations before V2, so those remain warnings.
export function checkMigrationHistory(
  recorded: ReadonlyArray<MigrationRow>,
  throughId = BUILD_MIGRATION_HEAD,
) {
  // Preview ids move before the migrator skips everything up to the highest recorded id.
  const history =
    throughId < ORCHESTRATION_V2_MIGRATION_ID ? recorded : reconciledV2PreviewHistory(recorded);
  if (history === null) {
    return {
      reason:
        "Cannot upgrade V2 preview with unexpected later migrations. Start the build that wrote this database.",
    };
  }
  const latest = history.at(-1)?.id ?? 0;
  const names = new Map(history.map(({ id, name }) => [id, name]));
  // Check the source ledger before opening a writer. Relocation runs only during migration.
  const upstream = names.get(35) === "ProjectionThreadTitleRegeneration";
  const expected = upstream ? relocatedUpstreamMigrations : migrationManifest;
  const firstV2 = upstream ? 55 : ORCHESTRATION_V2_MIGRATION_ID;
  const head = upstream ? relocatedUpstreamMigrations.at(-1)![0] : BUILD_MIGRATION_HEAD;
  if (latest > head) {
    return {
      reason: `This T3 Code build does not support database migration ${latest}_${names.get(latest)}. Its latest migration is ${head}. Start the build that wrote the database or update to a release that includes this migration.`,
    };
  }
  for (const [id, name] of expected) {
    if (id < firstV2 || id > latest || id > throughId) continue;
    const actual = names.get(id);
    if (actual !== name) {
      return {
        reason: `This database's migration history would skip ${id}_${name} (recorded: ${actual ?? "nothing"}). Start the build that wrote it, or report this migration history so an upgrade path can be added.`,
      };
    }
  }
  return { history, latest, preview: history !== recorded, upstream };
}

/**
 * Callers check the tag of Effect's error, so this extends it. The message says which build to
 * start, so the CLI prints it without a stack trace.
 */
class UnsupportedMigrationHistoryError extends Migrator.MigrationError {
  override get [CliError.userMessage]() {
    return this.message;
  }
}

export const checkMigrations = Effect.fn("checkMigrations")(function* (throughId?: number) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (tables.length === 0) return { latest: 0, preview: false };
  const recorded = yield* sql<MigrationRow>`
    SELECT migration_id AS id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  // The retired archive database can hold the only copy of these conversations.
  if (recorded.some(({ id, name }) => id === 71 && name === "ThreadStorageLifecycle")) {
    const pending = yield* sql`
      SELECT 1 FROM thread_archive_manifests WHERE status IN ('cold', 'moving', 'restored') LIMIT 1
    `;
    if (pending.length > 0) {
      return yield* new UnsupportedMigrationHistoryError({
        kind: "BadState",
        message:
          "Compressed conversations need offline restoration. Stop the old server and follow the one-time archive conversion in FORK.md.",
      });
    }
  }
  const result = checkMigrationHistory(recorded, throughId);
  if (result.reason !== undefined) {
    return yield* new UnsupportedMigrationHistoryError({
      kind: "BadState",
      message: result.reason,
    });
  }
  if (result.upstream) return { latest: result.latest, preview: result.preview };
  const divergent = result.history.flatMap(({ id, name }) => {
    const expected = manifestNames.get(id);
    return expected === name ? [] : [`${id}:${name} (this build: ${expected ?? "unknown"})`];
  });
  if (divergent.length > 0) {
    yield* Effect.logWarning(
      "Database migration history diverges from this build; recorded migration ids are skipped, not reconciled by name.",
    ).pipe(Effect.annotateLogs({ divergent }));
  }
  return { latest: result.latest, preview: result.preview };
});

export const isDatabaseBusy = (cause: unknown) =>
  SqlError.isSqlError(cause) && cause.reason._tag === "LockTimeoutError";

// Closing a writer can checkpoint a WAL left by a crashed server, even without a single write.
export const checkDatabaseFile = Effect.fn("checkDatabaseFile")(function* (
  filename: string,
  options?: {
    readonly writerWorker?: boolean;
    readonly sqliteClientLayer?: typeof NodeSqliteClient.layer;
  },
) {
  const clientLayer = options?.sqliteClientLayer ?? NodeSqliteClient.layer;
  yield* checkMigrations().pipe(
    Effect.provide(
      clientLayer({
        ...(options?.writerWorker === undefined ? {} : { writerWorker: options.writerWorker }),
        filename,
        readonly: true,
      }),
    ),
  );
});

const run = Migrator.make({});

export interface RunMigrationsOptions {
  readonly toMigrationInclusive?: number | undefined;
}

const normalizeDivergentMigrationHistory = Effect.fn("normalizeDivergentMigrationHistory")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    const migrationTable = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count
      FROM sqlite_master
      WHERE type = 'table' AND name = 'effect_sql_migrations'
    `;
    if ((migrationTable[0]?.count ?? 0) === 0) {
      return [];
    }

    const upstreamTitleAt35 = yield* sql<{ readonly name: string }>`
      SELECT name
      FROM effect_sql_migrations
      WHERE migration_id = 35 AND name = 'ProjectionThreadTitleRegeneration'
    `;
    if (upstreamTitleAt35.length === 0) {
      return [];
    }

    const releasedV1Cleanup = yield* sql`
      SELECT migration_id FROM effect_sql_migrations
      WHERE migration_id = 63 AND name = 'DropUnusedV1Projections'
    `;
    if (releasedV1Cleanup.length > 0) {
      // Published fork repairs still read V1 turn projections. Recreate only
      // missing projection tables for that replay, then reapply cleanup at 80.
      yield* (yield* Effect.promise(() => import("./Migrations/005_Projections.ts"))).default;
    }

    yield* Effect.logInfo("normalizing divergent upstream migration history", {
      migrationId: 35,
      name: upstreamTitleAt35[0]?.name,
    });

    // Remove only matching upstream markers so canonical fork migrations replay
    // without deleting upstream-created schema or data.
    yield* sql`
      DELETE FROM effect_sql_migrations
      WHERE
        (migration_id = 35 AND name = 'ProjectionThreadTitleRegeneration') OR
        (migration_id = 36 AND name = 'ProjectionThreadsPinned') OR
        (migration_id = 37 AND name = 'ProjectionTurnsKeysetIndex') OR
        (migration_id = 38 AND name = 'ProjectionThreadsPinOrderKey') OR
        (migration_id = 39 AND name = 'ProjectionProjectsDefaultThreadEnvMode') OR
        (migration_id = 40 AND name = 'ProjectionProjectFaviconPath') OR
        (migration_id = 41 AND name = 'AuthSessionClientConnection') OR
        (migration_id = 42 AND name = 'ProjectionThreadLinkedPullRequest') OR
        (migration_id = 43 AND name = 'ProjectionThreadsUnsettledAt') OR
        (migration_id = 44 AND name = 'ClearAutomaticProjectModelDefaults') OR
        (migration_id = 45 AND name = 'ProjectionProjectsAutoPull') OR
        (migration_id = 46 AND name = 'RepairAutomaticSettlementTimestamps') OR
        (migration_id = 47 AND name = 'ProjectionProjectIcon') OR
        (migration_id = 48 AND name = 'ProjectionThreadBranchPullRequest') OR
        (migration_id = 49 AND name = 'ProjectionThreadsActiveOrderKey') OR
        (migration_id = 50 AND name = 'ProjectionThreadPullRequests') OR
        (migration_id = 51 AND name = 'ProjectionThreadMessageContext') OR
        (migration_id = 52 AND name = 'ProjectionThreadTitleState') OR
        (migration_id = 53 AND name = 'PullRequestFilesViewed') OR
        (migration_id = 54 AND name = 'ProjectionThreadsAutoSettleDisabledAt')
    `;

    // Upstream orchestration V2 is not idempotent. Hold its markers aside so the
    // canonical fork tail can replay, then record them at their main ids.
    const relocated: Array<{
      readonly migrationId: number;
      readonly name: string;
      readonly createdAt: string;
    }> = [];
    for (const [upstreamId, name, migrationId] of relocatedUpstreamMigrations) {
      const rows = yield* sql<{ readonly createdAt: string }>`
        SELECT created_at AS "createdAt"
        FROM effect_sql_migrations
        WHERE migration_id = ${upstreamId} AND name = ${name}
      `;
      const createdAt = rows[0]?.createdAt;
      if (createdAt === undefined) continue;
      yield* sql`
        DELETE FROM effect_sql_migrations WHERE migration_id = ${upstreamId} AND name = ${name}
      `;
      relocated.push({ migrationId, name, createdAt });
    }
    return relocated;
  },
);

const normalizeLegacyMagiMigrationHistory = Effect.fn("normalizeLegacyMagiMigrationHistory")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    const tables = yield* sql<{ readonly name: string }>`
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name = 'effect_sql_migrations'
    `;
    if (tables.length === 0) {
      return;
    }

    yield* sql`
      DELETE FROM effect_sql_migrations
      WHERE
        (name = 'MagiProjections' AND migration_id <> 48) OR
        (name = 'MagiActiveConversationUniqueness' AND migration_id <> 49) OR
        (name = 'MagiProposalTerminology' AND migration_id <> 50) OR
        (name = 'MagiCoreMigrationCompatibility' AND migration_id <> 60)
    `;
  },
);

export const runMigrations = Effect.fn("runMigrations")(function* ({
  toMigrationInclusive,
}: RunMigrationsOptions = {}) {
  const progress = yield* Effect.serviceOption(DatabaseMigrationProgress.DatabaseMigrationProgress);
  const { latest, preview } = yield* checkMigrations(toMigrationInclusive);
  const hasPending = preview || latest < (toMigrationInclusive ?? BUILD_MIGRATION_HEAD);
  if (hasPending) yield* Effect.log(DATABASE_MIGRATIONS_STARTED_MESSAGE);
  const sql = yield* SqlClient.SqlClient;
  const previewMigrations = preview ? yield* reconcileV2PreviewMigration() : [];
  const { latestRecordedId, reconciledMigrations } = hasPending
    ? yield* sql.withTransaction(
        Effect.gen(function* () {
          const relocated = yield* normalizeDivergentMigrationHistory();
          yield* normalizeLegacyMagiMigrationHistory();
          const replayed =
            relocated.length === 0
              ? []
              : [
                  ...(yield* run({
                    loader: makeMigrationLoader(
                      Math.min(toMigrationInclusive ?? Infinity, PUBLISHED_FORK_MIGRATION_ID),
                    ),
                  })),
                ];
          for (const { migrationId, name, createdAt } of relocated) {
            if (toMigrationInclusive !== undefined && migrationId > toMigrationInclusive) continue;
            replayed.push(...(yield* run({ loader: makeMigrationLoader(migrationId - 1) })));
            if (migrationId === 80) {
              yield* (yield* Effect.promise(
                () => import("./Migrations/063_DropUnusedV1Projections.ts"),
              )).default;
            }
            yield* sql`
          INSERT INTO effect_sql_migrations (migration_id, name, created_at)
          VALUES (${migrationId}, ${name}, ${createdAt})
        `;
          }
          const reconciled = yield* checkMigrations(toMigrationInclusive);
          return {
            latestRecordedId: reconciled.latest,
            reconciledMigrations: [...previewMigrations, ...replayed],
          };
        }),
      )
    : { latestRecordedId: latest, reconciledMigrations: [] };
  const pending = migrationEntries.filter(
    ([id]) =>
      id > latestRecordedId && (toMigrationInclusive === undefined || id <= toMigrationInclusive),
  );
  // One transaction per migration: an index build on a large database can take minutes, and a
  // restart then resumes after the last finished migration instead of rolling all of them back.
  const executedMigrations: Array<readonly [id: number, name: string]> = [...reconciledMigrations];
  yield* Effect.gen(function* () {
    const prefetch =
      latestRecordedId > 0 &&
      pending.some(([id]) => id === 161 || id === 171 || id === 175 || id === 207)
        ? yield* migrationPrefetch()
        : undefined;
    for (const [index, [id, name]] of pending.entries()) {
      const step = {
        current: index + 1,
        total: pending.length,
        ...(LONG_MIGRATION_IDS.has(id) || (index === 0 && prefetch) ? { long: true } : {}),
      };
      if (Option.isSome(progress)) {
        yield* Ref.set(progress.value.current, step);
      }
      if (latestRecordedId > 0) {
        yield* Effect.log(formatDatabaseMigrationProgress(step)).pipe(
          Effect.annotateLogs({
            migration: `${id}_${name}`,
            progress: `${index + 1} of ${pending.length}`,
          }),
        );
      }
      if (index === 0 && prefetch) yield* prefetch;
      executedMigrations.push(...(yield* run({ loader: makeMigrationLoader(id) })));
    }
  }).pipe(
    Effect.scoped,
    Effect.ensuring(Option.isSome(progress) ? Ref.set(progress.value.current, null) : Effect.void),
  );
  const migrations = executedMigrations.map(([id, name]) => `${id}_${name}`);
  yield* migrations.length === 0
    ? Effect.logDebug("Database schema is current")
    : Effect.log(DATABASE_MIGRATIONS_FINISHED_MESSAGE).pipe(Effect.annotateLogs({ migrations }));

  return executedMigrations;
});
