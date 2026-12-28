import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Cards are put in another order within a column, down as well as up: also when let go between two cards.
const base='http://localhost:4555';
const b=await chromium.launch({channel:'chrome'});
const errs=[];const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`rfail-${++n}.png`})}};
const until=async(f,exp)=>{let v;for(let i=0;i<40;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const H={'x-mira':'1'};const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
await A.request.post(base+'/api/setup',{headers:H,data:{name:'김서연',email:'a@example.com',password:'password-1'}});
const {id:bid}=await post('/boards',{name:'웹사이트 개편', isPublic:true});const bd=await (await A.request.get(base+'/api/boards/'+bid)).json();const [todo,doing]=bd.columns;
for(const t of ['가','나','다','라'])await post(`/boards/${bid}/cards`,{columnId:todo.id,title:t});
const parent=await post(`/boards/${bid}/cards`,{columnId:doing.id,title:'부모'});
await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'하위',parentId:parent.id});
const order=async()=>((await (await A.request.get(base+'/api/boards/'+bid)).json()).cards).filter(x=>x.columnId===todo.id&&x.parentId===null).map(x=>x.title);
const titles=()=>A.locator(`section.column[aria-label="할 일"] > ul > li.card .card-title`).allTextContents();
const box=t=>A.locator('section.column li.card',{has:A.locator('.card-title',{hasText:new RegExp(`^${t}$`)})}).boundingBox();
/** Lifts a card and lets it go at `to`, moving there slowly as a hand does. */
const drag=async(t,to)=>{const a=await box(t);await A.mouse.move(a.x+60,a.y+20);await A.mouse.down();await A.mouse.move(a.x+66,a.y+28,{steps:3});await A.mouse.move(to.x,to.y,{steps:25});await A.waitForTimeout(250);await A.mouse.up();await A.waitForTimeout(500)}; // as long as the drop takes
await A.goto(base+'/b/'+bid);await A.locator('.card').first().waitFor();
const start=await order();

await step('위의 카드를 아래로: 카드 위에서 놓기',async()=>{
  assert.deepEqual(start,['가','나','다','라']);
  const z=await box('다');await drag('가',{x:z.x+60,y:z.y+z.height-6});
  await until(titles,['나','다','가','라']);await until(order,['나','다','가','라']);
});
await step('아래로: 두 카드 사이 틈에서 놓기',async()=>{
  const x=await box('가'),y=await box('라');await drag('나',{x:x.x+60,y:(x.y+x.height+y.y)/2});
  await until(order,['다','가','나','라']);
});
await step('위로도 여전히',async()=>{
  const z=await box('다');await drag('라',{x:z.x+60,y:z.y+4});
  await until(order,['라','다','가','나']);
});
await step('맨 아래 빈 곳에서 놓으면 맨 끝으로',async()=>{
  const z=await box('나');await drag('라',{x:z.x+60,y:z.y+z.height+80});
  await until(order,['다','가','나','라']);
});
await step('맨 위 카드 위에서 놓으면 맨 앞으로: 다른 칸 카드의 하위 작업은 끼지 않음',async()=>{
  const z=await box('다');await drag('나',{x:z.x+60,y:z.y+4});
  await until(order,['나','다','가','라']);
});
await step('끄는 동안 카드가 원래 자리로 튀지 않음',async()=>{
  // Moving 나 down slowly over the gaps, 다 goes up once and never back.
  const a=await box('나'),z=await box('가');
  await A.mouse.move(a.x+60,a.y+20);await A.mouse.down();await A.mouse.move(a.x+66,a.y+28,{steps:3});
  const tops=[];
  for(let i=1;i<=24;i++){await A.mouse.move(a.x+60,a.y+20+(z.y+z.height-4-a.y-20)*i/24);await A.waitForTimeout(30);tops.push((await box('다')).y)}
  await A.mouse.up();
  const ups=tops.filter((y,i)=>i&&y<tops[i-1]-5).length,downs=tops.filter((y,i)=>i&&y>tops[i-1]+5).length;
  assert.equal(downs,0,`다 jumped back: ${tops.map(Math.round).join(',')}`);
  assert.ok(ups<=1,`다 moved ${ups} times: ${tops.map(Math.round).join(',')}`);
  await until(order,['다','가','나','라']);
});
assert.deepEqual(errs.filter(e=>!e.includes('502')),[]);
await b.close();
