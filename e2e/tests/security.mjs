import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { codeAt, fromBase32, stepAt } from '../../server/otp.ts';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];let n=0;
const browser=async()=>{const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const p=await c.newPage();p.setDefaultTimeout(5000);p.on('pageerror',e=>errs.push('PAGE '+e));return p};
const A=await browser();
const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`sfail-${++n}.png`})}};
const until=async(f,exp,n=40)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const req=async(p,m,u,d)=>(await p.request.fetch(base+'/api'+u,{method:m,headers:H,data:d})).json();
const code=secret=>{const db=new DatabaseSync(process.env.E2E_DATA+'/mira.db');db.prepare('UPDATE users SET otp_step = -1').run();db.close();return codeAt(fromBase32(secret),stepAt(Date.now()))};
await A.request.post(base+'/api/setup',{headers:H,data:{name:'김서연',email:'a@example.com',password:'password-1'}});
const B=await browser();await B.request.post(base+'/api/invites/'+(await req(A,'POST','/invites',{role:'admin'})).token,{headers:H,data:{name:'박준호',email:'b@example.com',password:'password-2'}});
const {id:bid}=await req(B,'POST','/boards',{name:'외주 작업', isPublic: true });
const admin=()=>A.getByRole('dialog',{name:'관리'});
const openAdmin=async tab=>{await A.goto(base);await A.locator('.topbar').waitFor();await A.locator('.topbar').getByRole('button',{name:/^관리/}).click();await admin().getByRole('tab',{name:tab}).click()};

await step('관리 → 보안: 쓰지 않은 초대 링크를 보고 취소',async()=>{await req(B,'POST','/invites',{boardId:bid});await openAdmin('보안');
 const list=admin().getByRole('list',{name:'쓰지 않은 초대 링크'});await list.locator('li').first().waitFor();
 assert.deepEqual(await list.locator('li strong').allInnerTexts(),['외주 작업 보드']);assert.match(await list.locator('li').innerText(),/박준호님이/);await A.screenshot({path:'s1-invites.png'});
 await list.getByRole('button',{name:'취소'}).click();await list.getByRole('button',{name:'정말 취소'}).click();await admin().getByText('쓰지 않은 초대 링크가 없습니다.').waitFor();
 const log=admin().getByRole('list',{name:'관리 기록'});await until(async()=>(await log.locator('li span').allInnerTexts()).slice(0,2),['김서연님이 외주 작업 보드 초대 링크를 취소했습니다.','박준호님이 외주 작업 보드 초대 링크를 만들었습니다.']);
 assert.match((await log.locator('li span').allInnerTexts()).join('\n'),/박준호님이 김서연님의 초대 링크로 팀\(서브관리자\)에 가입했습니다/);await A.screenshot({path:'s2-log.png'})});

await step('보드 공유 창에도 그 보드의 링크, 보드로만 초대된 사람은 초대 못 함',async()=>{const {token}=await req(B,'POST','/invites',{boardId:bid});const G=await browser();
 await G.request.post(base+'/api/invites/'+token,{headers:H,data:{name:'협력사',email:'g@example.com',password:'password-3'}});await req(B,'POST','/invites',{boardId:bid});
 await B.goto(base+'/b/'+bid);await B.locator('.topbar').waitFor();await B.locator('.strip').getByRole('button',{name:'보드 메뉴'}).click();await B.locator('.menu').last().getByText('보드 공유').click();const d=B.getByRole('dialog',{name:'보드 공유'});
 await d.getByRole('list',{name:'쓰지 않은 초대 링크'}).locator('li').first().waitFor();assert.equal(await d.getByRole('list',{name:'쓰지 않은 초대 링크'}).locator('li').count(),1);await B.screenshot({path:'s3-members.png'});
 assert.equal((await G.request.post(base+'/api/boards',{headers:H,data:{name:'협력사 보드'}})).status(),403,'보드도 만들지 못함');assert.equal((await G.request.post(base+'/api/invites',{headers:H,data:{boardId:bid}})).status(),403);
 await G.goto(base+'/b/'+bid);await G.locator('.topbar').waitFor();await G.locator('.strip').getByRole('button',{name:'보드 메뉴'}).click();await G.locator('.menu').last().getByText('보드 공유').click();const gd=G.getByRole('dialog',{name:'보드 공유'});
 await gd.locator('.member-list li').first().waitFor();assert.equal(await gd.getByRole('button',{name:'이 보드로 초대 링크'}).count(),0);await G.context().close()});

