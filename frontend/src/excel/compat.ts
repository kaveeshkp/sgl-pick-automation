import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import type { Input } from "./io.ts";
// ExcelJS 4 emits editAs on oneCellAnchor, although OOXML permits it only on
// twoCellAnchor. Strict readers discard the complete drawing on that attribute.
export function validDrawingAnchors(input: ArrayBuffer): ArrayBuffer {
  const files = unzipSync(new Uint8Array(input));
  let changed = false;
  for (const [name, data] of Object.entries(files)) {
    if (!/^xl\/drawings\/drawing\d+\.xml$/.test(name)) continue;
    const xml = strFromU8(data);
    const corrected = xml.replace(/(<xdr:oneCellAnchor\b[^>]*?)\seditAs="[^"]*"/g, '$1');
    if (corrected !== xml) { files[name] = strToU8(corrected); changed = true; }
  }
  return changed ? zipSync(files).slice().buffer as ArrayBuffer : input;
}
// ExcelJS expects explicit xdr prefixes; openpyxl uses the equivalent default namespace.
// Normalize names only, retaining media and relationships byte-for-byte.
export function drawingCompatibility(input: Input): Uint8Array {
  const source = new Uint8Array(input),
    files = unzipSync(source);
  let changed = false;
  for (const [name, data] of Object.entries(files)) {
    if (!/^xl\/drawings\/drawing\d+\.xml$/.test(name)) continue;
    let xml = strFromU8(data);
    if (
      !/<wsDr\b[^>]*xmlns="http:\/\/schemas.openxmlformats.org\/drawingml\/2006\/spreadsheetDrawing"/.test(
        xml,
      )
    )
      continue;
    if ((xml.match(/\sxmlns="/g) || []).length !== 1)
      throw Error(
        "This drawing uses unsupported nested namespaces. Use an outbound file containing only order data.",
      );
    xml = xml
      .replace(
        'xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"',
        'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"',
      )
      .replace(/<(\/?)([A-Za-z][\w-]*)(?=[\s/>])/g, "<$1xdr:$2");
    files[name] = strToU8(xml);
    changed = true;
  }
  return changed ? zipSync(files) : source;
}
