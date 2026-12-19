import assert from 'node:assert/strict';
import {test} from 'node:test';
import XLSX from '../frontend/node_modules/xlsx/xlsx.mjs';
import {unzipSync,zipSync,strFromU8,strToU8} from '../frontend/node_modules/fflate/esm/index.mjs';
import {book,rows} from '../frontend/src/excel/io.ts';

function input(){
 const wb=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Item','Qty'],['00123',0],[],['LAST',false]]),'Request');
 const archive=unzipSync(new Uint8Array(XLSX.write(wb,{type:'array',bookType:'xlsx'})));
 const xml=strFromU8(archive['xl/worksheets/sheet1.xml']);
 assert.match(xml,/<dimension ref="[^"]+"/);
 archive['xl/worksheets/sheet1.xml']=strToU8(xml.replace(/<dimension ref="[^"]+"/,'<dimension ref="A1:XFD1048576"'));
 return zipSync(archive);
}

test('inflated Excel dimensions use stored values without changing source bytes or cached dimensions',()=>{
 const bytes=input(),before=bytes.slice();
 assert.deepEqual(rows(bytes,'Request'),[['Item','Qty'],['00123',0],[null,null],['LAST',false]]);
 assert.equal(book(bytes).Sheets.Request['!ref'],'A1:XFD1048576');
 assert.equal(Buffer.compare(Buffer.from(bytes),Buffer.from(before)),0);
});

test('actual out-of-limit values and excessive rectangular expansion still fail',()=>{
 for(const [r,c] of [[250001,0],[0,2001],[249999,1000]]){
  const bytes=input(),sheet=book(bytes).Sheets.Request;
  sheet['!data'][r]??=[];sheet['!data'][r][c]={t:'n',v:0};
  assert.throws(()=>rows(bytes,'Request'),/dimensions exceed/);
 }
});

test('sparse sheets retain error cells and source row coordinates; formatting-only sheets are empty',()=>{
 const bytes=input(),sheet=book(bytes).Sheets.Request;
 delete sheet['!data'];sheet.B3={t:'e',v:7,w:'#DIV/0!'};
 assert.deepEqual(rows(bytes,'Request'),[[null,null],[null,null],[null,'#DIV/0!']]);
 delete sheet.B3;
 assert.deepEqual(rows(bytes,'Request'),[]);
});
