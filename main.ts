// Rubik's Cube solver, written from scratch for make.fun's
// "Build the best Rubik's Cube solver, 6 December 2026" bounty.
//
// One program answers all 10 cubes of a set in a single run, with short
// solutions in the half-turn metric.
//
// Method: a two-phase search of my own design.
//   Phase 1 drives the cube into the subgroup G1 where every corner and
//   every edge is oriented and the four middle-slice edges sit in the
//   middle slice. It is an iterative-deepening DFS over three coordinates
//   (corner twist 3^7, edge flip 2^11, middle-slice edge positions C(12,4)),
//   pruned by breadth-first tables built at start-up.
//   Phase 2 solves inside G1 with a depth-limited DFS over corner
//   permutation (8!), U/D edge permutation (8!) and middle-slice
//   permutation (4!), pruned by two more breadth-first tables. The whole
//   search runs against three axes in turn (the U/D, F/B and R/L axes, by
//   relabelling the cube), and the shortest solution of the three wins.
//   The search counts nodes, never the clock, so two runs of the program
//   write the same bytes. Only Node built-ins are used; nothing is
//   installed and nothing is read from outside this repository.
//
// The cube model (54-letter facelet string in Kociemba order, faces
// U,R,F,D,L,B, and the 18 face turns) follows the competition kit's
// generator/subject/cube.mjs, which defines the puzzle itself.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';

// The six face turns as cubie permutations and orientation changes.
// cp/co describe the 8 corners, ep/eo the 12 edges; applying a turn T to a
// cube C gives C'.cp[i] = C.cp[T.cp[i]], C'.co[i] = (C.co[T.cp[i]] + T.co[i]) % 3,
// and the same for edges mod 2. These six turns are the puzzle's definition.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose two turns: apply A, then B.
function composeTurn(A, B) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = A.cp[B.cp[i]]; co[i] = (A.co[B.cp[i]] + B.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = A.ep[B.ep[i]]; eo[i] = (A.eo[B.ep[i]] + B.eo[i]) % 2; }
  return { cp, co, ep, eo };
}

const IDENTITY_TURN = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

// The 18 moves: move m = face * 3 + power, power 0 a quarter turn, 1 a half
// turn, 2 a counter-clockwise quarter turn.
const MOVES = [];
for (let face = 0; face < 6; face++) {
  for (let power = 0; power < 3; power++) {
    let t = IDENTITY_TURN;
    for (let k = 0; k <= power; k++) t = composeTurn(t, BASIC[face]);
    MOVES.push(t);
  }
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A cube in cubie form.
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

function applyMove(c, m) {
  const T = MOVES[m];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[T.cp[i]]; co[i] = (c.co[T.cp[i]] + T.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[T.ep[i]]; eo[i] = (c.eo[T.ep[i]] + T.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet positions of each corner and edge cubie (Kociemba order, faces
// U,R,F,D,L,B, nine facelets each, row by row as seen from outside).
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a 54-letter facelet string names, or null when it names none.
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) CNK[n][k] = (k < 0 || k > n) ? 0 : FACT[n] / (FACT[k] * FACT[n - k]);
}

// Corner twist: co[0..6] as a base-3 number (co[7] is fixed by the sum).
function twistOf(c) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i];
  return t;
}
function cubeFromTwist(t) {
  const c = solvedCube();
  let sum = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = t % 3; sum += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

// Edge flip: eo[0..10] as a binary number (eo[11] is fixed by the parity).
function flipOf(c) {
  let r = 0;
  for (let i = 10; i >= 0; i--) r = r * 2 + c.eo[i];
  return r;
}
function cubeFromFlip(fl) {
  const c = solvedCube();
  let sum = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = fl % 2; sum += c.eo[i]; fl = (fl / 2) | 0; }
  c.eo[11] = sum % 2;
  return c;
}

// Middle-slice coordinate: which 4 of the 12 edge positions hold the slice
// edges FR, FL, BL, BR (edges 8..11), as a combinadic number 0..494,
// counted so the solved cube is 0.
function sliceOf(c) {
  let idx = 0, k = 0;
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] >= 8) { idx += CNK[i][k + 1]; k++; }
  }
  return 494 - idx;
}
function cubeFromSlice(s) {
  const c = solvedCube();
  const pos = [];
  let rest = 494 - s;
  for (let k = 3; k >= 0; k--) {
    let p = 11;
    while (CNK[p][k + 1] > rest) p--;
    pos.push(p);
    rest -= CNK[p][k + 1];
  }
  pos.sort((a, b) => a - b);
  // Place the slice edges at those positions in order; the other edges fill
  // the remaining positions in increasing order.
  const ep = new Array(12);
  let si = 0, oi = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) { ep[i] = 8 + si; si++; }
    else { ep[i] = oi; oi++; }
  }
  c.ep = ep;
  return c;
}

