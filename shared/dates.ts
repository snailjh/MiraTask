/** Days are written YYYY-MM-DD. */

/** The day of a moment where this computer is: what people call today. */
export const localDay = (time = new Date()) =>
  [time.getFullYear(), time.getMonth() + 1, time.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

/** The day of a moment in UTC. Plans count days from midnight UTC, so that adding days never meets summer time. */
export const utcDay = (time: Date | number) => new Date(time).toISOString().slice(0, 10);
