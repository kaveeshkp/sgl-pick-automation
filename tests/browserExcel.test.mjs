import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BrowserExcel} from '../frontend/src/browserExcel.ts';

test('a failed workbook operation invalidates the worker file cache',async()=>{
  const sent=[];
  class FakeWorker {
    postMessage(message){
      sent.push(message);
      queueMicrotask(()=>this.onmessage({data:{id:message.id,done:true,...(sent.length===2?{error:'Invalid workbook'}:{kind:'json',value:{ok:true}})}}));
    }
    terminate(){}
  }
  const original=globalThis.Worker;globalThis.Worker=FakeWorker;
  const engine=new BrowserExcel();
  try{
    const first=new FormData();first.append('request',new File(['first'],'first.xlsx'));
    const second=new FormData();second.append('request',new File(['second'],'second.xlsx'));
    await engine.run('/api/validate/sales_order',first);
    await assert.rejects(engine.run('/api/validate/sales_order',second),/Invalid workbook/);
    await engine.run('/api/validate/sales_order',first);
    assert.ok(sent[2].files.request.bytes,'Original workbook must be resent after failure');
    assert.equal(new TextDecoder().decode(sent[2].files.request.bytes),'first');
  }finally{engine.dispose();globalThis.Worker=original;}
});
