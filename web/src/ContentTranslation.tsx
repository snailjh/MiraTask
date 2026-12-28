import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Languages, LoaderCircle } from 'lucide-react';
import { api, ApiError, queryClient, useAiEnabled } from './api.ts';
import { getLanguage, t } from './i18n.ts';
import { useSetting } from './settings.ts';
import { isManualKind, translationVersion, type TranslationContent, type TranslationKind, type TranslationResult } from '../../shared/translation.ts';

export const useAutomaticTranslation = () => {
 const choice = useSetting('autoTranslate');
 const ai = useAiEnabled('translation');
 return choice && ai;
};

/** Derived display data only. Callers must keep their original values for all editing and saving. */
export function useContentTranslation<T extends TranslationContent>(kind:TranslationKind,id:number,source:T,allowed=true,manual=false) {
 const automatic = useAutomaticTranslation();
 const aiEnabled = useAiEnabled('translation');
 const requested = automatic || manual && isManualKind(kind) && aiEnabled;
 const language = getLanguage();
 const version = translationVersion(source);
 const key = ['content-translation',kind,id,language,version,manual?'manual':'automatic'];
 const retry = useRef(false);
 const enabled = requested && allowed && id>0 && source!==null && source!=='';
 const query = useQuery({
  queryKey:key,
  queryFn:async()=>{
   const previous=queryClient.getQueryData<TranslationResult>(key);
   const force=retry.current || previous?.state==='failed';retry.current=false;
   const result=await api<TranslationResult>('POST','/ai/translate',{kind,id,language,version,retry:force,manual});
   if(result.state==='changed')void queryClient.invalidateQueries({predicate:q=>[...kind==='announcement'?['me']:[],'boards','board','card','guide'].includes(String(q.queryKey[0]))});
   return result;
  },
  enabled,
  staleTime:Infinity,
  gcTime:10*60_000,
  refetchOnWindowFocus:false,
  retry:(count,error)=>error instanceof ApiError && error.status===403 && count<1,
  refetchInterval:q=>enabled && ['pending','changed'].includes(q.state.data?.state??'')?1500:false,
 });
 const result=enabled && !query.isError && query.data?.version===version?query.data:undefined;
 const translated=!!result && result.content!==undefined && translationVersion(result.content)!==version;
 return {
  enabled:requested && allowed,
  content:(translated?result.content:source) as T,
  translated,
  same:result?.state==='same',
  pending:enabled && (query.isFetching || !query.isError && (!result || result.state==='pending' || result.state==='changed')),
  failed:enabled && !query.isFetching && (query.isError || result?.state==='failed'),
  done:result?.done,total:result?.total,
  retry:()=>{retry.current=true;void query.refetch();},
 };
}
export type ContentTranslationState = ReturnType<typeof useContentTranslation>;

export function TranslationStatus({state,original,onToggle,children}:{state:ContentTranslationState;original:boolean;onToggle:()=>void;children?:ReactNode}) {
 if(!state.enabled)return null;
 return <div className="translation-status">
  {state.pending && <span role="status"><LoaderCircle size={12} className="spin" />{t('번역 중')}{state.total?` (${state.done??0}/${state.total})`:''}</span>}
  {state.same&&!state.pending&&!state.failed&&<span>{t('이미 선택한 언어로 작성된 내용입니다.')}</span>}
  {state.failed && <><span>{state.translated?t('일부 내용을 번역하지 못했습니다. 해당 부분은 원문으로 표시합니다.'):t('번역하지 못했습니다. 원문을 표시합니다.')}</span><button type="button" className="link" onClick={state.retry}>{t('다시 번역')}</button></>}
  {state.translated && <>{!state.pending && !state.failed && <span><Languages size={12} />{t('번역됨')}</span>}<button type="button" className="link" onClick={onToggle}>{original?t('번역 보기'):t('원문 보기')}</button></>}
  {children}
 </div>;
}

/** Card links retain their original URL and accessible source title; only visible text is replaced. */
export function TranslatedTitle({id,source,enabled=true,kind='title',children}:{id:number;source:string;enabled?:boolean;kind?:'title'|'label';children?:(text:string)=>ReactNode}) {
 const element=useRef<HTMLSpanElement>(null);
 const automatic=useAutomaticTranslation();
 const [visible,setVisible]=useState(false);
 useEffect(()=>{
  if(!automatic || !enabled)return;
  const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:'150px'});
  if(element.current)observer.observe(element.current);
  return()=>observer.disconnect();
 },[automatic,enabled,id]);
 const state=useContentTranslation(kind,id,source,enabled&&visible);
 return <span ref={element} className="translated-title" title={state.translated?source:undefined}>{children?children(state.content):state.content}{state.pending?<LoaderCircle size={12} className="translation-mark spin" aria-label={t('번역 중')} />:state.translated&&<Languages size={12} className="translation-mark" aria-label={t('번역됨')} />}</span>;
}

const subscribeActivity=(listener:()=>void)=>queryClient.getQueryCache().subscribe(listener);
const activeTranslations=()=>queryClient.getQueryCache().findAll({queryKey:['content-translation']}).filter(q=>q.isActive()&&q.queryKey[3]===getLanguage());
const activitySnapshot=()=>{
 let pending=0,failed=0;
 for(const q of activeTranslations()){
  const state=(q.state.data as TranslationResult|undefined)?.state;
  if(q.state.fetchStatus==='fetching'||q.state.status==='pending'||state==='pending'||state==='changed')pending++;
  else if(q.state.status==='error'||state==='failed')failed++;
 }
 return `${pending}:${failed}`;
};

/** Pending means the server's AI job is still running, including the time between HTTP status polls. */
export function TranslationActivity(){
 const enabled=useAiEnabled('translation');
 const [pending,failed]=useSyncExternalStore(subscribeActivity,activitySnapshot).split(':').map(Number);
 if(!enabled||!pending&&!failed)return null;
 return <div className="translation-activity" role="status" aria-live="polite">
  {pending>0&&<span><LoaderCircle size={14} className="spin"/>{t('AI 번역 중 · {0}개',{0:pending})}</span>}
  {failed>0&&<button type="button" className="link" onClick={()=>{void queryClient.refetchQueries({predicate:q=>activeTranslations().includes(q)&&(q.state.status==='error'||(q.state.data as TranslationResult|undefined)?.state==='failed')});}}>{t('번역 실패 {0}개 · 다시 시도',{0:failed})}</button>}
 </div>;
}

export function ManualTranslationButton({onClick}:{onClick:()=>void}) {
 return <div className="translation-status"><button type="button" className="link" onClick={onClick}><Languages size={14}/>{t('내 언어로 번역')}</button></div>;
}

export function TranslatedText({kind,id,source,children}:{kind:'comment';id:number;source:string;children:(text:string)=>ReactNode}) {
 const state=useContentTranslation(kind,id,source);
 const [original,setOriginal]=useState(false);
 return <>{children(original?source:state.content)}<TranslationStatus state={state} original={original} onToggle={()=>setOriginal(v=>!v)} /></>;
}
