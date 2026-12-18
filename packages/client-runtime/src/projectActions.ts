import { AsyncResult } from "effect/reactivity";
import {
  PROJECT_ACTION_THREAD_PREFIX,
  TERMINAL_WRITE_MAX_LENGTH,
  TerminalNotRunningError,
  ThreadId,
  type EnvironmentId,
  type ProjectId,
  type ProjectScript,
  type ServerSettings,
  type TerminalCloseInput,
  type TerminalOpenInput,
  type TerminalSessionSnapshot,
  type TerminalWriteInput,
} from "@t3tools/contracts";
import {
  projectScriptRuntimeEnv,
  projectScriptTerminalInput,
  resolveProjectScripts,
} from "@t3tools/shared/projectScripts";
import { writeTerminalInitialInput } from "./state/terminalInput.ts";
import type { EnvironmentProject } from "./state/models.ts";
import {
  deriveLogicalProjectKeyFromSettings,
  type ProjectGroupingSettings,
} from "./state/projectGrouping.ts";

export interface ProjectActionDestination {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly projectId: ProjectId;
  readonly projectCwd: string;
}

export interface RemoteProjectActionGroup extends ProjectActionDestination {
  readonly scripts: ReadonlyArray<ProjectScript>;
}

export function remoteProjectActionGroups(input: {
  readonly project: EnvironmentProject | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly grouping: ProjectGroupingSettings;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly connected: boolean;
    readonly settings: ServerSettings | null;
  }>;
}): ReadonlyArray<RemoteProjectActionGroup> {
  const { project } = input;
  if (!project || project.isScratch) return [];
  const logicalKey = deriveLogicalProjectKeyFromSettings(project, input.grouping);
  return input.environments
    .flatMap((environment) => {
      if (
        environment.environmentId === project.environmentId ||
        !environment.connected ||
        !environment.settings
      )
        return [];
      const destination = input.projects.find(
        (candidate) =>
          candidate.environmentId === environment.environmentId &&
          deriveLogicalProjectKeyFromSettings(candidate, input.grouping) === logicalKey,
      );
      if (!destination) return [];
      const scripts = resolveProjectScripts(environment.settings, destination);
      return scripts.length === 0
        ? []
        : [
            {
              environmentId: destination.environmentId,
              environmentLabel: environment.label,
              projectId: destination.id,
              projectCwd: destination.workspaceRoot,
              scripts,
            },
          ];
    })
    .sort((a, b) => a.environmentLabel.localeCompare(b.environmentLabel));
}

// Terminals need a stable destination-owned namespace even when that project has no threads.
export function projectActionThreadId(destination: ProjectActionDestination) {
  return ThreadId.make(`${PROJECT_ACTION_THREAD_PREFIX}${destination.projectId}`);
}

export async function launchProjectAction<
  OpenResult extends
    | { readonly _tag: "Failure" }
    | {
        readonly _tag: "Success";
        readonly value: Pick<
          TerminalSessionSnapshot,
          "pid" | "supportsConditionalWrites" | "supportsInitialWriteClose"
        >;
      },
  WriteResult extends { readonly _tag: string },
>(
  destination: ProjectActionDestination,
  script: ProjectScript,
  terminalId: string,
  commands: {
    readonly open: (target: {
      environmentId: EnvironmentId;
      input: TerminalOpenInput;
    }) => Promise<OpenResult>;
    readonly write: (target: {
      environmentId: EnvironmentId;
      input: TerminalWriteInput;
    }) => Promise<WriteResult>;
    readonly close: (target: {
      environmentId: EnvironmentId;
      input: TerminalCloseInput;
    }) => Promise<{ readonly _tag: string }>;
  },
) {
  const threadId = projectActionThreadId(destination);
  const opened = await commands.open({
    environmentId: destination.environmentId,
    input: {
      threadId,
      terminalId,
      cwd: destination.projectCwd,
      worktreePath: null,
      env: projectScriptRuntimeEnv({
        project: { cwd: destination.projectCwd },
        worktreePath: null,
      }),
      cols: 100,
      rows: 28,
    },
  });
  if (opened._tag !== "Success") return opened;
  const data = projectScriptTerminalInput(script.command);
  const target = { threadId, terminalId };
  const expectedPid =
    data.length > TERMINAL_WRITE_MAX_LENGTH && opened.value.supportsConditionalWrites
      ? opened.value.pid
      : undefined;
  if (expectedPid === null) return AsyncResult.fail(new TerminalNotRunningError(target));
  const canDiscard = expectedPid !== undefined && opened.value.supportsInitialWriteClose;
  const { environmentId } = destination;
  return writeTerminalInitialInput(
    target,
    data,
    (input) =>
      commands.write({
        environmentId,
        input:
          expectedPid === undefined
            ? input
            : { ...input, expectedPid, ...(canDiscard && { initialWrite: true as const }) },
      }),
    canDiscard
      ? () =>
          commands.close({ environmentId, input: { ...target, expectedPid, deleteHistory: true } })
      : undefined,
  );
}
