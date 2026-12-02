import { GoogleGenAI, Type } from '@google/genai';
import { DayExamSchedule } from '../types/schedule';
import { cleanNoticeText, DEFAULT_BOTTOM_NOTICE } from '../data/scheduleData';

export interface ExtractParams {
  apiKey: string;
  imageBase64?: string | null;
  mimeType?: string;
  extractedText?: string;
  modelChoice?: string;
  thinkingLevel?: string;
}

const MODEL_TIMEOUT_MS = 45_000;

function buildModelFallbackList(modelChoice?: string): string[] {
  const raw = (modelChoice || '').trim();
  const req = raw.toLowerCase();
  const isDeprecated = req.includes('1.5') || req.includes('2.0') || req.includes('2.5');
  const list: string[] = [];

  if (raw && req.startsWith('gemini-') && !isDeprecated) {
    list.push(raw);
  }

  if (req.includes('neon') || req.includes('carbon') || req.includes('argon') || req.includes('pro')) {
    list.push(
      'gemini-4-neon',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      'gemini-3.8-flash'
    );
  } else if (req.includes('lite')) {
    list.push(
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      'gemini-3.8-flash'
    );
  } else {
    list.push(
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      'gemini-3.8-flash'
    );
  }

  return Array.from(new Set(list));
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`[Timeout] ${label} 응답이 ${Math.round(ms / 1000)}초를 초과했습니다.`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function normalizeClock(raw?: string): string {
  if (!raw) return '';
  const cleaned = String(raw).replace(/\s+/g, '');
  const colonMatch = cleaned.match(/^(\d{1,2}):(\d{2})$/);
  if (colonMatch) {
    return `${colonMatch[1].padStart(2, '0')}:${colonMatch[2]}`;
  }
  const digits = cleaned.replace(/[^0-9]/g, '');
  if (digits.length === 4) {
    return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
  }
  if (digits.length === 3) {
    return `0${digits.slice(0, 1)}:${digits.slice(1, 3)}`;
  }
  return raw.trim();
}

function normalizeTimeRange(raw?: string): string {
  if (!raw) return '';
  const stripped = String(raw).replace(/\(.*?\)/g, '').trim();
  const parts = stripped.split(/\s*[~\-–—]\s*/).filter(Boolean);
  if (parts.length >= 2) {
    const start = normalizeClock(parts[0]);
    const end = normalizeClock(parts[1]);
    if (start && end) return `${start} ~ ${end}`;
  }
  return normalizeClock(stripped) || raw.trim();
}

function calcDurationMinutes(timeRange: string, fallback?: number): number {
  const match = timeRange.match(/(\d{2}):(\d{2})\s*~\s*(\d{2}):(\d{2})/);
  if (match) {
    const startMin = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
    const endMin = parseInt(match[3], 10) * 60 + parseInt(match[4], 10);
    if (endMin > startMin) return endMin - startMin;
  }
  const num = Number(fallback);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : 50;
}

function normalizeScheduleItems(schedule: any[]): any[] {
  if (!Array.isArray(schedule)) return [];
  return schedule.map((periodBlock: any) => {
    const subjects = Array.isArray(periodBlock?.subjects) ? periodBlock.subjects : [];
    return {
      period: periodBlock?.period || '',
      subjects: subjects.map((subj: any) => {
        const subjName = String(subj?.name || '').trim();
        const skipEntry = /금속탐지기|조례|종례|복장검사|점심|휴식|등교/.test(subjName);
        const normalizedTime = normalizeTimeRange(subj?.time);
        const normalizedEntry = skipEntry ? '' : normalizeClock(subj?.entryTime);
        return {
          ...subj,
          name: subjName,
          subjectCode: String(subj?.subjectCode || '').trim(),
          entryTime: skipEntry ? '' : (normalizedEntry || String(subj?.entryTime || '').trim()),
          time: normalizedTime || String(subj?.time || '').trim(),
          duration: calcDurationMinutes(normalizedTime, subj?.duration),
          targetClass: String(subj?.targetClass || '').trim(),
        };
      }),
    };
  });
}

function parseJsonSafely(rawText: string): any[] {
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('[');
    const end = cleaned.lastIndexOf(']');
    if (start !== -1 && end > start) {
      parsed = JSON.parse(cleaned.slice(start, end + 1));
    } else {
      throw new Error('AI 응답에서 유효한 JSON 배열을 추출할 수 없습니다.');
    }
  }

  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.data)) return parsed.data;
    if (Array.isArray(parsed.days)) return parsed.days;
    if (Array.isArray(parsed.schedule)) return parsed.schedule;
    return [parsed];
  }
  return [];
}

