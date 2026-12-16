import type { CourseId, HudSnapshot, PracticeMode } from './types';

const STORAGE_KEY = 'korea-driving-practice-records-v1';

export interface CourseRecordStats {
  attempts: number;
  passes: number;
  bestScore: number;
  bestTimeSec: number | null;
}

export interface RunHistoryEntry {
  id: string;
  courseId: CourseId;
  mode: PracticeMode;
  score: number;
  passed: boolean;
  elapsedSec: number;
  curbHits: number;
  timestamp: number;
}

export interface PracticeRecordsStore {
  byCourse: Record<CourseId, CourseRecordStats>;
  recentRuns: RunHistoryEntry[];
}

function createEmptyStats(): CourseRecordStats {
  return {
    attempts: 0,
    passes: 0,
    bestScore: 0,
    bestTimeSec: null,
  };
}

export function createEmptyRecordsStore(): PracticeRecordsStore {
  return {
    byCourse: {
      't-course': createEmptyStats(),
      's-course': createEmptyStats(),
      combined: createEmptyStats(),
      'mock-exam': createEmptyStats(),
    },
    recentRuns: [],
  };
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return null;
}

export function loadPracticeRecords(): PracticeRecordsStore {
  const base = createEmptyRecordsStore();
  const storage = getSafeStorage();
  if (!storage) return base;

  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<PracticeRecordsStore>;
    if (parsed.byCourse) {
      (['t-course', 's-course', 'combined', 'mock-exam'] as CourseId[]).forEach((id) => {
        const entry = parsed.byCourse?.[id];
        if (entry && typeof entry.attempts === 'number') {
          base.byCourse[id] = {
            attempts: entry.attempts,
            passes: entry.passes ?? 0,
            bestScore: entry.bestScore ?? 0,
            bestTimeSec: typeof entry.bestTimeSec === 'number' ? entry.bestTimeSec : null,
          };
        }
      });
    }
    if (Array.isArray(parsed.recentRuns)) {
      base.recentRuns = parsed.recentRuns.slice(0, 10);
    }
  } catch {
    // Ignore malformed data
  }
  return base;
}

export function recordRunResult(
  store: PracticeRecordsStore,
  snapshot: Pick<HudSnapshot, 'courseId' | 'mode' | 'score' | 'passed' | 'elapsedSec' | 'curbHits'>,
  now = Date.now()
): { updated: PracticeRecordsStore; isNewBestScore: boolean; isNewBestTime: boolean } {
  const prev = store.byCourse[snapshot.courseId] ?? createEmptyStats();
  const roundedScore = Math.round(snapshot.score);
  const roundedSec = Math.round(snapshot.elapsedSec * 10) / 10;

  const isNewBestScore = roundedScore > prev.bestScore;
  const isNewBestTime =
    snapshot.passed &&
    (prev.bestTimeSec === null || roundedSec < prev.bestTimeSec);

  const nextStats: CourseRecordStats = {
    attempts: prev.attempts + 1,
    passes: prev.passes + (snapshot.passed ? 1 : 0),
    bestScore: Math.max(prev.bestScore, roundedScore),
    bestTimeSec:
      snapshot.passed && (prev.bestTimeSec === null || roundedSec < prev.bestTimeSec)
        ? roundedSec
        : prev.bestTimeSec,
  };

  const entry: RunHistoryEntry = {
    id: `${now}-${Math.random().toString(36).slice(2, 6)}`,
    courseId: snapshot.courseId,
    mode: snapshot.mode,
    score: roundedScore,
    passed: snapshot.passed,
    elapsedSec: roundedSec,
    curbHits: snapshot.curbHits,
    timestamp: now,
  };

  const updated: PracticeRecordsStore = {
    byCourse: {
      ...store.byCourse,
      [snapshot.courseId]: nextStats,
    },
    recentRuns: [entry, ...store.recentRuns].slice(0, 10),
  };

  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore quota errors
    }
  }

  return { updated, isNewBestScore, isNewBestTime };
}
