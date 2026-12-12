// Shared with Node/WebAssembly parity tests. This bridge never makes application API calls.
export async function initializeExcelPython(py,sources,wheels,readBytes,progress=()=>{}){
  progress('Loading spreadsheet and image libraries…');
  py.FS.mkdirTree('/sgl/backend');py.FS.mkdirTree('/sgl/wheels');py.FS.mkdirTree('/sgl/files');
  for(const [name,source] of Object.entries(sources))py.FS.writeFile(`/sgl/backend/${name}`,source,{encoding:'utf8'});
  const paths=[];
  for(const wheel of wheels){
    const bytes=await readBytes(wheel.file);
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const actual=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    if(actual!==wheel.sha256)throw Error('Browser Excel library verification failed. Reload the application.');
    py.FS.writeFile(`/sgl/wheels/${wheel.file}`,bytes);paths.push(`/sgl/wheels/${wheel.file}`);
  }
  py.globals.set('_wheel_urls',JSON.stringify(paths));
  await py.runPythonAsync(`
import sys, json, warnings
sys.path.insert(0, '/sgl')
for archive in json.loads(_wheel_urls):
    sys.path.insert(0, archive)
warnings.filterwarnings('ignore', category=UserWarning, module='openpyxl')
from backend.browser import dispatch
`);
  progress('Browser Excel engine is ready.');
}

export async function executeExcelPython(py,payload){
  const files={};
  for(const [role,item] of Object.entries(payload.files||{})){
    if(!['request','inventory','item_master','outbound','allocation'].includes(role))throw Error('Unknown workbook role.');
    const path=`/sgl/files/${role}.xlsx`;
    if(item.bytes)py.FS.writeFile(path,new Uint8Array(item.bytes));
    files[role]={path,name:item.name};
  }
  py.globals.set('_browser_input',JSON.stringify({path:payload.path,options:payload.options||{},files}));
  try{
    await py.runPythonAsync('_browser_output = dispatch(json.loads(_browser_input))');
    if(py.runPython('isinstance(_browser_output, bytes)')){
      const view=py.runPython('memoryview(_browser_output)');const buffer=view.getBuffer('u8');
      try{return {kind:'binary',bytes:new Uint8Array(buffer.data).slice().buffer};}
      finally{buffer.release();view.destroy();}
    }
    return {kind:'json',value:JSON.parse(py.runPython('json.dumps(_browser_output, default=str)'))};
  }finally{py.runPython("globals().pop('_browser_output', None); globals().pop('_browser_input', None)");}
}
