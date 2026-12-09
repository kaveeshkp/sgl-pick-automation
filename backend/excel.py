"""Read SGL input workbooks and report exact serial or Sales Order matches with source rows."""
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
import hashlib
from io import BytesIO
import json
from copy import deepcopy
from threading import Lock
from time import monotonic

from openpyxl import load_workbook

# Retain only the latest parsed report, briefly, without retaining workbook bytes.
_inventory_lock = Lock()
_inventory_cache = None
_INVENTORY_CACHE_SECONDS = 900


def read_sales_inventory(content):
    global _inventory_cache
    digest = hashlib.sha256(content).hexdigest()
    with _inventory_lock:
        now = monotonic()
        if _inventory_cache and _inventory_cache[0] == digest and now < _inventory_cache[1]:
            return deepcopy(_inventory_cache[2])
        _inventory_cache = None
        records = read_table(content, {"display item number", "actual qty", "unavailable qty", "status"},
                             SO_ALIASES, stop_after_empty=0)
        _inventory_cache = (digest, monotonic() + _INVENTORY_CACHE_SECONDS, records)
        return deepcopy(records)

ATTRIBUTES = [
    "color", "size", "style", "supplier", "plant", "client so",
    "client so line", "po cust dec", "customer ref number", "item id", "invoice number 1"
]
ATTRIBUTE_LABELS = [
    "Color (Attr1)", "Size (Attr2)", "Style (Attr3)", "Supplier (Attr4)", "Plant (Attr5)",
    "Client So (Attr6)", "Client So Line (Attr7)", "Po Cust Dec (Attr8)",
    "Customer Ref Number (Attr9)", "Item Id (Attr10)", "Invoice Number 1 (Attr11)"
]
DEFAULT_VARIANT_SUFFIXES = ["-IN", "-CA", "-CS", "-M", "-BB"]
SO_ALIASES = {
    "request no": "approved no",
    "load id": "approved no",
    "display_order_nmber": "approved no",
    "requested location": "req location",
    "picked location": "req location",
    "outlet": "req location",
    "display_item_number": "item code",
    "approved qty": "req qty",
    "sum of approved qty": "req qty",
    "ordered qty": "req qty",
    "qty": "req qty",
    "item qty": "req qty",
    "qty or serial number": "req qty",
    "route seq": "route sq",
    "invoice number1": "invoice number 1",
}


def text(value):
    return "" if value is None else str(value).strip()


def sha256_hex(content: bytes | None) -> str:
    if not content:
        return ""
    return hashlib.sha256(content).hexdigest()


def compute_file_hashes(request_content: bytes, inventory_content: bytes,
                        item_master_content: bytes | None = None,
                        load_date: date | None = None,
                        expand_variants: bool = True) -> dict[str, str]:
    return {
        "request": sha256_hex(request_content),
        "inventory": sha256_hex(inventory_content),
        "item_master": sha256_hex(item_master_content),
        "load_date": load_date.isoformat() if load_date else "",
        "expand_variants": "true" if expand_variants else "false",
    }


