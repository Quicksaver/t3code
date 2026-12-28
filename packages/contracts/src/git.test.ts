import {
  VcsPanelBranchActionInput,
  VcsPanelFileDiffInput,
  VcsPanelDeleteBranchInput,
  VcsPanelFileActionInput,
  VcsPanelWorkingTreeFileEnrichmentResult,
  VcsPanelWorktreeChangeSet,
} from "./git.ts";
import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

const decodeVcsPanelWorktreeChangeSet = Schema.decodeUnknownSync(VcsPanelWorktreeChangeSet);
const decodeVcsPanelBranchActionInput = Schema.decodeUnknownSync(VcsPanelBranchActionInput);
const decodeVcsPanelDeleteBranchInput = Schema.decodeUnknownSync(VcsPanelDeleteBranchInput);
const decodeVcsPanelFileDiffInput = Schema.decodeUnknownSync(VcsPanelFileDiffInput);
const decodeVcsPanelFileActionInput = Schema.decodeUnknownSync(VcsPanelFileActionInput);
const encodeVcsPanelEnrichmentResult = Schema.encodeSync(VcsPanelWorkingTreeFileEnrichmentResult);

describe("VcsPanelWorktreeChangeSet", () => {
  it("preserves significant trailing whitespace in branch names", () => {
    const name = "main\u3000";
    const worktree = {
      branchName: name,
      worktreePath: "/repo",
      current: false,
      changeGroups: [],
    };
    expect(decodeVcsPanelWorktreeChangeSet(worktree)).toEqual(worktree);
  });
});
describe("VcsPanelDeleteBranchInput", () => {
  it("accepts a server-resolved branch name instead of client-supplied ref metadata", () => {
    const branchName = "origin/feature/source-control\u3000";
    const parsed = decodeVcsPanelDeleteBranchInput({ cwd: "/repo", branchName, force: true });

    expect(parsed.branchName).toBe(branchName);
    expect(parsed.force).toBe(true);
  });
});

describe("VcsPanelBranchActionInput", () => {
  it("accepts a full-length expected remote SHA for forced pushes", () => {
    const sha = "a".repeat(40);
    const parsed = decodeVcsPanelBranchActionInput({
      cwd: "/repo",
      branchName: "feature",
      force: true,
      expectedRemoteSha: sha,
    });

    expect(parsed.expectedRemoteSha).toBe(sha);
  });

  it("rejects an abbreviated or non-hex expected remote SHA", () => {
    for (const expectedRemoteSha of ["abc1234", `${"a".repeat(39)}g`, "origin/feature"]) {
      expect(() =>
        decodeVcsPanelBranchActionInput({
          cwd: "/repo",
          branchName: "feature",
          force: true,
          expectedRemoteSha,
        }),
      ).toThrow();
    }
  });
});

describe("VcsPanelFileDiffInput", () => {
  it("accepts originalPath for renamed file diffs", () => {
    const parsed = decodeVcsPanelFileDiffInput({
      cwd: "/repo",
      path: "src/new.ts",
      originalPath: "src/old.ts",
      source: { kind: "working-tree", staged: false },
    });

    expect(parsed.originalPath).toBe("src/old.ts");
  });
});

describe("VcsPanel paths", () => {
  it("keeps filenames that differ only by surrounding whitespace distinct", () => {
    const paths = ["report.txt", " report.txt", "report.txt "];
    const fileAction = decodeVcsPanelFileActionInput({ cwd: "/repo", paths });
    const diff = decodeVcsPanelFileDiffInput({
      cwd: "/repo",
      path: " report.txt",
      originalPath: "report.txt ",
    });
    const enrichment = encodeVcsPanelEnrichmentResult({
      files: [
        {
          path: " report.txt",
          originalPath: " old.txt",
          status: "renamed",
          insertions: 0,
          deletions: 0,
        },
      ],
      hiddenPaths: ["report.txt "],
    });

    expect(fileAction.paths).toEqual(paths);
    expect([diff.path, diff.originalPath]).toEqual([" report.txt", "report.txt "]);
    expect(enrichment.files[0]).toMatchObject({ path: " report.txt", originalPath: " old.txt" });
    expect(enrichment.hiddenPaths).toEqual(["report.txt "]);
    expect(() => decodeVcsPanelFileActionInput({ cwd: "/repo", paths: [""] })).toThrow();
  });
});
