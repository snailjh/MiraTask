import { z } from 'zod';
import { LANGUAGE_IDS } from '../../shared/locales.ts';
import { TRANSLATION_KINDS } from '../../shared/translation.ts';
import type { App } from '../core.ts';
import type { Ctx } from '../ctx.ts';
import { ContentTranslations } from '../translations.ts';

export function translationRoutes(app:App,x:Ctx) {
 const translations=new ContentTranslations(x);
 app.post('/api/ai/translate',async c=>{
  const request=await x.body(c,z.object({kind:z.enum(TRANSLATION_KINDS),id:z.number().int().positive(),language:z.enum(LANGUAGE_IDS),version:z.string().max(100).optional(),retry:z.boolean().optional(),manual:z.boolean().optional()}).strict());
  const result=translations.request(c.get('user').id,request.kind,request.id,request.language,request.version,request.retry,request.manual);
  c.header('Cache-Control','no-store');
  return c.json(result,result.state==='pending'?202:200);
 });
}
