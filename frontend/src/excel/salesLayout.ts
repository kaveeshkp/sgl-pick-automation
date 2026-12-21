import type ExcelJS from "exceljs";

// Column widths in Excel character units. No source workbook or job values are embedded.
const widths: Record<string, number[]> = {
  "OutBound MASTER": [
    58.140625, 41.5703125, 54.7109375, 47.28515625, 22.140625, 36.140625, 41.5703125, 58.42578125,
    56.140625, 35.0, 43.5703125, 56.140625, 35.0, 26.140625, 29.85546875, 35.5703125,
    52.140625, 36.140625, 26.7109375, 38.7109375, 40.7109375, 21.0, 35.28515625, 35.0,
    41.28515625, 41.0, 24.42578125, 38.7109375, 33.85546875, 33.28515625, 28.140625, 35.85546875,
    49.28515625, 33.28515625, 38.140625, 38.42578125, 37.85546875, 40.42578125, 40.42578125, 40.42578125,
    35.85546875, 39.0, 33.28515625, 58.42578125, 57.85546875, 41.0, 37.5703125, 37.0,
    39.5703125, 39.5703125, 39.5703125, 35.0, 38.140625, 32.42578125, 57.5703125, 57.0,
    40.140625, 40.140625, 42.42578125, 42.42578125, 42.42578125, 37.85546875, 41.28515625, 35.5703125,
    60.7109375, 60.140625, 43.0, 52.140625, 51.5703125, 54.140625, 54.140625, 54.140625,
    49.5703125, 52.7109375, 47.0, 72.140625, 71.5703125, 54.7109375, 38.7109375, 28.7109375,
    51.5703125, 49.85546875, 45.85546875, 59.0, 55.0, 36.140625, 39.5703125, 26.140625,
    47.85546875, 47.85546875, 55.28515625, 55.0, 29.85546875, 38.42578125, 34.140625, 43.0,
    61.5703125, 62.7109375, 39.5703125, 49.28515625, 45.28515625,
  ],
  "OutBound Detail": [
    22.42578125, 24.140625, 15.5703125, 22.140625, 18.140625, 6.42578125, 12.85546875, 15.85546875,
    26.5703125, 13.140625, 9.85546875, 29.28515625, 12.85546875, 7.5703125, 12.85546875, 8.85546875,
    12.140625, 12.85546875, 17.85546875, 18.42578125, 14.5703125, 11.0, 10.140625, 12.140625,
    14.140625, 13.140625, 24.5703125, 22.140625, 22.85546875, 22.85546875, 22.85546875, 22.85546875,
    22.85546875, 22.85546875, 22.85546875, 22.85546875, 23.42578125, 22.85546875, 16.5703125,
  ],
  "Outlets": [
    11.0, 17.85546875, 8.43, 8.43, 8.43, 8.43, 19.85546875, 8.43,
  ],
  "Sheet1": [
    29.0, 30.42578125, 29.140625, 29.28515625, 11.7109375, 8.43, 8.43, 27.0,
    23.42578125, 8.43, 27.0, 30.85546875, 11.85546875, 8.43, 24.5703125, 19.5703125,
    8.43, 24.5703125, 19.5703125,
  ],
  "Sticker": [
    21.140625, 17.0, 5.5703125, 8.43, 8.43, 8.43, 8.43, 8.43,
  ],
  "Summary": [
    34.42578125, 45.42578125, 45.42578125, 45.42578125, 30.140625, 45.42578125, 27.85546875, 32.140625,
    8.43, 19.0,
  ],
};
const thin = { style: "thin" as const };
const grid = { top: thin, left: thin, right: thin, bottom: thin };
const center = { horizontal: "center", vertical: "middle" } as const;
const green = "92D050";
const highlight = (rgb: string): ExcelJS.Fill => ({
  type: "pattern", pattern: "solid", fgColor: { argb: "FF" + rgb },
});