// Corner permutation: Lehmer code of cp, 0..40319.
function cornerPermOf(c) {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
function cubeFromCornerPerm(p) {
  const c = solvedCube();
  const pool = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const d = (p / FACT[7 - i]) | 0;
    c.cp[i] = pool.splice(d, 1)[0];
    p -= d * FACT[7 - i];
  }
  return c;
}

// U/D edge permutation: Lehmer code of ep[0..7], 0..40319.
function udEdgePermOf(c) {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.ep[j] < c.ep[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
function cubeFromUdEdgePerm(p) {
  const c = solvedCube();
  const pool = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const d = (p / FACT[7 - i]) | 0;
    c.ep[i] = pool.splice(d, 1)[0];
    p -= d * FACT[7 - i];
  }
  return c;
}

// Middle-slice permutation: Lehmer code of ep[8..11] (values 8..11), 0..23.
function slicePermOf(c) {
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (c.ep[8 + j] < c.ep[8 + i]) smaller++;
    idx += smaller * FACT[3 - i];
  }
  return idx;
}
function cubeFromSlicePerm(p) {
  const c = solvedCube();
  const pool = [8, 9, 10, 11];
  for (let i = 0; i < 4; i++) {
    const d = (p / FACT[3 - i]) | 0;
    c.ep[8 + i] = pool.splice(d, 1)[0];
    p -= d * FACT[3 - i];
  }
  return c;
}

// ---------------------------------------------------------------------------
// Move tables (built once at start-up by applying moves to cubes)
// ---------------------------------------------------------------------------

