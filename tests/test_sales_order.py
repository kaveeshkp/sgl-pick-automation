from datetime import date
from io import BytesIO
import json
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

from backend.excel import validate_sales_order
from backend.export import build_sales_order_outbound, build_sales_order_review_report


def make_workbook(sheets: dict[str, list[list]]):
    wb = Workbook()
    wb.remove(wb.active)
    for title, rows in sheets.items():
        ws = wb.create_sheet(title)
        for row in rows:
            ws.append(row)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def test_sales_order_load_id_and_variant_expansion_preserves_quantity():
    request = make_workbook({
        "Sheet1": [
            ["Location Code", "Approved Type", "Approved No", "Requested Location", "Item Code", "Approved Qty"],
            ["SGEPL", "MRNA", "SGEPL-MRNA-26-18813", "SGNTB", "HNACIN18TW4RGSKG02WP", 3],
        ],
        "Sheet2": [
            ["Requested Location", "Seq"],
            ["SGNTB", 12],
        ],
    })
    item_master = make_workbook({
        "ITEM_MASTER": [
            ["Warehouse ID", "Client Code", "Display Item Number", "Item Number", "UOM"],
            ["ESKD", "SGL", "HNACIN18TW4RGSKG02WP", "SGL-HNACIN18TW4RGSKG02WP", "NOS"],
            ["ESKD", "SGL", "HNACIN18TW4RGSKG02WP-IN", "SGL-HNACIN18TW4RGSKG02WP-IN", "NOS"],
        ],
        "IM": [
            ["Item "],
            ["-IN"],
            ["-CA"],
            ["-CS"],
        ],
    })
    inventory = make_workbook({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            ["HNACIN18TW4RGSKG02WP", 5, 0, "Available", 0, "",
             "1", "AS-18TW4RGSKG02EWP", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
            ["HNACIN18TW4RGSKG02WP-IN", 5, 0, "Available", 0, "",
             "1", "AS-18TW4RGSKG02EWP", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    result = validate_sales_order(request, inventory, item_master_content=item_master, load_date=date(2026, 11, 13))
    assert result["request_rows"] == 2
    assert result["matched"] == 2
    assert result["ready"] == 2
    assert result["rows"][0]["load_id"] == "SGNTB-261113-12"
    assert result["rows"][0]["item"] == "HNACIN18TW4RGSKG02WP"
    assert result["rows"][0]["qty"] == "3"
    assert result["rows"][0]["is_variant"] is False
    assert result["rows"][0]["parent_row"] is None
    assert result["rows"][1]["load_id"] == "SGNTB-261113-12"
    assert result["rows"][1]["item"] == "HNACIN18TW4RGSKG02WP-IN"
    assert result["rows"][1]["qty"] == "3"
    assert result["rows"][1]["is_variant"] is True
    assert result["rows"][1]["variant_of"] == "HNACIN18TW4RGSKG02WP"
    assert result["rows"][1]["parent_row"] == 2


def test_selected_attribute_tuple_uses_only_its_own_available_stock():
    """Verify that selecting an attribute tuple calculates availability for the selected tuple only."""
    request = make_workbook({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGKND-261113-5", "SGKND", "MULTI_TUPLE_ITEM", 3, 5],
        ]
    })
    inventory = make_workbook({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            # Tuple A (Size=MODEL-A): 4 available units
            ["MULTI_TUPLE_ITEM", 4, 0, "Available", 0, "",
             "1", "MODEL-A", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
            # Tuple B (Size=MODEL-B): only 2 available units (insufficient for req qty 3)
            ["MULTI_TUPLE_ITEM", 2, 0, "Available", 0, "",
             "1", "MODEL-B", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
            # Ineligible Tuple C (Client So=ONLINE): 10 units
            ["MULTI_TUPLE_ITEM", 10, 0, "Available", 0, "",
             "1", "MODEL-ONLINE", "NA", "NA", "GOD", "ONLINE", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    initial = validate_sales_order(request, inventory)
    row = initial["rows"][0]
    assert row["status"] == "ambiguous_attributes"
    assert initial["unresolved"] == 1
    row_key = row["row_key"]

    tuple_a = next(c for c in row["candidates"] if c["attributes"][1] == "MODEL-A")
    tuple_b = next(c for c in row["candidates"] if c["attributes"][1] == "MODEL-B")
    tuple_online = next(c for c in row["candidates"] if c["attributes"][1] == "MODEL-ONLINE")
    assert tuple_a["unallocated_qty"] == 4
    assert tuple_b["unallocated_qty"] == 2
    assert tuple_online["eligible"] is False

    # Selecting ineligible ONLINE tuple must be rejected server-side
    with pytest.raises(ValueError, match="invalid for the selected stock category"):
        validate_sales_order(request, inventory, resolutions={
            "file_hashes": initial["file_hashes"],
            "decisions": {row_key: {"action": "select_tuple", "tuple_key": tuple_online["tuple_key"]}},
        })

    # Selecting Tuple A (4 units >= 3 requested) succeeds without backorder issue
    res_a = validate_sales_order(request, inventory, resolutions={
        "file_hashes": initial["file_hashes"],
        "decisions": {row_key: {"action": "select_tuple", "tuple_key": tuple_a["tuple_key"]}},
    })
    assert res_a["rows"][0]["status"] == "matched"
    assert res_a["rows"][0]["stock_before_line"] == 4
    assert res_a["rows"][0]["stock_after_line"] == 1
    assert res_a["rows"][0]["issues"] == []
    assert res_a["backordered"] == 0

    # Selecting Tuple B (2 units < 3 requested) uses ONLY Tuple B's 2 units (not 4+2=6) and flags shortfall of 1
    res_b = validate_sales_order(request, inventory, resolutions={
        "file_hashes": initial["file_hashes"],
        "decisions": {row_key: {"action": "select_tuple", "tuple_key": tuple_b["tuple_key"]}},
    })
    assert res_b["rows"][0]["status"] == "matched"
    assert res_b["rows"][0]["stock_before_line"] == 2
    assert res_b["rows"][0]["stock_after_line"] == 0
    assert res_b["rows"][0]["stock_shortfall"] == 1
    assert res_b["backordered"] == 1
    assert any("shortfall: 1" in issue for issue in res_b["rows"][0]["issues"])


def test_repeated_requests_share_aggregate_stock_balance():
    """Test a case where each line individually fits (qty 3 <= 5 available), but combined (3 + 3 = 6 > 5) exceeds stock."""
    request = make_workbook({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "SHARED_ITEM", 3, 1],
            ["SGNUE-261113-2", "SGNUE", "SHARED_ITEM", 3, 2],
        ]
    })
    inventory = make_workbook({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            ["SHARED_ITEM", 5, 0, "Available", 0, "",
             "1", "SHARED-SZ", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    result = validate_sales_order(request, inventory)
    r0, r1 = result["rows"]
    # First line fits (5 -> 2 remaining)
    assert r0["status"] == "matched"
    assert r0["stock_before_line"] == 5
    assert r0["stock_after_line"] == 2
    assert r0["stock_shortfall"] == 0
    assert r0["issues"] == []

    # Second line sees only 2 remaining units, needs 3 -> shortfall of 1
    assert r1["status"] == "matched"
    assert r1["stock_before_line"] == 2
    assert r1["stock_after_line"] == 0
    assert r1["stock_shortfall"] == 1
    assert result["backordered"] == 1
    assert any("remaining before line: 2, requested: 3, shortfall: 1" in i for i in r1["issues"])


def test_exclusion_requires_reason_leaves_audit_record_and_invalidates_on_changed_files():
    request = make_workbook({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "VALID_ITEM", 2, 1],
            ["SGPSL-261113-1", "SGPSL", "UNSTOCKED_VARIANT-IN", 2, 1],
        ]
    })
    inventory = make_workbook({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            ["VALID_ITEM", 5, 0, "Available", 0, "",
             "1", "VAL-SZ", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    initial = validate_sales_order(request, inventory)
    assert initial["unresolved"] == 1
    unstocked_key = initial["rows"][1]["row_key"]

    # Excluding without a reason must fail
    with pytest.raises(ValueError, match="Exclusion reason is required"):
        validate_sales_order(request, inventory, resolutions={
            "file_hashes": initial["file_hashes"],
            "decisions": {unstocked_key: {"action": "exclude", "reason": "   "}},
        })

    # Excluding with a valid reason succeeds and updates summaries
    resolutions = {
        "file_hashes": initial["file_hashes"],
        "decisions": {
            unstocked_key: {
                "action": "exclude",
                "reason": "False-positive non-AC variant with 0 inventory rows",
            }
        },
    }
    resolved = validate_sales_order(request, inventory, resolutions=resolutions)
    assert resolved["unresolved"] == 0
    assert resolved["excluded"] == 1
    assert resolved["included_ready"] == 1
    load_summary = resolved["summary_by_load"][0]
    assert load_summary["requested_qty"] == 4
    assert load_summary["included_qty"] == 2
    assert load_summary["excluded_qty"] == 2

    # Separate review report records the exclusion decision, reason, quantity summaries, and file hashes
    report_bytes = build_sales_order_review_report(
        request, inventory, resolutions=resolutions,
        request_filename="req.xlsx", inventory_filename="inv.xlsx"
    )
    report_wb = load_workbook(BytesIO(report_bytes), data_only=True)
    assert report_wb.sheetnames == ["Review Decisions", "Summary by Load ID", "Summary by Item", "Audit Metadata"]
    decisions_rows = list(report_wb["Review Decisions"].iter_rows(min_row=2, values_only=True))
    assert decisions_rows[1][13] == "excluded"
    assert decisions_rows[1][14] == "exclude"
    assert decisions_rows[1][15] == "False-positive non-AC variant with 0 inventory rows"
    report_wb.close()

    # Changing either input file invalidates the prior review decisions
    modified_request = make_workbook({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "VALID_ITEM", 3, 1],
            ["SGPSL-261113-1", "SGPSL", "UNSTOCKED_VARIANT-IN", 2, 1],
        ]
    })
    with pytest.raises(ValueError, match="Input 'request' has changed"):
        validate_sales_order(modified_request, inventory, resolutions=resolutions)
    with pytest.raises(ValueError, match="Input 'request' has changed"):
        build_sales_order_outbound(
            modified_request, inventory, date(2026, 11, 17), date(2025, 9, 17),
            47, "ROUTE PICK", route_override="KANDY", job_id_override="17248",
            resolutions=resolutions
        )


def test_resolution_invalidation_for_inventory_item_master_load_date_duplicates_and_cross_item_tuple():
    request = make_workbook({
        "Sheet1": [
            ["Location Code", "Approved Type", "Approved No", "Requested Location", "Item Code", "Approved Qty"],
            ["SGEPL", "MRNA", "SGEPL-MRNA-26-18813", "SGNTB", "ITEM_A", 1],
            ["SGEPL", "MRNA", "SGEPL-MRNA-26-18813", "SGNTB", "ITEM_B", 1],
        ],
        "Sheet2": [
            ["Requested Location", "Seq"],
            ["SGNTB", 12],
        ],
    })
    item_master = make_workbook({
        "ITEM_MASTER": [
            ["Warehouse ID", "Client Code", "Display Item Number", "Item Number", "UOM"],
            ["ESKD", "SGL", "ITEM_A", "SGL-ITEM_A", "NOS"],
            ["ESKD", "SGL", "ITEM_A-IN", "SGL-ITEM_A-IN", "NOS"],
            ["ESKD", "SGL", "ITEM_B", "SGL-ITEM_B", "NOS"],
        ],
        "IM": [["Item "], ["-IN"]],
    })
    inventory = make_workbook({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            # ITEM_A has two eligible normal tuples (SIZE-A1 and SIZE-A2)
            ["ITEM_A", 5, 0, "Available", 0, "",
             "1", "SIZE-A1", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
            ["ITEM_A", 5, 0, "Available", 0, "",
             "1", "SIZE-A2", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
            # ITEM_B has an identical attribute vector (1, SIZE-A1, NA, NA, GOD, NA...) to test cross-item tuple rejection
            ["ITEM_B", 5, 0, "Available", 0, "",
             "1", "SIZE-A1", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    initial = validate_sales_order(
        request, inventory, item_master_content=item_master, load_date=date(2026, 11, 13)
    )
    row_a = initial["rows"][0]
    row_a_in = initial["rows"][1]
    row_b = initial["rows"][2]
    assert row_a["item"] == "ITEM_A" and row_a["status"] == "ambiguous_attributes"
    assert row_a_in["item"] == "ITEM_A-IN" and row_a_in["status"] == "not_found"
    assert row_b["item"] == "ITEM_B" and row_b["status"] == "matched"

    tuple_a1 = row_a["candidates"][0]["tuple_key"]
    tuple_b1 = row_b["candidates"][0]["tuple_key"]

    # 1. Cross-item tuple substitution: trying to assign ITEM_B's tuple_key to ITEM_A must be rejected
    with pytest.raises(ValueError, match="invalid for the selected stock category"):
        validate_sales_order(
            request, inventory, item_master_content=item_master, load_date=date(2026, 11, 13),
            resolutions={
                "file_hashes": initial["file_hashes"],
                "decisions": {row_a["row_key"]: {"action": "select_tuple", "tuple_key": tuple_b1}},
            },
        )

    # 2. Unknown / stale row_key must be rejected
    with pytest.raises(ValueError, match="unknown or stale row_key"):
        validate_sales_order(
            request, inventory, item_master_content=item_master, load_date=date(2026, 11, 13),
            resolutions={
                "file_hashes": initial["file_hashes"],
                "decisions": {"Sheet1:999:NONEXISTENT": {"action": "exclude", "reason": "stale row"}},
            },
        )

    # 3. Duplicate row_key in JSON string payload must be rejected
    dup_json = (
        '{"file_hashes": ' + json.dumps(initial["file_hashes"]) + ', '
        '"decisions": {'
        f'"{row_a_in["row_key"]}": {{"action": "exclude", "reason": "first"}}, '
        f'"{row_a_in["row_key"]}": {{"action": "exclude", "reason": "second"}}'
        '}}'
    )
    with pytest.raises(ValueError, match="Duplicate key"):
        validate_sales_order(
            request, inventory, item_master_content=item_master, load_date=date(2026, 11, 13),
            resolutions=dup_json,
        )

    valid_resolutions = {
        "file_hashes": initial["file_hashes"],
        "decisions": {
            row_a["row_key"]: {"action": "select_tuple", "tuple_key": tuple_a1, "reason": "Use A1"},
            row_a_in["row_key"]: {"action": "exclude", "reason": "Unstocked variant"},
        },
    }
    resolved = validate_sales_order(
        request, inventory, item_master_content=item_master, load_date=date(2026, 11, 13),
        resolutions=valid_resolutions,
    )
    assert resolved["unresolved"] == 0

    # 4. Changing inventory file invalidates decisions
    modified_inventory = make_workbook({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            ["ITEM_A", 10, 0, "Available", 0, "",
             "1", "SIZE-A1", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })
    with pytest.raises(ValueError, match="Input 'inventory' has changed"):
        validate_sales_order(
            request, modified_inventory, item_master_content=item_master,
            load_date=date(2026, 11, 13), resolutions=valid_resolutions,
        )

    # 5. Changing item_master file invalidates decisions
    modified_item_master = make_workbook({
        "ITEM_MASTER": [
            ["Warehouse ID", "Client Code", "Display Item Number", "Item Number", "UOM"],
            ["ESKD", "SGL", "ITEM_A", "SGL-ITEM_A", "NOS"],
            ["ESKD", "SGL", "ITEM_B", "SGL-ITEM_B", "NOS"],
        ],
        "IM": [["Item "], ["-IN"]],
    })
    with pytest.raises(ValueError, match="Input 'item_master' has changed"):
        validate_sales_order(
            request, inventory, item_master_content=modified_item_master,
            load_date=date(2026, 11, 13), resolutions=valid_resolutions,
        )

    # 6. Changing load_date or expand_variants invalidates decisions
    with pytest.raises(ValueError, match="Input 'load_date' has changed"):
        validate_sales_order(
            request, inventory, item_master_content=item_master,
            load_date=date(2026, 11, 14), resolutions=valid_resolutions,
        )
    with pytest.raises(ValueError, match="Input 'expand_variants' has changed"):
        validate_sales_order(
            request, inventory, item_master_content=item_master,
            load_date=date(2026, 11, 13), expand_variants=False, resolutions=valid_resolutions,
        )


def test_real_sales_order_sample_reconciliation_with_operator_resolutions():
    so_root = Path(__file__).resolve().parents[1] / "SGL -SALES ORDER"
    bc_root = Path(__file__).resolve().parents[1] / "SGL -BARCODE"

    step1_bytes = (so_root / "CUSTOMER REQ - 1st.xlsx").read_bytes()
    step3_bytes = (so_root / "SGL_PICK_CREATION_V.0.1 - 3rd step.xlsm").read_bytes()
    step4_bytes = (so_root / "20261112 - 4th step.xlsx").read_bytes()
    inv_bytes = (bc_root / "Inventory_Report 3rd.xlsx").read_bytes()

    # 1. Initial validation of raw Step 1 request + Step 3 ITEM_MASTER + Inventory Report
    res1 = validate_sales_order(
        step1_bytes, inv_bytes, item_master_content=step3_bytes,
        load_date=date(2026, 11, 13), request_filename="CUSTOMER REQ - 1st.xlsx"
    )
    assert res1["request_rows"] == 116
    assert res1["matched"] == 108
    assert res1["unresolved"] == 8

    # Verify the 8 unresolved rows in Step 1->3: 7 #N/A rows + 1 ambiguous_attributes row (SGLAFRYID3401A)
    unresolved = [(r["row_key"], r["load_id"], r["item"], r["status"], r["is_variant"], r["parent_row"])
                  for r in res1["rows"] if not r["ready"]]
    assert [(u[1], u[2], u[3], u[4], u[5]) for u in unresolved] == [
        ("SGPSL-261113-1", "PNCKRCSRG28-IN", "not_found", True, 12),
        ("SGGMO-261113-4", "PNCKRCSRG28-IN", "not_found", True, 39),
        ("SGKND-261113-5", "PNCKRCSRG28-IN", "not_found", True, 41),
        ("SGKND-261113-5", "SGLAFRYID3401A", "ambiguous_attributes", False, None),
        ("SGDGN-261113-6", "PNCKRCSR3NAPNK", "no_normal_stock", False, None),
        ("SGDGN-261113-6", "PNCKRCSR3NAPNK-IN", "not_found", True, 44),
        ("SGKT3-261113-8", "PNCKRCSRG28-IN", "not_found", True, 74),
        ("SGVND-261113-13", "PNCKRCSRG28-IN", "not_found", True, 98),
    ]

    # 2. Build operator resolutions for the 4th step workbook:
    #    - Exclude the 7 #N/A rows (6 unstocked rice cooker -IN variants + 1 ONLINE-only PNCKRCSR3NAPNK)
    #    - Select the 'ID3401A' normal attribute tuple for SGLAFRYID3401A
    res4_initial = validate_sales_order(
        step4_bytes, inv_bytes, item_master_content=step3_bytes,
        request_filename="20261112 - 4th step.xlsx"
    )
    decisions = {}
    for r in res4_initial["rows"]:
        if r["status"] in {"not_found", "no_normal_stock"}:
            decisions[r["row_key"]] = {
                "action": "exclude",
                "reason": f"Excluded per 4th step #N/A ({r['status']})",
            }
        elif r["status"] == "ambiguous_attributes" and r["item"] == "SGLAFRYID3401A":
            id3401a_cand = next(c for c in r["candidates"] if c["attributes"][1] == "ID3401A")
            decisions[r["row_key"]] = {
                "action": "select_tuple",
                "tuple_key": id3401a_cand["tuple_key"],
                "reason": "Select standard ID3401A size tuple over mis-tagged 32TF7ASN row",
            }

    resolutions_payload = json.dumps({
        "file_hashes": res4_initial["file_hashes"],
        "decisions": decisions,
    })

    res4_resolved = validate_sales_order(
        step4_bytes, inv_bytes, item_master_content=step3_bytes,
        resolutions=resolutions_payload, request_filename="20261112 - 4th step.xlsx"
    )
    assert res4_resolved["unresolved"] == 0
    assert res4_resolved["excluded"] == 7
    assert res4_resolved["included_ready"] == 109

    # 3. Export middleware OutBound MASTER + OutBound Detail and compare cell-by-cell with 5th step sample
    out_bytes = build_sales_order_outbound(
        step4_bytes, inv_bytes,
        delivery_date=date(2026, 11, 17), arrival_date=date(2025, 9, 17),
        week=47, pick_label="ROUTE PICK",
        item_master_content=step3_bytes,
        resolutions=resolutions_payload,
        request_filename="20261112 - 4th step.xlsx",
    )
    actual = load_workbook(BytesIO(out_bytes), read_only=True, data_only=True)
    expected = load_workbook(so_root / "SGL SO Pick - JOB ID -17248 5th step.xlsx", read_only=True, data_only=True)

    assert actual.sheetnames == ["OutBound MASTER", "OutBound Detail"]
    actual_master = list(actual["OutBound MASTER"].values)
    expected_master = list(expected["OutBound MASTER"].iter_rows(max_row=len(actual_master), values_only=True))
    assert actual_master[0] == expected_master[0]
    for got, wanted in zip(actual_master[1:], expected_master[1:], strict=True):
        for idx, (g_val, w_val) in enumerate(zip(got, wanted), 1):
            if idx == 43:  # SHIP_TO_ZIP: 17248 from 4th step vs 17247 in 5th step sample
                assert str(g_val) == "17248"
                assert str(w_val) == "17247"
            elif idx == 24:  # ARRIVE_DATE
                assert str(g_val)[:10] == str(w_val)[:10]
            else:
                assert (str(g_val) if g_val is not None else None) == (str(w_val) if w_val is not None else None)

    actual_detail = list(actual["OutBound Detail"].values)
    expected_detail = list(expected["OutBound Detail"].iter_rows(max_row=len(actual_detail), values_only=True))
    assert len(actual_detail) == 110  # 1 header + 109 rows
    for got, wanted in zip(actual_detail[1:], expected_detail[1:], strict=True):
        for idx, (g_val, w_val) in enumerate(zip(got, wanted), 1):
            if idx == 10:  # LINE_NUMBER: sequential 1..109 vs sample 1..116 with 7 deleted-row gaps
                continue
            assert (str(g_val) if g_val is not None else None) == (str(w_val) if w_val is not None else None)

    actual.close()
    expected.close()
