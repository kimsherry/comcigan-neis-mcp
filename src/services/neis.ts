const NEIS_BASE_URL = 'https://open.neis.go.kr/hub';
const SCHOOL_CACHE_TTL_MS = 1000 * 60 * 60; // 1시간
const SCHEDULE_CACHE_TTL_MS = 1000 * 60 * 10; // 10분
const CACHE_MAX_SIZE = 100;

interface CacheEntry<T> {
  value: T;
  fetchedAt: number;
}

const neisSchoolCache = new Map<string, CacheEntry<NeisSchoolInfo[]>>();
const neisScheduleCache = new Map<
  string,
  CacheEntry<Awaited<ReturnType<typeof getAcademicSchedule>>>
>();
const neisMealCache = new Map<
  string,
  CacheEntry<Awaited<ReturnType<typeof getMeals>>>
>();

function setBoundedCache<T>(
  map: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number,
) {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (now - v.fetchedAt >= ttlMs) {
      map.delete(k);
    }
  }
  if (map.size >= CACHE_MAX_SIZE) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }
  map.set(key, { value, fetchedAt: now });
}

export interface NeisSchoolInfo {
  ATPT_OFCDC_SC_CODE: string; // 시도교육청코드
  ATPT_OFCDC_SC_NM: string; // 시도교육청명
  SD_SCHUL_CODE: string; // 표준학교코드
  SCHUL_NM: string; // 학교명
  SCHUL_KND_SC_NM: string; // 학교종류명 (초등학교/중학교/고등학교 등)
  ORG_RDNMA: string; // 도로명주소
}

export interface NeisMealItem {
  MLSV_YMD: string; // 급식일자 (YYYYMMDD)
  MMEAL_SC_NM: string; // 식사명 (조식, 중식, 석식)
  DDISH_NM: string; // 요리명 (<br/> 구분)
  CAL_INFO?: string; // 칼로리 정보
  ORPLC_INFO?: string; // 원산지 정보
  NTR_INFO?: string; // 영양 정보
}

export const NEIS_ALLERGY_MAP: Record<number, string> = {
  1: '난류',
  2: '우유',
  3: '메밀',
  4: '땅콩',
  5: '대두',
  6: '밀',
  7: '고등어',
  8: '게',
  9: '새우',
  10: '돼지고기',
  11: '복숭아',
  12: '토마토',
  13: '아황산류',
  14: '호두',
  15: '닭고기',
  16: '쇠고기',
  17: '오징어',
  18: '조개류(굴, 전복, 홍합 포함)',
  19: '잣',
};

export interface DishInfo {
  name: string;
  allergyCodes: number[];
  allergies: string[];
}

export interface MealEntry {
  date: string;
  mealType: string;
  dishes: DishInfo[];
  avoidDishes?: Array<{
    dish: string;
    matchedAllergies: string[];
  }>;
  calories: string | null;
}
export interface NeisScheduleItem {
  AA_YMD: string; // 학사일자 (YYYYMMDD)
  EVENT_NM: string; // 행사명
  EVENT_CNTNT?: string; // 행사내용
  SBTR_DD_SC_NM?: string; // 수업공제일명 (휴업일, 공휴일 등)
  ONE_GRADE_EVENT_YN?: string;
  TW_GRADE_EVENT_YN?: string;
  THREE_GRADE_EVENT_YN?: string;
  FR_GRADE_EVENT_YN?: string;
  FIV_GRADE_EVENT_YN?: string;
  SIX_GRADE_EVENT_YN?: string;
}

interface NeisApiError {
  RESULT?: {
    CODE: string;
    MESSAGE: string;
  };
}

function getApiKey(): string | undefined {
  return process.env.NEIS_API_KEY?.trim() || undefined;
}

