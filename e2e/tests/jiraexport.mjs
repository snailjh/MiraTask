import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
// Jira is e2e/fake-jira.mjs, on another address than Mira Task, as a company's Jira would be.
const base='http://localhost:4555',H={'x-mira':'1'},jira='http://127.0.0.1:4670/jira';
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);
const J=await c.newPage();J.setDefaultTimeout(10_000);
for(const P of [A,J]){P.on('pageerror',e=>errs.push('PAGE '+e.stack));P.on('console',m=>m.type()==='error'&&!/status of 40[14]/.test(m.text())&&errs.push(m.text()))}
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await J.screenshot({path:`jxfail-${++n}.png`});await A.screenshot({path:`jxfail-${n}-mira.png`})}};
await A.request.post(base+'/api/setup',{headers:H,data:{name:'김서연',email:'a@example.com',password:'password-1'}});
/** What is in a zip, with Python's zipfile, which also checks every file against its CRC. */
const unzip=path=>JSON.parse(execFileSync('python3',['-c',`import zipfile,json,sys,base64
z=zipfile.ZipFile(sys.argv[1]);bad=z.testzip()
print(json.dumps({'bad':bad,'files':{i.filename:base64.b64encode(z.read(i)).decode() for i in z.infolist()}}))`,path],{maxBuffer:64*1024*1024}).toString());
const read=(z,name)=>Buffer.from(z.files[name],'base64');
const sha=buf=>createHash('sha256').update(buf).digest('hex');
let code;const panel=J.locator('#mira-jira-export');
const press=async()=>{await J.evaluate(c=>(0,eval)(decodeURIComponent(c.slice('javascript:'.length))),code);await panel.locator('.box').waitFor()};
const get=async(at,fn)=>{const [d]=await Promise.all([J.waitForEvent('download',{timeout:30_000}),fn()]);const path=`jx-${at}.zip`;await d.saveAs(path);return {name:d.suggestedFilename(),z:unzip(path)}};

await step('관리 → 가져오기: 북마클릿 단추',async()=>{await A.goto(base);await A.locator('.topbar').getByRole('button',{name:/^관리/}).click();const d=A.getByRole('dialog',{name:'관리'});await d.getByRole('tab',{name:'가져오기'}).click();
 const link=d.getByRole('link',{name:'Mira로 내보내기'});code=await link.getAttribute('href');console.log('bookmarklet',code.length,'chars');assert.match(code,/^javascript:/);assert.ok(code.length<60_000,'즐겨찾기에 들어가는 길이: '+code.length);
 const at=A.url();await link.click();await A.getByText('즐겨찾기 막대로 끌어다 놓으세요',{exact:false}).waitFor();assert.equal(A.url(),at,'여기서 누르면 아무 일도 없음');assert.equal(await A.locator('#mira-jira-export').count(),0);await A.waitForTimeout(150);await d.screenshot({path:'jx1-admin.png'});await A.keyboard.press('Escape')});

await step('Jira가 아닌 화면에서는 안내만',async()=>{let said='';A.once('dialog',async x=>{said=x.message();await x.dismiss()});await A.evaluate(c=>(0,eval)(decodeURIComponent(c.slice('javascript:'.length))),code);for(let i=0;i<20&&!said;i++)await A.waitForTimeout(50);assert.match(said,/Jira 화면에서 눌러 주세요/)});

await step('로그인하지 않았으면 그렇게 알림',async()=>{await J.goto(jira+'/browse/ABC-7');await press();assert.equal(await panel.locator('input').inputValue(),'ABC','보던 프로젝트 키가 들어 있음');await panel.getByRole('button',{name:'시험 (3건)'}).click();await panel.getByText('Jira가 거절했습니다(401)',{exact:false}).waitFor();await J.screenshot({path:'jx2-login.png'})});

