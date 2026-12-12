// Uses pinned npm runtime and verified pure-Python packages at build time only.
import {readFile,mkdir,copyFile,access} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const version='314.0.8';
const source=path.join(root,'node_modules/pyodide');
const target=path.join(root,'public/python-runtime',version);
const pkg=JSON.parse(await readFile(path.join(source,'package.json'),'utf8'));
if(pkg.version!==version)throw Error('Update the browser runtime pin and assets together.');
await mkdir(target,{recursive:true});
for(const file of ['pyodide.mjs','pyodide.asm.mjs','pyodide.asm.wasm','python_stdlib.zip','pyodide-lock.json'])
  await copyFile(path.join(source,file),path.join(target,file));
const local=path.join(root,'../.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
let python=process.env.PYTHON || (process.platform==='win32'?'python':'python3');
try{await access(local);python=local;}catch{}
execFileSync(python,[path.join(root,'scripts/package-browser-python.py'),target],{stdio:'inherit'});
console.log(`Prepared self-hosted browser Excel runtime ${version}.`);
