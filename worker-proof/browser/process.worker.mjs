import {prepare} from '../src/read.mjs';
import {matchOrder} from '../src/core.mjs';
import {outbound} from '../src/outbound.mjs';

let prepared;
self.onmessage=event=>{
  const {id,operation,...data}=event.data;
  try{
    if(operation==='prepare'){
      prepared=undefined;
      self.postMessage({id,stage:'Reading Excel files in the background…'});
      prepared=prepare(data.request,data.inventory,data.master);
      self.postMessage({id,done:true,result:matchOrder(prepared),inventoryRows:prepared.source_inventory_rows,relevantRows:prepared.inventory.length});
    }else{
      if(!prepared)throw new Error('Add and check the files first.');
      const result=matchOrder({...prepared,category:data.category||'normal',decisions:data.decisions||{}});
      if(operation==='export'){
        const bytes=outbound(result,data.metadata);
        self.postMessage({id,done:true,result,bytes},[bytes]);
      }else if(operation==='match')self.postMessage({id,done:true,result});
      else throw new Error('Unsupported operation');
    }
  }catch(error){self.postMessage({id,done:true,error:error.message});}
};
