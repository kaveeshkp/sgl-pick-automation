import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchOrder,ATTRIBUTES} from '../src/core.mjs';
const attrs=['1','Model','NA','NA','GOD','NA','NA','NA','NA','NA','NA'];
function stock(item,qty=4,patch={}){return {row:2,values:{'display item number':item,'actual qty':qty,'unavailable qty':0,status:'Available',...Object.fromEntries(ATTRIBUTES.map((k,i)=>[k,attrs[i]])),...patch}};}
function input(){return {requests:[{sheet:'Request',row:2,item:'AC',qty:3}],inventory:[stock('AC'),stock('AC-IN')],master:{AC:{uom:'NOS'},'AC-IN':{uom:'NOS'}}};}
test('expands master components and tracks repeated-line stock without reuse',()=>{
  const data=input();data.requests.push({sheet:'Request',row:3,item:'AC',qty:3});
  const result=matchOrder(data);assert.equal(result.rows.length,4);assert.equal(result.rows[2].stock_before_line,1);assert.equal(result.rows[2].stock_shortfall,2);
});
test('pre-expanded component does not get duplicated',()=>{
  const data=input();data.requests.push({sheet:'Request',row:3,item:'AC-IN',qty:3});assert.equal(matchOrder(data).rows.length,2);
});
test('ambiguous attributes require a valid operator choice',()=>{
  const data=input();data.inventory.push(stock('AC',8,{supplier:'Other'}));let result=matchOrder(data);assert.equal(result.rows[0].status,'ambiguous_attributes');
  data.decisions={'Request:2:AC':{action:'select_tuple',tuple_key:result.rows[0].candidates[0].tuple_key}};assert.equal(matchOrder(data).unresolved,0);
  data.decisions['Request:2:AC'].tuple_key='stale';assert.throws(()=>matchOrder(data),/Invalid selected/);
});
test('online category, reserved stock, and blocked status remain distinct',()=>{
  const data=input();data.category='online';data.inventory=[stock('AC',5,{'client so':'ONLINE'}),stock('AC',10,{'client so':'ONLINE','order number':'reserved'}),stock('AC-IN',3,{'client so':'ONLINE','pick id':7}),stock('AC-IN',10,{'client so':'ONLINE',status:'Blocked'})];
  const result=matchOrder(data);assert.equal(result.rows[0].stock_before_line,5);assert.equal(result.rows[1].stock_before_line,0);assert.equal(result.rows[1].stock_shortfall,3);
});
test('exclusions need reasons; unsupported quantities and unknown decisions fail',()=>{
  const data=input();data.decisions={'Request:2:AC':{action:'exclude'}};assert.throws(()=>matchOrder(data),/reason/);
  data.decisions['Request:2:AC'].reason='Not needed';assert.equal(matchOrder(data).rows[0].status,'excluded');
  data.decisions.stale={action:'exclude',reason:'Old'};assert.throws(()=>matchOrder(data),/Unknown decision/);
  delete data.decisions.stale;data.inventory[0].values['actual qty']=1.5;assert.throws(()=>matchOrder(data),/whole-number inventory/);
});
