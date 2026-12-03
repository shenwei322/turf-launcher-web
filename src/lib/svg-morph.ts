/**
 * SVG path 形变（morph）的纯几何层：解析 → 弧长重采样 → 相似对齐 → 极坐标插值 → 序列化。
 *
 * 不依赖 React / GSAP：t 的驱动留给调用方，项目内统一用 gsap 推进（见 components/MorphIcon.tsx）。
 * 拆出来的目的是这套数学能单独验证，不必起窗口。
 *
 * 两条与直觉不同的约束：
 * - 插值必须先做相似对齐（质心 / 旋转 / 缩放），否则 Play → Loader 这类形状差异大的图标会全程扭成麻花；
 * - 采样按弧长等距而非贝塞尔参数等距，否则曲率大的段会挤成一团。
 */

export interface MorphSample {
  /** 2N 个坐标，x/y 交替。 */
  pts: Float64Array;
  closed: boolean;
}

export interface MorphPlanItem {
  /** A 相对自身质心的点。 */
  aC: Float64Array;
  /** B 先被搬到 A 的坐标系（R(-θ)(b-cb)/σ），再与 aC 线性插值。 */
  bT: Float64Array;
  ca: [number, number];
  cb: [number, number];
  theta: number;
  lnSigma: number;
  closed: boolean;
}

export interface MorphPlan {
  items: MorphPlanItem[];
  n: number;
}

interface CubicSeg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
}

interface SubPath {
  segs: CubicSeg[];
  closed: boolean;
}

/** 每个子路径的采样点数。64 是 24×24 网格下肉眼无差与逐帧字符串开销的折中。 */
const SAMPLES = 64;

/** 每段三次贝塞尔折线化步数，只用于量弧长，不进最终坐标。 */
const FLATTEN = 24;

/** 缩放比的上下限，防止退化形状（如单点）把 σ 推到 0 或无穷。 */
const SIGMA_MIN = 0.2;
const SIGMA_MAX = 5;

const TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g;

function tokenize(d: string): Array<string | number> {
  const out: Array<string | number> = [];
  TOKEN.lastIndex = 0;
  let match = TOKEN.exec(d);
  while (match) {
    const [, command, number] = match;
    if (command !== undefined) out.push(command);
    else if (number !== undefined) out.push(Number(number));
    match = TOKEN.exec(d);
  }
  return out;
}

function lineSeg(x0: number, y0: number, x1: number, y1: number): CubicSeg {
  // 控制点放在 1/3、2/3 处才是直线的匀速贝塞尔参数化。
  const t1 = 1 / 3;
  const t2 = 2 / 3;
  return {
    x0,
    y0,
    x1: x0 + (x1 - x0) * t1,
    y1: y0 + (y1 - y0) * t1,
    x2: x0 + (x1 - x0) * t2,
    y2: y0 + (y1 - y0) * t2,
    x3: x1,
    y3: y1,
  };
}

/**
 * 椭圆弧 → 若干三次贝塞尔（SVG 规范 F.6 的端点参数化）。
 * lucide 的 path 里几乎不出现 A，但 `<circle>` / `<ellipse>` 会被转成 A，所以必须支持。
 */
