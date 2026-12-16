import {
  CENTER_LANE_LAYOUT,
  COURSES,
  CURB_SEGMENTS,
  S_COURSE_GEOMETRY,
  T_COURSE_LAYOUT,
} from './courseData';
import type {
  CourseId,
  CourseRunState,
  CurbSegment,
  HudSnapshot,
  PracticeMode,
  RectZone,
  TrafficSignalColor,
  Vec2,
  VehicleState,
} from './types';
import { getWheelPositions, VEHICLE_SPEC } from './vehiclePhysics';

export const PASS_SCORE = 80;
export const T_COURSE_LIMIT_SEC = 120;
export const PARK_CONFIRM_HOLD_SEC = 1.0;
export const HILL_CONFIRM_HOLD_SEC = 1.2;
export const HILL_MAX_ROLLBACK_M = 0.6;
export const HAZARD_RESPONSE_SEC = 3.2;
export const CURB_HIT_COOLDOWN_SEC = 2.0;
export const SPEED_HIT_COOLDOWN_SEC = 3.0;
export const WHEEL_SENSOR_RADIUS = 0.16;

export interface EvalEvents {
  curbHitSegmentId: string | null;
  parkConfirmedNow: boolean;
  hillConfirmedNow: boolean;
  hazardTriggeredNow: boolean;
  hazardResolvedNow: boolean;
  speedWarningNow: boolean;
  courseFinishedNow: boolean;
  passed: boolean;
}

export function createCourseRunState(
  courseId: CourseId,
  mode: PracticeMode = 'practice'
): CourseRunState {
  return {
    courseId,
    mode,
    score: 100,
    elapsedSec: 0,
    tCourseTimerSec: 0,
    tCourseOvertimePenalized: false,
    tPhase: 'approach',
    parkHoldSec: 0,
    tConfirmed: false,
    sEntered: false,
    sCompleted: false,
    startCheckDone: false,
    startCheckEvaluated: false,
    hillEntered: false,
    hillHoldSec: 0,
    hillConfirmed: false,
    hillPassed: false,
    hillAnchorZ: null,
    hillRollbackPenalized: false,
    signalCrossed: false,
    hazardActive: false,
    hazardRemainingSec: 0,
    hazardTriggered: false,
    hazardCompleted: false,
    hazardStoppedDone: false,
    curbHits: 0,
    speedViolations: 0,
    lastCurbHitTime: -99,
    lastCurbSegmentId: null,
    lastSpeedHitTime: -99,
    deductions: [],
    finished: false,
    passed: false,
    failReason: null,
    toastMessage: `${COURSES[courseId].title} 시작! 안전하게 출발하세요.`,
    toastTone: 'info',
    toastExpirySec: 3.5,
  };
}

/**
 * Deterministic 14s Korean traffic light cycle:
 * 0..6.5s green -> 6.5..8.5s yellow -> 8.5..14s red
 */
export function getTrafficSignalColor(elapsedSec: number): TrafficSignalColor {
  const phase = ((elapsedSec % 14) + 14) % 14;
  if (phase < 6.5) return 'green';
  if (phase < 8.5) return 'yellow';
  return 'red';
}

export function pointToSegmentDistance(px: number, pz: number, seg: CurbSegment): number {
  const vx = seg.bx - seg.ax;
  const vz = seg.bz - seg.az;
  const wx = px - seg.ax;
  const wz = pz - seg.az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
  const cx = seg.ax + vx * t;
  const cz = seg.az + vz * t;
  return Math.hypot(px - cx, pz - cz);
}

export function isPointInRect(p: Vec2, rect: RectZone): boolean {
  return p.x >= rect.minX && p.x <= rect.maxX && p.z >= rect.minZ && p.z <= rect.maxZ;
}

