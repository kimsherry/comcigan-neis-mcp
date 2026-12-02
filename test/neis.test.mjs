import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyAndCalculateDDay,
  findAvoidDishes,
  parseDishWithAllergies,
} from '../dist/services/neis.js';

test('parseDishWithAllergies decodes NEIS allergy codes cleanly', () => {
  const soup = parseDishWithAllergies('참치김치찌개 (5.9.12.16.18)');
  assert.equal(soup.name, '참치김치찌개');
  assert.deepEqual(soup.allergyCodes, [5, 9, 12, 16, 18]);
  assert.deepEqual(soup.allergies, [
    '대두',
    '새우',
    '토마토',
    '쇠고기',
    '조개류(굴, 전복, 홍합 포함)',
  ]);

  const plain = parseDishWithAllergies('현미밥');
  assert.equal(plain.name, '현미밥');
  assert.deepEqual(plain.allergyCodes, []);
  assert.deepEqual(plain.allergies, []);

  const noParens = parseDishWithAllergies('두부조림 5.6.');
  assert.equal(noParens.name, '두부조림');
  assert.deepEqual(noParens.allergies, ['대두', '밀']);
});

test('findAvoidDishes filters dishes matching user allergies', () => {
  const dishes = [
    parseDishWithAllergies('현미밥'),
    parseDishWithAllergies('참치김치찌개 (5.9.12.16.18)'),
    parseDishWithAllergies('대패삼겹살마늘구이 (5.6.10)'),
    parseDishWithAllergies('방울토마토 (12)'),
  ];

  const warnings = findAvoidDishes(dishes, ['새우', '토마토']);
  assert.deepEqual(warnings, [
    { dish: '참치김치찌개', matchedAllergies: ['새우', '토마토'] },
    { dish: '방울토마토', matchedAllergies: ['토마토'] },
  ]);

  assert.deepEqual(findAvoidDishes(dishes, []), []);
});

test('classifyAndCalculateDDay calculates D-Day labels and filters by category', () => {
  const events = [
    { date: '2026-12-01', eventName: '지난행사', eventContent: null, dayType: '해당없음', targetGrades: [] },
    { date: '2026-12-02', eventName: '오늘행사', eventContent: null, dayType: '해당없음', targetGrades: [] },
    { date: '2026-12-10', eventName: '2학기 기말고사', eventContent: null, dayType: '해당없음', targetGrades: [2] },
    { date: '2026-12-25', eventName: '성탄절', eventContent: null, dayType: '휴업일', targetGrades: [] },
  ];

  const allUpcoming = classifyAndCalculateDDay(events, '2026-12-02', 'all');
  assert.equal(allUpcoming.length, 3);
  assert.equal(allUpcoming[0].dDayLabel, 'D-Day');
  assert.equal(allUpcoming[1].dDayLabel, 'D-8');

  const exams = classifyAndCalculateDDay(events, '2026-12-02', 'exam');
  assert.equal(exams.length, 1);
  assert.equal(exams[0].eventName, '2학기 기말고사');

  const holidays = classifyAndCalculateDDay(events, '2026-12-02', 'holiday');
  assert.equal(holidays.length, 1);
  assert.equal(holidays[0].eventName, '성탄절');
});
