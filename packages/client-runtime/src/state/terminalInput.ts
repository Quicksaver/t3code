import {
  chunkTerminalWrite,
  terminalWritePhase,
  type TerminalSessionInput,
  type TerminalWriteInput,
} from "@t3tools/contracts/terminal";

export async function writeTerminalInitialInput<Result extends { readonly _tag: string }>(
  target: TerminalSessionInput,
  data: string,
  write: (input: TerminalWriteInput) => Promise<Result>,
  closeIncomplete?: () => Promise<{ readonly _tag: string }>,
) {
  const chunks = chunkTerminalWrite(data);
  if (chunks.length <= 1) return write({ ...target, data });

  const send = (index: number) =>
    write({
      ...target,
      data: chunks[index]!,
      plainWrite: terminalWritePhase(index, chunks.length)!,
    });
  const last = chunks.length - 1;
  let index = 0;
  let result = await send(index);
  while (index < last && result._tag === "Success") {
    index++;
    result = await send(index);
  }
  if (result._tag !== "Success") {
    // Close before abort releases queued input. A lost final reply can mean the command is running.
    if (index < last && (await closeIncomplete?.())?._tag === "Success") return result;
    await write({ ...target, data: "", plainWrite: "abort" });
  }
  return result;
}
