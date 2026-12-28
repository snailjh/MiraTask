import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
// Who is new learns by doing: missions on a 시작하기 board of their own, what to press blinking, each done by itself.
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const open=async()=>{const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const P=await c.newPage();P.setDefaultTimeout(5000);P.on('pageerror',e=>errs.push('PAGE '+e));return P};
const A=await open();
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,12).join('\n    '));await A.screenshot({path:`tfail-${++n}.png`})}};
const until=async(f,exp)=>{let v;for(let i=0;i<60;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,100))}assert.deepEqual(v,exp)};
const req=async(P,m,u,d)=>(await P.request.fetch(base+'/api'+u,{method:m,headers:H,data:d})).json();
const bar=A.locator('.tutorial-bar'),d=A.locator('.card-panel');
// How many are done; the bar says the mission now, which is one more.
const count=async()=>{const t=await state();return `${t.missions.filter(m=>m.isDone).length}/${t.missions.length}`};
const badge=()=>A.locator('.tutorial-step:not([hidden])').innerText();
const blinking=()=>A.locator('[data-blink]').evaluateAll(a=>a.map(e=>e.id||e.getAttribute('aria-label')||e.className));
const state=()=>req(A,'GET','/tutorial');

await step('처음 들어오면 시작하기 보드, + 버튼이 깜빡임',async()=>{await A.goto(base);await A.getByLabel('이름').fill('김서연');await A.getByLabel('이메일').fill('a@example.com');await A.getByLabel('비밀번호').fill('password-1');await A.click('text=시작하기');
 await bar.waitFor();assert.equal(await A.locator('.picker-name').innerText(),'시작하기','처음 보는 보드');assert.equal(await count(),'0/12','슈퍼관리자는 보드 만들기와 초대도');
 await until(blinking,['add-card']);assert.equal(await bar.locator('b').innerText(),'미션 1/12');assert.equal(await badge(),'1','깜빡이는 곳에 미션 번호');assert.deepEqual(await A.locator('section.column[aria-label="할 일"] .card-title').allInnerTexts(),['미션 1. 카드 만들기'],'미션은 하나씩');
 assert.match(await bar.innerText(),/\+ 버튼으로 카드를 만드세요/);await A.waitForTimeout(300);await A.screenshot({path:'t1-start.png'})});

await step('카드를 만들면 미션 카드가 완료로, 다음은 그 카드가 깜빡임',async()=>{await A.locator('#add-card').click();await until(blinking,['카드 제목']);assert.match(await bar.innerText(),/제목을 쓰고 Enter를 누르면 카드가 만들어집니다/);await A.screenshot({path:'t1b-title.png'});await A.keyboard.type('내 첫 작업');await A.keyboard.press('Enter');
 await until(count,'1/12');await A.locator('section.column[aria-label="완료"] li.card',{hasText:'미션 1. 카드 만들기'}).waitFor();
 const {practiceCardId}=await state();await until(async()=>(await blinking()).some(x=>x==='본문'||x===`card-${practiceCardId}`),true);await until(()=>A.locator('section.column[aria-label="할 일"] .card-title').allInnerTexts(),['미션 2. 본문과 종료일 쓰기','내 첫 작업']);await A.waitForTimeout(200);await A.screenshot({path:'t2-next.png'})});

await step('본문과 종료일, 우선순위, 하위 작업: 연 카드 안에서 깜빡임',async()=>{const {practiceCardId}=await state();if(!(await A.locator(`#card-${practiceCardId}[data-open]`).count()))await A.locator(`#card-${practiceCardId}`).click();await d.locator('.tiptap').waitFor();
 await until(async()=>(await blinking()).some(x=>x==='본문'),true);await d.locator('.tiptap').click();await A.keyboard.type('보고서 초안을 씁니다.');await until(blinking,['종료일 없음']);await A.screenshot({path:'t6-due.png'});await d.getByText('종료일 없음').click();await d.locator('.days button:not([data-other])').getByText('28',{exact:true}).click();
 await until(count,'2/12');await until(blinking,['우선순위']);await A.mouse.move(0,400);await A.waitForTimeout(200);assert.equal(await d.locator('.prop:has(:focus-visible)').count(),0,'고른 종료일에 파란 테두리 없음');await A.screenshot({path:'t7-after-due.png'});await d.getByLabel('우선순위').selectOption('high');
 await until(count,'3/12');await until(blinking,['하위 작업 추가']);await until(badge,'4');assert.equal(await bar.locator('b').innerText(),'미션 4/12');await d.getByLabel('하위 작업 추가',{exact:true}).click();for(const t of ['자료 모으기','쓰기']){await A.keyboard.type(t);await A.keyboard.press('Enter')}
 await until(count,'4/12');await A.keyboard.press('Escape')});

