import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readRememberedEmail,rememberEmail} from '../frontend/src/rememberedEmail.ts';
test('remembered email survives a new sign-in view, stores no credentials, and can be forgotten',()=>{
  const data=new Map();
  const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  rememberEmail(storage,' operator@example.test ',true);
  assert.equal(readRememberedEmail(storage),'operator@example.test');
  const saved=JSON.parse([...data.values()][0]);
  assert.deepEqual(Object.keys(saved).sort(),['email','expiresAt']);
  assert.equal(readRememberedEmail(storage,Date.now()+31*86400000),'');
  rememberEmail(storage,'other@example.test',true);
  rememberEmail(storage,'other@example.test',false);
  assert.equal(readRememberedEmail(storage),'');
  assert.equal(data.size,0);
});
test('blocked or malformed browser storage does not break the login screen',()=>{
  const blocked={getItem(){throw Error('blocked')},setItem(){throw Error('blocked')},removeItem(){throw Error('blocked')}};
  assert.equal(readRememberedEmail(blocked),'');
  assert.doesNotThrow(()=>rememberEmail(blocked,'operator@example.test',true));
  assert.equal(readRememberedEmail({getItem:()=>'{invalid',setItem(){},removeItem(){}}),'');
});
