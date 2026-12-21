import {formatSerialSheet} from "./serialLayout.ts";
import {formatSalesSheet,salesQR} from "./salesLayout.ts";
import { ExcelJS, style, bytes } from "./export.ts";
import { sheetRecords, table, text, whole, fail } from "./io.ts";
import type { Data, Input } from "./io.ts";
import { identityKeys } from "./allocation.ts";
import { qrPNG, base64 } from "./qr.ts";
import { drawingCompatibility, validDrawingAnchors } from "./compat.ts";
import {monthEndPallets,checkMonthEndHU} from "./monthEndAllocation.ts";
export async function finalPick(
  outbound: Input,
  allocation: Input,
  options: Data,
) {
  const includeStickers = !["barcode", "month_end"].includes(options.pick_flow);
  const isMonthEnd = options.pick_flow === "month_end";
  const serialPick=isMonthEnd||options.pick_flow==='barcode';
  const pallets = serialPick ? monthEndPallets(outbound) : null;
  if (options.report_complete !== "true")
    fail("Confirm the allocation report is complete for this job");
  let wb = new ExcelJS.Workbook();
  await wb.xlsx.load(drawingCompatibility(outbound) as any);
  if (
    !wb.getWorksheet("OutBound MASTER") ||
    !wb.getWorksheet("OutBound Detail")
  )
    fail("Upload the saved HighJump outbound workbook");
  const sequence = text(options.outlet_sequence);
  if (sequence && (!/^\d+$/.test(sequence) || Number(sequence) < 1))
    fail("Outlet sequence must be a positive whole number");
  const masterSheet = wb.getWorksheet("OutBound MASTER")!,
    header = masterSheet.getRow(1),
    columns = new Map<string, number>();
  header.eachCell((c, n) => columns.set(text(c.value), n));
  for (const row of masterSheet.getRows(
    2,
    Math.max(0, masterSheet.rowCount - 1),
  ) || [])
    for (const [key, value] of [
      ["SHIP_TO_ZIP", text(options.job_id_override)],
      [
        "ARRIVE_DATE",
        options.arrival_date_override
          ? new Date(options.arrival_date_override + "T00:00:00Z")
          : null,
      ],
    ] as [string, any][])
      if (value && columns.has(key))
        row.getCell(columns.get(key)!).value = value;
  const masters = new Map<string, Data>();
  for (const r of sheetRecords(outbound, "OutBound MASTER")) {
    const load = text(r.LOAD_ID);
    if (!load || masters.has(load))
      fail("Master must contain one unique row per Load ID");
    masters.set(load, {
      ...r,
      ...(options.job_id_override
        ? { SHIP_TO_ZIP: options.job_id_override }
        : {}),
      ...(options.arrival_date_override
        ? { ARRIVE_DATE: options.arrival_date_override }
        : {}),
    });
  }
  const demand = new Map<string, Data>(),
    tuples = new Map<string, Set<string>>();
  for (const r of sheetRecords(outbound, "OutBound Detail")) {
    const load = text(r.DISPLAY_ORDER_NMBER),
      item = text(r.DISPLAY_ITEM_NUMBER);
    if (!masters.has(load) || !item)
      fail("Detail has an unknown Load ID or missing item");
    if (includeStickers && text(r.ORDER_UOM).toUpperCase() !== "NOS")
      fail("Sticker conversion is only defined for NOS units");
    const attrs = Array.from({ length: 11 }, (_, i) =>
        text(r[`GEN_ATTRIBUTE_VALUE${i + 1}`]),
      ),
      key = serialPick ? JSON.stringify([load,item]) : JSON.stringify([load, item, attrs]),
      pair = JSON.stringify([load, item]);
    if (!demand.has(key)) demand.set(key, { load, item, attrs, qty: 0, attributeValues: attrs.map(()=>new Set<string>()) });
    attrs.forEach((value,i)=>demand.get(key)!.attributeValues[i].add(value));
    demand.get(key)!.qty += whole(r.QTY);
    if (!tuples.has(pair)) tuples.set(pair, new Set());
    tuples.get(pair)!.add(JSON.stringify(attrs));
  }
  if (!demand.size) fail("Outbound workbook has no demand");
  if (!serialPick && [...tuples.values()].some((set) => set.size > 1))
    fail(
      "Allocation cannot distinguish multiple attribute tuples for the same load/item",
    );
  const allocated = new Map<string, number>(),
    locations = new Map<string, { location: string; qty: number }[]>(),
    seen = new Set<string>(),
    source: any[][] = [];
  let matchingLoads = 0;
  for (const record of table(allocation, [
    "load id",
    "item number",
    "quantity",
    "pick location",
    "pick id",
  ])) {
    const r = record.values,
      load = text(r["load id"]);
    if (!masters.has(load)) continue;
    matchingLoads++;
    let item = text(r["item number"]);
    if (!tuples.has(JSON.stringify([load, item])) && item.startsWith("SGL-"))
      item = item.slice(4);
    const pair = JSON.stringify([load, item]);
    if (!tuples.has(pair))
      fail(`Allocation item ${item} is absent from exported load ${load}`);
    const pick = text(r["pick id"]),
      identity = JSON.stringify(identityKeys.map((k) => text(r[k])));
    if (!pick || seen.has(identity))
      fail(`Missing Pick ID or duplicated allocation row for ${pick}`);
    seen.add(identity);
    const qty = whole(r.quantity),
      location = text(r["pick location"]);
    if (qty && !location) fail(`Missing location for Pick ID ${pick}`);
    const palletIssue = pallets ? checkMonthEndHU(pallets,pair,r,qty) : "";
    if (palletIssue) fail(palletIssue);
    allocated.set(pair, (allocated.get(pair) || 0) + qty);
    if (!locations.has(pair)) locations.set(pair, []);
    locations.get(pair)!.push({ location, qty });
    source.push([load, item, pick, qty, location, record.row, ...(isMonthEnd ? [text(r["hu id"])] : [])]);
  }
  if (options.pick_flow === "month_end" && !matchingLoads)
    fail("This allocation report contains none of the Month End Load IDs. Add the report for this job.");
  if(options.pick_flow==='barcode'&&!matchingLoads)
    fail('This allocation report contains none of the Barcode Load IDs. Add the report for this job.');
  for (const name of ["Sheet1", "Summary", "Sticker", "Allocation Data", ...(isMonthEnd ? ["Month End Review"] : [])]) {
    const s = wb.getWorksheet(name);
    if (s) wb.removeWorksheet(s.id);
  }
  // Retained inputs keep literal/cached values; only generated totals are formulas.
  wb.eachSheet((s) =>
    s.eachRow((row) =>
      row.eachCell((c) => {
        if (c.type === ExcelJS.ValueType.Formula)
          c.value = (c.value as any).result ?? null;
      }),
    ),
  );
  // Rebuild only the current job. Never carry over old pivots, pictures or print areas.
  const excluded = wb.getWorksheet("Excluded Rows");
  const scope = wb.getWorksheet("Request Scope");
  if (includeStickers || serialPick) {
    const sourceBook = wb;
    wb = new ExcelJS.Workbook();
    for (const name of ["OutBound MASTER", "OutBound Detail"]) {
      const target = wb.addWorksheet(name);
      sourceBook.getWorksheet(name)!.eachRow(row => target.addRow(row.values));
      if (serialPick) formatSerialSheet(target, options.pick_flow);
      else formatSalesSheet(target);
    }
  }
  function addOutlets() {
    const outlets = wb.addWorksheet("Outlets");
    outlets.addRow(["Route", "Requested Location"]);
    const pairs = new Set<string>();
    for (const master of masters.values()) {
      const pair = [text(master.SHIP_TO_ADDR3), text(master.SHIP_TO_CITY)];
      const key = JSON.stringify(pair);
      if (!pairs.has(key)) outlets.addRow(pair);
      pairs.add(key);
    }
    if (serialPick) formatSerialSheet(outlets, options.pick_flow);
    else formatSalesSheet(outlets);
  }
  if (includeStickers) addOutlets();
  const grouped = wb.addWorksheet("Sheet1");
  grouped.addRow([
    "DISPLAY_ORDER_NMBER",
    "DISPLAY_ITEM_NUMBER",
    "GEN_ATTRIBUTE_VALUE1",
    "GEN_ATTRIBUTE_VALUE2",
    "Sum of QTY",
  ]);
  if (serialPick) addOutlets();
  const sticker = includeStickers ? wb.addWorksheet("Sticker") : undefined;
  const summary = wb.addWorksheet("Summary");
  summary.addRow([
    "DISPLAY_ORDER_NMBER",
    "DISPLAY_ITEM_NUMBER",
    "Item QR",
    "GEN_ATTRIBUTE_VALUE2",
    "Pick ID QR",
    "Load ID",
    "Load ID QR",
    "Order QTY",
    "Allocated QTY",
    "Locations",
  ]);
  const shown = new Set<string>(),
    counts = new Map<string, number>(),
    shortages: number[] = [];
  let orderedTotal = 0,
    allocatedTotal = 0;
  for (const { load, item, attrs, qty, attributeValues } of demand.values()) {
    const displayAttrs = serialPick ? attributeValues.map((values:Set<string>)=>[...values].join(" / ")) : attrs;
    grouped.addRow([load, item, displayAttrs[0], displayAttrs[1], qty]);
    const pair = JSON.stringify([load, item]),
      actual = allocated.get(pair) || 0;
    if (actual > qty) fail(`Allocation exceeds demand for ${load}/${item}`);
    const where = (locations.get(pair) || [])
        .filter((r) => r.qty)
        .map((r) => `${r.location}(${r.qty})`)
        .join(" , "),
      first = !shown.has(load);
    shown.add(load);
    const row = summary.addRow([
      load,
      item,
      null,
      displayAttrs[1],
      null,
      first ? load : null,
      null,
      qty,
      actual,
      where || "Not Available",
    ]);
    row.height = 66;
    if (actual < qty) shortages.push(row.number);
    const codes: [number, string][] = [[3, item]];
    if (first) codes.push([5, load], [7, load]);
    for (const [column, value] of codes) {
      const id = wb.addImage({
        base64: "data:image/png;base64," + base64(qrPNG(value)),
        extension: "png",
      });
      summary.addImage(id, includeStickers ? salesQR(column,row.number) : {
        ...salesQR(column,row.number),
        tl: {...salesQR(column,row.number).tl, nativeColOff: column === 3 ? 1227138 : column === 5 ? 1017588 : 727075},
      });
    }
    counts.set(load, (counts.get(load) || 0) + actual);
    orderedTotal += qty;
    allocatedTotal += actual;
  }
  const last = summary.rowCount;
  grouped.addRow(["Grand Total", null, null, null, {formula: `SUM(E2:E${last})`, result: orderedTotal}]);
  summary.addRow([
    "Grand Total",
    null,
    null,
    null,
    null,
    null,
    null,
    { formula: `SUM(H2:H${last})`, result: orderedTotal },
    { formula: `SUM(I2:I${last})`, result: allocatedTotal },
  ]);

  sticker?.addRow([
    "Load ID",
    "Order#",
    "Of",
    "Route Code",
    "Outlet Code",
    "Outlet Seq",
    "Delivery Date",
    "Total QTY",
  ]);
  for (const [load, master] of masters) {
    if (!sticker) break;
    const count = counts.get(load) || 0;
    for (let n = 1; n <= count; n++) {
      const route = text(master.SHIP_TO_ADDR3),
        code =
          (route.toUpperCase() === "NO-ROUTE" ? route : route.slice(0, 4)) ||
          text(options.route_code);
      if (!code) fail(`Missing route for load ${load}`);
      let seq = text(master.LOAD_SEQ);
      if (!seq && ["", "NO-OUTLET"].includes(text(master.SHIP_TO_CITY))) {
        seq = sequence;
        if (!seq)
          fail(
            `Enter the sticker outlet sequence for special load ${load}; it cannot be inferred from Load ID`,
          );
      }
      seq = seq || load.split("-").at(-1)!;
      sticker.addRow([
        load,
        load,
        `${n}-${count}`,
        code,
        master.SHIP_TO_CITY,
        /^\d+$/.test(seq) ? Number(seq) : seq,
        master.SHIP_TO_NAME,
        allocatedTotal,
      ]);
    }
  }
  const clean = wb.addWorksheet("Allocation Data");
  clean.addRow([
    "Load ID",
    "Item Number",
    "Pick ID",
    "Quantity",
    "Pick Location",
    "Source Row",
    ...(isMonthEnd ? ["HU ID / Pallet"] : []),
  ]);
  clean.addRows(source);
  const review = isMonthEnd ? wb.addWorksheet("Month End Review") : undefined;
  if (review) {
    review.addRow(["Review Topic","Load ID","Item","Source Value","Action"]);
    for (const [load,master] of masters) {
      const date=text(master.ARRIVE_DATE).slice(0,10);
      if (date && Math.abs(Date.now()-Date.parse(date+"T00:00:00Z"))/86400000>366)
        review.addRow(["Arrival date",load,"",date,"Confirm this source date or enter the approved correction. It was not changed automatically."]);
    }
    for (const {load,item,attributeValues} of demand.values())
      if (attributeValues[0].has("0")) review.addRow(["Inventory Color",load,item,"0","Source Color 0 was retained. Review against the approved inventory; no replacement with 1 was made."]);
    if (review.rowCount===1) review.addRow(["Source checks","","","","No old arrival date or Color 0 found."]);
  }
  for (const s of [grouped, summary, ...(sticker ? [sticker] : []), clean, ...(review ? [review] : [])]) {
    if (serialPick && (s === grouped || s === summary)) {
      formatSerialSheet(s, options.pick_flow);
      continue;
    }
    if (includeStickers && s !== clean) {
      formatSalesSheet(s);
      continue;
    }
    style(s);
    for (let c = 1; c <= s.columnCount; c++)
      s.getColumn(c).width = c === 10 ? 55 : 24;
    s.pageSetup = {
      orientation: "landscape",
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: "1:1",
    };
  }
  for (const n of shortages)
    for (let c = 1; c <= summary.columnCount; c++)
      summary.getCell(n, c).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFFCE4EC" },
      };
  if (includeStickers || serialPick) {
    if (review) review.state = "hidden";
    clean.state = "hidden";
    for (const source of [excluded, scope]) {
      if (!source) continue;
      const audit = wb.addWorksheet(source.name, {state:"hidden"});
      source.eachRow(row => audit.addRow(row.values));
      style(audit);
    }
  } else summary.lastRow!.eachCell((c) => (c.font = { bold: true }));
  wb.calcProperties.fullCalcOnLoad = true;
  return validDrawingAnchors(await bytes(wb));
}
