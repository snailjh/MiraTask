import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { codeAt, fromBase32, stepAt } from '../../server/otp.ts';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`ofail-${++n}.png`})}};
const until=async(f,exp)=>{let v;for(let i=0;i<40;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {id:bid}=await post('/boards',{name:'웹사이트 개편', isPublic:true});const {columns:[todo]}=await (await A.request.get(base+'/api/boards/'+bid)).json();await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'결제 오류 재현'});
/** The code the app shows now. The step used last is forgotten, as if half a minute had passed. */
const code=secret=>{const db=new DatabaseSync(process.env.E2E_DATA+'/mira.db');db.prepare('UPDATE users SET otp_step = -1').run();db.close();return codeAt(fromBase32(secret),stepAt(Date.now()))};
const dlg=A.locator('.account-dialog'),otp=dlg.locator('.otp-settings');let secret;

await step('내 계정에서 QR 코드로 켜기',async()=>{await A.goto(base+`/b/${bid}/1`);await A.getByLabel('내 계정').click();await A.getByRole('button',{name:'계정 설정'}).click();await A.getByRole('tab',{name:'보안'}).waitFor();const tabs=await A.getByRole('tab').allInnerTexts();assert.deepEqual(tabs,['프로필','화면','소리','미라','보안']);await A.getByRole('tab',{name:'보안'}).click();await otp.getByText('설정하기').click();await otp.locator('.otp-qr svg').waitFor();secret=(await otp.getByLabel('설정 키').innerText()).replace(/\s/g,'');assert.match(secret,/^[A-Z2-7]{32}$/);await otp.scrollIntoViewIfNeeded();await A.waitForTimeout(150);await A.screenshot({path:'o1-setup.png'});
 await otp.getByLabel('앱에 나온 6자리 코드').fill('000000');await otp.getByText('켜기',{exact:true}).click();await otp.getByText('인증 코드가 맞지 않습니다').waitFor();
 await otp.getByLabel('앱에 나온 6자리 코드').fill(code(secret));await otp.getByText('켜기',{exact:true}).click();await A.getByText('2단계 인증을 켰습니다').waitFor();await otp.getByText('켜짐').waitFor();await A.keyboard.press('Escape');
 await A.getByLabel('팀원').click();await A.locator('dialog').getByText('2단계 인증',{exact:true}).waitFor();await A.keyboard.press('Escape')});

await step('로그인: 비밀번호 다음에 코드, 맞으면 보던 카드로',async()=>{await A.locator('.top-end').getByLabel('내 계정').click();await A.getByRole('button',{name:'로그아웃',exact:true}).click();await A.goto(base+`/b/${bid}/1`);await A.locator('h1:has-text("로그인")').waitFor();await A.fill('[name=email]','a@example.com');await A.fill('[name=password]','password-1');await A.click('button:has-text("로그인")');
 const field=A.getByLabel('인증 코드');await field.waitFor();
 const inside=await A.evaluate(()=>{const c=document.querySelector('.auth-card').getBoundingClientRect();return [...document.querySelectorAll('.auth-card *')].every(e=>{const r=e.getBoundingClientRect();return !r.width||(r.left>=c.left-0.5&&r.right<=c.right+0.5)})});assert.ok(inside,'모두 카드 안에');assert.equal(await A.evaluate(()=>document.activeElement.getAttribute('autocomplete')),'one-time-code');assert.equal((await A.request.get(base+'/api/boards')).status(),401,'코드 전에는 로그인 안 됨');await A.waitForTimeout(100);await A.screenshot({path:'o2-login.png'});
 await field.fill('123456');await A.getByText('인증 코드가 맞지 않습니다').waitFor();assert.equal(await field.inputValue(),'','틀리면 비움');
 await field.pressSequentially(code(secret));await until(()=>A.url(),base+`/b/${bid}/1`);await A.locator('.card-panel').getByLabel('카드 제목').waitFor()});

await step('다른 계정으로 돌아가기',async()=>{const P=await c.browser().newPage();await P.goto(base+'/');await P.fill('[name=email]','a@example.com');await P.fill('[name=password]','password-1');await P.click('button:has-text("로그인")');await P.getByLabel('인증 코드').waitFor();await P.getByText('다른 계정으로 로그인').click();await P.locator('[name=email]').waitFor();await P.close()});

await step('끄기는 코드가 있어야',async()=>{await A.getByLabel('내 계정').click();await A.getByRole('button',{name:'계정 설정'}).click();await A.getByRole('tab',{name:'보안'}).click();await otp.getByText('끄기',{exact:true}).click();await otp.getByLabel('인증 앱의 지금 코드').fill('999999');await otp.getByText('2단계 인증 끄기').click();await otp.getByText('인증 코드가 맞지 않습니다').waitFor();await otp.getByLabel('인증 앱의 지금 코드').fill(code(secret));await otp.getByText('2단계 인증 끄기').click();await A.getByText('2단계 인증을 껐습니다').waitFor();await otp.getByText('설정하기').waitFor();await A.emulateMedia({colorScheme:'dark'});await otp.getByText('설정하기').click();await otp.locator('.otp-qr svg').waitFor();await otp.scrollIntoViewIfNeeded();await A.waitForTimeout(150);await A.screenshot({path:'o3-dark.png'});await otp.getByText('취소').click()});
console.log('console errors:',[...new Set(errs)]);await b.close();
