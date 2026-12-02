import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  findSubjectSchedule,
  getDailyTimetable,
  getTimetableChanges,
  getWeeklyTimetable,
  resolveKstDate,
  searchComciganSchools,
} from './services/comcigan.js';
import {
  getAcademicSchedule,
  getMeals,
  getUpcomingEvents,
  searchNeisSchools,
} from './services/neis.js';

function getDefaultSchool(input?: string): string {
  const school = input?.trim() || process.env.DEFAULT_SCHOOL?.trim();
  if (!school) {
    throw new Error(
      '학교명이 필요합니다. school 파라미터를 전달하거나 DEFAULT_SCHOOL 환경변수를 설정하세요.',
    );
  }
  return school;
}

function getDefaultGrade(input?: number): number {
  const grade =
    input ??
    (process.env.DEFAULT_GRADE ? Number(process.env.DEFAULT_GRADE) : undefined);
  if (
    grade === undefined ||
    !Number.isInteger(grade) ||
    grade < 1 ||
    grade > 6
  ) {
    throw new Error(
      '학년이 올바르지 않습니다. 1~6 사이의 정수를 입력하거나 DEFAULT_GRADE 환경변수를 확인하세요.',
    );
  }
  return grade;
}

function getDefaultClass(input?: number): number {
  const classNum =
    input ??
    (process.env.DEFAULT_CLASS ? Number(process.env.DEFAULT_CLASS) : undefined);
  if (classNum === undefined || !Number.isInteger(classNum) || classNum < 1) {
    throw new Error(
      '반 번호가 올바르지 않습니다. 1 이상의 정수를 입력하거나 DEFAULT_CLASS 환경변수를 확인하세요.',
    );
  }
  return classNum;
}

function getDefaultAllergies(input?: string[]): string[] | undefined {
  if (input && input.length > 0) return input;
  const envVal = process.env.DEFAULT_ALLERGIES?.trim();
  if (!envVal) return undefined;
  const parsed = envVal
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : undefined;
}

