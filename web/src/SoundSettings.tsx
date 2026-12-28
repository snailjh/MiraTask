import { Fragment } from 'react';
import { messages, t as tr } from './i18n.ts';
import { playTone, setSounds, type SoundKind, type Tone, TONES, useSounds } from './sounds.ts';

const KINDS: [SoundKind, string, string][] = messages([
  ['request', '대화 요청', '누가 1:1 대화를 요청하면 울립니다.'],
  ['mention', '언급', '댓글이나 본문에서 나를 언급하면 울립니다.'],
  ['message', '메시지', '대화방에 새 메시지가 오면 울립니다.'],
]);
const TONE_NAMES = messages({ bell: '벨', chime: '차임', soft: '짧은 소리' }) as Record<Tone, string>;

/** 계정 설정 → 소리: which notices ring on this computer, with which sound, and how loud. */
export function SoundSettings() {
  const s = useSounds();
  return <>
    <p className="muted">{tr("알림이 오면 소리로 알려 줍니다. 이 컴퓨터에만 적용되며, Mira Task를 여러 탭에 열어 두어도 한 번만 울립니다.")}</p>
    {KINDS.map(([kind, name, about]) => (
      <Fragment key={kind}>
        <h3 id={`sound-${kind}-name`}>{name}</h3>
        <div className="segments" role="group" aria-labelledby={`sound-${kind}-name`}>
          <button aria-pressed={s[kind]} onClick={() => setSounds({ [kind]: true })}>{tr('켜기')}</button>
          <button aria-pressed={!s[kind]} onClick={() => setSounds({ [kind]: false })}>{tr('끄기')}</button>
        </div>
        <p className="muted">{about}</p>
      </Fragment>
    ))}
    <h3 id="sound-tone-name">{tr("벨 소리")}</h3>
    <div className="segments" role="group" aria-labelledby="sound-tone-name">
      {TONES.map((tone) => (
        <button key={tone} aria-pressed={s.tone === tone} onClick={() => { setSounds({ tone }); playTone(tone, s.volume); }}>{TONE_NAMES[tone]}</button>
      ))}
    </div>
    <h3><label htmlFor="sound-volume">{tr("음량")}</label></h3>
    <div className="sound-volume">
      <input id="sound-volume" type="range" min={0} max={100} step={5} value={Math.round(s.volume * 100)}
        onChange={(e) => setSounds({ volume: Number(e.target.value) / 100 })}
        onPointerUp={(e) => playTone(s.tone, Number(e.currentTarget.value) / 100)} />
      <output htmlFor="sound-volume">{Math.round(s.volume * 100)}%</output>
      <button className="button small" onClick={() => playTone(s.tone, s.volume)}>{tr("들어보기")}</button>
    </div>
    {s.volume === 0 && <p className="muted">{tr("음량이 0이라 울리지 않습니다.")}</p>}
  </>;
}
