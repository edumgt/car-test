import type {
  CheckpointPreset,
  CourseId,
  CourseMetadata,
  CurbSegment,
  GateLine,
  GuideMarker,
  RectZone,
  Vec2,
} from './types';

/**
 * Korean Driver's License Functional Test Practice Ground (한국 운전면허 장내기능시험장)
 *
 * Unified 84m x 68m paved test yard:
 * - West sector (x in [-22, -7], z in [-16, +18]): T-Course (직각주차, rotated-T '├' geometry)
 * - Center sector (x in [-3.4, +1.4], z in [-18, +21]): Start Check + 3D Hill Ramp (경사로) + Signal Intersection (신호 교차로) + Hazard Zone
 * - East sector (x in [+10, +32], z in [-22, +22]): S-Course (굴절/곡선코스, C1-continuous 3-arc S-curve)
 * - North connector road (z ~ -22): Links Center / T-course exit / S-course north entry
 */

export const CENTER_LANE_LAYOUT = {
  centerX: -1.0,
  minX: -3.4,
  maxX: 1.4, // 4.8m wide lane
  startZ: 20.5,
  startCheckExitZ: 17.2,
  rampStartZ: 14.5, // begins ascending North (-Z)
  rampPeakStartZ: 7.5, // reaches peak y = 1.02m
  rampPeakEndZ: 4.5,
  rampEndZ: -2.0, // returns to ground y = 0
  rampHeight: 1.02,
  hillStopZone: {
    id: 'center-hill-stop',
    minX: -3.1,
    maxX: 1.1,
    minZ: 7.8,
    maxZ: 11.4,
  } satisfies RectZone,
  signalStopZ: -5.8,
  signalCrossZ: -8.8,
  hazardTriggerZ: -12.8,
};

/**
 * Smooth ground elevation at world (x, z) for the 3D central hill ramp.
 */
export function getGroundHeightAt(x: number, z: number): number {
  const c = CENTER_LANE_LAYOUT;
  if (x < c.minX - 0.35 || x > c.maxX + 0.35) return 0;
  if (z >= c.rampStartZ || z <= c.rampEndZ) return 0;

  if (z <= c.rampStartZ && z > c.rampPeakStartZ) {
    // Smooth S-curve ascent from z=14.5 (0) to z=7.5 (rampHeight)
    const u = (c.rampStartZ - z) / (c.rampStartZ - c.rampPeakStartZ);
    const smooth = 0.5 - 0.5 * Math.cos(Math.PI * u);
    return c.rampHeight * smooth;
  }
  if (z <= c.rampPeakStartZ && z >= c.rampPeakEndZ) {
    return c.rampHeight;
  }
  // Smooth S-curve descent from z=4.5 (rampHeight) to z=-2.0 (0)
  const u = (c.rampPeakEndZ - z) / (c.rampPeakEndZ - c.rampEndZ);
  const smooth = 0.5 + 0.5 * Math.cos(Math.PI * u);
  return c.rampHeight * smooth;
}

/**
 * Returns vehicle ground elevation (average of front/rear axle contact heights),
 * pitch angle (radians, + = nose up), and longitudinal slope sin along forward heading.
 */
export function getGroundProfile(
  x: number,
  z: number,
  yaw: number
): { height: number; pitch: number; slopeSin: number } {
  const c = CENTER_LANE_LAYOUT;
  if (
    x < c.minX - 1.2 ||
    x > c.maxX + 1.2 ||
    z > c.rampStartZ + 1.8 ||
    z < c.rampEndZ - 1.8
  ) {
    return { height: 0, pitch: 0, slopeSin: 0 };
  }
  const fwdX = -Math.sin(yaw);
  const fwdZ = -Math.cos(yaw);
  const halfWheelbase = 1.35;
  const hFront = getGroundHeightAt(x + fwdX * halfWheelbase, z + fwdZ * halfWheelbase);
  const hRear = getGroundHeightAt(x - fwdX * halfWheelbase, z - fwdZ * halfWheelbase);
  const dh = hFront - hRear;
  const span = halfWheelbase * 2;
  const slopeSin = dh / Math.hypot(span, dh);
  const pitch = Math.atan2(dh, span);
  return {
    height: (hFront + hRear) * 0.5,
    pitch,
    slopeSin,
  };
}

