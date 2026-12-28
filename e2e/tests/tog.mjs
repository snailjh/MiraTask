import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// A step begins together with the one before it ("함께 시작"): it does not wait for its end, drawn dashed. The critical
// path is marked only once some steps have days to spare.
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:860},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,10).join('\n    '));await A.screenshot({path:`tfail-${++n}.png`})}};
const until=async(f,exp,n=40)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const req=async(m,u,d)=>{const r=await A.request.fetch(base+'/api'+u,{method:m,headers:H,data:d});assert.ok(r.ok(),u+' '+r.status()+' '+await r.text());return r.json().catch(()=>null)};
await req('POST','/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const t=await req('POST','/processes',{name:'행사 준비'});
const S=(id,title,days,after=[])=>({id,title,note:'',assigneeId:1,days,after});
await req('PATCH','/processes/'+t.id,{isRepeated:true,steps:[S(1,'장소 예약',2),S(2,'안내문 작성',1,[1]),S(3,'물품 준비',3,[2]),S(4,'행사',1,[3])]});
const slacks=()=>A.locator('.flow-node .slack-mark').allInnerTexts();
const dashed=()=>A.locator('.flow-sheet > svg > path[data-together]').count();
const stored=async()=>(await req('GET','/processes')).find(p=>p.id===t.id).steps.map(s=>s.together??[]);
const node=t=>A.locator('.flow-node button',{hasText:t}).first();

await step('한 줄이면 모두 크리티컬 패스',async()=>{
  await A.goto(base+'/templates/'+t.id);await A.locator('.flow-node').first().waitFor();
  await A.locator('.flow-facts .critical-key').waitFor();
  assert.equal(await A.locator('.flow-node[data-critical]').count(),4);
  await node('안내문').click();await A.getByText('크리티컬 패스에 있는 단계').waitFor();
  await A.screenshot({path:'t1-line.png'});
});
await step('일반 작업으로 바꾸면 흐름은 그대로, 다음 연결이 점선',async()=>{
  await A.getByRole('button',{name:'일반 작업으로 바꾸기'}).click();
  await until(slacks,['여유 3일']);await until(dashed,1);
  await until(stored,[[],[],[2],[]]);
  await A.locator('.flow-facts .critical-key').waitFor();assert.equal(await A.locator('.flow-node[data-critical]').count(),3);
  await A.waitForTimeout(300);await A.screenshot({path:'t2-together.png'});
});
await step('단계 창에서 연결 종류 바꾸기',async()=>{
  await A.keyboard.press('Escape');await node('물품').click();
  const kind=A.getByRole('button',{name:'안내문 작성: 함께 시작'});await kind.waitFor();
  assert.equal(await kind.getAttribute('aria-pressed'),'true');
  await A.screenshot({path:'t3-kind.png'});
  await kind.click();await A.getByRole('button',{name:'안내문 작성: 끝나야 시작'}).waitFor();
  await until(dashed,0);await until(slacks,[]);await until(stored,[[],[],[],[]]);
  await until(()=>A.locator('.flow-node[data-critical]').count(),4);
  await A.getByRole('button',{name:'안내문 작성: 끝나야 시작'}).click();await until(dashed,1);await until(stored,[[],[],[2],[]]);
});
await step('보드: 함께 시작하는 카드는 앞 단계가 진행 중이어도 시작',async()=>{
  const r=await req('POST',`/processes/${t.id}/run`,{name:'봄 행사',startDate:'2026-12-14', isPublic: true });
  const board=await req('GET','/boards/'+r.boardId);
  const byTitle=x=>board.cards.find(c=>c.title===x);
  assert.deepEqual(byTitle('물품 준비').together,[byTitle('안내문 작성').id]);
  const [,doing]=board.columns;
  await req('POST',`/cards/${byTitle('장소 예약').id}/move`,{columnId:board.columns.find(k=>k.isDone).id});
  await req('POST',`/cards/${byTitle('물품 준비').id}/move`,{columnId:doing.id});
  await A.goto(base+'/b/'+r.boardId+'/process');await A.locator('.flow-node').first().waitFor();
  await until(dashed,1);
  await A.getByRole('button',{name:'일정',exact:true}).click();await A.locator('.gantt').waitFor();
  await until(()=>A.locator('.gantt-back path[data-together]').count(),1);
  await A.waitForTimeout(300);await A.screenshot({path:'t4-gantt.png'});
});
assert.deepEqual(errs,[]);
await b.close();
