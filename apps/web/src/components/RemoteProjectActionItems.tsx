import { useAtomValue } from "@effect/atom-react";
import {
  launchProjectAction,
  createRemoteProjectActionGroupsAtom,
  type RemoteProjectActionGroup,
} from "@t3tools/client-runtime/project-actions";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProjectScript } from "@t3tools/contracts/project";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { useClientSettings } from "~/hooks/useSettings";
import { randomUUID } from "~/lib/utils";
import { focusActivePanelTerminal } from "~/lib/terminalFocus";
import { startPanelOpen, useRightPanelStore } from "~/rightPanelStore";
import { environmentSummaries } from "~/state/presentation";
import { environmentProjects } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { terminalEnvironment } from "~/state/terminal";
import { useAtomCommand } from "~/state/use-atom-command";
import { isolateName } from "~/lib/projectActionLabels";
import { ScriptIcon } from "./projectScriptEditor";
import { ProjectScriptMenuLabel } from "./ProjectScriptMenuLabel";
import { MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator } from "./ui/menu";
import { toastManager } from "./ui/toast";

const remoteProjectActionGroups = createRemoteProjectActionGroupsAtom({
  projectsAtom: environmentProjects.projectsAtom,
  environmentsAtom: environmentSummaries.environmentsAtom,
  settingsValueAtom: serverEnvironment.settingsValueAtom,
});

export function useRemoteProjectActions(environmentId: EnvironmentId, projectId: ProjectId) {
  const project = useAtomValue(environmentProjects.projectsAtom, (projects) =>
    projects.find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === projectId,
    ),
  );
  const grouping = useClientSettings(selectProjectGroupingSettings);
  return useAtomValue(remoteProjectActionGroups(project ?? null, grouping));
}

export function RemoteProjectActionItems(props: {
  group: RemoteProjectActionGroup;
  threadRef: ScopedThreadRef;
  separated: boolean;
}) {
  const { group, threadRef } = props;
  const gt = useGT();
  const environment = isolateName(group.environmentLabel);
  const canRun = useAtomValue(terminalEnvironment.open.permissionAtom(group.environmentId));
  const open = useAtomCommand(terminalEnvironment.open, { reportFailure: false });
  const write = useAtomCommand(terminalEnvironment.write, { reportFailure: false });
  const close = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const run = async (script: ProjectScript) => {
    const openPanel = startPanelOpen();
    const terminalId = `action-${randomUUID()}`;
    const result = await launchProjectAction(group, script, terminalId, { open, write, close });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        const name = isolateName(script.name);
        toastManager.add({
          type: "error",
          title: gt`Could not run ${{ name }} on ${{ environment }}`,
          description: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }
    openPanel(() =>
      useRightPanelStore.getState().openTerminal(threadRef, terminalId, {
        environmentId: group.environmentId,
        environmentLabel: group.environmentLabel,
        projectId: group.projectId,
        projectCwd: group.projectCwd,
        label: `${script.name} · ${group.environmentLabel}`,
      }),
    );
    focusActivePanelTerminal(threadRef);
  };
  return (
    <>
      {props.separated && <MenuSeparator />}
      <MenuGroup>
        <MenuGroupLabel>{gt`From ${{ source: environment }}`}</MenuGroupLabel>
        {group.scripts.map((script) => (
          <MenuItem key={script.id} disabled={!canRun} onClick={() => void run(script)}>
            <ScriptIcon icon={script.icon} className="size-4" />
            <ProjectScriptMenuLabel script={script} />
          </MenuItem>
        ))}
      </MenuGroup>
    </>
  );
}
