import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555';
const b=await chromium.launch({channel:'chrome'});
const errs=[];const c=await b.newContext({viewport:{width:1400,height:900},locale:'ko-KR',permissions:['clipboard-read','clipboard-write']});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`wfail-${++n}.png`})}};
const until=async(f,exp,n=40)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const H={'x-mira':'1'};const req=async(who,m,u,d)=>(await who.request.fetch(base+'/api'+u,{method:m,headers:H,data:d})).json();
await A.request.post(base+'/api/setup',{headers:H,data:{name:'김서연',email:'a@example.com',password:'password-1'}});
// The 주간업무 form is off on a new server, being made for Korean public offices.
await req(A,'PUT','/features',{workReport:true});
const {token}=await req(A,'POST','/invites');const c2=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});
await c2.request.post(base+'/api/invites/'+token,{headers:H,data:{name:'박준호',email:'b@example.com',password:'password-2'}});
const mate=(await (await c2.request.get(base+'/api/me')).json()).user.id;

// The team board has only its own people; the other board everyone.
const {id:bid}=await req(A,'POST','/boards',{name:'데이터·성과관리실',isPublic:false});const bd=await req(A,'GET','/boards/'+bid);const [todo,doing,done]=bd.columns;
const {id:other}=await req(A,'POST','/boards',{name:'연구 지원', isPublic: true });const od=await req(A,'GET','/boards/'+other);

const day=d=>[d.getFullYear(),d.getMonth()+1,d.getDate()].map(x=>String(x).padStart(2,'0')).join('-');
const now=new Date();const mon=new Date(now.getFullYear(),now.getMonth(),now.getDate()-((now.getDay()+6)%7));
const at=k=>day(new Date(mon.getFullYear(),mon.getMonth(),mon.getDate()+k));
// The page's clock stands on that Monday, the start of the week the days are counted from, whatever day it runs.
await c.clock.setFixedTime(new Date(mon.getFullYear(),mon.getMonth(),mon.getDate(),10));
const slash=k=>{const d=at(k);return `${Number(d.slice(5,7))}/${Number(d.slice(8))}`};
const dot=k=>{const d=at(k);return `${Number(d.slice(5,7))}. ${Number(d.slice(8))}.`};
const add=async(title,o={})=>{const board=o.board??bid;const cols=board===bid?bd.columns:od.columns;
 const card=await req(A,'POST',`/boards/${board}/cards`,{columnId:cols[0].id,title,...(o.parentId&&{parentId:o.parentId})});
 if(o.start||o.due)await req(A,'PATCH',`/cards/${card.id}`,{startDate:o.start??null,dueDate:o.due??null});
 if(o.done)await req(A,'POST',`/cards/${card.id}/move`,{columnId:cols[2].id});else if(o.doing)await req(A,'POST',`/cards/${card.id}/move`,{columnId:cols[1].id});
 if(o.to)await req(A,'PATCH',`/cards/${card.id}`,{assigneeId:o.to});if(o.body)await req(A,'PATCH',`/cards/${card.id}`,{description:o.body});return card};
const said=(...items)=>({type:'doc',content:[{type:'heading',attrs:{level:2},content:[{type:'text',text:'보고'}]},{type:'bulletList',content:items.map(t=>({type:'listItem',content:[{type:'paragraph',content:[{type:'text',text:t}]}]}))}]});
const me=(await req(A,'GET','/me')).user.id;
const task=await add('성과 지표 정비',{start:at(-7),due:at(11),doing:true,to:me});
await add('지표 초안',{parentId:task.id,start:at(0),due:at(2),to:me,body:said('지표 12종 정의')});
await add('검토 회의',{parentId:task.id,start:at(8),due:at(9),to:me});
await add('통계 자료 갱신',{start:at(1),due:at(3),to:me});
await add('연구 지원 업무',{board:other,start:at(0),due:at(4),to:me});
await add('남의 업무',{board:other,start:at(0),due:at(4),to:mate});