await step('로그인한 기기 목록: 브라우저, 국기와 나라, IP를 보고 하나씩 또는 모두 로그아웃',async()=>{
 const login=async(ip,country,agent)=>{const o=await browser();await o.request.post(base+'/api/login',{headers:{...H,'cf-connecting-ip':ip,'cf-ipcountry':country,'user-agent':agent},data:{email:'a@example.com',password:'password-1'}});return o};
 const phone=await login('203.0.113.5','KR','Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1');
 const pc=await login('198.51.100.7','JP','Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0');
 await A.goto(base);await A.locator('.topbar').waitFor();await A.getByRole('button',{name:'내 계정'}).click();await A.getByRole('button',{name:'계정 설정'}).click();const d=A.getByRole('dialog');await d.getByRole('tab',{name:'보안'}).click();
 const rows=d.locator('.login-places li');await until(()=>rows.count(),3);assert.match(await rows.first().innerText(),/이 브라우저/);
 const iphone=rows.filter({hasText:'Safari · iPhone'}),win=rows.filter({hasText:'Edge · Windows'});assert.match(await iphone.innerText(),/🇰🇷 대한민국 · 203\.0\.113\.5/);assert.match(await win.innerText(),/🇯🇵 일본 · 198\.51\.100\.7 · 방금 로그인/);
 await d.locator('.login-places').scrollIntoViewIfNeeded();await A.screenshot({path:'s4-sessions.png'});
 await win.getByRole('button',{name:'로그아웃'}).click();await win.getByRole('button',{name:'정말 로그아웃'}).click();await until(()=>rows.count(),2);
 assert.equal((await pc.request.get(base+'/api/boards')).status(),401);assert.equal((await phone.request.get(base+'/api/boards')).status(),200,'only that one');
 assert.equal(await d.getByRole('button',{name:'다른 기기 모두 로그아웃'}).count(),0,'one other: its own button is enough');
 const another=await login('192.168.0.20','','Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Firefox/133.0');await d.getByRole('tab',{name:'프로필'}).click();await d.getByRole('tab',{name:'보안'}).click();await until(()=>rows.count(),3);assert.match(await rows.filter({hasText:'Firefox · macOS'}).innerText(),/내부 네트워크/);
 await d.getByRole('button',{name:'다른 기기 모두 로그아웃'}).click();await d.getByRole('button',{name:'정말 로그아웃'}).click();await until(()=>rows.count(),1);
 for(const o of [phone,another])assert.equal((await o.request.get(base+'/api/boards')).status(),401);assert.equal((await A.request.get(base+'/api/boards')).status(),200);await A.keyboard.press('Escape');for(const o of [phone,pc,another])await o.context().close()});

await step('관리자 2단계 인증 필수: 켜지 않은 관리자는 안내를 보고 바로 켬',async()=>{await openAdmin('보안');const seg=admin().getByRole('group',{name:'관리자 2단계 인증'});
 const sure=()=>admin().locator('.confirm-bar').getByRole('button',{name:'필수로 바꾸기'});
 await seg.getByRole('button',{name:'필수'}).click();await admin().locator('.confirm-bar').getByText('2단계 인증을 켜지 않은 관리자는').waitFor();await A.waitForTimeout(150);await A.screenshot({path:'s4-otp-confirm.png'});assert.equal((await req(A,'GET','/admin/otp')).required,false,'고르기만 해서는 그대로');await sure().click();await A.locator('.toasts').getByText('먼저 내 계정 → 보안에서 2단계 인증을 켠 뒤에',{exact:false}).waitFor();await until(()=>seg.getByRole('button',{name:'선택'}).getAttribute('aria-pressed'),'true');
 const {secret}=await req(A,'POST','/me/otp/setup');await req(A,'POST','/me/otp',{code:code(secret)});await seg.getByRole('button',{name:'필수'}).click();await sure().click();await until(()=>seg.getByRole('button',{name:'필수'}).getAttribute('aria-pressed'),'true');await A.keyboard.press('Escape');
 const me=(await req(A,'GET','/users')).find(u=>u.email==='b@example.com');await req(A,'PATCH','/users/'+me.id,{role:'admin'});
 await B.goto(base);await B.locator('.topbar').waitFor();const gear=B.locator('.topbar').getByRole('button',{name:'관리: 2단계 인증을 켜야 합니다'});await gear.waitFor();await gear.click();
 const bd=B.getByRole('dialog',{name:'관리'});await bd.getByText('관리자는 2단계 인증을 꼭 써야 합니다.',{exact:false}).waitFor();await B.screenshot({path:'s5-needs-otp.png'});
 await bd.getByRole('button',{name:'2단계 인증 켜기'}).click();const acc=B.locator('.account-dialog');await acc.getByRole('tab',{name:'보안'}).waitFor();assert.equal(await acc.getByRole('tab',{name:'보안'}).getAttribute('aria-selected'),'true');
 const {secret:s2}=await req(B,'POST','/me/otp/setup');await req(B,'POST','/me/otp',{code:code(s2)});await B.reload();await B.locator('.topbar').getByRole('button',{name:'관리',exact:true}).waitFor()});

await step('백업 탭에 디스크 공간',async()=>{await openAdmin('백업');await admin().getByText(/디스크 남은 공간 .+ \/ .+/).waitFor();await A.screenshot({path:'s6-disk.png'})});

console.log('errors',errs);assert.deepEqual(errs,[]);await b.close();
