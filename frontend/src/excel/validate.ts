import {
  salesRows,
  detectedStock,
  ATTRIBUTES,
  ATTRIBUTE_LABELS,
  ALIASES,
  SUFFIXES,
  book,
  rows,
  table,
  text,
  decimal,
  fail,
  sha,
  canonical,
  strictJSON,
  columnMapping,
} from "./io.ts";
import type { Data, Input, RecordRow } from "./io.ts";
import { missingOutletSequences, outletGroup } from "./routeSequence.ts";

function master(input: Input) {
  const records = table(
      input,
      ["display item number", "uom"],
      {},
      book(input).Sheets.ITEM_MASTER ? "ITEM_MASTER" : undefined,
      true,
      0,
    ),
    items = new Map<string, Data>();
  for (const r of records) {
    const v = r.values,
      code = text(v["display item number"]);
    if (code)
      items.set(code, {
        row: r.row,
        sheet: r.sheet,
        display_item_number: code,
        item_number: text(v["item number"]),
        description: text(v.description),
        uom: text(v.uom) || "NOS",
      });
  }
  const suffixes = book(input).Sheets.IM
    ? rows(input, "IM")
        .slice(1)
        .map((r) => text(r[0]))
        .filter(Boolean)
    : [];
  return { items, suffixes: suffixes.length ? suffixes : SUFFIXES };
}
function unallocated(v: Data) {
  if (text(v["order number"])) return false;
  try {
    return !text(v["pick id"]) || decimal(v["pick id"]).lte(0);
  } catch {
    return false;
  }
}
function candidates(item: string, matches: RecordRow[], uom: string): Data[] {
  const groups = new Map<string, { attrs: string[]; records: RecordRow[] }>();
  for (const r of matches) {
    const attrs = ATTRIBUTES.map((k) => text(r.values[k])),
      key = JSON.stringify(attrs);
    if (!groups.has(key)) groups.set(key, { attrs, records: [] });
    groups.get(key)!.records.push(r);
  }
  const result = [...groups.values()].map(({ attrs, records }) => {
    let total = decimal(0),
      free = decimal(0);
    const source_rows = records.map((r) => r.row),
      available_source_rows: number[] = [];
    for (const r of records) {
      const v = r.values;
      if (text(v.status).toLowerCase() !== "available") continue;
      try {
        const n = decimal(v["actual qty"]).minus(decimal(v["unavailable qty"]));
        if (n.gt(0)) {
          total = total.plus(n);
          if (unallocated(v)) {
            free = free.plus(n);
            available_source_rows.push(r.row);
          }
        }
      } catch {
        /* Invalid inventory numbers contribute no stock. */
      }
    }
    const normal = attrs[4] === "GOD" && attrs[5] === "NA",
      complete = attrs.every(Boolean),
      t = total.trunc().toNumber(),
      f = free.trunc().toNumber();
    if (!Number.isSafeInteger(t) || !Number.isSafeInteger(f))
      fail("Inventory quantity exceeds the safe integer limit");
    return {
      tuple_key: `${item}::${attrs.join("|")}`,
      row: source_rows[0],
      source_rows,
      available_source_rows,
      source_row_count: source_rows.length,
      item,
      uom,
      attributes: attrs,
      unallocated_qty: f,
      total_available_qty: t,
      actual_qty: String(t),
      unavailable_qty: total.minus(free).trunc().toString(),
      stock_status: f > 0 ? "Available" : "Backordered",
      eligible: normal && complete,
      standard_catalog:
        normal &&
        complete &&
        attrs[0] === "1" &&
        attrs.slice(2).every((v, i) => i + 2 === 4 || v === "NA"),
      pallet: `Tuple [${attrs[0]} / ${attrs[1]} / ${attrs[4]} / ${attrs[5]}] · ${f} unalloc (${t} total) across ${source_rows.length} rows`,
    };
  });
  const differing = ATTRIBUTES.map((_, i) => i).filter(
    (i) =>
      result.length > 1 && new Set(result.map((c) => c.attributes[i])).size > 1,
  );
  return result.map((c) => ({
    ...c,
    differing_attributes: differing.map((i) => ({
      index: i + 1,
      name: ATTRIBUTE_LABELS[i],
      value: c.attributes[i],
    })),
  }));
}
export async function validateSales(
  request: Input,
  inventoryInput: Input,
  itemMaster: Input | undefined,
  options: Data = {},
): Promise<Data> {
  const payload =
      typeof options.resolutions === "string"
        ? strictJSON(options.resolutions)
        : options.resolutions || {},
    settings = payload.settings || {},
    decisions = payload.decisions || {};
  const file_hashes: Data = {
    request: await sha(request),
    inventory: await sha(inventoryInput),
    item_master: await sha(itemMaster),
    load_date: options.load_date || "",
    expand_variants: options.expand_variants === false ? "false" : "true",
  };
  if (Object.keys(settings).length)
    file_hashes.settings = await sha(canonical(settings));
  if (Array.isArray(decisions) || typeof decisions !== "object")
    fail("Resolutions 'decisions' must be a JSON object keyed by row_key");
  if (Object.keys(decisions).length) {
    if (!payload.file_hashes || typeof payload.file_hashes !== "object")
      fail(
        "Resolutions must include file_hashes binding to the active workbooks",
      );
    for (const key of [
      "request",
      "inventory",
      "item_master",
      "load_date",
      "expand_variants",
    ]) {
      if (
        ["load_date", "expand_variants"].includes(key) &&
        !(key in payload.file_hashes) &&
        !file_hashes.load_date
      )
        continue;
      if ((payload.file_hashes[key] || "") !== (file_hashes[key] || ""))
        fail(
          `Input '${key}' has changed since review decisions were recorded; revalidate and review again`,
        );
    }
    if (
      file_hashes.settings &&
      payload.file_hashes.settings !== file_hashes.settings
    )
      fail(
        "Stock category or component mappings changed; review decisions again",
      );
  }
  const category = settings.stock_category || "normal",
    policy = settings.stock_selection || "manual",
    mode = settings.component_mode || "legacy",
    components = settings.components || [],
    load = settings.load_details || {};
  if (!["auto", "normal", "online", "other"].includes(category))
    fail("Select Auto, Normal, Online or Other stock category");
  if (!["manual", "highest_stock"].includes(policy))
    fail("Invalid stock selection policy");
  if (!load || Array.isArray(load) || typeof load !== "object")
    fail("Invalid load details");
  const loadOverride = text(load.load_id),
    outletOverride = text(load.outlet),
    sequenceOverride = text(load.outlet_sequence);
  if (
    sequenceOverride &&
    (!/^\d+$/.test(sequenceOverride) || Number(sequenceOverride) < 1)
  )
    fail("Outlet sequence must be a positive whole number");
  if (
    Object.keys(load).length &&
    !(loadOverride && outletOverride && sequenceOverride)
  )
    fail("A custom Load ID requires destination/outlet and outlet sequence");
  if (
    !["legacy", "macro", "confirmed"].includes(mode) ||
    !Array.isArray(components)
  )
    fail("Invalid component mapping settings");
  const confirmed = new Map<string, { code: string; multiplier: number }[]>();
  for (const mapping of components) {
    const parent = text(mapping.parent),
      code = text(mapping.component);
    let multiplier;
    try {
      multiplier = decimal(mapping.multiplier ?? 1);
    } catch {
      fail("Invalid component quantity multiplier");
    }
    if (
      !parent ||
      !code ||
      parent === code ||
      !multiplier.isInteger() ||
      multiplier.lte(0) ||
      !Number.isSafeInteger(multiplier.toNumber())
    )
      fail(
        "Component mappings require distinct item codes and a positive integer multiplier",
      );
    const group = confirmed.get(parent) || [];
    if (group.some((c) => c.code === code)) fail("Duplicate component mapping");
    group.push({ code, multiplier: multiplier.toNumber() });
    confirmed.set(parent, group);
  }
  let sheet = ["OB_REQUEST", "ot", "Sheet1"].find(
      (name) => book(request).Sheets[name],
    ),
    aliases = ALIASES,
    header;
  if (settings.request_columns) {
    const mapped = await columnMapping(request, settings.request_columns);
    sheet = mapped.preview.sheet;
    header = mapped.preview.header_row;
    aliases = mapped.aliases;
  }
  const requests = salesRows(request, aliases, sheet, header),
    inventory = table(
      inventoryInput,
      ["display item number", "actual qty", "unavailable qty", "status"],
      ALIASES,
      undefined,
      false,
      0,
    );
  const reportDates = [
    ...new Set(
      inventory.map((r) => text(r.values["downloaded date"])).filter(Boolean),
    ),
  ].sort();
  const sequences = new Map<string, string>();
  if (requests[0]?.sheet !== "Sheet2" && book(request).Sheets.Sheet2)
    for (const r of rows(request, "Sheet2").slice(1))
      if (text(r[0]) && text(r[1])) sequences.set(text(r[0]), text(r[1]));
  const automaticSequences = settings.route_sequence === "outlet_order"
    ? missingOutletSequences(requests.map(req => ({
        outlet: outletOverride || text(req.values["req location"]),
        route: text(req.values.route),
        sequence: sequenceOverride || text(req.values["route sq"]) || sequences.get(outletOverride || text(req.values["req location"])) || "",
        loadId: loadOverride || text(req.values["approved no"]),
      })), settings.route_sequence_overrides || {})
    : new Map<string, string>();
  let catalogue = { items: new Map<string, Data>(), suffixes: SUFFIXES };
  if (itemMaster) catalogue = master(itemMaster);
  else {
    try {
      catalogue = master(request);
    } catch {
      /* An embedded catalogue is optional. */
    }
  }
  const { items, suffixes } = catalogue,
    expand = options.expand_variants !== false;
  if (expand && mode === "macro" && !items.size)
    fail(
      "Upload an Item Master to identify components using the AC macro rules",
    );
  const byItem = new Map<string, RecordRow[]>();
  for (const r of inventory) {
    const item = text(r.values["display item number"]);
    if (item) {
      if (!byItem.has(item)) byItem.set(item, []);
      byItem.get(item)!.push(r);
    }
  }
  const expanded: Data[] = [],
    lastBase = new Map<string, number>(),
    hasVariants = requests.some((r) =>
      suffixes.some((s) => text(r.values["item code"]).endsWith(s)),
    );
  for (const req of requests) {
    const item = text(req.values["item code"]);
    let variant_of: string | null = null,
      parent_row: number | null = null;
    if (hasVariants) {
      const suffix = suffixes.find((s) => item.endsWith(s));
      if (suffix && lastBase.has(item.slice(0, -suffix.length))) {
        variant_of = item.slice(0, -suffix.length);
        parent_row = lastBase.get(variant_of)!;
      }
      if (!variant_of) lastBase.set(item, req.row);
    }
    expanded.push({
      ...req,
      is_variant: !!variant_of,
      variant_of,
      parent_row,
      row_key: `${req.sheet}:${req.row}:${item}`,
    });
    if (expand && item) {
      const variants =
        mode === "confirmed"
          ? confirmed.get(item) || []
          : suffixes
              .filter((s) => items.has(item + s))
              .map((s) => ({ code: item + s, multiplier: 1 }));
      for (const variant of variants) {
        if (
          requests.some(
            (r) =>
              text(r.values["item code"]) === variant.code &&
              ["approved no", "req location", "route sq"].every(
                (k) => text(r.values[k]) === text(req.values[k]),
              ),
          )
        )
          continue;
        expanded.push({
          row: req.row,
          sheet: req.sheet,
          values: {
            ...req.values,
            "item code": variant.code,
            "req qty": decimal(req.values["req qty"])
              .times(variant.multiplier)
              .toString(),
          },
          is_variant: true,
          variant_of: item,
          parent_row: req.row,
          row_key: `${req.sheet}:${req.row}:${variant.code}`,
        });
      }
    }
  }
  const validKeys = new Set(expanded.map((r) => r.row_key));
  for (const key of Object.keys(decisions).sort())
    if (!validKeys.has(key))
      fail(`Resolution references unknown or stale row_key: ${key}`);
  const cached = new Map<string, Data[]>(),
    balances = new Map<string, number>(),
    result: Data[] = [];
  for (const req of expanded) {
    const v = req.values,
      key = req.row_key,
      decision = decisions[key] || {},
      action = text(decision.action),
      reason = text(decision.reason),
      tuple = text(decision.tuple_key),
      item = text(v["item code"]);
    const outlet = outletOverride || text(v["req location"]),
      routeSeq =
        sequenceOverride || text(v["route sq"]) || sequences.get(outlet) || automaticSequences.get(outletGroup({outlet, route: text(v.route)})) || "",
      raw = text(v["approved no"]);
    const load_id =
      loadOverride ||
      (raw && !raw.includes("-MRNA-")
        ? raw
        : outlet && routeSeq && options.load_date
          ? `${outlet}-${options.load_date.slice(2).replaceAll("-", "")}-${routeSeq}`
          : "");
    const issues: string[] = [];
    let qty_int = 0,
      qty = text(v["req qty"]);
    try {
      const n = decimal(v["req qty"]);
      if (n.lte(0) || !n.isInteger() || !Number.isSafeInteger(n.toNumber()))
        issues.push("Requested quantity must be a positive integer");
      else {
        qty_int = n.toNumber();
        qty = String(qty_int);
      }
    } catch {
      issues.push("Requested quantity is missing or invalid");
    }
    if (!outlet) issues.push("Destination missing. For a single load, enter the confirmed destination and Load ID under Add files → Special customer order.");
    if (!load_id)
      issues.push(
        settings.route_sequence === "outlet_order"
          ? "Load ID is missing. Add a valid Load Date and outlet; conflicting route sequences require a custom Load ID."
          : "Load ID (Approved No / Request No) is missing; provide Load Date and Route Seq or a prepared request",
      );
    const matches = byItem.get(item) || [],
      uoms = [
        ...new Set(matches.map((m) => text(m.values.uom)).filter(Boolean)),
      ],
      uom = items.get(item)?.uom || (uoms.length === 1 ? uoms[0] : "NOS");
    if (items.size && !items.has(item) && !uoms.length)
      issues.push("Item code not found in ITEM_MASTER");
    if (!cached.has(item)) {
      const c = candidates(item, matches, uom);
      cached.set(item, c);
      for (const entry of c)
        balances.set(entry.tuple_key, entry.unallocated_qty);
    }
    let rowCategory = text(decision.stock_category) || (category === "auto" ? detectedStock(v) : category);
    const availableOptions = cached.get(item)!.filter(candidate =>
      candidate.attributes.every(Boolean) && (balances.get(candidate.tuple_key) ?? 0) > 0);
    const usedNormalFallback = category === "auto" && !text(decision.stock_category) &&
      rowCategory === "online" && qty_int > 0 &&
      !availableOptions.some(candidate => candidate.attributes[5] === "ONLINE") &&
      availableOptions.some(candidate => candidate.attributes[4] === "GOD" &&
        candidate.attributes[5] === "NA" && (balances.get(candidate.tuple_key) ?? 0) >= qty_int);
    if (usedNormalFallback) rowCategory = "normal";
    if (!["normal", "online", "other"].includes(rowCategory))
      fail("Invalid row stock category");
    const all = cached
        .get(item)!
        .map(
          (c): Data => ({
            ...c,
            eligible:
              c.attributes.every(Boolean) &&
              (rowCategory === "normal"
                ? c.attributes[4] === "GOD" && c.attributes[5] === "NA"
                : rowCategory === "online"
                  ? c.attributes[5] === "ONLINE"
                  : true),
          }),
        ),
      eligible = all.filter((c) => c.eligible),
      standard = eligible.filter((c) => c.standard_catalog),
      automatic = Object.keys(settings).length
        ? eligible
        : standard.length
          ? standard
          : eligible;
    let base_status: string, actionable_reason: string;
    if (!item) {
      base_status = "missing_item";
      actionable_reason = "Provide a valid Item Code in the request workbook.";
    } else if (!matches.length) {
      base_status = "not_found";
      actionable_reason = req.is_variant
        ? `Generated variant '${item}' (from parent row ${req.parent_row} item '${req.variant_of}') has 0 inventory rows. Exclude this row with a reason if it is a non-stocked variant.`
        : `Item '${item}' has 0 rows in the Inventory Report. Exclude with a reason or update inventory.`;
    } else if (!eligible.length) {
      base_status = "no_normal_stock";
      const summary = all
        .slice(0, 4)
        .map(
          (c) =>
            `Plant=${c.attributes[4]}/ClientSo=${c.attributes[5]} (${c.source_rows.length} rows)`,
        )
        .join(", ");
      actionable_reason = `Item '${item}' has no complete ${rowCategory} stock attributes (found: ${summary}). Change category or exclude this row with a reason.`;
    } else if (automatic.length > 1) {
      base_status = "ambiguous_attributes";
      actionable_reason = `Item '${item}' has ${automatic.length} distinct ${rowCategory} attribute tuples in inventory. Select the intended attribute tuple or exclude this row.`;
    } else {
      base_status = "matched";
      actionable_reason = `Unambiguous ${rowCategory} attribute tuple matched.`;
    }
    let status = base_status,
      selected: Data | null = null,
      resolution: Data | null = null,
      auto_selected = false;
    if (base_status === "not_found" && settings.exclude_missing_inventory === true) {
      status = "excluded";
      resolution = {action:"exclude", reason:"not record", original_status:base_status};
      actionable_reason = "No inventory records. Included in the not record report.";
    } else if (action === "exclude") {
      if (!reason) fail(`Exclusion reason is required to exclude row ${key}`);
      status = "excluded";
      resolution = { action: "exclude", reason, original_status: base_status };
      actionable_reason = `Excluded by operator: ${reason}`;
    } else if (action === "select_tuple") {
      if (!tuple)
        fail(`tuple_key is required when selecting attributes for row ${key}`);
      selected = eligible.find((c) => c.tuple_key === tuple) || null;
      if (!selected)
        fail(
          `Selected attribute tuple '${tuple}' for row ${key} is invalid for the selected stock category`,
        );
      status = "matched";
      resolution = {
        action,
        tuple_key: tuple,
        reason: reason || "Operator selected eligible attribute tuple",
        original_status: base_status,
      };
      actionable_reason = `Resolved by operator tuple selection (${selected.attributes[1]}).`;
    } else if (action)
      fail(`Unsupported resolution action '${action}' for row ${key}`);
    else if (
      policy === "highest_stock" &&
      eligible.length &&
      ["matched", "ambiguous_attributes"].includes(base_status)
    ) {
      selected = [...eligible].sort(
        (a, b) =>
          balances.get(b.tuple_key)! - balances.get(a.tuple_key)! ||
          a.row - b.row ||
          (a.tuple_key < b.tuple_key ? -1 : a.tuple_key > b.tuple_key ? 1 : 0),
      )[0];
      auto_selected = true;
      status = "matched";
      actionable_reason = `Automatically selected the highest remaining unallocated stock in the ${rowCategory} category; equal quantities use inventory row order. An operator can override this selection.`;
    } else if (base_status === "matched" && automatic.length === 1)
      selected = automatic[0];
    else if (
      ["not_found", "no_normal_stock", "ambiguous_attributes"].includes(
        base_status,
      )
    )
      issues.push(actionable_reason);
    let before: number | null = null,
      after: number | null = null,
      shortfall = 0;
    if (status === "matched" && selected) {
      before = balances.get(selected.tuple_key) ?? 0;
      after = Math.max(0, before - qty_int);
      balances.set(selected.tuple_key, after);
      if (before < qty_int) {
        shortfall = qty_int - Math.max(0, before);
        issues.push(
          `Backordered / insufficient remaining unallocated stock for selected tuple (remaining before line: ${before}, requested: ${qty_int}, shortfall: ${shortfall}, tuple initial unallocated: ${selected.unallocated_qty})`,
        );
      }
    }
    const ready =
      status === "excluded" ||
      (status === "matched" &&
        !issues.some((i) => !i.startsWith("Backordered")));
    result.push({
      row_key: key,
      stock_category: rowCategory,
      ...(usedNormalFallback ? {used_normal_fallback:true} : {}),
      source_workbook: options.request_filename || "request.xlsx",
      sheet: req.sheet,
      row: req.row,
      serial: load_id || outlet || "NO-LOAD",
      load_id,
      outlet,
      route: text(v.route),
      route_seq: routeSeq,
      ...(settings.route_sequence === "outlet_order" ? {route_sequence_source:
        !loadOverride && (!raw || raw.includes("-MRNA-")) && !text(v["route sq"]) && !sequences.get(outlet) && automaticSequences.has(outletGroup({outlet,route:text(v.route)}))
          ? "automatic" : "request"} : {}),
      sticker_sequence: sequenceOverride,
      job_id: text(v["job id"]),
      sales_order_no: text(v["sales order no"]),
      customer_name: text(v["customer name"]),
      source_location: text(v["req location"]),
      item,
      qty,
      qty_int,
      uom,
      is_variant: req.is_variant,
      variant_of: req.variant_of,
      parent_row: req.parent_row,
      comment: text(v.comments),
      base_status,
      status,
      ready,
      actionable_reason,
      resolution,
      auto_selected,
      selected_tuple_key: selected?.tuple_key ?? null,
      selected_attributes: selected?.attributes ?? null,
      selected_source_rows: selected?.source_rows ?? [],
      stock_before_line: before,
      stock_after_line: after,
      stock_shortfall: shortfall,
      suggestions: [],
      issues: status === "excluded" ? [] : issues,
      candidates: all.map((c) => ({
        ...c,
        selected: c.tuple_key === selected?.tuple_key,
        remaining_unallocated_qty:
          balances.get(c.tuple_key) ?? c.unallocated_qty,
      })),
    });
  }
  function summary(field: string, fallback: string) {
    const map = new Map<string, Data>();
    for (const r of result) {
      const key = r[field] || (field === "load_id" ? r.outlet : "") || fallback;
      if (!map.has(key))
        map.set(key, {
          key,
          requested_qty: 0,
          included_qty: 0,
          excluded_qty: 0,
          requested_rows: 0,
          included_rows: 0,
          excluded_rows: 0,
        });
      const s = map.get(key)!;
      s.requested_qty += r.qty_int;
      s.requested_rows++;
      if (r.status === "excluded") {
        s.excluded_qty += r.qty_int;
        s.excluded_rows++;
      } else if (r.status === "matched") {
        s.included_qty += r.qty_int;
        s.included_rows++;
      }
    }
    return [...map.values()];
  }
  return {
    flow: "sales_order",
    file_hashes,
    source_files: {
      request: options.request_filename || "request.xlsx",
      inventory: options.inventory_filename || "inventory.xlsx",
      item_master: options.item_master_filename || "",
    },
    request_rows: result.length,
    inventory_rows: inventory.length,
    item_master_rows: items.size,
    matched: result.filter((r) => r.status === "matched").length,
    excluded: result.filter((r) => r.status === "excluded").length,
    ready: result.filter((r) => r.ready).length,
    included_ready: result.filter((r) => r.status === "matched" && r.ready)
      .length,
    unresolved: result.filter((r) => !r.ready).length,
    backordered: result.filter(
      (r) =>
        r.status === "matched" &&
        r.issues.some((i: string) => i.startsWith("Backordered")),
    ).length,
    inventory_report_dates: reportDates,
    summary_by_item: summary("item", "MISSING-ITEM"),
    summary_by_load: summary("load_id", "NO-LOAD"),
    rows: result,
  };
}