export function findCurbContact(
  vehicle: Pick<VehicleState, 'x' | 'z' | 'yaw'>,
  courseId: CourseId
): {
  hit: CurbSegment | null;
  minClearance: number;
  wheelClearances: [number, number, number, number];
} {
  const wheels = getWheelPositions(vehicle);
  let minClearance = Infinity;
  const wheelClearances: [number, number, number, number] = [9.9, 9.9, 9.9, 9.9];
  let hit: CurbSegment | null = null;

  for (let s = 0; s < CURB_SEGMENTS.length; s++) {
    const seg = CURB_SEGMENTS[s];
    if (courseId === 't-course' && seg.course !== 't-course') continue;
    if (courseId === 's-course' && seg.course !== 's-course') continue;
    if (courseId === 'combined' && seg.course === 'center') continue;

    for (let w = 0; w < 4; w++) {
      const dist = pointToSegmentDistance(wheels[w].x, wheels[w].z, seg);
      const clearance = Math.max(0, dist - (seg.radius + WHEEL_SENSOR_RADIUS));
      if (clearance < wheelClearances[w]) {
        wheelClearances[w] = clearance;
      }
      if (clearance < minClearance) {
        minClearance = clearance;
      }
      if (clearance <= 0 && !hit) {
        hit = seg;
      }
    }
  }

  return {
    hit,
    minClearance: minClearance === Infinity ? 9.9 : minClearance,
    wheelClearances,
  };
}

function addDeduction(
  run: CourseRunState,
  reason: string,
  points: number,
  toastTone: 'warn' | 'danger' = 'danger'
): void {
  run.score = Math.max(0, run.score - points);
  run.deductions.push({
    id: `ded-${run.deductions.length + 1}`,
    timeSec: run.elapsedSec,
    reason,
    points,
  });
  run.toastMessage = `${reason} (-${points}점)`;
  run.toastTone = toastTone;
  run.toastExpirySec = run.elapsedSec + 2.8;
}

/**
 * Triggers a Sudden Hazard (돌발) event cleanly — used automatically in mock-exam
 * or manually in Practice Mode for emergency braking drills.
 */
export function triggerSuddenHazard(run: CourseRunState): boolean {
  if (run.finished || run.hazardActive) return false;
  run.hazardActive = true;
  run.hazardTriggered = true;
  run.hazardStoppedDone = false;
  run.hazardRemainingSec = HAZARD_RESPONSE_SEC;
  run.toastMessage = '돌발 발생! 3초 내 정지 후 비상점멸등(E)을 켜세요!';
  run.toastTone = 'danger';
  run.toastExpirySec = run.elapsedSec + HAZARD_RESPONSE_SEC + 0.5;
  return true;
}

export function getObjectiveSummary(run: CourseRunState): {
  text: string;
  stepIndex: number;
  stepTotal: number;
} {
  if (run.courseId === 't-course') {
    switch (run.tPhase) {
      case 'approach':
        return { text: '1단계 · T코스 진입 후 우측 주차칸으로 후진하세요', stepIndex: 1, stepTotal: 4 };
      case 'park-inside':
        return { text: '2단계 · 확인선 정지 후 P기어 또는 주차브레이크(Space) 체결', stepIndex: 2, stepTotal: 4 };
      case 'confirmed':
      case 'exiting':
        return { text: '3단계 · 확인 완료! D기어로 전진해 북쪽 출구로 나가세요', stepIndex: 3, stepTotal: 4 };
      case 'done':
        return { text: '4단계 · T코스 직각주차 완료', stepIndex: 4, stepTotal: 4 };
    }
  }

  if (run.courseId === 's-course') {
    if (run.sCompleted) {
      return { text: '2단계 · S코스 굴절곡선 완주', stepIndex: 2, stepTotal: 2 };
    }
    return {
      text: '1단계 · 노란 검지선 접촉 없이 S자 곡선을 통과하세요',
      stepIndex: 1,
      stepTotal: 2,
    };
  }

  if (run.courseId === 'mock-exam') {
    if (!run.startCheckEvaluated) {
      return { text: '1/5 · 좌측 방향지시등(Z) 점등 후 경사로로 출발하세요', stepIndex: 1, stepTotal: 5 };
    }
    if (!run.hillPassed) {
      return { text: '2/5 · 오르막 경사로 정지 구역에 1.2초 정차 후 밀림 없이 통과', stepIndex: 2, stepTotal: 5 };
    }
    if (!run.signalCrossed) {
      return { text: '3/5 · 교차로 신호등(녹색) 확인 후 통과 · 돌발 대비', stepIndex: 3, stepTotal: 5 };
    }
    if (run.tPhase !== 'done') {
      return { text: '4/5 · 좌측 T코스 진입 후 직각주차 확인선 통과 및 출차', stepIndex: 4, stepTotal: 5 };
    }
    return { text: '5/5 · 북측 연결로(20km/h 이하) → S코스 통과 후 남측 종료선', stepIndex: 5, stepTotal: 5 };
  }

  // Combined course: T-course -> North connector -> S-course (North to South)
  if (!run.tConfirmed) {
    if (run.tPhase === 'park-inside') {
      return { text: '1/3 · T코스 확인선 정지 후 P 또는 주차브레이크(Space) 1초 유지', stepIndex: 1, stepTotal: 3 };
    }
    return { text: '1/3 · T코스 직각주차 진입 및 후진 주차', stepIndex: 1, stepTotal: 3 };
  }
  if (run.tPhase !== 'done') {
    return { text: '2/3 · T코스 출차 후 북측 연결로(20km/h 이하)로 S코스 이동', stepIndex: 2, stepTotal: 3 };
  }
  return { text: '3/3 · S코스 굴절곡선 통과 후 남측 종료선 통과', stepIndex: 3, stepTotal: 3 };
}