async function fetchNeis<T>(
  endpoint: string,
  params: Record<string, string>,
): Promise<T[]> {
  const url = new URL(`${NEIS_BASE_URL}/${endpoint}`);
  url.searchParams.set('Type', 'json');
  url.searchParams.set('pIndex', '1');
  url.searchParams.set('pSize', '100');

  const apiKey = getApiKey();
  if (apiKey) {
    url.searchParams.set('KEY', apiKey);
  }

  for (const [k, v] of Object.entries(params)) {
    if (v) url.searchParams.set(k, v);
  }

  const res = await fetch(url.toString(), {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`NEIS API HTTP 오류: ${res.status} ${res.statusText}`);
  }

  const data = (await res.json()) as Record<string, unknown> & NeisApiError;

  if (data.RESULT) {
    // INFO-200: 해당하는 데이터가 없습니다.
    if (data.RESULT.CODE === 'INFO-200') {
      return [];
    }
    throw new Error(`NEIS API 오류 (${data.RESULT.CODE}): ${data.RESULT.MESSAGE}`);
  }

  const section = data[endpoint] as
    | Array<{ head?: unknown; row?: T[] }>
    | undefined;
  if (!section || !Array.isArray(section)) {
    return [];
  }

  const rowBlock = section.find((item) => Array.isArray(item.row));
  return rowBlock?.row ?? [];
}

export async function searchNeisSchools(
  schoolName: string,
  regionHint?: string,
): Promise<NeisSchoolInfo[]> {
  const cacheKey = `${schoolName.trim()}:${regionHint?.trim() ?? ''}`;
  const cached = neisSchoolCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < SCHOOL_CACHE_TTL_MS) {
    return cached.value;
  }

  const rows = await fetchNeis<NeisSchoolInfo>('schoolInfo', {
    SCHUL_NM: schoolName,
  });

  let result = rows;
  if (regionHint) {
    const filtered = rows.filter(
      (r) =>
        r.ATPT_OFCDC_SC_NM.includes(regionHint) ||
        r.ORG_RDNMA.includes(regionHint),
    );
    if (filtered.length > 0) result = filtered;
  }

  if (result.length > 0) {
    setBoundedCache(neisSchoolCache, cacheKey, result, SCHOOL_CACHE_TTL_MS);
  }
  return result;
}

