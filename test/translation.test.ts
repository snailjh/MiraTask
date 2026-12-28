import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { translationPlan,translationVersion,validTranslation } from '../shared/translation.ts';
import type { RichNode } from '../shared/richText.ts';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';

test('translation changes only eligible text and keeps names, mentions, literal data, code, math and document structure',()=>{
 const body={type:'doc',content:[
  {type:'paragraph',content:[{type:'text',text:'홍길동 @홍길동 수량 3개, 날짜 2026-12-20 09:30 https://example.com/test `x=3` $a+b$ \\(x+y\\)',marks:[{type:'bold'}]}]},
  {type:'codeBlock',attrs:{language:'javascript'},content:[{type:'text',text:'const 이름 = 42;'}]},
  {type:'inlineMath',attrs:{latex:'x^2+3'}},
  {type:'paragraph',content:[{type:'text',text:'name@example.com 코드',marks:[{type:'link',attrs:{href:'https://example.com',target:'_blank'}}]},{type:'text',text:'그대로',marks:[{type:'code'}]}]},
 ]};
 const snapshot=JSON.stringify(body), plan=translationPlan(body,['홍길동']);
 assert.equal(plan.parts.length,2);
 assert.ok(plan.parts.every(p=>!p.text.includes('홍길동')&&!p.text.includes('example.com')));
 const translated=new Map(plan.parts.map(p=>[p.key,'Translated '+p.text]));
 assert.ok(plan.parts.every(p=>validTranslation(p.text,translated.get(p.key)!)));
 const rendered=plan.render(translated) as typeof body;
 assert.equal(rendered.content[0].content?.[0].text,'Translated '+body.content[0].content![0].text);
 assert.deepEqual(rendered.content[1],body.content[1]);assert.deepEqual(rendered.content[2],body.content[2]);
 assert.deepEqual(Reflect.get(rendered.content[3].content![0],'marks'),Reflect.get(body.content[3].content![0],'marks'));
 assert.equal(rendered.content[3].content?.[1].text,'그대로');
 assert.equal(JSON.stringify(body),snapshot,'original tree never changes');
 assert.equal(translationVersion({type:'text',text:'same'}),translationVersion({text:'same',type:'text'}),'property order does not change document version');
 assert.equal(validTranslation('수량 ⟦KEEP_0⟧','quantity 999'),false);
 assert.equal(validTranslation('수량 ⟦KEEP_0⟧','quantity ⟦KEEP_0⟧ ⟦KEEP_0⟧'),false);
 assert.equal(validTranslation('안내','[link](javascript:alert())'),false);
 assert.equal(validTranslation('안내','<script>alert()</script>'),false);
});

test('long documents keep all text and line boundaries, with small independent translation runs',()=>{
 const source='# 안내\n- '+('아주 긴 문장입니다. '.repeat(500))+'\n```js\nconst 한국어 = 3;\n```\n끝 12:30';
 const plan=translationPlan(source);
 assert.ok(plan.parts.length>5);
 assert.ok(plan.parts.every(p=>p.text.length<=1300));
 assert.equal(plan.render(new Map()),source);
 assert.ok(plan.parts.every(p=>!p.text.includes('\n')));
 const translated=new Map(plan.parts.map(p=>[p.key,'Translated '+p.text]));
 const shown=String(plan.render(translated));
 assert.ok(shown.startsWith('# Translated 안내\n- Translated '));
 assert.ok(shown.includes('```js\nconst 한국어 = 3;\n```'));
 assert.equal(shown.split('\n').length,source.split('\n').length);
 assert.ok(!shown.includes('⟦KEEP_'));
});

