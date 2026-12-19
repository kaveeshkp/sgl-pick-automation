import { sheetRecords, table, text, whole, isISODate } from "./io.ts";
import type { Input, Data } from "./io.ts";
import {monthEndPallets,checkMonthEndHU} from "./monthEndAllocation.ts";
export const identityKeys = [
  "pick id",
  "work q id",
  "load id",
  "item number",
  "quantity",
  "lot number",
  "hu id",
  "pick location",
  "picking flow",
  "pick rule",
];
export function metadata(input: Input): Data {
  const records = sheetRecords(input, "OutBound MASTER"),
    jobs = [
      ...new Set(records.map((r) => text(r.SHIP_TO_ZIP)).filter(Boolean)),
    ].sort(),
    arrivals = [
      ...new Set(
        records.map((r) => text(r.ARRIVE_DATE).slice(0, 10)).filter(Boolean),
      ),
    ].sort(),
    warnings: string[] = [];
  const needs_job_id =
    jobs.length !== 1 || records.some((r) => !text(r.SHIP_TO_ZIP));
  if (needs_job_id)
    warnings.push("The workbook must have one confirmed Job ID.");
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (const value of arrivals) {
    const day = new Date(value + "T00:00:00Z");
    if (!isISODate(value)) warnings.push(`Check arrival date: ${value}.`);
    else if (Math.abs(today.getTime() - day.getTime()) / 86400000 > 366)
      warnings.push(
        `Arrival date ${value} is more than a year from today. Confirm before using it.`,
      );
  }
  return {
    job_ids: jobs,
    needs_job_id,
    arrival_dates: arrivals,
    warnings,
    loads: records.map((r) => text(r.LOAD_ID)),
    needs_outlet_sequence: records.some(
      (r) =>
        ["", "NO-OUTLET"].includes(text(r.SHIP_TO_CITY)) && !text(r.LOAD_SEQ),
    ),
  };
}
export function reviewAllocation(outbound: Input, allocation: Input, options: Data = {}): Data {
  const serialPick=['month_end','barcode'].includes(options.pick_flow);
  const pallets = serialPick ? monthEndPallets(outbound) : null;
  const meta = metadata(outbound),
    demand = new Map<string, number>(),
    pairs = new Map<string, string[]>();
  for (const r of sheetRecords(outbound, "OutBound Detail")) {
    const load = text(r.DISPLAY_ORDER_NMBER),
      item = text(r.DISPLAY_ITEM_NUMBER),
      key = JSON.stringify([load, item]);
    if (load && item) {
      demand.set(key, (demand.get(key) || 0) + whole(r.QTY));
      pairs.set(key, [load, item]);
    }
  }
  const loads = new Set(meta.loads),
    totals = new Map<string, number>(),
    sources = new Map<string, Data[]>(),
    seen = new Set<string>(),
    issues: Data[] = [],
    foreign = new Set<string>();
  const issue = (
    level: string,
    code: string,
    message: string,
    source: string,
  ) => issues.push({ level, code, message, source });
  for (const message of meta.warnings)
    issue("warning", "metadata", message, "Saved outbound workbook");
  const records = table(allocation, [
    "load id",
    "item number",
    "quantity",
    "pick location",
    "pick id",
  ]);
  if (options.pick_flow === "month_end" && !records.some(record => loads.has(text(record.values["load id"]))))
    issue("blocking", "wrong_report", "This allocation report contains none of the Month End Load IDs. Add the report for this job.", "Allocation report");
  if(options.pick_flow==='barcode'&&!records.some(record=>loads.has(text(record.values['load id']))))
    issue('blocking','wrong_report','This allocation report contains none of the Barcode Load IDs. Add the report for this job.','Allocation report');
  for (const record of records) {
    const r = record.values,
      load = text(r["load id"]);
    let item = text(r["item number"]);
    if (!loads.has(load)) {
      if (load) foreign.add(load);
      continue;
    }
    if (!demand.has(JSON.stringify([load, item])) && item.startsWith("SGL-"))
      item = item.slice(4);
    const key = JSON.stringify([load, item]),
      source = `Allocation ${record.sheet} row ${record.row}`;
    if (!demand.has(key)) {
      issue(
        "blocking",
        "unknown_item",
        `${item} is allocated to ${load}, but is absent from its outbound order.`,
        source,
      );
      continue;
    }
    const identity = JSON.stringify(identityKeys.map((k) => text(r[k])));
    if (seen.has(identity)) {
      issue(
        "blocking",
        "duplicate",
        `Duplicate allocation row for ${item}, Pick ID ${text(r["pick id"])}.`,
        source,
      );
      continue;
    }
    seen.add(identity);
    let qty;
    try {
      qty = whole(r.quantity);
    } catch {
      issue(
        "blocking",
        "quantity",
        `Invalid allocation quantity for ${item}.`,
        source,
      );
      continue;
    }
    if (!text(r["pick id"]) || (qty && !text(r["pick location"])))
      issue(
        "blocking",
        "missing_fields",
        `Missing Pick ID or pick location for ${item}.`,
        source,
      );
    const palletIssue=pallets ? checkMonthEndHU(pallets,key,r,qty) : "";
    if (palletIssue) {issue("blocking","pallet",palletIssue,source);continue;}
    totals.set(key, (totals.get(key) || 0) + qty);
    if(options.include_rows==='true'){
      if(!sources.has(key))sources.set(key,[]);
      sources.get(key)!.push({pick_id:text(r['pick id']),hu:text(r['hu id']),location:text(r['pick location']),qty,source});
    }
  }
  for (const [key, ordered] of demand) {
    const actual = totals.get(key) || 0,
      [load, item] = pairs.get(key)!;
    if (actual > ordered)
      issue(
        "blocking",
        "overallocated",
        `${load} / ${item}: allocated ${actual}, ordered ${ordered}.`,
        "Outbound Detail + allocation",
      );
    else if (actual < ordered)
      issue(
        "warning",
        "shortage",
        `${load} / ${item}: ordered ${ordered}, allocated ${actual}, short ${ordered - actual}.`,
        "Outbound Detail + allocation",
      );
  }
  return {
    ...(options.include_rows==='true'?{rows:[...demand].map(([key,ordered])=>({load_id:pairs.get(key)![0],item:pairs.get(key)![1],ordered,allocated:totals.get(key)||0,sources:sources.get(key)||[]}))}:{}),
    issues,
    blocking: issues.filter((i) => i.level === "blocking").length,
    requested_units: [...demand.values()].reduce((a, b) => a + b, 0),
    allocated_units: [...totals.values()].reduce((a, b) => a + b, 0),
    other_loads_ignored: foreign.size,
    report_rows: records.length,
    note: "Missing allocation is treated as zero only after you confirm the report is complete.",
  };
}