export const T_COURSE_LAYOUT = {
  corridorLeftX: -20.4,
  corridorRightX: -15.6, // 4.8m wide main corridor
  corridorStartZ: 17.0,
  corridorEndZ: -15.5,
  bayMinZ: -1.5,
  bayMaxZ: 1.5,          // 3.0m wide parking bay (1.78m car -> 0.61m margin per side)
  bayBackX: -9.2,        // 6.4m deep from -15.6 to -9.2
  // Confirmation zone at the rear of the T-bay (rear axle / tires must enter, all 4 wheels inside bay)
  bayInnerZone: {
    id: 't-bay-inner',
    minX: -15.5,
    maxX: -9.2,
    minZ: -1.5,
    maxZ: 1.5,
  } satisfies RectZone,
  confirmLineZone: {
    id: 't-confirm-line',
    minX: -11.9,
    maxX: -9.3,
    minZ: -1.45,
    maxZ: 1.45,
  } satisfies RectZone,
  entryGate: {
    id: 't-entry',
    x: -18.0,
    z: 11.5,
    halfWidth: 2.3,
    axis: 'x',
    direction: -1,
  } satisfies GateLine,
  exitGate: {
    id: 't-exit',
    x: -18.0,
    z: -13.0,
    halfWidth: 2.3,
    axis: 'x',
    direction: -1,
  } satisfies GateLine,
};

export interface SCurveGeometry {
  centerline: Vec2[];
  leftEdge: Vec2[];
  rightEdge: Vec2[];
  laneHalfWidth: number;
  southStartGate: GateLine;
  northEndGate: GateLine;
}

function buildSCurveGeometry(): SCurveGeometry {
  const R = 7.2;
  const laneHalfWidth = 2.0; // 4.0m total lane width (inner radius 5.2m, outer 9.2m)
  const deg = Math.PI / 180;

  const centerline: Vec2[] = [];
  const leftEdge: Vec2[] = [];
  const rightEdge: Vec2[] = [];

  const pushPoint = (x: number, z: number, tx: number, tz: number) => {
    const len = Math.hypot(tx, tz) || 1;
    const ux = tx / len;
    const uz = tz / len;
    const lx = uz;
    const lz = -ux;
    centerline.push({ x, z });
    leftEdge.push({ x: x + lx * laneHalfWidth, z: z + lz * laneHalfWidth });
    rightEdge.push({ x: x - lx * laneHalfWidth, z: z - lz * laneHalfWidth });
  };

  // 1. Entry straight heading North (-Z): x = 16.0, z = +18.5 -> +11.5
  const startX = 16.0;
  const straightStartZ = 18.5;
  const arc1StartZ = 11.5;
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    pushPoint(startX, straightStartZ + (arc1StartZ - straightStartZ) * t, 0, -1);
  }

  // 2. Arc 1: Turn RIGHT 70 deg
  const c1x = startX + R;
  const c1z = arc1StartZ;
  const a1Start = 180 * deg;
  const a1End = 250 * deg;
  const seg1 = 12;
  for (let i = 1; i <= seg1; i++) {
    const a = a1Start + ((a1End - a1Start) * i) / seg1;
    pushPoint(c1x + R * Math.cos(a), c1z + R * Math.sin(a), -Math.sin(a), Math.cos(a));
  }

  // 3. Arc 2: Reverse Turn LEFT 140 deg
  const c2x = c1x + 2 * R * Math.cos(a1End);
  const c2z = c1z + 2 * R * Math.sin(a1End);
  const a2Start = 70 * deg;
  const a2End = -70 * deg;
  const seg2 = 22;
  for (let i = 1; i <= seg2; i++) {
    const a = a2Start + ((a2End - a2Start) * i) / seg2;
    pushPoint(c2x + R * Math.cos(a), c2z + R * Math.sin(a), Math.sin(a), -Math.cos(a));
  }

  // 4. Arc 3: Turn RIGHT 70 deg back to straight North (-Z)
  const c3x = c2x + 2 * R * Math.cos(a2End);
  const c3z = c2z + 2 * R * Math.sin(a2End);
  const a3Start = 110 * deg;
  const a3End = 180 * deg;
  const seg3 = 12;
  for (let i = 1; i <= seg3; i++) {
    const a = a3Start + ((a3End - a3Start) * i) / seg3;
    pushPoint(c3x + R * Math.cos(a), c3z + R * Math.sin(a), -Math.sin(a), Math.cos(a));
  }

  // 5. Exit straight heading North (-Z)
  const endPt = centerline[centerline.length - 1];
  const straightEndZ = endPt.z - 6.5;
  for (let i = 1; i <= 4; i++) {
    const t = i / 4;
    pushPoint(endPt.x, endPt.z + (straightEndZ - endPt.z) * t, 0, -1);
  }

  const lastPt = centerline[centerline.length - 1];

  return {
    centerline,
    leftEdge,
    rightEdge,
    laneHalfWidth,
    southStartGate: {
      id: 's-south-gate',
      x: startX,
      z: straightStartZ - 1.5,
      halfWidth: laneHalfWidth - 0.1,
      axis: 'x',
      direction: -1,
    },
    northEndGate: {
      id: 's-north-gate',
      x: lastPt.x,
      z: lastPt.z + 1.5,
      halfWidth: laneHalfWidth - 0.1,
      axis: 'x',
      direction: -1,
    },
  };
}

