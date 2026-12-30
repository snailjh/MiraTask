// The clock of an evaluation, imported before the server, so that the same run is asked the same: the time of day is
// in what Mira is told ('지금은 10:01입니다', '기록 3월 10일 (수) 10:00'), and with the time of each run's own, two
// runs at temperature 0 with the same seed still differ. It starts at EVAL_CLOCK, a local time, by default
// 2027-03-10T10:00:00, and runs on from where it is set; each question sets it to its own minute. EVAL_CLOCK=real
// keeps the real clock.
const RealDate = Date;
const spec = process.env.EVAL_CLOCK ?? '2027-03-10T10:00:00';
const start = spec === 'real' ? null : RealDate.parse(spec);
if (start !== null && Number.isNaN(start)) throw new Error(`EVAL_CLOCK를 읽을 수 없습니다: ${spec}`);
let anchor = start;
let since = RealDate.now();
const now = () => (anchor === null ? RealDate.now() : anchor + (RealDate.now() - since));

class EvalDate extends RealDate {
  constructor(...args) {
    if (args.length) super(...args);
    else super(now());
  }
  static now() {
    return now();
  }
}
if (start !== null) globalThis.Date = EvalDate;

export const clock = {
  /** Whether the clock is set, not the real one. */
  isSet: start !== null,
  /** As the run was started at, for the table. */
  said: start === null ? '실제 시각' : spec,
  /** Sets it to the `n`th minute after the start, where it is set. */
  minute(n) {
    if (start === null) return;
    anchor = start + n * 60_000;
    since = RealDate.now();
  },
};
