import { dispatch } from "./excel/engine.ts";
import type { EnginePayload } from "./excel/engine.ts";
const stored = new Map<string, { name: string; bytes: ArrayBuffer }>();
const roles = new Set([
  "request",
  "inventory",
  "item_master",
  "outbound",
  "allocation",
]);
const send = (message: unknown, transfer: ArrayBuffer[] = []) =>
  (
    self as unknown as {
      postMessage: (message: unknown, transfer: ArrayBuffer[]) => void;
    }
  ).postMessage(message, transfer);
self.onmessage = async (event) => {
  const { id, path, options, files } = event.data;
  try {
    const input: EnginePayload = { path, options, files: {} };
    for (const [role, file] of Object.entries(files) as [
      string,
      { name: string; bytes?: ArrayBuffer },
    ][]) {
      if (!roles.has(role)) throw Error("Unknown workbook role.");
      if (file.bytes) stored.set(role, { name: file.name, bytes: file.bytes });
      const cached = stored.get(role);
      if (!cached) throw Error(`Add the ${role} workbook first.`);
      input.files[role] = { name: file.name, bytes: cached.bytes };
    }
    send({ id, stage: "Processing Excel files in this browser…" });
    const result = await dispatch(input);
    if (result instanceof ArrayBuffer)
      send({ id, done: true, kind: "binary", bytes: result }, [result]);
    else send({ id, done: true, kind: "json", value: result });
  } catch (error) {
    send({
      id,
      done: true,
      error: (error as Error).message || "Browser Excel processing failed.",
    });
  }
};
