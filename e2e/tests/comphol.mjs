import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { holidayOn } from '../../shared/holidays.ts';
const base='http://localhost:4555',H={'x-mira':'1'};
const b=await chromium.launch({channel:'chrome'});const c=await b.newContext({viewport:{width:1280,height:800},locale:'ko-KR'});const A=await c.newPage();A.setDefaultTimeout(5000);const errs=[];A.on('pageerror',e=>errs.push('PAGE '+e));A.on('console',m=>m.type()==='error'&&errs.push(m.text()));
const step=async(t,f)=>{try{await f();console.log('ok  ',t)}catch(e){console.log('FAIL',t,String(e.message).slice(0,400));await A.screenshot({path:'chfail.png'})}};
const req=async(m,u,d)=>{const r=await A.request.fetch(base+'/api'+u,{method:m,headers:H,data:d});assert.ok(r.ok(),u+' '+r.status());return r.json().catch(()=>null)};
await req('POST','/setup',{name:'김서연',email:'a@example.com',password:'password-1'});

// A weekday of this month that is no public holiday, and the working day before it.
const pad=n=>String(n).padStart(2,'0');const now=new Date();const ym=`${now.getFullYear()}-${pad(now.getMonth()+1)}`;
const day=n=>`${ym}-${pad(n)}`;const isWork=d=>{const w=new Date(d).getUTCDay();return w%6!==0&&!holidayOn(d)};
let n=2;while(!(isWork(day(n))&&isWork(day(n-1))))n++;
const off=day(n),before=day(n-1);const label=d=>{const [,m,dd]=d.split('-').map(Number);return `${m}월 ${dd}일 (${'일월화수목금토'[new Date(d).getUTCDay()]})`};

const dialog=A.getByRole('dialog',{name:'관리'});
await step('관리 화면에서 회사 휴일을 넣음',async()=>{
  await A.goto(base);await A.getByRole('button',{name:'관리',exact:true}).click();await dialog.getByRole('tab',{name:'회사 휴일'}).click();
  await dialog.getByRole('button',{name:'날짜 없음'}).click();
  await A.locator('.calendar').getByRole('button',{name:label(off),exact:true}).click();
  await dialog.getByRole('textbox',{name:'휴일 이름'}).fill('창립기념일');
  await dialog.getByRole('button',{name:'추가'}).click();
  await dialog.locator('.holiday-list li').filter({hasText:'창립기념일'}).waitFor();
  assert.deepEqual(await req('GET','/holidays'),[{date:off,name:'창립기념일'}]);
  await A.screenshot({path:'ch1.png'});
});
await step('달력에 휴일로 보임',async()=>{
  await dialog.getByRole('button',{name:'날짜 없음'}).click();
  await A.locator('.calendar').getByRole('button',{name:`${label(off)} 창립기념일`,exact:true}).waitFor();
  await A.keyboard.press('Escape');
});
await step('프로세스 일정이 그날을 건너뛰고 공정표에 흐리게 보임',async()=>{
  await A.keyboard.press('Escape');
  const t=await req('POST','/processes',{name:'행사'});
  await req('PATCH','/processes/'+t.id,{steps:[{id:1,title:'준비',note:'',assigneeId:1,days:2,after:[]}]});
  const {boardId}=await req('POST',`/processes/${t.id}/run`,{name:'행사',startDate:before, isPublic: true });
  const [card]=(await req('GET','/boards/'+boardId)).cards;
  assert.notEqual(card.dueDate,off);assert.ok(card.dueDate>off,'the second day is after the day off');
  await A.goto(base+`/b/${boardId}/process`);await A.getByRole('button',{name:'일정',exact:true}).click();
  await A.locator('.gantt-back [title=창립기념일]').waitFor();
  await A.screenshot({path:'ch2.png'});
});
await step('지우면 목록에서 빠짐',async()=>{
  await A.getByRole('button',{name:'관리',exact:true}).click();await dialog.getByRole('tab',{name:'회사 휴일'}).click();
  await dialog.getByRole('button',{name:'창립기념일 삭제'}).click();await dialog.getByRole('button',{name:'창립기념일 삭제'}).click();
  await dialog.locator('.holiday-list').waitFor({state:'detached'});
  assert.deepEqual(await req('GET','/holidays'),[]);
});
console.log('errors',errs);await b.close();
