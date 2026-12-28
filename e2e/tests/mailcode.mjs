import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// The server sends its mail to e2e/fake-smtp.mjs, which shows what it got at :4669.
const base='http://localhost:4555',H={'x-mira':'1'},box='http://127.0.0.1:4669';
const b=await chromium.launch({channel:'chrome'});const errs=[];
const A=await (await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'})).newPage();A.setDefaultTimeout(5000);
const C=await (await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'})).newPage();C.setDefaultTimeout(5000);
for(const P of [A,C]){P.on('console',m=>m.type()==='error'&&!/status of 4\d\d/.test(m.text())&&errs.push(m.text()));P.on('pageerror',e=>errs.push('PAGE '+e))}
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await C.screenshot({path:`mcfail-${++n}.png`})}};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
const mails=async()=>(await fetch(box)).json();
/** The code in the last mail to that address, once it has come. */
const codeFor=async to=>{for(let i=0;i<60;i++){const m=(await mails()).filter(m=>m.to.includes(to)).at(-1);if(m)return {mail:m,code:m.text.match(/인증번호: (\d{6})/)[1]};await new Promise(r=>setTimeout(r,100))}throw new Error('메일이 오지 않음: '+to)};
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {token}=await post('/invites');const card=C.locator('.auth-card');

await step('초대로 가입하면 이메일 확인 화면, 메일에는 6자리',async()=>{await C.clock.install();await C.goto(base+'/invite/'+token);await C.fill('[name=name]','박준호');await C.fill('[name=email]','b@example.com');await C.fill('[name=password]','password-2');await C.click('button:has-text("계정 만들기")');
 await card.locator('h1:has-text("이메일 확인")').waitFor();await card.getByText('b@example.com(으)로 보낸 6자리 인증번호',{exact:false}).waitFor();
 const {mail,code}=await codeFor('b@example.com');assert.equal(mail.subject,`[Mira Task] 가입 인증번호 ${code}`);assert.match(mail.from,/team@example\.com/);
 assert.equal(await C.evaluate(()=>document.activeElement.getAttribute('autocomplete')),'one-time-code');assert.equal((await (await C.request.get(base+'/api/me')).json()).user,null,'아직 가입 안 됨');
 const users=(await (await A.request.get(base+'/api/users')).json()).map(u=>u.email);assert.ok(!users.includes('b@example.com'),'아직 사람 목록에 없음');
 assert.equal(await card.getByRole('button',{name:/다시 보내기 \(\d+초\)/}).isDisabled(),true);await C.waitForTimeout(100);await C.screenshot({path:'mc1-email.png'})});

await step('틀린 번호는 남은 횟수와 함께 비움',async()=>{const {code}=await codeFor('b@example.com');const wrong=code==='000000'?'111111':'000000';const field=card.getByLabel('인증번호');await field.pressSequentially(wrong);await card.getByText('인증번호가 맞지 않습니다. 4번 더 입력할 수 있습니다.').waitFor();assert.equal(await field.inputValue(),'');await C.screenshot({path:'mc2-wrong.png'})});

await step('이메일 바꾸기: 적은 것은 그대로',async()=>{await card.getByRole('button',{name:'이메일 바꾸기'}).click();await C.locator('[name=email]').waitFor();assert.equal(await C.inputValue('[name=name]'),'박준호');assert.equal(await C.inputValue('[name=email]'),'b@example.com');assert.equal(await C.inputValue('[name=password]'),'password-2');
 await C.fill('[name=email]','b2@example.com');await C.click('button:has-text("계정 만들기")');await card.getByText('b2@example.com(으)로 보낸',{exact:false}).waitFor()});

await step('1분 뒤에 다시 보내기, 새 번호가 오고 옛 번호는 안 됨',async()=>{const {code:old}=await codeFor('b2@example.com');await C.clock.fastForward(61_000);const again=card.getByRole('button',{name:'인증번호 다시 보내기'});await again.waitFor();
 // The server keeps its own clock, so it may still say to wait; then let a real minute pass on it.
 const before=(await mails()).length;await again.click();const toast=C.getByText(/인증번호를 다시 보냈습니다|초 뒤에 다시 보낼 수 있습니다/);await toast.first().waitFor();
 if(await C.getByText(/초 뒤에 다시 보낼 수 있습니다/).count()){await C.waitForTimeout(61_000);await again.click();await C.getByText('인증번호를 다시 보냈습니다',{exact:false}).waitFor()}
 for(let i=0;i<40&&(await mails()).length===before;i++)await C.waitForTimeout(100);const {code}=await codeFor('b2@example.com');
 if(code!==old){await card.getByLabel('인증번호').pressSequentially(old);await card.getByText('인증번호가 맞지 않습니다',{exact:false}).waitFor()}});

await step('맞는 번호면 바로 가입되어 들어감',async()=>{const {code}=await codeFor('b2@example.com');await card.getByLabel('인증번호').pressSequentially(code);await C.locator('.topbar').waitFor({timeout:10_000});
 const me=await (await C.request.get(base+'/api/me')).json();assert.equal(me.user.email,'b2@example.com');
 const again=await C.request.post(base+'/api/invites/'+token,{headers:H,data:{name:'최민지',email:'c@example.com',password:'password-3'}});assert.notEqual(again.status(),200,'초대 링크는 다 씀')});

