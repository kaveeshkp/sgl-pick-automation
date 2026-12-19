import {sheetRecords, text, whole} from "./io.ts";
import type {Input, Data} from "./io.ts";

type PalletGroup = {attributes: Set<string>; pallets: Map<string,number>; used: Map<string,number>};
export function monthEndPallets(input: Input) {
  const groups = new Map<string,PalletGroup>();
  for (const r of sheetRecords(input,"OutBound Detail")) {
    const key=JSON.stringify([text(r.DISPLAY_ORDER_NMBER),text(r.DISPLAY_ITEM_NUMBER)]);
    if (!groups.has(key)) groups.set(key,{attributes:new Set(),pallets:new Map(),used:new Map()});
    const group=groups.get(key)!,pallet=text(r.CUST_PART) || text(r.Pallet);
    group.attributes.add(JSON.stringify(Array.from({length:11},(_,i)=>text(r[`GEN_ATTRIBUTE_VALUE${i+1}`]))));
    if (pallet) group.pallets.set(pallet,(group.pallets.get(pallet)||0)+whole(r.QTY));
  }
  return groups;
}
// Shared by Month End/Barcode allocation review and export. Different source attributes require
// an actual HU/pallet match, rather than assigning allocation to a first tuple.
export function checkMonthEndHU(groups: ReturnType<typeof monthEndPallets>, key:string, r:Data, qty:number) {
  if (!qty) return "";
  const group=groups.get(key);
  if (!group) return "";
  const hu=text(r["hu id"]);
  if (!hu) return group.attributes.size>1 ? "Multiple inventory attribute groups require allocation HU ID to match the requested pallet." : "";
  if (!group.pallets.has(hu)) return `Allocation HU ${hu} is not a requested pallet for this load/item.`;
  const next=(group.used.get(hu)||0)+qty;
  if (next>group.pallets.get(hu)!) return `Allocation exceeds requested quantity for pallet ${hu}.`;
  group.used.set(hu,next);
  return "";
}
