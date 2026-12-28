import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555';
const b=await chromium.launch({channel:'chrome'});
const errs=[];const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR',permissions:['clipboard-read','clipboard-write']});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`rfail-${++n}.png`})}};
const until=async(f,exp,n=40)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const H={'x-mira':'1'};const req=async(who,m,u,d)=>(await who.request.fetch(base+'/api'+u,{method:m,headers:H,data:d})).json();
await A.request.post(base+'/api/setup',{headers:H,data:{name:'김서연',email:'a@example.com',password:'password-1'}});
const {token}=await req(A,'POST','/invites');const c2=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const B=await c2.newPage();B.setDefaultTimeout(5000);B.on('pageerror',e=>errs.push('PAGE '+e));
await c2.request.post(base+'/api/invites/'+token,{headers:H,data:{name:'박준호',email:'b@example.com',password:'password-2'}});
const mate=(await (await c2.request.get(base+'/api/me')).json()).user.id;
const {id:bid}=await req(A,'POST','/boards',{name:'웹사이트 개편', isPublic: true });const bd=await req(A,'GET','/boards/'+bid);const [todo,doing,done]=bd.columns;

// Days around today, as the app counts them: weeks start on Monday.
const day=d=>[d.getFullYear(),d.getMonth()+1,d.getDate()].map(x=>String(x).padStart(2,'0')).join('-');
const now=new Date();const mon=new Date(now.getFullYear(),now.getMonth(),now.getDate()-((now.getDay()+6)%7));
const at=k=>day(new Date(mon.getFullYear(),mon.getMonth(),mon.getDate()+k));
const add=async(title,o={})=>{const card=await req(A,'POST',`/boards/${bid}/cards`,{columnId:todo.id,title,...(o.parentId&&{parentId:o.parentId})});
 if(o.start||o.due)await req(A,'PATCH',`/cards/${card.id}`,{startDate:o.start??null,dueDate:o.due??null});if(o.priority)await req(A,'PATCH',`/cards/${card.id}`,{priority:o.priority});
 if(o.column)await req(A,'POST',`/cards/${card.id}/move`,{columnId:o.column.id});if(o.to)await req(A,'PATCH',`/cards/${card.id}`,{assigneeId:o.to});return card};
const main=await add('결제 오류 재현',{start:at(0),due:at(6),column:doing,priority:'high'});
await add('로그 모으기',{parentId:main.id,column:done});await add('업체에 문의',{parentId:main.id});
await add('랜딩 페이지 문구',{start:at(8),due:at(10),to:mate});
await add('지난주 마감 일',{start:at(-5),due:at(-3),priority:'urgent'});
await add('두 주에 걸친 일',{start:at(2),due:at(9)});
await add('끝낸 일',{start:at(0),due:at(6),column:done});
await add('날짜 없는 일');
await add('다다음 주 일',{start:at(15),due:at(17)});

const R=A.locator('.report');const table=i=>R.locator('section[data-section]').nth(i);
const rows=async i=>table(i).locator('tbody tr').evaluateAll(t=>t.map(r=>[...r.querySelectorAll('td')].slice(1,5).map(d=>{const k=d.cloneNode(true);k.querySelectorAll('.avatar').forEach(x=>x.remove());return k.textContent.trim().replace(/\s+/g,' ')}).join(' | ')));
const short=k=>{const d=at(k);return `${Number(d.slice(5,7))}/${Number(d.slice(8))}`};
/** Today, from Monday: a card made without dates starts on the day it was made. */
const made=(now.getDay()+6)%7;

