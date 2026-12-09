import assert from 'node:assert/strict';
import test from 'node:test';
import {isoWeekFromDate} from '../frontend/src/dateUtils.ts';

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