await step('내 계정에서 이메일 바꾸기도 인증번호로',async()=>{await C.getByRole('button',{name:'내 계정'}).click();await C.getByRole('button',{name:'계정 설정'}).click();const d=C.locator('.account-dialog');const email=d.locator('input[type=email]');await email.fill('jun@example.com');await d.getByText('새 이메일로 인증번호를 보냅니다',{exact:false}).waitFor();await d.getByLabel('현재 비밀번호').fill('password-2');await d.getByRole('button',{name:'저장'}).click();
 await C.getByText('jun@example.com(으)로 인증번호를 보냈습니다.').waitFor();assert.equal(await email.getAttribute('readonly'),'');assert.equal(await d.getByRole('button',{name:'저장'}).count(),0);
 let me=await (await C.request.get(base+'/api/me')).json();assert.equal(me.user.email,'b2@example.com','번호 전에는 그대로');await C.waitForTimeout(150);await d.screenshot({path:'mc3-account.png'});
 const {mail,code}=await codeFor('jun@example.com');assert.match(mail.subject,/이메일 변경 인증번호/);await d.getByLabel('새 이메일로 받은 인증번호').pressSequentially(code);await C.getByText('이메일을 바꿨습니다.').waitFor();
 me=await (await C.request.get(base+'/api/me')).json();assert.equal(me.user.email,'jun@example.com');await d.getByRole('button',{name:'저장'}).waitFor();await C.keyboard.press('Escape')});

await step('비밀번호 찾기: 적은 이메일 그대로, 임시 비밀번호 메일',async()=>{const D=await (await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'})).newPage();D.setDefaultTimeout(5000);D.on('pageerror',e=>errs.push('PAGE '+e));globalThis.D=D;
 await D.goto(base+'/');await D.fill('[name=email]','jun@example.com');await D.getByRole('button',{name:'비밀번호를 잊으셨나요?'}).click();await D.locator('h1:has-text("비밀번호 찾기")').waitFor();assert.equal(await D.inputValue('[name=email]'),'jun@example.com');await D.waitForTimeout(100);await D.screenshot({path:'mc4-forgot.png'});
 await D.getByRole('button',{name:'임시 비밀번호 받기'}).click();await D.locator('h1:has-text("메일을 확인하세요")').waitFor();await D.getByText('jun@example.com(으)로 가입한 계정이 있으면',{exact:false}).waitFor();await D.screenshot({path:'mc5-sent.png'});
 let m;for(let i=0;i<50&&!m;i++){m=(await mails()).filter(x=>x.to.includes('jun@example.com')&&/임시 비밀번호/.test(x.subject)).at(-1);if(!m)await D.waitForTimeout(100)}assert.ok(m,'메일이 옴');globalThis.temp=m.text.match(/임시 비밀번호: (\S+)/)[1];assert.match(m.text,/박준호님/);
 const me=await (await C.request.get(base+'/api/me')).json();assert.equal(me.user.email,'jun@example.com','지금 로그인은 그대로')});

await step('임시 비밀번호로 로그인하면 새 비밀번호부터, 다르면 안내',async()=>{const D=globalThis.D;await D.getByRole('button',{name:'로그인하기'}).click();await D.locator('[name=password]').waitFor();assert.equal(await D.inputValue('[name=email]'),'jun@example.com');
 await D.fill('[name=password]',globalThis.temp);await D.click('button:has-text("로그인")');await D.locator('h1:has-text("새 비밀번호 정하기")').waitFor();assert.equal((await (await D.request.get(base+'/api/me')).json()).user,null,'아직 로그인 아님');
 await D.fill('[name=password]','password-new');await D.getByLabel('새 비밀번호 확인').fill('password-nwe');await D.keyboard.press('Enter');await D.getByText('새 비밀번호 두 개가 서로 다릅니다.').waitFor();await D.waitForTimeout(100);await D.screenshot({path:'mc6-new.png'});
 await D.getByLabel('새 비밀번호 확인').fill('password-new');await D.getByRole('button',{name:'비밀번호 정하고 시작하기'}).click();await D.locator('.topbar').waitFor({timeout:10_000});
 assert.equal((await (await C.request.get(base+'/api/me')).json()).user,null,'다른 브라우저는 로그아웃');
 const again=await D.request.post(base+'/api/login',{headers:H,data:{email:'jun@example.com',password:globalThis.temp}});assert.equal(again.status(),401,'임시 비밀번호는 한 번만');
 const now=await D.request.post(base+'/api/login',{headers:H,data:{email:'jun@example.com',password:'password-new'}});assert.equal(now.status(),200)});

await step('관리 → 보안: 이메일 인증 켜짐',async()=>{await A.goto(base);await A.locator('.topbar').getByRole('button',{name:/^관리/}).click();const d=A.getByRole('dialog',{name:'관리'});await d.getByRole('tab',{name:'보안'}).click();await d.getByText('켜져 있습니다',{exact:false}).waitFor();assert.match(await d.getByText('켜져 있습니다',{exact:false}).innerText(),/team@example\.com/);await A.keyboard.press('Escape')});
console.log('console errors:',[...new Set(errs)]);await b.close();