/**
 * Generates contextual real-time Korean driving-school coaching tips during practice.
 */
export function getCoachTip(
  run: CourseRunState,
  vehicle: Pick<VehicleState, 'x' | 'z' | 'yaw' | 'speed' | 'gear' | 'handbrake' | 'turnSignal' | 'steerAngle'>,
  wheelClearances: [number, number, number, number]
): string | null {
  if (run.finished) return null;

  if (run.hazardActive) {
    return Math.abs(vehicle.speed) > 0.15
      ? '돌발! 즉시 브레이크(S)를 밟아 완전히 정지한 뒤 비상등(E)을 켜세요.'
      : '정지 완료! 이제 비상점멸등(E)을 켠 뒤 안내에 따라 해제하세요.';
  }

  // Proximity alert takes priority when any wheel gets close to a curb
  const wheelNames = ['좌측 앞바퀴', '우측 앞바퀴', '좌측 뒷바퀴', '우측 뒷바퀴'];
  let tightIdx = -1;
  let tightDist = 0.36;
  for (let i = 0; i < 4; i++) {
    if (wheelClearances[i] < tightDist) {
      tightDist = wheelClearances[i];
      tightIdx = i;
    }
  }
  if (tightIdx !== -1) {
    const cm = Math.round(tightDist * 100);
    return `주의 · ${wheelNames[tightIdx]} 검지선 거리 ${cm}cm! 반대 방향으로 조향 여유를 확보하세요.`;
  }

  // Course-specific positional coaching
  if (run.courseId === 'mock-exam' && !run.startCheckEvaluated) {
    if (vehicle.turnSignal !== 'left') {
      return '코치 · 출발 전 좌측 방향지시등(Z)을 켜고 출발하면 감점을 피할 수 있습니다.';
    }
    return '코치 · 좌깜빡이 확인! 정면을 보고 경사로로 천천히 진입하세요.';
  }

  if (run.courseId === 'mock-exam' && run.startCheckEvaluated && !run.hillConfirmed && vehicle.z > 6) {
    return '코치 · 노란 경사로 정지 구역 안에서 완전히 멈춘 채 1.2초 정차 후 부드럽게 출발하세요.';
  }

  const inTZone =
    run.courseId === 't-course' ||
    ((run.courseId === 'combined' || run.courseId === 'mock-exam') && vehicle.x < -7 && run.tPhase !== 'done');

  if (inTZone) {
    if (run.tPhase === 'park-inside' && !run.tConfirmed) {
      return '코치 · 주차칸 정렬 완료! 기어 P 또는 주차브레이크(Space)를 1초간 유지하세요.';
    }
    if (!run.tConfirmed) {
      if (vehicle.z > -3.5 && vehicle.gear === 'D') {
        return '코치 · 파란 어깨 맞춤선(전방)까지 직진한 뒤, 우측 주차칸 진입 각도를 만드세요.';
      }
      if (vehicle.z <= -3.5 && vehicle.z >= -6.8 && vehicle.gear === 'D') {
        return '코치 · 주황 기준선 부근에서 R기어로 변경하고 핸들을 우측으로 감아 후진하세요.';
      }
      if (vehicle.gear === 'R' && vehicle.x < -14.5) {
        return '코치 · 우측 후륜이 모서리에 닿지 않게 미러와 후방 궤적(주황선)을 확인하며 진입하세요.';
      }
      if (vehicle.gear === 'R' && vehicle.x >= -14.5) {
        return '코치 · 차체가 수평이 되면 핸들을 중앙(C)으로 풀어 노란 확인선까지 후진하세요.';
      }
    } else if (run.tPhase === 'confirmed' || run.tPhase === 'exiting') {
      if (vehicle.gear !== 'D') {
        return '코치 · 확인 완료! D기어로 바꾸고 초록 출차 기준선에서 우측 1.5바퀴를 감아 출차하세요.';
      }
      return '코치 · 모서리 검지선을 주의하며 북쪽 T 출구로 안전하게 나가세요.';
    }
  }

  if (run.courseId === 's-course' || (run.sEntered && !run.sCompleted)) {
    return '코치 · 12km/h 이하 저속으로 곡선 바깥쪽 차선을 크게 돌면 내륜차 접촉을 줄일 수 있습니다.';
  }

  return null;
}

