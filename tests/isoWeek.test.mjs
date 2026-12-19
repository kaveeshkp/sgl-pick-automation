import assert from 'node:assert/strict';
import test from 'node:test';
import {isoWeekFromDate,formatOrderDate,formatTimestamp,formatSavedTime} from '../frontend/src/dateUtils.ts';

test('ISO week handles the completed job, Sundays, year boundaries and leap days',()=>{
  for(const [date,week] of [
    ['2026-12-04','49'], ['2026-12-06','49'], ['2026-12-07','50'],
    ['2021-01-01','53'], ['2021-01-03','53'], ['2021-01-04','1'],
    ['2024-12-30','1'], ['2026-12-31','53'], ['2027-01-01','53'],
    ['2024-02-29','9'],
  ]) assert.equal(isoWeekFromDate(date),week,date);
});

test('clearing or entering an invalid date clears the computed week',()=>{
  for(const date of ['', 'invalid', '2026-02-30', '2026-13-01', '2026-2-03'])
    assert.equal(isoWeekFromDate(date),'',date);
});

test('display dates remain unambiguous and timestamps identify the operations timezone',()=>{
  assert.equal(formatOrderDate('2024-02-29'),'29 Feb 2024');
  assert.equal(formatOrderDate('2026-12-02'),'02 Dec 2026');
  assert.equal(formatOrderDate(''),'Not entered');
  assert.equal(formatOrderDate('invalid'),'invalid');
  assert.equal(formatOrderDate('2026-02-30'),'2026-02-30');
  assert.equal(formatTimestamp('2026-12-31T20:00:00Z'),'01 Jan 2027, 01:30:00 (UTC+05:30)');
  assert.equal(formatSavedTime('2026-12-31T18:30:00Z'),'00:00:00 (UTC+05:30)');
  assert.equal(formatTimestamp('invalid'),'Unknown time');
});