export function formatSalesSheet(sheet: ExcelJS.Worksheet) {
  const master = sheet.name === "OutBound MASTER";
  const detail = sheet.name === "OutBound Detail";
  const summary = sheet.name === "Summary";
  const sticker = sheet.name === "Sticker";
  const grouped = sheet.name === "Sheet1";
  const height = master ? 23.25 : detail ? 15 : 12.75;
  const zoomScale = master ? 50 : detail ? 87 : summary ? 80 : 100;
  sheet.properties.defaultRowHeight = height;
  sheet.views = [{ state: "normal", zoomScale }];
  widths[sheet.name].forEach((width, i) => { sheet.getColumn(i + 1).width = width; });
  sheet.pageSetup = {
    orientation: master || detail ? "landscape" : "portrait",
    paperSize: 9, fitToPage: master, fitToWidth: 1, fitToHeight: master ? 0 : 1,
    margins: { left: .7, right: .7, top: .75, bottom: .75, header: .3, footer: .3 },
  };
  if (detail) sheet.pageSetup.printArea = "I1:X" + sheet.rowCount;
  if (master || detail || sticker) {
    sheet.autoFilter = {
      from: { row: 1, column: detail && sheet.columnCount >= 12 ? 12 : 1 },
      to: { row: sheet.rowCount, column: sheet.columnCount },
    };
  }
  sheet.eachRow((row, r) => {
    const header = r === 1;
    row.height = grouped ? 15 : detail && header ? 12.75 :
      summary && !header ? (r === 2 ? 66 : 60) : height;
    const count = summary ? 10 : grouped ? 5 : row.cellCount;
    for (let i = 1; i <= count; i++) {
      const cell = row.getCell(i);
      const label = sheet.getRow(1).getCell(i).text;
      if (!header && (master || detail) && cell.value == null) continue;
      if (master) {
        cell.font = {name: header ? "Arial" : "Calibri", size: 18};
        cell.alignment = {horizontal: header ? "center" : "left"};
        if (header) {
          cell.border = i >= 4 && i <= 30 ? grid : {top:thin,left:thin,right:thin};
          cell.fill = highlight(i === 9 ? "DBDBDB" : [37,38,39,40,41,43].includes(i) ? green : "8FAADC");
        } else {
          if (["DISPLAY_ORDER_NUMBER","STORE_ORDER_NUMBER","CUSTOMER_PO_NUMBER","LOAD_ID"].includes(label))
            cell.fill = highlight("FFD966");
          if (i === 24 || i === 37 || cell.value instanceof Date) cell.numFmt = "mm-dd-yy";
        }
      } else if (detail) {
        cell.font = {name:"Calibri",size:header ? 8 : 11};
        cell.border = grid;
        cell.alignment = header || [9,10,16].includes(i) ? center : {horizontal:"left",vertical:"middle"};
        if (header) cell.fill = highlight(green);
        else if (label === "QTY") cell.fill = highlight("FFFF00");
      } else {
        cell.font = {name:"Arial",size:summary && !header ? 16 : 10,bold:header && (summary || sticker)};
        cell.alignment = summary ? center : grouped ? {horizontal:"center",vertical:"top"} : {vertical:"top"};
        if (summary || grouped) cell.border = grid;
        if (sticker && i === 3 && !header) cell.numFmt = "@";
        if (summary && !header && i === 10 && cell.text.length > 12) {
          cell.alignment = {...center,wrapText:true};
          row.height = Math.max(row.height, Math.ceil(cell.text.length / 11) * 21);
        }
      }
    }
  });
}

// Excel drawing offsets are EMUs. Keep each QR inside its own data row.
export function salesQR(column: number, row: number) {
  const nativeColOff = column === 3 ? 1260475 : column === 5 ? 750888 : 674688;
  return {
    tl: { col: column - 1, row: row - 1, nativeCol: column - 1, nativeRow: row - 1,
      nativeColOff, nativeRowOff: 127000 },
    ext: { width: 508000 / 9525, height: 508000 / 9525 },
  };
}
