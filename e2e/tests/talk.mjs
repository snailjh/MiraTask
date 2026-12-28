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
const {id:pr}=await post('/processes',{name:'온보딩'});await patch('/processes/'+pr,{isRepeated:true,steps:[[1,'서류',[]],[2,'장비',[1]]].map(([id,title,after])=>({id,title,days:2,after,note:'',assigneeId:me}))});const run=await post(`/processes/${pr}/run`,{name:'온보딩 이몽룡',startDate:day([-2,0,0,0,0,0,-1][new Date().getDay()]), isPublic:true});
const col=t=>A.locator(`.column[aria-label="${t}"]`),li=t=>A.locator('li.card',{has:A.locator('.card-title',{hasText:t})}),d=A.locator('.card-panel');
const inCol=t=>col(t).locator('.card-title').allInnerTexts();
const drag=async(t,to,shot)=>{const f=await li(t).boundingBox(),g=await A.locator(to).boundingBox();await A.mouse.move(f.x+40,f.y+30);await A.mouse.down();await A.mouse.move(f.x+60,f.y+36,{steps:3});await A.mouse.move(g.x+g.width/2,g.y+Math.min(90,g.height/2),{steps:8});await A.waitForTimeout(120);if(shot)await A.screenshot({path:shot});await A.mouse.up()};
const C=t=>`.column[aria-label="${t}"]`;
const where=async(b,t)=>{const x=await get('/boards/'+b);return x.columns.find(k=>k.id===x.cards.find(c=>c.title===t).columnId).name};

const o=A.locator('.overview'),sw=A.getByLabel('임시: 사용자 전환');
const group=async n=>(await o.locator(`section[data-section="${n}"] .work-title`).allInnerTexts()).map(t=>t.replace(/\s+/g,' '));
await step('시작할 차례, 그 밖의 할 일',async()=>{await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'언젠가',assigneeId:me});const rb=(await get('/boards/'+run.boardId));const s1=rb.cards.find(c=>c.title==='서류'),s2=rb.cards.find(c=>c.title==='장비');await A.goto(base+'/b/'+run.boardId);await o.waitFor();await until(async()=>(await group('시작할 차례인 단계')).map(t=>/서류/.test(t)),[true]);await post(`/cards/${s1.id}/move`,{columnId:rb.columns[2].id});await until(async()=>(await group('시작할 차례인 단계')).map(t=>/장비/.test(t)),[true]);await post(`/cards/${s2.id}/move`,{columnId:rb.columns[1].id});await until(()=>group('시작할 차례인 단계'),[]);
 const r2=await post(`/processes/${pr}/run`,{name:'지난 온보딩',startDate:day(-9), isPublic:true});console.log(r2);if(r2.boardId){await A.goto(base+'/b/'+r2.boardId);await o.locator('.late-mark').first().waitFor();await A.screenshot({path:'t1-late.png'})}
 await A.goto(await my(A));await until(async()=>(await group('그 밖의 할 일')).some(t=>/언젠가/.test(t)),true);await A.waitForTimeout(300);await A.screenshot({path:'t2-mine.png'})});
// The temporary switch between accounts is gone. Answers to what was said are tested in over.mjs.
await step('좁은 화면, 다크',async()=>{await A.emulateMedia({colorScheme:'dark'});await A.setViewportSize({width:1000,height:700});await A.waitForTimeout(300);await A.screenshot({path:'t6-dark.png'});assert.ok(await A.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))});
A.on('response',async r=>{if(r.url().endsWith('/api/ai')){const t=await r.text().catch(e=>'ERR '+e);console.log('LASTREQ',JSON.stringify(r.request().postDataJSON()).slice(0,60),'ANSWER',t.split('\n').map(l=>{try{return JSON.parse(l).text??l}catch{return l}}).join('').slice(0,900));(await import('node:fs')).writeFileSync('lastreq.json',JSON.stringify(r.request().postDataJSON()))}});if(process.argv[2]||process.env.REAL){await A.setViewportSize({width:1280,height:800});await A.emulateMedia({colorScheme:'light'});for(let i=0;i<3;i++){if(i)await A.getByText(/다시 요약|다시 시도/).click();await A.waitForTimeout(1500);await A.getByText(/다시 요약|다시 시도/).waitFor({timeout:120000});console.log((await A.locator('.ai-summary :is(h4,p)').allInnerTexts()).join('\n')+'\n')}await A.screenshot({path:'t7-real.png'})}
console.log('console errors:',[...new Set(errs)]);await b.close();
