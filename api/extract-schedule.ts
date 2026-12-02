import { GoogleGenAI, Type } from '@google/genai';

const FIXED_NOTICE = '최선을 다하기! 부정행위 금지! 책상 서랍 비우기! 수정테이프 불가!';
const DEFAULT_BOTTOM_NOTICE = '※ 시험 시작 10분 전까지 입실을 완료하여 주시기 바랍니다 ※';
const MODEL_TIMEOUT_MS = 45_000;

function cleanNoticeText(notice?: string): string {
  if (!notice) return FIXED_NOTICE;
  if (
    notice.includes('다양한 과목 선택') ||
    notice.includes('일률적으로 할 수 없음') ||
    notice.includes('체험학습 불가') ||
    notice.includes('자습 시작 직후 방송 지시') ||
    (notice.length > 50 && /1\.\s*다양한/.test(notice)) ||
    (notice.length > 70 && /1\..*2\./.test(notice))
  ) {
    return FIXED_NOTICE;
  }
  return notice;
}

function resolveApiKey(rawKey?: string): string {
  if (!rawKey) return '';
  const key = rawKey.trim();
  if (key.startsWith('enc_')) {
    try {
      const b64 = key.slice(4);
      const ciphered = decodeURIComponent(atob(b64));
      const SALT = 'AI_EXAM_SCHEDULE_SECURE_2026';
      let result = '';
      for (let i = 0; i < ciphered.length; i++) {
        result += String.fromCharCode(ciphered.charCodeAt(i) ^ SALT.charCodeAt(i % SALT.length));
      }
      return result;
    } catch {
      return key;
    }
  }
  if (key.startsWith('b64_')) {
    try {
      return atob(key.slice(4));
    } catch {
      return key;
    }
  }
  return key;
}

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

// Vercel Serverless Function Handler for POST /api/extract-schedule
export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed. POST is required.' });
  }

  try {
    const { imageBase64, mimeType, extractedText, modelChoice, thinkingLevel, customApiKey } = req.body || {};

    const clientKey = resolveApiKey(customApiKey);
    const apiKey = clientKey || process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return res.status(400).json({
        success: false,
        error: 'Gemini API 키가 설정되어 있지 않습니다. 관리자 설정(⚙️)에서 Gemini API 키를 저장하시거나, Vercel [Settings] -> [Environment Variables]에 GEMINI_API_KEY를 등록해주세요.',
      });
    }

    if (!imageBase64 && !extractedText) {
      return res.status(400).json({ success: false, error: '이미지 또는 PDF 텍스트 데이터가 필요합니다.' });
    }

    const ai = new GoogleGenAI({ apiKey });
    const modelsToTry = buildModelFallbackList(modelChoice);

    const systemInstruction = `
당신은 고등학교 시험 시간표 PDF 및 이미지를 분석하여 프론트엔드 애플리케이션에서 사용할 수 있는 구조화된 JSON 데이터로 변환하는 최고 전문가입니다.

[정밀 분석 지침]
1. 다중 날짜 분리 및 누락 날짜 추론:
  - 여러 날짜가 포함된 경우 각 날짜별로 개별 DayExamSchedule 객체로 분리하십시오.
  - 표에서 특정 날짜 칸이 비어 있더라도 앞뒤 날짜 흐름(예: 12/9와 12/11 사이)을 보고 누락된 날짜(예: "12/10")를 추론해 채우십시오.
  - 문서 상단의 실제 제목(예: "2026학년도 2학기 2차 고사 시간표")을 각 날짜의 fullTitle에 반영하십시오.
2. 학년별 병렬 표 및 복수 과목 분리:
  - 한 표에 1학년과 2학년이 나란히 배치되어 있으면 모든 학년의 과목을 추출하고, targetClass 앞에 반드시 학년을 표기하십시오(예: "1학년 전체", "2학년 1~3반", "2학년 4~8반").
  - 같은 교시에 시험 시간이나 대상 반이 다른 여러 과목·자습이 있으면 각각 개별 객체로 분리하십시오.
3. 시간 오타 보정 및 entryTime 매핑:
  - "1040:~11:20", "11:50~1210:", "08:20~0930:" 같은 콜론 오타나 "9:50" 같은 표기를 모두 "HH:MM ~ HH:MM", "HH:MM" 표준 형식으로 보정하십시오.
  - 시험 과목과 자습입실 표기가 있는 항목만 entryTime을 추출하고, '금속탐지기 검사', '조례', '종례', '복장검사', '점심시간' 등 비시험 단계는 반드시 빈 문자열("")로 두십시오.
4. 과목코드 분리:
  - '경제수학(04)'처럼 괄호 안 번호는 subjectCode로 분리하고, name에는 순수 과목명만 남기십시오.
5. 비시험 시간대 및 모든 교시 포함:
  - 금속탐지기 검사, 자습, 조례, 3교시 이후 일정까지 누락 없이 포함하십시오.
6. 유의사항(notice):
  - 장문 수칙은 넣지 말고 짧은 한 줄 격려/주의 문구만 유지하십시오.
`;

    const isPdf = (mimeType && mimeType.includes('pdf')) || (imageBase64 && imageBase64.includes('application/pdf'));
    const promptText = extractedText
      ? `다음은 PDF 문서에서 추출한 텍스트 데이터입니다:\n\n${extractedText}\n\n위 지침에 따라 모든 날짜(누락 날짜 추론 포함), 모든 학년(targetClass에 학년 표기), 시간 오타 보정을 적용해 정확한 JSON 배열로 변환해 주세요.`
      : isPdf
      ? `이 고등학교 시험 시간표 PDF 문서를 시각적 표 구조와 함께 정밀 분석하여, 모든 날짜와 학년별 교시·과목·시간을 누락 없이 JSON 배열로 추출해 주세요.`
      : `이 고등학교 시험 시간표 이미지를 정밀 분석하여, 모든 날짜와 학년별 교시·과목·시간을 누락 없이 JSON 배열로 추출해 주세요.`;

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
        const response = await withTimeout(
          ai.models.generateContent({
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
                    fullTitle: { type: Type.STRING, description: '문서 제목 및 날짜' },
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
                                entryTime: { type: Type.STRING, description: '입실 시간' },
                                time: { type: Type.STRING, description: '시험 시간' },
                                duration: { type: Type.INTEGER, description: '시험 시간(분)' },
                                targetClass: { type: Type.STRING, description: '학년 및 대상 반' },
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

        const rawText = response.text || '';
        if (!rawText.trim()) {
          throw new Error('모델이 빈 응답을 반환했습니다.');
        }

        const parsed = parseJsonSafely(rawText);
        if (!parsed.length) {
          throw new Error('추출된 시간표 데이터가 비어 있습니다.');
        }

        const parsedData = parsed.map((item: any, idx: number) => {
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

        return res.status(200).json({ success: true, model: modelName, data: parsedData });
      } catch (err: any) {
        const msg = err?.message || String(err);
        console.warn(`[Vercel API] 모델 실패 (${modelName}):`, msg);
        errors.push(`${modelName}: ${msg}`);
      }
    }

    return res.status(502).json({
      success: false,
      error: `모든 Gemini 모델 호출에 실패했습니다. (${errors.join(' | ')})`,
    });
  } catch (error: any) {
    console.error('Extraction Error on Vercel API:', error);
    return res.status(500).json({
      success: false,
      error: error.message || '시간표 문서 분석 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.',
    });
  }
}