await step('진행 중으로 옮기기, 댓글, 파일',async()=>{const {practiceCardId}=await state();await until(blinking,[`card-${practiceCardId}`]);const {columns}=await req(A,'GET',`/boards/${(await state()).boardId}`);
 await A.request.post(base+`/api/cards/${practiceCardId}/move`,{headers:H,data:{columnId:columns[1].id}});await until(count,'5/12');
 await A.locator(`#card-${practiceCardId}`).click();await until(blinking,['댓글']);await d.getByRole('textbox',{name:'댓글'}).fill('시작합니다');await d.getByRole('textbox',{name:'댓글'}).press('Enter');
 await until(count,'6/12');await until(blinking,['파일 추가']);await d.getByLabel('추가할 파일').setInputFiles({name:'메모.txt',mimeType:'text/plain',buffer:Buffer.from('메모')});await until(count,'7/12')});

await step('누르면 끝나는 미션: AI로 본문 정리, 검색, 알림',async()=>{await until(blinking,['AI로 본문 정리']);const asked=(await (await fetch('http://localhost:4666/log')).json()).length;await A.locator('.strip [aria-label="AI로 본문 정리"]').click();await until(count,'8/12');
 await until(async()=>(await (await fetch('http://localhost:4666/log')).json()).slice(asked).some(x=>x.done&&!x.closed),true);await d.locator('.tiptap',{hasText:'결제 오류 재현'}).waitFor();
 await A.keyboard.press('Escape');await until(blinking,['검색']);await A.locator('.top-end [aria-label="검색"]').click();await until(count,'9/12');await A.keyboard.press('Escape');
 await until(async()=>(await blinking()).some(x=>x.includes('알림')),true);await until(badge,'10');{const r=await A.locator('.tutorial-step:not([hidden])').boundingBox();assert.ok(r.y>=0&&r.x+r.width<=1280,'번호가 화면 안에: '+JSON.stringify(r))}await A.screenshot({path:'t8-bell.png'});await A.locator('.top-end .bell[aria-label="알림"]').click();await until(count,'10/12');await A.keyboard.press('Escape')});

await step('미션 카드는 읽기만: 고치거나 옮기지 못함',async()=>{const m=A.locator('li.card[data-mission]').first();assert.equal(await m.getAttribute('aria-roledescription'),null,'옮길 수 없음');await m.click();
 const title=d.getByLabel('카드 제목');await title.waitFor();for(let i=0;i<40&&!(await title.inputValue()).startsWith('미션');i++)await A.waitForTimeout(75);assert.equal(await title.isEditable(),false);assert.equal(await d.locator('.tiptap[contenteditable="true"]').count(),0,'본문도');assert.equal(await d.getByLabel('카드 메뉴').count(),0,'지우기도');
 await d.getByText('튜토리얼 미션 카드입니다',{exact:false}).waitFor();await d.locator('.tiptap li').first().waitFor();await A.screenshot({path:'t4-mission.png'});await A.keyboard.press('Escape')});

await step('보드 만들기와 초대로 끝, 연습 카드는 내 작업에 오지 않음',async()=>{await until(async()=>(await blinking()).some(x=>x.startsWith('보드:')),true);await A.locator('.picker-name').click();await A.getByRole('button',{name:'새 칸반 보드'}).click();await A.keyboard.type('웹사이트 개편');await A.keyboard.press('Enter');
 await until(count,'11/12');await A.locator('.top-end [aria-label="팀원"]').click();await A.locator('dialog.team-dialog').getByText('초대 링크 만들기').click();await A.locator('.invite-link').waitFor();
 const done=A.getByRole('dialog',{name:'튜토리얼을 마쳤습니다'});await bar.waitFor({state:'detached'});assert.equal((await state()).state,'done');
 await A.waitForTimeout(700);assert.equal(await done.count(),0,'만든 링크를 보는 동안은 기다림');await A.locator('.invite-link').waitFor();await A.keyboard.press('Escape');await done.waitFor();assert.equal(await A.locator('.card-panel').count(),0,'열린 카드도 닫음');await until(()=>A.locator('.picker-name').innerText(),'내 작업');
 await A.waitForTimeout(250);await A.screenshot({path:'t5-done.png'});await done.getByRole('button',{name:'내 작업 시작하기'}).click();await done.waitFor({state:'detached'});
 const boards=await req(A,'GET','/boards');const own=boards.find(x=>x.isPersonal);assert.equal((await req(A,'GET',`/boards/${own.id}`)).cards.length,0);assert.equal(boards.find(x=>x.isTutorial),undefined,'다 마치면 보드는 지움')});