await step('시험 3건: 이슈, 댓글, 첨부가 Python 추출과 같은 모양으로',async()=>{await c.addCookies([{name:'JSESSIONID',value:'ok',domain:'127.0.0.1',path:'/'}]);await panel.getByRole('button',{name:'닫기'}).click();
 // As on a Jira over http, which has no crypto.subtle: the SHA-256 written by hand.
 await J.evaluate(()=>Object.defineProperty(crypto,'subtle',{value:undefined,configurable:true}));assert.equal(await J.evaluate(()=>crypto.subtle),undefined);await press();
 const {name,z}=await get('trial',()=>panel.getByRole('button',{name:'시험 (3건)'}).click());await panel.getByText('시험으로 받았습니다').waitFor();await J.screenshot({path:'jx3-trial.png'});
 assert.match(name,/^ABC_\d{8}T\d+Z\.zip$/);assert.equal(z.bad,null,'CRC가 모두 맞음');const folder=name.replace(/\.zip$/,'');
 const m=JSON.parse(read(z,folder+'/manifest.json'));assert.equal(m.trial,true);assert.equal(m.complete,false);assert.equal(m.expected_issues,55);assert.deepEqual(m.errors,[]);assert.equal(m.source,jira);assert.deepEqual(m.issues.map(i=>i.key),['ABC-1','ABC-2','ABC-3']);
 assert.equal(m.issues[0].comments,60,'50개가 넘는 댓글도 끝까지');assert.equal(JSON.parse(read(z,folder+'/comments/ABC-1.json')).length,60);
 assert.equal(JSON.parse(read(z,folder+'/issues/ABC-3.json')).fields.parent.key,'ABC-1');assert.equal(JSON.parse(read(z,folder+'/project.json')).name,'사전 협의');assert.equal(JSON.parse(read(z,folder+'/fields.json'))[1].name,'접수처');
 const files=m.issues.flatMap(i=>i.attachments);assert.deepEqual(files.map(f=>f.path),['attachments/ABC-1/101_보고서 초안.pdf','attachments/ABC-2/102_a_b_.txt','attachments/ABC-2/103_큰 그림.png']);
 for(const f of files){const buf=read(z,folder+'/'+f.path);assert.equal(buf.length,f.size);assert.equal(f.sha256,sha(buf),'SHA-256: '+f.filename)}
 assert.equal(files[2].size,1_500_000,'1MB가 넘는 첨부')});

await step('전체: 50건이 넘어도 모두, 다 받았다고',async()=>{await panel.getByRole('button',{name:'닫기'}).click();await J.reload();assert.ok(await J.evaluate(()=>!!crypto.subtle),'이번에는 브라우저의 SHA-256');await press();const {name,z}=await get('all',()=>panel.getByRole('button',{name:'전체 받기'}).click());await panel.getByText('다 받았습니다').waitFor();await panel.getByText('이슈 55건, 댓글 61개, 첨부 3개',{exact:false}).waitFor();await J.screenshot({path:'jx4-all.png'});
 const m=JSON.parse(read(z,name.replace(/\.zip$/,'')+'/manifest.json'));assert.equal(m.complete,true);assert.equal(m.issues.length,55);assert.equal(m.final_issues,55);assert.equal(new Set(m.issues.map(i=>i.key)).size,55);assert.equal(z.bad,null)});

await step('잘못된 키와 없는 프로젝트',async()=>{await panel.getByRole('button',{name:'닫기'}).click();await press();await panel.locator('input').fill('abc-1');await panel.getByRole('button',{name:'전체 받기'}).click();await panel.getByText('영문 대문자로 시작',{exact:false}).waitFor();await panel.locator('input').fill('NOPE');await panel.locator('input').press('Enter');await panel.getByText('Jira 응답 404').waitFor();await panel.getByRole('button',{name:'닫기'}).click();assert.equal(await panel.count(),0)});

// ---- Taking the files in, as a board ----
const admin=async()=>{await A.goto(base);await A.locator('.topbar').getByRole('button',{name:/^관리/}).click();const d=A.getByRole('dialog',{name:'관리'});await d.getByRole('tab',{name:'가져오기'}).click();return d};
const api=async path=>(await A.request.get(base+'/api'+path)).json();
let boardId;
const cardsOf=async()=>(await api('/boards/'+boardId)).cards;