function getMonthRangeFromDate(dateStr: string): {
  startDate: string;
  endDate: string;
} {
  const [yearStr, monthStr] = dateStr.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: `${yearStr}-${monthStr}-01`,
    endDate: `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

function textResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: `오류: ${message}`,
      },
    ],
  };
}

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: 'comcigan-neis-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'search_school',
    {
      description:
        '학교 이름으로 컴시간(시간표) 학교 코드와 나이스(NEIS) 학교 정보를 함께 검색합니다.',
      inputSchema: {
        school_name: z
          .string()
          .min(1)
          .describe('검색할 학교 이름 (예: 서울고등학교)'),
        region_hint: z
          .string()
          .optional()
          .describe('동명이인 학교가 많을 때 지역 필터 (예: 서울, 경기)'),
      },
    },
    async ({ school_name, region_hint }) => {
      try {
        const [comcigan, neis] = await Promise.allSettled([
          searchComciganSchools(school_name),
          searchNeisSchools(school_name, region_hint),
        ]);

        return textResult({
          query: school_name,
          comcigan:
            comcigan.status === 'fulfilled'
              ? comcigan.value
              : {
                  error:
                    comcigan.reason instanceof Error
                      ? comcigan.reason.message
                      : String(comcigan.reason),
                },
          neis:
            neis.status === 'fulfilled'
              ? neis.value
              : {
                  error:
                    neis.reason instanceof Error
                      ? neis.reason.message
                      : String(neis.reason),
                },
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'get_timetable',
    {
      description:
        '컴시간학생.kr에서 원하는 학년/반과 날짜(또는 이번 주 전체)의 시간표를 조회합니다.',
      inputSchema: {
        school: z
          .string()
          .optional()
          .describe(
            '학교 이름 또는 컴시간 학교 코드 (생략 시 DEFAULT_SCHOOL 사용)',
          ),
        grade: z
          .number()
          .int()
          .min(1)
          .max(6)
          .optional()
          .describe('학년 (생략 시 DEFAULT_GRADE 사용)'),
        class_num: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('반 번호 (생략 시 DEFAULT_CLASS 사용)'),
        date: z
          .string()
          .optional()
          .describe(
            '조회할 날짜 (YYYY-MM-DD, "today", "tomorrow", 또는 "week"로 주간 전체 조회. 기본값: today)',
          ),
        region_hint: z.string().optional().describe('동명이교 구분용 지역명'),
      },
    },
    async ({ school, grade, class_num, date, region_hint }) => {
      try {
        const resolvedSchool = getDefaultSchool(school);
        const resolvedGrade = getDefaultGrade(grade);
        const resolvedClass = getDefaultClass(class_num);

        if (date?.toLowerCase() === 'week') {
          const weekly = await getWeeklyTimetable({
            school: resolvedSchool,
            grade: resolvedGrade,
            classNum: resolvedClass,
            regionHint: region_hint,
          });
          return textResult(weekly);
        }

        const daily = await getDailyTimetable({
          school: resolvedSchool,
          grade: resolvedGrade,
          classNum: resolvedClass,
          date: date ?? 'today',
          regionHint: region_hint,
        });
        return textResult(daily);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'get_academic_schedule',
    {
      description:
        '나이스(NEIS) Open API를 이용해 원하는 학교와 기간의 학사일정(행사, 시험, 방학, 공휴일 등)을 조회합니다.',
      inputSchema: {
        school: z
          .string()
          .optional()
          .describe('학교 이름 (생략 시 DEFAULT_SCHOOL 사용)'),
        start_date: z
          .string()
          .optional()
          .describe('조회 시작일 (YYYY-MM-DD). 생략 시 이번 달 1일'),
        end_date: z
          .string()
          .optional()
          .describe('조회 종료일 (YYYY-MM-DD). 생략 시 이번 달 말일'),
        grade: z
          .number()
          .int()
          .min(1)
          .max(6)
          .optional()
          .describe('특정 학년 대상 일정만 필터링할 때 입력'),
        region_hint: z.string().optional().describe('동명이교 구분용 지역명'),
      },
    },
    async ({ school, start_date, end_date, grade, region_hint }) => {
      try {
        const resolvedSchool = getDefaultSchool(school);
        const today = resolveKstDate('today').dateStr;
        const monthRange = getMonthRangeFromDate(today);

        const startDate = start_date
          ? resolveKstDate(start_date).dateStr
          : monthRange.startDate;
        const endDate = end_date
          ? resolveKstDate(end_date).dateStr
          : monthRange.endDate;

        const schedule = await getAcademicSchedule({
          schoolName: resolvedSchool,
          startDate,
          endDate,
          grade,
          regionHint: region_hint,
        });

        return textResult(schedule);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'get_meal',
    {
      description:
        '나이스(NEIS) Open API를 이용해 원하는 학교와 날짜(또는 기간)의 급식(식단, 칼로리)을 조회합니다.',
      inputSchema: {
        school: z
          .string()
          .optional()
          .describe('학교 이름 (생략 시 DEFAULT_SCHOOL 사용)'),
        date: z
          .string()
          .optional()
          .describe(
            '조회 시작 날짜 (YYYY-MM-DD, "today", "tomorrow". 기본값: today)',
          ),
        end_date: z
          .string()
          .optional()
          .describe('기간 조회 시 종료일 (YYYY-MM-DD). 생략 시 date 하루만 조회'),
        meal_type: z
          .enum(['조식', '중식', '석식'])
          .optional()
          .describe('특정 식사만 조회할 때 선택 (조식, 중식, 석식)'),
        region_hint: z.string().optional().describe('동명이교 구분용 지역명'),
      },
    },
    async ({ school, date, end_date, meal_type, region_hint }) => {
      try {
        const resolvedSchool = getDefaultSchool(school);
        const startDate = resolveKstDate(date ?? 'today').dateStr;
        const endDate = end_date
          ? resolveKstDate(end_date).dateStr
          : startDate;

        const meals = await getMeals({
          schoolName: resolvedSchool,
          startDate,
          endDate,
          mealType: meal_type,
          regionHint: region_hint,
        });

        return textResult(meals);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'get_meal',
    {
      description:
        '나이스(NEIS) Open API를 이용해 원하는 학교와 날짜(또는 기간)의 급식(식단, 해독된 알레르기 정보, 피해야 할 메뉴 경고, 칼로리)을 조회합니다.',
      inputSchema: {
        school: z
          .string()
          .optional()
          .describe('학교 이름 (생략 시 DEFAULT_SCHOOL 사용)'),
        date: z
          .string()
          .optional()
          .describe(
            '조회 시작 날짜 (YYYY-MM-DD, "today", "tomorrow". 기본값: today)',
          ),
        end_date: z
          .string()
          .optional()
          .describe('기간 조회 시 종료일 (YYYY-MM-DD). 생략 시 date 하루만 조회'),
        meal_type: z
          .enum(['조식', '중식', '석식'])
          .optional()
          .describe('특정 식사만 조회할 때 선택 (조식, 중식, 석식)'),
        allergies: z
          .array(z.string())
          .optional()
          .describe(
            '주의할 알레르기 목록 (예: ["새우", "우유", "땅콩"]). 입력 시 피해야 할 메뉴(avoidDishes)를 자동 표시합니다.',
          ),
        region_hint: z.string().optional().describe('동명이교 구분용 지역명'),
      },
    },
    async ({ school, date, end_date, meal_type, allergies, region_hint }) => {
      try {
        const resolvedSchool = getDefaultSchool(school);
        const startDate = resolveKstDate(date ?? 'today').dateStr;
        const endDate = end_date
          ? resolveKstDate(end_date).dateStr
          : startDate;

        const meals = await getMeals({
          schoolName: resolvedSchool,
          startDate,
          endDate,
          mealType: meal_type,
          allergies: getDefaultAllergies(allergies),
          regionHint: region_hint,
        });

        return textResult(meals);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'get_daily_briefing',
    {
      description:
        '원하는 날짜의 학년/반 시간표(컴시간), 학사일정(NEIS), 급식 및 알레르기 정보(NEIS)를 한 번에 조회합니다.',
      inputSchema: {
        school: z
          .string()
          .optional()
          .describe('학교 이름 (생략 시 DEFAULT_SCHOOL 사용)'),
        grade: z
          .number()
          .int()
          .min(1)
          .max(6)
          .optional()
          .describe('학년 (생략 시 DEFAULT_GRADE 사용)'),
        class_num: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('반 번호 (생략 시 DEFAULT_CLASS 사용)'),
        date: z
          .string()
          .optional()
          .describe(
            '조회할 날짜 (YYYY-MM-DD, "today", "tomorrow". 기본값: today)',
          ),
        allergies: z
          .array(z.string())
          .optional()
          .describe('주의할 알레르기 목록 (생략 시 DEFAULT_ALLERGIES 사용)'),
        region_hint: z.string().optional().describe('동명이교 구분용 지역명'),
      },
    },
    async ({ school, grade, class_num, date, allergies, region_hint }) => {
      try {
        const resolvedSchool = getDefaultSchool(school);
        const resolvedGrade = getDefaultGrade(grade);
        const resolvedClass = getDefaultClass(class_num);
        const { dateStr } = resolveKstDate(date ?? 'today');

        const [timetableRes, scheduleRes, mealRes] = await Promise.allSettled([
          getDailyTimetable({
            school: resolvedSchool,
            grade: resolvedGrade,
            classNum: resolvedClass,
            date: dateStr,
            regionHint: region_hint,
          }),
          getAcademicSchedule({
            schoolName: resolvedSchool,
            startDate: dateStr,
            endDate: dateStr,
            grade: resolvedGrade,
            regionHint: region_hint,
          }),
          getMeals({
            schoolName: resolvedSchool,
            startDate: dateStr,
            endDate: dateStr,
            allergies: getDefaultAllergies(allergies),
            regionHint: region_hint,
          }),
        ]);

        return textResult({
          date: dateStr,
          school: resolvedSchool,
          grade: resolvedGrade,
          classNum: resolvedClass,
          timetable:
            timetableRes.status === 'fulfilled'
              ? timetableRes.value
              : {
                  error:
                    timetableRes.reason instanceof Error
                      ? timetableRes.reason.message
                      : String(timetableRes.reason),
                },
          academicSchedule:
            scheduleRes.status === 'fulfilled'
              ? scheduleRes.value.events
              : {
                  error:
                    scheduleRes.reason instanceof Error
                      ? scheduleRes.reason.message
                      : String(scheduleRes.reason),
                },
          meals:
            mealRes.status === 'fulfilled'
              ? mealRes.value.meals
              : {
                  error:
                    mealRes.reason instanceof Error
                      ? mealRes.reason.message
                      : String(mealRes.reason),
                },
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'get_timetable_changes',
    {
      description:
        '이번 주 전체 시간표에서 변경(임시 교체)된 수업만 모아 조회합니다.',
      inputSchema: {
        school: z
          .string()
          .optional()
          .describe('학교 이름 또는 컴시간 학교 코드 (생략 시 DEFAULT_SCHOOL 사용)'),
        grade: z
          .number()
          .int()
          .min(1)
          .max(6)
          .optional()
          .describe('학년 (생략 시 DEFAULT_GRADE 사용)'),
        class_num: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('반 번호 (생략 시 DEFAULT_CLASS 사용)'),
        region_hint: z.string().optional().describe('동명이교 구분용 지역명'),
      },
    },
    async ({ school, grade, class_num, region_hint }) => {
      try {
        const result = await getTimetableChanges({
          school: getDefaultSchool(school),
          grade: getDefaultGrade(grade),
          classNum: getDefaultClass(class_num),
          regionHint: region_hint,
        });
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'find_subject_schedule',
    {
      description:
        '이번 주 시간표에서 특정 과목명이나 선생님 이름으로 해당 수업이 있는 요일과 교시를 찾습니다.',
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe('검색할 과목명 또는 교사 이름 (예: 체육, 영어, 홍길동)'),
        school: z
          .string()
          .optional()
          .describe('학교 이름 또는 컴시간 학교 코드 (생략 시 DEFAULT_SCHOOL 사용)'),
        grade: z
          .number()
          .int()
          .min(1)
          .max(6)
          .optional()
          .describe('학년 (생략 시 DEFAULT_GRADE 사용)'),
        class_num: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('반 번호 (생략 시 DEFAULT_CLASS 사용)'),
        region_hint: z.string().optional().describe('동명이교 구분용 지역명'),
      },
    },
    async ({ query, school, grade, class_num, region_hint }) => {
      try {
        const result = await findSubjectSchedule({
          school: getDefaultSchool(school),
          grade: getDefaultGrade(grade),
          classNum: getDefaultClass(class_num),
          query,
          regionHint: region_hint,
        });
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'get_upcoming_events',
    {
      description:
        '앞으로 다가오는 시험(고사), 방학·휴업일 등 학사일정과 D-Day를 조회합니다.',
      inputSchema: {
        school: z
          .string()
          .optional()
          .describe('학교 이름 (생략 시 DEFAULT_SCHOOL 사용)'),
        days_ahead: z
          .number()
          .int()
          .min(1)
          .max(180)
          .optional()
          .describe('오늘부터 조회할 일수 (기본값: 60일, 최대: 180일)'),
        category: z
          .enum(['all', 'exam', 'holiday'])
          .optional()
          .describe('일정 종류 필터 (all: 전체, exam: 시험/고사, holiday: 방학/휴업일)'),
        grade: z
          .number()
          .int()
          .min(1)
          .max(6)
          .optional()
          .describe('특정 학년 대상 일정만 필터링할 때 입력'),
        region_hint: z.string().optional().describe('동명이교 구분용 지역명'),
      },
    },
    async ({ school, days_ahead, category, grade, region_hint }) => {
      try {
        const todayStr = resolveKstDate('today').dateStr;
        const result = await getUpcomingEvents({
          schoolName: getDefaultSchool(school),
          todayStr,
          daysAhead: days_ahead,
          category,
          grade,
          regionHint: region_hint,
        });
        return textResult(result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  return server;
}
