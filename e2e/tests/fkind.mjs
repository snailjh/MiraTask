import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:900},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`kfail-${++n}.png`})}};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {id:bid}=await post('/boards',{name:'웹사이트 개편', isPublic:true});const {columns:[todo]}=await (await A.request.get(base+'/api/boards/'+bid)).json();
const {id:cid}=await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'자료 모음'});
const files=[['견적서.pdf','application/pdf','PDF'],['회의록.hwp','application/octet-stream','한글 문서'],['계약서.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document','문서'],['매출.xlsx','application/octet-stream','표'],['명단.csv','text/csv','표'],['발표.pptx','application/octet-stream','발표 자료'],['원본.zip','application/zip','압축 파일'],['녹음.m4a','audio/mp4','소리'],['시연.mov','video/quicktime','영상'],['시안.psd','application/octet-stream','그림'],['설정.json','application/json','코드'],['메모.txt','text/plain','글'],['이름없음','application/octet-stream','파일'],['소리파일','audio/mpeg','소리']];
for(const [name,type] of files){const r=await A.request.post(`${base}/api/cards/${cid}/files?name=${encodeURIComponent(name)}`,{headers:{...H,'content-type':type},data:Buffer.from('x')});assert.ok(r.ok(),await r.text())}
await step('첨부파일: 확장자에 맞는 아이콘과 색',async()=>{await A.goto(base+`/b/${bid}/1`);const list=A.locator('.card-panel .file-name');await list.first().waitFor();
 const shown=await A.locator('.card-panel li:has(.file-name)').evaluateAll(a=>a.map(li=>[li.querySelector('.file-name').textContent,li.querySelector('.file-icon svg').getAttribute('aria-label'),li.querySelector('.file-icon svg rect').getAttribute('fill'),li.querySelector('.file-icon svg text').textContent]));
 const byName=Object.fromEntries(shown.map(([n,k,col,label])=>[n,[k,col,label]]));assert.equal(byName['견적서.pdf'][2],'PDF');assert.equal(byName['매출.xlsx'][2],'XLSX');assert.equal(byName['이름없음'][2],'FILE');assert.equal(byName['소리파일'][2],'MPEG');for(const [name,,kind] of files)assert.equal(byName[name]?.[0],kind,name);
 assert.notEqual(byName['견적서.pdf'][1],byName['매출.xlsx'][1],'색이 다름');await A.locator('.card-panel .file-name').last().scrollIntoViewIfNeeded();await A.waitForTimeout(200);await A.locator('.card-panel ul:has(.file-name)').screenshot({path:'k1-files.png'});await A.emulateMedia({colorScheme:'dark'});await A.waitForTimeout(200);await A.locator('.card-panel ul:has(.file-name)').screenshot({path:'k2-files-dark.png'})});
console.log('console errors:',errs);await b.close();
