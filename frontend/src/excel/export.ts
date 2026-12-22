import {formatSerialSheet} from "./serialLayout.ts";
import {formatSalesSheet} from "./salesLayout.ts";
import ExcelJS from "exceljs";
import schemas from "./schemas.json" with { type: "json" };
import { ATTRIBUTE_LABELS, table, text, decimal, fail } from "./io.ts";
import type { Input, Data } from "./io.ts";
import { validateSales } from "./validate.ts";
import { matchSerials, serialRequests, monthEndTemplate, serialRequestScope } from "./serial.ts";
export { ExcelJS };
export function style(sheet: ExcelJS.Worksheet) {
  sheet.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF146647" },
    };
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, sheet.rowCount), column: sheet.columnCount },
  };
}
export async function bytes(wb: ExcelJS.Workbook): Promise<ArrayBuffer> {
  const data = await wb.xlsx.writeBuffer();
  return new Uint8Array(data).slice().buffer;
}
function common(
  load: string,
  job: string,
  route: string,
  outlet: string,
  options: Data,
  orderType: string,
): Data {
  const date = options.delivery_date,
    master: Data = {
      PROCESSING_CODE: "NEW",
      WH_ID: "ESKD",
      CLIENT_CODE: "SGL",
      DISPLAY_ORDER_NUMBER: load,
      STORE_ORDER_NUMBER: load,
      ORDER_TYPE: orderType,
      CUSTOMER_PO_NUMBER: load,
      LOAD_ID: load,
      ARRIVE_DATE: new Date(options.arrival_date + "T00:00:00Z"),
      BACKORDER: "N",
      SHIP_TO_NAME: `DD:${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)}`,
      SHIP_TO_ADDR1: Number(options.week),
      SHIP_TO_ADDR2: text(options.pick_label),
      SHIP_TO_ADDR3: route,
      SHIP_TO_CITY: outlet,
      SHIP_TO_ZIP: job,
      PARTIAL_ORDER_FLAG: "Y",
    };
  for (const flag of [
    "SAT_DELIVERY_FLAG",
    "REGISTERED_MAIL_FLAG",
    "RESTRICTED_MAIL_FLAG",
    "COD_FLAG",
    "COD_PAY_TYPE",
    "COD_OPTION",
    "INSURANCE_FLAG",
    "SHIP_TO_RESIDENTIAL_FLAG",
  ])
    master[flag] = "N";
  return master;
}
function addMaster(masters: Map<string, Data>, load: string, master: Data) {
  if (
    masters.has(load) &&
    JSON.stringify(masters.get(load)) !== JSON.stringify(master)
  )
    fail(`Conflicting metadata for Load ID ${load}`);
  masters.set(load, master);
}
function attributes(row: Data, attrs: string[]) {
  attrs.forEach((value, i) => (row[`GEN_ATTRIBUTE_VALUE${i + 1}`] = value));
  return row;
}
function build(flow: string, masters: Map<string, Data>, details: Data[], excluded: Data[] = [], options: Data = {}) {
  const wb = new ExcelJS.Workbook(),
    schema = (schemas as Record<string, Record<string, string[]>>)[flow];
  for (const [name, data] of [
    ["OutBound MASTER", [...masters.values()]],
    ["OutBound Detail", details],
  ] as [string, Data[]][]) {
    const sheet = wb.addWorksheet(name),
      headers = flow === "month_end" && options.month_end_workflow === "true" && name === "OutBound Detail" ? schema[name].map(h => h === "Pallet" ? monthEndTemplate(options).pallet : h) : schema[name];
    sheet.addRow(headers);
    for (const row of data) sheet.addRow(headers.map((h) => row[h] ?? null));
    if (flow === "sales_order") formatSalesSheet(sheet);
    else if (flow === "barcode" || flow === "month_end") formatSerialSheet(sheet, flow);
    else style(sheet);
  }
  const scope = options.request_scope;
  if (scope?.section_row) {
    const sheet = wb.addWorksheet("Request Scope");
    sheet.addRow(["Source Sheet", "Next Table Header Row", "Later Records Not Imported", "Operator Selection"]);
    sheet.addRow([scope.sheet,scope.section_row,scope.skipped,"First request table only"]);
    style(sheet);
  }
  if (excluded.length) {
    const sheet = wb.addWorksheet("Excluded Rows");
    sheet.addRow(["Sheet", "Source Row", "Serial", "Item", "Load ID", "Reason"]);
    for (const r of excluded) sheet.addRow([r.sheet,r.row,r.serial,r.item,r.load_id,r.resolution.reason]);
    style(sheet);
  }
  return bytes(wb);
}
export async function outbound(
  request: Input,
  inventory: Input,
  itemMaster: Input | undefined,
  flow: string,
  options: Data,
) {
  const masters = new Map<string, Data>(),
    details: Data[] = [],
    excluded: Data[] = [];
  if (!text(options.pick_label)) fail("Pick label is required");
  if (flow === "sales_order") {
    const result = await validateSales(request, inventory, itemMaster, options);
    if (!result.rows.length) fail("Sales Order request contains no rows");
    for (const row of result.rows) {
      if (row.status === "excluded") continue;
      if (row.status !== "matched" || !row.selected_attributes)
        fail(
          `Unresolved Sales Order item '${row.item}' at row ${row.row} (status: ${row.status})`,
        );
      const blocking = row.issues.filter(
        (i: string) => !i.startsWith("Backordered"),
      );
      if (blocking.length)
        fail(`Row ${row.row} (${row.item}): ${blocking.join("; ")}`);
      const load = row.load_id,
        route = text(options.route) || row.route,
        job = text(options.job_id) || row.job_id;
      if (!load) fail(`Load ID required at row ${row.row}`);
      if (!route)
        fail(
          `Route required at row ${row.row} (supply in workbook or Route field)`,
        );
      if (!job)
        fail(
          `Job ID required at row ${row.row} (supply in workbook or Job ID field)`,
        );
      const master = common(
        load,
        job,
        route,
        row.outlet,
        options,
        "Sales Orders",
      );
      master.LOAD_SEQ = row.sticker_sequence || null;
      addMaster(masters, load, master);
      details.push(
        attributes(
          {
            PROCESSING_CODE: "NEW",
            WH_ID: "ESKD",
            CLIENT_CODE: "SGL",
            DISPLAY_ORDER_NMBER: load,
            LINE_NUMBER: details.length + 1,
            DISPLAY_ITEM_NUMBER: row.item,
            QTY: row.qty_int,
            ORDER_UOM: row.uom || "NOS",
          },
          row.selected_attributes,
        ),
      );
    }
    if (!details.length)
      fail("No valid included Sales Order rows remain for export");
  } else {
    const result = matchSerials(request, inventory, flow, options);
    const monthEnd = flow === "month_end" && options.month_end_workflow === "true";
    const serialWorkflow=monthEnd||(flow==='barcode'&&options.barcode_workflow==='true');
    if (!result.request_rows || (serialWorkflow ? result.unresolved > 0 || !result.included_ready : result.matched !== result.request_rows))
      fail("Resolve all serial and item matching issues before exporting");
    const records = serialRequests(request, flow, options),
      used = new Set<string>(),
      lines = new Map<string, number>();
    for (let i = 0; i < records.length; i++) {
      const v = records[i].values,
        row = result.rows[i],
        load = text(v["approved no"]),
        job = text(v["job id"]),
        candidate = row.candidates[0];
      if (serialWorkflow && row.status === "excluded") {excluded.push(row); continue;}
      if (!load || !job)
        fail(`Load ID and Job ID required at row ${records[i].row}`);
      if (!decimal(v["req qty"]).eq(1))
        fail(
          `This serial export currently supports quantity 1 per row; review row ${records[i].row}`,
        );
      const matchedSerial = row.matched_serial || row.serial;
      if (used.has(matchedSerial))
        fail(`Serial requested more than once at row ${records[i].row}`);
      used.add(matchedSerial);
      if (
        decimal(candidate.actual_qty)
          .minus(decimal(candidate.unavailable_qty))
          .lt(1) ||
        candidate.stock_status.toLowerCase() !== "available"
      )
        fail(`Inventory row ${candidate.row} has insufficient available stock`);
      if (!candidate.pallet || candidate.attributes.some((v: string) => !v))
        fail(
          `Missing pallet or inventory attribute at inventory row ${candidate.row}`,
        );
      addMaster(
        masters,
        load,
        common(
          load,
          job,
          text(v.route) || "NO-ROUTE",
          monthEnd ? "NO-OUTLET" : text(v["req location"]) || "NO-OUTLET",
          options,
          "Sample Orders",
        ),
      );
      lines.set(load, (lines.get(load) || 0) + 1);
      details.push(
        attributes(
          {
            PROCESSING_CODE: "NEW",
            WH_ID: "ESKD",
            CLIENT_CODE: "SGL",
            DISPLAY_ORDER_NMBER: load,
            LINE_NUMBER: monthEnd && monthEndTemplate(options).continuous ? details.length+1 : lines.get(load),
            DISPLAY_ITEM_NUMBER: row.item,
            QTY: 1,
            ORDER_UOM: "NOS",
            [flow === "month_end" ? monthEnd ? monthEndTemplate(options).pallet : "Pallet" : "CUST_PART"]: candidate.pallet,
          },
          candidate.attributes,
        ),
      );
    }
  }
  return build(flow, masters, details, excluded, {...options, request_scope: flow === "month_end" && options.month_end_workflow === "true" ? serialRequestScope(request,flow,options) : undefined});
}
export async function reviewReport(
  request: Input,
  inventory: Input,
  itemMaster: Input | undefined,
  options: Data,
) {
  const result = await validateSales(request, inventory, itemMaster, options),
    wb = new ExcelJS.Workbook(),
    sheet = wb.addWorksheet(options.review_kind === "missing_inventory" ? "SALES ORDER" : "Review Decisions");
  if (options.review_kind === "missing_inventory") {
    sheet.addRow(["Job Id","Approved No","Item Code","Req Qty","COMMENTS"]);
    for (const row of result.rows) {
      if (row.base_status === "not_found") sheet.addRow([row.job_id || options.job_id || "",row.load_id,row.item,row.qty_int,"not record"]);
    }
    style(sheet);
    [18,26,28,14,22].forEach((width,i)=>{sheet.getColumn(i+1).width=width;});
    return bytes(wb);
  }
  sheet.addRow([
    "Row Key",
    "Source Workbook",
    "Sheet",
    "Source Row",
    "Row Type",
    "Parent Row",
    "Parent Item",
    "Load ID",
    "Outlet",
    "Item Code",
    "Requested Qty",
    "UOM",
    "Initial Status",
    "Final Status",
    "Resolution Action",
    "Operator Reason / Note",
    "Selected Tuple Key",
    "Inventory Source Rows",
    "Stock Before Line",
    "Stock After Line",
    "Shortfall Qty",
    ...ATTRIBUTE_LABELS,
  ]);
  for (const r of result.rows) {
    const decision = r.resolution || {},
      source =
        r.selected_source_rows.slice(0, 20).join(",") +
        (r.selected_source_rows.length > 20
          ? `... (+${r.selected_source_rows.length - 20} more)`
          : "");
    sheet.addRow([
      r.row_key,
      r.source_workbook,
      r.sheet,
      r.row,
      r.is_variant ? "Generated Variant" : "Original Request",
      r.parent_row || "",
      r.variant_of || "",
      r.load_id,
      r.outlet,
      r.item,
      r.qty_int,
      r.uom,
      r.base_status,
      r.status,
      decision.action || "auto",
      decision.reason ?? r.actionable_reason,
      r.selected_tuple_key || "",
      source,
      r.stock_before_line ?? "",
      r.stock_after_line ?? "",
      r.stock_shortfall,
      ...(r.selected_attributes || Array(11).fill("")),
    ]);
  }
  style(sheet);
  for (const [name, key, title] of [
    ["Summary by Load ID", "summary_by_load", "Load ID"],
    ["Summary by Item", "summary_by_item", "Item Code"],
  ]) {
    const s = wb.addWorksheet(name);
    s.addRow([
      title,
      "Requested Rows",
      "Included Rows",
      "Excluded Rows",
      "Requested Qty",
      "Included Qty",
      "Excluded Qty",
    ]);
    for (const r of result[key])
      s.addRow([
        r.key,
        r.requested_rows,
        r.included_rows,
        r.excluded_rows,
        r.requested_qty,
        r.included_qty,
        r.excluded_qty,
      ]);
    style(s);
  }
  const audit = wb.addWorksheet("Audit Metadata");
  audit.addRow(["Input Role", "Filename", "SHA-256 Hash"]);
  audit.addRow([
    "Customer Request",
    options.request_filename || "request.xlsx",
    result.file_hashes.request,
  ]);
  audit.addRow([
    "Inventory Report",
    options.inventory_filename || "inventory.xlsx",
    result.file_hashes.inventory,
  ]);
  audit.addRow([
    "Item Master",
    options.item_master_filename || "(embedded/none)",
    result.file_hashes.item_master,
  ]);
  style(audit);
  return bytes(wb);
}
