import { msg, useMessages, T } from "gt-react";
import type { VcsPanelCommitSummary, VcsPanelFileChange } from "@t3tools/contracts/git";
import { useEffect, useState, type ComponentProps } from "react";
import {
  isSourceControlPanelCommandInterrupted,
  type useSourceControlPanelApi,
} from "~/state/sourceControlPanel";
import { FileChangeList } from "./SourceControlPanelRows";
import { Button } from "../ui/button";

export function CommitFileChanges({
  commit,
  api,
  cwd,
  ...props
}: Omit<ComponentProps<typeof FileChangeList>, "files"> & {
  readonly commit: VcsPanelCommitSummary;
  readonly api: ReturnType<typeof useSourceControlPanelApi>;
  readonly cwd: string;
}) {
  const resolve = useMessages();
  const [files, setFiles] = useState<readonly VcsPanelFileChange[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load deferred commit files from the owning environment and ignore results after unmount.
  useEffect(() => {
    if (!commit.filesDeferred || !api) return;
    let active = true;
    void api.vcs
      .commitFiles({ cwd, sha: commit.sha }, attempt > 0)
      .then((result) => {
        if (active) setFiles(result.files);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(
            isSourceControlPanelCommandInterrupted(cause)
              ? msg("Loading interrupted.")
              : msg("Could not load commit files."),
          );
      });
    return () => {
      active = false;
    };
  }, [api, cwd, commit.sha, commit.filesDeferred, attempt]);
  if (!commit.filesDeferred) return <FileChangeList {...props} files={commit.files} />;
  if (error)
    return (
      <div className="flex flex-wrap items-center gap-2 px-3 py-1 text-xs text-error-foreground">
        <span>{resolve(error)}</span>
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => {
            setError(null);
            setFiles(null);
            setAttempt((value) => value + 1);
          }}
        >
          <T>Retry</T>
        </Button>
      </div>
    );
  if (!files)
    return (
      <div className="px-3 py-1 text-xs text-muted-foreground">
        <T>Loading files...</T>
      </div>
    );
  return <FileChangeList {...props} files={files} />;
}
