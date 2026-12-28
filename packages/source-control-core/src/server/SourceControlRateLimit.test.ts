import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { sourceControlProviderError } from "./SourceControlProvider.ts";
import * as SourceControlRateLimit from "./SourceControlRateLimit.ts";

const github = { provider: SourceControlProviderKind.make("github"), host: "github.com" };

it("parses Retry-After seconds and HTTP dates", () => {
  assert.equal(SourceControlRateLimit.retryAtFromHeader("120", 1_000), 121_000);
  assert.equal(
    SourceControlRateLimit.retryAtFromHeader("Thu, 01 Jan 1970 00:02:01 GMT", 1_000),
    121_000,
  );
  assert.isUndefined(SourceControlRateLimit.retryAtFromHeader("0", 1_000));
  assert.isUndefined(SourceControlRateLimit.retryAtFromHeader("later", 1_000));
});

it.effect("lets an interactive request through without clearing an active pause", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_000);
    const limits = yield* SourceControlRateLimit.SourceControlRateLimit;
    const lease = yield* limits.check(github);
    yield* limits.recordRateLimit({ ...github, lease, retryAt: 121_000 });

    const interactiveLease = yield* limits.check(github, { allowPaused: true });
    yield* limits.recordSuccess({ ...github, lease: interactiveLease });

    assert.equal(interactiveLease, 1);
    const paused = yield* Effect.flip(limits.check(github));
    assert.equal(paused.retryAt, 121_000);
    assert.equal(
      paused.detail,
      "github requests to github.com are paused due to a rate limit. Retry at 1970-01-01T00:02:01.000Z.",
    );

    yield* limits.recordRateLimit({ ...github, lease: interactiveLease, retryAt: 61_000 });
    assert.equal((yield* Effect.flip(limits.check(github))).retryAt, 121_000);
  }).pipe(Effect.provide(SourceControlRateLimit.layer)),
);

it.effect("does not let an older success clear a concurrent pause", () =>
  Effect.gen(function* () {
    const limits = yield* SourceControlRateLimit.SourceControlRateLimit;
    const firstLease = yield* limits.check(github);
    const concurrentLease = yield* limits.check(github);

    yield* limits.recordRateLimit({ ...github, lease: firstLease });
    yield* limits.recordSuccess({ ...github, lease: concurrentLease });

    assert.equal((yield* Effect.flip(limits.check(github))).retryAt, 30_000);
  }).pipe(Effect.provide(SourceControlRateLimit.layer)),
);

it.effect("starts a fresh cooldown when a concurrent refusal arrives after the pause expires", () =>
  Effect.gen(function* () {
    const limits = yield* SourceControlRateLimit.SourceControlRateLimit;
    const lease = yield* limits.check(github);
    yield* limits.recordRateLimit({ ...github, lease, retryAt: 10_000 });
    yield* TestClock.setTime(11_000);

    const retryAt = yield* limits.recordRateLimit({
      ...github,
      lease,
      initialCooldown: Duration.minutes(1),
    });
    assert.equal(retryAt, 71_000);
    assert.equal((yield* Effect.flip(limits.check(github))).retryAt, retryAt);
  }).pipe(Effect.provide(SourceControlRateLimit.layer)),
);

it.effect("shares provider backoff with best-effort panel reads", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_000);
    const limits = yield* SourceControlRateLimit.SourceControlRateLimit;
    let attempts = 0;
    const rateLimited = sourceControlProviderError({
      provider: SourceControlProviderKind.make("bitbucket"),
      operation: "listChangeRequests",
      cwd: "/repo",
      error: {
        _tag: "BitbucketResponseError",
        status: 429,
        retryAt: 121_000,
        detail: "Bitbucket returned HTTP 429.",
      },
    });

    yield* SourceControlRateLimit.protectProviderRequest({
      limits,
      provider: SourceControlProviderKind.make("bitbucket"),
      baseUrl: "https://Bitbucket.example.test:8443/path",
      effect: Effect.sync(() => {
        attempts += 1;
      }).pipe(Effect.andThen(Effect.fail(rateLimited))),
    }).pipe(Effect.exit);

    assert.equal(
      (yield* Effect.flip(
        limits.check({
          provider: SourceControlProviderKind.make("bitbucket"),
          host: "bitbucket.example.test:8443",
        }),
      )).retryAt,
      121_000,
    );

    assert.equal(
      yield* limits.check({
        provider: SourceControlProviderKind.make("bitbucket"),
        host: "bitbucket.example.test",
      }),
      0,
    );
    assert.equal(
      yield* limits.check({
        provider: SourceControlProviderKind.make("bitbucket"),
        host: "bitbucket.example.test:9443",
      }),
      0,
    );

    const paused = yield* SourceControlRateLimit.protectProviderRequest({
      limits,
      provider: SourceControlProviderKind.make("bitbucket"),
      baseUrl: "https://bitbucket.example.test:8443/other",
      effect: Effect.sync(() => {
        attempts += 1;
      }),
    }).pipe(Effect.flip);

    assert.equal(attempts, 1);
    assert.deepInclude(paused, {
      _tag: "SourceControlRateLimitPausedError",
      provider: SourceControlProviderKind.make("bitbucket"),
      host: "bitbucket.example.test:8443",
      retryAt: 121_000,
    });
  }).pipe(Effect.provide(SourceControlRateLimit.layer)),
);

it.effect("does not pause panel reads after ordinary provider failures", () =>
  Effect.gen(function* () {
    const limits = yield* SourceControlRateLimit.SourceControlRateLimit;
    const failed = sourceControlProviderError({
      provider: SourceControlProviderKind.make("gitlab"),
      operation: "getCommitAvatarUrl",
      cwd: "/repo",
      error: { _tag: "GitLabCliCommandError" },
      detail: "Provider request failed.",
    });

    yield* SourceControlRateLimit.protectProviderRequest({
      limits,
      provider: SourceControlProviderKind.make("gitlab"),
      baseUrl: "https://gitlab.example.test",
      effect: Effect.fail(failed),
    }).pipe(Effect.exit);

    assert.equal(
      yield* limits.check({
        provider: SourceControlProviderKind.make("gitlab"),
        host: "gitlab.example.test",
      }),
      0,
    );
  }).pipe(Effect.provide(SourceControlRateLimit.layer)),
);

it.effect("panel reads honor GitHub adapter cooldowns on enterprise ports", () =>
  Effect.gen(function* () {
    const limits = yield* SourceControlRateLimit.SourceControlRateLimit;
    const key = {
      provider: SourceControlProviderKind.make("github"),
      host: "github.example.test:8443",
    };
    const lease = yield* limits.check(key);
    yield* limits.recordRateLimit({ ...key, lease });
    let attempts = 0;
    const read = (baseUrl: string) =>
      SourceControlRateLimit.protectProviderRequest({
        limits,
        provider: SourceControlProviderKind.make("github"),
        baseUrl,
        effect: Effect.sync(() => {
          attempts += 1;
        }),
      });

    const paused = yield* read("https://GitHub.example.test:8443/api/v3").pipe(Effect.flip);
    assert.equal(paused._tag, "SourceControlRateLimitPausedError");
    assert.equal(attempts, 0);
    yield* read("https://github.example.test:9443/api/v3");
    yield* read("https://github.example.test/api/v3");
    assert.equal(attempts, 2);
  }).pipe(Effect.provide(SourceControlRateLimit.layer)),
);
