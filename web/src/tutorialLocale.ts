import type { RichNode } from '../../shared/richText.ts';
import { t } from './i18n.ts';

/** Only read-only system mission cards use these; user-authored task content is never passed here. */
export const missionTitle = (title: string) => title.replace(/^미션 (\d+)\. (.+)$/, (_all, number: string, name: string) => t('미션 {0}. {1}', {0:number,1:t(name)}));
export function missionBody(node: RichNode | null): RichNode | null {
 if (!node) return null;
 return { ...node, ...(node.type === 'text' && node.text ? {text:t(node.text)} : {}), ...(node.content ? {content:node.content.map(n=>missionBody(n)!)} : {}) };
}
/** Localize only accessibility labels inside selectors, while preserving stable IDs and classes. */
export const missionTarget = (selector: string) => selector
 .replace('[aria-label^="확인하지 않은 알림"]', '[data-unread]')
 .replace(/(\[aria-label(?:\^)?=")([^"]+)("\])/g, (_all, before: string, label: string, after: string) => before + t(label).replace(/["\\]/g, '\\$&') + after);
