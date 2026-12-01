/* Semester periods shared by the server and phone/browser Coach.
 * Pure rules only: callers supply the clock and timezone. No storage or plan changes here.
 */
export const TERM_PERIOD_TYPES = Object.freeze(['exam', 'holiday', 'competition', 'busy']);
export const MAX_TERM_NOTE_LENGTH = 500;
const DAY = 86400000;

export function isTermDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function requireDate(value) {
  if (!isTermDate(value)) throw new RangeError('Expected a real calendar date in YYYY-MM-DD format');
  return value;
}

/** Validate one record and return an allowlisted copy. IDs are assigned by the caller. */
export function validateTermPeriod(value) {
  const errors = [];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, errors: [{ field: '', code: 'invalid_object' }] };
  }
  if (typeof value.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value.id)) errors.push({ field: 'id', code: 'invalid_id' });
  if (!TERM_PERIOD_TYPES.includes(value.type)) errors.push({ field: 'type', code: 'invalid_type' });
  for (const field of ['start', 'end']) {
    if (!isTermDate(value[field])) errors.push({ field, code: 'invalid_date' });
  }
  if (isTermDate(value.start) && isTermDate(value.end) && value.start > value.end) errors.push({ field: 'end', code: 'reversed_range' });
  if (value.note !== undefined && (typeof value.note !== 'string' || value.note.length > MAX_TERM_NOTE_LENGTH)) {
    errors.push({ field: 'note', code: 'invalid_note' });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { id: value.id, type: value.type, start: value.start, end: value.end, note: (value.note || '').trim() } };
}

/** Missing periods on an old profile mean none; malformed lists fail rather than losing data. */
export function validateTermPeriods(values) {
  if (values === undefined) return { ok: true, value: [] };
  if (!Array.isArray(values)) return { ok: false, errors: [{ field: '', code: 'invalid_array' }] };
  const errors = [], result = [], ids = new Set();
  for (let index = 0; index < values.length; index++) {
    const checked = validateTermPeriod(values[index]);
    if (!checked.ok) {
      errors.push(...checked.errors.map(error => ({ ...error, index })));
      continue;
    }
    if (ids.has(checked.value.id)) errors.push({ index, field: 'id', code: 'duplicate_id' });
    ids.add(checked.value.id);
    result.push(checked.value);
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: result };
}

/** A user's civil date, independent of the machine's timezone. No server-timezone fallback. */
export function termDateAt(now, timeZone) {
  if (typeof now !== 'number' || !Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw new RangeError('Invalid epoch milliseconds');
  if (typeof timeZone !== 'string' || !timeZone.trim()) throw new RangeError('An explicit timezone is required');
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit', era: 'short'
  }).formatToParts(now);
  const fields = Object.fromEntries(parts.map(p => [p.type, p.value]));
  if (fields.era !== 'AD') throw new RangeError('Date is outside the supported calendar');
  return requireDate(`${fields.year.padStart(4, '0')}-${fields.month}-${fields.day}`);
}

function checkedPeriod(period) {
  const checked = validateTermPeriod(period);
  if (!checked.ok) throw new TypeError('Invalid term period');
  return checked.value;
}

/** Both endpoints are inclusive. Expired begins on the civil day after end. */
export function termPeriodStatus(period, today) {
  const value = checkedPeriod(period);
  requireDate(today);
  return today < value.start ? 'upcoming' : today > value.end ? 'expired' : 'active';
}

export function termPeriodsOverlap(first, second) {
  const a = checkedPeriod(first), b = checkedPeriod(second);
  return a.start <= b.end && b.start <= a.end;
}

/** Current periods plus starts in the next 14 civil days by default, preserving overlaps.
 * This selects facts, not a training prescription; no period overrides another here.
 */
export function selectTermPeriods(values, today, lookaheadDays = 14) {
  requireDate(today);
  if (!Number.isInteger(lookaheadDays) || lookaheadDays < 0 || lookaheadDays > 366) throw new RangeError('Invalid lookahead days');
  const checked = validateTermPeriods(values);
  if (!checked.ok) throw new TypeError('Invalid term periods');
  const until = new Date(Date.parse(today + 'T00:00:00Z') + lookaheadDays * DAY).toISOString().slice(0, 10);
  requireDate(until);
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const selected = checked.value.filter(p => p.end >= today && p.start <= until)
    .sort((a, b) => compare(a.start, b.start) || compare(a.end, b.end) || compare(a.id, b.id));
  return { today, until, active: selected.filter(p => p.start <= today), upcoming: selected.filter(p => p.start > today) };
}