function arcSegs(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number,
  y2: number
): CubicSeg[] {
  if (rxIn === 0 || ryIn === 0) return [lineSeg(x1, y1, x2, y2)];

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const denominator = rx2 * y1p * y1p + ry2 * x1p * x1p;
  if (denominator === 0) return [lineSeg(x1, y1, x2, y2)];

  const sign = largeArc === sweep ? -1 : 1;
  const numerator = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const coef = sign * Math.sqrt(Math.max(0, numerator / denominator));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const lengths = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const value = lengths === 0 ? 0 : Math.acos(Math.min(1, Math.max(-1, dot / lengths)));
    return ux * vy - uy * vx < 0 ? -value : value;
  };

  const startAngle = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let sweepAngle = angle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );
  if (!sweep && sweepAngle > 0) sweepAngle -= Math.PI * 2;
  if (sweep && sweepAngle < 0) sweepAngle += Math.PI * 2;

  const count = Math.max(1, Math.ceil(Math.abs(sweepAngle) / (Math.PI / 2)));
  const delta = sweepAngle / count;
  const handle = (4 / 3) * Math.tan(delta / 4);
  const segs: CubicSeg[] = [];
  let cursorX = x1;
  let cursorY = y1;
  let theta = startAngle;

  for (let index = 0; index < count; index += 1) {
    const next = theta + delta;
    const cos1 = Math.cos(theta);
    const sin1 = Math.sin(theta);
    const cos2 = Math.cos(next);
    const sin2 = Math.sin(next);

    const endX = cx + rx * cos2 * cosPhi - ry * sin2 * sinPhi;
    const endY = cy + rx * cos2 * sinPhi + ry * sin2 * cosPhi;
    const d1x = -rx * sin1 * cosPhi - ry * cos1 * sinPhi;
    const d1y = -rx * sin1 * sinPhi + ry * cos1 * cosPhi;
    const d2x = -rx * sin2 * cosPhi - ry * cos2 * sinPhi;
    const d2y = -rx * sin2 * sinPhi + ry * cos2 * cosPhi;

    segs.push({
      x0: cursorX,
      y0: cursorY,
      x1: cursorX + handle * d1x,
      y1: cursorY + handle * d1y,
      x2: endX - handle * d2x,
      y2: endY - handle * d2y,
      x3: endX,
      y3: endY,
    });

    cursorX = endX;
    cursorY = endY;
    theta = next;
  }

  // 浮点累积的终点误差会让闭合路径裂开一条缝，最后一律钉回升降点。
  const last = segs[segs.length - 1];
  if (last) {
    last.x3 = x2;
    last.y3 = y2;
  }
  return segs;
}