export async function getAcademicSchedule(params: {
  schoolName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  grade?: number;
  regionHint?: string;
}): Promise<{
  school: NeisSchoolInfo;
  startDate: string;
  endDate: string;
  events: Array<{
    date: string;
    eventName: string;
    eventContent: string | null;
    dayType: string | null;
    targetGrades: number[];
  }>;
  usingApiKey: boolean;
}> {
  const scheduleCacheKey = `${params.schoolName.trim()}:${params.startDate}:${params.endDate}:${params.regionHint?.trim() ?? ''}`;
  let baseResult = (() => {
    const cached = neisScheduleCache.get(scheduleCacheKey);
    return cached && Date.now() - cached.fetchedAt < SCHEDULE_CACHE_TTL_MS
      ? cached.value
      : null;
  })();

  if (!baseResult) {
    const schools = await searchNeisSchools(
      params.schoolName,
      params.regionHint,
    );
    if (schools.length === 0) {
      throw new Error(
        `NEIS에서 학교를 찾을 수 없습니다: "${params.schoolName}"`,
      );
    }

    const school = schools[0];
    const fromYmd = params.startDate.replace(/-/g, '');
    const toYmd = params.endDate.replace(/-/g, '');

    const rows = await fetchNeis<NeisScheduleItem>('SchoolSchedule', {
      ATPT_OFCDC_SC_CODE: school.ATPT_OFCDC_SC_CODE,
      SD_SCHUL_CODE: school.SD_SCHUL_CODE,
      AA_FROM_YMD: fromYmd,
      AA_TO_YMD: toYmd,
    });

    const mapped = rows.map((r) => {
      const targetGrades: number[] = [];
      if (r.ONE_GRADE_EVENT_YN === 'Y') targetGrades.push(1);
      if (r.TW_GRADE_EVENT_YN === 'Y') targetGrades.push(2);
      if (r.THREE_GRADE_EVENT_YN === 'Y') targetGrades.push(3);
      if (r.FR_GRADE_EVENT_YN === 'Y') targetGrades.push(4);
      if (r.FIV_GRADE_EVENT_YN === 'Y') targetGrades.push(5);
      if (r.SIX_GRADE_EVENT_YN === 'Y') targetGrades.push(6);

      const ymd = r.AA_YMD;
      const formattedDate =
        ymd.length === 8
          ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`
          : ymd;

      return {
        date: formattedDate,
        eventName: r.EVENT_NM,
        eventContent: r.EVENT_CNTNT?.trim() || null,
        dayType: r.SBTR_DD_SC_NM?.trim() || null,
        targetGrades,
      };
    });

    baseResult = {
      school,
      startDate: params.startDate,
      endDate: params.endDate,
      events: mapped,
      usingApiKey: Boolean(getApiKey()),
    };
    setBoundedCache(
      neisScheduleCache,
      scheduleCacheKey,
      baseResult,
      SCHEDULE_CACHE_TTL_MS,
    );
  }

  if (!params.grade) {
    return baseResult;
  }

  return {
    ...baseResult,
    events: baseResult.events.filter(
      (ev) =>
        ev.targetGrades.length === 0 || ev.targetGrades.includes(params.grade!),
    ),
  };
}

export function parseDishWithAllergies(rawDish: string): DishInfo {
  // 예: "참치김치찌개 (5.9.12.16.18)" 또는 "김치찌개 5.9.12."
  const match = rawDish.match(/^(.*?)\s*\(?((?:\d{1,2}\.)*\d{1,2}\.?)\)?\s*$/);
  if (!match) {
    return { name: rawDish.trim(), allergyCodes: [], allergies: [] };
  }

  const name = match[1].trim();
  const codes = match[2]
    .split('.')
    .map((s) => Number(s))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 19);

  const uniqueCodes = Array.from(new Set(codes));
  const allergies = uniqueCodes.map((c) => NEIS_ALLERGY_MAP[c]).filter(Boolean);

  return {
    name: name || rawDish.trim(),
    allergyCodes: uniqueCodes,
    allergies,
  };
}

export function findAvoidDishes(
  dishes: DishInfo[],
  userAllergies: string[],
): Array<{ dish: string; matchedAllergies: string[] }> {
  const normalizedTargets = userAllergies
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  if (normalizedTargets.length === 0) return [];

  const warnings: Array<{ dish: string; matchedAllergies: string[] }> = [];
  for (const dish of dishes) {
    const matched = dish.allergies.filter((allergy) => {
      const lower = allergy.toLowerCase();
      return normalizedTargets.some(
        (t) => lower.includes(t) || t.includes(lower),
      );
    });
    if (matched.length > 0) {
      warnings.push({ dish: dish.name, matchedAllergies: matched });
    }
  }
  return warnings;
}

export async function getMeals(params: {
  schoolName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  mealType?: string; // 조식 | 중식 | 석식
  allergies?: string[];
  regionHint?: string;
}): Promise<{
  school: NeisSchoolInfo;
  startDate: string;
  endDate: string;
  meals: MealEntry[];
  usingApiKey: boolean;
}> {
  const mealCacheKey = `${params.schoolName.trim()}:${params.startDate}:${params.endDate}:${params.regionHint?.trim() ?? ''}`;
  let baseResult = (() => {
    const cached = neisMealCache.get(mealCacheKey);
    return cached && Date.now() - cached.fetchedAt < SCHEDULE_CACHE_TTL_MS
      ? cached.value
      : null;
  })();

  if (!baseResult) {
    const schools = await searchNeisSchools(
      params.schoolName,
      params.regionHint,
    );
    if (schools.length === 0) {
      throw new Error(
        `NEIS에서 학교를 찾을 수 없습니다: "${params.schoolName}"`,
      );
    }

    const school = schools[0];
    const fromYmd = params.startDate.replace(/-/g, '');
    const toYmd = params.endDate.replace(/-/g, '');

    const rows = await fetchNeis<NeisMealItem>('mealServiceDietInfo', {
      ATPT_OFCDC_SC_CODE: school.ATPT_OFCDC_SC_CODE,
      SD_SCHUL_CODE: school.SD_SCHUL_CODE,
      MLSV_FROM_YMD: fromYmd,
      MLSV_TO_YMD: toYmd,
    });

    const meals: MealEntry[] = rows.map((r) => {
      const ymd = r.MLSV_YMD;
      const formattedDate =
        ymd.length === 8
          ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`
          : ymd;
      const dishes = (r.DDISH_NM || '')
        .split(/<br\s*\/?>/i)
        .map((d) => d.trim())
        .filter(Boolean)
        .map(parseDishWithAllergies);

      return {
        date: formattedDate,
        mealType: r.MMEAL_SC_NM,
        dishes,
        calories: r.CAL_INFO?.trim() || null,
      };
    });

    baseResult = {
      school,
      startDate: params.startDate,
      endDate: params.endDate,
      meals,
      usingApiKey: Boolean(getApiKey()),
    };
    setBoundedCache(
      neisMealCache,
      mealCacheKey,
      baseResult,
      SCHEDULE_CACHE_TTL_MS,
    );
  }

  const userAllergies = params.allergies ?? [];
  const filteredMeals = baseResult.meals
    .filter((m) => !params.mealType || m.mealType === params.mealType)
    .map((m) =>
      userAllergies.length > 0
        ? { ...m, avoidDishes: findAvoidDishes(m.dishes, userAllergies) }
        : m,
    );

  return {
    ...baseResult,
    meals: filteredMeals,
  };
}

