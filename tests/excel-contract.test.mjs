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
    if (item.workbook && item.path === "/api/final-pick/sales_order") {
      const actual = await inspect(result);
      const expected = structuredClone(item.workbook);
      const [master, detail, grouped, summary, sticker, audit] = expected;
      const [headers, ...rows] = master.values;
      const pairs = rows.map(row => ["SHIP_TO_ADDR3","SHIP_TO_CITY"].map(key => row[headers.indexOf(key)] || null));
      const outlets = {name:"Outlets",values:[["Route","Requested Location"],...pairs],images:[]};
      grouped.values.push(["Grand Total",null,null,null,{formula:`SUM(E2:E${grouped.values.length})`}]);
      summary.values[0][4] = "Pick ID QR";
      assert.deepEqual(actual,[master,detail,outlets,grouped,sticker,summary,audit]);
    } else if (item.workbook) assert.deepEqual(await inspect(result), item.workbook);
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
  const expectedSummary = structuredClone(sample.workbook.find(s => s.name === "Summary"));
  expectedSummary.values[0][4] = "Pick ID QR";
  assert.deepEqual(workbook.find(s => s.name === "Summary"), expectedSummary);
  assert.deepEqual(workbook.slice(0,5).map(s => s.name), ["OutBound MASTER","OutBound Detail","Sheet1","Outlets","Summary"]);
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
  const qtyMissing = {name:'no-qty.xlsx',bytes:await make(
    ['Item Code','Serial1','DE LOCATION','ROUTE SEQ'],[['ITEM','00123','PANADURA',1]])};
  const withoutQty = await dispatch({path:'/api/validate/month_end',files:{request:qtyMissing,inventory},options});
  assert.equal(withoutQty.included_ready,1);
  assert.equal(withoutQty.rows[0].qty,'1');
  const qtyBlank = {name:'blank-qty.xlsx',bytes:await make(
    ['Item Code','Requested Quantity','Serial1','DE LOCATION','ROUTE SEQ'],[['ITEM',null,'00123','PANADURA',1]])};
  const withBlankQty = await dispatch({path:'/api/validate/month_end',files:{request:qtyBlank,inventory},options});
  assert.equal(withBlankQty.included_ready,0);
  assert.equal(withBlankQty.unresolved,1);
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

