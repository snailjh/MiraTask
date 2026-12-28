// 본문 정리 with a real model: what it keeps and what it adds. Run with LLM_URL set.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const errs=[];
const c=await b.newContext({viewport:{width:1280,height:900},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);A.on('console',m=>m.type()==='error'&&errs.push(m.text()));A.on('pageerror',e=>errs.push('PAGE '+e));
let n=0;const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,'\n   ',String(e.message).split('\n').slice(0,8).join('\n    '));await A.screenshot({path:`trfail-${++n}.png`})}};
const until=async(f,exp,n=40,ms=100)=>{let v;for(let i=0;i<n;i++){v=await f();if(JSON.stringify(v)===JSON.stringify(exp))return;await new Promise(r=>setTimeout(r,ms))}assert.deepEqual(v,exp)};
const post=async(u,d)=>(await A.request.post(base+'/api'+u,{headers:H,data:d})).json();
await post('/setup',{name:'김서연',email:'a@example.com',password:'password-1'});
const {id:bid}=await post('/boards',{name:'마케팅', isPublic:true});const {columns:[todo]}=await (await A.request.get(base+'/api/boards/'+bid)).json();
const me=(await (await A.request.get(base+'/api/me')).json()).user.id;
const doc=text=>({type:'doc',content:text.split('\n').map(l=>l?{type:'paragraph',content:[{type:'text',text:l}]}:{type:'paragraph'})});
const samples={
 meeting:['3분기 온라인 광고 성과 리뷰',`회의 메모 9/30\n참석 김서연 박준호 이지은\n7월 광고비 320만원 전환 84건, 8월 광고비 410만원 전환 97건 9월은 광고비 380만원 전환 121건 이였음. 9월에 랜딩페이지 바꾼게 효과 있엇던듯\n채널별로 보면 네이버 검색은 클릭당 비용 850원 전환율 3.2% , 인스타그램은 클릭당 비용 420원 전환율 1.1%, 유튜브는 클릭당 비용 1200원 전환율 2.4%\n결론 : 인스타는 줄이고 네이버 늘리기로함\n다음 분기 예산 승인 절차 - 박준호가 초안 작성하고 김서연 팀장 검토, 검토에서 반려되면 다시 초안으로, 승인되면 재무팀에 제출하고 재무팀 승인나면 집행\n랜딩 페이지 a/b 테스트는 계속 하기로`],
 short:['회의실 예약','다음주 화요일 오후 2시 회의실 B 예약 해야됨. 프로젝터 되는지 확인 필요하고 인원은 8명정도'],
 plan:['신입 온보딩 개선',`지금 온보딩 문제점\n첫날에 계정 발급이 안되서 하루종일 대기하는 경우 많음. 노트북도 늦게나옴\n멘토가 정해져있지 않음 그래서 누구한테 물어봐야할지 모름\n\n개선안\n1주차 : 입사 전날까지 계정 노트북 준비 완료 (IT팀) / 멘토 지정 (팀장)\n2주차 : 팀별 업무 교육, 멘토랑 매일 15분 대화\n4주차 : 회고 미팅. 만족도 설문\n기대효과 - 대기시간 줄고 적응 빨라짐\n\n비용은 멘토 수당 월 10만원 x 5명`],
};
const d=A.locator('.card-panel'),text=d.locator('.tiptap');
const kinds=()=>text.evaluate(e=>[...e.children].map(x=>x.matches('.drawing')?(x.querySelector('pre')?.textContent.trim().startsWith('{')?'CHART':'DIAGRAM'):/^H\d$/.test(x.tagName)?x.tagName+' '+x.textContent:x.querySelector('table')?'TABLE':x.tagName));
for(const [name,[title,body]] of Object.entries(samples)){
 await step(name,async()=>{const {id,number}=await post(`/boards/${bid}/cards`,{columnId:todo.id,title,assigneeId:me,description:doc(body)});
  await A.goto(base+`/b/${bid}/${number}`);await text.locator('p').first().waitFor();const t=Date.now();
  await A.getByRole('button',{name:'AI로 본문 정리'}).click();await d.locator('.ai-run').waitFor();await until(()=>d.locator('.ai-run').count(),0,600,200);
  const toast=await A.locator('.toasts p').allInnerTexts();await A.waitForTimeout(1500);await A.screenshot({path:`tr-${name}.png`});for(const [i,el] of (await text.locator('.drawing').all()).entries()){await el.scrollIntoViewIfNeeded();await el.screenshot({path:`tr-${name}-${i}.png`})}
  const k=await kinds();console.log(`      ${((Date.now()-t)/1000).toFixed(0)}초`,JSON.stringify(k),'\n      ',toast.join(' / '));
  const md=(await (await A.request.get(base+'/api/cards/'+id)).json()).description;console.log('      '+JSON.stringify(md).length+'자');
  assert.ok(!toast.some(x=>/보이지 않으니|끊겼|못했|오류/.test(x)),toast.join());
  assert.ok(!k.some(x=>x.startsWith('H')&&x.includes(title)),'카드 제목을 되풀이하지 않음');
  assert.ok(!k.some(x=>/^H\d .*\p{Extended_Pictographic}/u.test(x)),'제목에 이모지 없음');
  if(name==='plan')assert.ok(!k.slice(0,3).includes('DIAGRAM'),'문제점 목록에는 다이어그램 없음');
  if(name==='short')assert.ok(!k.some(x=>/^H\d|TABLE|CHART|DIAGRAM/.test(x)),'짧은 글은 그대로');
  if(name==='meeting'){assert.ok(k.includes('TABLE')&&k.includes('CHART'),'숫자는 표와 차트');assert.ok(k.includes('DIAGRAM'),'분기가 있는 절차는 다이어그램')}
 });
}
console.log('console errors:',[...new Set(errs)]);await b.close();