await step('시험 3건 올리기: 미리 보고, 새 보드로',async()=>{const d=await admin();await d.getByLabel('zip 파일',{exact:true}).setInputFiles('jx-trial.zip');
 await d.getByText('3건 (Jira에는 55건)',{exact:false}).waitFor();await d.getByText('할 일 1 · 진행 중 1 · 완료 1',{exact:false}).waitFor();await d.getByText('하위 작업 1',{exact:false}).waitFor();
 await d.getByText('댓글 61개 · 첨부 3개',{exact:false}).waitFor();await d.getByText('시험으로 받은 파일입니다',{exact:false}).waitFor();
 assert.equal(await d.getByLabel('만들 보드 이름').inputValue(),'사전 협의');
 const kim=d.getByLabel('김서연의 Mira 팀원'),park=d.getByLabel('박민수의 Mira 팀원');assert.equal(await kim.locator('option:checked').textContent(),'김서연 · a@example.com','대소문자가 달라도 이메일로');assert.equal(await park.inputValue(),'','없는 사람은 담당자 없음');
 await d.screenshot({path:'jx5-preview.png'});await d.getByRole('button',{name:'가져오기',exact:true}).click();await d.getByText('3건을 가져왔습니다').waitFor({timeout:20_000});await d.screenshot({path:'jx6-done.png'});
 await d.getByRole('button',{name:'보드로 가기'}).click();await A.waitForURL(/\/b\/\d+/);boardId=Number(/\/b\/(\d+)/.exec(A.url())[1]);
 const board=await api('/boards/'+boardId);assert.equal(board.board?.name??board.name,'사전 협의');assert.deepEqual(board.columns.map(c=>c.name),['할 일','진행 중','완료']);
 const cards=board.cards,by=t=>cards.find(c=>c.title===t);assert.equal(cards.length,3);
 const [c1,c2,c3]=['시험 이슈 1','시험 이슈 2','시험 이슈 3'].map(by);
 assert.equal(c1.columnId,board.columns[0].id);assert.equal(c2.columnId,board.columns[1].id);assert.equal(c3.columnId,board.columns[2].id);
 assert.equal(c3.parentId,c1.id,'하위 작업은 그 이슈 아래');assert.equal(c1.priority,'urgent');assert.equal(c2.priority,'low');
 assert.equal(c1.startDate,'2026-09-02');assert.equal(c1.dueDate,'2026-10-15');assert.equal(c3.doneDate,'2026-10-02');
 const me=(await api('/me')).user;assert.equal(c1.assigneeId,me.id);assert.equal(c2.assigneeId,null);
 assert.equal(c1.commentCount,60);assert.equal(c1.fileCount,1);assert.equal(c2.fileCount,2);
 await A.getByText('시험 이슈 1').first().click();const page=A.locator('.card-detail, [role=dialog]').last();
 // The picture of an attachment of another issue shows that file; one never exported is its name; Jira's own icons are left out.
 const pic=A.locator('img[alt="큰 그림.png"]');await pic.waitFor();assert.match(await pic.getAttribute('src'),/^\/api\/files\/[0-9a-f]{32}$/);await A.waitForFunction(()=>document.querySelector('img[alt="큰 그림.png"]')?.naturalWidth===240);
 await A.getByText('[그림: 없는 그림.png]').waitFor();assert.equal(await A.locator('img[src*="link_attachment"], img[src*="jira_"]').count(),0);assert.equal(await A.getByText('link_attachment',{exact:false}).count(),0);
 assert.equal(await A.getByText('Jira 원본').count(),0,'Jira 원본은 넣지 않음');assert.equal(await A.locator('a[href="http://127.0.0.1:4670/jira/browse/ABC-2"]').count()>0,true,'본문 링크는 Jira 주소로');
 await A.getByText('Jira · 작성자 · 2026-10-01 10:00',{exact:false}).first().waitFor();await A.getByText('보고서 초안.pdf').first().waitFor();await A.screenshot({path:'jx7-card.png'});
 const audit=await api('/audit');assert.ok(audit.some(e=>e.action==='jira-import'&&e.detail==='ABC 3건'))});

await step('전체를 올리면 같은 보드에 나머지만',async()=>{const d=await admin();await d.getByLabel('zip 파일',{exact:true}).setInputFiles('jx-all.zip');await d.getByText('사전 협의 보드로 3건 가져온 적이 있습니다',{exact:false}).waitFor();assert.equal(await d.getByLabel('만들 보드 이름').count(),0);
 await d.getByText('할 일 19 · 진행 중 18 · 완료 18',{exact:false}).waitFor();await d.screenshot({path:'jx8-again.png'});await d.getByRole('button',{name:'이어서 가져오기'}).click();await d.getByText('55건을 가져왔습니다').waitFor({timeout:30_000});
 const cards=await cardsOf();assert.equal(cards.length,55);assert.equal(new Set(cards.map(c=>c.title)).size,55,'두 번 들어간 것 없음');assert.equal(cards.reduce((n,c)=>n+c.fileCount,0),3);assert.equal(cards.reduce((n,c)=>n+c.commentCount,0),61);
 const boards=await api('/boards');assert.equal(boards.filter(x=>x.name==='사전 협의').length,1,'새 보드를 또 만들지 않음');await A.keyboard.press('Escape')});

