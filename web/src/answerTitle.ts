/** A first line that only leads into what follows, such as "결정된 사항은 다음과 같습니다." or "결정된 사항:". */
const LEAD = /(다음과|아래와)\s*같(습니다|아요)[.!]?$|[:：]$/;
/** What a question asks for at its end, which a title does without: "…을 정리해 줘" is about "…". */
const ASKING = /\s*(을|를)?\s*(정리|요약|설명|목록으로 만들어|알려|찾아)\s*(해)?\s*(줘|주세요|줄래요?|주실래요?)[.?!]?$/;
const MAX = 80;

/**
 * The title of a card made from an answer of the AI: its first line, unless that only leads into a list. Then what
 * was asked says better what the card is about.
 */
export function answerTitle(question: string, answer: string): string {
  const first = answer.split('\n').map((l) => l.replace(/^[\s\-*•·\d.)]+/, '').replace(/\*\*/g, '').trim()).find(Boolean);
  const asked = question.trim().replace(ASKING, '').trim();
  const line = first && !LEAD.test(first) ? first : asked || first || 'AI 답변';
  return line.length > MAX ? `${line.slice(0, MAX - 1)}…` : line;
}
