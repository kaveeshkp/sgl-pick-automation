import { table, text, decimal, ATTRIBUTES, fail } from "./io.ts";
import type { Input, Data, RecordRow } from "./io.ts";
export function serialRequests(request: Input, flow: string, options: Data = {}): RecordRow[] {
  const monthEnd = flow === "month_end" && options.month_end_workflow === "true";
  return table(request, ["serial", "item code"], {serial1: "serial", ...(flow === "barcode" || monthEnd ? {qty: "req qty", "item qty": "req qty"} : {}), ...(monthEnd ? {"de location": "req location", "route seq": "route sq"} : {})}).map(r => ({...r, values: {
    ...r.values,
    ...(flow === "barcode" ? {
      "approved no": text(options.barcode_load_id) || r.values["approved no"],
      "job id": text(options.barcode_job_id) || r.values["job id"],
    } : {}),
    ...(monthEnd ? {
      "job id": text(options.month_end_job_id) || r.values["job id"],
      "approved no": text(r.values["approved no"]) ||
        (text(r.values["req location"]) && /^[1-9]\d*$/.test(text(r.values["route sq"])) && options.load_date
          ? `${text(r.values["req location"]).toUpperCase().slice(0,4)}-${options.load_date.slice(2).replaceAll("-", "")}-${text(r.values["route sq"])}` : ""),
      route: text(options.month_end_route) || r.values.route,
    } : {}),
  }}));
}
export const serialRowKey = (r: RecordRow) => JSON.stringify([r.sheet,r.row,text(r.values.serial),text(r.values["item code"])]);
export function matchSerials(
  request: Input,
  inventoryInput: Input,
  flow: string,
  options: Data = {},
): Data {
  if (!["barcode", "month_end"].includes(flow)) fail("Unsupported pick type");
  const monthEnd = flow === "month_end" && options.month_end_workflow === "true";
  let exclusions: Data = {};
  if (monthEnd && options.serial_exclusions) {
    try { exclusions = typeof options.serial_exclusions === "string" ? JSON.parse(options.serial_exclusions) : options.serial_exclusions; }
    catch { fail("Invalid serial exclusions"); }
    if (!exclusions || typeof exclusions !== "object" || Array.isArray(exclusions)) fail("Invalid serial exclusions");
    for (const reason of Object.values(exclusions))
      if (typeof reason !== "string" || !reason.trim() || reason.length > 1000) fail("Every excluded row needs a reason (1–1000 characters)");
  }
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
    if (monthEnd && exclusions[serialRowKey(r)]) continue;
    const s = text(r.values.serial);
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  const result = requests.map((r) => {
    const v = r.values,
      serial = text(v.serial),
      exactMatches = exact.get(serial) || [],
      numericMatches = digits(serial) ? numeric.get(normalized(serial)) || [] : [],
      matches = exactMatches.length ? exactMatches :
        (flow === "barcode" || monthEnd) && options.confirm_leading_zeros === "true" && numericMatches.length === 1 &&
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
    const reason = exclusions[serialRowKey(r)];
    return {
      sheet: r.sheet,
      row: r.row,
      serial,
      ...((flow === "barcode" || monthEnd) && options.confirm_leading_zeros === "true" ? {matched_serial: matches.length === 1 ? text(matches[0].values["supplier hu"]) : ""} : {}),
      item: text(v["item code"]),
      status: reason ? "excluded" : status,
      ...(monthEnd ? {row_key: serialRowKey(r), load_id: text(v["approved no"]), outlet: text(v["req location"]), route: text(v.route), job_id: text(v["job id"]), qty: text(v["req qty"]), base_status: status, resolution: reason ? {action: "exclude", reason} : null} : {}),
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
  if (monthEnd && Object.keys(exclusions).some(key => !result.some(r => r.row_key === key))) fail("Exclusion does not belong to this request; review the current files again");
  if (monthEnd) {
    const selected = new Map<string, number>();
    for (const r of result) {
      if (r.status !== "matched") continue;
      const key = r.matched_serial || r.serial;
      selected.set(key, (selected.get(key) || 0) + 1);
    }
    for (const r of result)
      if (r.status === "matched" && (selected.get(r.matched_serial || r.serial) || 0) > 1 && !r.issues.length)
        r.issues.push("More than one request row resolves to the same inventory serial");
  }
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
    ...(monthEnd ? {excluded: result.filter(r => r.status === "excluded").length, unresolved: result.filter(r => r.status !== "excluded" && (r.status !== "matched" || r.issues.length)).length, included_ready: result.filter(r => r.status === "matched" && !r.issues.length).length} : {}),
  };
}
