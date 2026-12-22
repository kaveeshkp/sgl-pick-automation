import * as XLSX from "xlsx";
import Decimal from "decimal.js";
export type Data = Record<string, any>;
export type Input = ArrayBuffer | Uint8Array;
export type RecordRow = { row: number; sheet: string; values: Data };
export const ATTRIBUTES = [
  "color",
  "size",
  "style",
  "supplier",
  "plant",
  "client so",
  "client so line",
  "po cust dec",
  "customer ref number",
  "item id",
  "invoice number 1",
];
export const ATTRIBUTE_LABELS = [
  "Color (Attr1)",
  "Size (Attr2)",
  "Style (Attr3)",
  "Supplier (Attr4)",
  "Plant (Attr5)",
  "Client So (Attr6)",
  "Client So Line (Attr7)",
  "Po Cust Dec (Attr8)",
  "Customer Ref Number (Attr9)",
  "Item Id (Attr10)",
  "Invoice Number 1 (Attr11)",
];
export const SUFFIXES = ["-IN", "-CA", "-CS", "-M", "-BB"];
export const ALIASES: Record<string, string> = {
  "request no": "approved no",
  "load id": "approved no",
  display_order_nmber: "approved no",
  "requested location": "req location",
  "picked location": "req location",
  outlet: "req location",
  display_item_number: "item code",
  "approved qty": "req qty",
  "sum of approved qty": "req qty",
  "ordered qty": "req qty",
  qty: "req qty",
  "item qty": "req qty",
  "qty or serial number": "req qty",
  "route seq": "route sq",
  "invoice number1": "invoice number 1",
};
export function text(value: any): string {
  return value == null
    ? ""
    : value instanceof Date
      ? value
          .toISOString()
          .replace("T", " ")
          .replace(/\.000Z$/, "")
      : typeof value === "boolean"
        ? value
          ? "True"
          : "False"
        : String(value).trim();
}
export function fail(message: string): never {
  throw Error(message);
}
export function isISODate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number(value.slice(0, 4)) < 1
  )
    return false;
  const date = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