const W=A.locator('.work-report');
const lines=()=>W.locator('.work-table tbody tr:not(.work-gap)').evaluateAll(t=>t.map(r=>[...r.querySelectorAll('td:not(.work-team):not(.work-order)')].map(d=>(d.querySelector('input')?.value??[...d.childNodes].filter(n=>!n.classList?.contains('work-ai')).map(n=>n.textContent).join('')).trim().replace(/\s+/g,' ')).join(' | ').replace(/ +$/,'')));

await step('주간 보고에서 주간업무로: 두 기간과 ◇ - ㆍ 줄',async()=>{await A.goto(base+`/b/${bid}/report`);await A.locator('.report').waitFor();
 await A.getByRole('button',{name:'주간업무'}).click();await W.waitFor();
 assert.deepEqual(await W.locator('.work-table th').allInnerTexts(),['',`(${dot(0)} ~ ${dot(4)})`,'완료일정',`(${dot(7)} ~ ${dot(11)})`,'완료일정','담당','']);
 await until(lines,[
  `◇ 통계 자료 갱신 | ${slash(3)} |  |  | 김서연`,
  `◇ 성과 지표 정비 | 계속 | ◇ 성과 지표 정비 | ${slash(11)} | 김서연`,
  `- #2 지표 초안 | ${slash(2)} | - #3 검토 회의 | ${slash(9)}`,
  'ㆍ 지표 12종 정의 |  |  |',
 ]);
 assert.equal((await W.locator('.work-team').innerText()).replace(/\s+/g,''),'데이터·성과관리실','부서 칸');
 assert.equal(await A.getByRole('group',{name:'보고 범위'}).count(),0,'카드 표의 범위는 숨김');
 assert.equal(await W.locator('a.work-card').first().getAttribute('href'),`/b/${bid}/2`,'하위 작업 줄은 그 카드로');assert.equal(await W.locator('.work-card svg').count(),2,'하위 작업 표시');
 await A.waitForTimeout(400);await A.screenshot({path:'w1-work.png'})});

await step('다른 보드를 더하면 우리 팀 담당만 들어오고, 모두에게 남음',async()=>{
 await W.getByRole('button',{name:'보드 추가'}).click();await W.locator('.menu-panel').getByRole('button',{name:'연구 지원'}).click();
 await until(async()=>(await lines()).at(-1),`◇ 연구 지원 업무 | ${slash(4)} |  |  | 김서연`);
 assert.ok(!(await lines()).some(l=>l.includes('남의 업무')),'다른 사람이 맡은 일은 빠짐');
 await W.getByLabel('우리 팀 담당만').click();await until(async()=>(await lines()).some(l=>l.includes('남의 업무')),true);
 await W.getByLabel('우리 팀 담당만').click();await until(async()=>(await lines()).some(l=>l.includes('남의 업무')),false);
 assert.deepEqual((await req(A,'GET',`/boards/${bid}/work-report`)).sources,[{boardId:other,onlyOurs:true}])});

await step('완료일정 고쳐 쓰기와 순서 바꾸기가 남음',async()=>{
 const box=W.getByLabel('통계 자료 갱신 완료일정');await box.fill('12월 중');await box.press('Enter');
 await W.getByRole('button',{name:'통계 자료 갱신 아래로'}).click();
 await A.waitForTimeout(400);await A.reload();await W.waitFor();
 await until(async()=>(await lines()).filter(l=>l.startsWith('◇')).map(l=>l.split(' | ')[0]),['◇ 성과 지표 정비','◇ 통계 자료 갱신','◇ 연구 지원 업무']);
 assert.ok((await lines()).includes('◇ 통계 자료 갱신 | 12월 중 |  |  | 김서연'));
 assert.equal(await W.getByLabel('통계 자료 갱신 완료일정').getAttribute('data-written'),'true');
 await W.getByLabel('통계 자료 갱신 완료일정').fill('');await W.getByLabel('통계 자료 갱신 완료일정').press('Enter');
 await until(()=>W.getByLabel('통계 자료 갱신 완료일정').inputValue(),slash(3));
 assert.equal(await W.getByLabel('통계 자료 갱신 완료일정').getAttribute('data-written'),null)});

