import test from 'node:test';
import assert from 'node:assert/strict';
import { CENTER_LANE_LAYOUT, COURSES, S_COURSE_GEOMETRY, T_COURSE_LAYOUT } from './courseData';
import {
  buildCoachFeedback,
  createCourseRunState,
  findCurbContact,
  HILL_CONFIRM_HOLD_SEC,
  PARK_CONFIRM_HOLD_SEC,
  PASS_SCORE,
  stepCourseEvaluation,
  triggerSuddenHazard,
} from './courseEvaluator';
import { createEmptyRecordsStore, recordRunResult } from './practiceRecords';
import { createInitialVehicleState, setVehicleGear } from './vehiclePhysics';

test('T-course spawn has clean curb clearance with zero initial contact', () => {
  const spawn = COURSES['t-course'].spawn;
  const v = createInitialVehicleState(spawn.x, spawn.z, spawn.yaw);
  const { hit, minClearance, wheelClearances } = findCurbContact(v, 't-course');
  assert.equal(hit, null);
  assert.ok(minClearance > 1.0, `Expected >1m clearance at T-course spawn, got ${minClearance}`);
  assert.equal(wheelClearances.length, 4);
});

test('S-course spawn has clean curb clearance and smooth centerline', () => {
  const spawn = COURSES['s-course'].spawn;
  const v = createInitialVehicleState(spawn.x, spawn.z, spawn.yaw);
  const { hit, minClearance } = findCurbContact(v, 's-course');
  assert.equal(hit, null);
  assert.ok(minClearance > 0.7, `Expected >0.7m clearance at S-course spawn, got ${minClearance}`);
  assert.ok(S_COURSE_GEOMETRY.centerline.length >= 40);
});

test('curb touch deducts 10 points with cooldown protection', () => {
  const run = createCourseRunState('t-course');
  const v = createInitialVehicleState(T_COURSE_LAYOUT.corridorLeftX + 0.77, 8.0, 0);

  const first = stepCourseEvaluation(run, v, 0.05);
  assert.ok(first.events.curbHitSegmentId !== null);
  assert.equal(run.score, 90);
  assert.equal(run.curbHits, 1);

  const second = stepCourseEvaluation(run, v, 0.05);
  assert.equal(second.events.curbHitSegmentId, null);
  assert.equal(run.score, 90);
});

test('T-course parking confirmation flow: inside bay + P gear for 1s -> confirmed -> exit -> pass', () => {
  const run = createCourseRunState('t-course');
  const v = createInitialVehicleState(-12.0, 0.0, Math.PI / 2);
  setVehicleGear(v, 'P');

  let confirmed = false;
  for (let i = 0; i < Math.ceil((PARK_CONFIRM_HOLD_SEC + 0.1) / 0.05); i++) {
    const res = stepCourseEvaluation(run, v, 0.05);
    if (res.events.parkConfirmedNow) confirmed = true;
  }
  assert.equal(confirmed, true);
  assert.equal(run.tConfirmed, true);
  assert.equal(run.tPhase, 'confirmed');

  v.x = T_COURSE_LAYOUT.exitGate.x;
  v.z = T_COURSE_LAYOUT.exitGate.z - 0.5;
  v.yaw = 0;
  setVehicleGear(v, 'D');

  const finishRes = stepCourseEvaluation(run, v, 0.05);
  assert.equal(finishRes.events.courseFinishedNow, true);
  assert.equal(finishRes.events.passed, true);
  assert.equal(run.finished, true);
  assert.equal(run.passed, true);
  assert.ok(run.score >= PASS_SCORE);
});

test('T-course exit without parking confirmation deducts 10 points and fails course', () => {
  const run = createCourseRunState('t-course');
  const v = createInitialVehicleState(T_COURSE_LAYOUT.exitGate.x, T_COURSE_LAYOUT.exitGate.z - 0.5, 0);
  const res = stepCourseEvaluation(run, v, 0.05);
  assert.equal(res.events.courseFinishedNow, true);
  assert.equal(run.passed, false);
  assert.equal(run.score, 90);
});

