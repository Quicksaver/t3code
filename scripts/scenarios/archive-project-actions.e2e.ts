/// <reference lib="dom" />
import { expect } from "e2e";
import * as Schema from "effect/Schema";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { T3_HOME } from "../e2e.config.ts";
import { approvalRequiredThreads, organizeOverMcp } from "./archive.ts";
import { environmentId, makeState, runPromise, test, WEB } from "./t3.ts";

const decodePairing = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ credential: Schema.String })),
);

test(
  "Archive project actions respect cancellation, external restores and permission changes",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const settings = await runPromise(approvalRequiredThreads);
    try {
      await runPromise(settings.apply);
      const origin = app.baseUrl ?? "";
      const project = await t3.project("demo");
      const thread = await t3.thread({ project, title: "Archived elsewhere", messages: ["first"] });
      const parked = await t3.thread({ project, title: "Keep parked", messages: ["second"] });
      await runPromise(organizeOverMcp(origin, thread.threadId, "archive"));
      await runPromise(organizeOverMcp(origin, parked.threadId, "archive"));
      await t3.open("/settings/archived");
      await screen.getByRole("button", "demo", { exact: true }).click();

      const search = screen.getByPlaceholder("Search archived conversations");
      await search.fill("elsewhere");
      const projectActions = screen.getByRole("button", "Project actions for demo");
      const confirm = screen.getByRole("button", "Confirm", { exact: true });
      await projectActions.click();
      await screen.getByRole("menuitem", "Unarchive matching").click();
      await screen.getByRole("button", "Cancel", { exact: true }).click();
      await expect(screen.getByRole("button", "Unarchive Archived elsewhere")).toBeEnabled();

      await projectActions.click();
      await screen.getByRole("menuitem", "Unarchive matching").click();
      await confirm.click();
      await expect(screen.getByText("No matching archived threads")).toBeVisible();
      await search.fill("");
      await expect(screen.getByRole("button", "Unarchive Keep parked")).toBeVisible();

      // A second client restores one of the selected conversations while Delete all is open.
      await runPromise(organizeOverMcp(origin, thread.threadId, "archive"));
      await expect(screen.getByRole("button", "Unarchive Archived elsewhere")).toBeVisible();
      await projectActions.click();
      await screen.getByRole("menuitem", "Delete all").click();
      await expect(confirm).toBeVisible();
      await runPromise(organizeOverMcp(origin, thread.threadId, "unarchive"));
      await browser
        .locator('[aria-label="Unarchive Archived elsewhere"]')
        .waitFor({ state: "detached" });
      await confirm.click();
      await expect(
        screen.getByText("1 succeeded, 1 failed. This conversation has left Archive."),
      ).toBeVisible();
      await expect(screen.getByText("No archived threads")).toBeVisible();
      await app.screenshot("partial-delete");
      await t3.open("/");
      await expect(screen.getByRole("button", /^Archived elsewhere,/)).toBeVisible();
      await expect(screen.getByRole("button", /^Keep parked,/)).toHaveCount(0);

      // Change the real browser grant and revalidate it without navigating away from the prompt.
      const issued = await runPromise(
        makeState(T3_HOME).cli([
          "auth",
          "pairing",
          "create",
          "--scope",
          "orchestration:read",
          "--json",
        ]),
      );
      const { credential } = await runPromise(decodePairing(issued.stdout));
      await runPromise(organizeOverMcp(origin, thread.threadId, "archive"));
      await app.open("/settings/archived");
      await screen.getByRole("button", "demo", { exact: true }).click();
      await projectActions.click();
      await screen.getByRole("menuitem", "Unarchive all").click();
      await expect(confirm).toBeVisible();
      await browser.evaluate(
        async ({ credential, id }) => {
          const response = await window.fetch("/api/auth/browser-session", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ credential }),
          });
          if (!response.ok) throw new Error("Could not switch to a read-only session");
          const registryModule = "/src/rpc/atomRegistry.ts";
          const sessionModule = "/src/state/session.ts";
          const { appAtomRegistry } = (await import(registryModule)) as {
            appAtomRegistry: Pick<AtomRegistry.AtomRegistry, "refresh">;
          };
          const { environmentSession } = (await import(sessionModule)) as {
            environmentSession: { sessionStateAtom: (id: string) => Atom.Atom<unknown> };
          };
          appAtomRegistry.refresh(environmentSession.sessionStateAtom(id));
          return null;
        },
        { credential, id: await runPromise(environmentId(origin)) },
      );
      await browser.locator('[aria-label="Unarchive Archived elsewhere"]:disabled').waitFor();
      await confirm.click();
      await expect(
        screen.getByText("0 succeeded, 1 failed. This connection cannot change threads."),
      ).toBeVisible();
      await expect(screen.getByRole("button", "Unarchive Archived elsewhere")).toBeDisabled();
      await app.screenshot("read-only-archive");
    } finally {
      await runPromise(settings.restore);
    }
  },
);
