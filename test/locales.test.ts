import { missionTitle, missionBody, missionTarget } from '../web/src/tutorialLocale.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { LANGUAGE_IDS, resolveLanguage, languageInstruction } from '../shared/locales.ts';
import en from '../web/src/locales/en.ts';
import ja from '../web/src/locales/ja.ts';
import de from '../web/src/locales/de.ts';
import fr from '../web/src/locales/fr.ts';
import es from '../web/src/locales/es.ts';
import { applyLanguage, t, messages } from '../web/src/i18n.ts';
import { columnName, formatDue, formatDay, formatTime } from '../web/src/format.ts';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';

test('language negotiation uses supported browser choices and all catalogs preserve interpolation', () => {
 assert.equal(resolveLanguage('de', ['ko-KR']), 'de');
 assert.equal(resolveLanguage('auto', ['zh-CN','fr-CA','en-US']), 'fr');
 assert.equal(resolveLanguage(null, ['es-MX']), 'es');
 assert.equal(resolveLanguage(null, ['fr,en;q=0.8']), 'fr');
 assert.equal(resolveLanguage(null, ['fr;q=0,es;q=0.8']), 'es');
 assert.equal(resolveLanguage('auto', ['ar','zh']), 'ko');
 assert.equal(resolveLanguage('EN-us', []), 'ko', 'only supported persisted values are accepted');
 const files = { en, ja, de, fr, es };
 for (const table of Object.values(files)) assert.deepEqual(Object.keys(table), Object.keys(en), 'every language has every message');
 for (const key of Object.keys(en)) {
  const slots = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(m=>m[1]).sort();
  for (const table of Object.values(files)) { const value = table[key]; assert.ok(value.trim()); assert.deepEqual(slots(value),slots(key),key); }
 }
});

test('language changes update static labels and date formats without changing unrelated authored text', async () => {
 const labels = messages({ name: '내 계정', tabs: ['프로필','화면'] });
 try {
  await applyLanguage('en');
  assert.equal(labels.name, 'My account');
  assert.deepEqual([...labels.tabs], ['Profile','Appearance']);
  assert.equal(t('{0}단계 중 {1}단계', {0:5,1:2}), 'Step 2 of 5');
  assert.equal(t('내 계정의 원문 댓글'), '내 계정의 원문 댓글');
  assert.equal(columnName('할 일'),'To do');
  assert.equal(columnName('검토'),'검토');
  assert.equal(formatDue(new Date().toLocaleDateString('sv')), 'today'); // the local day, as due dates are read, not that of UTC
  assert.match(formatDay('2026-12-19'), /Dec/);
  assert.equal(formatTime(new Date().toISOString()), 'Just now');
  await applyLanguage('ja'); assert.equal(labels.name,'マイアカウント');
  await applyLanguage('de'); assert.equal(labels.tabs[1],'Darstellung');
  assert.match(languageInstruction('es'),/Response language: Spanish/);
  assert.equal(languageInstruction('ko'), '');
 } finally { await applyLanguage('ko'); }
});

test('account language persists independently and summaries cannot be overwritten by an old-language request', async () => {
 const dir=mkdtempSync(join(tmpdir(),'mira-locales-')),db=openDb(':memory:');
 const seen: any[]=[];
 const model=createServer(async(req,res)=>{
  let raw='';for await(const part of req)raw+=part;
  if(req.method!=='POST')return res.end(JSON.stringify({data:[{id:'test',state:'loaded'}]}));
  seen.push(JSON.parse(raw));res.setHeader('content-type','text/event-stream');res.end('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n');
 });
 await new Promise<void>(done=>model.listen(0,'127.0.0.1',done));
 const app=createApp(db,join(dir,'files'),{url:`http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`,model:'test',labelDelay:3600000});
 const actor=()=>{let cookie='';return async(method:string,path:string,data?:unknown,language='ko')=>{
  const res=await app.request('/api'+path,{method,headers:{cookie,'x-mira':'1','content-type':'application/json','accept-language':language},body:data===undefined?undefined:JSON.stringify(data)});
  if(res.headers.getSetCookie().length)cookie=res.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  return res;
 }};
 const root=actor(),member=actor();
 const json=async(r:Promise<Response>)=>(await r).json() as Promise<any>;
 try{
  await root('POST','/setup',{name:'Root',email:'root@example.com',password:'password-1'});
  const {token}=await json(root('POST','/invites',{role:'member'}));
  await member('POST','/invites/'+token,{name:'Member',email:'member@example.com',password:'password-2'});
  for(const language of [...LANGUAGE_IDS,'auto']){assert.equal((await root('PATCH','/me/settings',{language})).status,200);assert.equal((await json(root('GET','/me'))).settings.language,language)}
  assert.equal((await root('PATCH','/me/settings',{language:'xx'})).status,400);
  assert.deepEqual((await json(member('GET','/me'))).settings,{});
  const {id}=await json(root('POST','/boards',{name:'원문 유지', isPublic: true }));
  const path=`/boards/${id}/summaries/board`;
  await root('GET',path);
  await root('PUT',path,{facts:'data',text:'한국어 요약',language:'ko'});
  assert.equal((await json(root('GET',path))).text,'한국어 요약');
  assert.equal((await json(root('GET',path,undefined,'en'))).text,null,'new language has no cached old-language summary');
  await root('PUT',path,{facts:'data',text:'늦게 끝난 한국어 응답',language:'ko'},'en');
  assert.equal((await json(root('GET',path,undefined,'en'))).text,null,'stale request must not overwrite new-language cache');
  await root('PUT',path,{facts:'data',text:'English summary',language:'en'},'en');
  assert.equal((await json(root('GET',path,undefined,'en'))).text,'English summary');
  const answer=await root('POST','/ai',{system:'Return 답: and a structured table.',prompt:'Summarize',deep:false,feature:'summaries'},'fr');
  assert.equal(answer.status,200);await answer.text();
  assert.match(seen.at(-1).messages[0].content,/Response language: French/);
  assert.match(seen.at(-1).messages[0].content,/Preserve all existing user-authored names/);
  assert.equal((await json(root('GET',`/boards/${id}`))).board.name,'원문 유지');
 }finally{await root('PATCH','/ai/feature',{enabled:false});await new Promise(r=>setTimeout(r,20));model.closeAllConnections();model.close();db.close();rmSync(dir,{recursive:true,force:true})}
});

test('only system tutorial content is translated, including accessibility targets', async () => {
 const source = { type: 'doc', content: [{type:'paragraph', content:[{type:'text', text:'연습 카드를 여세요.'}]}] };
 try {
  await applyLanguage('de');
  assert.equal(missionTitle('미션 1. 카드 만들기'), 'Mission 1. Karte erstellen');
  assert.equal(missionBody(source)?.content?.[0].content?.[0].text, 'Übungskarte öffnen.');
  assert.equal(source.content[0].content[0].text, '연습 카드를 여세요.');
  assert.equal(missionTarget('.top-end [aria-label="검색"]'), '.top-end [aria-label="Suchen"]');
  assert.equal(missionTarget('.bell[aria-label^="확인하지 않은 알림"]'), '.bell[data-unread]');
 } finally { await applyLanguage('ko'); }
});
