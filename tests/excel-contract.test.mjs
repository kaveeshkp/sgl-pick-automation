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

test("Month End prepares raw location loads, audits exclusions and reconciles QR without stickers", async () => {
  const {default: ExcelJS} = await import('../frontend/node_modules/exceljs/excel.js');
  const make = async (headers, rows) => {
    const wb = new ExcelJS.Workbook(); const sheet = wb.addWorksheet('Request');
    sheet.addRow(headers); sheet.addRows(rows);
    return new Uint8Array(await wb.xlsx.writeBuffer());
  };
  const request = {name:'request.xlsx',bytes:await make(
    ['Item Code','Item Qty','Serial1','DE LOCATION','ROUTE','ROUTE SEQ'],
    [['ITEM',1,'00123','PANADURA','COLOMBO',1],['ITEM',1,'124','PANADURA','COLOMBO',1],['ITEM',1,'MISSING','MORATUWA','COLOMBO',2]])};
  const inventory = {name:'inventory.xlsx',bytes:await make(
    ['Supplier Hu','Pallet','Display Item Number','Actual Qty','Unavailable Qty','Status','Color','Size','Style','Supplier','Plant','Client So','Client So Line','Po Cust Dec','Customer Ref Number','Item Id','Invoice Number 1'],
    [['00123','PALLET-A','ITEM',1,0,'Available',1,'MODEL','NA','NA','GOD','ONLINE','NA','NA','NA','NA','NA'],['124','PALLET-B','ITEM',1,0,'Available',1,'MODEL','NA','NA','GOD','ONLINE','NA','NA','NA','NA','NA']])};
  const options = {month_end_workflow:'true',month_end_job_id:'16973',load_date:'2026-11-01',delivery_date:'2026-10-31',arrival_date:'2026-11-01',week:'44',pick_label:'MONTH END'};
  const validate = opts => dispatch({path:'/api/validate/month_end',files:{request,inventory},options:opts});
  const review = await validate(options);
  assert.equal(review.request_rows,3);assert.equal(review.included_ready,2);assert.equal(review.unresolved,1);
  assert.equal(review.rows[0].load_id,'PANA-261101-1');assert.equal(review.rows[2].load_id,'MORA-261101-2');
  const noDate = await validate({...options,load_date:''});
  assert.equal(noDate.included_ready,0);
  const numericRequest = {name:'zeros.xlsx',bytes:await make(['Item Code','Item Qty','Serial1','DE LOCATION','ROUTE SEQ'],[['ITEM',1,'123','PANADURA',1],['ITEM',1,'00123','PANADURA',1]])};
  const numericReview = await dispatch({path:'/api/validate/month_end',files:{request:numericRequest,inventory},options:{...options,confirm_leading_zeros:'true'}});
  assert.equal(numericReview.unresolved,2);
  const numericAccepted = await dispatch({path:'/api/validate/month_end',files:{request:numericRequest,inventory},options:{...options,confirm_leading_zeros:'true',serial_exclusions:{[numericReview.rows[1].row_key]:'Duplicate serial removed'}}});
  assert.equal(numericAccepted.unresolved,0);assert.equal(numericAccepted.included_ready,1);
  const prepared = {name:'prepared.xlsx',bytes:await make(['Item Code','Req Qty','SERIAL','Approved No','Job Id'],[['ITEM',1,'00123','KEEP-261001-7','16973']])};
  const preparedReview = await dispatch({path:'/api/validate/month_end',files:{request:prepared,inventory},options});
  assert.equal(preparedReview.rows[0].load_id,'KEEP-261001-7');
  await assert.rejects(dispatch({path:'/api/export/month_end',files:{request,inventory},options}),/Resolve all serial/);
  await assert.rejects(validate({...options,serial_exclusions:{[review.rows[2].row_key]:''}}),/needs a reason/);
  await assert.rejects(validate({...options,serial_exclusions:{stale:'Not in new request'}}),/does not belong/);
  const accepted = {...options,serial_exclusions:{[review.rows[2].row_key]:'Customer approved removal: serial not in inventory'}};
  const ready = await validate(accepted);
  assert.equal(ready.excluded,1);assert.equal(ready.unresolved,0);assert.equal(ready.included_ready,2);
  const outbound = {name:'outbound.xlsx',bytes:await dispatch({path:'/api/export/month_end',files:{request,inventory},options:accepted})};
  const exported = await inspect(outbound.bytes);
  const detail = exported.find(s=>s.name==='OutBound Detail').values;
  assert.equal(detail[0][13],'Pallet');assert.deepEqual(detail.slice(1).map(r=>r[13]),['PALLET-A','PALLET-B']);
  assert.equal(exported.find(s=>s.name==='Excluded Rows').values.length,2);
  const master = exported.find(s=>s.name==='OutBound MASTER').values;
  for(const h of ['DISPLAY_ORDER_NUMBER','STORE_ORDER_NUMBER','CUSTOMER_PO_NUMBER','LOAD_ID']) assert.equal(master[1][master[0].indexOf(h)],'PANA-261101-1');
  const allocationFile = async load => ({name:'allocation.xlsx',bytes:await make(['Load ID','Item Number','Quantity','Pick Location','Pick ID'],[[load,'ITEM',2,'BIN-A','PICK-1']])});
  const wrong = await allocationFile('OTHER-JOB');
  const wrongReview = await dispatch({path:'/api/allocation-review',files:{outbound,allocation:wrong},options:{pick_flow:'month_end'}});
  assert.ok(wrongReview.issues.some(i=>i.code==='wrong_report' && i.level==='blocking'));
  await assert.rejects(dispatch({path:'/api/final-pick/month_end',files:{outbound,allocation:wrong},options:{report_complete:'true'}}),/none of the Month End Load IDs/);
  const allocation = await allocationFile('PANA-261101-1');
  const final = await inspect(await dispatch({path:'/api/final-pick/month_end',files:{outbound,allocation},options:{report_complete:'true'}}));
  assert.equal(final.some(s=>s.name==='Sticker'),false);
  const summary = final.find(s=>s.name==='Summary');
  assert.deepEqual(summary.values[1].slice(7,10),[2,2,'BIN-A(2)']);assert.equal(summary.images.length,3);
  assert.ok(final.some(s=>s.name==='Excluded Rows'));
});
