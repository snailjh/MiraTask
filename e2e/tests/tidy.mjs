import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`tdfail-${++n}.png`})}};
const until=async(f,exp,n=60)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,100))}assert.deepEqual(v,exp)};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {token}=await post('/invites');const c2=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const B=await c2.newPage();B.setDefaultTimeout(5000);await B.request.post(base+'/api/invites/'+token,{headers:H,data:{name:'박준호',email:'b@example.com',password:'password-2'}});
const {id:bid}=await post('/boards',{name:'웹사이트 개편', isPublic:true});const {columns:[todo]}=await (await A.request.get(base+'/api/boards/'+bid)).json();
const me=(await (await A.request.get(base+'/api/me')).json()).user.id;
const P=t=>({type:'paragraph',content:[{type:'text',text:t}]});
const {id:cid,number}=await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'결제 오류 재현',assigneeId:me});
const file=await (await A.request.post(base+`/api/cards/${cid}/files?name=${encodeURIComponent('결제 화면.png')}`,{headers:{...H,'content-type':'image/png'},data:readFileSync(process.env.E2E_FILES+'/결제 화면.png')})).json();
const messy=[P('결제 요청이 간헐적으로 실패함 원인 찾는중'),P('7월 12건 8월 30건 9월 21건 실패'),P('접수하면 재현, 재현되면 수정 아니면 추가 정보 요청, 수정후 배포'),{type:'image',attrs:{file:file.id,name:'결제 화면.png'}},{type:'taskList',content:[{type:'taskItem',attrs:{checked:true},content:[P('로그 수집')]},{type:'taskItem',attrs:{checked:false},content:[P('재현 스크립트')]}]}];
const setBody=content=>A.request.patch(base+'/api/cards/'+cid,{headers:H,data:{description:{type:'doc',content}}});
await setBody(messy);
const d=A.locator('.card-panel'),text=d.locator('.tiptap'),tool=A.getByRole('button',{name:'AI로 본문 정리'});
const blocks=()=>text.evaluate(e=>[...e.children].filter((x,i,a)=>!(i===a.length-1&&x.tagName==='P'&&!x.textContent)).map(x=>x.matches('[data-type=taskList]')?'checks:'+[...x.querySelectorAll('li')].map(l=>l.dataset.checked).join(','):x.tagName==='P'||/^H\d$/.test(x.tagName)?x.tagName+' '+x.textContent:x.querySelector('img')?'IMG':x.matches('.drawing')?(x.querySelector('pre')?.textContent.trim().startsWith('{')?'CHART':'DIAGRAM'):x.querySelector('table')||x.tagName==='TABLE'?'TABLE':x.tagName));

await step('띠의 버튼 하나로 본문 전체를 정리: 제목, 표, 차트, 다이어그램, 그림과 체크 유지',async()=>{await A.goto(base+`/b/${bid}/${number}`);await text.getByText('원인 찾는중').waitFor();const before=await blocks();
 await tool.click();await d.locator('.ai-run').waitFor();await A.screenshot({path:'td1-run.png'});
 await until(()=>d.locator('.ai-run').count(),0,100);await A.waitForTimeout(400);await A.screenshot({path:'td2-done.png'});
 const after=await blocks();console.log('     ',JSON.stringify(after));
 assert.deepEqual(after.filter(x=>/^H\d/.test(x)),['H2 개요','H2 월별 실패','H2 처리 절차','H3 확인한 것'],'카드 제목은 본문 제목으로 쓰지 않음');
 assert.equal(after[0],'P 9월 점검','제목에 붙은 말은 남음');
 assert.ok(after.includes('P 결제 요청이 간헐적으로 실패합니다. → 원인을 찾는 중입니다.'),'수식 화살표는 글자로');
 const at=x=>after.indexOf(x);assert.equal(after[at('H2 월별 실패')+1],'TABLE');assert.equal(after[at('H2 월별 실패')+2],'CHART','표 아래에 차트');
 assert.equal(after[at('H2 처리 절차')+2],'DIAGRAM','분기가 있는 절차 아래에 다이어그램');
 assert.equal(after[at('H3 확인한 것')+1],'IMG','그림은 그 자리에');assert.equal(after.at(-1),'checks:true,false');
 await until(async()=>(await (await A.request.get(base+'/api/cards/'+cid)).json()).description.content.some(x=>x.attrs?.language==='chart'),true);
 const chart=JSON.parse((await (await A.request.get(base+'/api/cards/'+cid)).json()).description.content.find(x=>x.attrs?.language==='chart').content[0].text);
 assert.deepEqual([chart.type,chart.labels,chart.datasets[0].data],['line',['7월','8월','9월'],[12,30,21]],'표의 숫자 그대로');
 await A.locator('.toasts').getByText('본문을 정리했습니다').waitFor();
 // 저장되고, 한 번에 되돌림
 await until(async()=>(await (await A.request.get(base+'/api/cards/'+cid)).json()).description.content.some(x=>x.type==='heading'),true);
 await A.keyboard.press('Meta+z');await until(blocks,before);await A.keyboard.press('Meta+Shift+z');await until(async()=>(await blocks()).length,after.length)});

await step('정리 중에는 Esc로 취소, 본문을 고쳐도 취소: 본문은 그대로',async()=>{await A.waitForTimeout(1000);await setBody([P('천천히 정리할 글입니다'),P('둘째 줄')]);await A.reload();await text.getByText('둘째 줄').waitFor();const before=await blocks();
 await tool.click();await d.locator('.ai-run').getByText('정리하고 있어요').waitFor();await A.keyboard.press('Escape');await until(()=>d.locator('.ai-run').count(),0);await A.waitForTimeout(300);assert.deepEqual(await blocks(),before);assert.ok(await d.isVisible(),'Esc가 카드를 닫지 않음');
 await tool.click();await d.locator('.ai-run').getByText('정리하고 있어요').waitFor();await text.getByText('둘째 줄').click();await A.keyboard.type('!');await until(()=>d.locator('.ai-run').count(),0);await A.waitForTimeout(2500);assert.deepEqual(await blocks(),['P 천천히 정리할 글입니다','P 둘째 줄!'])});

await step('빈 본문은 알림만, 버전 기록 화면에서 눌러도 카드로 와서 정리',async()=>{await A.waitForTimeout(1000);await setBody([{type:'paragraph'}]);await A.reload();await d.waitFor();await tool.click();await A.locator('.toasts').getByText('정리할 본문이 없습니다').waitFor();await A.waitForTimeout(1000);
 await setBody(messy);await A.reload();await text.getByText('원인 찾는중').waitFor();await A.goto(base+`/b/${bid}/${number}/versions`);await A.locator('.card-page').waitFor();await tool.click();await d.locator('.ai-run').waitFor();await until(()=>d.locator('.ai-run').count(),0,100);await until(async()=>(await blocks()).includes('H2 개요'),true)});

await step('고칠 수 없는 사람에게는 버튼이 없음',async()=>{await B.goto(base+`/b/${bid}/${number}`);await B.locator('.card-panel .tiptap').waitFor();assert.equal(await B.getByRole('button',{name:'AI로 본문 정리'}).count(),0);assert.ok(await B.getByRole('link',{name:'본문 버전 기록'}).count()>0)});

console.log('console errors:',[...new Set(errs)]);await b.close();
