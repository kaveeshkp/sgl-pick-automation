import { validateSales } from "./validate.ts";
import { matchSerials } from "./serial.ts";
import { outbound, reviewReport } from "./export.ts";
import { metadata, reviewAllocation } from "./allocation.ts";
import { finalPick } from "./final.ts";
import { previewColumns, fail, isISODate } from "./io.ts";
import type { Data, Input } from "./io.ts";
export type EnginePayload = {
  path: string;
  options: Data;
  files: Record<string, { name: string; bytes?: Input }>;
};
export async function dispatch(payload: EnginePayload): Promise<any> {
  const { path, options: initial, files } = payload,
    options = { ...initial };
  const file = (role: string, optional = false): Input | undefined => {
    const value = files[role]?.bytes;
    if (!value && !optional) fail(`Add the ${role} workbook first.`);
    return value;
  };
  const flow = path.split("/").at(-1)!;
  options.request_filename = files.request?.name || "request.xlsx";
  options.inventory_filename = files.inventory?.name || "inventory.xlsx";
  options.item_master_filename = files.item_master?.name || "";
  for (const key of ["load_date", "arrival_date_override"])
    if (options[key] && !isISODate(options[key]))
      fail("Enter a valid " + key.replaceAll("_", " ") + ".");
  if (
    path.startsWith("/api/validate/") &&
    ["sales_order", "barcode", "month_end"].includes(flow)
  )
    return flow === "sales_order"
      ? validateSales(
          file("request")!,
          file("inventory")!,
          file("item_master", true),
          options,
        )
      : matchSerials(file("request")!, file("inventory")!, flow, options);
  if (
    path.startsWith("/api/export/") &&
    ["sales_order", "barcode", "month_end"].includes(flow)
  ) {
    if (
      !Number.isInteger(Number(options.week)) ||
      Number(options.week) < 1 ||
      Number(options.week) > 53 ||
      !String(options.pick_label || "").trim() ||
      String(options.pick_label).length > 100
    )
      fail("Enter a valid week and pick label.");
    for (const key of ["delivery_date", "arrival_date"])
      if (!isISODate(options[key]))
        fail("Enter valid delivery and arrival dates.");
    return outbound(
      file("request")!,
      file("inventory")!,
      file("item_master", true),
      flow,
      options,
    );
  }
  if (path === "/api/review-report/sales_order")
    return reviewReport(
      file("request")!,
      file("inventory")!,
      file("item_master", true),
      options,
    );
  if (path === "/api/request-columns/preview")
    return previewColumns(
      file("request")!,
      options.sheet_name || "",
      Number(options.header_row ?? 1),
    );
  if (path === "/api/outbound-metadata") return metadata(file("outbound")!);
  if (path === "/api/allocation-review")
    return reviewAllocation(file("outbound")!, file("allocation")!, options);
  if (["/api/final-pick/sales_order", "/api/final-pick/barcode", "/api/final-pick/month_end"].includes(path))
    return finalPick(file("outbound")!, file("allocation")!, {...options, pick_flow: flow});
  fail("Unsupported browser Excel operation.");
}