export function decimal(value: any): Decimal {
  const n = new Decimal(text(value) || "NaN");
  if (!n.isFinite()) fail("Invalid quantity");
  return n;
}
export function whole(value: any): number {
  const n = decimal(value);
  if (n.isNegative() || !n.isInteger() || !Number.isSafeInteger(n.toNumber()))
    fail("Sticker generation requires whole non-negative NOS quantities");
  return n.toNumber();
}
export async function sha(input?: Input | string): Promise<string> {
  if (input == null || (typeof input === "string" && !input.length)) return "";
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : new Uint8Array(input);
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
// Match the historical settings fingerprint so saved review decisions stay bound.
export function canonical(value: any): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(", ") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((key) => canonical(key) + ": " + canonical(value[key]))
        .join(", ") +
      "}"
    );
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}
export function strictJSON(value: string): Data {
  const parsed = JSON.parse(value);
  const stack: { object: boolean; key: boolean; seen: Set<string> }[] = [];
  for (const [token] of value.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\],:]/g)) {
    const top = stack.at(-1);
    if (token === "{") stack.push({ object: true, key: true, seen: new Set() });
    else if (token === "[")
      stack.push({ object: false, key: false, seen: new Set() });
    else if (token === "}" || token === "]") stack.pop();
    else if (token === "," && top?.object) top.key = true;
    else if (token.startsWith('"') && top?.object && top.key) {
      const key = JSON.parse(token);
      if (top.seen.has(key))
        fail(`Duplicate key '${key}' in resolutions JSON payload`);
      top.seen.add(key);
      top.key = false;
    }
  }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object")
    fail("Invalid resolutions JSON payload");
  return parsed;
}
const books = new WeakMap<object, XLSX.WorkBook>();
export function book(input: Input): XLSX.WorkBook {
  let wb = books.get(input);
  if (!wb) {
    wb = XLSX.read(input, {
      type: "array",
      dense: true,
      cellDates: true,
      cellFormula: false,
      cellHTML: false,
    });
    books.set(input, wb);
  }
  return wb;
}
export function rows(input: Input, name: string): any[][] {
  const sheet = book(input).Sheets[name];
  if (!sheet) fail(`Missing worksheet '${name}'`);
  if (!sheet["!ref"]) return [];
  const dense = (sheet as any)["!data"];
  const range = XLSX.utils.decode_range(sheet["!ref"]);
  const maxCells = 5_000_000;
  const oversized = (end: { r: number; c: number }) =>
    end.r > 250000 || end.c > 2000 || (end.r + 1) * (end.c + 1) > maxCells;
  const reject = () => fail("Worksheet dimensions exceed the supported limit. Remove unused formatted rows or columns.");
  if (oversized(range.e)) {
    // Excel can declare the entire grid used because of formatting alone.
    // Inspect stored cells, never walk that declared grid or alter the workbook.
    let lastRow = -1, lastCol = -1, scanned = 0;
    const include = (r: number, c: number, cell: any) => {
      if (++scanned > maxCells) reject();
      if (!cell || (cell.t !== "e" && (cell.v === null || cell.v === undefined || cell.v === ""))) return;
      lastRow = Math.max(lastRow, r); lastCol = Math.max(lastCol, c);
      if (oversized({ r: lastRow, c: lastCol })) reject();
    };
    if (dense) {
      for (const r of Object.keys(dense)) {
        if (!/^\d+$/.test(r)) continue;
        for (const c of Object.keys(dense[r] || {}))
          if (/^\d+$/.test(c)) include(Number(r), Number(c), dense[r][c]);
      }
    } else {
      for (const address of Object.keys(sheet))
        if (/^[A-Z]+[1-9]\d*$/.test(address)) {
          const { r, c } = XLSX.utils.decode_cell(address);
          include(r, c, sheet[address]);
        }
    }
    if (lastRow < 0) return [];
    range.e = { r: lastRow, c: lastCol };
  }
  const result = [];
  for (let r = 0; r <= range.e.r; r++) {
    const values = [];
    for (let c = 0; c <= range.e.c; c++) {
      const cell = dense
        ? dense[r]?.[c]
        : sheet[XLSX.utils.encode_cell({ r, c })];
      values.push(
        cell?.t === "e"
          ? cell.w || XLSX.utils.format_cell(cell)
          : (cell?.v ?? null),
      );
    }
    result.push(values);
  }
  return result;
}
export function table(
  input: Input,
  required: string[],
  aliases: Record<string, string> = {},
  sheetName?: string,
  duplicateNonRequired = false,
  stop = 200,
  headerRow?: number,
  detectSalesLayout = false,
): RecordRow[] {
  const wb = book(input);
  if (sheetName && !wb.SheetNames.includes(sheetName))
    fail(`Missing worksheet '${sheetName}'`);
  const candidates: RecordRow[][] = [];
  for (const name of sheetName ? [sheetName] : wb.SheetNames) {
    const data = rows(input, name);
    for (let index = 0; index < Math.min(20, data.length); index++) {
      const labels = data[index].map(value => text(value).toLowerCase());
      const knownSalesLayout = detectSalesLayout &&
        ["order number", "item", "qty", "pick location", "route"].every(label => labels.includes(label));
      const columnAliases = knownSalesLayout
        ? {...aliases, "order number": "sales order no", item: "item code", "pick location": "req location"}
        : aliases;
      const headers = labels.map(label => columnAliases[label] || label);
      if (
        !required.every((key) => headers.includes(key)) ||
        (headerRow !== undefined && headerRow !== index + 1)
      )
        continue;
      const checked = headers.filter(
        (h) => h && (duplicateNonRequired ? required.includes(h) : true),
      );
      if (new Set(checked).size !== checked.length)
        fail(`Duplicate headers in ${name}, row ${index + 1}`);
      let count = headers.length;
      while (count && !headers[count - 1]) count--;
      const unique = new Map<string, number>();
      headers.slice(0, count).forEach((h, i) => {
        if (h && !unique.has(h)) unique.set(h, i);
      });
      const records: RecordRow[] = [];
      let empty = 0;
      for (let r = index + 1; r < data.length; r++) {
        const row = data[r].slice(0, count);
        if (row.some((v) => v !== null && v !== "")) {
          empty = 0;
          records.push({
            row: r + 1,
            sheet: name,
            values: Object.fromEntries(
              [...unique].map(([h, i]) => [h, row[i] ?? null]),
            ),
          });
        } else if (stop > 0 && ++empty >= stop) break;
      }
      candidates.push(records);
      break;
    }
  }
  if (candidates.length !== 1)
    fail(
      `Expected one sheet with columns ${JSON.stringify([...required].sort())}; found ${candidates.length}. Open Different request format to confirm the worksheet, header row and columns.`,
    );
  return candidates[0];
}
export function sheetRecords(input: Input, name: string): Data[] {
  const data = rows(input, name);
  const headers = data[0] || [];
  return data
    .slice(1)
    .filter((row) => row.some((v) => v != null))
    .map((row) =>
      Object.fromEntries(headers.map((h, i) => [h, row[i] ?? null])),
    );
}
export async function previewColumns(input: Input, sheet = "", header = 1) {
  if (!Number.isInteger(header) || header < 1 || header > 20)
    fail("Header row must be between 1 and 20");
  const wb = book(input),
    name = sheet || wb.SheetNames[0];
  if (!wb.Sheets[name]) fail("Selected worksheet was not found");
  const headers = (rows(input, name)[header - 1] || [])
    .slice(0, 80)
    .map(text)
    .filter(Boolean);
  if (!headers.length || headers.some((h) => h.length > 150))
    fail("Select a header row containing short column names");
  if (new Set(headers.map((h) => h.toLowerCase())).size !== headers.length)
    fail("Selected header row has duplicate names; choose a different row");
  return {
    sheets: wb.SheetNames,
    sheet: name,
    header_row: header,
    headers,
    file_hash: await sha(input),
  };
}
export async function columnMapping(input: Input, mapping: Data, serial = false) {
  if (!mapping || mapping.file_hash !== (await sha(input)))
    fail(
      "Column mapping belongs to a different request file. Review it again.",
    );
  const preview = await previewColumns(
      input,
      text(mapping.sheet),
      mapping.header_row ?? 1,
    ),
    columns = mapping.columns;
  if (
    !columns ||
    Array.isArray(columns) ||
    typeof columns !== "object" ||
    !Object.keys(columns).length
  )
    fail("Confirm the request column mapping first");
  const fields = [
    "item code",
    "req qty",
    "req location",
    "approved no",
    "route sq",
    "job id",
    "route",
    "comments",
    "sales order no",
    "customer name",
    ...(serial ? ["serial"] : []),
  ];
  const aliases: Record<string,string> = serial ? {} : { ...ALIASES },
    headers = preview.headers.map((h) => h.toLowerCase());
  for (const [source, target] of Object.entries(columns)) {
    if (
      !headers.includes(source.toLowerCase()) ||
      !fields.includes(target as string)
    )
      fail("Column mapping contains an unknown source or target");
    if (
      ["sales order no", "sales order number", "order number"].includes(source.toLowerCase()) &&
      target === "approved no"
    )
      fail(
        "Sales Order No is a sales reference, not a Load ID. Use special-order setup.",
      );
    aliases[source.toLowerCase()] = target as string;
  }
  const mapped = headers.map((h) => aliases[h] || h);
  if (new Set(mapped).size !== mapped.length)
    fail("Two columns map to the same field; keep only one mapping");
  if (
    !["item code", "req qty", ...(serial ? ["serial"] : [])].every((k) => mapped.includes(k))
  )
    fail(
      serial ? "Map Item Code, Quantity and Serial Number before continuing" : "Map Item Code and Quantity before continuing",
    );
  return { preview, aliases };
}

