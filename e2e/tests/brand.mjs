import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`bfail-${++n}.png`})}};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();const get=async u=>(await A.request.get(base+'/api'+u)).json();
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {id:bid}=await post('/boards',{name:'웹사이트 개편', isPublic:true});const {columns:[todo,doing,done]}=await get('/boards/'+bid);
await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'결제 오류 재현',assigneeId:1});await post(`/boards/${bid}/cards`,{columnId:doing.id,title:'랜딩 문구'});await post(`/boards/${bid}/cards`,{columnId:done.id,title:'도메인 연결'});
// What it compares from: the app's own colors, light or dark with the system. Who has not chosen has the brand's, dark.
await A.request.fetch(base+'/api/me/settings',{method:'PATCH',headers:H,data:{theme:'auto',palette:'basic'}});
const palette=()=>A.evaluate(()=>document.documentElement.dataset.palette);
// Letters on what they stand on, in pairs of variables.
const PAIRS=[['ink','ground'],['muted','ground'],['muted','side'],['accent','ground'],['accent','accent-soft'],['on-accent','accent'],['card-tone','ground'],['card-tone','card-tone-soft'],['own-tone','ground'],['own-tone','own-tone-soft'],['process-ink','process'],['warn','ground']];
const contrasts=()=>A.evaluate(pairs=>{const cv=document.createElement('canvas').getContext('2d',{willReadFrequently:true});const rgb=c=>{cv.clearRect(0,0,1,1);cv.fillStyle=c;cv.fillRect(0,0,1,1);return [...cv.getImageData(0,0,1,1).data]};const v=n=>{const e=document.createElement('i');e.style.color=`var(--${n})`;document.body.append(e);const c=getComputedStyle(e).color;e.remove();return c};const lum=c=>{const [r,g,b]=rgb(c).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b};return pairs.map(([f,g])=>{const a=lum(v(f)),b=lum(v(g));return [`${f}/${g}`,+((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(1)]})},PAIRS);

await step('내 계정에서 Mira 브랜드 색 테마를 고르고, 다시 열어도 남음',async()=>{await A.goto(base+`/b/${bid}/1`);await A.locator('.card-panel').waitFor();assert.equal(await palette(),'basic');const before=await A.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent'));const processOf=()=>A.evaluate(()=>['--process','--process-line','--process-ink'].map(n=>getComputedStyle(document.documentElement).getPropertyValue(n)));const purple=await processOf();
 await A.getByLabel('내 계정').click();await A.getByRole('button',{name:'계정 설정'}).click();await A.getByRole('tab',{name:'화면'}).click();const g=A.getByRole('group',{name:'색 테마'});const ys=await Promise.all(['색 테마','화면 모드'].map(t=>A.getByRole('group',{name:t}).boundingBox().then(b=>b.y)));assert.ok(ys[0]<ys[1],'색 테마가 화면 모드 위');await g.getByText('Mira 브랜드').click();assert.equal(await g.getByText('Mira 브랜드').getAttribute('aria-pressed'),'true');assert.equal(await palette(),'brand');await A.waitForTimeout(150);await A.screenshot({path:'b1-account.png'});await A.keyboard.press('Escape');
 assert.notEqual(await A.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent')),before);assert.deepEqual(await processOf(),purple,'processes stay purple');assert.equal(await A.locator('.topbar').evaluate(e=>getComputedStyle(e).backgroundImage.includes('gradient')),true);await A.reload();await A.locator('.card-panel').waitFor();assert.equal(await palette(),'brand');await A.waitForTimeout(200);await A.screenshot({path:'b2-light.png'})});

await step('글자 대비 4.5 이상 (라이트, 다크)',async()=>{for(const m of ['light','dark']){await A.emulateMedia({colorScheme:m});await A.waitForTimeout(100);const r=await contrasts();console.log('     ',m,r.map(([k,v])=>`${k} ${v}`).join(', '));const low=r.filter(([,v])=>v<4.5);assert.deepEqual(low,[])}
 await A.waitForTimeout(150);await A.screenshot({path:'b3-dark.png'});await A.locator('.top-end').getByLabel('검색',{exact:true}).click();await A.keyboard.type('결제');await A.locator('.search-dialog [role=option]').first().waitFor();await A.waitForTimeout(300);await A.screenshot({path:'b4-search.png'});await A.keyboard.press('Escape')});

await step('기본 색으로 돌아감',async()=>{await A.emulateMedia({colorScheme:'light'});await A.getByLabel('내 계정').click();await A.getByRole('button',{name:'계정 설정'}).click();await A.getByRole('tab',{name:'화면'}).click();await A.getByRole('group',{name:'색 테마'}).getByText('기본').click();assert.equal(await palette(),'basic');assert.equal(await A.evaluate(()=>localStorage.getItem('mira.palette')),'basic','처음 색이 아니라서 브라우저에도 남음')});
console.log('console errors:',[...new Set(errs)]);await b.close();
