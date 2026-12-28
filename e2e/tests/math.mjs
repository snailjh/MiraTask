import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// Formulas in the body: LaTeX between dollar signs is drawn, pressed it is changed, and the PDF has it too.
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,10).join('\n    '));await A.screenshot({path:`xfail-${++n}.png`})}};
const until=async(f,exp,n=40)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
const get=async u=>(await A.request.get(base+'/api'+u)).json();
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {id:bid}=await post('/boards',{name:'모델 평가', isPublic:true});const {columns:[todo]}=await get('/boards/'+bid);const me=(await get('/me')).user.id;
const F1='$$\\Large 2 \\times \\frac{\\text{정밀도} \\times \\text{재현율}}{\\text{정밀도} + \\text{재현율}}$$';
const P=t=>({type:'paragraph',content:[{type:'text',text:t}]});
const {id:cid,number}=await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'F1 점수',assigneeId:me});
await A.request.patch(base+'/api/cards/'+cid,{headers:H,data:{description:{type:'doc',content:[P('조화 평균으로 셉니다.'),P(F1),P('가격 $5와 $10은 글자 그대로, 오차는 $\\epsilon$ 정도.')]}}});
const d=A.locator('.card-panel'),body=d.locator('.tiptap');
const saved=async()=>(await get('/cards/'+cid)).description;

await step('저장된 $$…$$ 를 수식으로 그림, 가격은 글자 그대로',async()=>{await A.goto(base+`/b/${bid}/${number}`);await d.waitFor();
 const block=body.locator('[data-type="block-math"]');await block.locator('.katex .mfrac').waitFor();assert.equal(await body.locator('[data-type="inline-math"] .katex').count(),1,'문장 안의 $\\epsilon$');
 assert.ok(!(await body.innerText()).includes('\\frac'),'LaTeX 글자가 보이지 않음');await body.getByText('가격 $5와 $10은',{exact:false}).waitFor();
 await A.waitForTimeout(200);await d.screenshot({path:'x1-math.png'})});

await step('누르면 고치는 창, 미리보기, Esc는 카드를 닫지 않음',async()=>{const block=body.locator('[data-type="block-math"]');await block.click();const ed=A.locator('.math-editor');await ed.waitFor();
 assert.equal(await ed.locator('textarea').inputValue(),F1.slice(2,-2));await ed.locator('.math-preview .katex .mfrac').waitFor();await A.waitForTimeout(150);await A.screenshot({path:'x2-edit.png'});
 await A.keyboard.press('Escape');await ed.waitFor({state:'detached'});assert.equal(await d.count(),1,'카드는 열린 채');
 await block.click();await ed.locator('textarea').fill('F_1 = \\frac{2PR}{P+R}');await ed.locator('.math-preview .katex .msupsub').waitFor();await A.keyboard.press('Enter');await ed.waitFor({state:'detached'});
 await until(async()=>JSON.stringify(await saved()).includes('F_1 = \\\\frac{2PR}{P+R}'),true);const doc=await saved();assert.equal(doc.content[1].type,'blockMath','저장도 수식 블록으로')});

await step('본문에 $$…$$ 를 치면 그 자리에서 수식',async()=>{await body.locator('p').first().click();await A.keyboard.press('End');await A.keyboard.type(' 예: $$a^2+b^2$$');
 await until(()=>body.locator('[data-type="inline-math"]').count(),2);await until(async()=>JSON.stringify(await saved()).includes('a^2+b^2'),true)});

await step('틀린 수식은 쓴 그대로 보이고 본문은 멀쩡함',async()=>{const block=body.locator('[data-type="block-math"]');await block.click();await A.locator('.math-editor textarea').fill('\\frac{1}{');await A.keyboard.press('Enter');
 await until(async()=>(await block.innerText()).includes('\\frac{1}{'),true);assert.equal(await body.locator('[data-type="inline-math"] .katex').count(),2,'나머지 수식은 그대로')});

await step('PDF에도 수식, 표 안에서도 한 번씩만',async()=>{
 const f1='$2 \\times \\frac{\\text{정밀도} \\times \\text{재현율}}{\\text{정밀도} + \\text{재현율}}$',f2='$5 \\times \\frac{\\text{정밀도} \\times \\text{재현율}}{(4 \\times \\text{정밀도}) + \\text{재현율}}$';
 const cell=(t,h)=>({type:h?'tableHeader':'tableCell',content:[P(t)]}),row=(...c)=>({type:'tableRow',content:c});
 await A.goto(base+'/b/'+bid);await A.locator('.column').first().waitFor();await A.waitForTimeout(300);
 await A.request.patch(base+'/api/cards/'+cid,{headers:H,data:{description:{type:'doc',content:[P('F1과 F2의 차이'),{type:'table',content:[row(cell('구분',1),cell('산술식',1),cell('설명',1)),row(cell('F1'),cell(f1),cell('1:1로 균형 있게')),row(cell('F2'),cell(f2),cell('재현율에 2배 비중'))]}]}}});
 await A.goto(base+'/b/'+bid+'/'+number);await d.waitFor();await until(()=>body.locator('td [data-type="inline-math"] .katex').count(),2);await A.waitForTimeout(200);await d.screenshot({path:'x3-table.png'});
 const [x]=await Promise.all([A.waitForEvent('download',{timeout:60000}),d.getByLabel('PDF 내려받기').click()]);await x.saveAs('x3.pdf');
 const { extractText, getDocumentProxy } = await import('unpdf');const {text}=await extractText(await getDocumentProxy(new Uint8Array(readFileSync('x3.pdf'))),{mergePages:true});
 assert.equal(text.split('정밀도').length-1,4,'수식마다 두 번, 겹쳐 그린 글자 없이: '+text.slice(0,300));assert.ok(!text.includes('\\frac'),'LaTeX 글자는 없음')});

console.log('errors',errs);assert.deepEqual(errs,[]);await b.close();