/** 解析 `d`，把 H/V/S/T/A 全部归一成三次贝塞尔，相对坐标转绝对。 */
export function parsePath(d: string): SubPath[] {
  const tokens = tokenize(d);
  const subs: SubPath[] = [];
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastCubic: [number, number] | null = null;
  let lastQuad: [number, number] | null = null;
  let command = "";
  let index = 0;

  // 当前子路径一律从 subs 尾部取：用闭包里的 `let cur` 赋值时，
  // 类型收窄看不到闭包内的写入，会把 `if (cur)` 判成 never。
  const top = (): SubPath => {
    if (subs.length === 0) subs.push({ segs: [], closed: false });
    return subs[subs.length - 1];
  };

  const begin = (x: number, y: number) => {
    subs.push({ segs: [], closed: false });
    startX = x;
    startY = y;
    cx = x;
    cy = y;
  };

  const push = (seg: CubicSeg) => {
    top().segs.push(seg);
    cx = seg.x3;
    cy = seg.y3;
  };

  const num = () => {
    const value = tokens[index];
    index += 1;
    return typeof value === "number" ? value : 0;
  };

  while (index < tokens.length) {
    const token = tokens[index];
    if (typeof token === "string") {
      command = token;
      index += 1;
    } else if (command === "") {
      index += 1;
      continue;
    }

    const upper = command.toUpperCase();
    const relative = command !== upper;

    switch (upper) {
      case "M": {
        const x = num() + (relative ? cx : 0);
        const y = num() + (relative ? cy : 0);
        begin(x, y);
        // 后续隐式重复的坐标对按 L 处理（SVG 规范）。
        command = relative ? "l" : "L";
        lastCubic = null;
        lastQuad = null;
        break;
      }
      case "L": {
        const x = num() + (relative ? cx : 0);
        const y = num() + (relative ? cy : 0);
        push(lineSeg(cx, cy, x, y));
        lastCubic = null;
        lastQuad = null;
        break;
      }
      case "H": {
        const x = num() + (relative ? cx : 0);
        push(lineSeg(cx, cy, x, cy));
        lastCubic = null;
        lastQuad = null;
        break;
      }
      case "V": {
        const y = num() + (relative ? cy : 0);
        push(lineSeg(cx, cy, cx, y));
        lastCubic = null;
        lastQuad = null;
        break;
      }
      case "C": {
        const x0 = cx;
        const y0 = cy;
        const x1 = num() + (relative ? x0 : 0);
        const y1 = num() + (relative ? y0 : 0);
        const x2 = num() + (relative ? x0 : 0);
        const y2 = num() + (relative ? y0 : 0);
        const x3 = num() + (relative ? x0 : 0);
        const y3 = num() + (relative ? y0 : 0);
        push({ x0, y0, x1, y1, x2, y2, x3, y3 });
        lastCubic = [x2, y2];
        lastQuad = null;
        break;
      }
      case "S": {
        const x0 = cx;
        const y0 = cy;
        const x1 = lastCubic ? 2 * x0 - lastCubic[0] : x0;
        const y1 = lastCubic ? 2 * y0 - lastCubic[1] : y0;
        const x2 = num() + (relative ? x0 : 0);
        const y2 = num() + (relative ? y0 : 0);
        const x3 = num() + (relative ? x0 : 0);
        const y3 = num() + (relative ? y0 : 0);
        push({ x0, y0, x1, y1, x2, y2, x3, y3 });
        lastCubic = [x2, y2];
        lastQuad = null;
        break;
      }
      case "Q": {
        const x0 = cx;
        const y0 = cy;
        const qx = num() + (relative ? x0 : 0);
        const qy = num() + (relative ? y0 : 0);
        const x3 = num() + (relative ? x0 : 0);
        const y3 = num() + (relative ? y0 : 0);
        push({
          x0,
          y0,
          x1: x0 + (2 / 3) * (qx - x0),
          y1: y0 + (2 / 3) * (qy - y0),
          x2: x3 + (2 / 3) * (qx - x3),
          y2: y3 + (2 / 3) * (qy - y3),
          x3,
          y3,
        });
        lastQuad = [qx, qy];
        lastCubic = null;
        break;
      }
      case "T": {
        const x0 = cx;
        const y0 = cy;
        const qx: number = lastQuad ? 2 * x0 - lastQuad[0] : x0;
        const qy: number = lastQuad ? 2 * y0 - lastQuad[1] : y0;
        const x3 = num() + (relative ? x0 : 0);
        const y3 = num() + (relative ? y0 : 0);
        push({
          x0,
          y0,
          x1: x0 + (2 / 3) * (qx - x0),
          y1: y0 + (2 / 3) * (qy - y0),
          x2: x3 + (2 / 3) * (qx - x3),
          y2: y3 + (2 / 3) * (qy - y3),
          x3,
          y3,
        });
        lastQuad = [qx, qy];
        lastCubic = null;
        break;
      }
      case "A": {
        const x0 = cx;
        const y0 = cy;
        const rx = num();
        const ry = num();
        const rotation = num();
        const largeArc = num() !== 0;
        const sweep = num() !== 0;
        const x = num() + (relative ? x0 : 0);
        const y = num() + (relative ? y0 : 0);
        for (const seg of arcSegs(x0, y0, rx, ry, rotation, largeArc, sweep, x, y)) push(seg);
        lastCubic = null;
        lastQuad = null;
        break;
      }
      case "Z": {
        const sub = top();
        sub.closed = true;
        if (sub.segs.length > 0) {
          const head = sub.segs[0];
          const tail = sub.segs[sub.segs.length - 1];
          // 终点没回到起点时补一段闭合线，采样才不会把缺口算成一段弦。
          if (Math.hypot(tail.x3 - head.x0, tail.y3 - head.y0) > 1e-6) {
            sub.segs.push(lineSeg(tail.x3, tail.y3, head.x0, head.y0));
          }
        }
        cx = startX;
        cy = startY;
        lastCubic = null;
        lastQuad = null;
        break;
      }
      default:
        index += 1;
        break;
    }
  }

  return subs.filter((sub) => sub.segs.length > 0);
}

function cubicAt(seg: CubicSeg, t: number): [number, number] {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return [
    a * seg.x0 + b * seg.x1 + c * seg.x2 + d * seg.x3,
    a * seg.y0 + b * seg.y1 + c * seg.y2 + d * seg.y3,
  ];
}

