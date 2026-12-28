import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// 즐겨찾기: links to the other systems, left of the logo. Each admin keeps their own, for who is below them.
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const open=async()=>{const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const P=await c.newPage();P.setDefaultTimeout(5000);P.on('pageerror',e=>errs.push('PAGE '+e));return P};
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,10).join('\n    '));await A.screenshot({path:`lfail-${++n}.png`})}};
const req=async(P,m,u,d)=>(await P.request.fetch(base+'/api'+u,{method:m,headers:H,data:d})).json();
const A=await open();
await req(A,'POST','/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const join=async(by,who,body)=>{const P=await open();const {token}=await req(by,'POST','/invites',body);await req(P,'POST','/invites/'+token,who);return P};
const L=await join(A,{name:'이팀장',email:'l@example.com',password:'password-2'},{role:'admin'});
const M=await join(L,{name:'최사원',email:'m@example.com',password:'password-3'});
const panel=P=>P.locator('.link-panel');
const launch=async P=>{await P.goto(base);await P.locator('.topbar').waitFor();const g=P.locator('.topbar .launcher');await g.click();await panel(P).waitFor();return g};

await step('로고 왼쪽 아이콘, 슈퍼관리자가 링크를 추가',async()=>{const g=await launch(A);const [gb,lb]=await Promise.all([g.boundingBox(),A.locator('.brand').boundingBox()]);assert.ok(gb.x+gb.width<=lb.x,'로고 왼쪽');
 await panel(A).getByText('팀원 모두에게 보입니다').waitFor();await panel(A).getByRole('button',{name:'링크 추가'}).click();
 await A.getByLabel('이름').fill('그룹웨어');await A.getByLabel('주소').fill('localhost:4555/help');await A.getByRole('button',{name:'저장'}).click();
 const link=panel(A).getByRole('link',{name:'그룹웨어'});await link.waitFor();assert.equal(await link.getAttribute('href'),'https://localhost:4555/help','주소에 https:// 를 붙임');assert.equal(await link.getAttribute('target'),'_blank','새 창으로');
 await A.waitForTimeout(200);await A.screenshot({path:'l1-super.png',clip:{x:0,y:0,width:480,height:300}})});

await step('서브관리자는 내 팀에, 데려온 사람은 둘 다 봄',async()=>{await launch(L);assert.deepEqual(await panel(L).locator('.link-head').allInnerTexts().then(a=>a.map(t=>t.split('\n')[0])),['팀 전체','내 팀']);assert.equal(await panel(L).getByRole('button',{name:'그룹웨어 고치기'}).count(),0,'남의 것은 고치지 못함');
 await panel(L).getByRole('button',{name:'링크 추가'}).click();await L.getByLabel('이름').fill('디자인 서버');await L.getByLabel('주소').fill('http://localhost:4555/');await L.getByRole('button',{name:'저장'}).click();await panel(L).getByRole('link',{name:'디자인 서버'}).waitFor();
 await launch(M);assert.deepEqual(await panel(M).locator('.link-head').allInnerTexts().then(a=>a.map(t=>t.split('\n')[0])),['팀 전체','이팀장님 팀']);assert.equal(await panel(M).getByRole('button',{name:'링크 추가'}).count(),0,'일반멤버는 추가하지 못함');assert.equal(await panel(M).locator('.link-edit').count(),0);
 const [first,second]=await Promise.all(['그룹웨어','디자인 서버'].map(name=>panel(M).getByRole('link',{name}).boundingBox()));
 assert.equal(first.x,second.x,'즐겨찾기 항목은 같은 열에 정렬');assert.ok(first.y+first.height<=second.y,'항목을 세로로 배치');
 await M.screenshot({path:'l2-member.png'})});

await step('고치고 지움, 다른 사람 화면에도 바로',async()=>{await launch(A);await panel(A).getByRole('link',{name:'디자인 서버'}).waitFor();
 await panel(A).getByRole('link',{name:'그룹웨어'}).hover();await panel(A).getByRole('button',{name:'그룹웨어 고치기'}).click();await A.getByLabel('이름').fill('메일');await A.getByRole('button',{name:'저장'}).click();
 await panel(M).getByRole('link',{name:'메일'}).waitFor();
 await panel(A).getByRole('link',{name:'메일'}).hover();await panel(A).getByRole('button',{name:'메일 고치기'}).click();await A.getByRole('button',{name:'삭제'}).click();await A.getByRole('button',{name:'정말 삭제'}).click();
 await panel(A).getByRole('link',{name:'메일'}).waitFor({state:'detached'});await panel(M).getByRole('link',{name:'메일'}).waitFor({state:'detached'});
 assert.deepEqual((await req(A,'GET','/audit')).filter(e=>e.action.startsWith('link-')).map(e=>e.action).sort(),['link-add','link-add','link-delete','link-edit'])});

await step('휴대폰 폭에서는 검색이 돋보기만',async()=>{await A.keyboard.press('Escape');await A.setViewportSize({width:390,height:700});const f=A.locator('.top-end .search-field');await f.waitFor();
 assert.equal(await f.locator('span').isVisible(),false,'검색 글자 숨김');assert.equal(await f.locator('kbd').isVisible(),false,'단축키 숨김');assert.ok((await f.boundingBox()).width<=40,'아이콘 하나 폭');
 await A.waitForTimeout(150);await A.screenshot({path:'l3-phone.png',clip:{x:0,y:0,width:390,height:60}});await A.setViewportSize({width:1280,height:800});assert.equal(await f.locator('span').isVisible(),true,'넓은 화면은 그대로')});

await step('휴대폰 폭에서도 즐겨찾기 목록이 화면 안에 표시됨',async()=>{await M.setViewportSize({width:390,height:700});
 const box=await panel(M).boundingBox();assert.ok(box.x>=0&&box.x+box.width<=390,'즐겨찾기 패널이 화면 안에 있음');
 await M.screenshot({path:'l4-phone-links.png'})});

console.log('errors',errs);assert.deepEqual(errs,[]);await b.close();
