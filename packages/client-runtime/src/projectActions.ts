import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  PROJECT_ACTION_THREAD_PREFIX,
  TERMINAL_WRITE_MAX_LENGTH,
  TerminalNotRunningError,
  type TerminalCloseInput,
  type TerminalOpenInput,
  type TerminalSessionSnapshot,
  type TerminalWriteInput,
} from "@t3tools/contracts/terminal";
import { ThreadId, type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import { type ProjectScript } from "@t3tools/contracts/project";
import { type ServerSettings } from "@t3tools/contracts/settings";
import {
  projectScriptRuntimeEnv,
  projectScriptTerminalInput,
  resolveProjectScripts,
} from "@t3tools/shared/projectScripts";
import { writeTerminalInitialInput } from "./state/terminalInput.ts";
import type { EnvironmentConnectionSummary } from "./state/presentation.ts";
import { sameData } from "./state/sameData.ts";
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

type ActionEnvironment = Pick<
  EnvironmentConnectionSummary,
  "environmentId" | "environmentLabel" | "connectionState" | "isEnabled"
>;

interface ActionGroupKey {
  readonly source: EnvironmentId;
  readonly logicalKey: string;
  readonly grouping: ProjectGroupingSettings;
}

export function createRemoteProjectActionGroupsAtom(input: {
  readonly projectsAtom: Atom.Atom<ReadonlyArray<EnvironmentProject>>;
  readonly environmentsAtom: Atom.Atom<ReadonlyArray<ActionEnvironment>>;
  readonly settingsValueAtom: (id: EnvironmentId) => Atom.Atom<ServerSettings | null>;
}) {
  const groups = Atom.family(({ source, logicalKey, grouping }: ActionGroupKey) =>
    Atom.make((get): ReadonlyArray<RemoteProjectActionGroup> => {
      const projects = get(input.projectsAtom);
      const result: RemoteProjectActionGroup[] = [];
      for (const environment of get(input.environmentsAtom)) {
        const { environmentId, environmentLabel } = environment;
        if (
          environmentId === source ||
          !environment.isEnabled ||
          environment.connectionState !== "connected"
        ) {
          continue;
        }
        const destination = projects.find(
          (candidate) =>
            candidate.environmentId === environmentId &&
            deriveLogicalProjectKeyFromSettings(candidate, grouping) === logicalKey,
        );
        if (!destination) continue;
        const settings = get(input.settingsValueAtom(environmentId));
        if (!settings) continue;
        const scripts = resolveProjectScripts(settings, destination);
        if (scripts.length === 0) continue;
        result.push({
          environmentId,
          environmentLabel,
          projectId: destination.id,
          projectCwd: destination.workspaceRoot,
          scripts,
        });
      }
      return result.sort((a, b) => a.environmentLabel.localeCompare(b.environmentLabel));
    }).pipe(Atom.withEquality(sameData)),
  );
  const empty = Atom.make<ReadonlyArray<RemoteProjectActionGroup>>([]);
  return (project: EnvironmentProject | null, grouping: ProjectGroupingSettings) =>
    !project || project.isScratch
      ? empty
      : groups({
          source: project.environmentId,
          logicalKey: deriveLogicalProjectKeyFromSettings(project, grouping),
          grouping,
        });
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