export type UpcomingEventCategory = 'all' | 'exam' | 'holiday';

export interface UpcomingEvent {
  date: string;
  dDay: number;
  dDayLabel: string;
  eventName: string;
  eventContent: string | null;
  dayType: string | null;
  targetGrades: number[];
}

export function classifyAndCalculateDDay(
  events: Awaited<ReturnType<typeof getAcademicSchedule>>['events'],
  todayStr: string,
  category: UpcomingEventCategory = 'all',
): UpcomingEvent[] {
  const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();

  return events
    .filter((ev) => {
      if (category === 'exam') {
        return /고사|시험|평가|모의/.test(ev.eventName);
      }
      if (category === 'holiday') {
        return (
          ev.dayType === '휴업일' ||
          ev.dayType === '공휴일' ||
          /방학|휴업|공휴일|개교기념/.test(ev.eventName)
        );
      }
      return true;
    })
    .map((ev) => {
      const evMs = new Date(`${ev.date}T00:00:00Z`).getTime();
      const dDay = Math.round((evMs - todayMs) / 86_400_000);
      const dDayLabel =
        dDay === 0 ? 'D-Day' : dDay > 0 ? `D-${dDay}` : `D+${Math.abs(dDay)}`;
      return {
        ...ev,
        dDay,
        dDayLabel,
      };
    })
    .filter((ev) => ev.dDay >= 0)
    .sort((a, b) => a.dDay - b.dDay);
}

export async function getUpcomingEvents(params: {
  schoolName: string;
  todayStr: string;
  daysAhead?: number;
  grade?: number;
  category?: UpcomingEventCategory;
  regionHint?: string;
}) {
  const daysAhead = Math.min(Math.max(params.daysAhead ?? 60, 1), 180);
  const endDateObj = new Date(`${params.todayStr}T00:00:00Z`);
  endDateObj.setUTCDate(endDateObj.getUTCDate() + daysAhead);
  const endDate = endDateObj.toISOString().slice(0, 10);

  const schedule = await getAcademicSchedule({
    schoolName: params.schoolName,
    startDate: params.todayStr,
    endDate,
    grade: params.grade,
    regionHint: params.regionHint,
  });

  const upcoming = classifyAndCalculateDDay(
    schedule.events,
    params.todayStr,
    params.category ?? 'all',
  );

  return {
    school: schedule.school,
    fromDate: params.todayStr,
    toDate: endDate,
    category: params.category ?? 'all',
    totalEvents: upcoming.length,
    events: upcoming,
  };
}