function buildMoveTable(size, decode, encode, moves) {
  const table = new Uint16Array(size * moves.length);
  for (let v = 0; v < size; v++) {
    for (let j = 0; j < moves.length; j++) {
      const c = decode(v);
      applyMove(c, moves[j]);
      table[v * moves.length + j] = encode(c);
    }
  }
  return table;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase 2 moves only: quarter and half turns of U and D, half turns of the rest.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

const twistMove = buildMoveTable(2187, cubeFromTwist, twistOf, ALL_MOVES);
const flipMove = buildMoveTable(2048, cubeFromFlip, flipOf, ALL_MOVES);
const sliceMove = buildMoveTable(495, cubeFromSlice, sliceOf, ALL_MOVES);
const cornerPermMove = buildMoveTable(40320, cubeFromCornerPerm, cornerPermOf, P2_MOVES);
const udEdgePermMove = buildMoveTable(40320, cubeFromUdEdgePerm, udEdgePermOf, P2_MOVES);
const slicePermMove = buildMoveTable(24, cubeFromSlicePerm, slicePermOf, P2_MOVES);

// ---------------------------------------------------------------------------
// Pruning tables: breadth-first distances over pairs of coordinates.
// dist[a * sizeB + b] is the shortest distance from solved; 255 = unseen
// (never happens: every table is fully reachable).
// ---------------------------------------------------------------------------

function bfsPair(sizeA, sizeB, moveA, moveB, nMoves) {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  dist[0] = 0;
  queue[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s - a * sizeB;
    const d = dist[s] + 1;
    const baseA = a * nMoves, baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (dist[ns] === 255) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}

const sliceFlipPrun = bfsPair(495, 2048, sliceMove, flipMove, 18);
const sliceTwistPrun = bfsPair(495, 2187, sliceMove, twistMove, 18);
const twistFlipPrun = bfsPair(2187, 2048, twistMove, flipMove, 18);
const cornerSlicePrun = bfsPair(40320, 24, cornerPermMove, slicePermMove, 10);
const edgeSlicePrun = bfsPair(40320, 24, udEdgePermMove, slicePermMove, 10);

// ---------------------------------------------------------------------------
// Search. Budgets are counted in nodes, never in wall-clock time, so two
// runs write the same bytes.
// ---------------------------------------------------------------------------

const NODES_PER_CUBE = 3000000;
// A single phase-2 call never gets more than this: one bad G1 state must not
// eat the cube's whole budget.
const NODES_PER_PHASE2_CALL = 100000;
let nodes = 0;
let nodeLimit = 0;
let aborted = false;
// Nodes spent inside the current phase-2 call, and whether it hit its cap.
let p2nodes = 0;
let p2capped = false;

function countNode() {
  if (++nodes > nodeLimit) aborted = true;
}

let bestLen = Infinity;
let bestSol = null;
let startCube = null;
const path1 = []; // phase-1 moves of the current search branch
const path2 = []; // phase-2 moves of the current search branch

// Phase-2 heuristic: max of the two BFS tables.
function h2(cp, ep, sp) {
  const a = cornerSlicePrun[cp * 24 + sp];
  const b = edgeSlicePrun[ep * 24 + sp];
  return a > b ? a : b;
}

// Phase-2 DFS: solve the G1 state (cp, ep, sp) within `rem` moves.
// Returns true when a solution is found (moves in path2).
function dfs2(cp, ep, sp, rem, prevFace) {
  if (aborted || p2capped) return false;
  if (++p2nodes > NODES_PER_PHASE2_CALL) { p2capped = true; return false; }
  countNode();
  if (aborted) return false;
  const h = h2(cp, ep, sp);
  if (h > rem) return false;
  if (h === 0) return true;
  for (let j = 0; j < 10; j++) {
    const m = P2_MOVES[j];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && (face ^ prevFace) === 3 && prevFace > face) continue;
    path2.push(m);
    if (dfs2(cornerPermMove[cp * 10 + j], udEdgePermMove[ep * 10 + j], slicePermMove[sp * 10 + j], rem - 1, face)) return true;
    path2.pop();
    if (aborted || p2capped) return false;
  }
  return false;
}

// Phase 2 as one depth-limited DFS, up to maxDepth moves: it returns the
// first solution it finds, not necessarily the shortest one for this leaf,
// so many more leaves can be tried in the same budget. Returns the move
// list, or null when no solution fits (or the call hit its node cap).
function phase2(cp, ep, sp, maxDepth) {
  p2nodes = 0;
  p2capped = false;
  path2.length = 0;
  if (dfs2(cp, ep, sp, maxDepth, -1)) return path2.slice();
  return null;
}

// The most promising phase-1 leaf seen so far (smallest phase-2 heuristic),
// kept as a fallback so a cube always gets some solution.
let fallbackLeaf = null;

// Called for every phase-1 solution: replay the phase-1 moves, then try to
// solve the resulting G1 state with a phase-2 search short enough to beat
// the best total found so far. While no solution exists yet, phase 2 is
// capped at 14 moves: a leaf that needs more is skipped in favour of the
// next leaf, of which there are thousands.
function considerPhase1Leaf() {
  const c = cloneCube(startCube);
  for (const m of path1) applyMove(c, m);
  const cp = cornerPermOf(c);
  const ep = udEdgePermOf(c);
  const sp = slicePermOf(c);
  const h = h2(cp, ep, sp);
  if (fallbackLeaf === null || h < fallbackLeaf.h) {
    fallbackLeaf = { moves: path1.slice(), cp, ep, sp, h };
  }
  const maxD2 = bestLen === Infinity ? 14 : bestLen - path1.length - 1;
  if (maxD2 < h) return;
  const sol2 = phase2(cp, ep, sp, maxD2);
  if (sol2 !== null) {
    bestLen = path1.length + sol2.length;
    bestSol = path1.concat(sol2);
  }
}

// Phase-1 DFS: reach G1 (twist 0, flip 0, slice 0) within `rem` moves.
function dfs1(t, fl, s, rem, prevFace) {
  if (aborted) return;
  countNode();
  if (aborted) return;
  const a = sliceFlipPrun[s * 2048 + fl];
  const b = sliceTwistPrun[s * 2187 + t];
  const cc = twistFlipPrun[t * 2048 + fl];
  const h = a > b ? (a > cc ? a : cc) : (b > cc ? b : cc);
  if (h > rem) return;
  if (rem === 0) {
    if (h === 0) considerPhase1Leaf();
    return;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && (face ^ prevFace) === 3 && prevFace > face) continue;
    path1.push(m);
    dfs1(twistMove[t * 18 + m], flipMove[fl * 18 + m], sliceMove[s * 18 + m], rem - 1, face);
    path1.pop();
    if (aborted) return;
  }
}

