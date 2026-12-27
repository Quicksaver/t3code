import type { ProjectScript } from "@t3tools/contracts/project";
import { projectScriptMenuLabel } from "@t3tools/shared/projectScriptsCopy";
import { useMessages } from "gt-react";
import { textDirection } from "~/textDirection";
import { MenuItemLabel } from "./ui/menu";

export function ProjectScriptMenuLabel({ script }: { script: ProjectScript }) {
  const messages = useMessages();
  const label = projectScriptMenuLabel(script, messages);
  const nameStart = label.indexOf(script.name);
  if (nameStart < 0) return <MenuItemLabel>{label}</MenuItemLabel>;
  return (
    <MenuItemLabel>
      {label.slice(0, nameStart)}
      <bdi dir={textDirection(script.name)}>{script.name}</bdi>
      {label.slice(nameStart + script.name.length)}
    </MenuItemLabel>
  );
}
