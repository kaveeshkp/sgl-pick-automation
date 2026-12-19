# File checks and issues reports

Adding or replacing a request, inventory, Item Master or allocation workbook starts a browser-worker format check. It checks the expected columns and nonempty data rows with the existing workbook parsers, including serial aliases, Sales Order column mappings and the explicit Month End first-table option. The result is advisory: full matching, quantities, metadata and allocation checks remain authoritative. A valid column layout cannot establish that inventory is current or a report is complete.

The item-review and allocation screens include **Issues and next steps**. Filter fix-required items, warnings or exclusions. Each entry includes its source reference, reason and suggested action. The panel shows up to 100 entries; **Download Issues Excel** exports every current issue, including exclusions and their recorded reasons. Allocation issues use the existing check codes for wrong reports, duplicates, quantities, pallets, missing fields and shortages. Exporting this report does not resolve issues or bypass export guards.

All processing stays in the browser. The report contains customer identifiers from the current job, so share it through the company's approved process. No messages are sent automatically. Report cell values are plain text, including serials with leading zeroes and strings starting with `=`.

Run `npm --prefix frontend test` for content checks and workbook export verification. The Operations browser acceptance suite also verifies the Issues panel, downloaded serial value and wrong Month End allocation guidance using synthetic reports.
