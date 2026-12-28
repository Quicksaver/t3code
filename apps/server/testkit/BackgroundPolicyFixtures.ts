import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BackgroundPolicy from "../src/background/BackgroundPolicy.ts";

export function backgroundPolicyTestLayer(
  overrides: Partial<BackgroundPolicy.BackgroundPolicy["Service"]> = {},
): Layer.Layer<BackgroundPolicy.BackgroundPolicy> {
  return Layer.succeed(BackgroundPolicy.BackgroundPolicy, {
    reportClientActivity: () => Effect.void,
    removeRpcClient: () => Effect.void,
    snapshot: Effect.die(new Error("Unexpected call to BackgroundPolicy.snapshot")),
    subscribe: Effect.die(new Error("Unexpected call to BackgroundPolicy.subscribe")),
    hasDemand: () => Effect.die(new Error("Unexpected call to BackgroundPolicy.hasDemand")),
    shouldRunScopeWork: () => Effect.succeed(true),
    shouldRunOpportunisticWork: Effect.succeed(true),
    shouldRunHostWork: Effect.succeed(true),
    ...overrides,
  });
}