await step('띠에서 열어도 띠는 그대로, 두 주의 표',async()=>{await A.goto(base+`/b/${bid}`);await A.locator('.overview').waitFor();
 await A.locator('.strip').getByLabel('주간 보고').click();await R.waitFor();await until(()=>A.locator('.workspace').getAttribute('data-pushed'),null);
 await until(async()=>(await R.locator('section[data-section] > h3').allInnerTexts()).map(x=>x.replace(/\s+/g,' ')),[`이번 주 할 일 ${short(0)}(월) – ${short(4)}(금) 5`,`다음 주 할 일 ${short(7)}(월) – ${short(11)}(금) 2`]);
 assert.deepEqual(await rows(0),[`결제 오류 재현 | 김서연 | ${doing.name} | ${short(0)} – ${short(6)}`,`지난주 마감 일 | 김서연 | ${todo.name}지연 | ${short(-5)} – ${short(-3)}`,`두 주에 걸친 일 | 김서연 | ${todo.name} | ${short(2)} – ${short(9)}`,`날짜 없는 일 | 김서연 | ${todo.name} | ${short(made)} – 미정`,`끝낸 일 | 김서연 | ${done.name} | ${short(0)} – ${short(6)}`]);
 assert.deepEqual(await rows(1),[`두 주에 걸친 일 | 김서연 | ${todo.name} | ${short(2)} – ${short(9)}`,`랜딩 페이지 문구 | 박준호 | ${todo.name} | ${short(8)} – ${short(10)}`]);
 assert.equal(await table(0).locator('tbody tr').first().locator('.report-progress').innerText(),'1/2','하위 작업 진행');
 assert.equal(await table(0).locator('tbody tr').nth(1).locator('.report-priority').innerText(),'긴급');
 await A.waitForTimeout(600);await A.screenshot({path:'re1-report.png'})});

await step('메모: 담당자가 쓰고, 새로 고쳐도 남음',async()=>{
 const box=table(0).locator('tbody tr').first().locator('textarea');await box.click();await A.keyboard.type('재현 완료, 원인은 연결 제한');await A.locator('.report h2').click();
 await A.waitForTimeout(500);await A.reload();await R.waitFor();await until(()=>table(0).locator('tbody tr').first().locator('textarea').inputValue(),'재현 완료, 원인은 연결 제한');
 assert.equal(await table(1).locator('tbody tr').first().locator('textarea').inputValue(),'','주마다 따로')});

await step('다른 사람은 읽기만, 내 일만 보기',async()=>{await B.goto(base+`/b/${bid}/report`);await B.locator('.report').waitFor();const r0=B.locator('.report section[data-section]').first();
 await until(()=>r0.locator('tbody tr').first().locator('.report-note').innerText(),'재현 완료, 원인은 연결 제한');assert.equal(await r0.locator('tbody tr').first().locator('textarea').count(),0);
 await B.getByRole('button',{name:'내 일만'}).click();await until(()=>B.locator('.report tbody tr').count(),1);assert.match(await B.locator('.report tbody tr').innerText(),/랜딩 페이지 문구/);
 await B.locator('.report section[data-section]').first().getByText('내가 맡은 이번 주에 할 일이 없습니다',{exact:false}).waitFor();
 await B.locator('.report tbody tr').first().locator('textarea').fill('다음 주 화요일 시안');await B.locator('.report h2').click();
 await until(async()=>(await req(A,'GET',`/report-notes?weeks=${at(7)}&ids=${(await req(A,'GET','/boards/'+bid)).cards.find(x=>x.title==='랜딩 페이지 문구').id}`)).map(x=>x.body),['다음 주 화요일 시안'])});