test('angle-bracket headings and ordinary role words translate while HTML, mentions, names and URLs remain protected',()=>{
 const source='< 사내 업무 시스템 >\n업무관리시스템: https://work.example.com\n고객 포털: https://portal.example.com\n고객 포털 관리자: https://portal-admin.example.com\nPPT 생성기: https://docs.example.com\n※ 위 사이트는 전부 SSO 인증 방식을 통한 관리자 인증\n@관리자 관리자님 홍길동 <STRONG title="원문 > 설명">안내</STRONG>';
 const plan=translationPlan(source,['관리자','홍길동']);
 assert.ok(plan.parts.some(p=>p.text.includes('사내 업무 시스템')),'angle-bracket text is included in the model input');
 assert.ok(plan.parts.some(p=>p.text.includes('포털 관리자')),'a display name matching a role does not freeze ordinary role vocabulary');
 assert.ok(plan.parts.some(p=>p.text.includes('관리자 인증')));
 assert.ok(plan.parts.every(p=>!p.text.includes('https://')&&!p.text.includes('@관리자')&&!p.text.includes('홍길동')));
 const translated=new Map(plan.parts.map(p=>[p.key,p.text.replaceAll('사내 업무 시스템','Internal Work System').replaceAll('업무관리시스템','Work Management System').replaceAll('고객 포털','Customer Portal').replaceAll('관리자','Administrator').replaceAll('생성기','Generator').replaceAll('위 사이트는 전부 SSO 인증 방식을 통한','All sites use SSO for').replaceAll('인증','authentication').replaceAll('안내','Guide')]));
 assert.ok(plan.parts.every(p=>validTranslation(p.text,translated.get(p.key)!)));
 const shown=String(plan.render(translated));
 assert.ok(shown.startsWith('< Internal Work System >\n'));
 assert.ok(shown.includes('Customer Portal Administrator: https://portal-admin.example.com'));
 assert.ok(shown.includes('All sites use SSO for Administrator authentication'));
 assert.ok(shown.includes('@관리자 관리자님 홍길동 <STRONG title="원문 > 설명">Guide</STRONG>'));
 for(const url of ['https://work.example.com','https://portal.example.com','https://portal-admin.example.com','https://docs.example.com'])assert.ok(shown.includes(url));
 assert.equal(validTranslation(plan.parts[0].text,'< Internal Work System >'),false,'the model cannot invent raw markup');
});

