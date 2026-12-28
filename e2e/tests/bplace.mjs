import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);const errs=[];A.on('pageerror',e=>errs.push('PAGE '+e));A.on('console',m=>m.type()==='error'&&errs.push(m.text()));
const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,String(e.message).slice(0,400));await A.screenshot({path:'bpfail.png'})}};
const req=async(m,u,d)=>{const r=await A.request.fetch(base+'/api'+u,{method:m,headers:H,data:d});assert.ok(r.ok(),u+' '+r.status());return r.json().catch(()=>null)};
await req('POST','/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const other=mkdtempSync(join(tmpdir(),'mira-other-'));

const dialog=A.getByRole('dialog',{name:'관리'});const field=dialog.getByRole('textbox',{name:'다른 디스크의 백업 폴더'});
await step('없는 폴더는 안 된다고 알려 줌',async()=>{
  await A.goto(base);await A.getByRole('button',{name:/^관리/}).click();await dialog.getByRole('tab',{name:'백업',exact:true}).click();
  await field.fill(join(other,'없음'));await dialog.getByRole('button',{name:'저장'}).click();
  await A.getByText(/폴더를 찾을 수 없습니다/).first().waitFor();
  assert.equal((await req('GET','/backups')).length,1);
});
await step('다른 디스크 폴더에 바로 백업',async()=>{
  await field.fill(other);await dialog.getByRole('button',{name:'저장'}).click();
  await dialog.locator('.backup-places li').nth(1).filter({hasText:other}).filter({hasText:'정상'}).waitFor();
  assert.ok(readdirSync(other).some(f=>f.endsWith('.db')),'a backup is there');
  await A.screenshot({path:'bp1.png'});
});
await step('그만 쓰면 하나만 남음',async()=>{
  await dialog.getByRole('button',{name:'그만 쓰기'}).click();await dialog.getByRole('button',{name:'정말 그만 쓰기'}).click();
  await dialog.locator('.backup-places li').nth(1).waitFor({state:'detached'});
  assert.equal(await field.inputValue(),'');
});
console.log('errors',errs);await b.close();