export function detectedStock(values: Data) {
  return text(values["req location"]) ? "online" : "normal";
}

export function salesRows(input: Input, aliases = ALIASES, sheet?: string, header?: number) {
  const records = table(input, ["item code", "req qty"], aliases, sheet, false, 200, header, aliases === ALIASES && header === undefined);
  const first = records[0];
  if (first) {
    const headers = rows(input, first.sheet).slice(0, first.row - 1);
    const combined = headers.some(row => row.some(h => text(h).toLowerCase() === "qty or serial number"));
    if (combined) {
      for (const record of records) {
        const qty = text(record.values["req qty"]);
        if (qty && !/^[1-9]\d*$/.test(qty))
          fail("Row " + record.row + ": enter a positive whole quantity. Use Barcode Pick for serial numbers.");
      }
    }
  }
  return records;
}

export async function matchSavedRequestMapping(input: Input, profiles: unknown, serial: boolean) {
  if (!Array.isArray(profiles)) fail("Invalid saved request mappings.");
  const workbook = book(input);
  const matches = new Map<string, Data>();
  for (const sheet of workbook.SheetNames) {
    const data = rows(input, sheet).slice(0, 20);
    for (const [index, row] of data.entries()) {
      const headers = row.slice(0, 80).map(text).filter(Boolean);
      const signature = JSON.stringify([sheet, index + 1, headers]);
      for (const profile of profiles) {
        if (profile.signature !== signature) continue;
        const columns = Object.fromEntries(Object.entries(profile.columns).sort(([a], [b]) => a.localeCompare(b)));
        matches.set(JSON.stringify([signature, columns]), {sheet, header_row:index+1, columns});
      }
    }
  }
  if (matches.size !== 1) return {conflict:matches.size > 1};
  const mapping = {...matches.values().next().value, file_hash:await sha(input)};
  await columnMapping(input, mapping, serial);
  return {mapping, conflict:false};
}