test('server translations are opt-in, permission checked even when cached, language/version scoped and never saved to originals',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'mira-translate-')),db=openDb(':memory:');
 const calls:{language:string;items:{id:string;text:string}[]}[]=[];
 let hold=false,closed=false,rejectProtected=true;
 const model=createServer(async(req,res)=>{
  if(req.method!=='POST')return res.end(JSON.stringify({data:[{id:'fixture',state:'loaded'}]}));
  let raw='';for await(const part of req)raw+=part;
  const request=JSON.parse(raw),items=JSON.parse(request.messages[1].content).items;
  const language=request.messages[0].content.match(/to (\w+)/)?.[1]??'';
  calls.push({language,items});
  if(hold){res.writeHead(200,{'content-type':'text/event-stream'});res.write('data: {"choices":[{"delta":{"reasoning_content":"working"}}]}\n\n');res.on('close',()=>closed=true);return;}
  const text=JSON.stringify({items:items.map((i:{id:string;text:string})=>({...i,text:'Translated '+(rejectProtected&&i.text.includes('검증 실패')?i.text.replace(/⟦KEEP_\d+⟧/g,''):i.text)}))});
  res.setHeader('content-type','text/event-stream');res.end('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: [DONE]\n\n');
 });
 await new Promise<void>(done=>model.listen(0,'127.0.0.1',done));
 const app=createApp(db,join(dir,'files'),{url:`http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`,model:'fixture',labelDelay:3600000});
 const actor=()=>{let cookie='';return async(method:string,path:string,data?:unknown)=>{
  const res=await app.request('/api'+path,{method,headers:{cookie,'x-mira':'1','content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
  if(res.headers.getSetCookie().length)cookie=res.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  return {status:res.status,data:await res.json() as any};
 }};
 const root=actor(),member=actor();
 const request=(who:ReturnType<typeof actor>,kind:string,id:number,language='en',extra={})=>who('POST','/ai/translate',{kind,id,language,...extra});
 const ready=async(kind:string,id:number,language='en',extra={})=>{
  for(let i=0;i<150;i++){
   const result=await request(root,kind,id,language,extra);
   assert.equal(result.status===200||result.status===202,true,JSON.stringify(result));
   if(['ready','same','failed'].includes(result.data.state))return result.data;
   await new Promise(r=>setTimeout(r,20));
  }
  throw new Error('Translation did not finish');
 };
 try{
  await root('POST','/setup',{name:'홍길동',email:'root@example.com',password:'password-1'});
  const invite=await root('POST','/invites',{role:'member'});
  await member('POST','/invites/'+invite.data.token,{name:'Member',email:'member@example.com',password:'password-2'});
  const board=(await root('POST','/boards',{name:'비공개',isPublic:false})).data.id;
  const columns=(await root('GET','/boards/'+board)).data.columns;
  const card=(await root('POST',`/boards/${board}/cards`,{title:'회의 준비 홍길동 3개',columnId:columns[0].id})).data.id;
  assert.equal((await request(root,'title',card)).status,403,'disabled by default');assert.equal(calls.length,0);
  const manualBody:RichNode={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'수동으로 읽을 본문 3개'}]}]};
  await root('PATCH','/cards/'+card,{description:manualBody});
  assert.equal((await request(root,'body',card)).status,403);
  assert.equal((await request(root,'title',card,'en',{manual:true})).status,400,'manual translation is scoped to the body');
  assert.equal((await request(member,'body',card,'en',{manual:true})).status,404,'manual requests retain source access checks');
  assert.equal((await ready('body',card,'en',{manual:true})).state,'ready','manual body translation works without automatic translation');
  const manualCalls=calls.length;await ready('body',card,'en',{manual:true});assert.equal(calls.length,manualCalls,'manual translation reuses the database cache');
  assert.deepEqual((await root('GET','/cards/'+card)).data.description,manualBody);
  assert.notEqual((await root('GET','/me')).data.settings.autoTranslate,true,'manual requests do not opt the user into automatic translation');
  for(const who of [root,member])assert.equal((await who('PATCH','/me/settings',{autoTranslate:true})).status,200);
  assert.equal((await root('PATCH','/me/settings',{autoTranslate:'yes'})).status,400);
  assert.equal((await request(member,'title',card)).status,404);
  assert.equal((await request(root,'title',card,'en',{source:'caller text'})).status,400,'callers cannot inject arbitrary source data');
  const original=(await root('GET','/boards/'+board)).data.cards.find((c:any)=>c.id===card);
  const title=await ready('title',card);
  assert.equal(title.state,'ready');assert.equal(title.content,'Translated '+original.title);
  const otherBoard=(await root('POST','/boards',{name:'別の秘密',isPublic:false})).data.id;
  const otherCol=(await root('GET','/boards/'+otherBoard)).data.columns[0].id;
  const otherCard=(await root('POST',`/boards/${otherBoard}/cards`,{title:'完全な別の秘密',columnId:otherCol})).data.id;
  const cross=calls.length;
  await root('PATCH','/cards/'+card,{title:'別々の会議'});
  await Promise.all([request(root,'title',card),request(root,'title',otherCard)]);
  await ready('title',card);await ready('title',otherCard);
  assert.ok(calls.slice(cross).every(call=>!(call.items.some(i=>i.text.includes('別々の会議'))&&call.items.some(i=>i.text.includes('完全な別の秘密')))),'different permission domains never share a model prompt');
  const beforeMove=calls.length;
  assert.equal((await root('POST',`/cards/${otherCard}/board`,{boardId:board})).status,200);
  await ready('title',otherCard);
  assert.ok(calls.length>beforeMove,'moving a card to another permission domain does not reuse translations made with its previous board');
  await root('PATCH','/cards/'+card,{title:original.title});await ready('title',card);
  const before=calls.length;assert.equal((await request(root,'title',card)).data.state,'ready');assert.equal(calls.length,before,'cache read does not call model');
  assert.equal((await request(member,'title',card)).status,404,'cached private text is still inaccessible');
  await ready('title',card,'ja');assert.equal(calls.at(-1)!.language,'Japanese');assert.equal(calls[0].language,'English');
  const body:RichNode={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'첫 문장 홍길동 3개'}]},{type:'paragraph',content:[{type:'text',text:'두 번째 문장'}]}]};
  await root('PATCH','/cards/'+card,{description:body});const translated=await ready('body',card);assert.equal(translated.state,'ready');
  assert.deepEqual((await root('GET','/cards/'+card)).data.description,body,'translated body is never persisted as source');
  const next=structuredClone(body);next.content![1].content![0].text='바뀐 문장';
  await root('PATCH','/cards/'+card,{description:next});
  const n=calls.length;assert.equal((await request(root,'body',card,'en',{version:translationVersion(body)})).data.state,'changed');assert.equal(calls.length,n);
  await ready('body',card);assert.equal(calls.slice(n).flatMap(c=>c.items).length,1,'only changed paragraph is translated again');
  const comment=(await root('POST',`/cards/${card}/comments`,{body:'@홍길동 안내 12:30'})).data.id;
  assert.equal((await ready('comment',comment)).content,'Translated @홍길동 안내 12:30');
  await root('PATCH',`/boards/${board}/guide`,{text:body});assert.equal((await ready('guide',board)).state,'ready');
  assert.equal((await request(member,'guide',board)).status,404);
  const label=(await root('POST',`/boards/${board}/labels`,{name:'중요 업무',color:'blue'})).data.id;
  assert.equal((await ready('label',label)).content,'Translated 중요 업무');
  assert.equal((await request(member,'label',label)).status,404,'private label translations follow board access');
  const cachedLabels=calls.length;
  db.prepare('UPDATE content_translations SET created_at=? WHERE kind=? AND resource_id=?').run('2000-01-01T00:00:00.000Z','label',label);
  await ready('label',label);assert.equal(calls.length,cachedLabels,'unchanged translations remain reusable regardless of their age');
  const partial:RichNode={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'성공할 첫 문장'}]},{type:'paragraph',content:[{type:'text',text:'검증 실패 3개'}]},{type:'paragraph',content:[{type:'text',text:'성공할 마지막 문장'}]}]};
  await root('PATCH','/cards/'+card,{description:partial});
  const failed=await ready('body',card);
  assert.equal(failed.state,'failed');assert.equal(failed.done,2);assert.equal(failed.total,3);
  assert.equal(failed.content.content[0].content[0].text,'Translated 성공할 첫 문장');
  assert.equal(failed.content.content[1].content[0].text,'검증 실패 3개','invalid run stays in the original');
  assert.equal(failed.content.content[2].content[0].text,'Translated 성공할 마지막 문장','one invalid run does not discard valid sibling runs');
  rejectProtected=false;
  const retryCalls=calls.length;await request(root,'body',card,'en',{retry:true});
  assert.equal((await ready('body',card)).state,'ready');
  assert.equal(calls.slice(retryCalls).flatMap(c=>c.items).length,1,'retry translates only the failed run and reuses successful runs');
  const edited=structuredClone(partial);edited.content![2].content![0].text='마지막 문장만 수정';
  const editCalls=calls.length;await root('PATCH','/cards/'+card,{description:edited});await ready('body',card);
  assert.equal(calls.slice(editCalls).flatMap(c=>c.items).length,1,'later edits translate only the changed run');
  await root('PATCH','/me/settings',{autoTranslate:false});assert.equal((await request(root,'title',card)).status,403,'personal opt-out blocks even cached translations');
  await root('PATCH','/me/settings',{autoTranslate:true});
  const source=(await root('GET','/boards/'+board)).data.cards.find((c:any)=>c.id===card);assert.equal(source.title,original.title);
  hold=true;await root('PATCH','/cards/'+card,{title:'개인 설정 취소 확인'});await request(root,'title',card);
  for(let i=0;i<100&&!calls.at(-1)?.items.some(i=>i.text.includes('개인 설정'));i++)await new Promise(r=>setTimeout(r,20));
  assert.ok(calls.at(-1)?.items.some(i=>i.text.includes('개인 설정')));
  await root('PATCH','/me/settings',{autoTranslate:false});
  for(let i=0;i<100&&!closed;i++)await new Promise(r=>setTimeout(r,20));
  assert.equal(closed,true,'personal opt-out aborts the active translation when no readers remain');
  await root('PATCH','/me/settings',{autoTranslate:true});closed=false;
  await root('PATCH','/cards/'+card,{title:'아주 오래 걸리는 새 번역'});await request(root,'title',card);
  for(let i=0;i<100&&!calls.at(-1)?.items.some(i=>i.text.includes('아주 오래'));i++)await new Promise(r=>setTimeout(r,20));
  assert.ok(calls.at(-1)?.items.some(i=>i.text.includes('아주 오래')));
  await root('PATCH','/ai/feature',{enabled:false});
  for(let i=0;i<100&&!closed;i++)await new Promise(r=>setTimeout(r,20));
  assert.equal(closed,true,'turning off global AI aborts an active translation');
  assert.equal((await request(root,'title',card)).status,403);
  assert.equal((await request(root,'body',card,'en',{manual:true})).status,403,'the global AI switch also blocks manual translation');
  assert.ok(Number(db.prepare('SELECT COUNT(*) AS n FROM content_translations').get()!.n)>0);
  await root('DELETE','/comments/'+comment);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content_translations WHERE comment_id=?').get(comment)!.n,0,'deleting comments deletes derived translations');
  await root('DELETE','/labels/'+label);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content_translations WHERE label_id=?').get(label)!.n,0,'deleting labels deletes derived translations');
  await root('DELETE','/cards/'+card);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content_translations WHERE card_id=?').get(card)!.n,0,'deleting cards deletes derived translations');
 }finally{await root('PATCH','/ai/feature',{enabled:false}).catch(()=>{});await new Promise(r=>setTimeout(r,70));model.closeAllConnections();model.close();db.close();rmSync(dir,{recursive:true,force:true})}
});

