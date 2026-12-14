import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { dispatch } from "../frontend/src/excel/engine.ts";
import { inspect } from "./helpers/workbook.mjs";
const contract = JSON.parse(
  await readFile(
    new URL("./fixtures/excel-contract.json", import.meta.url),
    "utf8",
  ),
);
const RealDate = Date;
// Freeze only the "today" used by metadata warnings. Workbook dates remain unchanged.
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [contract.today + "T00:00:00Z"]));
  }
  static now() {
    return new RealDate(contract.today + "T00:00:00Z").getTime();
  }
};
const files = new Map(
  Object.entries(contract.files).map(([id, value]) => [
    id,
    new Uint8Array(Buffer.from(value, "base64")).buffer,
  ]),
);
test("invalid calendar dates cannot silently produce Load IDs or corrected arrival dates", async () => {
  for (const key of ["load_date", "arrival_date_override"])
    for (const value of ["2026-02-30", "2026-99-01", "0000-01-01"]) {
      await assert.rejects(
        dispatch({
          path: "/api/validate/sales_order",
          files: {},
          options: { [key]: value },
        }),
        /valid .*date/,
      );
    }
  const first = contract.cases[0].files.request;
  await assert.rejects(
    dispatch({
      path: "/api/request-columns/preview",
      options: { header_row: 0 },
      files: { request: { name: first.name, bytes: files.get(first.id) } },
    }),
    /between 1 and 20/,
  );
});
for (const [index, item] of contract.cases.entries())
  test(`legacy contract ${index + 1}: ${item.path}${item.error ? " rejects invalid input" : ""}`, async () => {
    const input = {
      path: item.path,
      options: item.options,
      files: Object.fromEntries(
        Object.entries(item.files).map(([role, file]) => [
          role,
          { name: file.name, bytes: files.get(file.id) },
        ]),
      ),
    };
    if (item.error) {
      await assert.rejects(dispatch(input));
      return;
    }
    const result = await dispatch(input);
    if (item.workbook) assert.deepEqual(await inspect(result), item.workbook);
    else assert.deepEqual(result, item.expected);
  });


test("barcode allocation produces QR Summary without route stickers or outlet sequence", async () => {
  const sample = contract.cases.find(c => c.path === "/api/final-pick/sales_order" && c.workbook);
  assert.ok(sample, "Final pick fixture is required");
  const result = await dispatch({
    path: "/api/final-pick/barcode",
    options: {...sample.options, outlet_sequence: "", route_code: ""},
    files: Object.fromEntries(Object.entries(sample.files).map(([role, file]) =>
      [role, {name: file.name, bytes: files.get(file.id)}])),
  });
  const workbook = await inspect(result);
  assert.equal(workbook.some(s => s.name === "Sticker"), false);
  assert.deepEqual(workbook.find(s => s.name === "Summary"), sample.workbook.find(s => s.name === "Summary"));
  assert.ok(workbook.find(s => s.name === "Summary").images.length > 0);
  assert.ok(workbook.some(s => s.name === "Allocation Data"));
});
