import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { ProjectScript } from "@t3tools/contracts/project";
import { TERMINAL_WRITE_MAX_LENGTH, TerminalWriteInput } from "@t3tools/contracts/terminal";
import type { EnvironmentProject } from "./state/models.ts";
import {
  launchProjectAction,
  projectActionThreadId,
  createRemoteProjectActionGroupsAtom,
} from "./projectActions.ts";

const decodeProjectScript = Schema.decodeSync(ProjectScript);
const isTerminalWriteInput = Schema.is(TerminalWriteInput);

const localId = EnvironmentId.make("local");
const remoteId = EnvironmentId.make("remote");
const opened = { _tag: "Success", value: { pid: 123, supportsConditionalWrites: true } } as const;
const script: ProjectScript = {
  id: "same-id",
  name: "Run",
  command: "echo destination",
  icon: "play",
  runOnWorktreeCreate: false,
};
const project = (
  environmentId: EnvironmentId,
  id: string,
  workspaceRoot: string,
): EnvironmentProject => ({
  environmentId,
  id: ProjectId.make(id),
  title: "Project",
  workspaceRoot,
  repositoryIdentity: {
    canonicalKey: "github.com/owner/repo",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/owner/repo.git",
    },
    provider: SourceControlProviderKind.make("github"),
    owner: "owner",
    name: "repo",
    displayName: "repo",
    rootPath: workspaceRoot,
  },
  defaultModelSelection: null,
  scripts: [script],
  createdAt: "2026-10-23T00:00:00.000Z",
  updatedAt: "2026-10-23T00:00:00.000Z",
});
const local = project(localId, "local-project", "E:/local");
const remote = project(remoteId, "remote-project", "/remote/checkout");
const grouping = {
  sidebarProjectGroupingMode: "repository" as const,
  sidebarProjectGroupingOverrides: {},
};
const target = {
  environmentId: remoteId,
  environmentLabel: "MacBookPro",
  projectId: remote.id,
  projectCwd: remote.workspaceRoot,
  scripts: [script],
};

function actionMenu() {
  const registry = AtomRegistry.make();
  const projectsAtom = Atom.make([local, remote]);
  const destination = {
    environmentId: remoteId,
    environmentLabel: target.environmentLabel,
    connectionState: "connected" as "connected" | "offline",
    isEnabled: true,
  };
  const environmentsAtom = Atom.make([destination, { ...destination, environmentId: localId }]);
  const settings = Atom.family((_id: EnvironmentId) =>
    Atom.make<ServerSettings | null>(DEFAULT_SERVER_SETTINGS),
  );
  const groups = createRemoteProjectActionGroupsAtom({
    projectsAtom,
    environmentsAtom,
    settingsValueAtom: settings,
  });
  const menu = groups(local, grouping);
  return {
    registry,
    groups,
    menu,
    projectsAtom,
    destination,
    environmentsAtom,
    settings: settings(remoteId),
    [Symbol.dispose]: () => registry.dispose(),
  };
}

