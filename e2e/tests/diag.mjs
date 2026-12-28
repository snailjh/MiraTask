import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const c=await b.newContext({viewport:{width:1440,height:900},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(8000);const errs=[];A.on('pageerror',e=>errs.push('PAGE '+e));A.on('console',m=>m.type()==='error'&&errs.push(m.text()));
const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,String(e.message).slice(0,400));await A.screenshot({path:'dgfail.png'})}};
const req=async(m,u,d)=>{const r=await A.request.fetch(base+'/api'+u,{method:m,headers:H,data:d});assert.ok(r.ok(),u+' '+r.status());return r.json().catch(()=>null)};
await req('POST','/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const boards=await req('GET','/boards');const own=boards[0];const {columns}=await req('GET','/boards/'+own.id);
const code=t=>({type:'codeBlock',attrs:{language:'mermaid'},content:[{type:'text',text:t}]});
const wide='flowchart LR\n'+Array.from({length:9},(_,i)=>`  S${i}[${i+1}단계 업무 처리] --> S${i+1}[${i+2}단계 업무 처리]`).join('\n');
const tall='flowchart TD\n'+Array.from({length:12},(_,i)=>`  T${i}[${i+1}번째 확인 항목] --> T${i+1}[${i+2}번째 확인 항목]`).join('\n');
const seq='sequenceDiagram\n  participant 고객\n  participant 영업\n  participant 개발\n  participant 운영\n  고객->>영업: 견적 요청\n  영업->>개발: 일정 문의\n  개발-->>영업: 3주 소요\n  영업-->>고객: 견적서 전달\n  고객->>운영: 계약 체결';
const small='flowchart LR\n  A[요청] --> B[검토] --> C[승인]';
const card=await req('POST',`/boards/${own.id}/cards`,{columnId:columns[0].id,title:'다이어그램'});
await req('PATCH','/cards/'+card.id,{description:{type:'doc',content:[code(wide),code(tall),code(seq),code(small)]}});
await step('카드 폭에 맞추되 85%보다 작게 줄이지 않고, 넓으면 옆으로 스크롤',async()=>{
  await A.goto(base+`/b/${own.id}/${card.number}`);
  const pics=A.locator('.drawing-picture svg');await pics.nth(3).waitFor();await A.waitForTimeout(500);
  const sizes=[];
  for(let i=0;i<4;i++)sizes.push(await pics.nth(i).evaluate(e=>{const v=e.viewBox.baseVal,box=e.getBoundingClientRect(),holder=e.parentElement;return {w:box.width/v.width,h:box.height/v.height,scrolls:holder.scrollWidth>holder.clientWidth}}));
  console.log(JSON.stringify(sizes));
  const font=await pics.nth(1).evaluate(e=>parseFloat(getComputedStyle(e.querySelector('.nodeLabel')).fontSize));
  assert.ok(font>=15,`the letters of a flow chart are as large as the text around them, not ${font}px`);
  for(const [i,s] of sizes.entries()){assert.ok(s.w>=0.84&&s.h>=0.84,`diagram ${i} is not made too small`)}
  assert.deepEqual(sizes.map(s=>s.scrolls),[true,false,true,false],'those that do not fit scroll');
  assert.ok(sizes[1].h>0.99,'a tall one is shown whole');
  await A.locator('.drawing').nth(1).scrollIntoViewIfNeeded();await A.screenshot({path:'dg1.png'});
});
await step('크게 보기는 카드에서보다 크게, 창보다 크면 스크롤',async()=>{
  for(let i=0;i<4;i++){
    const drawing=A.locator('.drawing').nth(i);await drawing.scrollIntoViewIfNeeded();
    const inCard=await drawing.locator('.drawing-picture svg').evaluate(e=>e.getBoundingClientRect().width/e.viewBox.baseVal.width);
    await drawing.hover();await drawing.getByRole('button',{name:'크게 보기'}).click();
    const viewer=A.getByRole('dialog',{name:'다이어그램 크게 보기'});await viewer.waitFor();
    const big=await viewer.locator('svg').evaluate(e=>e.getBoundingClientRect().width/e.viewBox.baseVal.width);
    assert.ok(big>=1.24&&big>inCard,`diagram ${i}: ${big.toFixed(2)} in the viewer, ${inCard.toFixed(2)} on the card`);
    if(i===1)await A.screenshot({path:'dg3.png'});
    await A.keyboard.press('Escape');await viewer.waitFor({state:'detached'});
  }
});
console.log('errors',errs);await b.close();
