import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555',H={'x-mira':'1'};
const my=async P=>base+'/b/'+(await (await P.request.get(base+'/api/boards')).json()).find(b=>b.isPersonal).id;
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`tfail-${++n}.png`})}};
const until=async(f,exp,n=40)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {id:bid}=await post('/boards',{name:'웹사이트 개편', isPublic:true});const {columns:[todo,doing]}=await (await A.request.get(base+'/api/boards/'+bid)).json();
const me=(await (await A.request.get(base+'/api/me')).json()).user.id;const patch=(u,d)=>A.request.patch(base+'/api'+u,{headers:H,data:d});
const day=n=>new Date(Date.now()+n*864e5+9*36e5).toISOString().slice(0,10);
const get=async u=>(await A.request.get(base+'/api'+u)).json();const ids={};
const add=async(b,col,title,o={})=>{const r=await post(`/boards/${b}/cards`,{columnId:col,title,...(o.parentId&&{parentId:o.parentId})});const {parentId,...f}=o;await patch('/cards/'+r.id,{assigneeId:me,...f});ids[title]=r.id;return r};
const p1=await add(bid,todo.id,'랜딩 문구',{dueDate:day(4)});await add(bid,doing.id,'결제 오류',{priority:'urgent',dueDate:day(-1)});await add(bid,todo.id,'하위 일',{parentId:p1.id});
const {id:b2}=await post('/boards',{name:'사내 행사', isPublic:true});const c2=(await get('/boards/'+b2)).columns;await add(b2,c2[0].id,'장소 예약',{dueDate:day(1)});await patch('/cards/'+(await post(`/boards/${b2}/cards`,{columnId:c2[0].id,title:'남의 일'})).id,{assigneeId:null});
const {id:pr}=await post('/processes',{name:'온보딩'});await patch('/processes/'+pr,{isRepeated:true,steps:[[1,'서류',[]],[2,'장비',[1]]].map(([id,title,after])=>({id,title,days:2,after,note:'',assigneeId:me}))});const run=await post(`/processes/${pr}/run`,{name:'온보딩 이몽룡',startDate:day(0), isPublic:true});
const col=t=>A.locator(`.column[aria-label="${t}"]`),li=t=>A.locator('li.card',{has:A.locator('.card-title',{hasText:t})}),d=A.locator('.card-panel');
const inCol=t=>col(t).locator('.card-title').allInnerTexts();
const drag=async(t,to,shot)=>{const f=await li(t).boundingBox(),g=await A.locator(to).boundingBox();await A.mouse.move(f.x+40,f.y+30);await A.mouse.down();await A.mouse.move(f.x+60,f.y+36,{steps:3});await A.mouse.move(g.x+g.width/2,g.y+Math.min(90,g.height/2),{steps:8});await A.waitForTimeout(120);if(shot)await A.screenshot({path:shot});await A.mouse.up()};
const C=t=>`.column[aria-label="${t}"]`;
const where=async(b,t)=>{const x=await get('/boards/'+b);return x.columns.find(k=>k.id===x.cards.find(c=>c.title===t).columnId).name};

const o2=()=>A.waitForTimeout(500);
await step('우선순위',async()=>{
 for(const [t,p] of [['낮은 일','low'],['높은 일','high'],['끝난 급한 일','urgent']]){const r=await post(`/boards/${bid}/cards`,{columnId:todo.id,title:t});await patch('/cards/'+r.id,{priority:p})}
 const cols=(await get('/boards/'+bid)).columns;await post(`/cards/${(await get('/boards/'+bid)).cards.find(c=>c.title==='끝난 급한 일').id}/move`,{columnId:cols.at(-1).id,index:0});
 await A.goto(base+'/b/'+bid);await li('낮은 일').waitFor();
 const of=async t=>li(t).locator('.priority').first().evaluate(e=>[e.querySelector('title').textContent,e.querySelectorAll('.lit').length,getComputedStyle(e.querySelector('.lit')).animationName]);
 assert.deepEqual(await of('랜딩 문구'),['우선순위 보통',2,'none']);assert.deepEqual(await of('낮은 일'),['우선순위 낮음',1,'none']);assert.deepEqual(await of('높은 일'),['우선순위 높음',3,'none']);assert.deepEqual(await of('결제 오류'),['우선순위 긴급',4,'blink']);
 console.log(await of('끝난 급한 일').catch(e=>String(e).slice(0,80)));
 await A.evaluate(()=>document.getAnimations().forEach(a=>{a.pause();a.currentTime=0}));await A.screenshot({path:'p1.png'});
 await A.emulateMedia({colorScheme:'dark'});await A.evaluate(()=>document.getAnimations().forEach(a=>{a.pause();a.currentTime=0}));await A.screenshot({path:'p2.png'});await A.emulateMedia({colorScheme:'light'});
 await li('높은 일').locator('.card-title').click();const s=d.getByLabel('우선순위');await s.waitFor();assert.deepEqual(await s.locator('option').allInnerTexts(),['낮음','보통','높음','긴급']);
 await A.goto(base+'/b/'+bid);await A.locator('#add-card').click();await d.getByLabel('우선순위').waitFor();assert.equal(await d.getByLabel('우선순위').inputValue(),'medium');await A.screenshot({path:'p3.png'})});
await step('sizes',async()=>{for(const u of ['/b/'+bid,'/b/'+bid+'/1','/b/'+run.boardId]){await A.goto(base+u);await A.locator('.rail button').first().waitFor();const z=await A.locator('.strip-tab, .rail button').evaluateAll(l=>l.map(e=>{const r=e.getBoundingClientRect(),i=e.querySelector('svg').getBoundingClientRect();return [r.width,r.height,i.width].join('x')}));assert.ok(z.length&&z.every(s=>/^(34|32|26)x40x18$/.test(s)),z.join())}await A.goto(base+'/b/'+bid);await o2();await A.screenshot({path:'p4.png'})});
console.log('console errors:',errs);await b.close();
