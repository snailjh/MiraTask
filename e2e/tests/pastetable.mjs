import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
// Tables copied from Excel and Hangul keep their merged cells and lines when pasted into a body, and cells copied as
// text with tabs between them become a table.
const base = 'http://localhost:4555', H = { 'x-mira': '1' };
const b = await chromium.launch({ channel: 'chrome' });
const A = await (await b.newContext({ viewport: { width: 1400, height: 880 } })).newPage();
const errs = []; A.on('pageerror', (e) => errs.push(e.stack));
const api = async (method, path, data) => { const res = await A.request.fetch(base + '/api' + path, { method, data, headers: H }); assert.ok(res.ok()); return res.json(); };
await api('POST', '/setup', { name: '슈퍼관리자', email: 'root@example.com', password: 'password-1' });
const { id: boardId } = await api('POST', '/boards', { name: '기술 문서', kind: 'docs', isPublic: true });
const columnId = (await api('GET', `/boards/${boardId}`)).columns[0].id;
const page = await api('POST', `/boards/${boardId}/cards`, { columnId, title: '붙여넣기' });
await api('PATCH', `/cards/${page.id}`, { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '위' }] }] } });
await A.goto(`${base}/b/${boardId}/${page.number}`);
const ed = A.locator('.body-editor .tiptap');
await ed.waitFor(); await A.waitForTimeout(800);
const paste = async (html, text) => {
  await ed.locator('p').last().click();
  await A.keyboard.press('End');
  await ed.evaluate((e, [html, text]) => {
    const dt = new DataTransfer();
    if (html) dt.setData('text/html', html);
    dt.setData('text/plain', text);
    e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, [html, text]);
  await A.waitForTimeout(500);
};
const tables = () => ed.locator('table').evaluateAll((ts) => ts.map((t) => [...t.rows].map((r) => [...r.cells].map((c) => `${c.tagName === 'TH' ? 'H:' : ''}${c.innerText.trim().replace(/\n+/g, '⏎').replace(/\u00a0/g, ' ')}${c.colSpan > 1 ? ` c${c.colSpan}` : ''}${c.rowSpan > 1 ? ` r${c.rowSpan}` : ''}`))));

const excel = `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=ProgId content=Excel.Sheet><meta name=Generator content="Microsoft Excel 15"><style><!--table {mso-displayed-decimal-separator:"\\.";} .xl65 {mso-style-parent:style0; font-weight:700; border:.5pt solid windowtext; background:#D9D9D9; mso-pattern:black none;} --></style></head><body link="#0563C1" vlink="#954F72">
<table border=0 cellpadding=0 cellspacing=0 width=216 style='border-collapse:collapse;width:162pt'>
<!--StartFragment-->
 <col width=72 span=3 style='width:54pt'>
 <tr height=22 style='height:16.5pt'>
  <td height=22 class=xl65 width=72 style='height:16.5pt;width:54pt'>항목</td>
  <td class=xl65 width=72 style='border-left:none;width:54pt'>1월</td>
  <td class=xl65 width=72 style='border-left:none;width:54pt'>2월</td>
 </tr>
 <tr height=22 style='height:16.5pt'>
  <td rowspan=2 height=44 class=xl66 style='height:33.0pt'>매출</td>
  <td class=xl67 align=right>1,200</td>
  <td class=xl67 align=right>1,500</td>
 </tr>
 <tr height=22 style='height:16.5pt'>
  <td colspan=2 class=xl68>합계 2,700<br style='mso-data-placement:same-cell'>(잠정)</td>
 </tr>
 <tr height=22 style='height:16.5pt'>
  <td height=22 style='height:16.5pt'></td>
  <td class=xl67 align=right>=SUM</td>
  <td></td>
 </tr>
<!--EndFragment-->
</table></body></html>`;
const hwp = `<HTML><HEAD><META NAME="Generator" CONTENT="Hancom HWP 10.0.0.5060"><STYLE type="text/css"><!-- p.HStyle0 {style-name:"바탕글"; margin-top:0.0pt; margin-bottom:0.0pt; text-align:justify; line-height:160%; font-size:10.0pt; font-family:함초롬바탕; color:#000000;} --></STYLE></HEAD><BODY>
<!--StartFragment--><P CLASS=HStyle0>
<TABLE border="1" cellspacing="0" cellpadding="0" style='border-collapse:collapse;border:none;'>
<TR>
	<TD valign="middle" style='width:60;height:30;border-left:solid #000000 0.4pt;border-right:solid #000000 0.4pt;border-top:solid #000000 0.4pt;border-bottom:solid #000000 0.4pt;background-color:#d9d9d9;padding:1.4pt 5.1pt 1.4pt 5.1pt'><P CLASS=HStyle0 STYLE='text-align:center;'><SPAN STYLE='font-family:"맑은 고딕";font-weight:"bold"'>구분</SPAN></P></TD>
	<TD colspan="2" valign="middle" style='width:300;height:30;border:solid #000000 0.4pt;background-color:#d9d9d9'><P CLASS=HStyle0 STYLE='text-align:center;'><SPAN STYLE='font-family:"맑은 고딕";font-weight:"bold"'>(12. 21. ~ 12. 25.)</SPAN></P></TD>
</TR>
<TR>
	<TD rowspan="2" valign="middle" style='width:60;border:solid #000000 0.4pt'><P CLASS=HStyle0 STYLE='text-align:center;'><SPAN>데</SPAN></P><P CLASS=HStyle0 STYLE='text-align:center;'><SPAN>이</SPAN></P><P CLASS=HStyle0 STYLE='text-align:center;'><SPAN>터</SPAN></P></TD>
	<TD valign="top" style='width:240;border:solid #000000 0.4pt'><P CLASS=HStyle0><SPAN STYLE='font-weight:"bold"'>◇ 업무분장표 작성</SPAN></P><P CLASS=HStyle0><SPAN>&nbsp;- 성과 관리 업무 정의</SPAN></P><P CLASS=HStyle0><SPAN>&nbsp;&nbsp;· 기관 평가 수립</SPAN></P></TD>
	<TD valign="top" style='width:60;border:solid #000000 0.4pt'><P CLASS=HStyle0 STYLE='text-align:center;'><SPAN>12/31</SPAN></P></TD>
</TR>
<TR>
	<TD valign="top" style='border:solid #000000 0.4pt'><P CLASS=HStyle0><SPAN>◇ mira 실습 워크숍</SPAN></P></TD>
	<TD valign="top" style='border:solid #000000 0.4pt'><P CLASS=HStyle0><SPAN>&nbsp;</SPAN></P></TD>
</TR>
</TABLE></P>
<P CLASS=HStyle0><SPAN>표 아래 글</SPAN></P>
<!--EndFragment--></BODY></HTML>`;

let failed = 0;
const step = async (t, f) => { try { await f(); console.log('ok  ', t) } catch (e) { failed++; console.log('FAIL', t, '\n   ', String(e.message).replace(/\s*\n\s*/g, ' | ')); await A.screenshot({ path: `pastefail-${failed}.png` }) } };

await step('엑셀 표: 병합 셀과 칸 안 줄바꿈이 그대로', async () => {
  await paste(excel, '항목\t1월\t2월\n매출\t1,200\t1,500\n\t"합계 2,700\n(잠정)"\t\n\t=SUM\t\n');
  assert.deepEqual((await tables())[0], [['항목', '1월', '2월'], ['매출 r2', '1,200', '1,500'], ['합계 2,700⏎(잠정) c2'], ['', '=SUM', '']]);
  // As wide as the page, not as the columns were in Excel.
  const [table, page] = await Promise.all([ed.locator('table').first().boundingBox(), ed.boundingBox()]);
  assert.ok(table.width > page.width - 40, `${table.width} of ${page.width}`);
  assert.deepEqual(await ed.locator('table').first().locator('col').evaluateAll((cols) => cols.map((c) => c.style.width)), ['', '', '']);
});

await step('한글 표: 병합 셀, 칸 안 여러 문단과 앞 띄어쓰기, 표 아래 글이 그대로', async () => {
  await paste(hwp, '구분\t(12. 21. ~ 12. 25.)\n');
  assert.deepEqual((await tables())[1], [['구분', '(12. 21. ~ 12. 25.) c2'], ['데⏎이⏎터 r2', '◇ 업무분장표 작성⏎ - 성과 관리 업무 정의⏎  · 기관 평가 수립', '12/31'], ['◇ mira 실습 워크숍', '']]);
  assert.equal(await ed.locator('p', { hasText: '표 아래 글' }).count(), 1);
});

await step('탭으로 나뉜 글만 오면 표로', async () => {
  await paste(null, '이름\t부서\t연락처\n김철수\t개발팀\t"010-1234\n(내선 12)"\n이영희\t기획팀\t010-5678\n');
  assert.deepEqual((await tables())[2], [['이름', '부서', '연락처'], ['김철수', '개발팀', '010-1234⏎(내선 12)'], ['이영희', '기획팀', '010-5678']]);
  // Lines put in by tabs, as code, stay lines.
  await paste(null, '\tgcc a.c\n\tgcc b.c');
  assert.equal(await ed.locator('table').count(), 3);
});

await step('표의 칸에 붙이면 그 자리부터 칸을 채움', async () => {
  await ed.locator('table').nth(2).locator('td').nth(4).click();
  await ed.evaluate((e) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', '개발1팀\t010-0000\n기획2팀\t010-9999');
    e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await A.waitForTimeout(300);
  assert.deepEqual((await tables())[2], [['이름', '부서', '연락처'], ['김철수', '개발1팀', '010-0000'], ['이영희', '기획2팀', '010-9999']]);
  assert.equal(await ed.locator('table table').count(), 0, 'no table in a table');
});

await step('붙인 표가 저장됨', async () => {
  await ed.blur();
  for (let i = 0; i < 40; i++) {
    const n = (await api('GET', `/cards/${page.id}`)).description?.content.filter((x) => x.type === 'table').length;
    if (n === 3) return;
    await A.waitForTimeout(250);
  }
  assert.fail('not saved');
});

await A.screenshot({ path: 'paste.png', fullPage: true });
assert.deepEqual(errs, []);
await b.close();
if (failed) process.exit(1);