export async function extractScheduleWithClientGemini(params: ExtractParams): Promise<DayExamSchedule[]> {
  const { apiKey, imageBase64, mimeType, extractedText, modelChoice, thinkingLevel } = params;

  if (!apiKey || !apiKey.trim()) {
    throw new Error('Gemini API 키가 입력되지 않았습니다. 관리자 설정에서 API 키를 저장해주세요.');
  }

  if (!imageBase64 && !extractedText) {
    throw new Error('분석할 시간표 이미지나 PDF 문서가 필요합니다.');
  }

  const client = new GoogleGenAI({ apiKey: apiKey.trim() });
  const modelsToTry = buildModelFallbackList(modelChoice);

  const systemInstruction = `
당신은 고등학교 및 대학수학능력시험 시간표 PDF와 이미지를 분석하여 프론트엔드 애플리케이션에서 사용할 수 있는 구조화된 JSON 데이터로 변환하는 최고 전문가입니다.

[교시별 상세 시간표 및 구조 분석 프롬프트 지침]
1. 문서 구조 및 다중 날짜(Multi-Day) 정밀 분석:
  - 업로드된 시간표 문서에 여러 날짜(예: 12/7, 12/8, 12/9, 12/10, 12/11 등)가 포함되어 있는 경우 절대 누락하거나 합치지 말고, 각 날짜별로 개별 DayExamSchedule 객체로 분리하여 배열로 구성하십시오.
  - 표에서 특정 날짜 칸이 비어 있더라도 앞뒤 날짜 흐름(예: 12/9(수)와 12/11(금) 사이)을 보고 누락된 날짜(예: "12/10")를 정확히 추론해 채우십시오.
  - 문서 상단의 실제 제목(예: "2026학년도 2학기 2차 고사 시간표")을 파악해 각 날짜의 fullTitle에 반영하십시오.

2. 학년별 병렬 표 및 복수 과목/시간 분리:
  - 한 표에 1학년과 2학년(또는 3학년)이 좌우로 나란히 배치되어 있으면 모든 학년의 과목을 빠짐없이 추출하되, targetClass 필드에 반드시 학년을 앞에 명시하십시오(예: "1학년 전체", "2학년 1~3반", "2학년 4~8반", "2학년 A206").
  - 같은 교시에 시험 시간(50분/60분)이나 대상 반이 다른 여러 과목 또는 자습이 함께 있으면, 하나의 항목으로 뭉치지 말고 과목별/대상반별 개별 객체로 분리해 subjects 배열에 넣으십시오.

3. 시간 오타 보정 및 소요 시간/입실 시간 계산:
  - 원본 문서에 콜론 위치 오타(예: "1040:~11:20", "11:50~1210:", "08:20~0930:", "1210:~13:10")나 한 자리 시각(예: "9:50")이 있더라도 반드시 표준 형식 "HH:MM ~ HH:MM"(예: "10:40 ~ 11:20")과 "HH:MM"(예: "09:50")으로 보정하십시오.
  - 소요 시간(duration)은 시작/종료 시각 차이를 분 단위 정수로 계산해 입력하십시오.
  - 입실 완료 시간(entryTime)은 시험 과목과 자습입실 표기가 있는 항목에만 기재하십시오. '금속탐지기 검사', '조례', '종례', '복장검사', '점심시간' 등 시험이 아닌 사전 검사·행정 단계는 준비령/입실이 불필요하므로 entryTime을 반드시 빈 문자열("")로 비워 두십시오.

4. 과목명 및 과목코드 분리:
  - 과목명에 괄호로 과목코드(예: '기하(03)', '경제수학(04)')가 포함된 경우 괄호 안의 번호만 'subjectCode'에 넣고, 'name'에는 순수 과목명만 남기십시오. 코드가 없는 자습·금속탐지기 검사 등은 빈 문자열("")로 두십시오.

5. 비시험 시간대(금속탐지기 검사/자습/조례/점심) 포함:
  - '1교시 금속탐지기 검사', '자습', '점심시간' 등 시험 외 시간대도 누락하지 말고 해당 교시의 subjects 배열에 포함하십시오.

6. 불필요한 공지 제거:
  - 장문 수칙은 제외하고 전자칠판 상단 격려 문구 기본값을 유지하십시오.
`;

  const isPdf = (mimeType && mimeType.includes('pdf')) || (imageBase64 && imageBase64.includes('application/pdf'));
  const promptText = extractedText
    ? `다음은 PDF 문서에서 추출한 텍스트 데이터입니다:\n\n${extractedText}\n\n위 지침에 따라 모든 날짜(누락된 날짜 추론 포함), 모든 학년(targetClass에 학년 필수 표기), 시간 오타 보정을 적용해 정확한 JSON 배열로 변환해 주세요.`
    : isPdf
    ? `이 고등학교/수능 시험 시간표 PDF 문서를 시각적 표 구조와 함께 정밀 분석하여, 모든 날짜와 학년별 교시·과목·시간(오타 보정 포함)을 누락 없이 JSON 배열로 생성해 주세요.`
    : `이 고등학교/수능 시험 시간표 이미지를 정밀 분석하여, 모든 날짜와 학년별 교시·과목·시간(오타 보정 포함)을 누락 없이 JSON 배열로 생성해 주세요.`;

  const parts: any[] = [];
  if (extractedText) {
    parts.push({ text: promptText });
  }
  if (imageBase64) {
    const base64Data = imageBase64.replace(/^data:[^;]+;base64,/, '');
    const effectiveMimeType = isPdf ? 'application/pdf' : (mimeType || 'image/jpeg');
    parts.push({ inlineData: { mimeType: effectiveMimeType, data: base64Data } });
    if (!extractedText) {
      parts.push({ text: promptText });
    }
  }

  const errors: string[] = [];

  for (const modelName of modelsToTry) {
    try {
      console.log(`[GeminiClientExtractor] 시도 모델: ${modelName}`);
      const response = await withTimeout(
        client.models.generateContent({
          model: modelName,
          contents: { parts },
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            temperature: thinkingLevel === 'deep' ? 0.0 : 0.1,
            responseSchema: {
              type: Type.ARRAY,
              description: '날짜별 시험 시간표 배열',
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING, description: '시험 날짜 (예: "12/7")' },
                  fullTitle: { type: Type.STRING, description: '문서 제목 및 날짜 (예: "2026학년도 2학기 2차 고사 시간표(12/7)")' },
                  notice: { type: Type.STRING, description: '유의사항' },
                  schedule: {
                    type: Type.ARRAY,
                    description: '교시별 시험 목록',
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        period: { type: Type.STRING, description: '교시명 (예: "1교시")' },
                        subjects: {
                          type: Type.ARRAY,
                          description: '해당 교시 과목 목록',
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              name: { type: Type.STRING, description: '과목명' },
                              subjectCode: { type: Type.STRING, description: '과목코드' },
                              entryTime: { type: Type.STRING, description: '입실 완료 시간 (예: "09:50")' },
                              time: { type: Type.STRING, description: '시험 시작 및 종료 시간 (예: "10:30 ~ 11:20")' },
                              duration: { type: Type.INTEGER, description: '소요 시간 분 (예: 50)' },
                              targetClass: { type: Type.STRING, description: '학년 및 대상 반 (예: "2학년 1~3반")' },
                            },
                            required: ['name', 'subjectCode', 'entryTime', 'time', 'duration', 'targetClass'],
                          },
                        },
                      },
                      required: ['period', 'subjects'],
                    },
                  },
                },
                required: ['date', 'notice', 'schedule'],
              },
            },
          },
        }),
        MODEL_TIMEOUT_MS,
        modelName
      );

      const raw = response.text || '';
      if (!raw.trim()) {
        throw new Error('모델이 빈 응답을 반환했습니다.');
      }

      const parsed = parseJsonSafely(raw);
      if (!parsed.length) {
        throw new Error('추출된 시간표 데이터가 비어 있습니다.');
      }

      const result: DayExamSchedule[] = parsed.map((item: any, idx: number) => {
        const safeDate = String(item.date || `Day-${idx + 1}`).trim();
        return {
          id: item.id || `day-parsed-${Date.now()}-${idx}`,
          date: safeDate,
          fullTitle: item.fullTitle || `2026학년도 2학기 고사 시간표(${safeDate})`,
          notice: cleanNoticeText(item.notice),
          bottomNotice: item.bottomNotice || DEFAULT_BOTTOM_NOTICE,
          schedule: normalizeScheduleItems(item.schedule || []),
        };
      });

      console.log(`[GeminiClientExtractor] 파싱 성공 (${modelName}): ${result.length}일치`);
      return result;
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.warn(`[GeminiClientExtractor] 모델 실패 (${modelName}):`, msg);
      errors.push(`${modelName}: ${msg}`);
    }
  }

  throw new Error(`모든 Gemini 모델 호출에 실패했습니다. (${errors.join(' | ')})`);
}