test('exceeding 20 km/h deducts 5 points', () => {
  const run = createCourseRunState('s-course');
  const spawn = COURSES['s-course'].spawn;
  const v = createInitialVehicleState(spawn.x, spawn.z, spawn.yaw);
  v.speed = 6.5;
  const res = stepCourseEvaluation(run, v, 0.05);
  assert.equal(res.events.speedWarningNow, true);
  assert.equal(run.score, 95);
});

test('mock-exam hill stop holds for 1.2s and confirms without deduction, and sudden hazard resolves with stop + hazard lights', () => {
  const run = createCourseRunState('mock-exam', 'practice');
  const spawn = COURSES['mock-exam'].spawn;
  const v = createInitialVehicleState(spawn.x, spawn.z, spawn.yaw);
  v.turnSignal = 'left';
  v.speed = 2.0;

  // Move past start check zone
  v.z = CENTER_LANE_LAYOUT.startCheckExitZ - 0.2;
  stepCourseEvaluation(run, v, 0.05);
  assert.equal(run.startCheckEvaluated, true);
  assert.equal(run.score, 100);

  // Park in hill stop zone for 1.2s
  v.x = CENTER_LANE_LAYOUT.centerX;
  v.z = 9.5;
  v.speed = 0;
  let hillConfirmed = false;
  for (let i = 0; i < Math.ceil((HILL_CONFIRM_HOLD_SEC + 0.1) / 0.05); i++) {
    const r = stepCourseEvaluation(run, v, 0.05);
    if (r.events.hillConfirmedNow) hillConfirmed = true;
  }
  assert.equal(hillConfirmed, true);
  assert.equal(run.hillConfirmed, true);

  // Trigger sudden hazard, stop and activate hazard lights
  assert.equal(triggerSuddenHazard(run), true);
  v.turnSignal = 'hazard';
  const hazRes = stepCourseEvaluation(run, v, 0.05);
  assert.equal(hazRes.events.hazardResolvedNow, true);
  assert.equal(run.hazardActive, false);
  assert.equal(run.score, 100);
});

test('exam mode immediately disqualifies when score drops below 80', () => {
  const run = createCourseRunState('t-course', 'exam');
  const v = createInitialVehicleState(T_COURSE_LAYOUT.corridorLeftX + 0.77, 8.0, 0);

  // 3 curb hits -> score = 70 < 80 -> immediate disqualification
  stepCourseEvaluation(run, v, 0.05);
  run.elapsedSec += 2.5;
  stepCourseEvaluation(run, v, 0.05);
  run.elapsedSec += 2.5;
  const third = stepCourseEvaluation(run, v, 0.05);

  assert.equal(third.events.courseFinishedNow, true);
  assert.equal(run.finished, true);
  assert.equal(run.passed, false);
  assert.equal(run.score, 70);
});

test('practice records store tracks best score, best time, and coach feedback generates advice', () => {
  let store = createEmptyRecordsStore();
  const res1 = recordRunResult(
    store,
    {
      courseId: 't-course',
      mode: 'practice',
      score: 90,
      passed: true,
      elapsedSec: 42.3,
      curbHits: 1,
    },
    1000
  );
  store = res1.updated;
  assert.equal(res1.isNewBestScore, true);
  assert.equal(res1.isNewBestTime, true);
  assert.equal(store.byCourse['t-course'].passes, 1);
  assert.equal(store.byCourse['t-course'].bestScore, 90);

  const feedback = buildCoachFeedback({
    courseId: 't-course',
    score: 90,
    passed: true,
    curbHits: 1,
    elapsedSec: 42.3,
    tCourseTimerSec: 42.3,
    tConfirmed: true,
    deductions: [{ id: 'd1', timeSec: 12, reason: '검지선(연석) 접촉', points: 10 }],
  });
  assert.ok(feedback.length >= 1);
  assert.ok(feedback[0].includes('검지선'));
});