export const S_COURSE_GEOMETRY: SCurveGeometry = buildSCurveGeometry();

function buildCurbSegments(): CurbSegment[] {
  const segments: CurbSegment[] = [];
  const t = T_COURSE_LAYOUT;
  const c = CENTER_LANE_LAYOUT;
  const curbRadius = 0.14;

  // T-Course curbs (6 continuous boundary walls forming '├')
  segments.push(
    {
      id: 't-left-wall',
      course: 't-course',
      ax: t.corridorLeftX,
      az: t.corridorStartZ,
      bx: t.corridorLeftX,
      bz: t.corridorEndZ,
      radius: curbRadius,
    },
    {
      id: 't-right-south',
      course: 't-course',
      ax: t.corridorRightX,
      az: t.corridorStartZ,
      bx: t.corridorRightX,
      bz: t.bayMaxZ,
      radius: curbRadius,
    },
    {
      id: 't-right-north',
      course: 't-course',
      ax: t.corridorRightX,
      az: t.bayMinZ,
      bx: t.corridorRightX,
      bz: t.corridorEndZ,
      radius: curbRadius,
    },
    {
      id: 't-bay-south',
      course: 't-course',
      ax: t.corridorRightX,
      az: t.bayMaxZ,
      bx: t.bayBackX,
      bz: t.bayMaxZ,
      radius: curbRadius,
    },
    {
      id: 't-bay-north',
      course: 't-course',
      ax: t.corridorRightX,
      az: t.bayMinZ,
      bx: t.bayBackX,
      bz: t.bayMinZ,
      radius: curbRadius,
    },
    {
      id: 't-bay-back',
      course: 't-course',
      ax: t.bayBackX,
      az: t.bayMaxZ,
      bx: t.bayBackX,
      bz: t.bayMinZ,
      radius: curbRadius,
    }
  );

  // Center lane curbs flanking the Hill Ramp & Signal Approach (mock-exam)
  segments.push(
    {
      id: 'center-left-wall',
      course: 'center',
      ax: c.minX,
      az: 20.5,
      bx: c.minX,
      bz: -12.0,
      radius: curbRadius,
    },
    {
      id: 'center-right-wall',
      course: 'center',
      ax: c.maxX,
      az: 20.5,
      bx: c.maxX,
      bz: -12.0,
      radius: curbRadius,
    }
  );

  // S-Course curbs (left & right polyline edges)
  const { leftEdge, rightEdge } = S_COURSE_GEOMETRY;
  for (let i = 0; i < leftEdge.length - 1; i++) {
    segments.push({
      id: `s-left-${i}`,
      course: 's-course',
      ax: leftEdge[i].x,
      az: leftEdge[i].z,
      bx: leftEdge[i + 1].x,
      bz: leftEdge[i + 1].z,
      radius: curbRadius,
    });
    segments.push({
      id: `s-right-${i}`,
      course: 's-course',
      ax: rightEdge[i].x,
      az: rightEdge[i].z,
      bx: rightEdge[i + 1].x,
      bz: rightEdge[i + 1].z,
      radius: curbRadius,
    });
  }

  return segments;
}