export function stepCourseEvaluation(
  run: CourseRunState,
  vehicle: VehicleState,
  rawDt: number
): { events: EvalEvents; nearestCurbDist: number; wheelClearances: [number, number, number, number] } {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  const events: EvalEvents = {
    curbHitSegmentId: null,
    parkConfirmedNow: false,
    hillConfirmedNow: false,
    hazardTriggeredNow: false,
    hazardResolvedNow: false,
    speedWarningNow: false,
    courseFinishedNow: false,
    passed: false,
  };

  if (run.finished) {
    return { events, nearestCurbDist: 9.9, wheelClearances: [9.9, 9.9, 9.9, 9.9] };
  }

  run.elapsedSec += dt;
  if (run.toastMessage && run.elapsedSec >= run.toastExpirySec) {
    run.toastMessage = null;
  }

  // 1. Speed limit check (> 20 km/h)
  const speedKmh = Math.abs(vehicle.speed) * 3.6;
  if (
    speedKmh > VEHICLE_SPEC.speedLimitKmh + 0.8 &&
    run.elapsedSec - run.lastSpeedHitTime >= SPEED_HIT_COOLDOWN_SEC
  ) {
    run.lastSpeedHitTime = run.elapsedSec;
    run.speedViolations += 1;
    addDeduction(run, '제한속도 20km/h 초과', 5, 'warn');
    events.speedWarningNow = true;
  }

  // 2. Curb sensor check (검지선 접촉)
  const { hit, minClearance, wheelClearances } = findCurbContact(vehicle, run.courseId);
  if (hit && run.elapsedSec - run.lastCurbHitTime >= CURB_HIT_COOLDOWN_SEC) {
    run.lastCurbHitTime = run.elapsedSec;
    run.lastCurbSegmentId = hit.id;
    run.curbHits += 1;
    addDeduction(run, '검지선(연석) 접촉', 10, 'danger');
    events.curbHitSegmentId = hit.id;
  }

  // 3. Active Sudden Hazard (돌발) evaluation (can run in mock-exam or Practice drill)
  if (run.hazardActive) {
    run.hazardRemainingSec = Math.max(0, run.hazardRemainingSec - dt);
    const isStopped = Math.abs(vehicle.speed) < 0.14;
    if (isStopped) {
      run.hazardStoppedDone = true;
    }
    if (run.hazardStoppedDone && vehicle.turnSignal === 'hazard') {
      run.hazardActive = false;
      run.hazardCompleted = true;
      run.toastMessage = '돌발 대처 완료! 비상등을 끄고 주행을 계속하세요.';
      run.toastTone = 'success';
      run.toastExpirySec = run.elapsedSec + 3.0;
      events.hazardResolvedNow = true;
    } else if (run.hazardRemainingSec <= 0) {
      run.hazardActive = false;
      run.hazardCompleted = true;
      addDeduction(run, '돌발 정지·비상등(E) 미이행', 10, 'danger');
      events.hazardResolvedNow = true;
    }
  }

  // 4. Mock-exam Central Sector (Start Check -> Hill Start -> Signal Intersection -> Hazard)
  if (run.courseId === 'mock-exam') {
    const c = CENTER_LANE_LAYOUT;

    // 4a. Starting turn-signal check (left blinker before passing start gate)
    if (!run.startCheckEvaluated) {
      if (vehicle.turnSignal === 'left' && Math.abs(vehicle.speed) > 0.2) {
        run.startCheckDone = true;
      }
      if (vehicle.z <= c.startCheckExitZ) {
        run.startCheckEvaluated = true;
        if (!run.startCheckDone && vehicle.turnSignal !== 'left') {
          addDeduction(run, '출발 좌측 방향지시등 미점등', 5, 'warn');
        } else {
          run.toastMessage = '출발 신호 확인! 경사로 정지 구역으로 진입하세요.';
          run.toastTone = 'success';
          run.toastExpirySec = run.elapsedSec + 2.8;
        }
      }
    }

    // 4b. Hill Start (오르막 경사로 정차 & 밀림 방지)
    if (!run.hillPassed) {
      const inHillZone = isPointInRect({ x: vehicle.x, z: vehicle.z }, c.hillStopZone);
      if (inHillZone) {
        run.hillEntered = true;
        if (run.hillAnchorZ === null || vehicle.z < run.hillAnchorZ) {
          run.hillAnchorZ = vehicle.z;
        }
        // Check backward rollback (> 0.6m toward +Z south) before passing hill
        if (
          !run.hillRollbackPenalized &&
          run.hillAnchorZ !== null &&
          vehicle.z - run.hillAnchorZ > HILL_MAX_ROLLBACK_M
        ) {
          run.hillRollbackPenalized = true;
          addDeduction(run, '경사로 후방 밀림(0.6m 초과)', 10, 'danger');
        }

        if (!run.hillConfirmed) {
          if (Math.abs(vehicle.speed) < 0.12) {
            run.hillHoldSec += dt;
            if (run.hillHoldSec >= HILL_CONFIRM_HOLD_SEC) {
              run.hillConfirmed = true;
              run.toastMessage = '경사로 정차 확인! 밀림 없이 출발하세요.';
              run.toastTone = 'success';
              run.toastExpirySec = run.elapsedSec + 3.0;
              events.hillConfirmedNow = true;
            }
          } else {
            run.hillHoldSec = Math.max(0, run.hillHoldSec - dt * 1.5);
          }
        }
      }
      if (vehicle.z <= c.rampPeakEndZ && vehicle.x >= c.minX - 1 && vehicle.x <= c.maxX + 1) {
        run.hillPassed = true;
        if (!run.hillConfirmed) {
          addDeduction(run, '경사로 지정 구역 미정차 통과', 10, 'danger');
        }
      }
    }

    // 4c. Traffic Signal Intersection (z = -5.8 stop bar)
    if (!run.signalCrossed && vehicle.x >= c.minX - 1.5 && vehicle.x <= c.maxX + 1.5) {
      if (vehicle.z <= c.signalStopZ - 0.3 && vehicle.z >= c.signalCrossZ - 1.5) {
        run.signalCrossed = true;
        const sig = getTrafficSignalColor(run.elapsedSec);
        if (sig === 'red') {
          addDeduction(run, '교차로 적색 신호 위반', 10, 'danger');
        } else {
          run.toastMessage = '교차로 정상 통과! 좌회전해 T코스로 이동하세요.';
          run.toastTone = 'info';
          run.toastExpirySec = run.elapsedSec + 3.0;
        }
      }
    }

    // 4d. Automatic Sudden Hazard around z <= -12.8 in center/north transition
    if (
      !run.hazardTriggered &&
      run.signalCrossed &&
      vehicle.z <= c.hazardTriggerZ &&
      vehicle.x > -9.0
    ) {
      if (triggerSuddenHazard(run)) {
        events.hazardTriggeredNow = true;
      }
    }
  }

  // 5. T-Course state machine ('t-course', 'combined', and 'mock-exam' before T done)
  if (
    run.courseId === 't-course' ||
    ((run.courseId === 'combined' || run.courseId === 'mock-exam') && run.tPhase !== 'done')
  ) {
    const wheels = getWheelPositions(vehicle);
    const inCorridor =
      vehicle.x >= T_COURSE_LAYOUT.corridorLeftX - 0.5 &&
      vehicle.x <= T_COURSE_LAYOUT.bayBackX + 0.5 &&
      vehicle.z <= T_COURSE_LAYOUT.entryGate.z + 1.0 &&
      vehicle.z >= T_COURSE_LAYOUT.exitGate.z - 1.0;

    if (inCorridor && run.tPhase !== 'done') {
      run.tCourseTimerSec += dt;
      if (run.tCourseTimerSec > T_COURSE_LIMIT_SEC && !run.tCourseOvertimePenalized) {
        run.tCourseOvertimePenalized = true;
        addDeduction(run, '직각주차 제한시간(2분) 초과', 10, 'warn');
      }
    }

    const allWheelsInBay = wheels.every((w) => isPointInRect(w, T_COURSE_LAYOUT.bayInnerZone));
    const rearOnConfirm =
      isPointInRect(wheels[2], T_COURSE_LAYOUT.confirmLineZone) &&
      isPointInRect(wheels[3], T_COURSE_LAYOUT.confirmLineZone);

    if (!run.tConfirmed) {
      if (allWheelsInBay && rearOnConfirm) {
        run.tPhase = 'park-inside';
        const isStopped = Math.abs(vehicle.speed) < 0.08;
        const isSecured = vehicle.gear === 'P' || vehicle.handbrake;
        if (isStopped && isSecured) {
          run.parkHoldSec += dt;
          if (run.parkHoldSec >= PARK_CONFIRM_HOLD_SEC) {
            run.tConfirmed = true;
            run.tPhase = 'confirmed';
            run.toastMessage = '확인되었습니다! D기어로 전환해 출차하세요.';
            run.toastTone = 'success';
            run.toastExpirySec = run.elapsedSec + 4.0;
            events.parkConfirmedNow = true;
          }
        } else {
          run.parkHoldSec = Math.max(0, run.parkHoldSec - dt * 1.5);
        }
      } else {
        run.tPhase = 'approach';
        run.parkHoldSec = 0;
      }
    } else if (run.tPhase === 'confirmed' && !allWheelsInBay) {
      run.tPhase = 'exiting';
    }

    // Check exit gate crossing at North end of T-corridor
    // Note: in mock-exam, player enters T-corridor after turning left from center, so only count North exit if they either confirmed OR entered South enough
    const exitGate = T_COURSE_LAYOUT.exitGate;
    const crossedTExit =
      Math.abs(vehicle.x - exitGate.x) <= exitGate.halfWidth + 0.6 &&
      vehicle.z <= exitGate.z &&
      (run.courseId !== 'mock-exam' || run.tConfirmed || run.tCourseTimerSec > 4.0);

    if (crossedTExit) {
      if (!run.tConfirmed) {
        addDeduction(run, '직각주차 확인선 미접촉 출차', 10, 'danger');
      }
      run.tPhase = 'done';

      if (run.courseId === 't-course') {
        run.finished = true;
        run.passed = run.score >= PASS_SCORE && run.tConfirmed;
        run.failReason = run.passed
          ? null
          : !run.tConfirmed
            ? '주차 확인선 미완료'
            : `합격 기준(${PASS_SCORE}점) 미달`;
        events.courseFinishedNow = true;
        events.passed = run.passed;
      } else {
        run.toastMessage = 'T코스 통과! 북측 연결로를 따라 S코스로 진입하세요.';
        run.toastTone = 'success';
        run.toastExpirySec = run.elapsedSec + 4.0;
      }
    }
  }

  // 6. S-Course completion check
  if (run.courseId === 's-course') {
    const startGate = S_COURSE_GEOMETRY.southStartGate;
    const finishGate = S_COURSE_GEOMETRY.northEndGate;

    if (!run.sEntered && Math.abs(vehicle.x - startGate.x) <= startGate.halfWidth + 0.8 && vehicle.z <= startGate.z) {
      run.sEntered = true;
    }

    if (
      run.sEntered &&
      Math.abs(vehicle.x - finishGate.x) <= finishGate.halfWidth + 0.8 &&
      vehicle.z <= finishGate.z
    ) {
      run.sCompleted = true;
      run.finished = true;
      run.passed = run.score >= PASS_SCORE;
      run.failReason = run.passed ? null : `합격 기준(${PASS_SCORE}점) 미달`;
      events.courseFinishedNow = true;
      events.passed = run.passed;
    }
  } else if ((run.courseId === 'combined' || run.courseId === 'mock-exam') && run.tPhase === 'done') {
    const northGate = S_COURSE_GEOMETRY.northEndGate;
    const southGate = S_COURSE_GEOMETRY.southStartGate;

    if (
      !run.sEntered &&
      Math.abs(vehicle.x - northGate.x) <= northGate.halfWidth + 1.0 &&
      vehicle.z >= northGate.z &&
      vehicle.z <= northGate.z + 6.0
    ) {
      run.sEntered = true;
      run.toastMessage = 'S코스 진입! 검지선을 피해 남쪽 종료선까지 주행하세요.';
      run.toastTone = 'info';
      run.toastExpirySec = run.elapsedSec + 3.5;
    }

    if (
      run.sEntered &&
      Math.abs(vehicle.x - southGate.x) <= southGate.halfWidth + 1.0 &&
      vehicle.z >= southGate.z
    ) {
      run.sCompleted = true;
      run.finished = true;
      run.passed = run.score >= PASS_SCORE && run.tConfirmed;
      run.failReason = run.passed
        ? null
        : !run.tConfirmed
          ? 'T코스 확인선 미완료'
          : `합격 기준(${PASS_SCORE}점) 미달`;
      events.courseFinishedNow = true;
      events.passed = run.passed;
    }
  }

  // 7. In authentic Exam Mode (실전 시험), dropping below 80 points causes immediate disqualification
  if (!run.finished && run.mode === 'exam' && run.score < PASS_SCORE) {
    run.finished = true;
    run.passed = false;
    run.failReason = `실전 시험 실격 (${PASS_SCORE}점 미만)`;
    run.toastMessage = '점수 미달 실격! 시험이 종료되었습니다.';
    run.toastTone = 'danger';
    events.courseFinishedNow = true;
    events.passed = false;
  }

  return { events, nearestCurbDist: minClearance, wheelClearances };
}