await step('표 복사: 메일과 엑셀에 붙일 수 있게',async()=>{await R.getByRole('button',{name:'표 복사'}).click();await A.locator('.toasts').getByText('표를 복사했습니다',{exact:false}).waitFor();
 const text=await A.evaluate(()=>navigator.clipboard.readText());const lines=text.replace(/^이번 주:[^\n]*\n다음 주:[^\n]*\n\n/,'').split('\n');
 assert.equal(lines[1],'#\t작업\t담당자\t상태\t기간\t우선순위\t하위 작업\t메모');assert.match(lines[2],/^#\d+\t결제 오류 재현\t김서연\t진행 중\t.+\t높음\t1\/2\t재현 완료, 원인은 연결 제한$/);assert.match(text,/다음 주 할 일/);assert.match(text,/랜딩 페이지 문구\t박준호\t할 일\t.+\t보통\t\t다음 주 화요일 시안/)});

await step('AI 한 줄 정리: 처음 볼 때 쓰고, 서버에 남고, 배치도 같은 표를 읽고, 표 복사에도 들어감',async()=>{const L=R.locator('.report-line'),said='이번 주: 결제 오류가 지연되고 있고 랜딩 문구를 진행 중입니다.\n다음 주: 예정된 일이 없습니다.';
 const weekly=async()=>(await (await fetch('http://localhost:4666/log')).json()).filter(x=>/주간 보고를 짧게 정리/.test(x.system));
 await until(()=>L.locator('.report-line-text').innerText(),said,80);
 // Written when the report was first opened; the memos were written after that.
 const stored=()=>req(A,'GET',`/boards/${bid}/summaries/weekly`);
 if(await L.getByText('표가 바뀌었습니다',{exact:false}).count()){const was=(await stored()).writtenAt;await L.getByRole('button',{name:'다시 쓰기'}).click();await until(async()=>(await stored()).writtenAt!==was&&await L.getByText('표가 바뀌었습니다',{exact:false}).count()===0,true,80)}
 const last=(await weekly()).at(-1);assert.match(last.prompt,/## 이번 주 할 일 \(.+?\): 5개, 완료 1개, 지연 1개\n- #\d+ 결제 오류 재현 \| 담당 김서연 \| 진행 중 \|/);assert.match(last.prompt,/재현 완료, 원인은 연결 제한/);assert.match(last.prompt,/- #\d+ 날짜 없는 일 \| 담당 김서연 \| 시작 전 \| 기간 \d+\/\d+ – 미정$/m,'종료일이 없으면 미정');
 const count=(await weekly()).length;await A.reload();await R.waitFor();await until(()=>L.locator('.report-line-text').innerText(),said);await A.waitForTimeout(300);assert.equal(await L.getByText('표가 바뀌었습니다',{exact:false}).count(),0);assert.equal((await weekly()).length,count,'not written again on opening');
 const kept=await stored();assert.equal(kept.text,said,'kept on the server');
 await req(A,'POST','/summary-batch/run');await until(async()=>{const {last}=await req(A,'GET','/summary-batch');return !!last&&!last.isRunning},true,80);assert.equal((await stored()).writtenAt,kept.writtenAt,'the batch reads the same tables as the page, and leaves it');
 await R.getByRole('button',{name:'표 복사'}).click();await A.locator('.toasts').getByText('표를 복사했습니다',{exact:false}).waitFor();const text=await A.evaluate(()=>navigator.clipboard.readText());assert.match(text,/^이번 주: 결제 오류가 지연되고[^\n]*\n다음 주: 예정된 일이 없습니다\.\n\n이번 주 할 일/);await A.screenshot({path:'re3-line.png'})});

await step('닫으면 보드가 돌아옴, 다크',async()=>{await A.locator('.strip').getByLabel('AI 요약').click();await A.locator('.overview:not(.report)').waitFor();await until(()=>A.locator('.workspace').getAttribute('data-pushed'),null);
 await A.emulateMedia({colorScheme:'dark'});await A.locator('.strip').getByLabel('주간 보고').click();await R.waitFor();await A.waitForTimeout(700);await A.screenshot({path:'re2-dark.png'});await A.emulateMedia({colorScheme:'light'})});

await step('내 보드: 보드 전체에는 남에게 맡긴 일도, 내 일만에는 없음',async()=>{const own=(await req(A,'GET','/boards')).find(x=>x.isPersonal);await A.goto(base+`/b/${own.id}/report`);const R=A.locator('.report');await R.waitFor();
 await R.getByRole('button',{name:'보드 전체'}).click();const next=R.getByRole('region',{name:'다음 주 할 일'});const row=next.locator('tr',{hasText:'랜딩 페이지 문구'});await row.waitFor();
 assert.match(await row.innerText(),/박준호/);assert.match(await row.innerText(),/웹사이트 개편/,'어느 보드의 일인지');assert.match(await row.innerText(),/할 일/,'그 보드의 상태');await A.screenshot({path:'re4-own.png'});
 await R.getByRole('button',{name:'내 일만'}).click();await until(()=>next.locator('tr',{hasText:'랜딩 페이지 문구'}).count(),0);await R.getByRole('button',{name:'보드 전체'}).click()});

console.log('errors',errs);await b.close();