function solveCube(cube) {
  startCube = cube;
  bestLen = Infinity;
  bestSol = null;
  fallbackLeaf = null;
  nodes = 0;
  nodeLimit = NODES_PER_CUBE;
  aborted = false;
  const t0 = twistOf(cube);
  const f0 = flipOf(cube);
  const s0 = sliceOf(cube);
  const h1 = Math.max(
    sliceFlipPrun[s0 * 2048 + f0],
    sliceTwistPrun[s0 * 2187 + t0],
    twistFlipPrun[t0 * 2048 + f0],
  );
  // Phase-1 depth is at most 12 for any cube; stop early once the total
  // cannot improve, or once it is already at 16 moves (full marks against
  // the highest par, and at most a small gain below it).
  for (let d1 = h1; d1 <= 12 && d1 < bestLen && bestLen > 16; d1++) {
    path1.length = 0;
    dfs1(t0, f0, s0, d1, -1);
    if (aborted) break;
  }
  // Fallback: if nothing was found (every phase-2 call capped out), solve
  // the most promising leaf seen, allowing the full 18 phase-2 moves, with
  // a fresh node allowance of its own.
  if (bestSol === null && fallbackLeaf !== null) {
    nodeLimit = nodes + 500000;
    aborted = false;
    const sol2 = phase2(fallbackLeaf.cp, fallbackLeaf.ep, fallbackLeaf.sp, 18);
    if (sol2 !== null) {
      bestLen = fallbackLeaf.moves.length + sol2.length;
      bestSol = fallbackLeaf.moves.concat(sol2);
    }
  }
  return bestSol;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations: relabel a facelet string by a face map phi, so the
// same two-phase search runs against a different axis. G1 is defined with
// respect to the U/D axis, so rotating the cube makes the search see a
// different subgroup, and a different set of solutions; the best of the
// three axes wins. phi is an array of 6 face indices: phi[old] = new.
// ---------------------------------------------------------------------------

function relabelFacelets(str, phi) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * phi[i] + 4] = FACES[phi[i]];
  const faceOf = (ch) => FACES[phi[FACES.indexOf(ch)]];
  for (let i = 0; i < 8; i++) {
    const target = [...CORNER_COLOR[i]].map(faceOf).sort().join('');
    const j = CORNER_COLOR.findIndex((cc) => [...cc].sort().join('') === target);
    for (let k = 0; k < 3; k++) {
      const c = CORNER_COLOR[i][k];
      const k2 = CORNER_COLOR[j].indexOf(faceOf(c));
      out[CORNER_FACELET[j][k2]] = faceOf(str[CORNER_FACELET[i][k]]);
    }
  }
  for (let i = 0; i < 12; i++) {
    const target = [...EDGE_COLOR[i]].map(faceOf).sort().join('');
    const j = EDGE_COLOR.findIndex((ec) => [...ec].sort().join('') === target);
    for (let k = 0; k < 2; k++) {
      const c = EDGE_COLOR[i][k];
      const k2 = EDGE_COLOR[j].indexOf(faceOf(c));
      out[EDGE_FACELET[j][k2]] = faceOf(str[EDGE_FACELET[i][k]]);
    }
  }
  return out.join('');
}

// Inverse face map.
function invPhi(phi) {
  const inv = new Array(6);
  for (let i = 0; i < 6; i++) inv[phi[i]] = i;
  return inv;
}

// Map a move number from the rotated frame back to the original frame: the
// face relabels by the inverse map, the turn direction is unchanged.
function unmapMove(m, inv) {
  const face = (m / 3) | 0;
  return inv[face] * 3 + (m % 3);
}

const AXES = [
  [0, 1, 2, 3, 4, 5], // identity: U/D axis
  [5, 1, 0, 2, 4, 3], // F/B axis (U->B, F->U, D->F, B->D)
  [4, 0, 2, 1, 3, 5], // R/L axis (U->L, R->U, D->R, L->D)
];

// ---------------------------------------------------------------------------
// Driver: read /input/<id>/cube.txt, write /output/<id>/solution.txt.
// ---------------------------------------------------------------------------

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT_DIR).sort()) {
  const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
  const cube = cubeFromFacelets(facelets);
  let best = null;
  if (cube !== null) {
    for (const phi of AXES) {
      const relabeled = relabelFacelets(facelets, phi);
      const rc = cubeFromFacelets(relabeled);
      const sol = solveCube(rc);
      if (sol === null) continue;
      const inv = invPhi(phi);
      const mapped = sol.map((m) => unmapMove(m, inv));
      // Verify the mapped-back solution solves the original cube before
      // trusting it: a bad relabelling must never produce a wrong answer.
      const check = cloneCube(cube);
      for (const m of mapped) applyMove(check, m);
      if (!isSolved(check)) continue;
      if (best === null || mapped.length < best.length) best = mapped;
      if (best.length <= 16) break;
    }
  }
  const text = best === null ? '\n' : best.map(moveName).join(' ') + '\n';
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), text);
}