await step('다른 사람의 시작하기 보드는 슈퍼관리자도 보지 못함',async()=>{const {token}=await req(A,'POST','/invites',{role:'member'});const B=await open();await B.request.post(base+'/api/invites/'+token,{headers:H,data:{name:'박준호',email:'b@example.com',password:'password-2'}});
 await B.goto(base);await B.locator('.tutorial-bar').waitFor();assert.equal(await B.locator('.tutorial-bar b').innerText(),'미션 1/10','일반멤버는 열 개');
 const theirs=(await req(B,'GET','/boards')).find(x=>x.isTutorial).id;assert.equal((await A.request.get(base+`/api/boards/${theirs}`)).status(),404);assert.equal((await req(A,'GET','/boards')).filter(x=>x.isTutorial).length,0);
 await B.locator('.tutorial-bar').getByRole('button',{name:'나중에'}).click();await B.locator('.tutorial-bar').waitFor({state:'detached'});await B.getByText('시작하기 보드를 지웠습니다',{exact:false}).waitFor();assert.notEqual(await B.locator('.picker-name').innerText(),'시작하기','내 보드로');
 assert.equal((await req(B,'GET','/boards')).filter(x=>x.isTutorial).length,0,'나중에면 보드를 지움');assert.equal(await B.locator('[data-blink]').count(),0);
 await B.getByLabel('도움말').click();await B.locator('dialog.help-dialog').getByRole('button',{name:'시작하기',exact:true}).click();await B.locator('.tutorial-bar b',{hasText:'미션 1/10'}).waitFor();await B.close()});

await step('먼저 가입한 사람에게는 한 번 권함: 괜찮아요면 아무것도 만들지 않고, 시작이면 시작하기 보드로',async()=>{const join=async(name,email)=>{const {token}=await req(A,'POST','/invites',{role:'member'});const P=await open();await P.request.post(base+'/api/invites/'+token,{headers:H,data:{name,email,password:'password-3'}});return P};
 const C=await join('이수진','c@example.com'),D=await join('최민재','d@example.com');
 const db=new DatabaseSync(process.env.E2E_DATA+'/mira.db');db.prepare("UPDATE users SET tutorial = 'offer' WHERE email IN ('c@example.com', 'd@example.com')").run();db.close();
 await C.goto(base);const cb=C.locator('.tutorial-bar');await cb.getByText('미션을 따라 하며 주요 기능을 익혀 보세요.').waitFor();assert.notEqual(await C.locator('.picker-name').innerText(),'시작하기','권하기만, 보드는 아직');await C.waitForTimeout(200);await C.screenshot({path:'t3-offer.png'});
 await cb.getByRole('button',{name:'괜찮아요'}).click();await cb.waitFor({state:'detached'});await C.getByText('도움말에서 언제든 튜토리얼을 시작할 수 있습니다.').waitFor();
 assert.equal((await req(C,'GET','/boards')).filter(x=>x.isTutorial).length,0,'아무것도 만들지 않음');await C.reload();await C.locator('.picker-name').waitFor();await C.waitForTimeout(300);assert.equal(await cb.count(),0,'다시 묻지 않음');
 await C.getByLabel('도움말').click();await C.locator('dialog.help-dialog').getByRole('button',{name:'시작하기',exact:true}).waitFor();await C.close();
 await D.goto(base);const db2=D.locator('.tutorial-bar');await db2.getByRole('button',{name:'시작'}).click();await D.locator('.tutorial-bar b',{hasText:'미션 1/10'}).waitFor();assert.equal(await D.locator('.picker-name').innerText(),'시작하기');await D.close()});

console.log('errors',errs);await b.close();