def _reject_duplicate_object_pairs(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError(f"Duplicate key '{key}' in resolutions JSON payload")
        obj[key] = value
    return obj


def parse_resolutions(resolutions_payload: str | dict | None, actual_hashes: dict[str, str]):
    if not resolutions_payload:
        return {}, {}
    if isinstance(resolutions_payload, str):
        try:
            parsed = json.loads(resolutions_payload, object_pairs_hook=_reject_duplicate_object_pairs)
        except json.JSONDecodeError as error:
            raise ValueError("Invalid resolutions JSON payload") from error
    elif isinstance(resolutions_payload, dict):
        parsed = resolutions_payload
    else:
        raise ValueError("Unsupported resolutions format")

    provided_hashes = parsed.get("file_hashes")
    decisions = parsed.get("decisions") or {}
    if decisions:
        if not isinstance(provided_hashes, dict):
            raise ValueError("Resolutions must include file_hashes binding to the active workbooks")
        for key in ("request", "inventory", "item_master", "load_date", "expand_variants"):
            if key in ("load_date", "expand_variants") and key not in provided_hashes and not actual_hashes.get("load_date"):
                continue
            if provided_hashes.get(key, "") != actual_hashes.get(key, ""):
                raise ValueError(
                    f"Input '{key}' has changed since review decisions were recorded; revalidate and review again"
                )
        if actual_hashes.get("settings") and provided_hashes.get("settings") != actual_hashes["settings"]:
            raise ValueError("Stock category or component mappings changed; review decisions again")
    if not isinstance(decisions, dict):
        raise ValueError("Resolutions 'decisions' must be a JSON object keyed by row_key")
    return decisions, provided_hashes or {}


def read_table(content, required, aliases=None, sheet_name=None, allow_duplicate_non_required=False, stop_after_empty=200, header_row=None):
    workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
    try:
        candidates = []
        sheets = [workbook[sheet_name]] if sheet_name and sheet_name in workbook.sheetnames else list(workbook)
        if sheet_name and sheet_name not in workbook.sheetnames:
            raise ValueError(f"Missing worksheet '{sheet_name}'")
        for sheet in sheets:
            rows = iter(sheet.values)
            for number, values in enumerate(rows, 1):
                headers = [text(value).lower() for value in values]
                headers = [(aliases or {}).get(header, header) for header in headers]
                if required.issubset(headers) and (header_row is None or number == header_row):
                    checked = [h for h in headers if h in required] if allow_duplicate_non_required else [h for h in headers if h]
                    if len(checked) != len(set(checked)):
                        raise ValueError(f"Duplicate headers in {sheet.title}, row {number}")
                    records = []
                    empty_streak = 0
                    col_count = len(headers)
                    while col_count > 0 and not headers[col_count - 1]:
                        col_count -= 1
                    unique_pairs = []
                    seen_h = set()
                    for idx, h in enumerate(headers[:col_count]):
                        if h and h not in seen_h:
                            seen_h.add(h)
                            unique_pairs.append((idx, h))
                    for row_number, row in enumerate(rows, number + 1):
                        trimmed = row[:col_count]
                        if any(value is not None and value != "" for value in trimmed):
                            empty_streak = 0
                            records.append({"row": row_number, "sheet": sheet.title,
                                            "values": {h: (trimmed[idx] if idx < len(trimmed) else None) for idx, h in unique_pairs}})
                        elif stop_after_empty > 0:
                            empty_streak += 1
                            if empty_streak >= stop_after_empty:
                                break
                    candidates.append(records)
                    break
                if number >= 20:
                    break
        if len(candidates) != 1:
            raise ValueError(f"Expected one sheet with columns {sorted(required)}; found {len(candidates)}")
        return candidates[0]
    finally:
        workbook.close()


def read_item_master(content):
    wb = load_workbook(BytesIO(content), read_only=True, data_only=True)
    try:
        sheet_hint = "ITEM_MASTER" if "ITEM_MASTER" in wb.sheetnames else None
    finally:
        wb.close()
    records = read_table(content, {"display item number", "uom"}, sheet_name=sheet_hint,
                         allow_duplicate_non_required=True, stop_after_empty=0)
    items = {}
    for record in records:
        code = text(record["values"].get("display item number"))
        if code:
            items[code] = {
                "row": record["row"],
                "sheet": record["sheet"],
                "display_item_number": code,
                "item_number": text(record["values"].get("item number")),
                "description": text(record["values"].get("description")),
                "uom": text(record["values"].get("uom")) or "NOS",
            }
    suffixes = list(DEFAULT_VARIANT_SUFFIXES)
    workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
    try:
        if "IM" in workbook.sheetnames:
            im_rows = list(workbook["IM"].iter_rows(min_row=2, max_col=1, values_only=True))
            parsed = [text(r[0]) for r in im_rows if r and text(r[0])]
            if parsed:
                suffixes = parsed
    finally:
        workbook.close()
    return items, suffixes


def read_route_sequences(content):
    workbook = load_workbook(BytesIO(content), read_only=True, data_only=True)
    try:
        if "Sheet2" not in workbook.sheetnames:
            return {}
        mapping = {}
        for row in workbook["Sheet2"].iter_rows(min_row=2, max_col=2, values_only=True):
            if row and text(row[0]) and text(row[1]):
                mapping[text(row[0])] = text(row[1])
        return mapping
    finally:
        workbook.close()


def match_serials(request_content, inventory_content, flow):
    if flow not in {"barcode", "month_end"}:
        raise ValueError("Unsupported pick type")
    serial_header = "serial"
    requests = read_table(request_content, {serial_header, "item code"}, {"serial1": "serial"})
    inventory = read_table(inventory_content, {"supplier hu", "pallet", "display item number"}, stop_after_empty=0)
    index = defaultdict(list)
    numeric_index = defaultdict(list)
    for record in inventory:
        serial = text(record["values"]["supplier hu"])
        if serial:
            index[serial].append(record)
            if serial.isascii() and serial.isdigit():
                numeric_index[serial.lstrip("0") or "0"].append(record)
    results = []
    serial_counts = Counter(text(row["values"].get(serial_header)) for row in requests)
    report_dates = sorted({text(row["values"].get("downloaded date")) for row in inventory
                           if text(row["values"].get("downloaded date"))})
    for request in requests:
        serial = text(request["values"][serial_header])
        matches = index.get(serial, [])
        suggestions = []
        status = "matched"
        if not serial:
            status = "missing_serial"
        elif not matches:
            status = "not_found"
            if serial.isascii() and serial.isdigit():
                suggestions = [{"row": candidate["row"],
                                "serial": text(candidate["values"]["supplier hu"]),
                                "item": text(candidate["values"]["display item number"])}
                               for candidate in numeric_index.get(serial.lstrip("0") or "0", [])]
        elif len(matches) > 1:
            status = "multiple_matches"
        elif text(request["values"]["item code"]) != text(matches[0]["values"]["display item number"]):
            status = "item_mismatch"
        issues = []
        if serial and serial_counts[serial] > 1:
            issues.append("Serial appears more than once in the request")
        if status == "matched":
            stock = matches[0]["values"]
            if text(stock.get("status")).lower() != "available":
                issues.append("Inventory status is not Available")
            try:
                available = Decimal(text(stock.get("actual qty"))) - Decimal(text(stock.get("unavailable qty")))
                quantity = Decimal(text(request["values"].get("req qty", request["values"].get("qty", request["values"].get("item qty")))))
                if not available.is_finite() or not quantity.is_finite() or quantity <= 0 or available < quantity:
                    issues.append("Invalid quantity or insufficient available stock")
                elif quantity != 1:
                    issues.append("Current serial export supports quantity 1 per row")
            except InvalidOperation:
                issues.append("Request or inventory quantity is missing or invalid")
            if not text(stock.get("pallet")) or any(not text(stock.get(key)) for key in ATTRIBUTES):
                issues.append("Pallet or inventory attributes are incomplete")
        if not text(request["values"].get("approved no")) or not text(request["values"].get("job id")):
            issues.append("Prepared request needs Approved No and Job Id for export")
        results.append({"sheet": request["sheet"], "row": request["row"], "serial": serial,
                        "item": text(request["values"]["item code"]), "status": status,
                        "suggestions": suggestions,
                        "issues": issues,
                        "candidates": [{"row": match["row"], "pallet": text(match["values"]["pallet"]),
                                        "item": text(match["values"]["display item number"]),
                                        "actual_qty": text(match["values"].get("actual qty")),
                                        "unavailable_qty": text(match["values"].get("unavailable qty")),
                                        "stock_status": text(match["values"].get("status")),
                                        "attributes": [text(match["values"].get(key)) for key in ATTRIBUTES]}
                                       for match in matches]})
    return {"flow": flow, "request_rows": len(results), "inventory_rows": len(inventory),
            "matched": sum(row["status"] == "matched" for row in results),
            "ready": sum(row["status"] == "matched" and not row["issues"] for row in results),
            "inventory_report_dates": report_dates, "rows": results}


def _is_unallocated(stock_values):
    """VBA DeleteRowsIfConditionMet checks Column BG (Pick Id > 0). Also checks Order Number if present."""
    pick_id = text(stock_values.get("pick id"))
    order_num = text(stock_values.get("order number"))
    if order_num:
        return False
    if not pick_id or pick_id == "0":
        return True
    try:
        return Decimal(pick_id) <= 0
    except InvalidOperation:
        return False


def _build_item_candidate_tuples(item: str, inv_matches: list[dict], uom: str):
    """Group all inventory rows for an item by their 11 generic attributes (Color..Invoice Number 1)."""
    grouped = defaultdict(list)
    for m in inv_matches:
        attr_tuple = tuple(text(m["values"].get(k)) for k in ATTRIBUTES)
        grouped[attr_tuple].append(m)

    candidates = []
    for attr_tuple, records in grouped.items():
        unalloc_qty = Decimal(0)
        total_avail_qty = Decimal(0)
        source_rows = []
        avail_source_rows = []
        for m in records:
            source_rows.append(m["row"])
            if text(m["values"].get("status")).lower() != "available":
                continue
            try:
                avail = Decimal(text(m["values"].get("actual qty"))) - Decimal(text(m["values"].get("unavailable qty")))
                if avail > 0:
                    total_avail_qty += avail
                    if _is_unallocated(m["values"]):
                        unalloc_qty += avail
                        avail_source_rows.append(m["row"])
            except InvalidOperation:
                pass

        is_normal_god_na = (attr_tuple[4] == "GOD" and attr_tuple[5] == "NA")
        is_standard_catalog = (
            is_normal_god_na
            and attr_tuple[0] == "1"
            and all(v == "NA" for idx, v in enumerate(attr_tuple[2:], 2) if idx != 4)
        )
        is_complete = all(bool(v) for v in attr_tuple)
        tuple_key = f"{item}::" + "|".join(attr_tuple)
        candidates.append({
            "tuple_key": tuple_key,
            "row": source_rows[0],
            "source_rows": source_rows,
            "available_source_rows": avail_source_rows,
            "source_row_count": len(source_rows),
            "item": item,
            "uom": uom,
            "attributes": list(attr_tuple),
            "unallocated_qty": int(unalloc_qty),
            "total_available_qty": int(total_avail_qty),
            "actual_qty": str(int(total_avail_qty)),
            "unavailable_qty": str(int(total_avail_qty - unalloc_qty)),
            "stock_status": "Available" if unalloc_qty > 0 else "Backordered",
            "eligible": is_normal_god_na and is_complete,
            "standard_catalog": is_standard_catalog and is_complete,
            "pallet": (
                f"Tuple [{attr_tuple[0]} / {attr_tuple[1]} / {attr_tuple[4]} / {attr_tuple[5]}] · "
                f"{int(unalloc_qty)} unalloc ({int(total_avail_qty)} total) across {len(source_rows)} rows"
            ),
        })

    # Compute differing attribute columns across all candidate tuples for this item
    diff_indices = []
    if len(candidates) > 1:
        for idx in range(len(ATTRIBUTES)):
            vals = {c["attributes"][idx] for c in candidates}
            if len(vals) > 1:
                diff_indices.append(idx)

    for c in candidates:
        c["differing_attributes"] = [
            {"index": idx + 1, "name": ATTRIBUTE_LABELS[idx], "value": c["attributes"][idx]}
            for idx in diff_indices
        ]

    return candidates


def validate_sales_order(request_content: bytes, inventory_content: bytes,
                         item_master_content: bytes | None = None,
                         load_date: date | None = None,
                         expand_variants: bool = True,
                         resolutions: str | dict | None = None,
                         request_filename: str = "request.xlsx",
                         inventory_filename: str = "inventory.xlsx",
                         item_master_filename: str = ""):
    file_hashes = compute_file_hashes(
        request_content, inventory_content, item_master_content,
        load_date=load_date, expand_variants=expand_variants,
    )
    payload = json.loads(resolutions) if isinstance(resolutions, str) else (resolutions or {})
    settings = payload.get("settings", {})
    if settings:
        file_hashes["settings"] = sha256_hex(json.dumps(settings, sort_keys=True).encode())
    decisions_map, _ = parse_resolutions(resolutions, file_hashes)
    category = settings.get("stock_category", "normal")
    if category not in ("normal", "online", "other"):
        raise ValueError("Select Normal, Online or Other stock category")
    selection_policy = settings.get("stock_selection", "manual")
    if selection_policy not in ("manual", "highest_stock"):
        raise ValueError("Invalid stock selection policy")
    mapping_mode = settings.get("component_mode", "legacy")
    component_map = settings.get("components", [])
    load_details = settings.get("load_details") or {}
    if not isinstance(load_details, dict):
        raise ValueError("Invalid load details")
    load_override = text(load_details.get("load_id"))
    outlet_override = text(load_details.get("outlet"))
    sequence_override = text(load_details.get("outlet_sequence"))
    if sequence_override and (not sequence_override.isdigit() or int(sequence_override) < 1):
        raise ValueError("Outlet sequence must be a positive whole number")
    if load_details and not (load_override and outlet_override and sequence_override):
        raise ValueError("A custom Load ID requires destination/outlet and outlet sequence")
    if mapping_mode not in ("legacy", "macro", "confirmed") or not isinstance(component_map, list):
        raise ValueError("Invalid component mapping settings")
    confirmed = defaultdict(list)
    for mapping in component_map:
        parent, component = text(mapping.get("parent")), text(mapping.get("component"))
        try:
            multiplier = Decimal(text(mapping.get("multiplier", 1)))
        except InvalidOperation as error:
            raise ValueError("Invalid component quantity multiplier") from error
        if not parent or not component or parent == component or not multiplier.is_finite() or multiplier <= 0 or multiplier != int(multiplier):
            raise ValueError("Component mappings require distinct item codes and a positive integer multiplier")
        if any(c == component for c, _ in confirmed[parent]):
            raise ValueError("Duplicate component mapping")
        confirmed[parent].append((component, int(multiplier)))

    sheet_hint = None
    wb = load_workbook(BytesIO(request_content), read_only=True, data_only=True)
    try:
        for preferred in ("OB_REQUEST", "ot", "Sheet1"):
            if preferred in wb.sheetnames:
                sheet_hint = preferred
                break
    finally:
        wb.close()
    request_aliases = SO_ALIASES
    header_row = None
    if settings.get('request_columns'):
        from backend.review import validate_column_mapping
        preview, request_aliases = validate_column_mapping(request_content, settings['request_columns'])
        sheet_hint, header_row = preview['sheet'], preview['header_row']
    requests = read_table(request_content, {"req location", "item code", "req qty"}, request_aliases,
                          sheet_name=sheet_hint, stop_after_empty=200, header_row=header_row)
    route_seq_map = read_route_sequences(request_content)
    inventory = read_sales_inventory(inventory_content)
    report_dates = sorted({text(row["values"].get("downloaded date")) for row in inventory
                           if text(row["values"].get("downloaded date"))})

    item_master = {}
    suffixes = list(DEFAULT_VARIANT_SUFFIXES)
    if item_master_content:
        item_master, suffixes = read_item_master(item_master_content)
    else:
        try:
            item_master, suffixes = read_item_master(request_content)
        except ValueError:
            item_master = {}

    if expand_variants and mapping_mode == "macro" and not item_master:
        raise ValueError("Upload an Item Master to identify components using the AC macro rules")

    inv_by_item = defaultdict(list)
    for record in inventory:
        code = text(record["values"].get("display item number"))
        if code:
            inv_by_item[code].append(record)

    # Expand rows according to InsertVariantsUsingRequamentData if expand_variants and item_master is available
    expanded_requests = []
    already_has_variants = any(
        any(text(r["values"].get("item code")).endswith(sfx) for sfx in suffixes)
        for r in requests
    )
    # Also map pre-expanded variant rows (in OB_REQUEST or 4th step) to their parent row if the preceding base row matches
    last_base_row_by_item = {}
    for req in requests:
        base_code = text(req["values"].get("item code"))
        parent_row = None
        parent_item = None
        if already_has_variants:
            for sfx in suffixes:
                if base_code.endswith(sfx):
                    candidate_base = base_code[:-len(sfx)]
                    if candidate_base in last_base_row_by_item:
                        parent_item = candidate_base
                        parent_row = last_base_row_by_item[candidate_base]
                    break
            if not parent_item:
                last_base_row_by_item[base_code] = req["row"]
        expanded_requests.append({
            **req,
            "is_variant": bool(parent_item),
            "variant_of": parent_item,
            "parent_row": parent_row,
            "row_key": f"{req['sheet']}:{req['row']}:{base_code}",
        })
        if expand_variants and base_code:
            variants = (confirmed[base_code] if mapping_mode == "confirmed" else
                        [(base_code + sfx, 1) for sfx in suffixes if base_code + sfx in item_master]
                        if item_master else [])
            for variant_code, multiplier in variants:
                if not any(text(r["values"].get("item code")) == variant_code and
                           all(text(r["values"].get(k)) == text(req["values"].get(k))
                               for k in ("approved no", "req location", "route sq")) for r in requests):
                    variant_values = dict(req["values"])
                    variant_values["item code"] = variant_code
                    variant_values["req qty"] = str(Decimal(text(req["values"].get("req qty"))) * multiplier)
                    expanded_requests.append({
                        "row": req["row"],
                        "sheet": req["sheet"],
                        "values": variant_values,
                        "is_variant": True,
                        "variant_of": base_code,
                        "parent_row": req["row"],
                        "row_key": f"{req['sheet']}:{req['row']}:{variant_code}",
                    })

    valid_row_keys = {req["row_key"] for req in expanded_requests}
    unknown_keys = sorted(set(decisions_map.keys()) - valid_row_keys)
    if unknown_keys:
        raise ValueError(f"Resolution references unknown or stale row_key: {unknown_keys[0]}")

    item_candidates_cache = {}
    tuple_pool_balance = {}

    results = []
    for req in expanded_requests:
        row_key = req["row_key"]
        decision = decisions_map.get(row_key) or {}
        action = text(decision.get("action"))
        exclusion_reason = text(decision.get("reason"))
        selected_tuple_key = text(decision.get("tuple_key"))

        values = req["values"]
        outlet = outlet_override or text(values.get("req location"))
        item = text(values.get("item code"))
        route_seq = sequence_override or text(values.get("route sq")) or route_seq_map.get(outlet, "")
        raw_approved = text(values.get("approved no"))
        if load_override:
            load_id = load_override
        elif raw_approved and "-MRNA-" not in raw_approved:
            load_id = raw_approved
        elif outlet and route_seq and load_date:
            load_id = f"{outlet}-{load_date:%y%m%d}-{route_seq}"
        else:
            load_id = ""

        job_id = text(values.get("job id"))
        route = text(values.get("route"))
        comment = text(values.get("comments"))
        issues = []

        try:
            qty_dec = Decimal(text(values.get("req qty")))
            if not qty_dec.is_finite() or qty_dec <= 0 or qty_dec != int(qty_dec):
                issues.append("Requested quantity must be a positive integer")
                qty_int = 0
                qty_val = text(values.get("req qty"))
            else:
                qty_int = int(qty_dec)
                qty_val = str(qty_int)
        except InvalidOperation:
            issues.append("Requested quantity is missing or invalid")
            qty_dec = Decimal(0)
            qty_int = 0
            qty_val = text(values.get("req qty"))

        if not outlet:
            issues.append("Requested Location (outlet) is missing")
        if not load_id:
            issues.append("Load ID (Approved No / Request No) is missing; provide Load Date and Route Seq or a prepared request")

        inv_matches = inv_by_item.get(item, [])
        inv_uoms = {text(m["values"].get("uom")) for m in inv_matches if text(m["values"].get("uom"))}
        if item in item_master:
            uom = item_master[item]["uom"]
        elif len(inv_uoms) == 1:
            uom = next(iter(inv_uoms))
        else:
            uom = "NOS"
        if item_master and item not in item_master and not inv_uoms:
            issues.append("Item code not found in ITEM_MASTER")

        if item not in item_candidates_cache:
            item_candidates_cache[item] = _build_item_candidate_tuples(item, inv_matches, uom)
            for cand in item_candidates_cache[item]:
                tuple_pool_balance[(item, cand["tuple_key"])] = cand["unallocated_qty"]

        row_category = text(decision.get("stock_category")) or category
        if row_category not in ("normal", "online", "other"):
            raise ValueError("Invalid row stock category")
        all_candidates = [dict(c) for c in item_candidates_cache[item]]
        for c in all_candidates:
            attrs = c["attributes"]
            in_category = ((attrs[4] == "GOD" and attrs[5] == "NA") if row_category == "normal" else
                           attrs[5] == "ONLINE" if row_category == "online" else True)
            c["eligible"] = in_category and all(attrs)
        eligible_candidates = [c for c in all_candidates if c["eligible"]]
        standard_candidates = [c for c in eligible_candidates if c["standard_catalog"]]
        auto_candidates = eligible_candidates if settings else (standard_candidates or eligible_candidates)

        # Determine initial / base status before operator resolution
        if not item:
            base_status = "missing_item"
            actionable_reason = "Provide a valid Item Code in the request workbook."
        elif not inv_matches:
            base_status = "not_found"
            if req["is_variant"]:
                actionable_reason = (
                    f"Generated variant '{item}' (from parent row {req['parent_row']} item '{req['variant_of']}') "
                    f"has 0 inventory rows. Exclude this row with a reason if it is a non-stocked variant."
                )
            else:
                actionable_reason = f"Item '{item}' has 0 rows in the Inventory Report. Exclude with a reason or update inventory."
        elif not eligible_candidates:
            base_status = "no_normal_stock"
            non_normal_summary = ", ".join(
                f"Plant={c['attributes'][4]}/ClientSo={c['attributes'][5]} ({len(c['source_rows'])} rows)"
                for c in all_candidates[:4]
            )
            actionable_reason = (
                f"Item '{item}' has no complete {row_category} stock attributes (found: {non_normal_summary}). "
                f"Change category or exclude this row with a reason."
            )
        elif len(auto_candidates) > 1:
            base_status = "ambiguous_attributes"
            actionable_reason = (
                f"Item '{item}' has {len(auto_candidates)} distinct {row_category} attribute tuples in inventory. "
                f"Select the intended attribute tuple or exclude this row."
            )
        else:
            base_status = "matched"
            actionable_reason = f"Unambiguous {row_category} attribute tuple matched."

        # Apply operator decision (exclude or select_tuple)
        selected_candidate = None
        auto_selected = False
        status = base_status
        resolution_applied = None

        if action == "exclude":
            if not exclusion_reason:
                raise ValueError(f"Exclusion reason is required to exclude row {row_key}")
            status = "excluded"
            resolution_applied = {
                "action": "exclude",
                "reason": exclusion_reason,
                "original_status": base_status,
            }
            actionable_reason = f"Excluded by operator: {exclusion_reason}"
        elif action == "select_tuple":
            if not selected_tuple_key:
                raise ValueError(f"tuple_key is required when selecting attributes for row {row_key}")
            matched_cand = next((c for c in eligible_candidates if c["tuple_key"] == selected_tuple_key), None)
            if not matched_cand:
                raise ValueError(
                    f"Selected attribute tuple '{selected_tuple_key}' for row {row_key} is invalid for the selected stock category"
                )
            selected_candidate = matched_cand
            status = "matched"
            resolution_applied = {
                "action": "select_tuple",
                "tuple_key": selected_tuple_key,
                "reason": exclusion_reason or "Operator selected eligible attribute tuple",
                "original_status": base_status,
            }
            actionable_reason = f"Resolved by operator tuple selection ({matched_cand['attributes'][1]})."
        elif action:
            raise ValueError(f"Unsupported resolution action '{action}' for row {row_key}")
        else:
            if selection_policy == "highest_stock" and eligible_candidates and base_status in ("matched", "ambiguous_attributes"):
                # Use the balance after earlier lines, not the original report quantity.
                # Equal quantities use inventory source order and then tuple key.
                selected_candidate = min(eligible_candidates, key=lambda candidate: (
                    -tuple_pool_balance[(item, candidate["tuple_key"])],
                    candidate["row"], candidate["tuple_key"],
                ))
                auto_selected = True
                status = "matched"
                actionable_reason = (
                    "Automatically selected the highest remaining unallocated stock "
                    f"in the {row_category} category; equal quantities use inventory row order. "
                    "An operator can override this selection."
                )
            elif base_status == "matched" and len(auto_candidates) == 1:
                selected_candidate = auto_candidates[0]
            elif base_status == "not_found":
                issues.append(actionable_reason)
            elif base_status == "no_normal_stock":
                issues.append(actionable_reason)
            elif base_status == "ambiguous_attributes":
                issues.append(actionable_reason)

        # Aggregate stock consumption for matched rows using ONLY the selected/matched tuple's pool
        stock_before = None
        stock_after = None
        shortfall = 0
        if status == "matched" and selected_candidate is not None:
            pool_key = (item, selected_candidate["tuple_key"])
            stock_before = tuple_pool_balance.get(pool_key, 0)
            if stock_before < qty_int:
                shortfall = qty_int - max(0, stock_before)
                stock_after = max(0, stock_before - qty_int)
                tuple_pool_balance[pool_key] = stock_after
                issues.append(
                    f"Backordered / insufficient remaining unallocated stock for selected tuple "
                    f"(remaining before line: {stock_before}, requested: {qty_int}, shortfall: {shortfall}, "
                    f"tuple initial unallocated: {selected_candidate['unallocated_qty']})"
                )
            else:
                stock_after = stock_before - qty_int
                tuple_pool_balance[pool_key] = stock_after

        # Format row candidates for display
        row_candidates = []
        for cand in all_candidates:
            pool_key = (item, cand["tuple_key"])
            is_selected = selected_candidate is not None and cand["tuple_key"] == selected_candidate["tuple_key"]
            row_candidates.append({
                **cand,
                "selected": is_selected,
                "remaining_unallocated_qty": tuple_pool_balance.get(pool_key, cand["unallocated_qty"]),
            })

        blocking_issues = [] if status == "excluded" else [
            i for i in issues if not i.startswith("Backordered")
        ]
        is_ready = (status == "matched" and not blocking_issues) or (status == "excluded")

        results.append({
            "row_key": row_key,
            "stock_category": row_category,
            "source_workbook": request_filename,
            "sheet": req["sheet"],
            "row": req["row"],
            "serial": load_id or outlet or "NO-LOAD",
            "load_id": load_id,
            "outlet": outlet,
            "route": route,
            "route_seq": route_seq,
            "sticker_sequence": sequence_override,
            "job_id": job_id,
            "sales_order_no": text(values.get("sales order no")),
            "customer_name": text(values.get("customer name")),
            "source_location": text(values.get("req location")),
            "item": item,
            "qty": qty_val,
            "qty_int": qty_int,
            "uom": uom,
            "is_variant": req["is_variant"],
            "variant_of": req["variant_of"],
            "parent_row": req["parent_row"],
            "comment": comment,
            "base_status": base_status,
            "status": status,
            "ready": is_ready,
            "actionable_reason": actionable_reason,
            "resolution": resolution_applied,
            "auto_selected": auto_selected,
            "selected_tuple_key": selected_candidate["tuple_key"] if selected_candidate else None,
            "selected_attributes": selected_candidate["attributes"] if selected_candidate else None,
            "selected_source_rows": selected_candidate["source_rows"] if selected_candidate else [],
            "stock_before_line": stock_before,
            "stock_after_line": stock_after,
            "stock_shortfall": shortfall,
            "suggestions": [],
            "issues": [] if status == "excluded" else issues,
            "candidates": row_candidates,
        })

    # Compute requested, included, and excluded quantity summaries by Item and by Load ID
    by_item = defaultdict(lambda: {"key": "", "requested_qty": 0, "included_qty": 0, "excluded_qty": 0,
                                   "requested_rows": 0, "included_rows": 0, "excluded_rows": 0})
    by_load = defaultdict(lambda: {"key": "", "requested_qty": 0, "included_qty": 0, "excluded_qty": 0,
                                   "requested_rows": 0, "included_rows": 0, "excluded_rows": 0})
    for r in results:
        q = r["qty_int"]
        item_key = r["item"] or "MISSING-ITEM"
        load_key = r["load_id"] or r["outlet"] or "NO-LOAD"
        for summary_dict, k in ((by_item, item_key), (by_load, load_key)):
            entry = summary_dict[k]
            entry["key"] = k
            entry["requested_qty"] += q
            entry["requested_rows"] += 1
            if r["status"] == "excluded":
                entry["excluded_qty"] += q
                entry["excluded_rows"] += 1
            elif r["status"] == "matched":
                entry["included_qty"] += q
                entry["included_rows"] += 1

    excluded_rows = [r for r in results if r["status"] == "excluded"]
    included_ready = sum(r["status"] == "matched" and r["ready"] for r in results)
    unresolved_count = sum(not r["ready"] for r in results)

    return {
        "flow": "sales_order",
        "file_hashes": file_hashes,
        "source_files": {
            "request": request_filename,
            "inventory": inventory_filename,
            "item_master": item_master_filename,
        },
        "request_rows": len(results),
        "inventory_rows": len(inventory),
        "item_master_rows": len(item_master),
        "matched": sum(r["status"] == "matched" for r in results),
        "excluded": len(excluded_rows),
        "ready": sum(r["ready"] for r in results),
        "included_ready": included_ready,
        "unresolved": unresolved_count,
        "backordered": sum(r["status"] == "matched" and any(i.startswith("Backordered") for i in r["issues"]) for r in results),
        "inventory_report_dates": report_dates,
        "summary_by_item": list(by_item.values()),
        "summary_by_load": list(by_load.values()),
        "rows": results,
    }
