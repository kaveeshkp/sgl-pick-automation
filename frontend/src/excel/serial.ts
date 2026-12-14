import { table, text, decimal, ATTRIBUTES, fail } from "./io.ts";
import type { Input, Data, RecordRow } from "./io.ts";
export function serialRequests(request: Input, flow: string, options: Data = {}): RecordRow[] {
  return table(request, ["serial", "item code"], {serial1: "serial", ...(flow === "barcode" ? {qty: "req qty", "item qty": "req qty"} : {})}).map(r => ({...r, values: {
    ...r.values,
    ...(flow === "barcode" ? {
      "approved no": text(options.barcode_load_id) || r.values["approved no"],
      "job id": text(options.barcode_job_id) || r.values["job id"],
    } : {}),
  }}));
}
export function matchSerials(
  request: Input,
  inventoryInput: Input,
  flow: string,
  options: Data = {},
): Data {
  if (!["barcode", "month_end"].includes(flow)) fail("Unsupported pick type");
  const requests = serialRequests(request, flow, options),
    inventory = table(
      inventoryInput,
      ["supplier hu", "pallet", "display item number"],
      {},
      undefined,
      false,
      0,
    );
  const exact = new Map<string, typeof inventory>(),
    numeric = new Map<string, typeof inventory>(),
    counts = new Map<string, number>();
  const digits = (v: string) => /^\d+$/.test(v),
    normalized = (v: string) => v.replace(/^0+/, "") || "0";
  for (const r of inventory) {
    const serial = text(r.values["supplier hu"]);
    if (!serial) continue;
    if (!exact.has(serial)) exact.set(serial, []);
    exact.get(serial)!.push(r);
    if (digits(serial)) {
      const key = normalized(serial);
      if (!numeric.has(key)) numeric.set(key, []);
      numeric.get(key)!.push(r);
    }
  }
  for (const r of requests) {
    const s = text(r.values.serial);
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  const result = requests.map((r) => {
    const v = r.values,
      serial = text(v.serial),
      exactMatches = exact.get(serial) || [],
      numericMatches = digits(serial) ? numeric.get(normalized(serial)) || [] : [],
      matches = exactMatches.length ? exactMatches :
        flow === "barcode" && options.confirm_leading_zeros === "true" && numericMatches.length === 1 &&
        text(numericMatches[0].values["display item number"]) === text(v["item code"]) ? numericMatches : [],
      issues: string[] = [];
    let status = "matched",
      suggestions: Data[] = [];
    if (!serial) status = "missing_serial";
    else if (!matches.length) {
      status = "not_found";
      if (digits(serial))
        suggestions = (numeric.get(normalized(serial)) || []).map((c) => ({
          row: c.row,
          serial: text(c.values["supplier hu"]),
          item: text(c.values["display item number"]),
        }));
    } else if (matches.length > 1) status = "multiple_matches";
    else if (
      text(v["item code"]) !== text(matches[0].values["display item number"])
    )
      status = "item_mismatch";
    if (serial && (counts.get(serial) || 0) > 1)
      issues.push("Serial appears more than once in the request");
    if (status === "matched") {
      const stock = matches[0].values;
      if (text(stock.status).toLowerCase() !== "available")
        issues.push("Inventory status is not Available");
      try {
        const available = decimal(stock["actual qty"]).minus(
            decimal(stock["unavailable qty"]),
          ),
          qty = decimal(v["req qty"] ?? v.qty ?? v["item qty"]);
        if (qty.lte(0) || available.lt(qty))
          issues.push("Invalid quantity or insufficient available stock");
        else if (!qty.eq(1))
          issues.push("Current serial export supports quantity 1 per row");
      } catch {
        issues.push("Request or inventory quantity is missing or invalid");
      }
      if (!text(stock.pallet) || ATTRIBUTES.some((k) => !text(stock[k])))
        issues.push("Pallet or inventory attributes are incomplete");
    }
    if (!text(v["approved no"]) || !text(v["job id"]))
      issues.push("Prepared request needs Approved No and Job Id for export");
    return {
      sheet: r.sheet,
      row: r.row,
      serial,
      ...(flow === "barcode" && options.confirm_leading_zeros === "true" ? {matched_serial: matches.length === 1 ? text(matches[0].values["supplier hu"]) : ""} : {}),
      item: text(v["item code"]),
      status,
      suggestions,
      issues,
      candidates: matches.map((m) => ({
        row: m.row,
        pallet: text(m.values.pallet),
        item: text(m.values["display item number"]),
        actual_qty: text(m.values["actual qty"]),
        unavailable_qty: text(m.values["unavailable qty"]),
        stock_status: text(m.values.status),
        attributes: ATTRIBUTES.map((k) => text(m.values[k])),
      })),
    };
  });
  return {
    flow,
    request_rows: result.length,
    inventory_rows: inventory.length,
    matched: result.filter((r) => r.status === "matched").length,
    ready: result.filter((r) => r.status === "matched" && !r.issues.length)
      .length,
    inventory_report_dates: [
      ...new Set(
        inventory.map((r) => text(r.values["downloaded date"])).filter(Boolean),
      ),
    ].sort(),
    rows: result,
  };
}