describe("remote project actions", () => {
  it("uses logical identity and destination checkout even with colliding script ids", () => {
    using fixture = actionMenu();
    const { registry, groups, menu, projectsAtom } = fixture;
    expect(registry.get(menu)).toEqual([target]);
    expect(
      registry.get(groups(local, { ...grouping, sidebarProjectGroupingMode: "separate" })),
    ).toEqual([]);
    registry.set(projectsAtom, [local, { ...remote, repositoryIdentity: null }]);
    expect(registry.get(menu)).toEqual([]);
  });

  it("omits offline, inaccessible, empty and scratch destinations", () => {
    using fixture = actionMenu();
    const { registry, groups, menu, projectsAtom, destination, environmentsAtom, settings } =
      fixture;
    expect(registry.get(groups({ ...local, isScratch: true }, grouping))).toEqual([]);
    registry.set(environmentsAtom, [{ ...destination, connectionState: "offline" }]);
    expect(registry.get(menu)).toEqual([]);
    registry.set(environmentsAtom, [{ ...destination, isEnabled: false }]);
    expect(registry.get(menu)).toEqual([]);
    registry.set(environmentsAtom, [{ ...destination, environmentLabel: "Renamed" }]);
    expect(registry.get(menu)).toEqual([{ ...target, environmentLabel: "Renamed" }]);
    registry.set(settings, null);
    expect(registry.get(menu)).toEqual([]);
    registry.set(settings, DEFAULT_SERVER_SETTINGS);
    expect(registry.get(menu)).toHaveLength(1);
    registry.set(projectsAtom, [local, { ...remote, scripts: [] }]);
    expect(registry.get(menu)).toEqual([]);
  });

  it("keeps the menu stable across unrelated settings but picks up an edited destination command", () => {
    using fixture = actionMenu();
    const { registry, menu, settings } = fixture;
    const update = vi.fn();
    registry.subscribe(menu, update);
    const initial = registry.get(menu);
    registry.set(settings, {
      ...DEFAULT_SERVER_SETTINGS,
      threadGroupsEnabled: !DEFAULT_SERVER_SETTINGS.threadGroupsEnabled,
    });
    expect(registry.get(menu)).toBe(initial);
    expect(update).not.toHaveBeenCalled();
    const edited = { ...script, command: "echo changed" };
    registry.set(settings, {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: { [remote.id]: { defaultProjectScripts: [edited] } },
    });
    expect(registry.get(menu)).toEqual([{ ...target, scripts: [edited] }]);
    expect(update).toHaveBeenCalledOnce();
  });

  it("opens and writes only in the destination namespace and runtime context", async () => {
    const open = vi.fn(async () => opened);
    const write = vi.fn(async () => ({ _tag: "Success" as const }));
    await launchProjectAction(target, script, "action-id", { open, write, close: vi.fn() });
    expect(open).toHaveBeenCalledExactlyOnceWith({
      environmentId: remoteId,
      input: {
        threadId: projectActionThreadId(target),
        terminalId: "action-id",
        cwd: "/remote/checkout",
        worktreePath: null,
        env: { T3CODE_PROJECT_ROOT: "/remote/checkout" },
        cols: 100,
        rows: 28,
      },
    });
    expect(write).toHaveBeenCalledExactlyOnceWith({
      environmentId: remoteId,
      input: {
        threadId: projectActionThreadId(target),
        terminalId: "action-id",
        data: ` ${script.command}\r`,
      },
    });
  });

  it.each(["success", "interrupted", "lost end reply", "close failed", "legacy close"] as const)(
    "frames a saved command across destination writes and releases the terminal on %s",
    async (outcome) => {
      const command = "x".repeat(TERMINAL_WRITE_MAX_LENGTH * 2 - 1);
      const action = decodeProjectScript({ ...script, command });
      const success = { _tag: "Success" } as const;
      const failure = { _tag: "Failure", message: "lost reply" } as const;
      const close = vi.fn(async () => (outcome === "close failed" ? { ...failure } : success));
      const writes: TerminalWriteInput[] = [];
      const interrupted = outcome !== "success" && outcome !== "lost end reply";
      const result = await launchProjectAction(target, action, "action-id", {
        open: async () =>
          outcome === "legacy close"
            ? opened
            : {
                ...opened,
                value: { ...opened.value, supportsInitialWriteClose: true },
              },
        close,
        write: async ({ environmentId, input }) => {
          expect(environmentId).toBe(remoteId);
          expect(input.threadId).toBe(projectActionThreadId(target));
          expect(input.terminalId).toBe("action-id");
          expect(input.expectedPid).toBe(opened.value.pid);
          expect(input.initialWrite).toBe(outcome === "legacy close" ? undefined : true);
          expect(isTerminalWriteInput(input)).toBe(true);
          writes.push(input);
          if (input.plainWrite === "abort" && outcome === "close failed") {
            expect(close).toHaveBeenCalledOnce();
            return { ...failure };
          }
          if (outcome === "lost end reply" && input.plainWrite === "end") return failure;
          return interrupted && input.plainWrite === "continue" ? failure : success;
        },
      });

      expect(result).toBe(outcome === "success" ? success : failure);
      expect(writes.map((write) => write.plainWrite)).toEqual([
        "start",
        "continue",
        ...(interrupted ? [] : ["end"]),
        ...(outcome === "success" || outcome === "interrupted" ? [] : ["abort"]),
      ]);
      expect(writes.map((write) => write.data).join("")).toBe(
        " " + command + (interrupted ? "" : "\r"),
      );
      if (outcome === "interrupted" || outcome === "close failed") {
        expect(close).toHaveBeenCalledExactlyOnceWith({
          environmentId: remoteId,
          input: {
            threadId: projectActionThreadId(target),
            terminalId: "action-id",
            expectedPid: opened.value.pid,
            deleteHistory: true,
          },
        });
      } else {
        expect(close).not.toHaveBeenCalled();
      }
    },
  );

  it("requires a live PID for split launches only when the destination supports guarded writes", async () => {
    const action = { ...script, command: "x".repeat(TERMINAL_WRITE_MAX_LENGTH) };
    const write = vi.fn(async (_: { input: TerminalWriteInput }) => ({ _tag: "Success" as const }));
    const launch = (value: { pid: null; supportsConditionalWrites?: boolean }) =>
      launchProjectAction(target, action, "action-id", {
        open: async () => ({ _tag: "Success", value }) as const,
        write,
        close: vi.fn(),
      });

    expect((await launch({ pid: null, supportsConditionalWrites: true }))._tag).toBe("Failure");
    expect(write).not.toHaveBeenCalled();
    expect((await launch({ pid: null }))._tag).toBe("Success");
    expect(write.mock.calls.map(([{ input }]) => input.expectedPid)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it.each(["disconnected", "permission denied", "checkout missing"])(
    "does not write or fall back after %s",
    async (message) => {
      const failure = { _tag: "Failure" as const, message };
      const open = vi.fn(async () => failure);
      const write = vi.fn(async () => ({ _tag: "Success" as const }));
      expect(
        await launchProjectAction(target, script, "action-id", {
          open,
          write,
          close: vi.fn(),
        }),
      ).toBe(failure);
      expect(open).toHaveBeenCalledOnce();
      expect(write).not.toHaveBeenCalled();
    },
  );
});
