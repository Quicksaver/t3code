import * as ByteSize from "effect/ByteSize";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  ServerSettings,
  SourceControlWritingStyleSettings,
} from "@t3tools/contracts/settings";
import { resolveSourceControlWriterModelSelection } from "@t3tools/shared/serverSettings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type { TextGenerationPolicy } from "@t3tools/provider-core/server/textGenerationPolicy";
import {
  conventionalCommitsTextGenerationPolicy,
  customTextGenerationPolicy,
  repositoryConventionsTextGenerationPolicy,
} from "./TextGenerationPresets.ts";

export interface SourceControlTextGenerationSettings {
  readonly modelSelection: ModelSelection;
  readonly projectId: ProjectId | null;
  readonly getProviders: Effect.Effect<ReadonlyArray<ServerProvider>>;
  readonly style: SourceControlWritingStyleSettings;
}

export const resolveSourceControlTextGenerationSettings = Effect.fn(
  "resolveSourceControlTextGenerationSettings",
)(function* (
  { settings, projectId }: { settings: ServerSettings; projectId: ProjectId | null },
  getProviders: Effect.Effect<ReadonlyArray<ServerProvider>>,
) {
  const providers = yield* Effect.cached(getProviders);
  return {
    modelSelection:
      settings.sourceControlWriterModelSelection === null
        ? settings.textGenerationModelSelection
        : resolveSourceControlWriterModelSelection(settings, yield* providers, projectId),
    projectId,
    getProviders: providers,
    style: settings.sourceControlWritingStyle,
  };
});

export type SourceControlWritingPolicyResolver = (
  cwd: string,
  settings: SourceControlTextGenerationSettings,
) => Effect.Effect<TextGenerationPolicy>;

export function makeSourceControlRepositoryInstructionReader(
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
) {
  return Effect.fn("readSourceControlRepositoryInstructions")(
    function* (cwd: string, fileName: string) {
      const root = yield* fileSystem.realPath(cwd);
      const instructionPath = yield* fileSystem.realPath(path.join(root, fileName));
      // Drive roots already end in a separator; relative containment also handles them.
      const relative = path.relative(root, instructionPath);
      if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return "";
      const info = yield* fileSystem.stat(instructionPath);
      if (info.type !== "File" || info.size > ByteSize.bytes(20_000)) return "";
      return (yield* fileSystem.readFileString(instructionPath)).trim();
    },
    Effect.orElseSucceed(() => ""),
  );
}

export function makeSourceControlWritingPolicyResolver<RunGitError>(dependencies: {
  readonly runGit: (cwd: string, args: readonly string[]) => Effect.Effect<string, RunGitError>;
  readonly readRepositoryInstructions: (cwd: string, fileName: string) => Effect.Effect<string>;
}): SourceControlWritingPolicyResolver {
  const readRecentCommitSubjects = (cwd: string) =>
    dependencies
      .runGit(cwd, [
        "log",
        "-n",
        "20",
        "--no-merges",
        "--no-show-signature",
        "--encoding=UTF-8",
        "--pretty=format:%s",
      ])
      .pipe(
        Effect.map((output) =>
          output
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.length > 0),
        ),
        Effect.orElseSucceed(() => []),
      );

  // Instruction files live at the repository root even when the panel opens a subdirectory.
  const readRepositoryRoot = (cwd: string) =>
    dependencies.runGit(cwd, ["rev-parse", "--show-toplevel"]).pipe(
      Effect.map((output) => output.trim() || cwd),
      Effect.orElseSucceed(() => cwd),
    );

  return Effect.fn("resolveSourceControlWritingPolicyForRepository")(function* (
    cwd: string,
    settings: SourceControlTextGenerationSettings,
  ) {
    if (settings.style.mode !== "repo_conventions") {
      return resolveSourceControlWritingPolicy(settings.style);
    }

    const [recentCommitSubjects, root] = yield* Effect.all(
      [readRecentCommitSubjects(cwd), readRepositoryRoot(cwd)],
      { concurrency: "unbounded" },
    );
    const agentInstructions = yield* dependencies.readRepositoryInstructions(root, "AGENTS.md");
    const isClaudeWriter =
      settings.modelSelection.instanceId === "claudeAgent" ||
      (yield* settings.getProviders).some(
        (provider) =>
          provider.instanceId === settings.modelSelection.instanceId &&
          provider.driver === "claudeAgent",
      );
    const claudeInstructions = isClaudeWriter
      ? yield* dependencies.readRepositoryInstructions(root, "CLAUDE.md")
      : "";

    return resolveSourceControlWritingPolicy(settings.style, recentCommitSubjects, [
      ...(agentInstructions ? [`Local AGENTS.md:\n${agentInstructions}`] : []),
      ...(claudeInstructions && claudeInstructions !== agentInstructions
        ? [`Local CLAUDE.md:\n${claudeInstructions}`]
        : []),
    ]);
  });
}

function resolveSourceControlWritingPolicy(
  style: SourceControlWritingStyleSettings,
  recentCommitSubjects: readonly string[] = [],
  repositoryInstructionSections: readonly string[] = [],
): TextGenerationPolicy {
  switch (style.mode) {
    case "conventional_commits":
      return conventionalCommitsTextGenerationPolicy;
    case "custom":
      return customTextGenerationPolicy(
        style.customInstructions
          ? {
              commitInstructions: style.customInstructions,
              changeRequestInstructions: style.customInstructions,
            }
          : {},
      );
    case "repo_conventions": {
      const examples = [
        ...(recentCommitSubjects.length > 0
          ? [["Recent commit subjects from this repository:", ...recentCommitSubjects].join("\n")]
          : []),
        ...repositoryInstructionSections,
      ].join("\n\n");
      if (!examples) {
        return repositoryConventionsTextGenerationPolicy;
      }
      return {
        ...repositoryConventionsTextGenerationPolicy,
        commitInstructions: `${repositoryConventionsTextGenerationPolicy.commitInstructions}\n\n${examples}`,
        changeRequestInstructions: `${repositoryConventionsTextGenerationPolicy.changeRequestInstructions}\n\n${examples}`,
      };
    }
  }
}
