import type ExcelJS from "exceljs";
import layouts from "./serialLayouts.json" with {type:"json"};

type SerialFlow = keyof typeof layouts;

export function formatSerialSheet(sheet: ExcelJS.Worksheet, flow: SerialFlow) {
  const layout = layouts[flow][sheet.name as keyof typeof layouts.barcode];
  sheet.views = [{state:"normal", zoomScale:layout.zoom}];
  sheet.pageSetup = {
    orientation:layout.orientation as "landscape" | "portrait",
    paperSize:9,
    margins:{left:.7,right:.7,top:.75,bottom:.75,header:.3,footer:.3},
  };
  if (layout.filter) sheet.autoFilter = layout.filter.replace(/1$/, String(sheet.rowCount));
  layout.widths.forEach((width, index) => { sheet.getColumn(index+1).width = width; });
  sheet.eachRow((row, number) => {
    row.height = layout.heights[Math.min(number-1,2)];
    const styles = number === 1 ? layout.header : layout.body;
    styles.forEach((id, index) => {
      const cell = row.getCell(index+1);
      cell.style = {...layout.styles[id]} as Partial<ExcelJS.Style>;
      if (cell.value instanceof Date && !cell.numFmt) cell.numFmt = "mm-dd-yy";
      if (sheet.name === "Summary" && index === 9 && cell.text.length > 12) {
        cell.alignment = {...cell.alignment,wrapText:true};
        row.height = Math.max(row.height,Math.ceil(cell.text.length/11)*18);
      }
    });
  });
}