function sampleSub(sub: SubPath, n: number): MorphSample {
  const xs: number[] = [];
  const ys: number[] = [];
  const lens: number[] = [];
  let total = 0;

  for (const seg of sub.segs) {
    for (let step = 0; step <= FLATTEN; step += 1) {
      const [x, y] = cubicAt(seg, step / FLATTEN);
      if (xs.length > 0) {
        total += Math.hypot(x - xs[xs.length - 1], y - ys[ys.length - 1]);
      }
      xs.push(x);
      ys.push(y);
      lens.push(total);
    }
  }

  const pts = new Float64Array(2 * n);

  if (total < 1e-9 || xs.length < 2) {
    const x = xs[0] ?? 0;
    const y = ys[0] ?? 0;
    for (let i = 0; i < n; i += 1) {
      pts[2 * i] = x;
      pts[2 * i + 1] = y;
    }
    return { pts, closed: sub.closed };
  }

  // 闭合路径分 n 段（不重复首点），开放路径分 n-1 段并保留两个端点。
  const divisions = sub.closed ? n : n - 1;
  let cursor = 0;

  for (let i = 0; i < n; i += 1) {
    const target = (total * i) / divisions;
    while (cursor < lens.length - 2 && lens[cursor + 1] < target) cursor += 1;
    const l0 = lens[cursor];
    const l1 = lens[cursor + 1];
    const f = l1 > l0 ? (target - l0) / (l1 - l0) : 0;
    pts[2 * i] = xs[cursor] + (xs[cursor + 1] - xs[cursor]) * f;
    pts[2 * i + 1] = ys[cursor] + (ys[cursor + 1] - ys[cursor]) * f;
  }

  return { pts, closed: sub.closed };
}

/** 图标 d → 每子路径 N 点的采样集。 */
export function sampleIcon(d: string, n = SAMPLES): MorphSample[] {
  return parsePath(d).map((sub) => sampleSub(sub, n));
}

function centroid(pts: Float64Array): [number, number] {
  const count = pts.length / 2;
  let x = 0;
  let y = 0;
  for (let i = 0; i < count; i += 1) {
    x += pts[2 * i];
    y += pts[2 * i + 1];
  }
  return [x / count, y / count];
}

function centroidDistance(a: Float64Array, b: Float64Array): number {
  const [ax, ay] = centroid(a);
  const [bx, by] = centroid(b);
  return Math.hypot(ax - bx, ay - by);
}

function collapse(pts: Float64Array, to: [number, number]): Float64Array {
  const out = new Float64Array(pts.length);
  for (let i = 0; i < pts.length / 2; i += 1) {
    out[2 * i] = to[0];
    out[2 * i + 1] = to[1];
  }
  return out;
}

interface Aligned {
  aC: Float64Array;
  bT: Float64Array;
  ca: [number, number];
  cb: [number, number];
  theta: number;
  lnSigma: number;
}

/** Procrustes 相似对齐：求把 A 旋转 θ、缩放 σ 后最接近 B 的最小二乘解。 */
function alignPair(a: Float64Array, b: Float64Array): Aligned {
  const n = a.length / 2;
  const ca = centroid(a);
  const cb = centroid(b);

  let dot = 0;
  let cross = 0;
  let normB = 0;
  for (let i = 0; i < n; i += 1) {
    const ax = a[2 * i] - ca[0];
    const ay = a[2 * i + 1] - ca[1];
    const bx = b[2 * i] - cb[0];
    const by = b[2 * i + 1] - cb[1];
    dot += ax * bx + ay * by;
    cross += ax * by - ay * bx;
    normB += bx * bx + by * by;
  }

  const theta = Math.atan2(cross, dot);
  const sigmaRaw =
    normB > 1e-9 ? (dot * Math.cos(theta) + cross * Math.sin(theta)) / normB : 1;
  const sigma = Math.min(SIGMA_MAX, Math.max(SIGMA_MIN, Math.abs(sigmaRaw) || 1));

  const aC = new Float64Array(2 * n);
  const bT = new Float64Array(2 * n);
  const cos = Math.cos(-theta);
  const sin = Math.sin(-theta);

  for (let i = 0; i < n; i += 1) {
    aC[2 * i] = a[2 * i] - ca[0];
    aC[2 * i + 1] = a[2 * i + 1] - ca[1];
    const bx = b[2 * i] - cb[0];
    const by = b[2 * i + 1] - cb[1];
    bT[2 * i] = (bx * cos - by * sin) / sigma;
    bT[2 * i + 1] = (bx * sin + by * cos) / sigma;
  }

  return { aC, bT, ca, cb, theta, lnSigma: Math.log(sigma) };
}

function costMatrix(a: MorphSample[], b: MorphSample[]): number[][] {
  return a.map((left) => b.map((right) => centroidDistance(left.pts, right.pts)));
}

