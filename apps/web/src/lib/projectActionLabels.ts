import {
  hasRightToLeftLetter,
  POP_DIRECTIONAL_ISOLATE,
  textDirectionIsolate,
} from "~/textDirection";

export function isolateName(name: string) {
  return hasRightToLeftLetter(name)
    ? textDirectionIsolate(name) + name + POP_DIRECTIONAL_ISOLATE
    : name;
}

export function projectActionTitle(target?: { label: string; environmentLabel: string }) {
  if (!target) return undefined;
  const { label, environmentLabel } = target;
  // Saved panels only have the combined label. Either name can contain the separator.
  const suffix = ` · ${environmentLabel}`;
  if (!label.endsWith(suffix)) return label;
  return `${isolateName(label.slice(0, -suffix.length))} · ${isolateName(environmentLabel)}`;
}
