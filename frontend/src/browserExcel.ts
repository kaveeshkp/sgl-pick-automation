const MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export class BrowserExcel {
  private worker: Worker | undefined;
  private sequence = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private cache = new Map<string, File>();
  private disposed = false;
  private pending?: {
    id: number;
    resolve: (value: Response) => void;
    reject: (error: Error) => void;
    progress?: (stage: string) => void;
  };
  run(
    path: string,
    body: FormData,
    progress?: (stage: string) => void,
  ): Promise<Response> {
    // Snapshot the form; never send auth headers, cookies or tokens into the worker.
    const fields: [string, FormDataEntryValue][] = [];
    body.forEach((value, key) => fields.push([key, value]));
    const task = this.queue.then(() => this.execute(path, fields, progress));
    this.queue = task.catch(() => {});
    return task;
  }
  private async execute(
    path: string,
    fields: [string, FormDataEntryValue][],
    progress?: (stage: string) => void,
  ): Promise<Response> {
    if (this.disposed) throw Error("Browser processing was stopped.");
    const options: Record<string, string> = {},
      files: Record<string, { name: string; bytes?: ArrayBuffer }> = {},
      current = new Map<string, File>();
    const transfer: ArrayBuffer[] = [];
    for (const [role, value] of fields) {
      if (typeof value === "string") {
        options[role] = value;
        continue;
      }
      if (value.size > 25 * 1024 * 1024)
        throw Error("Each workbook must be under 25 MB.");
      current.set(role, value);
      const file: { name: string; bytes?: ArrayBuffer } = { name: value.name };
      if (this.cache.get(role) !== value) {
        file.bytes = await value.arrayBuffer();
        transfer.push(file.bytes);
      }
      files[role] = file;
    }
    if (this.disposed) throw Error("Browser processing was stopped.");
    if (!this.worker) {
      this.worker = new Worker(new URL("./excel.worker.ts", import.meta.url), {
        type: "module",
      });
      this.worker.onmessage = (event) => {
        const data = event.data,
          pending = this.pending;
        if (!pending || pending.id !== data.id) return;
        if (data.stage) pending.progress?.(data.stage);
        if (!data.done) return;
        this.pending = undefined;
        if (data.error) {
          this.cache.clear();
          pending.reject(new Error(data.error));
        } else
          pending.resolve(
            data.kind === "binary"
              ? new Response(data.bytes, { headers: { "Content-Type": MIME } })
              : Response.json(data.value),
          );
      };
      this.worker.onerror = () => {
        this.pending?.reject(
          new Error(
            "Browser Excel engine could not start. Reload the application and try again.",
          ),
        );
        this.pending = undefined;
        this.worker?.terminate();
        this.worker = undefined;
        this.cache.clear();
      };
    }
    return new Promise<Response>((resolve, reject) => {
      const id = ++this.sequence;
      this.pending = {
        id,
        progress,
        resolve: (value) => {
          for (const [role, file] of current) this.cache.set(role, file);
          resolve(value);
        },
        reject,
      };
      this.worker!.postMessage({ id, path, options, files }, transfer);
    });
  }
  dispose() {
    this.disposed = true;
    this.pending?.reject(new Error("Browser processing was stopped."));
    this.pending = undefined;
    this.worker?.terminate();
    this.worker = undefined;
    this.cache.clear();
  }
}
