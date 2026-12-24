import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import {
  launchProjectAction,
  projectActionThreadId,
  createRemoteProjectActionGroupsAtom,
  type RemoteProjectActionGroup,
} from "@t3tools/client-runtime/project-actions";
import { environmentSymbol } from "@t3tools/client-runtime/machine-symbols";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ProjectScript } from "@t3tools/contracts/project";
import { environmentPresentations } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { workspaceConnections } from "../../state/workspace";
import { terminalEnvironment } from "../../state/terminal";
import { useAtomCommand } from "../../state/use-atom-command";
import { uuidv4 } from "../../lib/uuid";

const remoteProjectActionGroups = createRemoteProjectActionGroupsAtom({
  projectsAtom: environmentProjects.projectsAtom,
  environmentsAtom: workspaceConnections.environmentsAtom,
  settingsValueAtom: serverEnvironment.settingsValueAtom,
});

const actionPermissions = Atom.family((key: string) => {
  const ids: ReadonlyArray<EnvironmentId> = JSON.parse(key);
  return Atom.make(
    (get) => new Set(ids.filter((id) => get(terminalEnvironment.open.permissionAtom(id)))),
  );
});

export function useRemoteProjectActions(project: EnvironmentProject | null) {
  const grouping = useMobileProjectGroupingSettings();
  const navigation = useNavigation();
  const gt = useGT();
  const groups = useAtomValue(remoteProjectActionGroups(project, grouping));
  // One string, so status changes on any saved environment do not re-render the thread screen.
  const icons = useAtomValue(environmentPresentations.presentationsAtom, (presentations) =>
    groups.map((group) => environmentSymbol(presentations, group.environmentId)).join("\n"),
  ).split("\n");
  const permissionKey = JSON.stringify(groups.map((group) => group.environmentId));
  const permissions = useAtomValue(actionPermissions(permissionKey));
  const open = useAtomCommand(terminalEnvironment.open, { reportFailure: false });
  const write = useAtomCommand(terminalEnvironment.write, { reportFailure: false });
  const close = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const run = async (group: RemoteProjectActionGroup, script: ProjectScript) => {
    const terminalId = `action-${uuidv4()}`;
    const result = await launchProjectAction(group, script, terminalId, { open, write, close });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt`Could not run ${{ name: script.name }} on ${{ environment: group.environmentLabel }}`,
          error instanceof Error ? error.message : String(error),
        );
      }
      return;
    }
    navigation.navigate("ThreadTerminal", {
      environmentId: String(group.environmentId),
      threadId: String(projectActionThreadId(group)),
      terminalId,
      projectActionProjectId: String(group.projectId),
      projectActionLabel: `${script.name} · ${group.environmentLabel}`,
    });
  };
  return {
    groups: groups.map((group, index) => ({
      ...group,
      icon: icons[index]!,
      canRun: permissions.has(group.environmentId),
    })),
    run,
  };
}
