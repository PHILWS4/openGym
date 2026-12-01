import test from 'node:test';
import assert from 'node:assert/strict';
import { TERM_PERIOD_TYPES, isTermDate, validateTermPeriod, validateTermPeriods, termDateAt, termPeriodStatus, termPeriodsOverlap, selectTermPeriods } from '../coach/core/term-periods.js';

const period = (patch = {}) => ({ id: 'period-1', type: 'exam', start: '2026-12-02', end: '2026-12-04', note: '', ...patch });

test('all four period types are accepted', () => {
  for (const type of TERM_PERIOD_TYPES) assert.equal(validateTermPeriod(period({ type })).ok, true);
  assert.equal(validateTermPeriod(period({ type: 'unknown' })).ok, false);
});

test('real dates only, including Gregorian leap years', () => {
  for (const date of ['2024-02-29', '2000-02-29', '2026-12-31']) assert.equal(isTermDate(date), true, date);
  for (const date of ['2026-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '2026-1-01', '0000-01-01', '', null]) assert.equal(isTermDate(date), false, String(date));
});

test('reversed ranges are rejected, a one-day period is accepted', () => {
  assert.equal(validateTermPeriod(period({ end: '2026-12-01' })).errors[0].code, 'reversed_range');
  assert.equal(validateTermPeriod(period({ end: '2026-12-02' })).ok, true);
});

test('IDs and notes are validated and unrelated fields are not carried forward', () => {
  for (const id of ['', 'with spaces', 'x'.repeat(81), 1]) assert.equal(validateTermPeriod(period({ id })).ok, false);
  for (const note of [null, 12, 'x'.repeat(501)]) assert.equal(validateTermPeriod(period({ note })).ok, false);
  const input = period({ note: '  finals  ', secret: 'not a period field' });
  assert.deepEqual(validateTermPeriod(input).value, period({ note: 'finals' }));
  assert.equal(input.note, '  finals  ');
  assert.equal(validateTermPeriod(period({ note: undefined })).value.note, '');
});

test('missing old-profile data is empty, malformed data fails explicitly', () => {
  assert.deepEqual(validateTermPeriods(undefined), { ok: true, value: [] });
  for (const value of [null, {}, 'bad', [null], new Array(1)]) assert.equal(validateTermPeriods(value).ok, false);
  assert.equal(validateTermPeriods([period(), period()]).errors[0].code, 'duplicate_id');
});

test('both range endpoints are active and expiry starts the following day', () => {
  for (const [date, expected] of [['2026-12-01', 'upcoming'], ['2026-12-02', 'active'], ['2026-12-04', 'active'], ['2026-12-05', 'expired']]) {
    assert.equal(termPeriodStatus(period(), date), expected);
  }
  assert.equal(termPeriodStatus(period({ end: '2026-12-02' }), '2026-12-02'), 'active');
});

test('timezone determines the civil day rather than the server clock', () => {
  const now = Date.parse('2026-12-01T16:30:00Z');
  assert.equal(termDateAt(now, 'Asia/Shanghai'), '2026-12-02');
  assert.equal(termDateAt(now, 'America/Los_Angeles'), '2026-12-01');
  assert.equal(termPeriodStatus(period(), termDateAt(now, 'Asia/Shanghai')), 'active');
});

test('invalid clocks and missing or invalid timezones are rejected', () => {
  for (const value of [NaN, Infinity, '2026-12-01', null]) assert.throws(() => termDateAt(value, 'UTC'));
  for (const zone of [undefined, '', 'Not/AZone']) assert.throws(() => termDateAt(0, zone));
});

test('DST boundaries still produce the correct local date', () => {
  assert.equal(termDateAt(Date.parse('2026-03-08T07:30:00Z'), 'America/New_York'), '2026-03-08');
  assert.equal(termDateAt(Date.parse('2026-11-01T06:30:00Z'), 'America/New_York'), '2026-11-01');
});

test('overlaps include shared endpoints, adjacent days do not overlap', () => {
  assert.equal(termPeriodsOverlap(period(), period({ start: '2026-12-04', end: '2026-12-06' })), true);
  assert.equal(termPeriodsOverlap(period(), period({ start: '2026-12-05', end: '2026-12-06' })), false);
});

test('overlapping types are preserved with deterministic order and without mutation', () => {
  const input = [period({ id: 'b', type: 'holiday' }), period({ id: 'a', type: 'competition' })];
  const before = structuredClone(input);
  const result = selectTermPeriods(input, '2026-12-03');
  assert.deepEqual(result.active.map(p => p.id), ['a', 'b']);
  assert.deepEqual(input, before);
  result.active[0].note = 'changed copy';
  assert.deepEqual(input, before);
});

test('the 14-day horizon is inclusive and expired periods are omitted', () => {
  const result = selectTermPeriods([
    period({ id: 'expired', start: '2026-11-29', end: '2026-11-30' }),
    period({ id: 'current', start: '2026-11-01', end: '2026-12-20' }),
    period({ id: 'edge', start: '2026-12-15', end: '2026-12-16' }),
    period({ id: 'outside', start: '2026-12-16', end: '2026-12-17' })
  ], '2026-12-01');
  assert.equal(result.until, '2026-12-15');
  assert.deepEqual(result.active.map(p => p.id), ['current']);
  assert.deepEqual(result.upcoming.map(p => p.id), ['edge']);
});

test('calendar windows cross month, year and leap-day boundaries', () => {
  assert.equal(selectTermPeriods([], '2026-12-25').until, '2027-01-08');
  assert.equal(selectTermPeriods([], '2024-02-28', 2).until, '2024-03-01');
  assert.equal(selectTermPeriods([], '2026-03-08', 1).until, '2026-03-09');
  assert.equal(selectTermPeriods([], '2026-12-01', 0).until, '2026-12-01');
});

test('invalid selection input fails rather than silently discarding constraints', () => {
  assert.throws(() => selectTermPeriods([period({ type: 'bad' })], '2026-12-01'));
  assert.throws(() => selectTermPeriods([], '2026-02-30'));
  for (const days of [-1, 1.5, 367, NaN]) assert.throws(() => selectTermPeriods([], '2026-12-01', days));
});
