import http from 'node:http';
const log=[];
const d=(x,f=null)=>`data: ${JSON.stringify({choices:[{delta:x,finish_reason:f}]})}\n\n`;
const answers=[
 ['정리하는 방법','# 결제 오류 재현 (9월 점검)\n\n## 개요\n\n결제 요청이 간헐적으로 실패합니다. $\\rightarrow$ 원인을 찾는 중입니다.\n\n## 월별 실패\n\n| 월 | 실패 |\n|---|---|\n| 7월 | 12건 |\n| 8월 | 30건 |\n| 9월 | 21건 |\n\n## 처리 절차\n\n1. 접수하면 재현한다\n2. 재현되면 수정하고, 아니면 추가 정보를 요청한다\n3. 수정 후 배포한다\n\n### 확인한 것\n\n[그림 1]\n\n- [x] 로그 수집\n- [ ] 재현 스크립트'],
 ['흉내','순서:\n\n- [ ] 가\n- [x] 나\n[ ] 다\n\n1. [ ] 라'],
 ['체크리스트를 만들어','- [ ] 로그 수집\n[ ] 재현\n1. 수정 배포\n2. [x] 접수'],
 ['실제 데이터 차트로','```chart\n{"type":"bar","title":"월별 매출","unit":"만원","labels":["1월","2월","3월"],"datasets":[{"label":"매출","data":[30,60,90]}]}\n```'],
 ['A[(((-->','```mermaid\nflowchart TD\n A-->B\n```'],
 ['고칠그림','```mermaid\nflowchart TD\n A[(((-->\n```'],
 ['틀린그림','```mermaid\nflowchart TD\n A[[[-->\n```'],
 ['Mermaid 다이어그램으로 그려','```mermaid\nflowchart TD\n  A["접수"] --> B{"재현 되나"}\n  B -->|예| C["수정"]\n  B -->|아니오| D["추가 정보 요청"]\n  C --> E["배포"]\n```'],
 ['표로','# 정리\n\n| 항목 | 값 |\n|---|---|\n| 가 | 1 |\n\n끝.'],
 ['여러문단','첫 문단입니다.\n\n## 소제목\n\n- 하나\n- 둘'],
 ['악성','<img src=x onerror="window.hacked=1"><script>window.hacked=1</script> [누르기](javascript:window.hacked=1)'],
];
import {appendFileSync} from 'node:fs';
http.createServer(async(q,r)=>{
 if(q.url==='/log'){r.end(JSON.stringify(log));return}
 if(q.method==='GET'){r.end(JSON.stringify({data:[{id:'google/gemma-4-e4b',type:'vlm',state:'loaded'},{id:'big/model-26b',type:'llm',state:'not-loaded'},{id:'embed',type:'embeddings',state:'loaded'}]}));return}
 let t='';for await(const c of q)t+=c;const j=JSON.parse(t);if(!j.messages){r.writeHead(404);r.end(JSON.stringify({error:{message:'no such model'}}));return}const p=j.messages[1].content;if(/형식에 맞춰/.test(j.messages[0].content))process.env.PROMPTS_LOG&&appendFileSync(process.env.PROMPTS_LOG,JSON.stringify({system:j.messages[0].content,prompt:p})+'\n');const e={model:j.model,effort:j.reasoning_effort,system:j.messages[0].content,prompt:p,closed:false,done:false};log.push(e);r.on('close',()=>{if(!e.done)e.closed=true});
 if(/^You translate user content to /.test(j.messages[0].content)){
  const {items}=JSON.parse(p);
  await new Promise(z=>setTimeout(z,1200));
  if(r.destroyed)return;
  if(items.some(i=>i.text.includes('번역 오류테스트'))){e.done=true;r.end(d({content:'not valid JSON'},'stop')+'data: [DONE]\n\n');return;}
  const ja=/to Japanese/.test(j.messages[0].content);
  const pairs=ja?[['회의 준비','会議の準備'],['중요 업무','重要な業務'],['업무 안내','業務案内'],['보드 지침','ボードの指針'],['수량','数量'],['개','個'],['승인 부탁','承認をお願いします'],['원문 수정','原文の修正']]:[['회의 준비','Prepare meeting'],['중요 업무','Important work'],['업무 안내','Work guide'],['보드 지침','Board guidelines'],['수량','Quantity'],['개',' items'],['승인 부탁','Please approve'],['원문 수정','Original edited']];
  const text=JSON.stringify({items:items.map(i=>({...i,text:pairs.reduce((value,[from,to])=>value.replaceAll(from,to),i.text)}))});
  e.done=true;r.end(d({content:text},'stop')+'data: [DONE]\n\n');return;
 }
 const ask=p;
 if(/실패해줘/.test(ask)){e.done=true;r.writeHead(400);r.end(JSON.stringify({error:{message:'model crashed'}}));return}
 if(j.reasoning_effort==='high'&&/오래/.test(ask)){const w=Array.from({length:9},(_,i)=>`${i+1}. **생각 ${i+1}**: 요청한 내용을 하나씩 살펴보고 무엇이 먼저 필요한지, 본문에 이미 적힌 것과 겹치지 않는지 확인한 다음 어떤 순서로 쓰면 읽는 사람이 편할지 정리해 본다.`).join('\n\n');for(let i=0;i<w.length;i+=3){if(r.destroyed)return;r.write(d({reasoning_content:w.slice(i,i+3)}));await new Promise(z=>setTimeout(z,25))}}else if(j.reasoning_effort==='high'){r.write(d({reasoning_content:'먼저 무엇이 필요한지 생각해 보면 '}));await new Promise(z=>setTimeout(z,700))}
 if(/끝없이/.test(ask)){r.write(d({content:'계속 쓰는 중'}));return}
 if(process.env.SUM&&/형식에 맞춰/.test(j.messages[0].content)){const n=log.filter(x=>/이제 요약을 쓰세요/.test(x.prompt)).length;const w=n===+process.env.BAD?'사용자 요청에 따라 씁니다.\n분석할 내용:\n1. 날짜\n2. 수신자\n3. 요청 사항\n끝':process.env.SUM;await new Promise(z=>setTimeout(z,500));for(let i=0;i<w.length;i+=2){if(r.destroyed)return;r.write(d({content:w.slice(i,i+2)}));await new Promise(z=>setTimeout(z,30))}e.done=true;r.end(d({},'stop')+'data: [DONE]\n\n');return}
 if(process.env.LEAK&&/형식에 맞춰/.test(j.messages[0].content)){const n=log.filter(x=>x.prompt===p).length;const w=n<=+process.env.LEAK?'사용자 요청에 따라 조치를 짚어야 합니다.\n분석할 내용:\n1. 날짜 정보\n2. 수신자\n3. 요청 사항: #1\n- #1 카드\n최종 검토:\n끝':'할 일이 하나 있습니다.\n- #4 지난 일: 마감이 지났습니다.';for(let i=0;i<w.length;i+=6){if(r.destroyed)return;r.write(d({content:w.slice(i,i+6)}));await new Promise(z=>setTimeout(z,20))}e.done=true;r.end(d({},'stop')+'data: [DONE]\n\n');return}
 if(/주간 보고를 짧게 정리/.test(j.messages[0].content)){const w='네, 정리했습니다.\n\n**이번 주:** 결제 오류가 지연되고 있고 랜딩 문구를 진행 중입니다.\n- 다음 주: 예정된 일이 없습니다.';for(let i=0;i<w.length;i+=4){if(r.destroyed)return;r.write(d({content:w.slice(i,i+4)}));await new Promise(z=>setTimeout(z,10))}e.done=true;r.end(d({},'stop')+'data: [DONE]\n\n');return}
 if(/주간업무 보고서를 쓰는 도우미/.test(j.messages[0].content)){if(/## 카드: 느린 보고/.test(p))await new Promise(z=>setTimeout(z,2500));const w=/## 카드: 느린 보고/.test(p)?'- [ ] 천천히 쓴 줄':/## 카드: 주간 회의 준비/.test(p)?'다음은 보고 목록입니다.\n- [x] 지표 목록 검토 (12/15)\n  - 12종 확인\n- [ ] 부서 의견 수렴':'';for(let i=0;i<w.length;i+=4){if(r.destroyed)return;r.write(d({content:w.slice(i,i+4)}));await new Promise(z=>setTimeout(z,10))}e.done=true;r.end(d({},'stop')+'data: [DONE]\n\n');return}
 // How Mira reads a question: about how Mira Task is used where it asks how to do something, else about the board in view.
 if(/^당신은 Mira Task 사용법의 목차에서/.test(j.messages[0].content)){const q=p.split('# 질문\n').at(-1);const use=/려면|하고 싶어|어떻게 켜/.test(q)&&!/어떻게 되고/.test(q);e.done=true;r.end(d({content:JSON.stringify({need:use?'Mira Task를 쓰는 법':'이 보드의 일 알기',pages:[],has:use?'있음':'없음',place:'',about:use?'사용법':'보드'})},'stop')+'data: [DONE]\n\n');return}
 if(/질문에 답하는 도우미/.test(j.messages[0].content)){const slow=/멈춰/.test(ask);const w=slow?'아주 긴 답을 천천히 쓰는 중입니다. '.repeat(40):'마감이 지난 카드는 하나입니다.\n- #2 결제 오류: 박준호님이 맡았고 **마감이 지났습니다**.';for(let i=0;i<w.length;i+=4){if(r.destroyed)return;r.write(d({content:w.slice(i,i+4)}));await new Promise(z=>setTimeout(z,slow?80:10))}e.done=true;r.end(d({},'stop')+'data: [DONE]\n\n');return}
 // A page of what came of a board: from the links in its record, as the model is told to.
 if(/<record>/.test(ask)){const board=ask.match(/- 이름: (.+)\n- 주소: (\/b\/\d+)/);const done=ask.split('# 끝나지 않은 카드')[0].match(/\[#\d+ [^\]]+\]\(\/b\/\d+\/\d+\)/g)??[];const left=(ask.split('# 끝나지 않은 카드')[1]??'').split('# 카드에 적힌')[0].match(/\[#\d+ [^\]]+\]\(\/b\/\d+\/\d+\)/g)??[];const w=`## 개요\n\n[${board[1]}](${board[2]})에서 한 일을 정리합니다.\n\n## 한 일\n\n### 마친 것\n\n${done.map(l=>`- ${l}: 마쳤습니다.`).join('\n')}\n\n## 남은 일\n\n${left.length?left.map(l=>`- ${l}`).join('\n'):'남은 일이 없습니다.'}`;for(let i=0;i<w.length;i+=6){if(r.destroyed)return;r.write(d({content:w.slice(i,i+6)}));await new Promise(z=>setTimeout(z,8))}e.done=true;r.end(d({},'stop')+'data: [DONE]\n\n');return}
 const a=(answers.find(([k])=>ask.includes(k))??[0,'**굵은** 답입니다.'])[1];
 for(let i=0;i<a.length;i+=6){r.write(d({content:a.slice(i,i+6)}));await new Promise(z=>setTimeout(z,/천천히/.test(ask)?250:8))}
 e.done=true;r.end(d({},'stop')+'data: [DONE]\n\n');
}).listen(4666);
