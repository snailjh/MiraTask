import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const browser=await chromium.launch({channel:'chrome'});
const context=await browser.newContext({locale:'en-US',viewport:{width:1440,height:960}});
const page=await context.newPage();page.setDefaultTimeout(180000);
const errors=[];page.on('pageerror',e=>errors.push(String(e)));
const manual=process.env.TRANSLATION_MANUAL==='1';
const base='http://localhost:4555';
const req=async(method,path,data)=>{
 const response=await context.request.fetch(base+'/api'+path,{method,data,headers:{'x-mira':'1'}});
 assert.ok(response.ok(),`${method} ${path}: ${response.status()}`);return response.json();
};
try{
 await req('POST','/setup',{name:'홍길동',email:'translation@example.com',password:'password-1'});
 const invitation=await req('POST','/invites',{role:'member'});
 const roleUser=await browser.newContext();
 const joined=await roleUser.request.post(base+'/api/invites/'+invitation.token,{headers:{'x-mira':'1'},data:{name:'관리자',email:'role@example.com',password:'password-2'}});
 assert.ok(joined.ok());await roleUser.close();
 await req('PATCH','/me/settings',{language:'en',autoTranslate:!manual});
 const board=(await req('POST','/boards',{name:'Translation check', isPublic: true })).id;
 const col=(await req('GET','/boards/'+board)).columns[0].id;
 const body={type:'doc',content:[
  {type:'heading',attrs:{level:2},content:[{type:'text',text:'회의 자료 준비'}]},
  {type:'paragraph',content:[{type:'text',text:'홍길동님 다음 주 2026-12-24까지 자료를 검토해 주세요.'}]},
  {type:'paragraph',content:[{type:'text',marks:[{type:'bold'}],text:'변경된 항목은 3개입니다. https://example.com 에서 확인해 주세요.'}]},
  {type:'heading',attrs:{level:2},content:[{type:'text',text:'< 사내 업무 시스템 >'}]},
  {type:'paragraph',content:[{type:'text',text:'고객 포털 관리자: '},{type:'text',marks:[{type:'link',attrs:{href:'https://portal-admin.example.com',target:'_blank'}}],text:'https://portal-admin.example.com'}]},
  {type:'paragraph',content:[{type:'text',text:'※ 위 사이트는 전부 SSO 인증 방식을 통한 관리자 인증'}]},
 ]};
 const card=await req('POST',`/boards/${board}/cards`,{title:'회의 준비',description:body,columnId:col});
 const label=(await req('POST',`/boards/${board}/labels`,{name:'중요 업무',color:'blue'})).id;
 await req('PATCH',`/cards/${card.id}`,{labelIds:[label]});
 await req('POST',`/cards/${card.id}/comments`,{body:'@홍길동 진행 상황을 공유해 주세요.'});
 await page.goto(`${base}/b/${board}/${card.number}`);
 if(manual)await page.getByRole('button',{name:'Translate to my language',exact:true}).click();
 await page.locator('.translation-activity').getByText(/AI translating/).waitFor();
 console.log('ok actual model translation is visibly pending');
 await page.waitForFunction(manual=>{
  const body=document.querySelector('.panel-body > .prose')?.textContent??'';
  const comment=document.querySelector('.comment-body')?.textContent??'';
  const label=document.querySelector('.card-panel .card-label')?.textContent??'';
  return !document.querySelector('.translation-activity') && /[A-Za-z]{3}/.test(body)&&!/[가-힣]{2}/.test(body.replaceAll('홍길동',''))&&(manual||!/[가-힣]{2}/.test(comment.replaceAll('홍길동',''))&&!/[가-힣]/.test(label));
 },manual,{timeout:180000});
 const shown=await page.locator('.panel-body > .prose').innerText();
 assert.match(shown,/홍길동/);assert.match(shown,/2026-12-24/);assert.match(shown,/3/);assert.match(shown,/https:\/\/example.com/);
 assert.match(shown,/<[^>]*[A-Za-z]{3}[^>]*>/,'angle-bracket heading is translated with its delimiters');
 assert.match(shown,/https:\/\/portal-admin.example.com/);assert.doesNotMatch(shown,/관리자/,'ordinary role vocabulary is not frozen by a matching display name');
 assert.equal(await page.locator('.panel-body > .prose a').getAttribute('href'),'https://portal-admin.example.com');
 assert.deepEqual((await req('GET','/cards/'+card.id)).description,body);
 if(manual){assert.equal(await page.locator('.panel-title').inputValue(),'회의 준비');assert.match(await page.locator('.comment-body').innerText(),/진행 상황/);assert.match(await page.locator('.card-panel .card-label').innerText(),/중요 업무/)}
 await page.screenshot({path:manual?'translation-real-manual.png':'translation-real.png'});
 assert.deepEqual(errors,[]);
 console.log(manual?'ok actual model translates only the manually requested body and preserves the title, comments, labels and saved original':'ok actual model translates rich body, comments and labels while preserving names, dates, numbers, URL and saved originals');
 console.log('ok actual model translates angle-bracket headings and administrator vocabulary even with an administrator-named account');
}catch(e){console.log('FAIL',String(e),await page.locator('.card-panel').innerText().catch(()=>''));await page.screenshot({path:'translation-real-failed.png'}).catch(()=>{});throw e}
finally{await browser.close()}