/** 子路径数相等且不超过 6 时穷举全排列；再多就退回贪心。 */
function bestAssignment(cost: number[][]): number[] {
  const size = cost.length;
  if (size <= 6) {
    let best: number[] = [];
    let bestCost = Number.POSITIVE_INFINITY;
    const used = new Array<boolean>(size).fill(false);
    const current = new Array<number>(size).fill(-1);

    const walk = (row: number, sum: number) => {
      if (row === size) {
        if (sum < bestCost) {
          bestCost = sum;
          best = [...current];
        }
        return;
      }
      for (let column = 0; column < size; column += 1) {
        if (used[column]) continue;
        used[column] = true;
        current[row] = column;
        walk(row + 1, sum + cost[row][column]);
        used[column] = false;
      }
    };

    walk(0, 0);
    return best;
  }

  const used = new Array<boolean>(size).fill(false);
  const out = new Array<number>(size).fill(-1);
  for (let row = 0; row < size; row += 1) {
    let pick = -1;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let column = 0; column < size; column += 1) {
      if (used[column]) continue;
      if (cost[row][column] < bestCost) {
        bestCost = cost[row][column];
        pick = column;
      }
    }
    used[pick] = true;
    out[row] = pick;
  }
  return out;
}

/** 构造两个形状之间的形变方案。方案可缓存，只与 (from, to) 有关。 */
export function buildPlan(from: MorphSample[], to: MorphSample[], n = SAMPLES): MorphPlan {
  if (from.length === 0 || to.length === 0) return { items: [], n };

  const pairs: Array<[number, number]> = [];
  const size = Math.min(from.length, to.length);

  if (from.length === to.length) {
    const order = bestAssignment(costMatrix(from, to));
    for (let i = 0; i < size; i += 1) pairs.push([i, order[i]]);
  } else {
    const used = new Array<boolean>(to.length).fill(false);
    for (let i = 0; i < from.length; i += 1) {
      let pick = -1;
      let bestCost = Number.POSITIVE_INFINITY;
      for (let j = 0; j < to.length; j += 1) {
        if (used[j]) continue;
        const distance = centroidDistance(from[i].pts, to[j].pts);
        if (distance < bestCost) {
          bestCost = distance;
          pick = j;
        }
      }
      if (pick >= 0) {
        used[pick] = true;
        pairs.push([i, pick]);
      } else {
        // 源侧多出来的子路径：收缩到目标整体质心。
        pairs.push([i, -1]);
      }
    }
    for (let j = 0; j < to.length; j += 1) {
      if (!used[j]) pairs.push([-1, j]);
    }
  }

  const centerA = centroidOfAll(from);
  const centerB = centroidOfAll(to);

  const items: MorphPlanItem[] = [];
  for (const [sourceIndex, targetIndex] of pairs) {
    const source = sourceIndex >= 0 ? from[sourceIndex] : null;
    const target = targetIndex >= 0 ? to[targetIndex] : null;
    const aPts = source ? source.pts : collapse(target ? target.pts : new Float64Array(2 * n), centerB);
    const bPts = target ? target.pts : collapse(source ? source.pts : new Float64Array(2 * n), centerA);
    const aligned = alignPair(aPts, bPts);
    items.push({
      aC: aligned.aC,
      bT: aligned.bT,
      ca: aligned.ca,
      cb: aligned.cb,
      theta: aligned.theta,
      lnSigma: aligned.lnSigma,
      closed: Boolean(source?.closed && target?.closed),
    });
  }

  return { items, n };
}

function centroidOfAll(samples: MorphSample[]): [number, number] {
  let x = 0;
  let y = 0;
  let count = 0;
  for (const sample of samples) {
    for (let i = 0; i < sample.pts.length; i += 2) {
      x += sample.pts[i];
      y += sample.pts[i + 1];
      count += 1;
    }
  }
  return count > 0 ? [x / count, y / count] : [0, 0];
}

export function allocOutputs(plan: MorphPlan): Float64Array[] {
  return plan.items.map(() => new Float64Array(2 * plan.n));
}

