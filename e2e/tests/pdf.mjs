import {execFileSync} from 'node:child_process';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555',H={'x-mira':'1'};
const my=async P=>base+'/b/'+(await (await P.request.get(base+'/api/boards')).json()).find(b=>b.isPersonal).id;
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`tfail-${++n}.png`})}};
const until=async(f,exp,n=40)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,75))}assert.deepEqual(v,exp)};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {id:bid}=await post('/boards',{name:'웹사이트 개편', isPublic:true});const {columns:[todo,doing]}=await (await A.request.get(base+'/api/boards/'+bid)).json();
const me=(await (await A.request.get(base+'/api/me')).json()).user.id;const patch=(u,d)=>A.request.patch(base+'/api'+u,{headers:H,data:d});
const day=n=>new Date(Date.now()+n*864e5+9*36e5).toISOString().slice(0,10);
import {readFileSync,statSync} from 'node:fs';
const d=A.locator('.card-panel');
const T=(text,...marks)=>({type:'text',text,...(marks.length&&{marks:marks.map(type=>typeof type==='string'?{type}:type)})}),P=(...c)=>({type:'paragraph',content:c.map(x=>typeof x==='string'?T(x):x)}),Hd=(level,t)=>({type:'heading',attrs:{level},content:[T(t)]}),L=(type,...i)=>({type,content:i.map(c=>({type:'listItem',content:Array.isArray(c)?c:[P(c)]}))}),K=(checked,t)=>({type:'taskItem',attrs:{checked},content:[P(t)]}),C=(language,t)=>({type:'codeBlock',attrs:{language},content:[T(t)]}),cell=(type,t)=>({type,content:[P(t)]}),R=(type,...c)=>({type:'tableRow',content:c.map(t=>cell(type,t))});
const {id:cid,number}=await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'고객 이탈 분석 보고서: 1분기 / 2분기 비교',assigneeId:me,startDate:day(0),dueDate:day(20)});
await A.goto(base+'/b/'+bid+'/'+number);await d.waitFor();
const file=await (await A.request.post(base+`/api/cards/${cid}/files?name=${encodeURIComponent('화면 캡처.png')}`,{headers:H0(),data:readFileSync('w0-card.png')})).json();
function H0(){return {'x-mira':'1','content-type':'image/png'}}
const long='고객이 왜 떠나는지 알려면 떠나기 전의 행동과 떠난 뒤의 의견이 모두 필요하다. 지금은 결제 기록만 남아 있어서 방문 빈도와 문의 내역을 함께 모아야 한다. ';
await patch('/cards/'+cid,{description:{type:'doc',content:[Hd(2,'목적'),P('이탈 원인을 ',T('세 가지','bold'),'로 좁힌다. ',T('기울임','italic'),', ',T('취소선','strike'),', ',T('밑줄','underline'),', ',T('npm run build','code'),' 그리고 😀 이모지와 → 화살표.'),
 Hd(2,'목록'),L('bulletList','방문 기록',[P('문의 내역'),L('bulletList','전화','이메일')]),L('orderedList','자료를 모은다','분류한다','보고한다'),{type:'taskList',content:[K(true,'로그 모으기'),K(false,'담당 업체에 문의')]},{type:'blockquote',content:[P('인용문입니다. 왼쪽에 줄이 있습니다.')]},
 Hd(2,'표'),{type:'table',content:[R('tableHeader','항목','1분기','2분기'),R('tableCell','방문','1,200','980'),R('tableCell','이탈률','12%','18%')]},C('js','const a = 1;\nconsole.log("한글", a);'),
 Hd(2,'차트'),C('chart',JSON.stringify({type:'bar',title:'분기별 이탈',unit:'명',labels:['1월','2월','3월'],datasets:[{label:'2025',data:[30,60,90]},{label:'2026',data:[20,40,70]}]})),C('chart',JSON.stringify({type:'pie',title:'원인',unit:'%',labels:['가격','품질','기타'],datasets:[{label:'',data:[50,30,20]}]})),
 Hd(2,'다이어그램'),C('mermaid','flowchart LR\n A[자료 수집] --> B{충분한가?}\n B -->|예| C[분석]\n B -->|아니오| A'),C('mermaid','sequenceDiagram\n 고객->>서버: 문의\n 서버-->>고객: 답변'),
 Hd(2,'화면'),{type:'image',attrs:{file:file.id,name:'화면 캡처.png'}},Hd(2,'긴 글'),...Array.from({length:14},(_,i)=>P(`${i+1}. `+long+long))]}});
await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'설문 문항 만들기',parentId:cid,assigneeId:me,dueDate:day(5)});await post(`/cards/${cid}/comments`,{body:'설문은 다음 주에 보냅니다.\n두 번째 줄입니다.'});
const down=async(p)=>{const [x]=await Promise.all([A.waitForEvent('download',{timeout:60000}),d.getByLabel('PDF 내려받기').click()]);await x.saveAs(p);return x.suggestedFilename()};
await step('PDF 내려받기: 링크 버튼 옆',async()=>{await A.reload();await d.locator('.drawing svg').nth(3).waitFor({timeout:20000});const a=await d.getByLabel('카드 링크 복사').boundingBox(),b=await d.getByLabel('PDF 내려받기').boundingBox();assert.ok(b.x-a.x<50&&b.x>a.x&&a.y===b.y);const t=Date.now();console.log(await down('card.pdf'),Date.now()-t,'ms',statSync('card.pdf').size);await A.screenshot({path:'z0.png'});assert.equal(await A.locator('.pdf-sheet').count(),0)});
await step('다크 모드에서도 밝게',async()=>{await A.emulateMedia({colorScheme:'dark'});await A.waitForTimeout(500);await down('card-dark.pdf');for(const n of ['card','card-dark'])execFileSync('swift',[new URL('../tools/pdfview.swift',import.meta.url).pathname,n+'.pdf',n+'-pg']);for(const i of [1,2,3,4])assert.ok(readFileSync(`card-pg-${i}.png`).equals(readFileSync(`card-dark-pg-${i}.png`)),'page '+i)});
await step('쓰던 글도, 빈 카드도',async()=>{await A.emulateMedia({colorScheme:'light'});const r=await post(`/boards/${bid}/cards`,{columnId:todo.id,title:'빈 카드',assigneeId:me});await A.goto(base+'/b/'+bid+'/'+r.number);await d.locator('.tiptap').click();await A.keyboard.type('방금 쓴 글');console.log(await down('card-small.pdf'))});
console.log(errs);await b.close();