export const CURB_SEGMENTS: CurbSegment[] = buildCurbSegments();

/**
 * Korean driving-school visual reference markers painted on the ground when Guide Mode is ON
 * (어깨 맞춤선, 핸들 1.5바퀴 기준점, 출차 기준선).
 */
export const GUIDE_MARKERS: GuideMarker[] = [
  {
    id: 't-shoulder-guide',
    label: '어깨 맞춤선 · 좌측 핸들 정지',
    x: -18.0,
    z: -4.2,
    width: 4.2,
    length: 0.28,
    rotationY: 0,
    color: '#38bdf8',
  },
  {
    id: 't-reverse-turn-guide',
    label: '후진 우측 1.5바퀴 시작',
    x: -18.0,
    z: -5.8,
    width: 4.2,
    length: 0.24,
    rotationY: 0,
    color: '#f59e0b',
  },
  {
    id: 't-exit-shoulder-guide',
    label: '출차 어깨선 · 우측 1.5바퀴',
    x: -15.2,
    z: 0.0,
    width: 0.26,
    length: 2.7,
    rotationY: 0,
    color: '#10b981',
  },
];

export const COURSES: Record<CourseId, CourseMetadata> = {
  't-course': {
    id: 't-course',
    title: 'T코스 · 직각주차',
    shortTitle: 'T코스',
    subtitle: '진입 → 후진 주차 → 확인선 정지(P/사이드) → 출차 (제한 2분)',
    spawn: { x: -18.0, z: 16.0, yaw: 0 },
    targetDesc: '우측 주차칸에 후진 진입 후 P기어 또는 주차브레이크로 확인음을 듣고 출차하세요.',
  },
  's-course': {
    id: 's-course',
    title: 'S코스 · 굴절곡선',
    shortTitle: 'S코스',
    subtitle: '연속 S자 곡선 구간 내륜차 제어 및 검지선 무접촉 통과',
    spawn: { x: 16.0, z: 18.0, yaw: 0 },
    targetDesc: '전륜·후륜이 노란색 검지선에 닿지 않도록 S자 곡선을 완주하세요.',
  },
  combined: {
    id: 'combined',
    title: '종합 기능코스 · T+S 연속',
    shortTitle: '종합코스',
    subtitle: 'T코스 직각주차 완료 후 북측 연결로(20km/h 이하)를 거쳐 S코스 완주',
    spawn: { x: -18.0, z: 16.0, yaw: 0 },
    targetDesc: 'T코스 직각주차를 통과한 뒤 북측 연결로를 따라 S코스까지 연속 완주하세요.',
  },
  'mock-exam': {
    id: 'mock-exam',
    title: '실전 모의시험 · 경사로·신호·T+S',
    shortTitle: '모의시험',
    subtitle: '출발 좌깜빡이 → 경사로 정차 → 신호 교차로·돌발 → T코스 → S코스 종합 검정',
    spawn: { x: -1.0, z: 19.8, yaw: 0 },
    targetDesc: '좌측 방향지시등(Z)을 켜고 출발해 경사로·신호등·돌발·T·S 코스를 모두 통과하세요.',
  },
};

export const COURSE_LIST: CourseMetadata[] = [
  COURSES['t-course'],
  COURSES['s-course'],
  COURSES.combined,
  COURSES['mock-exam'],
];

export const COURSE_CHECKPOINTS: CheckpointPreset[] = [
  {
    id: 'cp-t-reverse',
    label: 'T코스 후진 준비',
    courseId: 't-course',
    x: -18.0,
    z: -5.4,
    yaw: 0,
    gear: 'R',
  },
  {
    id: 'cp-t-parked',
    label: 'T코스 출차 연습',
    courseId: 't-course',
    x: -12.1,
    z: 0.0,
    yaw: Math.PI / 2,
    gear: 'P',
  },
  {
    id: 'cp-hill-base',
    label: '경사로 입구',
    courseId: 'mock-exam',
    x: -1.0,
    z: 15.8,
    yaw: 0,
    gear: 'D',
  },
  {
    id: 'cp-s-entry',
    label: 'S코스 입구',
    courseId: 's-course',
    x: 16.0,
    z: 18.0,
    yaw: 0,
    gear: 'D',
  },
];

