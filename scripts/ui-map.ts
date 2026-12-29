// Writes the manual's page 화면 지도 from the map of the screen (shared/uiWorld.ts), which the tests hold it to.
import { writeFileSync } from 'node:fs';
import { uiMapPage } from '../shared/uiWorld.ts';

writeFileSync('docs/manual/ko/01-시작하기/06-화면-지도.md', uiMapPage());
console.log('docs/manual/ko/01-시작하기/06-화면-지도.md');
