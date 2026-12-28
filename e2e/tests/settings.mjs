import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555';
const b=await chromium.launch({channel:'chrome'});
const errs=[];let n=0;
const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '))}};
const until=async(f,exp,n=40)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const H={'x-mira':'1'};
const browser=async()=>{const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR',colorScheme:'light'});const p=await c.newPage();p.setDefaultTimeout(5000);p.on('pageerror',e=>errs.push('PAGE '+e));p.on('console',m=>m.type()==='error'&&!/401|502/.test(m.text())&&errs.push(m.text()));return p};
const req=async(p,m,u,d)=>(await p.request.fetch(base+'/api'+u,{method:m,headers:H,data:d})).json();
const login=async(p,email,password)=>{await req(p,'POST','/login',{email,password});await p.goto(base);await p.locator('.topbar').waitFor()};
const look=p=>p.evaluate(()=>[document.documentElement.dataset.theme,document.documentElement.dataset.palette]);
const kept=p=>p.evaluate(()=>[localStorage.getItem('mira.theme'),localStorage.getItem('mira.palette')]);
const A=await browser();
await A.request.post(base+'/api/setup',{headers:H,data:{name:'김서연',email:'a@example.com',password:'password-1'}});
const {token}=await req(A,'POST','/invites');

await step('처음엔 Mira 브랜드 다크, 고른 색은 서버에 남음',async()=>{await A.goto(base);await A.locator('.topbar').waitFor();assert.deepEqual(await look(A),['dark','brand'],'시스템이 라이트여도');assert.deepEqual(await kept(A),[null,null]);
 await A.getByRole('button',{name:'내 계정'}).click();await A.getByRole('button',{name:'계정 설정'}).click();const d=A.getByRole('dialog');await d.getByRole('tab',{name:'화면'}).click();
 assert.equal(await d.getByRole('button',{name:'다크'}).getAttribute('aria-pressed'),'true');assert.equal(await d.getByRole('button',{name:'Mira 브랜드'}).getAttribute('aria-pressed'),'true');
 await d.getByRole('button',{name:'라이트'}).click();await d.getByRole('button',{name:'기본'}).click();
 await until(()=>look(A),['light','basic']);await until(async()=>(await req(A,'GET','/me')).settings,{theme:'light',palette:'basic'});await A.keyboard.press('Escape')});

const B=await browser();
await step('다른 브라우저에서 로그인하면 같은 색, 다음 열 때 깜빡이지 않게 브라우저에도',async()=>{await login(B,'a@example.com','password-1');await until(()=>look(B),['light','basic']);assert.deepEqual(await kept(B),['light','basic']);
 await B.reload();assert.deepEqual(await B.evaluate(()=>[document.documentElement.dataset.theme,document.documentElement.dataset.palette]),['light','basic']);
 await B.getByRole('button',{name:'내 계정'}).click();await B.getByRole('button',{name:'계정 설정'}).click();const d=B.getByRole('dialog');await d.getByRole('tab',{name:'화면'}).click();assert.equal(await d.getByRole('button',{name:'라이트'}).getAttribute('aria-pressed'),'true');
 await d.getByRole('button',{name:'다크'}).click();await until(()=>look(B),['dark','basic']);await B.keyboard.press('Escape');
 await A.reload();await until(()=>look(A),['dark','basic'])});

await step('주간 보고 범위와 프로세스 보기도',async()=>{const own=(await req(A,'GET','/boards')).find(x=>x.isPersonal);await A.goto(base+`/b/${own.id}/report`);const R=A.locator('.report');await R.waitFor();
 await R.getByRole('button',{name:'내 일만'}).click();await until(async()=>(await req(A,'GET','/me')).settings.reportScope,'mine');
 await B.goto(base+`/b/${own.id}/report`);await until(()=>B.locator('.report').getByRole('button',{name:'내 일만'}).getAttribute('aria-pressed'),'true');
 assert.equal((await req(A,'PATCH','/me/settings',{processView:'time'})).processView,'time')});

const C=await browser();
await step('예전 브라우저에서 고른 것은 처음 로그인할 때 서버로, 같은 브라우저의 다른 사람에게는 가지 않음',async()=>{await C.goto(base);await C.evaluate(()=>{localStorage.setItem('mira.palette','basic');localStorage.setItem('mira.processView','time')});
 await C.request.post(base+'/api/invites/'+token,{headers:H,data:{name:'박준호',email:'b@example.com',password:'password-2'}});await C.goto(base);await C.locator('.topbar').waitFor();
 await until(async()=>(await req(C,'GET','/me')).settings,{palette:'basic',processView:'time'});assert.deepEqual(await look(C),['dark','basic']);
 await C.getByRole('button',{name:'내 계정'}).click();await C.getByRole('button',{name:'계정 설정'}).click();const d=C.getByRole('dialog');await d.getByRole('tab',{name:'화면'}).click();await d.getByRole('button',{name:'Mira 브랜드'}).click();await until(()=>look(C),['dark','brand']);await C.keyboard.press('Escape');
 await req(C,'POST','/logout');await login(C,'a@example.com','password-1');await until(()=>look(C),['dark','basic']);
 assert.deepEqual((await req(C,'GET','/me')).settings,{theme:'dark',palette:'basic',reportScope:'mine',processView:'time'},'서연의 것은 그대로');
 await req(C,'POST','/logout');await login(C,'b@example.com','password-2');await until(()=>look(C),['dark','brand']);assert.deepEqual((await req(C,'GET','/me')).settings,{palette:'brand',processView:'time'})});

console.log('errors',errs);assert.deepEqual(errs,[]);await b.close();