test("Month End company template handles aliases and requires explicit section and pallet reconciliation", async () => {
  const {default: ExcelJS} = await import('../frontend/node_modules/exceljs/excel.js');
  const make = async (headers,rows,name='Sheet1')=>{
    const wb=new ExcelJS.Workbook(),s=wb.addWorksheet(name);s.addRow(headers);s.addRows(rows);
    return new Uint8Array(await wb.xlsx.writeBuffer());
  };
  const options={month_end_workflow:'true',month_end_template:'company_5',month_end_job_id:'123',load_date:'2026-12-01',delivery_date:'2026-12-02',arrival_date:'2026-12-02',week:'49',pick_label:'MONTH END'};
  const request={name:'raw.xlsx',bytes:await make(['Item Code','Item Qty','Serial1','LOCATION','Route Seq'],[['ITEM',1,'S1','TAMBUTTEGAMA',1],['ITEM',1,'S2','TAMBUTTEGAMA',1],['ITEM',1,'S3','ANURADHAPURA',2]])};
  const inventory={name:'inv.xlsx',bytes:await make(['Supplier Hu','Pallet','Display Item Number','Actual Qty','Unavailable Qty','Status','Color','Size','Style','Supplier','Plant','Client So','Client So Line','Po Cust Dec','Customer Ref Number','Item Id','Invoice Number 1'],[['S1','P1','ITEM',1,0,'Available','1','MODEL','NA','SUP-A','GOD','NA','NA','NA','NA','NA','NA'],['S2','P2','ITEM',1,0,'Available','0','MODEL','NA','SUP-B','GOD','NA','NA','NA','NA','NA','NA'],['S3','P3','ITEM',1,0,'Available','1','MODEL','NA','SUP-C','GOD','NA','NA','NA','NA','NA','NA']])};
  const review=await dispatch({path:'/api/validate/month_end',files:{request,inventory},options});
  assert.equal(review.ready,3);assert.equal(review.rows[0].load_id,'TAMBU-261201-1');assert.equal(review.rows[2].load_id,'ANURA-261201-2');
  assert.ok(review.rows[1].warnings.some(w=>w.includes('Color is 0')));
  const prepared={name:'prepared.xlsx',bytes:await make(['Job Id','Approved No','Req Location','Route','Item Code','Req Qty','Route Seq','SERIALS','COMMENTS'],[[123,'TAMBU-261201-1','TAMBU','JAFFNA','ITEM',1,1,'S1','NO ISSUE'],['Job Id','Approved No','Req Location','Route','Item Code','Req Qty','SERIAL','COMMENTS',null],[123,'TAMBU-261201A-1','TAMBU','JAFFNA','ITEM-IN',1,'','NO ISSUE',null]])};
  await assert.rejects(dispatch({path:'/api/validate/month_end',files:{request:prepared,inventory},options}),/Another request table/);
  const firstOptions={...options,month_end_request_section:'first'};
  const first=await dispatch({path:'/api/validate/month_end',files:{request:prepared,inventory},options:firstOptions});
  assert.equal(first.request_rows,1);assert.equal(first.ready,1);assert.equal(first.request_scope.skipped,1);
  const scoped=await inspect(await dispatch({path:'/api/export/month_end',files:{request:prepared,inventory},options:firstOptions}));
  assert.ok(scoped.some(s=>s.name==='Request Scope'));
  const outbound={name:'out.xlsx',bytes:await dispatch({path:'/api/export/month_end',files:{request,inventory},options})};
  const exported=await inspect(outbound.bytes),d=exported.find(s=>s.name==='OutBound Detail').values;
  assert.equal(d[0][13],'CUST_PART');assert.deepEqual(d.slice(1).map(r=>r[9]),[1,2,3]);assert.equal(d[2][27],'0');
  await assert.rejects(dispatch({path:'/api/validate/month_end',files:{request,inventory},options:{...options,month_end_template:'unknown'}}),/supported Month End template/);
  const allocation=async rows=>({name:'allocation.xlsx',bytes:await make(['Load ID','Item Number','Quantity','Pick Location','Pick ID','HU ID'],rows)});
  const rows=[['TAMBU-261201-1','SGL-ITEM',1,'BIN-A','K1','P1'],['TAMBU-261201-1','SGL-ITEM',1,'BIN-B','K2','P2'],['ANURA-261201-2','SGL-ITEM',1,'BIN-C','K3','P3']];
  const correct=await allocation(rows);
  const goodReview=await dispatch({path:'/api/allocation-review',files:{outbound,allocation:correct},options:{pick_flow:'month_end'}});
  assert.equal(goodReview.blocking,0);assert.equal(goodReview.allocated_units,3);
  const final=await inspect(await dispatch({path:'/api/final-pick/month_end',files:{outbound,allocation:correct},options:{report_complete:'true'}}));
  const summary=final.find(s=>s.name==='Summary');
  assert.deepEqual(summary.values.slice(1,-1).map(r=>r.slice(7,9)),[[2,2],[1,1]]);
  assert.equal(summary.images.length,6);assert.ok(final.some(s=>s.name==='Month End Review'));assert.equal(final.some(s=>s.name==='Sticker'),false);
  for (const mode of ['missing','unknown','overallocated']) {
    const altered=rows.map(r=>[...r]);
    altered[1][5]=mode==='missing'?'':mode==='unknown'?'OTHER-PALLET':'P1';
    const bad=await allocation(altered);
    const badReview=await dispatch({path:'/api/allocation-review',files:{outbound,allocation:bad},options:{pick_flow:'month_end'}});
    assert.ok(badReview.issues.some(i=>i.level==='blocking'&&i.code==='pallet'));
    await assert.rejects(dispatch({path:'/api/final-pick/month_end',files:{outbound,allocation:bad},options:{report_complete:'true'}}),/HU ID|not a requested pallet|exceeds requested quantity/);
  }
});

test("Sales template keeps the six visible tabs, highlights and QR geometry", async () => {
  const {default: ExcelJS} = await import("../frontend/node_modules/exceljs/excel.js");
  const sample = contract.cases.find(c => c.path === "/api/final-pick/sales_order" &&
    c.workbook?.[0].values[0].length === 101);
  const data = await dispatch({
    path: sample.path, options: sample.options,
    files: Object.fromEntries(Object.entries(sample.files).map(([role, file]) =>
      [role, {name: file.name, bytes: files.get(file.id)}])),
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  assert.deepEqual(wb.worksheets.filter(s=>s.state==="visible").map(s=>s.name),
    ["OutBound MASTER","OutBound Detail","Outlets","Sheet1","Sticker","Summary"]);
  const [master,detail,,,sticker,summary] = wb.worksheets;
  for (const [address,color] of Object.entries({A1:"8FAADC",I1:"DBDBDB",AK1:"92D050",
    H2:"FFD966",I2:"FFD966",L2:"FFD966",N2:"FFD966"}))
    assert.equal(master.getCell(address).fill.fgColor.argb,"FF"+color);
  assert.equal(detail.getCell("P1").fill.fgColor.argb,"FF92D050");
  for(let i=2;i<=detail.rowCount;i++)
    assert.equal(detail.getCell(i,16).fill.fgColor.argb,"FFFFFF00");
  assert.equal(sticker.getCell("C2").numFmt,"@");
  assert.equal(summary.getCell("A2").font.size,16);
  assert.equal(summary.getRow(2).height,66);
  assert.equal(summary.pageSetup.orientation,"portrait");
  assert.equal(summary.getImages()[0].range.tl.nativeColOff,1260475);
});
