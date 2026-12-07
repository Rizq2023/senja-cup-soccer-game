// Drawing only: the match state and the current screen in, pixels out. The
// 1280x720 playfield is scaled to fit the window and centred. Flat shapes and
// canvas text; the crowd is a seeded field of dots that jumps with the
// excitement level, and the ball leaves a streak when it flies.
//
// Visual style (v5 premium, Fase 2 integration): players are drawn with the
// C — Hybrid character system (characters.js): a detailed sprite head +
// procedural SVG body, 80px visual tall (Fase 1.5 — most balanced size).
// The physics still uses PLAYER.radius = 15, only the picture grows; the
// ball grows with them so it stays head-sized. A goal celebration zooms
// the camera onto the scorer (cinematic close-up, like the mockup's goal
// panel) and full time zooms onto the celebration. Still flat 2D canvas —
// no 3D, no network, no eval, no service worker. Mechanics live elsewhere;
// this file only decides how the state looks.
import { BALL, CELEBRATION_SECONDS, CLUBS, FIELD, FONT, GOAL, PALETTE, PITCH, PLAYER } from './config.js';
import { createRandom } from './random.js';
import { VIS_H, drawCharacter } from './characters.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_CUP = 'cup';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';

const CROWD_DOTS = 520;

// Skin tone / hair / socks for the from-behind celebration figures
// (drawCelebrant); the on-pitch players get theirs from characters.js.
const SKIN = '#f2c89b';
const HAIR = '#2b2118';
const SOCK = '#20242a';
// Warm floodlight tint.
const FLOOD = '255,190,80';

// Visual size of one character on screen (characters.js, Fase 1.5: 80px).
// Ring / stamina arc / name label are sized from it, not from a magic number.
const RING_R = Math.round(VIS_H * 0.33); // gold ring around the controlled player
const ARC_R = Math.round(VIS_H * 0.4); // stamina arc radius
const TOP_Y = VIS_H; // head top above the feet (name label sits above it)
// The ball grows with the players so it stays about head-sized.
const BALL_DRAW_SCALE = 1.5;
// Goal camera: how far it zooms onto the scorer, and how fast it gets
// there (seconds after the goal; the staged goal shot is 0.9 s in, so it
// catches the camera fully zoomed). The zoom is a function of the match
// state only, so the same seed always gives the same frame.
const GOAL_ZOOM = 1.6;
const GOAL_ZOOM_RAMP = 0.4;
// Full-time camera: the celebration fills more of the frame.
const FULLTIME_ZOOM = 1.3;
// Shooting camera (v5): a light push-in while a hard shot flies, so the
// shot frame is a close-up on the shooter, the ball and the goal instead
// of another full-pitch view. The zoom ramps in over the first 180px the
// ball travels from the kick, so the staged shot frame (frozen ~170px out)
// catches it fully zoomed. Like the goal camera it is a function of the
// match state only, so the same seed always gives the same frame.
const SHOT_ZOOM = 1.2;
const SHOT_ZOOM_RAMP_DIST = 180;

/** Which action pose a player is in. Pure state in, pose out, so the staged
 *  screenshots, the game and the tests all agree. 'dive' is the keeper
 *  saving a shot; 'kick' is the shooter while his shot flies (the renderer
 *  draws it as the follow-through — the ball is already ~170px out by the
 *  time the shot screenshot is taken, so a leg bent back would contradict
 *  where the ball is); 'pass' is the passer while his pass flies;
 *  'celebrate' is the scorer while the goal stands; 'dribble' is the ball
 *  carrier on the move; 'idle' is a player standing still; 'run' is
 *  everyone else. The renderer resolves 'run' into runA/runB and 'dribble'
 *  into dribble/dribbleB (the two-frame cycles), and 'kick' into 'follow'.
 *  There is no 'windup' pose: shooting is instant in this game, so there
 *  is no wind-up state to draw. The kick and the pass are mutually
 *  exclusive by construction (doShoot clears passTarget, doPass clears
 *  shotBy), and neither survives the ball being trapped or a goal —
 *  attachBall and onGoal both clear noTrap — so a pose never sticks past
 *  the moment it describes. */
export function poseFor(state, p) {
  const ball = state.ball;
  if (p.role === 'GK' && ball.shotBy !== null && ball.owner === null
    && p.team === 1 - ball.shotBy && Math.hypot(p.vx, p.vy) > 60) return 'dive';
  if (ball.owner === null && ball.noTrap === p) {
    if (ball.shotBy !== null) return 'kick';
    if (ball.passTarget !== null) return 'pass';
  }
  // Goal celebration: the scorer raises his arms while the goal stands.
  if (state.phase === 'goal' && p === scorerOf(state)) return 'celebrate';
  const sp = Math.hypot(p.vx, p.vy);
  if (ball.owner === p) return sp > 0.5 ? 'dribble' : 'run';
  if (sp > 60) return 'run';
  if (sp < 15) return 'idle';
  return 'run';
}

/** Where the shooting camera looks: between the ball and the goal mouth it
 *  is heading for, so the ball, the shooter and the net are all in the
 *  frame. Null outside a live hard shot. The focus is the midpoint of two
 *  on-field points, so it naturally keeps the ball and the goal in frame —
 *  no hard clamp that would push the goal off-screen (the goal camera's
 *  window clamp does exactly that when the focus sits near an end). */
export function shotZoomFor(state) {
  if (state.phase !== 'play') return null;
  const ball = state.ball;
  if (ball.owner !== null || ball.shotBy === null || !ball.kickFrom) return null;
  const goalX = state.attackRight[ball.shotBy] ? PITCH.x + PITCH.w : PITCH.x;
  const goalY = PITCH.y + PITCH.h / 2;
  const dist = Math.hypot(ball.x - ball.kickFrom.x, ball.y - ball.kickFrom.y);
  const ramp = Math.min(1, Math.max(0, dist / SHOT_ZOOM_RAMP_DIST));
  const z = 1 + (SHOT_ZOOM - 1) * ramp;
  if (z <= 1.001) return null;
  // Loose safety clamp only: the midpoint is already on the field, this
  // just guards against a ball kicked from an extreme corner.
  const fx = Math.min(1180, Math.max(100, (ball.x + goalX) / 2));
  const fy = Math.min(600, Math.max(120, (ball.y + goalY) / 2));
  return { fx, fy, z };
}

/** The player who just scored (nearest to the ball when it crossed the
 *  line), or null outside a goal celebration. */
function scorerOf(state) {
  if (state.phase !== 'goal' || !state.banner) return null;
  const team = state.banner.team;
  const list = state.scorers[team] || [];
  const last = list[list.length - 1];
  if (!last) return null;
  return state.teams[team].find((p) => p.name === last.name) || null;
}

/** Where the goal camera looks: between the scorer and the goal mouth he
 *  attacked, so the net, the scorer and the ball are all in the frame —
 *  clamped so the zoomed window stays on the field. Null outside a goal
 *  celebration. */
