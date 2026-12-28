import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { assert, it } from "@effect/vitest";

import {
  repositoryPathFromRemoteUrl,
  sourceControlProviderError,
  transportSafeSourceControlErrorValue,
} from "./SourceControlProvider.ts";

it("removes URL credentials, query parameters, and fragments from error transport values", () => {
  assert.strictEqual(
    transportSafeSourceControlErrorValue(
      "https://user:secret@example.test/org/repo/pull/42?token=secret#discussion",
    ),
    "https://example.test/org/repo/pull/42",
  );
});

it("keeps provider wrapper messages structural while sanitizing the transport cause", () => {
  const error = sourceControlProviderError({
    provider: SourceControlProviderKind.make("gitlab"),
    operation: "listChangeRequests",
    cwd: "/repo",
    reference: "https://user:token@gitlab.example.test/group/repo?token=secret",
    error: new Error("raw upstream https://user:token@gitlab.example.test/group/repo?token=secret"),
  });

  assert.strictEqual(error.detail, "Source control provider operation failed.");
  assert.strictEqual(
    error.message,
    "Source control provider gitlab failed in listChangeRequests: Source control provider operation failed.",
  );
  assert.strictEqual(error.message.includes("token"), false);
  assert.deepStrictEqual(error.cause, {
    name: "Error",
    message: "raw upstream https://gitlab.example.test/group/repo",
  });
});

it("preserves finite rate-limit fields in the transport cause", () => {
  const error = sourceControlProviderError({
    provider: SourceControlProviderKind.make("bitbucket"),
    operation: "listChangeRequests",
    cwd: "/repo",
    error: {
      _tag: "BitbucketResponseError",
      failureKind: "rate-limited",
      status: 429,
      retryAt: 121_000,
      detail: "Bitbucket returned HTTP 429.",
    },
  });

  assert.deepInclude(error.cause, {
    _tag: "BitbucketResponseError",
    failureKind: "rate-limited",
    status: 429,
    retryAt: 121_000,
  });
});

it.each([
  ["git@github.com:T3Tools/t3code.git", "T3Tools/t3code"],
  ["gitlab.com:T3Tools/platform/t3code", "T3Tools/platform/t3code"],
  ["https://github.com/T3Tools/t3code.git", "T3Tools/t3code"],
  ["https://dev.azure.com/Acme/My Project/_git/My Repo", "Acme/My Project/_git/My Repo"],
  ["ssh://git@git.example.test/Team Repos/My App.git", "Team Repos/My App"],
  ["ssh://git@git.example.test/team#1/spec#2026.git", "team#1/spec#2026"],
  ["git://git.example.test/team#1/spec#2026.git", "team#1/spec#2026"],
  ["https://dev azure.com/Acme/Repo", null],
  ["https://dev.azure.com/Acme/My\tProject/_git/My Repo", null],
  ["https://dev.azure.com/Acme/ /My Repo", null],
  ["C:/repos/t3code", null],
  ["file:///tmp/T3Tools/t3code.git", null],
])("reads the repository path of %s", (remoteUrl, expected) => {
  assert.strictEqual(repositoryPathFromRemoteUrl(remoteUrl), expected);
});
