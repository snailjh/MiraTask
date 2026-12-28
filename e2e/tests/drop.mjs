import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555';
const b=await chromium.launch({channel:'chrome'});
const errs=[];const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`sfail-${++n}.png`})}};
const until=async(f,exp)=>{let v;for(let i=0;i<40;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const H={'x-mira':'1'};const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
await A.request.post(base+'/api/setup',{headers:H,data:{name:'김서연',email:'a@example.com',password:'password-1'}});
const {token}=await post('/invites');const c2=await b.newContext();await c2.request.post(base+'/api/invites/'+token,{headers:H,data:{name:'박준호',email:'b@example.com',password:'password-2'}});
const {id:bid}=await post('/boards',{name:'웹사이트 개편', isPublic:true});const bd=await (await A.request.get(base+'/api/boards/'+bid)).json();const [todo,doing,done]=bd.columns;
await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'랜딩 페이지 문구 정리'});await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'결제 오류 재현',description:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'결제 요청이 간헐적으로 실패합니다.'}]}]}});await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'이미지 최적화'});

await post(`/boards/${bid}/cards`,{columnId:doing.id,title:'진행A'});await post(`/boards/${bid}/cards`,{columnId:doing.id,title:'진행B'});
// the first three: 랜딩, 결제, 이미지 in 할 일
await A.goto(base+'/b/'+bid);await A.locator('.card').first().waitFor();
const delay=+(process.env.DELAY??150);await A.route('**/api/**',async r=>{if(r.request().url().includes('/events'))return r.continue();await new Promise(z=>setTimeout(z,delay));await r.continue().catch(()=>{})});
// Records, frame by frame: where each card lies, and where the lifted copy is.
await A.evaluate(()=>{window.rec=[];window.on=false;const tick=()=>{if(window.on){const f={};for(const c of document.querySelectorAll('li.card')){const r=c.getBoundingClientRect();f[c.querySelector('.card-title').textContent]=[Math.round(r.x),Math.round(r.y)]}const o=document.querySelector('.card.lifted');f._over=o?(r=>[Math.round(r.x),Math.round(r.y)])(o.getBoundingClientRect()):null;rec.push([Math.round(performance.now()),JSON.stringify(f)])}requestAnimationFrame(tick)};tick()});
const box=t=>A.locator('li.card',{has:A.locator('.card-title',{hasText:t})}).boundingBox();
const drop=async(name,t,to,after=900)=>{const a=await box(t);await A.mouse.move(a.x+60,a.y+20);await A.mouse.down();await A.mouse.move(a.x+70,a.y+30,{steps:4});await A.mouse.move(to.x,to.y,{steps:12});await A.waitForTimeout(process.env.FAST?60:350);const before=await box(t);await A.evaluate(()=>{rec.length=0;on=true});await A.waitForTimeout(40);await A.mouse.up();await A.waitForTimeout(after);const r=await A.evaluate(()=>{on=false;return rec});
 const key=t=>r.map(([at,f])=>[at,JSON.parse(f)]).map(([at,f])=>[at-r[0][0],Object.entries(f).find(([n])=>n.startsWith(t))?.[1].join(),f._over?.join()]);const seq=[];for(const k of key(t))if(!seq.length||seq.at(-1)[1]!==k[1]||seq.at(-1)[2]!==k[2])seq.push(k);
 const end=seq.at(-1)[1];console.log('##',name,'| 끌기 전',Math.round(a.x)+','+Math.round(a.y),'| 최종',end);for(const s of (seq.length>14?[...seq.slice(0,9),['…'],...seq.slice(-4)]:seq))console.log('   ',s.join('  '));
 const old=[Math.round(a.x),Math.round(a.y)];const back=key(t).some(([,p])=>p===old.join())&&end!==old.join();console.log(back?'   >>> 이전 위치로 돌아감':'   ok');return r};
const col=async t=>A.locator(`section.column[aria-label="${t}"]`).boundingBox();
let z=await box('이미지');await drop('같은 컬럼 아래로','랜딩',{x:z.x+80,y:z.y+50});
z=await box('진행A');await drop('다른 컬럼 중간','결제',{x:z.x+80,y:z.y+10});
z=await col('완료');await drop('빈 컬럼','진행B',{x:z.x+80,y:z.y+200});
// two moves in a row: the reload after the first one must not undo the second
const a=await box('결제');z=await col('완료');const d1=drop('연속 1','결제',{x:z.x+80,y:z.y+250},60);await d1;z=await col('완료');await drop('연속 2','진행A',{x:z.x+80,y:z.y+400},1500);
console.log(errs);await b.close();
