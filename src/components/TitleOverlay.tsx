import React from 'react';
import { COURSE_LIST } from '../sim/courseData';
import type { PracticeRecordsStore } from '../sim/practiceRecords';
import type { CourseId, PracticeMode } from '../sim/types';

interface TitleOverlayProps {
  selectedCourse: CourseId;
  practiceMode: PracticeMode;
  records: PracticeRecordsStore;
  onSelectCourse: (courseId: CourseId) => void;
  onSelectMode: (mode: PracticeMode) => void;
  onStart: () => void;
}

function getCourseTag(id: CourseId): string {
  switch (id) {
    case 't-course':
      return '제한 2분';
    case 's-course':
      return '곡선 주행';
    case 'combined':
      return 'T+S 연속';
    case 'mock-exam':
      return '전항목 모의';
  }
}

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  selectedCourse,
  practiceMode,
  records,
  onSelectCourse,
  onSelectMode,
  onStart,
}) => {
  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-5 md:p-8">
      {/* Asymmetric Left-Third Editorial Lockup over sunlit 3D practice yard */}
      <div className="pointer-events-auto mt-2 max-h-[calc(100vh-88px)] w-full max-w-[470px] overflow-y-auto rounded-xl border border-white/12 bg-[#0e1520]/92 p-5 shadow-2xl">
        {/* Bespoke inline SVG Korean Driving Test Emblem + Title */}
        <div className="flex items-center gap-3.5">
          <svg
            viewBox="0 0 48 48"
            className="h-11 w-11 shrink-0"
            aria-hidden="true"
          >
            <rect x="2" y="2" width="44" height="44" rx="10" fill="#13233b" stroke="#f59e0b" strokeWidth="2.5" />
            <path d="M12 15h24v4.5H26.5V35h-5V19.5H12V15Z" fill="#f8fafc" />
            <path d="M31 24.5c2.8 0 5 1.8 5 4.2 0 2.5-2.1 4.3-5.2 4.3h-1.8v-2.6h1.6c1.5 0 2.4-.7 2.4-1.7 0-1-.9-1.6-2.4-1.6H29v-2.6h2Z" fill="#f59e0b" />
          </svg>
          <div>
            <h1 className="font-display text-2xl font-extrabold leading-tight tracking-tight text-white">
              운전면허 장내기능 연습장
            </h1>
            <p className="mt-0.5 text-xs font-medium text-slate-300">
              경사로 · 신호 · 돌발 · T코스 직각주차 · S코스 시뮬레이터
            </p>
          </div>
        </div>

        {/* Practice vs Exam Mode Switch */}
        <div
          className="mt-4 grid grid-cols-2 gap-1.5 rounded-lg border border-white/10 bg-[#152030] p-1"
          role="radiogroup"
          aria-label="주행 모드 선택"
        >
          <button
            type="button"
            role="radio"
            aria-checked={practiceMode === 'practice'}
            onClick={() => onSelectMode('practice')}
            data-testid="mode-practice-btn"
            className={`rounded-md px-3 py-2 text-left transition-colors ${
              practiceMode === 'practice'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <div className="text-xs font-extrabold">연습 모드</div>
            <div
              className={`text-[10px] font-medium ${
                practiceMode === 'practice' ? 'text-slate-900' : 'text-slate-400'
              }`}
            >
              가이드 · 실시간 코치 · 구간 이동
            </div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={practiceMode === 'exam'}
            onClick={() => onSelectMode('exam')}
            data-testid="mode-exam-btn"
            className={`rounded-md px-3 py-2 text-left transition-colors ${
              practiceMode === 'exam'
                ? 'bg-red-500 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <div className="text-xs font-extrabold">실전 시험 모드</div>
            <div
              className={`text-[10px] font-medium ${
                practiceMode === 'exam' ? 'text-red-100' : 'text-slate-400'
              }`}
            >
              가이드 OFF · 80점 미만 즉시 실격
            </div>
          </button>
        </div>

        {/* Course Selection (4 Courses) */}
        <div className="mt-3.5 space-y-2" role="radiogroup" aria-label="연습 코스 선택">
          {COURSE_LIST.map((course) => {
            const active = selectedCourse === course.id;
            const stats = records.byCourse[course.id];
            return (
              <button
                key={course.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onSelectCourse(course.id)}
                data-testid={`title-course-${course.id}`}
                className={`w-full rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                  active
                    ? 'border-amber-400 bg-amber-500/15 text-white'
                    : 'border-white/10 bg-[#16202e]/85 text-slate-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold whitespace-nowrap">{course.title}</span>
                  <div className="flex items-center gap-2 whitespace-nowrap">
                    {stats && stats.attempts > 0 && (
                      <span className="font-mono-num text-[10px] font-semibold text-emerald-300">
                        최고 {stats.bestScore}점 ({stats.passes}/{stats.attempts}합격)
                      </span>
                    )}
                    <span className="font-mono-num text-[11px] font-semibold text-amber-300">
                      {getCourseTag(course.id)}
                    </span>
                  </div>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                  {course.subtitle}
                </p>
              </button>
            );
          })}
        </div>

        {/* Primary Start CTA */}
        <div className="mt-4">
          <button
            type="button"
            data-start="true"
            onClick={onStart}
            className="w-full rounded-lg bg-amber-500 px-5 py-3 text-base font-extrabold text-slate-950 transition-transform hover:bg-amber-400 active:scale-[0.99] whitespace-nowrap"
          >
            {practiceMode === 'exam' ? '실전 모의검정 시작' : '연습 시작하기'}
          </button>
        </div>

        {/* Concise Rules Summary (unboxed typography) */}
        <div className="mt-3.5 flex items-center justify-between border-t border-white/10 pt-2.5 text-[11px] text-slate-400">
          <span>합격 기준 80점 / 100점</span>
          <span aria-hidden="true">·</span>
          <span>검지선 접촉 -10점</span>
          <span aria-hidden="true">·</span>
          <span>20km/h 제한</span>
        </div>
      </div>

      {/* Bottom Safe Margin: Flat Single-Line Control Hint */}
      <div className="flex justify-center">
        <p className="hud-stroke text-center text-xs font-medium tracking-wide text-slate-100">
          WASD / 방향키 주행 · R/D/P 기어 · Space 주차브레이크 · Z/X 깜빡이 · E 비상등 · L 전조등 · V 시점 · Enter 시작
        </p>
      </div>
    </div>
  );
};
