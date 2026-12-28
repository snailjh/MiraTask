import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { retireDocumentBoards } from '../../server/db.ts';
const base='http://localhost:4555';
const browser=await chromium.launch({channel:'chrome'});
const context=await browser.newContext({viewport:{width:1400,height:900}});
const page=await context.newPage();page.setDefaultTimeout(8000);
const errors=[];page.on('pageerror',e=>errors.push(String(e)));
const req=async(method,path,data)=>{
 const res=await page.request.fetch(base+'/api'+path,{method,data,headers:{'x-mira':'1'}});
 assert.ok(res.ok(),`${method} ${path}: ${res.status()}`);return res.json();
};
try {
 await req('POST','/setup',{name:'관리자',email:'a@example.com',password:'password-1'});
 const me=(await req('GET','/me')).user.id;
 const boardId=(await req('POST','/boards',{name:'이전 문서 보드', isPublic: true })).id;
 const board=await req('GET',`/boards/${boardId}`);
 const card=await req('POST',`/boards/${boardId}/cards`,{title:'보존할 문서',columnId:board.columns[0].id});
 const db=new DatabaseSync(join(process.env.E2E_DATA,'mira.db'));
 const original=Buffer.from('original archived HWPX');
 db.prepare("UPDATE boards SET body_editor='rhwp' WHERE id=?").run(boardId);
 db.prepare("UPDATE cards SET description='',body_text='이전 문서의 본문' WHERE id=?").run(card.id);
 db.prepare('INSERT INTO document_versions(card_id,user_id,saved_at,digest,bytes) VALUES(?,?,?,?,?)').run(card.id,me,new Date().toISOString(),'original',original);
 retireDocumentBoards(db);db.close();
 await page.goto(base+`/b/${boardId}/${card.number}`);
 await page.locator('.tiptap[contenteditable=true]').waitFor();
 assert.match(await page.locator('.tiptap').innerText(),/이전 문서의 본문/);
 assert.equal(await page.locator('.rhwp-document,iframe').count(),0);
 // 새 문서 보드 is a wiki of pages now, not RHWP: a board that was RHWP stays a task board.
 assert.equal((await req('GET',`/boards/${boardId}`)).board.kind,'tasks');
 console.log('ok RHWP 제거, 기존 보드는 일반 편집기로 전환');
 const downloadPromise=page.waitForEvent('download');
 await page.getByRole('link',{name:/원본 내려받기/}).click();
 const download=await downloadPromise;
 assert.match(download.suggestedFilename(),/\.hwpx$/);
 assert.deepEqual(readFileSync(await download.path()),original);
 console.log('ok 기존 HWPX 원본을 손실 없이 다운로드');
 await page.locator('.tiptap[contenteditable=true]').fill('일반 작업 보드에서 수정했습니다');
 await page.locator('.panel-title').click();
 for(let i=0;i<50;i++){
  const current=await req('GET',`/cards/${card.id}`);
  if(JSON.stringify(current.description).includes('일반 작업 보드에서 수정했습니다'))break;
  await page.waitForTimeout(100);
 }
 await page.reload();
 await page.locator('.tiptap[contenteditable=true]').waitFor();
 assert.match(await page.locator('.tiptap').innerText(),/일반 작업 보드에서 수정했습니다/);
 assert.equal(await page.getByRole('link',{name:/원본 내려받기/}).count(),1);
 assert.deepEqual(errors,[]);
 await page.screenshot({path:'retired-documents.png'});
 console.log('ok 일반 본문 편집과 재열기, 원본 보존 유지');
} finally {await browser.close();}