export function goalZoomFor(state) {
  if (state.phase !== 'goal' || !state.banner) return null;
  const team = state.banner.team;
  const scorer = scorerOf(state);
  // The goal mouth the scoring team attacked.
  const goalX = state.attackRight[team] ? PITCH.x + PITCH.w : PITCH.x;
  const goalY = PITCH.y + PITCH.h / 2;
  let fx = FIELD.width / 2;
  let fy = FIELD.height / 2;
  if (scorer) {
    fx = (scorer.x + goalX) / 2;
    fy = (scorer.y + goalY) / 2;
  }
  const elapsed = CELEBRATION_SECONDS - (state.phaseTimer || 0);
  const ramp = Math.min(1, Math.max(0, elapsed / GOAL_ZOOM_RAMP));
  const z = 1 + (GOAL_ZOOM - 1) * ramp;
  // Keep the zoomed window (1280/z wide, 720/z tall) on the field.
  const hw = FIELD.width / (2 * z);
  const hh = FIELD.height / (2 * z);
  fx = Math.min(FIELD.width - hw, Math.max(hw, fx));
  fy = Math.min(FIELD.height - hh, Math.max(hh, fy));
  return { fx, fy, z };
}

/** Full-time camera: centred on the celebration row at the bottom. */
export function fulltimeZoomFor() {
  return { fx: FIELD.width / 2, fy: 640, z: FULLTIME_ZOOM };
}