test('the notice of the 슈퍼관리자 is translated on request for who is logged in, and only as it says now',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'mira-translate-notice-'));
 const asked:string[]=[];
 const model=createServer(async(req,res)=>{
  if(req.method!=='POST')return res.end(JSON.stringify({data:[{id:'fixture',state:'loaded'}]}));
  let raw='';for await(const part of req)raw+=part;
  const items=JSON.parse(JSON.parse(raw).messages[1].content).items as {id:string;text:string}[];
  asked.push(...items.map(i=>i.text));
  const text=JSON.stringify({items:items.map(i=>({id:i.id,text:'EN '+i.text}))});
  res.setHeader('content-type','text/event-stream');res.end('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: [DONE]\n\n');
 });
 await new Promise<void>(done=>model.listen(0,'127.0.0.1',done));
 const app=createApp(openDb(':memory:'),join(dir,'files'),{url:`http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`,model:'fixture',labelDelay:3600000});
 const actor=()=>{let cookie='';return async(method:string,path:string,data?:unknown)=>{
  const res=await app.request('/api'+path,{method,headers:{cookie,'x-mira':'1','content-type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
  if(res.headers.getSetCookie().length)cookie=res.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  return {status:res.status,data:await res.json() as any};
 }};
 const root=actor(),member=actor(),outside=actor();
 try{
  await root('POST','/setup',{name:'홍길동',email:'root@example.com',password:'password-1'});
  const invite=await root('POST','/invites',{role:'member'});
  await member('POST','/invites/'+invite.data.token,{name:'Member',email:'member@example.com',password:'password-2'});
  const notice=(await root('POST','/announcements',{text:'오늘 18시 점검\n자세히: https://example.com/a',level:'info',until:null,onLogin:true})).data;
  const ask=(who:ReturnType<typeof actor>,id=notice.version,extra:object={manual:true})=>who('POST','/ai/translate',{kind:'announcement',id,language:'en',...extra});
  assert.equal((await ask(member,notice.version,{})).status,403,'not without asking, while automatic translation is off');
  assert.equal((await ask(outside)).status,401,'not before the login');
  assert.equal((await ask(member,notice.version+1)).status,404,'only the notice as it is now');
  let result;
  for(let i=0;i<150;i++){result=(await ask(member)).data;if(result.state!=='pending')break;await new Promise(r=>setTimeout(r,20));}
  assert.equal(result.state,'ready');
  assert.equal(result.content,'EN 오늘 ⟦KEEP_0⟧시 점검\nEN 자세히: https://example.com/a'.replace('⟦KEEP_0⟧','18'));
  assert.ok(asked.every(t=>!t.includes('https://')),'the address is kept out of what the model reads');
  const changed=(await root('PUT','/announcements/'+notice.id,{text:'점검이 끝났습니다',level:'info',until:null,onLogin:false})).data;
  assert.equal((await ask(member)).status,404,'the old one is gone with its change');
  assert.equal((await ask(member,changed.version)).status===200||(await ask(member,changed.version)).status===202,true);
 }finally{model.close();rmSync(dir,{recursive:true,force:true});}
});
