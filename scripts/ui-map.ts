// Writes the manual's page 화면 지도 from the map of the screen (shared/uiWorld.ts), which the tests hold it to: the
// pages linked from it named by their titles in the manual.
import { writeFileSync } from 'node:fs';
import { readManual } from '../server/manual.ts';
import { uiMapPage } from '../shared/uiWorld.ts';

const titles = new Map(readManual('ko')!.pages.map((p) => [p.slug, p.title]));
writeFileSync('docs/manual/ko/01-시작하기/06-화면-지도.md', uiMapPage((slug) => titles.get(slug) ?? slug));
console.log('docs/manual/ko/01-시작하기/06-화면-지도.md');
