import React, { useState, useEffect, useMemo } from 'react';
import {
  School,
  Monitor,
  Link as LinkIcon,
  Building2,
  Wand2,
  Sparkles,
  Cloud,
  RefreshCw,
  CheckCircle2,
  Calendar,
  BookOpen,
  Check,
  Clock,
  X,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  AlertCircle,
} from 'lucide-react';
import { generateSchoolSlug, cleanSlug, convertKoreanQwertyToEnglish, hasHangul } from '../utils/slugUtils';
import { listCloudSchools, fetchSchoolScheduleFromCloud } from '../services/firebase';
import { ScheduleData, DayExamSchedule } from '../types/schedule';
import { regularScheduleData, isRegularSchedule, cleanScheduleData } from '../data/scheduleData';
import { getTodayActiveTabId, isTodayScheduleDay } from '../utils/dateUtils';
import {
  getSubjectSelectionKey,
  getDaySelectionKey,
  getAllSelectableSubjectKeys,
  getUniquePeriodSubjects,
  sanitizeSelectedSubjectKeys,
  isNonExamPeriod,
  isNoPrepActivitySubject,
  formatSubjectDisplayName,
} from '../utils/subjectSelection';

export interface InitialSetupSavePayload {
  schoolName: string;
  schoolSlug: string;
  selectedDayId?: string;
  selectedSubjectKeys?: string[];
  cloudScheduleData?: ScheduleData | null;
}

interface InitialClassSetupModalProps {
  isOpen: boolean;
  onSave: (payload: InitialSetupSavePayload) => void;
  onClose?: () => void;
  initialSchoolName?: string;
  initialSchoolSlug?: string;
  examMode?: 'regular' | 'mock';
  scheduleData?: ScheduleData;
  initialDayId?: string;
  initialSelectedSubjectsByDay?: Record<string, string[]>;
}

