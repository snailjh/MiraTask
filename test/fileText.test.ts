import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { extractText } from '../server/fileText.ts';

const dir = mkdtempSync(join(tmpdir(), 'mira-text-'));
const file = (name: string, data: string | Buffer) => {
  const path = join(dir, name);
  writeFileSync(path, data);
  return path;
};

/** A zip file, its entries deflated or, when `stored`, as they are. */
function zip(entries: Record<string, string>, stored = false): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(text);
    const data = stored ? raw : deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(stored ? 0 : 8, 8);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(at, 42);
    locals.push(head, nameBytes, data);
    centrals.push(central, nameBytes);
    at += head.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** A PDF of one page with one line of text. */
function pdf(line: string): Buffer {
  const stream = `BT /F1 12 Tf 10 50 Td (${line}) Tj ET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
  ];
  let text = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const offset = text.length;
    text += `${i + 1} 0 obj${body}endobj\n`;
    return offset;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  text += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(text, 'latin1');
}

test('the words of text, web pages and documents are read for the AI', async () => {
  assert.equal(await extractText(file('메모.txt', '견적 합계 330만원\n'), '메모.txt', 'text/plain'), '견적 합계 330만원');
  assert.equal(
    await extractText(file('a.html', '<style>p{}</style><p>첫 줄&nbsp;&amp; 끝</p><p>둘째<br>셋째</p><script>x()</script>'), 'a.html', 'text/html'),
    '첫 줄 & 끝\n둘째\n셋째',
  );
  const docx = zip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>계약 조건</w:t></w:r></w:p><w:p><w:r><w:t>월 수수료</w:t><w:tab/><w:t>&lt;3%&gt;</w:t></w:r></w:p></w:body></w:document>' });
  assert.equal(await extractText(file('계약.docx', docx), '계약.docx', 'application/octet-stream'), '계약 조건\n월 수수료\t<3%>');
  // Slides in their order, slide 2 before slide 10; a zip that keeps its entries as they are reads the same.
  const slides = { 'ppt/slides/slide10.xml': '<a:p><a:t>열</a:t></a:p>', 'ppt/slides/slide2.xml': '<a:p><a:t>둘</a:t></a:p>', 'ppt/notes.xml': '<a:p>메모</a:p>' };
  assert.equal(await extractText(file('발표.pptx', zip(slides, true)), '발표.pptx', ''), '둘\n\n열');
  assert.equal(await extractText(file('표.xlsx', zip({ 'xl/sharedStrings.xml': '<sst><si><t>품목</t></si><si><t>금액</t></si></sst>' })), '표.xlsx', ''), '품목\n금액');
  assert.equal(await extractText(file('보고.hwpx', zip({ 'Contents/section0.xml': '<hp:p><hp:t>한글 문서</hp:t></hp:p>' })), '보고.hwpx', ''), '한글 문서');
  assert.match(await extractText(file('quote.pdf', pdf('Quote total 330')), 'quote.pdf', 'application/pdf'), /Quote total 330/);
});

test('files that cannot be read give nothing', async () => {
  assert.equal(await extractText(file('사진.png', Buffer.from([0x89, 0x50, 0x4e, 0x47])), '사진.png', 'image/png'), '');
  assert.equal(await extractText(file('빈.txt', ''), '빈.txt', 'text/plain'), '');
  assert.equal(await extractText(join(dir, 'gone.txt'), 'gone.txt', 'text/plain'), '');
  assert.equal(await extractText(file('깨진.docx', 'not a zip'), '깨진.docx', ''), '');
  await assert.rejects(extractText(file('깨진.pdf', '%PDF-1.4 nope'), '깨진.pdf', 'application/pdf'));
});
