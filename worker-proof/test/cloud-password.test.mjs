import assert from 'node:assert/strict';
import test from 'node:test';
import {hashPassword} from '../src/cloud.mjs';
test('password format has independent salts, accepts short passwords, rejects empty input',()=>{
  const first=hashPassword('a'),second=hashPassword('a');
  assert.notEqual(first,second);
  assert.equal(hashPassword('a',first.split(':')[4]),first);
  assert.throws(()=>hashPassword(''));
  assert.throws(()=>hashPassword('a'.repeat(129)));
});