export const InitialClassSetupModal: React.FC<InitialClassSetupModalProps> = ({
  isOpen,
  onSave,
  onClose,
  initialSchoolName = '사직여자고등학교',
  initialSchoolSlug = 'sajik-girls-high',
  examMode = 'regular',
  scheduleData = [],
  initialDayId,
  initialSelectedSubjectsByDay = {},
}) => {
  const [schoolName, setSchoolName] = useState<string>(initialSchoolName || '사직여자고등학교');
  const [schoolSlug, setSchoolSlug] = useState<string>(initialSchoolSlug || 'sajik-girls-high');
  const [cloudSchools, setCloudSchools] = useState<Array<{ slug: string; name: string; updatedAt?: string }>>([]);
  const [isConnectingCloud, setIsConnectingCloud] = useState<boolean>(false);
  const [cloudConnectMessage, setCloudConnectMessage] = useState<{ type: 'success' | 'info'; text: string } | null>(null);
  const [isSchoolSettingsOpen, setIsSchoolSettingsOpen] = useState<boolean>(examMode === 'mock');

  const [fetchedCloudSchedule, setFetchedCloudSchedule] = useState<ScheduleData | null>(null);
  const [selectedDayId, setSelectedDayId] = useState<string>('');
  const [selectedKeysByDay, setSelectedKeysByDay] = useState<Record<string, string[]>>({});
  const [validationError, setValidationError] = useState<string | null>(null);

  const effectiveSchedulePool: ScheduleData = useMemo(() => {
    const source = fetchedCloudSchedule && fetchedCloudSchedule.length > 0 ? fetchedCloudSchedule : scheduleData;
    const regDays = (Array.isArray(source) ? source : []).filter((d) => isRegularSchedule(d));
    return regDays.length > 0 ? regDays : regularScheduleData;
  }, [fetchedCloudSchedule, scheduleData]);

  const activeDay: DayExamSchedule = useMemo(() => {
    return (
      effectiveSchedulePool.find((d) => getDaySelectionKey(d) === selectedDayId || d.date === selectedDayId) ||
      effectiveSchedulePool.find((d) => isTodayScheduleDay(d)) ||
      effectiveSchedulePool[0] ||
      regularScheduleData[0]
    );
  }, [effectiveSchedulePool, selectedDayId]);

  const activeDayKey = getDaySelectionKey(activeDay);

  const currentSelectedKeys = useMemo(() => {
    return sanitizeSelectedSubjectKeys(
      activeDay,
      selectedKeysByDay[activeDayKey] || selectedKeysByDay[activeDay.date] || []
    );
  }, [activeDay, activeDayKey, selectedKeysByDay]);

  const currentSelectedKeySet = useMemo(() => new Set(currentSelectedKeys), [currentSelectedKeys]);

  const selectablePeriods = useMemo(() => {
    return (activeDay?.schedule || [])
      .map((period, pIdx) => ({ period, pIdx }))
      .filter(({ period }) => !isNonExamPeriod(period) && Array.isArray(period.subjects) && period.subjects.length > 0);
  }, [activeDay]);

  useEffect(() => {
    if (!isOpen) return;

    setSchoolName(initialSchoolName || '사직여자고등학교');
    setSchoolSlug(initialSchoolSlug || 'sajik-girls-high');
    setCloudConnectMessage(null);
    setFetchedCloudSchedule(null);
    setValidationError(null);
    setIsSchoolSettingsOpen(examMode === 'mock');

    const regDays = (Array.isArray(scheduleData) ? scheduleData : []).filter((d) => isRegularSchedule(d));
    const pool = regDays.length > 0 ? regDays : regularScheduleData;
    const matchedInitialDay = initialDayId
      ? pool.find((d) => d.id === initialDayId || d.date === initialDayId)
      : undefined;
    const defaultDayId = matchedInitialDay ? getDaySelectionKey(matchedInitialDay) : getTodayActiveTabId(pool);
    setSelectedDayId(defaultDayId);

    const copiedMap: Record<string, string[]> = {};
    Object.entries(initialSelectedSubjectsByDay || {}).forEach(([dk, keys]) => {
      if (Array.isArray(keys) && keys.length > 0) {
        copiedMap[dk] = [...keys];
      }
    });
    setSelectedKeysByDay(copiedMap);

    listCloudSchools().then((list) => {
      setCloudSchools(list);
      const cleanCurrent = (initialSchoolName || '사직여자고등학교').replace(/\s+/g, '');
      const matched = list.find(
        (item) =>
          item.name.replace(/\s+/g, '') === cleanCurrent ||
          (cleanCurrent.includes('사직') && (item.name.includes('사직') || item.slug.includes('sajik')))
      );
      if (matched) {
        setSchoolSlug(matched.slug);
      }
    });
  }, [isOpen, initialSchoolName, initialSchoolSlug, examMode]);

  if (!isOpen) return null;

  const applyCloudScheduleToModal = (rawCloudData: ScheduleData, resolvedSlug: string) => {
    const cleaned = cleanScheduleData(rawCloudData);
    setFetchedCloudSchedule(cleaned);
    const regDays = cleaned.filter((d) => isRegularSchedule(d));
    if (regDays.length > 0) {
      const nextDayId = getTodayActiveTabId(regDays);
      setSelectedDayId(nextDayId);
      try {
        const savedStr = localStorage.getItem(`selected_day_subjects_${resolvedSlug}`);
        const savedMap: Record<string, string[]> = savedStr ? JSON.parse(savedStr) : {};
        const sanitizedMap: Record<string, string[]> = {};
        regDays.forEach((day) => {
          const dk = getDaySelectionKey(day);
          const rawKeys = savedMap[dk] || savedMap[day.date] || [];
          if (rawKeys.length > 0) {
            sanitizedMap[dk] = sanitizeSelectedSubjectKeys(day, rawKeys);
          }
        });
        setSelectedKeysByDay(sanitizedMap);
      } catch {
        setSelectedKeysByDay({});
      }
    }
  };

  const handleSchoolNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setSchoolName(val);
    setCloudConnectMessage(null);
    if (val.trim()) {
      const cleanTyped = val.replace(/\s+/g, '');
      const matchedCloud = cloudSchools.find(
        (s) =>
          s.name.replace(/\s+/g, '') === cleanTyped ||
          (cleanTyped.includes('사직') && (s.name.includes('사직') || s.slug.includes('sajik')))
      );
      if (matchedCloud) {
        setSchoolSlug(matchedCloud.slug);
        setCloudConnectMessage({
          type: 'success',
          text: `클라우드에 저장된 '${matchedCloud.name}' 데이터(${matchedCloud.slug})와 자동 연결됩니다.`,
        });
      } else {
        setSchoolSlug(generateSchoolSlug(val));
      }
    }
  };

  const handleConnectCloudData = async (overrideName?: string, overrideSlug?: string) => {
    const targetName = (overrideName ?? schoolName).trim() || '사직여자고등학교';
    const targetSlug = cleanSlug(overrideSlug ?? schoolSlug, true) || generateSchoolSlug(targetName);
    setIsConnectingCloud(true);
    setCloudConnectMessage(null);
    try {
      const res = await fetchSchoolScheduleFromCloud(targetSlug, targetName);
      if (res.scheduleData && res.scheduleData.length > 0) {
        const finalName = res.schoolName || targetName;
        const finalSlug = res.resolvedSlug || targetSlug;
        setSchoolName(finalName);
        setSchoolSlug(finalSlug);
        applyCloudScheduleToModal(res.scheduleData, finalSlug);
        setCloudConnectMessage({
          type: 'success',
          text: `연결 성공! Firebase에서 '${finalName}' 시간표(${res.scheduleData.length}일치)를 불러왔습니다.`,
        });
      } else {
        setCloudConnectMessage({
          type: 'info',
          text: `클라우드 확인 완료: '${targetName}'(${targetSlug}) 주소로 즉시 연동됩니다.`,
        });
      }
    } catch {
      setCloudConnectMessage({
        type: 'info',
        text: '클라우드 조회 중 일시적 오류가 발생했으나 시작 시 자동 동기화됩니다.',
      });
    } finally {
      setIsConnectingCloud(false);
    }
  };

  const handleAutoSlug = () => {
    if (schoolName.trim()) {
      setSchoolSlug(generateSchoolSlug(schoolName));
    } else {
      setSchoolSlug('sajik-girls-high');
    }
  };

  const handleSlugConvertEnglish = () => {
    if (!schoolSlug.trim()) return;
    if (/^[ㄱ-ㅎㅏ-ㅣ\s_-]+$/.test(schoolSlug)) {
      setSchoolSlug(convertKoreanQwertyToEnglish(schoolSlug));
    } else if (hasHangul(schoolSlug)) {
      setSchoolSlug(generateSchoolSlug(schoolSlug));
    } else {
      setSchoolSlug(cleanSlug(schoolSlug));
    }
  };

  const handleToggleSubjectKey = (key: string) => {
    setValidationError(null);
    setSelectedKeysByDay((prev) => {
      const prevKeys = sanitizeSelectedSubjectKeys(activeDay, prev[activeDayKey] || []);
      const exists = prevKeys.includes(key);
      const nextKeys = exists ? prevKeys.filter((k) => k !== key) : [...prevKeys, key];
      return {
        ...prev,
        [activeDayKey]: nextKeys,
      };
    });
  };

  const handleClearPeriod = (periodIdx: number) => {
    setValidationError(null);
    const period = activeDay.schedule[periodIdx];
    if (!period) return;
    const periodKeys = new Set(
      (period.subjects || []).map((sub, sIdx) => getSubjectSelectionKey(period, periodIdx, sub, sIdx))
    );
    setSelectedKeysByDay((prev) => {
      const prevKeys = sanitizeSelectedSubjectKeys(activeDay, prev[activeDayKey] || []);
      return {
        ...prev,
        [activeDayKey]: prevKeys.filter((k) => !periodKeys.has(k)),
      };
    });
  };

  const handleSelectAllDaySubjects = () => {
    setValidationError(null);
    const allKeys = getAllSelectableSubjectKeys(activeDay);
    setSelectedKeysByDay((prev) => ({
      ...prev,
      [activeDayKey]: allKeys,
    }));
  };

  const handleClearAllDaySubjects = () => {
    setValidationError(null);
    setSelectedKeysByDay((prev) => ({
      ...prev,
      [activeDayKey]: [],
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalSchoolName = schoolName.trim() || '사직여자고등학교';
    let finalSchoolSlug = cleanSlug(schoolSlug, true);
    if (!finalSchoolSlug) {
      finalSchoolSlug = generateSchoolSlug(finalSchoolName);
    }

    if (examMode === 'regular') {
      if (currentSelectedKeys.length === 0) {
        setValidationError('이 고사실에서 진행할 당일 과목을 1개 이상 선택해 주세요.');
        return;
      }
      onSave({
        schoolName: finalSchoolName,
        schoolSlug: finalSchoolSlug,
        selectedDayId: activeDayKey,
        selectedSubjectKeys: currentSelectedKeys,
        cloudScheduleData: fetchedCloudSchedule,
      });
      return;
    }

    onSave({
      schoolName: finalSchoolName,
      schoolSlug: finalSchoolSlug,
      cloudScheduleData: fetchedCloudSchedule,
    });
  };

  const isRegularMode = examMode === 'regular';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-sm animate-fadeIn">
      <div
        className={`bg-slate-900 border border-emerald-500/40 rounded-3xl w-full ${
          isRegularMode ? 'max-w-3xl' : 'max-w-md'
        } max-h-[92vh] flex flex-col shadow-2xl text-white overflow-hidden`}
      >
        {/* Header */}
        <div className="px-5 sm:px-7 pt-5 pb-4 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-slate-950/50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 bg-emerald-500/20 border border-emerald-500/40 rounded-2xl text-emerald-400 flex items-center justify-center shadow-lg shrink-0">
              {isRegularMode ? <BookOpen className="w-6 h-6" /> : <School className="w-6 h-6" />}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-black text-white truncate">
                {isRegularMode ? '당일 시험 과목 선택' : '학교 연동 및 모의고사 시작'}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {isRegularMode
                  ? '유동 고사장에 맞춰 오늘 이 교실에서 치르는 과목을 교시별로 선택해 주세요.'
                  : '학교명 연결 확인 후 전국연합학력평가 타종 전자칠판을 시작합니다.'}
              </p>
            </div>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer shrink-0"
              title="닫기"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-4 space-y-4">
            {/* Compact School Connection Bar */}
            <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Building2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-xs font-bold text-slate-400">연동 학교:</span>
                  <span className="text-sm font-black text-white truncate">{schoolName || '사직여자고등학교'}</span>
                  <span className="hidden sm:inline text-[11px] font-mono text-emerald-400/90 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded-md">
                    {schoolSlug}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleConnectCloudData()}
                    disabled={isConnectingCloud}
                    className="text-[11px] font-black text-blue-300 hover:text-white bg-blue-500/20 hover:bg-blue-500/30 border border-blue-400/40 px-2.5 py-1 rounded-lg flex items-center gap-1 transition cursor-pointer"
                    title="Firebase에서 최신 시간표 다시 불러오기"
                  >
                    {isConnectingCloud ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Cloud className="w-3 h-3" />
                    )}
                    <span>시간표 동기화</span>
                  </button>

                  {isRegularMode && (
                    <button
                      type="button"
                      onClick={() => setIsSchoolSettingsOpen((prev) => !prev)}
                      className="text-[11px] font-bold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1 rounded-lg flex items-center gap-1 transition cursor-pointer"
                    >
                      <span>학교 변경</span>
                      {isSchoolSettingsOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                  )}
                </div>
              </div>

              {cloudConnectMessage && (
                <div
                  className={`p-2.5 rounded-xl text-xs font-bold flex items-center gap-2 border ${
                    cloudConnectMessage.type === 'success'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-blue-500/15 text-blue-300 border-blue-500/40'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{cloudConnectMessage.text}</span>
                </div>
              )}

              {isSchoolSettingsOpen && (
                <div className="pt-2 border-t border-slate-800 space-y-3">
                  {/* School Name Input */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>학교명 (입력 시 Firebase 데이터 자동 매칭)</span>
                    </label>
                    <input
                      type="text"
                      value={schoolName}
                      onChange={handleSchoolNameChange}
                      placeholder="학교 이름을 입력하세요 (예: 사직여자고등학교)"
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-white font-bold text-sm focus:outline-none focus:border-emerald-500 transition"
                      required
                    />

                    {/* Quick select buttons */}
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      <span className="text-[11px] text-slate-400 font-bold">빠른 선택:</span>
                      <button
                        type="button"
                        onClick={() => {
                          const matched = cloudSchools.find((s) => s.name.includes('사직') || s.slug.includes('sajik'));
                          const targetSlug = matched ? matched.slug : 'sajik-girls-high';
                          setSchoolName('사직여자고등학교');
                          setSchoolSlug(targetSlug);
                          handleConnectCloudData('사직여자고등학교', targetSlug);
                        }}
                        className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-lg border transition cursor-pointer ${
                          schoolName.includes('사직')
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                            : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                        }`}
                      >
                        🏫 사직여자고등학교
                      </button>
                      {cloudSchools
                        .filter((s) => !s.name.includes('사직') && s.name !== '한국고등학교')
                        .slice(0, 3)
                        .map((cs) => (
                          <button
                            key={cs.slug}
                            type="button"
                            onClick={() => {
                              setSchoolName(cs.name);
                              setSchoolSlug(cs.slug);
                              handleConnectCloudData(cs.name, cs.slug);
                            }}
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-lg border transition cursor-pointer ${
                              schoolSlug === cs.slug
                                ? 'bg-blue-500/20 text-blue-300 border-blue-400/50'
                                : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                            }`}
                          >
                            ☁️ {cs.name}
                          </button>
                        ))}
                    </div>
                  </div>

                  {/* School Slug */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                        <LinkIcon className="w-3.5 h-3.5 text-emerald-400" />
                        <span>고유 접속 영문 주소 (슬러그)</span>
                      </label>
                      <div className="flex items-center gap-2">
                        {hasHangul(schoolSlug) && (
                          <button
                            type="button"
                            onClick={handleSlugConvertEnglish}
                            className="text-[11px] font-bold text-amber-400 hover:text-amber-300 flex items-center gap-0.5 cursor-pointer bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/30 transition"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>영문으로 변환</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleAutoSlug}
                          className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 flex items-center gap-1 cursor-pointer bg-emerald-500/10 px-2 py-0.5 rounded-md border border-emerald-500/30 transition"
                        >
                          <Wand2 className="w-3 h-3" />
                          <span>자동생성</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center bg-slate-900 border border-slate-700 focus-within:border-emerald-500 rounded-xl px-3 py-2 text-xs text-slate-400 transition">
                      <span className="text-emerald-400 font-mono shrink-0 select-none">#school:</span>
                      <input
                        type="text"
                        value={schoolSlug}
                        onChange={(e) => setSchoolSlug(e.target.value.replace(/\s+/g, '-'))}
                        onBlur={() => {
                          if (schoolSlug.trim()) {
                            if (/^[ㄱ-ㅎㅏ-ㅣ\s_-]+$/.test(schoolSlug)) {
                              setSchoolSlug(convertKoreanQwertyToEnglish(schoolSlug));
                            } else if (hasHangul(schoolSlug)) {
                              setSchoolSlug(generateSchoolSlug(schoolSlug));
                            } else {
                              setSchoolSlug(cleanSlug(schoolSlug, false));
                            }
                          }
                        }}
                        placeholder="sajik-girls-high"
                        className="w-full bg-transparent text-white font-mono font-bold px-1.5 focus:outline-none"
                        required
                      />
                      <span className="text-slate-500 font-mono text-[11px] shrink-0 select-none">:classroom</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Regular Exam: Day Selector + Period-by-Period Subject Picker */}
            {isRegularMode ? (
              <div className="space-y-4">
                {/* Exam Day Tabs */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="text-xs font-black text-slate-200 flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-yellow-400" />
                      <span>시험 날짜 선택</span>
                    </label>
                    <span className="text-[11px] text-slate-400">
                      오늘 날짜에 해당하는 시간표가 자동으로 선택됩니다
                    </span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {effectiveSchedulePool.map((day) => {
                      const dKey = getDaySelectionKey(day);
                      const isSelectedDay = dKey === activeDayKey;
                      const isToday = isTodayScheduleDay(day);
                      const daySavedCount = sanitizeSelectedSubjectKeys(day, selectedKeysByDay[dKey] || []).length;
                      return (
                        <button
                          key={dKey}
                          type="button"
                          onClick={() => {
                            setSelectedDayId(dKey);
                            setValidationError(null);
                          }}
                          className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black border transition cursor-pointer flex items-center gap-1.5 ${
                            isSelectedDay
                              ? 'bg-emerald-500 text-slate-950 border-emerald-300 shadow-md ring-2 ring-emerald-500/30'
                              : 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700'
                          }`}
                        >
                          <span>{day.date}</span>
                          {isToday && (
                            <span
                              className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                                isSelectedDay ? 'bg-slate-950 text-yellow-300' : 'bg-yellow-400/20 text-yellow-300'
                              }`}
                            >
                              오늘
                            </span>
                          )}
                          {daySavedCount > 0 && (
                            <span
                              className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                                isSelectedDay ? 'bg-slate-950/20 text-slate-950' : 'bg-emerald-500/20 text-emerald-300'
                              }`}
                            >
                              {daySavedCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Period-by-Period Subject Selection Header */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="text-xs sm:text-sm font-black text-white">
                        교시별 과목 선택 ({activeDay.date})
                      </span>
                      <span
                        className={`text-[11px] font-black px-2.5 py-0.5 rounded-full border ${
                          currentSelectedKeys.length > 0
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-slate-800 text-slate-400 border-slate-700'
                        }`}
                      >
                        {currentSelectedKeys.length}개 선택됨
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSelectAllDaySubjects}
                        className="text-[11px] font-black px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 transition cursor-pointer"
                      >
                        전체 선택
                      </button>
                      <button
                        type="button"
                        onClick={handleClearAllDaySubjects}
                        className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition cursor-pointer flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>전체 해제</span>
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-slate-400 leading-relaxed">
                    각 교시별로 이 고사실에서 진행할 과목을 클릭해 선택하세요. 교시당 여러 과목을 선택할 수 있으며,{' '}
                    <strong className="text-slate-200">시험이 없는 교시는 선택 해제 상태로 두면 시간표에서 제외</strong>됩니다.
                  </p>

                  {validationError && (
                    <div className="bg-rose-500/15 border border-rose-500/50 text-rose-200 rounded-xl px-3.5 py-2.5 text-xs font-bold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>{validationError}</span>
                    </div>
                  )}

                  {/* Periods List */}
                  <div className="space-y-3">
                    {selectablePeriods.map(({ period, pIdx }) => {
                      const uniqueSubjects = getUniquePeriodSubjects(period, pIdx);
                      const periodKeys = uniqueSubjects.map((item) => item.key);
                      const selectedInPeriodCount = periodKeys.filter((k) => currentSelectedKeySet.has(k)).length;

                      return (
                        <div
                          key={period.id || `${period.period}-${pIdx}`}
                          className={`rounded-2xl border p-3.5 transition-colors ${
                            selectedInPeriodCount > 0
                              ? 'bg-slate-950/90 border-emerald-500/40'
                              : 'bg-slate-950/50 border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-2.5">
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-xs font-black px-2.5 py-1 rounded-lg ${
                                  selectedInPeriodCount > 0
                                    ? 'bg-rose-600 text-white shadow-xs'
                                    : 'bg-slate-800 text-slate-300'
                                }`}
                              >
                                {period.period}
                              </span>
                              <span
                                className={`text-xs font-bold ${
                                  selectedInPeriodCount > 0 ? 'text-emerald-300' : 'text-slate-500'
                                }`}
                              >
                                {selectedInPeriodCount > 0
                                  ? `${selectedInPeriodCount}개 과목 선택됨`
                                  : '미선택 (해당 교시 시험 없음)'}
                              </span>
                            </div>

                            {selectedInPeriodCount > 0 && (
                              <button
                                type="button"
                                onClick={() => handleClearPeriod(pIdx)}
                                className="text-[11px] font-bold text-slate-400 hover:text-rose-300 px-2 py-0.5 rounded-md hover:bg-slate-800 transition cursor-pointer"
                              >
                                교시 해제
                              </button>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {uniqueSubjects.map(({ subject: sub, key }) => {
                              const isSelected = currentSelectedKeySet.has(key);
                              const displayName = formatSubjectDisplayName(sub);
                              const hideEntryTime = isNoPrepActivitySubject(sub);

                              return (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() => handleToggleSubjectKey(key)}
                                  className={`text-left p-3 rounded-xl border-2 transition-all cursor-pointer flex items-center gap-3 ${
                                    isSelected
                                      ? 'bg-emerald-500/15 border-emerald-400 text-white shadow-md ring-1 ring-emerald-400/40'
                                      : 'bg-slate-900/90 hover:bg-slate-800/90 border-slate-700/80 hover:border-slate-500 text-slate-200'
                                  }`}
                                >
                                  <div
                                    className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition ${
                                      isSelected
                                        ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                                        : 'bg-slate-950 border-slate-600 text-transparent'
                                    }`}
                                  >
                                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                                  </div>

                                  <div className="min-w-0 flex-1">
                                    <div className="font-black text-sm sm:text-base text-white truncate">
                                      {displayName}
                                    </div>
                                    <div className="flex items-center gap-2 text-[11px] text-slate-300 font-mono mt-0.5 flex-wrap">
                                      {sub.entryTime && !hideEntryTime && (
                                        <span className="text-indigo-300 font-bold">
                                          입실 {sub.entryTime.replace('입실', '').trim()}
                                        </span>
                                      )}
                                      <span className="flex items-center gap-1 text-slate-300">
                                        <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                                        <span>{sub.time}</span>
                                        {sub.duration ? (
                                          <span className="text-amber-300 font-bold">({sub.duration}분)</span>
                                        ) : null}
                                      </span>
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-purple-950/30 border border-purple-500/30 rounded-2xl p-4 text-xs text-purple-200 leading-relaxed">
                전국연합학력평가(모의고사) 모드는 1~4교시 공통 타종 시간표로 실행됩니다. 학교 연동 확인 후 바로 전자칠판을 시작하세요.
              </div>
            )}
          </div>

          {/* Sticky Footer */}
          <div className="px-5 sm:px-7 py-4 border-t border-slate-800 bg-slate-950/70 shrink-0 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="text-[11px] text-slate-400 text-center sm:text-left">
              {isRegularMode
                ? '※ 전자칠판 화면에서도 언제든 당일 과목을 다시 변경할 수 있습니다.'
                : '※ 시작하면 파이어베이스에 저장된 시간표·학급 총원이 즉시 동기화됩니다.'}
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs sm:text-sm transition cursor-pointer shrink-0"
                >
                  취소
                </button>
              )}
              <button
                type="submit"
                className="flex-1 sm:flex-initial bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black py-3 px-6 rounded-xl shadow-lg hover:shadow-emerald-500/25 transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer text-sm whitespace-nowrap"
              >
                <Monitor className="w-4 h-4" />
                <span>
                  {isRegularMode
                    ? currentSelectedKeys.length > 0
                      ? `선택한 ${currentSelectedKeys.length}개 과목으로 시작하기`
                      : '당일 과목 선택 후 시작하기'
                    : '파이어베이스 연동 및 전자칠판 시작하기'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
