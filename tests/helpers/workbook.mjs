import assert from "node:assert/strict";
import ExcelJS from "../../frontend/node_modules/exceljs/excel.js";
import png from "../../frontend/node_modules/pngjs/lib/png.js";
import jsQR from "../../frontend/node_modules/jsqr/dist/jsQR.js";
import { drawingCompatibility } from "../../frontend/src/excel/compat.ts";
function normalize(value) {
  if (value instanceof Date) return value.toISOString().replace(".000Z", "Z");
  if (value && typeof value === "object" && "formula" in value)
    return { formula: value.formula };
  return value === "" || value === undefined ? null : value;
}
export async function inspect(input) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(drawingCompatibility(input));
  const result = [];
  for (const sheet of wb.worksheets) {
    const values = [];
    sheet.eachRow((row, n) => {
      values[n - 1] = Array.from({ length: sheet.columnCount }, (_, i) =>
        normalize(row.getCell(i + 1).value),
      );
    });
    // Ignore trailing fully empty rows/columns while preserving leading-zero strings and formulas.
    while (values.length && !values.at(-1)?.some((v) => v !== null))
      values.pop();
    let cols = 0;
    for (const row of values)
      row?.forEach((v, i) => {
        if (v !== null) cols = Math.max(cols, i + 1);
      });
    const images = sheet.getImages().map((image) => {
      const bytes = wb.getImage(Number(image.imageId)).buffer;
      const decoded = png.PNG.sync.read(Buffer.from(bytes));
      const qr = jsQR(
        new Uint8ClampedArray(decoded.data),
        decoded.width,
        decoded.height,
      );
      assert.ok(qr, "QR must decode");
      return {
        row: image.range.tl.nativeRow,
        col: image.range.tl.nativeCol,
        data: qr.data,
      };
    });
    result.push({
      name: sheet.name,
      values: values.map((row) => row?.slice(0, cols)),
      images,
    });
  }
  return result;
}