await step('jira-to-dooray 폴더와 압축한 zip도: 이미 있는 것은 건너뜀',async()=>{
 // As export_jira.py leaves it on Windows: the attachment paths from where it ran, and comments without their HTML.
 execFileSync('python3',['-c',`import zipfile,json,sys,os,shutil
z=zipfile.ZipFile('jx-all.zip');root=z.namelist()[0].split('/')[0];shutil.rmtree('jx-py',True);z.extractall('jx-py')
d=os.path.join('jx-py',root);m=json.load(open(os.path.join(d,'manifest.json'),encoding='utf-8'))
for i in m['issues']:
  for a in i['attachments']: a['path']='exports\\\\'+root+'\\\\'+a['path'].replace('/','\\\\')
m['exporter']=None
json.dump(m,open(os.path.join(d,'manifest.json'),'w',encoding='utf-8'),ensure_ascii=False)
for f in os.listdir(os.path.join(d,'comments')):
  p=os.path.join(d,'comments',f);c=json.load(open(p,encoding='utf-8'))
  for x in c: x.pop('renderedBody',None)
  json.dump(c,open(p,'w',encoding='utf-8'),ensure_ascii=False)
w=zipfile.ZipFile('jx-py.zip','w',zipfile.ZIP_DEFLATED)
for top,_,files in os.walk(d):
  for f in files: p=os.path.join(top,f);w.write(p,os.path.relpath(p,'jx-py'))
w.close();print(root)`]);
 const root=execFileSync('python3',['-c','import os;print(os.listdir("jx-py")[0])']).toString().trim();
 let d=await admin();// Chrome asks before a folder goes to a site over http, which Playwright cannot answer: the files are given as Chrome would.
 const files=readdirSync('jx-py/'+root,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>{const path=join(f.parentPath,f.name);return {path:relative('jx-py',path),data:readFileSync(path).toString('base64')}});
 await d.getByLabel('폴더').evaluate((input,files)=>{const dt=new DataTransfer();for(const f of files){const file=new File([Uint8Array.from(atob(f.data),c=>c.charCodeAt(0))],f.path.split('/').pop());Object.defineProperty(file,'webkitRelativePath',{value:f.path});dt.items.add(file)}
  input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))},files);await d.getByText('사전 협의 보드로 55건 가져온 적이 있습니다',{exact:false}).waitFor();await d.getByText('댓글 61개 · 첨부 3개',{exact:false}).waitFor();
 await d.getByRole('button',{name:'이어서 가져오기'}).click();await d.getByText('55건을 가져왔습니다').waitFor({timeout:30_000});await A.keyboard.press('Escape');
 d=await admin();await d.getByLabel('zip 파일',{exact:true}).setInputFiles('jx-py.zip');await d.getByText('사전 협의 보드로 55건',{exact:false}).waitFor();await A.keyboard.press('Escape');
 assert.equal((await cardsOf()).length,55)});

await step('깨진 파일은 올리기 전에 막음',async()=>{
 execFileSync('python3',['-c',`import zipfile
src=zipfile.ZipFile('jx-all.zip');w=zipfile.ZipFile('jx-bad.zip','w')
for i in src.infolist():
  if '/comments/ABC-1.json' in i.filename: continue
  w.writestr(i,src.read(i))
w.close()`]);
 const d=await admin();await d.getByLabel('zip 파일',{exact:true}).setInputFiles('jx-bad.zip');await d.getByText('comments/ABC-1.json이 없습니다',{exact:false}).waitFor();
 await d.getByLabel('zip 파일',{exact:true}).setInputFiles({name:'x.zip',mimeType:'application/zip',buffer:Buffer.from('not a zip')});await d.getByText('zip 파일이 아니거나',{exact:false}).waitFor();await d.screenshot({path:'jx9-bad.png'});await A.keyboard.press('Escape')});

console.log('console errors:',[...new Set(errs)]);await b.close();
