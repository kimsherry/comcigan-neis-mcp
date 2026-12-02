import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterWeeklyPeriods,
  getWeekIndexForDate,
  parseTimetableHtml,
  resolveKstDate,
} from '../dist/services/comcigan.js';

test('resolveKstDate handles valid dates, dots, today, and tomorrow', () => {
  const fixed = resolveKstDate('2026-12-02');
  assert.equal(fixed.dateStr, '2026-12-02');
  assert.equal(fixed.dayOfWeek, 3);
  assert.equal(fixed.weekdayName, '수');

  const dotted = resolveKstDate('2026.12.07');
  assert.equal(dotted.dateStr, '2026-12-07');
  assert.equal(dotted.weekdayName, '월');

  const today = resolveKstDate('today');
  const tomorrow = resolveKstDate('tomorrow');
  const diffDays =
    (new Date(`${tomorrow.dateStr}T00:00:00Z`).getTime() -
      new Date(`${today.dateStr}T00:00:00Z`).getTime()) /
    86_400_000;
  assert.equal(diffDays, 1);
});

test('resolveKstDate rejects malformed and non-existent calendar dates', () => {
  assert.throws(() => resolveKstDate('2026/12/02'));
  assert.throws(() => resolveKstDate('2026-02-30'));
  assert.throws(() => resolveKstDate('2026-13-01'));
});

test('getWeekIndexForDate distinguishes this week (1), next week (2), and out-of-range weeks', () => {
  const today = resolveKstDate('today').dateStr;
  assert.equal(getWeekIndexForDate(today), 1);

  const nextWeekDate = new Date(`${today}T00:00:00Z`);
  nextWeekDate.setUTCDate(nextWeekDate.getUTCDate() + 7);
  const nextWeekStr = nextWeekDate.toISOString().slice(0, 10);
  assert.equal(getWeekIndexForDate(nextWeekStr), 2);

  const farFuture = new Date(`${today}T00:00:00Z`);
  farFuture.setUTCDate(farFuture.getUTCDate() + 21);
  assert.equal(getWeekIndexForDate(farFuture.toISOString().slice(0, 10)), 4);
});

test('parseTimetableHtml parses subjects, teachers, times, and changed flags', () => {
  const mockHtml = `
    <table>
      <tr><td colspan="6">제 2 학년 4 반 시간표</td></tr>
      <tr><td>교시</td><td>월</td><td>화</td><td>수</td><td>목</td><td>금</td></tr>
      <tr>
        <td>1</td>
        <td class="내용">국어<br>김선생</td>
        <td class="변경">수학<br>이선생</td>
        <td class="내용"></td>
        <td class="내용">영어<br>박선생</td>
        <td class="내용">체육<br>최선생</td>
      </tr>
    </table>
  `;
  const parsed = parseTimetableHtml(mockHtml, ['1(08:50)', '2(09:50)']);

  assert.equal(parsed[0].length, 1);
  assert.deepEqual(parsed[0][0], {
    period: 1,
    time: '1(08:50)',
    subject: '국어',
    teacher: '김선생',
    changed: false,
  });

  assert.equal(parsed[1][0].changed, true);
  assert.equal(parsed[1][0].subject, '수학');
  assert.equal(parsed[2].length, 0);
  assert.equal(parsed[3][0].subject, '영어');
  assert.equal(parsed[4][0].subject, '체육');
});

test('filterWeeklyPeriods filters changed periods and subject/teacher queries', () => {
  const days = {
    월: [
      { period: 1, time: '1(08:50)', subject: '국어', teacher: '김선생', changed: false },
      { period: 2, time: '2(09:50)', subject: '수학', teacher: '이선생', changed: true },
    ],
    화: [
      { period: 3, time: '3(10:50)', subject: '체육', teacher: '박선생', changed: false },
    ],
  };

  const changes = filterWeeklyPeriods(days, (p) => p.changed);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].weekday, '월');
  assert.equal(changes[0].subject, '수학');

  const teacherMatches = filterWeeklyPeriods(days, (p) => p.teacher.includes('박선생'));
  assert.equal(teacherMatches.length, 1);
  assert.equal(teacherMatches[0].weekday, '화');
  assert.equal(teacherMatches[0].period, 3);
});
