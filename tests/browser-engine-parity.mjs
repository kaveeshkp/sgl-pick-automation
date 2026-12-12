import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {loadPyodide} from '../frontend/node_modules/pyodide/pyodide.mjs';
import {initializeExcelPython,executeExcelPython} from '../frontend/src/browserBridge.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const python=process.env.PYTHON || path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
execFileSync(python,[path.join(root,'tests/browser_fixture.py')],{cwd:root,stdio:'inherit'});
const assets=path.join(root,'frontend/public/python-runtime/314.0.8');
const py=await loadPyodide({indexURL:assets+path.sep,stdout:()=>{},stderr:()=>{}});
const sources={};for(const name of ['__init__.py','excel.py','export.py','allocation.py','review.py','browser.py','browser_png.py','schemas.json'])sources[name]=await fs.readFile(path.join(root,'backend',name),'utf8');
const manifest=JSON.parse(await fs.readFile(path.join(assets,'sgl-packages.json'),'utf8'));
await initializeExcelPython(py,sources,manifest.pure,async name=>new Uint8Array(await fs.readFile(path.join(assets,name))));
const cases=JSON.parse(await fs.readFile(path.join(root,'tmp/browser-engine-check/cases.json'),'utf8'));
for(const item of cases){
  const files={};for(const [role,file] of Object.entries(item.files))files[role]={name:file.name,bytes:new Uint8Array(await fs.readFile(file.path)).buffer};
  const result=await executeExcelPython(py,{path:item.path,files,options:item.options});
  assert.equal(result.kind,item.kind,item.name);
  if(item.kind==='json')assert.deepEqual(result.value,item.expected,item.name);
  else await fs.writeFile(path.join(root,`tmp/browser-engine-check/browser-${item.name}.xlsx`),new Uint8Array(result.bytes));
  console.log('PASS WebAssembly:',item.name);
}
execFileSync(python,[path.join(root,'tests/compare_browser_books.py')],{cwd:root,stdio:'inherit'});