await step('기간: 뒤 기간을 2주로, 기준 주를 옮기기',async()=>{
 await W.getByLabel('뒤 기간').selectOption('2');await until(()=>W.locator('.work-table th').nth(3).innerText(),`(${dot(7)} ~ ${dot(18)})`);
 await W.getByRole('button',{name:'이전 주'}).click();await until(()=>W.locator('.work-table th').nth(1).innerText(),`(${dot(-7)} ~ ${dot(-3)})`);
 await W.getByRole('button',{name:'이번 주로'}).click();await until(()=>W.locator('.work-table th').nth(1).innerText(),`(${dot(0)} ~ ${dot(4)})`);
 await W.getByLabel('뒤 기간').selectOption('1')});

await step('표 복사: 한글에 붙일 표',async()=>{await W.getByRole('button',{name:'표 복사'}).click();await A.locator('.toasts').getByText('Ctrl+Alt+V(골라 붙이기)',{exact:false}).waitFor();
 const html=await A.evaluate(async()=>{const [item]=await navigator.clipboard.read();return (await item.getType('text/html')).text()});
 assert.match(html,/<td rowspan="7"[^>]*>데<br>이<br>터<br>·<br>성<br>과<br>관<br>리<br>실<\/td>/);
 assert.match(html,/◇ 통계 자료 갱신/);assert.match(html,/- 지표 초안/);assert.match(html,/ㆍ 지표 12종 정의/);assert.match(html,/background:#d9d9d9/);
 const text=await A.evaluate(()=>navigator.clipboard.readText());assert.equal(text.split('\n')[0],`\t(${dot(0)} ~ ${dot(4)})\t완료일정\t(${dot(7)} ~ ${dot(11)})\t완료일정\t담당`);
 await A.setContent(`<body style="padding:20px;background:#fff">${html}</body>`);await A.screenshot({path:'w2-pasted.png'})});

await step('AI 초안: 보고 목록이 없는 카드는 저절로 쓰고, 표에서 고치면 본문이 됨',async()=>{await A.goto(base+`/b/${bid}/report`);await W.waitFor();
 const card=await add('주간 회의 준비',{start:at(0),due:at(3),doing:true,to:me});
 await until(async()=>(await lines()).some(l=>l.startsWith('- 지표 목록 검토 | 12/15 | - 부서 의견 수렴')),true,120);
 assert.equal(await W.locator('.work-line[data-draft]').count(),3,'초안 줄은 따로 보임');
 const sent=(await (await fetch('http://localhost:4666/log')).json()).filter(x=>/## 카드: 주간 회의 준비/.test(x.prompt)).at(-1).prompt;
 assert.match(sent,/실적 기간은 /);assert.match(sent,/## 본문\n\(비어 있음\)/);
 assert.equal((await req(A,'GET',`/cards/${card.id}`)).description,null,'본문은 그대로');
 await A.screenshot({path:'w3-draft.png'});
 const box=W.getByLabel('부서 의견 수렴 고치기');await box.fill('부서 의견 정리');await box.press('Enter');
 await until(async()=>(await lines()).some(l=>/- 부서 의견 정리/.test(l)),true);await until(()=>W.locator('.work-line[data-draft]').count(),0);
 const body=(await req(A,'GET',`/cards/${card.id}`)).description;assert.deepEqual(body.content.map(b=>b.type),['heading','taskList']);
 assert.match(JSON.stringify(body),/부서 의견 정리/);assert.match(JSON.stringify(body),/지표 목록 검토 \(12\/15\)/,'날짜도 함께')});

await step('AI 보고 정리 창: 다시 써서 보여 주고, 넣으면 본문이 바뀜',async()=>{
 await until(()=>W.getByRole('button',{name:'연구 지원 업무 AI 보고 정리'}).count(),1);
 await W.getByRole('button',{name:'주간 회의 준비 AI 보고 정리'}).click();const D=A.getByRole('dialog',{name:'AI 보고 정리'});
 await until(()=>D.locator('.draft-list li').allInnerTexts().then(t=>t.map(x=>x.replace(/\s+/g,' ').trim())),['실적 - 지표 목록 검토 12/15','ㆍ 12종 확인','계획 - 부서 의견 수렴']);
 const sent=(await (await fetch('http://localhost:4666/log')).json()).filter(x=>/## 카드: 주간 회의 준비/.test(x.prompt)).at(-1).prompt;
 assert.match(sent,/## 지금의 보고 목록\n- \[x\] 지표 목록 검토 \(12\/15\)/,'지금 목록을 읽고 다시 씀');
 await D.getByRole('button',{name:'본문에 넣기'}).click();await A.locator('.toasts').getByText('보고 목록을 바꿨습니다',{exact:false}).waitFor();
 await until(async()=>(await lines()).some(l=>/- 부서 의견 수렴/.test(l)),true);
 await A.screenshot({path:'w4-after.png'})});

await step('AI가 쓰는 과제는 ◇ 옆에 표시: 쓰는 중 하나, 나머지는 대기, 다 쓰면 사라짐',async()=>{await A.goto(base+`/b/${bid}/report`);await W.waitFor();
 for(const t of ['느린 보고 가','느린 보고 나'])await add(t,{start:at(0),due:at(3),doing:true,to:me});
 const ai=W.locator('.work-ai');const states=async()=>(await ai.evaluateAll(e=>e.map(x=>x.dataset.state+':'+x.closest('td').textContent.replace(/AI.*/,'').trim()))).sort();
 await until(states,['now:◇ 느린 보고 가','waits:◇ 느린 보고 나'],80);
 assert.equal(await ai.first().innerText(),'AI 쓰는 중');await A.waitForTimeout(300);await A.screenshot({path:'w5-writing.png'});
 await until(states,['now:◇ 느린 보고 나'],120);
 await until(()=>ai.count(),0,120);await until(async()=>(await lines()).filter(l=>l.includes('ㆍ 천천히 쓴 줄')||l.includes('- 천천히 쓴 줄')).length,2);
 await W.getByRole('button',{name:'표 복사'}).click();assert.doesNotMatch(await A.evaluate(()=>navigator.clipboard.readText()),/AI 쓰는 중|AI 대기/,'표 복사에는 없음')});

await step('내 작업 보드에도 주간업무: 여러 보드의 내 카드, 부서 칸은 내 이름',async()=>{const own=(await req(A,'GET','/boards')).find(x=>x.isPersonal).id;
 await A.goto(base+`/b/${own}/report`);await W.waitFor();assert.equal(await A.getByRole('button',{name:'주간업무','exact':true}).getAttribute('aria-pressed'),'true');
 await until(async()=>{const l=await lines();return ['◇ 성과 지표 정비','◇ 연구 지원 업무','- #2 지표 초안'].every(t=>l.some(x=>x.includes(t)))&&!l.some(x=>x.includes('남의 업무'))},true);
 assert.equal((await W.locator('.work-team').innerText()).replace(/\s+/g,''),'김서연','부서 칸');
 assert.equal(await A.getByRole('group',{name:'가져올 보드'}).count(),0,'다른 보드를 더하지 않음');
 await W.getByRole('combobox').first().selectOption('2');await until(async()=>(await req(A,'GET',`/boards/${own}/work-report`)).weeks,[2,1]);
 await A.waitForTimeout(300);await A.screenshot({path:'w6-own.png'})});

await step('카드 표로 돌아가기',async()=>{await A.goto(base+`/b/${bid}/report`);await A.getByRole('button',{name:'카드 표'}).click();await A.getByRole('group',{name:'보고 범위'}).waitFor();
 assert.equal((await req(A,'GET','/me')).settings.reportForm,'cards')});

console.log('errors',errs);await b.close();
