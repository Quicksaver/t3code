import type { SignOptions } from "@electron/osx-sign";
import { expect, it } from "vite-plus/test";

import { localMacSigningOptions } from "./sign-local-macos.ts";

it("replaces the builder placeholder with the selected certificate and retains entitlements", () => {
  const identity = "A".repeat(40);
  const options = {
    app: "/tmp/T3 Code.app",
    identity: "-",
    type: "distribution",
    optionsForFile: () => ({ entitlements: "/tmp/entitlements.plist", hardenedRuntime: true }),
  } satisfies SignOptions;
  expect(localMacSigningOptions(options, identity)).toStrictEqual({
    ...options,
    identity,
    type: "development",
  });
});

it.each([undefined, "", "-", "Apple Development", "A".repeat(39)])(
  "refuses to fall back to ad-hoc signing with identity %s",
  (identity) => {
    expect(() =>
      localMacSigningOptions({ app: "/tmp/T3 Code.app", identity: "-" }, identity),
    ).toThrow("certificate selected by the build preflight");
  },
);
