import { DayExamSchedule, PeriodSchedule, SubjectItem } from '../types/schedule';

/**
 * Generates a stable selection key for a subject within a day's period schedule.
 */
export function getSubjectSelectionKey(
  period: PeriodSchedule,
  periodIdx: number,
  subject: SubjectItem,
  subjectIdx: number
): string {
  const pKey = (period.id || `${period.period || 'period'}-${periodIdx}`).trim();
  const sKey = (subject.id || `${subject.name || 'subject'}-${subject.time || ''}-${subjectIdx}`).trim();
  return `${pKey}::${sKey}`;
}

/**
 * Stable storage key for a DayExamSchedule.
 */
export function getDaySelectionKey(day?: DayExamSchedule | null): string {
  if (!day) return '';
  return (day.id || day.date || '').trim();
}

/**
 * Checks whether a period represents a non-exam break/lunch/assembly block.
 */
export function isNonExamPeriod(period?: PeriodSchedule | null): boolean {
  if (!period) return true;
  const label = period.period || '';
  return (
    label.includes('휴식') ||
    label.includes('쉬는') ||
    label.includes('점심') ||
    label.includes('중식') ||
    label.includes('조례') ||
    label.includes('조회') ||
    label.includes('종례') ||
    label.includes('청소') ||
    label.includes('채점') ||
    label.includes('입실') ||
    label.includes('귀가')
  );
}

/**
 * Checks whether a subject is a non-exam activity where entry/prep bells are omitted.
 */
export function isNoPrepActivitySubject(subject?: SubjectItem | null): boolean {
  if (!subject) return false;
  return /금속탐지기|조례|종례|복장검사|점심|휴식|등교/.test(subject.name || '');
}

/**
 * Returns deduplicated selectable subjects for a period (deduping identical name + time + duration
 * entries that only differed by grade/class).
 */
export function getUniquePeriodSubjects(
  period: PeriodSchedule,
  periodIdx: number
): Array<{ subject: SubjectItem; subjectIdx: number; key: string }> {
  const seen = new Set<string>();
  const result: Array<{ subject: SubjectItem; subjectIdx: number; key: string }> = [];
  (period.subjects || []).forEach((subject, subjectIdx) => {
    const sig = `${formatSubjectDisplayName(subject).trim()}|${(subject.time || '').replace(/\s+/g, '')}|${subject.duration || 0}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    result.push({
      subject,
      subjectIdx,
      key: getSubjectSelectionKey(period, periodIdx, subject, subjectIdx),
    });
  });
  return result;
}

/**
 * Collects all unique selectable subject keys for a given day schedule.
 */
export function getAllSelectableSubjectKeys(day?: DayExamSchedule | null): string[] {
  if (!day || !Array.isArray(day.schedule)) return [];
  const keys: string[] = [];
  day.schedule.forEach((period, pIdx) => {
    if (isNonExamPeriod(period)) return;
    getUniquePeriodSubjects(period, pIdx).forEach(({ key }) => {
      keys.push(key);
    });
  });
  return keys;
}

/**
 * Filters a stored key array down to keys that still exist in the given day schedule.
 */
export function sanitizeSelectedSubjectKeys(
  day: DayExamSchedule | null | undefined,
  keys?: string[]
): string[] {
  if (!day || !Array.isArray(keys) || keys.length === 0) return [];
  const validSet = new Set(getAllSelectableSubjectKeys(day));
  return keys.filter((k) => validSet.has(k));
}

/**
 * Formats a subject title cleanly with optional subject code without duplicating parentheses.
 */
export function formatSubjectDisplayName(subject: SubjectItem): string {
  if (!subject) return '';
  if (subject.subjectCode && !subject.name.includes('(')) {
    return `${subject.name}(${subject.subjectCode})`;
  }
  return subject.name;
}