/**
 * Generates concise Korean post-run diagnostic coaching bullets for ResultModal.
 */
export function buildCoachFeedback(
  snapshot: Pick<
    HudSnapshot,
    'courseId' | 'score' | 'passed' | 'curbHits' | 'elapsedSec' | 'tCourseTimerSec' | 'tConfirmed' | 'deductions'
  >
): string[] {
  const tips: string[] = [];

  if (snapshot.score === 100 && snapshot.passed) {
    tips.push('무감점 완벽 주행입니다! 핸들 조작과 속도 제어가 매우 안정적입니다.');
  } else {
    if (snapshot.curbHits > 0) {
      tips.push(
        `검지선 접촉이 ${snapshot.curbHits}회 발생했습니다. 곡선·우회전 시 내륜차 여유를 더 확보하고 탑뷰/리플레이로 궤적을 점검해 보세요.`
      );
    }
    const hadSpeed = snapshot.deductions.some((d) => d.reason.includes('20km/h'));
    if (hadSpeed) {
      tips.push('20km/h 제한속도 초과가 있었습니다. 직선 연결 구간에서는 가속 페달을 끊어 밟아 15~18km/h를 유지하세요.');
    }
    if ((snapshot.courseId === 't-course' || snapshot.courseId === 'combined' || snapshot.courseId === 'mock-exam') && !snapshot.tConfirmed) {
      tips.push('T코스 주차칸 후진 후 확인선 위에서 기어 P 또는 주차브레이크를 1초 이상 체결해야 확인음이 울립니다.');
    }
    if (snapshot.tCourseTimerSec > 90 && snapshot.tConfirmed) {
      tips.push('T코스 소요 시간이 90초를 넘었습니다. 어깨 맞춤선 기준 정지 후 한 번에 조향하면 시간을 크게 단축할 수 있습니다.');
    }
  }

  if (tips.length === 0) {
    tips.push('안정적인 주행입니다. 실전 시험 모드와 가이드 OFF 상태로 최종 점검해 보세요.');
  }

  return tips;
}
