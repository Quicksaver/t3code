import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../src/connection/runtime";
import { appAtomRegistry } from "../src/rpc/atomRegistry";
import { environmentSession } from "../src/state/session";

export function archiveState() {
  const cleanup = new DisposableStack();
  cleanup.defer(() => appAtomRegistry.reset());

  function seed<A>(atom: Atom.Atom<A>, value: A) {
    const node = appAtomRegistry.ensureNode(atom);
    node.setInitialValue(value);
    cleanup.defer(appAtomRegistry.mount(atom));
    return (next: A) => node.setInitialValue(next);
  }

  // Keep the registry offline so discovery cannot replace the supplied session and shell state.
  seed(connectionAtomRuntime.layer, Layer.effectContext(Effect.never));

  function grant(environmentId: EnvironmentId, allowed = true) {
    const session = (operate: boolean) =>
      AsyncResult.success({
        authenticated: true,
        auth: {
          policy: "loopback-browser" as const,
          bootstrapMethods: [],
          sessionMethods: [],
          sessionCookieName: "session",
        },
        permissions: operate ? [AuthOrchestrationOperateScope] : [],
      });
    const set = seed(environmentSession.sessionStateAtom(environmentId), session(allowed));
    return (operate: boolean) => set(session(operate));
  }

  return { seed, grant, [Symbol.dispose]: () => cleanup.dispose() };
}