export function interpolate(plan: MorphPlan, t: number, out: Float64Array[]): void {
  for (let k = 0; k < plan.items.length; k += 1) {
    const item = plan.items[k];
    const target = out[k];
    if (!target) continue;
    const n = plan.n;
    const scale = Math.exp(item.lnSigma * t);
    const angle = item.theta * t;
    const cos = Math.cos(angle) * scale;
    const sin = Math.sin(angle) * scale;
    const cx = item.ca[0] + (item.cb[0] - item.ca[0]) * t;
    const cy = item.ca[1] + (item.cb[1] - item.ca[1]) * t;

    for (let i = 0; i < n; i += 1) {
      const px = item.aC[2 * i] + (item.bT[2 * i] - item.aC[2 * i]) * t;
      const py = item.aC[2 * i + 1] + (item.bT[2 * i + 1] - item.aC[2 * i + 1]) * t;
      target[2 * i] = cx + px * cos - py * sin;
      target[2 * i + 1] = cy + px * sin + py * cos;
    }
  }
}

function round(value: number): string {
  return (Math.round(value * 100) / 100).toString();
}

/** 采样点 → 折线 `d`。形变途中只写这里，落定后由调用方写回原始曲线。 */
export function serialize(subs: Float64Array[], closed: boolean[]): string {
  const parts: string[] = [];
  for (let k = 0; k < subs.length; k += 1) {
    const pts = subs[k];
    const count = pts.length / 2;
    if (count === 0) continue;
    parts.push(`M${round(pts[0])} ${round(pts[1])}`);
    for (let i = 1; i < count; i += 1) {
      parts.push(`L${round(pts[2 * i])} ${round(pts[2 * i + 1])}`);
    }
    if (closed[k]) parts.push("Z");
  }
  return parts.join("");
}

/** 一次性求某时刻的形状，用于测试与静态校验。 */
export function morphD(from: string, to: string, t: number, n = SAMPLES): string {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const plan = buildPlan(sampleIcon(from, n), sampleIcon(to, n), n);
  const out = allocOutputs(plan);
  interpolate(plan, t, out);
  return serialize(
    out,
    plan.items.map((item) => item.closed)
  );
}

function attrs(node: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const attribute of Array.from(node.attributes)) out[attribute.name] = attribute.value;
  return out;
}

function number(raw: string | undefined, fallback = 0): number {
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

/**
 * 把一棵 `<svg>` 里的基础图形摊平成 `d`。
 *
 * 之所以从 DOM 读而不是读图标库的数据结构：lucide-react 只导出渲染组件，
 * 解析 `d` 又必须拿到几何；走 DOM 能同时支持任意自定义 svg，也不绑定包内部路径。
 */
export function shapeFromSvg(svg: SVGSVGElement): string {
  const parts: string[] = [];

  for (const node of Array.from(
    svg.querySelectorAll("path,line,circle,ellipse,rect,polyline,polygon")
  )) {
    const tag = node.tagName.toLowerCase();
    const map = attrs(node);

    if (tag === "path") {
      if (map.d) parts.push(map.d);
      continue;
    }

    if (tag === "line") {
      parts.push(`M${number(map.x1)} ${number(map.y1)}L${number(map.x2)} ${number(map.y2)}`);
      continue;
    }

    if (tag === "circle" || tag === "ellipse") {
      const cx = number(map.cx);
      const cy = number(map.cy);
      const rx = tag === "circle" ? number(map.r) : number(map.rx);
      const ry = tag === "circle" ? number(map.r) : number(map.ry);
      if (rx <= 0 || ry <= 0) continue;
      parts.push(
        `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`
      );
      continue;
    }

    if (tag === "rect") {
      const x = number(map.x);
      const y = number(map.y);
      const w = number(map.width);
      const h = number(map.height);
      if (w <= 0 || h <= 0) continue;
      const rx = Math.min(number(map.rx), w / 2);
      const ry = Math.min(number(map.ry || map.rx), h / 2);
      if (rx > 0 && ry > 0) {
        parts.push(
          `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}` +
            `A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}` +
            `V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
        );
        continue;
      }
      parts.push(`M${x} ${y}H${x + w}V${y + h}H${x}Z`);
      continue;
    }

    const points = (map.points ?? "").trim();
    if (!points) continue;
    const coords = points.split(/[\s,]+/).filter(Boolean);
    if (coords.length < 2) continue;
    const head = `M${coords[0]} ${coords[1]}`;
    let tail = "";
    for (let i = 2; i + 1 < coords.length; i += 2) {
      tail += `L${coords[i]} ${coords[i + 1]}`;
    }
    parts.push(tag === "polygon" ? `${head}${tail}Z` : `${head}${tail}`);
  }

  return parts.join(" ");
}
