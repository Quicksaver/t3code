import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { textDirection } from "~/textDirection";

import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";

export interface SourceControlItemEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machine: EnvironmentMachineKind;
}

/** Names every environment holding an item, like the environment line of sidebar threads. */
export function SourceControlItemEnvironmentLabels({
  environments,
}: {
  readonly environments: readonly SourceControlItemEnvironment[];
}) {
  return environments.map((environment) => (
    <span key={environment.environmentId} className="inline-flex min-w-0 items-center gap-1.5">
      <EnvironmentMachineIcon
        aria-hidden
        kind={environment.machine}
        className="size-3.5 shrink-0 text-icon-muted"
      />
      <span className="min-w-0 truncate" dir={textDirection(environment.label)}>
        {environment.label}
      </span>
    </span>
  ));
}

export function SourceControlItemEnvironmentRows({
  environments,
}: {
  readonly environments: readonly SourceControlItemEnvironment[];
}) {
  if (environments.length === 0) return null;
  return (
    <div className="grid gap-1">
      {environments.map((environment) => (
        <div key={environment.environmentId} className="flex min-w-0 items-center gap-2">
          <EnvironmentMachineIcon
            aria-hidden
            kind={environment.machine}
            className="size-3 shrink-0 stroke-muted-foreground"
          />
          <span
            className="min-w-0 truncate text-foreground/75"
            dir={textDirection(environment.label)}
          >
            {environment.label}
          </span>
        </div>
      ))}
    </div>
  );
}
