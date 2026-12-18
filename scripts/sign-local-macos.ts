import type { SignOptions } from "@electron/osx-sign";

import sign from "./sign-macos.ts";

export function localMacSigningOptions(
  options: SignOptions,
  identity: string | undefined,
): SignOptions {
  if (!identity || !/^[A-F0-9]{40}$/u.test(identity)) {
    throw new Error(
      "Local macOS signing requires the certificate selected by the build preflight.",
    );
  }
  return { ...options, identity, type: "development" };
}

/** Sign during packaging, before either the DMG or updater ZIP is created. */
export default async function signLocalMac(options: SignOptions): Promise<void> {
  const identity = process.env.T3CODE_MACOS_LOCAL_SIGNING_IDENTITY;
  await sign(localMacSigningOptions(options, identity));
}