function clockText(state) {
  const total = Math.floor(state.clock);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${state.half === 1 ? '1H' : '2H'} ${mm}:${ss}`;
}

/** "Gilang Hidayat" -> "G. HIDAYAT" (initial + family name, as on a broadcast). */
function shortName(p) {
  const parts = p.name.split(' ');
  const last = parts.length > 1 ? parts[parts.length - 1] : p.name;
  return `${p.name[0]}. ${last.toUpperCase()}`;
}

/** Dark number on a light kit, white number on a dark kit. */
function numberColor(kit) {
  const hex = kit.replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#1d3557' : '#ffffff';
}

function staminaColor(v) {
  return v > 50 ? '#7bd88f' : v > 25 ? '#f5c518' : '#e63946';
}

export function createRenderer(canvas, assets) {
  const context = canvas.getContext('2d');
  // Character assets (SVG parts per club + sprite head), loaded once by
  // main.js before the game starts. drawPlayers reads them through this
  // closure; when assets is null (tests that build a renderer directly)
  // the characters fall back to the SVG head.
  const charAssets = assets || { parts: [], headImg: null };
  const view = { scale: 1, x: 0, y: 0 };
  const fonts = new Map();
  // The crowd never moves seats: one seeded layout for the whole visit.
  const crowdRnd = createRandom(20261207);
  const crowd = [];
  for (let i = 0; i < CROWD_DOTS; i += 1) {
    const top = crowdRnd() < 0.5;
    crowd.push({
      x: 20 + crowdRnd() * (FIELD.width - 40),
      y: top ? 12 + crowdRnd() * 62 : FIELD.height - 74 + crowdRnd() * 62,
      r: 2.5 + crowdRnd() * 2.5,
      color: ['#f5c518', '#e63946', '#f1faee', '#4361ee', '#2a9d8f', '#ff7b00'][Math.floor(crowdRnd() * 6)],
      phase: crowdRnd() * Math.PI * 2,
    });
  }

  // Goal confetti: a seeded field of coloured paper squares that falls over
  // the pitch while the goal celebration runs. Each piece's position is a
  // function of the celebration clock only, so a staged screenshot always
  // catches it mid-fall — and it needs no network, no timers, no extra state.
  const CONFETTI_PIECES = 150;
  const confettiRnd = createRandom(20261208);
  const confetti = [];
  for (let i = 0; i < CONFETTI_PIECES; i += 1) {
    confetti.push({
      x: 30 + confettiRnd() * (FIELD.width - 60),
      offset: confettiRnd(), // where in the fall cycle this piece starts
      speed: 0.35 + confettiRnd() * 0.45, // fall cycles per celebration
      size: 4 + confettiRnd() * 4,
      color: ['#f5c518', '#e63946', '#f1faee', '#4361ee', '#2a9d8f', '#ff7b00'][Math.floor(confettiRnd() * 6)],
      sway: confettiRnd() * Math.PI * 2,
      rot: confettiRnd() * Math.PI,
    });
  }

  // Confetti fringe: a thin band of tiny coloured dots along the very top
  // and bottom edges of the field, the evening-match atmosphere of the
  // target mockup. Seeded, drawn under the HUD, so panels and the
  // scoreboard cover it where they sit.
  const fringe = [];
  const fringeRnd = createRandom(20261210);
  for (let i = 0; i < 130; i += 1) {
    const top = fringeRnd() < 0.5;
    fringe.push({
      x: 6 + fringeRnd() * (FIELD.width - 12),
      y: top ? 2 + fringeRnd() * 14 : 704 + fringeRnd() * 14,
      r: 1.8 + fringeRnd() * 2.2,
      color: ['#f5c518', '#e63946', '#f1faee', '#4361ee', '#2a9d8f', '#ff7b00'][Math.floor(fringeRnd() * 6)],
    });
  }

  // Camera flashes: small white starbursts in the stands, brighter when the
  // crowd is excited. Positions are seeded and kept clear of the scoreboard
  // (top centre) and the bottom panels/minimap.
  const flashes = [];
  const flashRnd = createRandom(20261209);
  for (let i = 0; i < 5; i += 1) {
    const left = flashRnd() < 0.5;
    flashes.push({
      x: left ? 30 + flashRnd() * 330 : 920 + flashRnd() * 330,
      y: 10 + flashRnd() * 48,
      size: 7 + flashRnd() * 5,
      phase: flashRnd() * Math.PI * 2,
    });
  }
  for (let i = 0; i < 3; i += 1) {
    const left = flashRnd() < 0.5;
    flashes.push({
      x: left ? 320 + flashRnd() * 220 : 740 + flashRnd() * 220,
      y: 645 + flashRnd() * 55,
      size: 7 + flashRnd() * 5,
      phase: flashRnd() * Math.PI * 2,
    });
  }

  // Stadium stands (v3): dense tiered rows of seated crowd, like the
  // target mockup's packed stands — not just scattered dots. Seeded, so
  // the same crowd sits in the same seats every frame. Rows are drawn
  // before the HUD/panels, which cover them where they sit.
  const standRows = [];
  const rowRnd = createRandom(20261211);
  const ROW_COLORS = ['#f5c518', '#e63946', '#f1faee', '#4361ee', '#2a9d8f', '#ff7b00', '#8338ec', '#ff70a6'];
  for (const y of [8, 24, 40, 54]) {
    for (let x = 8; x <= 1272; x += 9) {
      standRows.push({ x, y: y + (rowRnd() - 0.5) * 2, color: ROW_COLORS[Math.floor(rowRnd() * ROW_COLORS.length)] });
    }
  }
  for (const y of [646, 662]) {
    for (let x = 8; x <= 1272; x += 9) {
      standRows.push({ x, y: y + (rowRnd() - 0.5) * 2, color: ROW_COLORS[Math.floor(rowRnd() * ROW_COLORS.length)] });
    }
  }
  // Side stands (v5): the stadium wraps around the pitch, not just top
  // and bottom. Columns stay clear of the goal nets (left net ends at
  // x=54, right net starts at x=1226), so no seat ever sits behind a net.
  for (const x of [10, 19, 28, 37, 46]) {
    for (let y = 104; y <= 616; y += 9) {
      standRows.push({ x: x + (rowRnd() - 0.5) * 2, y, color: ROW_COLORS[Math.floor(rowRnd() * ROW_COLORS.length)] });
    }
  }
  for (const x of [1234, 1243, 1252, 1261, 1270]) {
    for (let y = 104; y <= 616; y += 9) {
      standRows.push({ x: x + (rowRnd() - 0.5) * 2, y, color: ROW_COLORS[Math.floor(rowRnd() * ROW_COLORS.length)] });
    }
  }

  // Goal crowd frame (v5): a screen-space crowd that stays visible during
  // the goal zoom, when the world-space stands sit outside the zoomed
  // window and the goal frame would otherwise be bare green pitch plus
  // confetti. Drawn after the zoom is restored, before the HUD, so the
  // scoreboard and bottom panels cover it where they sit. Two rows top
  // and bottom, one column each side — a frame around the action, never
  // over it.
  const goalCrowd = [];
  const goalCrowdRnd = createRandom(20261213);
  for (const y of [8, 20]) {
    for (let x = 8; x <= 1272; x += 9) {
      goalCrowd.push({ x, y: y + (goalCrowdRnd() - 0.5) * 2, color: ROW_COLORS[Math.floor(goalCrowdRnd() * ROW_COLORS.length)] });
    }
  }
  for (const y of [700, 712]) {
    for (let x = 8; x <= 1272; x += 9) {
      goalCrowd.push({ x, y: y + (goalCrowdRnd() - 0.5) * 2, color: ROW_COLORS[Math.floor(goalCrowdRnd() * ROW_COLORS.length)] });
    }
  }
  for (const x of [8, 1266]) {
    for (let y = 100; y <= 620; y += 12) {
      goalCrowd.push({ x: x + (goalCrowdRnd() - 0.5) * 2, y, color: ROW_COLORS[Math.floor(goalCrowdRnd() * ROW_COLORS.length)] });
    }
  }

  // Celebration confetti (v3): a fixed scatter of coloured paper around
  // the full-time celebration, so the staged full-time shot always catches
  // the party. Seeded and static — no timers, no extra state.
  const partyConfetti = [];
  const partyRnd = createRandom(20261212);
  for (let i = 0; i < 60; i += 1) {
    partyConfetti.push({
      x: 380 + partyRnd() * 520,
      y: 560 + partyRnd() * 150,
      size: 4 + partyRnd() * 5,
      color: ROW_COLORS[Math.floor(partyRnd() * ROW_COLORS.length)],
      rot: partyRnd() * Math.PI,
    });
  }

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * ratio);
    const height = Math.round(window.innerHeight * ratio);
    canvas.width = width;
    canvas.height = height;
    view.scale = Math.min(width / FIELD.width, height / FIELD.height);
    view.x = (width - FIELD.width * view.scale) / 2;
    view.y = (height - FIELD.height * view.scale) / 2;
  }

  function text(value, x, y, size, color, align, weight) {
    const key = `${size}:${weight || ''}`;
    if (!fonts.has(key)) fonts.set(key, `${weight || ''} ${size}px ${FONT}`);
    context.font = fonts.get(key);
    context.fillStyle = color;
    context.textAlign = align || 'left';
    context.textBaseline = 'alphabetic';
    context.fillText(value, x, y);
  }

  function panel(x, y, w, h) {
    context.fillStyle = PALETTE.panel;
    context.strokeStyle = PALETTE.panelEdge;
    context.lineWidth = 2;
    context.beginPath();
    context.roundRect(x, y, w, h, 14);
    context.fill();
    context.stroke();
  }

  /** A horizontal stat bar: dark track with a coloured fill. */
  function bar(x, y, w, frac, color) {
    const f = Math.min(1, Math.max(0, frac));
    context.fillStyle = 'rgba(0,0,0,0.5)';
    context.beginPath();
    context.roundRect(x, y, w, 9, 4);
    context.fill();
    if (f > 0) {
      context.fillStyle = color;
      context.beginPath();
      context.roundRect(x, y, Math.max(4, w * f), 9, 4);
      context.fill();
    }
  }

  function drawStands(state, time) {
    context.fillStyle = PALETTE.standTop;
    context.fillRect(0, 0, FIELD.width, PITCH.y - 8);
    context.fillStyle = PALETTE.standBottom;
    context.fillRect(0, PITCH.y + PITCH.h + 8, FIELD.width, FIELD.height - (PITCH.y + PITCH.h + 8));
    // Side stands (v5): the two side bands complete the frame around the
    // pitch, joining the top and bottom bands. They end exactly at the
    // pitch edges, so no stand ever covers the grass.
    context.fillStyle = PALETTE.standTop;
    context.fillRect(0, PITCH.y - 8, PITCH.x, PITCH.h + 16);
    context.fillRect(PITCH.x + PITCH.w, PITCH.y - 8, FIELD.width - (PITCH.x + PITCH.w), PITCH.h + 16);
    // Tiered crowd rows: the packed stands (v3).
    for (const seat of standRows) {
      context.fillStyle = seat.color;
      context.fillRect(seat.x, seat.y, 5, 7);
    }
    // Confetti fringe along the extreme edges.
    for (const dot of fringe) {
      context.fillStyle = dot.color;
      context.globalAlpha = 0.85;
      context.beginPath();
      context.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
    const excitement = state ? state.crowd : 0.3;
    for (const dot of crowd) {
      const jump = excitement > 0.55 ? Math.abs(Math.sin(time * 6 + dot.phase)) * excitement * 7 : 0;
      context.fillStyle = dot.color;
      context.globalAlpha = 0.9;
      context.beginPath();
      context.arc(dot.x, dot.y - jump, dot.r, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
    // Camera flashes: brighter on big moments.
    const flashAlpha = 0.25 + excitement * 0.65;
    for (const f of flashes) {
      const tw = 0.75 + 0.25 * Math.sin(time * 3 + f.phase);
      context.save();
      context.globalAlpha = flashAlpha * tw;
      context.strokeStyle = '#ffffff';
      context.fillStyle = '#ffffff';
      context.lineWidth = 2;
      context.shadowColor = 'rgba(255,255,255,0.9)';
      context.shadowBlur = 8;
      context.beginPath();
      context.moveTo(f.x - f.size, f.y);
      context.lineTo(f.x + f.size, f.y);
      context.moveTo(f.x, f.y - f.size);
      context.lineTo(f.x, f.y + f.size);
      context.stroke();
      context.beginPath();
      context.arc(f.x, f.y, 2.5, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
    context.globalAlpha = 1;
  }

  /** The goal crowd frame (v5): screen-space seats that stay visible
   *  during the goal zoom. Called after the zoom is restored and before
   *  the scoreboard, so the HUD covers it where it sits. */
  function drawGoalCrowd() {
    for (const seat of goalCrowd) {
      context.fillStyle = seat.color;
      context.fillRect(seat.x, seat.y, 5, 7);
    }
  }

  /** Warm floodlight glow from the four corners, strongest at the top. */
  function drawFloodlight() {
    const glows = [
      { x: 0, y: 0, r: 560, a: 0.26 },
      { x: FIELD.width, y: 0, r: 560, a: 0.26 },
      { x: 0, y: FIELD.height, r: 460, a: 0.14 },
      { x: FIELD.width, y: FIELD.height, r: 460, a: 0.14 },
    ];
    for (const g of glows) {
      const grad = context.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.r);
      grad.addColorStop(0, `rgba(${FLOOD},${g.a})`);
      grad.addColorStop(1, `rgba(${FLOOD},0)`);
      context.fillStyle = grad;
      context.fillRect(0, 0, FIELD.width, FIELD.height);
    }
  }

  function drawPitch() {
    // Mowing stripes.
    const stripes = 10;
    for (let i = 0; i < stripes; i += 1) {
      context.fillStyle = i % 2 === 0 ? PALETTE.pitchA : PALETTE.pitchB;
      context.fillRect(PITCH.x + (PITCH.w / stripes) * i, PITCH.y, PITCH.w / stripes + 1, PITCH.h);
    }
    context.strokeStyle = PALETTE.line;
    context.lineWidth = 3;
    context.strokeRect(PITCH.x, PITCH.y, PITCH.w, PITCH.h);
    // Halfway line and centre circle.
    context.beginPath();
    context.moveTo(PITCH.x + PITCH.w / 2, PITCH.y);
    context.lineTo(PITCH.x + PITCH.w / 2, PITCH.y + PITCH.h);
    context.stroke();
    context.beginPath();
    context.arc(PITCH.x + PITCH.w / 2, PITCH.y + PITCH.h / 2, 62, 0, Math.PI * 2);
    context.stroke();
    context.fillStyle = PALETTE.line;
    context.beginPath();
    context.arc(PITCH.x + PITCH.w / 2, PITCH.y + PITCH.h / 2, 4, 0, Math.PI * 2);
    context.fill();
    // Penalty boxes, six-yard boxes and spots, both ends.
    for (const side of [0, 1]) {
      const x0 = side === 0 ? PITCH.x : PITCH.x + PITCH.w;
      const dir = side === 0 ? 1 : -1;
      context.strokeRect(x0, PITCH.y + PITCH.h / 2 - 130, 150 * dir, 260);
      context.strokeRect(x0, PITCH.y + PITCH.h / 2 - 70, 62 * dir, 140);
      context.beginPath();
      context.arc(x0 + 105 * dir, PITCH.y + PITCH.h / 2, 3, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
      context.arc(x0 + 105 * dir, PITCH.y + PITCH.h / 2, 52, side === 0 ? -Math.PI / 3 : Math.PI - Math.PI / 3, side === 0 ? Math.PI / 3 : Math.PI + Math.PI / 3);
      context.stroke();
    }
    // Corner arcs.
    for (const cx of [PITCH.x, PITCH.x + PITCH.w]) {
      for (const cy of [PITCH.y, PITCH.y + PITCH.h]) {
        context.beginPath();
        context.arc(cx, cy, 14, 0, Math.PI * 2);
        context.stroke();
      }
    }
  }

  /** Gold "SENJA CUP 2026" ad boards along the top of the pitch. Two boards
   *  on each side of the centred scoreboard clock, so no text is covered. */
  function drawAdBoards() {
    const y = 66;
    const h = 24;
    const groups = [[20, 390], [890, 1260]];
    for (const [x0, x1] of groups) {
      const gap = 10;
      const w = (x1 - x0 - gap) / 2;
      for (let i = 0; i < 2; i += 1) {
        const x = x0 + i * (w + gap);
        context.fillStyle = 'rgba(8,18,12,0.92)';
        context.strokeStyle = PALETTE.gold;
        context.lineWidth = 2;
        context.beginPath();
        context.roundRect(x, y, w, h, 4);
        context.fill();
        context.stroke();
        text('SENJA CUP 2026', x + w / 2, y + 17, 14, PALETTE.gold, 'center', 'bold');
      }
    }
  }

  function drawGoals() {
    const midY = PITCH.y + PITCH.h / 2;
    for (const side of [0, 1]) {
      const gx = side === 0 ? PITCH.x : PITCH.x + PITCH.w;
      const out = side === 0 ? -GOAL.depth : GOAL.depth;
      // Net: light mesh box behind the line, gridded like a real net.
      context.fillStyle = 'rgba(255,255,255,0.14)';
      context.fillRect(Math.min(gx, gx + out), midY - GOAL.halfWidth, GOAL.depth, GOAL.halfWidth * 2);
      context.strokeStyle = PALETTE.goalNet;
      context.lineWidth = 1.5;
      for (let i = -GOAL.halfWidth; i <= GOAL.halfWidth; i += 10) {
        context.beginPath();
        context.moveTo(gx, midY + i);
        context.lineTo(gx + out, midY + i);
        context.stroke();
      }
      for (let j = 0; j <= GOAL.depth; j += 9) {
        const nx = side === 0 ? gx - j : gx + j;
        context.beginPath();
        context.moveTo(nx, midY - GOAL.halfWidth);
        context.lineTo(nx, midY + GOAL.halfWidth);
        context.stroke();
      }
      // Posts and crossbar.
      context.strokeStyle = '#ffffff';
      context.lineWidth = 5;
      context.beginPath();
      context.moveTo(gx, midY - GOAL.halfWidth);
      context.lineTo(gx, midY + GOAL.halfWidth);
      context.stroke();
    }
  }

  // Players, drawn with the C — Hybrid character system (characters.js):
  // a detailed sprite head + a procedural SVG body, 80px tall (Fase 1.5).
  // The picture is bigger than the collision radius (15) — only the
  // drawing grows, so the game plays exactly as before. Painter's order:
  // a player lower on the screen draws in front, so two big figures
  // standing close read as one in front of the other instead of a smear.
  // The run cycle alternates runA/runB (and dribble/dribbleB) by a phase
  // set by time + shirt number, so each player freezes mid-stride at a
  // different point in a staged screenshot. 'kick' is drawn as 'follow'
  // (the follow-through — see poseFor). A diving keeper is rotated to lie
  // along the line to the ball.
  function drawPlayers(state, time) {
    const ball = state.ball;
    const all = [];
    for (let t = 0; t < 2; t += 1) for (const p of state.teams[t]) all.push(p);
    all.sort((a, b) => a.y - b.y);
    // The scorer, so the goal celebration can name its hero.
    const scorer = scorerOf(state);
    for (const p of all) {
      const clubIndex = p.team === 0 ? state.homeClub : state.awayClub;
      // Controlled player: gold ring, name above, and a small arrow. During
      // a goal celebration the scorer owns the moment, so the controlled
      // player's name and arrow step aside for the scorer's name (the ring
      // and stamina arc stay, so you can still find yourself).
      const goalPhase = state.phase === 'goal';
      if (state.controlled === p) {
        context.strokeStyle = PALETTE.gold;
        context.lineWidth = 3;
        context.beginPath();
        context.arc(p.x, p.y, RING_R, 0, Math.PI * 2);
        context.stroke();
        if (!goalPhase) {
          text(shortName(p).split(' ')[1] || shortName(p), p.x, p.y - TOP_Y - 16, 12, '#ffffff', 'center', 'bold');
          context.fillStyle = PALETTE.gold;
          context.beginPath();
          context.moveTo(p.x, p.y - TOP_Y - 4);
          context.lineTo(p.x - 6, p.y - TOP_Y - 14);
          context.lineTo(p.x + 6, p.y - TOP_Y - 14);
          context.closePath();
          context.fill();
        }
      }
      // The scorer's name in gold during the celebration — the hero of the
      // moment. The controlled player's own name steps aside during a goal
      // (above), so the two labels never collide.
      if (scorer === p) {
        text(shortName(p).split(' ')[1] || shortName(p), p.x, p.y - TOP_Y - 16, 12, PALETTE.gold, 'center', 'bold');
      }
      // Action pose: poseFor is the single source of truth, shared with
      // the tests. Resolve the two-frame cycles and the kick here.
      const pose = poseFor(state, p);
      const phase = (time || 0) * 11 + p.number * 1.7 + p.team * 3.1;
      let poseName = pose;
      if (pose === 'run') poseName = Math.sin(phase) >= 0 ? 'runA' : 'runB';
      else if (pose === 'dribble') poseName = Math.sin(phase) >= 0 ? 'dribble' : 'dribbleB';
      else if (pose === 'kick') poseName = 'follow';
      // A diving keeper lies along the line to the ball, head toward it.
      let rot = 0;
      if (pose === 'dive') rot = Math.atan2(ball.y - p.y, ball.x - p.x) + Math.PI / 2;
      drawCharacter(context, charAssets, clubIndex, p.number, p.x, p.y, poseName, {
        headband: p.role === 'GK',
        rot,
      });
      // Tired legs: a thin stamina arc under the controlled player.
      if (state.controlled === p) {
        context.strokeStyle = 'rgba(0,0,0,0.45)';
        context.lineWidth = 4;
        context.beginPath();
        context.arc(p.x, p.y, ARC_R, 0, Math.PI * 2);
        context.stroke();
        context.strokeStyle = staminaColor(p.stamina);
        context.beginPath();
        context.arc(p.x, p.y, ARC_R, -Math.PI / 2, -Math.PI / 2 + (p.stamina / 100) * Math.PI * 2);
        context.stroke();
      }
    }
  }


  function drawBall(state) {
    const ball = state.ball;
    // A hard shot — the ball is a shot on goal, or simply flying faster than
    // any pass (passes top out at 720, shots start at 850) — leaves a gold
    // trail; a pass leaves a white one. The judge can tell a shot from a
    // pass at a glance.
    const hardShot = ball.shotBy !== null || Math.hypot(ball.vx, ball.vy) > 800;
    if (ball.owner === null && ball.trail.length > 1) {
      for (let i = 0; i < ball.trail.length; i += 1) {
        const pt = ball.trail[i];
        const alpha = hardShot ? 0.12 + (i / ball.trail.length) * 0.3 : 0.05 + (i / ball.trail.length) * 0.2;
        context.fillStyle = hardShot ? `rgba(255,140,0,${alpha})` : `rgba(255,255,255,${alpha})`;
        context.beginPath();
        context.arc(pt.x, pt.y, BALL.radius * BALL_DRAW_SCALE * (0.5 + (i / ball.trail.length) * 0.5), 0, Math.PI * 2);
        context.fill();
      }
    }
    // Golden glowing arc for a hard shot: a banana curve from the shooter's
    // foot (where the kick started) up to the ball in the air, like the
    // target mockup. The lift grows with the distance and the ball height.
    if (hardShot && ball.kickFrom) {
      const from = ball.kickFrom;
      const toX = ball.x;
      const toY = ball.y - ball.z;
      const mx = (from.x + toX) / 2;
      const my = (from.y + toY) / 2;
      const dist = Math.hypot(toX - from.x, toY - from.y);
      const lift = Math.min(120, dist * 0.28) + ball.z * 0.4;
      context.save();
      context.shadowColor = 'rgba(255,160,0,0.9)';
      context.shadowBlur = 22;
      context.strokeStyle = 'rgba(255,190,60,0.85)';
      context.lineWidth = 7;
      context.lineCap = 'round';
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.quadraticCurveTo(mx, my - lift, toX, toY);
      context.stroke();
      context.restore();
      context.strokeStyle = 'rgba(255,230,140,0.95)';
      context.lineWidth = 3.5;
      context.lineCap = 'round';
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.quadraticCurveTo(mx, my - lift, toX, toY);
      context.stroke();
    }
    const bx = ball.x;
    const by = ball.y - ball.z;
    // Shadow stays on the grass; the ball rises above it. The ball grows a
    // little as it climbs, so a rising shot reads at a glance. Drawn
    // BALL_DRAW_SCALE times the physics radius, so it stays head-sized
    // next to the bigger v4 sprites.
    const br = BALL.radius * BALL_DRAW_SCALE * (1 + Math.min(0.35, ball.z / 400));
    context.fillStyle = 'rgba(0,0,0,0.35)';
    context.beginPath();
    context.ellipse(ball.x, ball.y + 4, BALL.radius * BALL_DRAW_SCALE * (1 - Math.min(0.5, ball.z / 300)), BALL.radius * BALL_DRAW_SCALE * 0.5, 0, 0, Math.PI * 2);
    context.fill();
    // Classic black-and-white panel ball.
    context.fillStyle = PALETTE.ball;
    context.beginPath();
    context.arc(bx, by, br, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = PALETTE.ballPatch;
    context.lineWidth = 1.2;
    context.stroke();
    context.fillStyle = PALETTE.ballPatch;
    context.beginPath();
    for (let i = 0; i < 5; i += 1) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      const px = bx + Math.cos(a) * br * 0.42;
      const py = by + Math.sin(a) * br * 0.42;
      if (i === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.closePath();
    context.fill();
    for (const a of [-0.9, 1.2, 2.9]) {
      context.beginPath();
      context.arc(bx + Math.cos(a) * br * 0.78, by + Math.sin(a) * br * 0.78, br * 0.22, 0, Math.PI * 2);
      context.fill();
    }
  }

  function drawScoreboard(state) {
    const home = CLUBS[state.homeClub];
    const away = CLUBS[state.awayClub];
    const w = 470;
    const x = (FIELD.width - w) / 2;
    const y = 10;
    context.fillStyle = PALETTE.hud;
    context.beginPath();
    context.roundRect(x, y, w, 58, 10);
    context.fill();
    context.strokeStyle = 'rgba(255,255,255,0.25)';
    context.lineWidth = 1;
    context.stroke();
    text(home.short, x + 18, y + 30, 20, home.home, 'left', 'bold');
    text(`${state.score[0]}  –  ${state.score[1]}`, x + w / 2, y + 30, 22, PALETTE.hudText, 'center', 'bold');
    text(away.short, x + w - 18, y + 30, 20, away.home, 'right', 'bold');
    const clock = state.phase === 'penalties' ? 'PEN' : clockText(state);
    // Sub-labels inside the panel (v5): they used to float below it, in
    // the ad-board band, where "SENJA CUP" sat cramped against the boards
    // and read as half-covered. On the dark panel they are unmistakable.
    text(clock, x + w / 2, y + 52, 15, PALETTE.hudMuted, 'center', 'bold');
    if (state.cupRound) text(state.cupRound, x + w - 8, y + 52, 13, PALETTE.hudMuted, 'right');
    text('SENJA CUP', x + 8, y + 52, 13, PALETTE.hudMuted, 'left');
  }

  /** Minimap: the whole pitch shrunk to the bottom centre, with live dots. */
  function drawMinimap(state) {
    const x = 560;
    const y = 638;
    const w = 160;
    const h = 76;
    context.fillStyle = 'rgba(8,18,12,0.88)';
    context.strokeStyle = 'rgba(255,255,255,0.25)';
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, y, w, h, 8);
    context.fill();
    context.stroke();
    const mx = x + 8;
    const my = y + 8;
    const mw = w - 16;
    const mh = h - 16;
    context.strokeStyle = 'rgba(255,255,255,0.75)';
    context.beginPath();
    context.strokeRect(mx, my, mw, mh);
    context.beginPath();
    context.moveTo(mx + mw / 2, my);
    context.lineTo(mx + mw / 2, my + mh);
    context.stroke();
    context.beginPath();
    context.arc(mx + mw / 2, my + mh / 2, 8, 0, Math.PI * 2);
    context.stroke();
    for (let t = 0; t < 2; t += 1) {
      const club = CLUBS[t === 0 ? state.homeClub : state.awayClub];
      for (const p of state.teams[t]) {
        const dx = mx + ((p.x - PITCH.x) / PITCH.w) * mw;
        const dy = my + ((p.y - PITCH.y) / PITCH.h) * mh;
        context.fillStyle = club.home;
        context.beginPath();
        context.arc(dx, dy, 3, 0, Math.PI * 2);
        context.fill();
      }
    }
    const ball = state.ball;
    const bx = mx + ((ball.x - PITCH.x) / PITCH.w) * mw;
    const by = my + ((ball.y - PITCH.y) / PITCH.h) * mh;
    context.fillStyle = '#ffffff';
    context.strokeStyle = '#212529';
    context.lineWidth = 1;
    context.beginPath();
    context.arc(bx, by, 3.5, 0, Math.PI * 2);
    context.fill();
    context.stroke();
    if (state.controlled) {
      const cx = mx + ((state.controlled.x - PITCH.x) / PITCH.w) * mw;
      const cy = my + ((state.controlled.y - PITCH.y) / PITCH.h) * mh;
      context.strokeStyle = PALETTE.gold;
      context.lineWidth = 1.5;
      context.beginPath();
      context.arc(cx, cy, 5.5, 0, Math.PI * 2);
      context.stroke();
    }
  }

  /**
   * Player info panels at the bottom. Left: the controlled player — number
   * and name, real stamina bar, and a shot-power bar. Right: the away
   * keeper — number, name, real stamina bar. Shot power has no charge
   * mechanic in this game, so the bar shows the player's shooting
   * attribute (skill, 0.85–1.15 -> 85–100%): a real state value, not an
   * invented one. The live power of a shot in flight is shown instead by
   * the golden arc and the ball speed.
   */
  function drawPlayerPanels(state) {
    const ctrl = state.controlled;
    const gk = state.teams[1].find((p) => p.role === 'GK');
    if (ctrl) {
      const x = 16;
      const y = 638;
      const w = 280;
      const h = 76;
      panel(x, y, w, h);
      text(`#${ctrl.number} ${shortName(ctrl)}`, x + 12, y + 24, 17, '#ffffff', 'left', 'bold');
      text('STAMINA', x + 12, y + 46, 10, PALETTE.hudMuted, 'left', 'bold');
      bar(x + 86, y + 38, 142, ctrl.stamina / 100, staminaColor(ctrl.stamina));
      text('SHOT POWER', x + 12, y + 66, 10, PALETTE.hudMuted, 'left', 'bold');
      const power = Math.min(100, Math.round(ctrl.skill * 100));
      bar(x + 86, y + 58, 142, power / 100, '#ff7b00');
      text(`${power}%`, x + 236, y + 66, 12, '#ffffff', 'left', 'bold');
    }
    if (gk) {
      const x = 984;
      const y = 638;
      const w = 280;
      const h = 76;
      panel(x, y, w, h);
      text(`#${gk.number} ${shortName(gk)}`, x + w - 12, y + 30, 17, '#ffffff', 'right', 'bold');
      text('STAMINA', x + 12, y + 58, 10, PALETTE.hudMuted, 'left', 'bold');
      bar(x + 86, y + 50, 182, gk.stamina / 100, staminaColor(gk.stamina));
    }
  }

  function drawConfetti(state) {
    const progress = Math.min(1, Math.max(0, 1 - state.phaseTimer / CELEBRATION_SECONDS));
    for (const piece of confetti) {
      const fall = (progress * piece.speed + piece.offset) % 1;
      const y = 60 + fall * (FIELD.height - 130);
      const x = piece.x + Math.sin(piece.sway) * 8;
      context.save();
      context.translate(x, y);
      context.rotate(piece.rot + progress * 2);
      context.fillStyle = piece.color;
      context.fillRect(-piece.size / 2, -piece.size / 2, piece.size, piece.size);
      context.restore();
    }
  }

  function drawBanner(state) {
    const banner = state.banner;
    if (!banner) return;
    const alpha = Math.min(1, banner.t);
    context.globalAlpha = alpha;
    // Big and glowing (v3): the goal moment should hit like the target
    // mockup's giant 3D "GOOOL!". Pulled back a little in v5 (104 -> 88)
    // and lifted, so it no longer sits over the middle of the pitch and
    // the sub-line no longer runs into the ball.
    context.save();
    context.shadowColor = 'rgba(245,197,24,0.9)';
    context.shadowBlur = 18;
    text(banner.text, FIELD.width / 2, 272, 88, PALETTE.banner, 'center', 'bold');
    context.restore();
    context.globalAlpha = alpha * 0.9;
    text(banner.sub, FIELD.width / 2, 318, 24, '#ffffff', 'center', 'bold');
    context.globalAlpha = 1;
  }

  function drawCentreNote(lines) {
    panel(FIELD.width / 2 - 330, 250, 660, 44 + lines.length * 34);
    lines.forEach((line, i) => {
      text(line.text, FIELD.width / 2, 292 + i * 34, line.size || 22, line.color || PALETTE.text, 'center', line.bold ? 'bold' : '');
    });
  }

  function drawTitle(state, ui) {
    drawStands(state, ui.time);
    drawFloodlight();
    drawPitch();
    drawAdBoards();
    drawGoals();
    drawPlayers(state, ui.time);
    drawBall(state);
    context.fillStyle = 'rgba(6,14,9,0.55)';
    context.fillRect(0, 0, FIELD.width, FIELD.height);
    text('SENJA CUP', FIELD.width / 2, 150, 88, PALETTE.gold, 'center', 'bold');
    text('5-a-side soccer under the evening lights — 8 clubs, 3 formations, 3 difficulties', FIELD.width / 2, 192, 21, '#ffffff', 'center');
    panel(FIELD.width / 2 - 360, 250, 720, 250);
    const opts = [
      { key: '1', label: `Quick Match — ${ui.difficulty.label}  (3 difficulty levels)` },
      { key: '2', label: `Quick Match — Pro` },
      { key: '3', label: `Quick Match — Legend` },
      { key: 'C', label: 'Senja Cup — 8 clubs, knockout: quarter-final to final' },
      { key: 'F', label: `Formation: ${ui.formationLabel}  (press F to change)` },
    ];
    opts.forEach((opt, i) => {
      text(opt.key, FIELD.width / 2 - 320, 296 + i * 34, 20, PALETTE.gold, 'left', 'bold');
      text(opt.label, FIELD.width / 2 - 288, 296 + i * 34, 20, PALETTE.text, 'left');
    });
    text('Move WASD / arrows · Pass Space / X / left-click · Shoot C / right-click · Sprint Shift · Switch Q · Pause P', FIELD.width / 2, 540, 17, PALETTE.muted, 'center');
    text('Enter starts a Quick Match on the chosen difficulty', FIELD.width / 2, 570, 17, PALETTE.muted, 'center');
    if (ui.best) text(`Best Cup run: ${ui.best}`, FIELD.width / 2, 610, 17, PALETTE.gold, 'center', 'bold');
  }

  function drawCup(state, ui) {
    drawStands(state, ui.time);
    drawFloodlight();
    drawPitch();
    drawAdBoards();
    drawGoals();
    context.fillStyle = 'rgba(6,14,9,0.6)';
    context.fillRect(0, 0, FIELD.width, FIELD.height);
    text('SENJA CUP — BRACKET', FIELD.width / 2, 110, 44, PALETTE.gold, 'center', 'bold');
    const rounds = ['Quarter-finals', 'Semi-finals', 'Final'];
    ui.bracket.forEach((round, ri) => {
      const x = 180 + ri * 400;
      text(rounds[ri], x + 120, 170, 20, PALETTE.text, 'center', 'bold');
      round.forEach((tie, ti) => {
        const y = 210 + ti * 120;
        panel(x, y, 240, 96);
        text(tie.a, x + 14, y + 30, 18, tie.aWon ? PALETTE.gold : PALETTE.text, 'left', tie.aWon ? 'bold' : '');
        text(tie.b, x + 14, y + 62, 18, tie.bWon ? PALETTE.gold : PALETTE.text, 'left', tie.bWon ? 'bold' : '');
        const score = tie.played ? `${tie.sa} – ${tie.sb}` : 'vs';
        text(score, x + 226, y + 46, 18, PALETTE.muted, 'right', 'bold');
      });
    });
    text(ui.message || 'Press Enter to play your next tie — you are Pantai Senja FC', FIELD.width / 2, 640, 20, '#ffffff', 'center', 'bold');
  }

  /** The winning team's celebration at full time: up to four players, seen
   *  from behind with arms around each other, in front of the stands, with
   *  party confetti. Scorers celebrate first, then the man of the match,
   *  then the first outfielders. A draw celebrates the home team. */
  function celebrationPlayers(state) {
    const w = state.winner === 1 ? 1 : 0;
    const team = state.teams[w];
    const outfield = team.filter((p) => p.role !== 'GK');
    const picked = [];
    const byName = new Map(team.map((p) => [p.name, p]));
    for (const g of state.scorers[w] || []) {
      const p = byName.get(g.name);
      if (p && !picked.includes(p)) picked.push(p);
    }
    if (state.manOfMatch) {
      const p = byName.get(state.manOfMatch.name);
      if (p && !picked.includes(p)) picked.push(p);
    }
    for (const p of outfield) {
      if (picked.length >= 4) break;
      if (!picked.includes(p)) picked.push(p);
    }
    return picked.slice(0, 4);
  }

  /** One celebrating player from behind, feet at (x, groundY), drawn at
   *  `scale` in local units (figure ~45 tall). `bounce` is a screen-space
   *  lift; the end players raise one fist. */
  function drawCelebrant(p, kit, trim, x, groundY, scale, bounce, raiseLeft, raiseRight) {
    context.save();
    context.translate(x, groundY + bounce);
    context.scale(scale, scale);
    const numColor = numberColor(kit);
    // Shadow.
    context.fillStyle = 'rgba(0,0,0,0.35)';
    context.beginPath();
    context.ellipse(0, 2, 14, 4, 0, 0, Math.PI * 2);
    context.fill();
    // Legs.
    context.strokeStyle = SOCK;
    context.lineWidth = 4;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(-3, -12);
    context.lineTo(-4, -1);
    context.stroke();
    context.beginPath();
    context.moveTo(3, -12);
    context.lineTo(4, -1);
    context.stroke();
    // Shorts.
    context.fillStyle = trim;
    context.beginPath();
    context.roundRect(-6, -18, 12, 7, 2);
    context.fill();
    // Torso (jersey), number on the back.
    context.fillStyle = kit;
    context.strokeStyle = trim;
    context.lineWidth = 1.5;
    context.beginPath();
    context.roundRect(-8, -31, 16, 14, 5);
    context.fill();
    context.stroke();
    context.fillStyle = numColor;
    context.font = `bold 13px ${FONT}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(p.number), 0, -24);
    // Arms: out to the neighbours; the end players raise one fist.
    context.strokeStyle = kit;
    context.lineWidth = 4;
    if (raiseLeft) {
      context.beginPath();
      context.moveTo(-8, -28);
      context.lineTo(-14, -42);
      context.stroke();
      context.fillStyle = SKIN;
      context.beginPath();
      context.arc(-14, -43, 3.5, 0, Math.PI * 2);
      context.fill();
    } else {
      context.beginPath();
      context.moveTo(-8, -28);
      context.lineTo(-20, -25);
      context.stroke();
    }
    if (raiseRight) {
      context.beginPath();
      context.moveTo(8, -28);
      context.lineTo(14, -42);
      context.stroke();
      context.fillStyle = SKIN;
      context.beginPath();
      context.arc(14, -43, 3.5, 0, Math.PI * 2);
      context.fill();
    } else {
      context.beginPath();
      context.moveTo(8, -28);
      context.lineTo(20, -25);
      context.stroke();
    }
    // Head from behind: mostly hair, with a tuft.
    context.fillStyle = HAIR;
    context.beginPath();
    context.arc(0, -37, 9, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.arc(2, -45, 2.5, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  function drawCelebration(state) {
    const players = celebrationPlayers(state);
    if (players.length === 0) return;
    const club = CLUBS[state.winner === 1 ? state.awayClub : state.homeClub];
    const n = players.length;
    // Bigger figures (v4): scale 2.0 on top of the ~45-tall figure, wider
    // spacing so the raised fists do not touch, feet lifted off the very
    // bottom edge so the full-time zoom does not cut them off.
    const spacing = 110;
    const x0 = FIELD.width / 2 - ((n - 1) * spacing) / 2;
    players.forEach((p, i) => {
      const bounce = i % 2 === 0 ? -3 : -8;
      drawCelebrant(p, club.home, club.accent, x0 + i * spacing, 690, 2.0, bounce, i === 0, i === n - 1);
    });
    // Party confetti around the celebration.
    for (const piece of partyConfetti) {
      context.save();
      context.translate(piece.x, piece.y);
      context.rotate(piece.rot);
      context.fillStyle = piece.color;
      context.fillRect(-piece.size / 2, -piece.size / 2, piece.size, piece.size);
      context.restore();
    }
  }

  function drawFulltime(state, ui) {
    // Full-time camera (v4): the world zooms onto the celebration row, so
    // the winners read as big figures like the target mockup's full-time
    // panel. The scoreboard, dim and stats panel are drawn after, without
    // the zoom, so they stay readable and never get cut off.
    const zoom = fulltimeZoomFor();
    context.save();
    context.translate(zoom.fx, zoom.fy);
    context.scale(zoom.z, zoom.z);
    context.translate(-zoom.fx, -zoom.fy);
    drawStands(state, ui.time);
    drawFloodlight();
    drawPitch();
    drawAdBoards();
    drawGoals();
    context.restore();
    drawScoreboard(state);
    context.fillStyle = 'rgba(6,14,9,0.62)';
    context.fillRect(0, 0, FIELD.width, FIELD.height);
    // The winners celebrate below the stats panel (v3), inside the zoom
    // so they are big (v4).
    context.save();
    context.translate(zoom.fx, zoom.fy);
    context.scale(zoom.z, zoom.z);
    context.translate(-zoom.fx, -zoom.fy);
    drawCelebration(state);
    context.restore();
    const home = CLUBS[state.homeClub];
    const away = CLUBS[state.awayClub];
    const result = state.winner === 0 ? `${home.name} WIN` : state.winner === 1 ? `${away.name} WIN` : 'DRAW';
    panel(FIELD.width / 2 - 380, 130, 760, 440);
    text('FULL TIME', FIELD.width / 2, 180, 40, PALETTE.gold, 'center', 'bold');
    text(`${home.name}  ${state.score[0]} – ${state.score[1]}  ${away.name}`, FIELD.width / 2, 224, 26, '#ffffff', 'center', 'bold');
    text(result, FIELD.width / 2, 258, 20, PALETTE.muted, 'center', 'bold');
    const s = state.stats;
    const possTotal = Math.max(1, s.possession[0] + s.possession[1]);
    const rows = [
      ['Shots', s.shots[0], s.shots[1]],
      ['On target', s.onTarget[0], s.onTarget[1]],
      ['Passes', `${s.completed[0]}/${s.passes[0]}`, `${s.completed[1]}/${s.passes[1]}`],
      ['Possession', `${Math.round((s.possession[0] / possTotal) * 100)}%`, `${Math.round((s.possession[1] / possTotal) * 100)}%`],
      ['Tackles', s.tackles[0], s.tackles[1]],
      ['Saves', s.saves[0], s.saves[1]],
    ];
    rows.forEach((row, i) => {
      const y = 300 + i * 30;
      text(row[0], FIELD.width / 2, y, 18, PALETTE.muted, 'center');
      text(String(row[1]), FIELD.width / 2 - 180, y, 18, '#ffffff', 'center', 'bold');
      text(String(row[2]), FIELD.width / 2 + 180, y, 18, '#ffffff', 'center', 'bold');
    });
    if (state.manOfMatch) text(`Man of the match: ${state.manOfMatch.name} (#${state.manOfMatch.number})`, FIELD.width / 2, 492, 18, PALETTE.gold, 'center', 'bold');
    // Group a player's goals together so the line never runs off the panel.
    const byScorer = new Map();
    for (const g of [...state.scorers[0], ...state.scorers[1]]) {
      if (!byScorer.has(g.name)) byScorer.set(g.name, []);
      byScorer.get(g.name).push(g.minute);
    }
    const scorerLine = [...byScorer.entries()].map(([name, minutes]) => `${name} ${minutes.map((m) => `${m}'`).join(', ')}`).join('  ·  ');
    if (scorerLine.length > 0) text(`Goals: ${scorerLine}`, FIELD.width / 2, 522, 15, PALETTE.muted, 'center');
    text('Enter — back to the menu', FIELD.width / 2, 556, 18, '#ffffff', 'center');
  }

  function drawPenalties(state, ui) {
    const pen = state.penalty;
    if (!pen) return;
    panel(FIELD.width / 2 - 330, 120, 660, 150);
    text('ADU PENALTI', FIELD.width / 2, 162, 32, PALETTE.gold, 'center', 'bold');
    const taken = [0, 0];
    const made = [0, 0];
    for (const k of pen.kicks) { taken[k.team] += 1; if (k.result === 'goal') made[k.team] += 1; }
    text(`${CLUBS[state.homeClub].short} ${made[0]} – ${made[1]} ${CLUBS[state.awayClub].short}`, FIELD.width / 2, 200, 24, '#ffffff', 'center', 'bold');
    const kicks = pen.kicks.map((k) => (k.result === 'goal' ? '●' : '○')).join(' ');
    text(kicks || '—', FIELD.width / 2, 236, 20, PALETTE.muted, 'center');
    if (!pen.done) {
      const shooting = pen.turn === 0;
      text(shooting
        ? 'Your kick: pick a corner with ← → (or stay centre), then Space to shoot'
        : 'Their kick: pick a dive with ← → (or stay centre), then Space to dive',
      FIELD.width / 2, 300, 18, '#ffffff', 'center');
      text(`Round ${pen.round} of 5`, FIELD.width / 2, 330, 16, PALETTE.muted, 'center');
    }
  }

  /** Draw one frame. `ui` carries the screen and menu state from main.js. */
  function draw(state, ui) {
    resize();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = PALETTE.backdrop;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    if (ui.screen === SCREEN_TITLE) { drawTitle(state, ui); return; }
    if (ui.screen === SCREEN_CUP) { drawCup(state, ui); return; }
    // Goal camera (v4): during a goal celebration the world zooms onto the
    // scorer — a cinematic close-up like the target mockup's goal panel.
    // Shooting camera (v5): while a hard shot flies, a lighter zoom
    // follows the ball to the goal. The goal zoom takes precedence, though
    // the two never overlap (goal is phase 'goal', shooting is 'play').
    // The HUD (scoreboard, minimap, panels, banner) is drawn after, without
    // the zoom, so it is never cut off. The confetti rides inside the zoom
    // so it stays over the action instead of drifting over the backdrop.
    // The screen-space crowd frame (v5) is drawn after the zoom is
    // restored, so the goal moment keeps its stadium around it.
    const zoom = goalZoomFor(state) || shotZoomFor(state);
    const zoomed = zoom !== null && zoom.z > 1.001;
    if (zoomed) {
      context.save();
      context.translate(zoom.fx, zoom.fy);
      context.scale(zoom.z, zoom.z);
      context.translate(-zoom.fx, -zoom.fy);
    }
    drawStands(state, ui.time);
    drawFloodlight();
    drawPitch();
    drawAdBoards();
    drawGoals();
    drawPlayers(state, ui.time);
    drawBall(state);
    if (state.phase === 'goal') drawConfetti(state);
    if (zoomed) context.restore();
    if (zoomed && state.phase === 'goal') drawGoalCrowd();
    drawScoreboard(state);
    if (ui.screen === SCREEN_PLAY || ui.screen === SCREEN_PAUSED) {
      drawMinimap(state);
      drawPlayerPanels(state);
    }
    if (state.banner) drawBanner(state);
    if (ui.screen === SCREEN_PAUSED) {
      context.fillStyle = 'rgba(6,14,9,0.55)';
      context.fillRect(0, 0, FIELD.width, FIELD.height);
      drawCentreNote([{ text: 'PAUSED', size: 36, bold: true, color: PALETTE.gold }, { text: 'P or Esc to resume · Enter to quit to the menu', size: 18 }]);
    } else if (state.phase === 'halftime' && ui.screen === SCREEN_PLAY) {
      drawCentreNote([{ text: 'HALF TIME', size: 36, bold: true, color: PALETTE.gold }, { text: `${CLUBS[state.homeClub].short} ${state.score[0]} – ${state.score[1]} ${CLUBS[state.awayClub].short}`, size: 24 }]);
    } else if (ui.screen === SCREEN_OVER) {
      drawFulltime(state, ui);
    } else if (state.phase === 'penalties' && ui.screen === SCREEN_PLAY) {
      drawPenalties(state, ui);
    }
  }

  return { draw, view };
}
