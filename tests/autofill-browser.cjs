// Local synthetic acceptance: source-driven fields, manual edits, stale reads and resume.
const {chromium}=require('../frontend/node_modules/@playwright/test');
const ExcelJS=require('../frontend/node_modules/exceljs/excel.js');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const dir=path.resolve('tmp/autofill-acceptance');await fs.mkdir(dir,{recursive:true});
 async function file(name,headers,rows){const wb=new ExcelJS.Workbook(),sheet=wb.addWorksheet('Request');sheet.addRow(headers);sheet.addRows(rows);const target=path.join(dir,name);await wb.xlsx.writeFile(target);return target;}
 const headers=['Job Id','Approved No','Req Location','Route','Item Code','Req Qty','Serial','Load date','Delivery date','Arrival date'];
 const single=await file('not-a-date-19990101.xlsx',headers,[['J100','LOAD-1','LOC','NORTH','ITEM',1,'S1','2026-12-16','2026-12-16','2026-12-17'],['J100','LOAD-1','LOC','NORTH','ITEM',1,'S2','2026-12-16','2026-12-16','2026-12-17']]);
 const mixed=await file('mixed-request.xlsx',headers,[['J200','LOAD-2','LOC','SOUTH','ITEM',1,'S1'],['J201','LOAD-3','LOC','WEST','ITEM',1,'S2']]);
 const inventory=await file('inventory.xlsx',['Supplier Hu','Pallet','Display Item Number','Actual Qty','Unavailable Qty','Status','Uom','Color','Size','Style','Supplier','Plant','Client So','Client So Line','Po Cust Dec','Customer Ref Number','Item Id','Invoice Number 1','Pick Id'],['S1','S2'].map((serial,i)=>[serial,'P'+i,'ITEM',1,0,'Available','NOS','1','MODEL','NA','NA','GOD','NA','NA','NA','NA','NA','NA',0]));
 const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1600,height:1100}});page.setDefaultTimeout(45000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const source=()=>page.getByLabel('Customer request',{exact:true});
 const job=()=>page.getByLabel('Job ID (if missing from request)',{exact:true});
 const route=()=>page.getByLabel(/^Route override/);
 const load=()=>page.getByLabel(/^Load ID \(override/);
 async function saved(){await page.waitForFunction(()=>document.querySelector('.workspace-actions [role=status]')?.textContent.startsWith('Saved on this browser'));}
 async function detected(kind){await page.waitForFunction(kind=>{const s=document.querySelector('[aria-label="Detected order details"]');return s&&s.textContent.includes(kind);},kind);}
 try{
  await page.goto('http://127.0.0.1:18790');await page.getByLabel('Email address',{exact:true}).fill('preview@example.test');await page.getByLabel('Password',{exact:true}).fill('test');await page.getByRole('button',{name:'Sign in to workspace',exact:true}).click();await page.getByRole('button',{name:'Barcode Pick',exact:true}).click();
  await source().setInputFiles(single);await detected('J100');assert.equal(await job().inputValue(),'J100');assert.equal(await route().inputValue(),'NORTH');assert.equal(await load().inputValue(),'LOAD-1');assert.equal(await page.getByLabel('Load date',{exact:true}).inputValue(),'2026-12-16');
  await job().fill('MY-ID');await route().fill('MY-ROUTE');await page.getByLabel('Inventory report',{exact:true}).setInputFiles(inventory);await page.getByLabel('File format checks',{exact:true}).getByText('Columns checked · inventory.xlsx',{exact:true}).waitFor();assert.equal(await job().inputValue(),'MY-ID');assert.equal(await route().inputValue(),'MY-ROUTE');
  await page.locator('main').evaluate(el=>el.scrollTop=0);await page.screenshot({path:path.join(dir,'detected-source.png')});
  await page.getByRole('button',{name:'Check order',exact:true}).click();await page.getByRole('button',{name:'Continue to HighJump file',exact:true}).click();assert.equal(await page.getByLabel('Delivery date',{exact:true}).inputValue(),'2026-12-16');assert.equal(await page.getByLabel('Arrival date',{exact:true}).inputValue(),'2026-12-17');assert.equal(await page.getByLabel(/^Week number/).inputValue(),'51');await page.getByLabel('Arrival date',{exact:true}).fill('2026-12-18');await saved();
  await page.reload();await page.locator('.desk-workspace-menu>summary').click();await page.locator('.workspace-saved>summary').click();await page.locator('.workspace-job-list article').filter({has:page.getByText('Job MY-ID',{exact:true})}).getByRole('button',{name:'Continue job',exact:true}).click();await page.getByText('Saved job resumed. Review the dates and allocation confirmation before creating another output.',{exact:true}).waitFor();await page.getByRole('button',{name:/Add files/}).click();
  await source().setInputFiles(mixed);await detected('J200');assert.equal(await job().inputValue(),'');assert.equal(await route().inputValue(),'');assert.equal(await load().inputValue(),'');assert.equal(await page.getByLabel('Load date',{exact:true}).inputValue(),'');await page.getByLabel('Detected order details',{exact:true}).locator('summary').click();assert.match(await page.getByLabel('Detected order details',{exact:true}).innerText(),/Multiple values/);
  await page.getByRole('button',{name:'Check order',exact:true}).click();await page.getByRole('button',{name:'Continue to HighJump file',exact:true}).click();assert.equal(await page.getByLabel('Delivery date',{exact:true}).inputValue(),'');assert.equal(await page.getByLabel('Arrival date',{exact:true}).inputValue(),'2026-12-18');assert.equal(await page.getByLabel(/^Week number/).inputValue(),'');
  await page.locator('.desk-workspace-menu>summary').click();await page.getByRole('button',{name:'Start new job',exact:true}).click();await source().setInputFiles(single);await source().setInputFiles(mixed);await detected('J200');assert.equal(await job().inputValue(),'');assert.equal(await load().inputValue(),'');
  await source().setInputFiles(single);await detected('J100');await job().fill('');await page.getByLabel('Inventory report',{exact:true}).setInputFiles(inventory);await page.getByLabel('File format checks',{exact:true}).getByText('Columns checked · inventory.xlsx',{exact:true}).waitFor();assert.equal(await job().inputValue(),'');
  assert.deepEqual(errors,[]);console.log('PASS: auto-filled source metadata/dates/week, manual overrides and clearing, saved provenance, mixed-load replacement, rapid file changes and unchanged confirmation requirements.');
 }catch(e){await page.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{});throw e;}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

