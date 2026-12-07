// Hybrid character renderer for Senja Cup (Fase 2 integration, C — Hybrid).
// SALINAN LANGSUNG dari eksperimen-v5/shared.js (Fase 1 + Fase 1.5) —
// kepala sprite + badan prosedural SVG. Jangan tulis ulang dari ingatan:
// angka-angka di bawah ini (posisi sendi, ukuran part, sudut pose) adalah
// hasil eksperimen yang sudah diverifikasi visual; rekonstruksi dari
// ingatan terbukti salah (kaki tendang tidak menjulur).
//
// Satu tugas file ini: menggambar karakter pemain. Tidak ada logika
// gameplay di sini: pose dipilih oleh render.js (poseFor), fisika/AI tetap
// di match.js / physics.js / ai.js.
//
// Visual scale: VIS_H = 80px (keputusan Fase 1.5 — paling seimbang, lebih
// terbaca dari 62px, tidak crowding). Collision radius tetap 15 (config.js)
// — skala visual TIDAK mengubah collision.
// Kepala sprite: satu gambar untuk semua klub (kepala hanya berisi wajah +
// rambut, tanpa warna tim; identitas tim dari jersey yang digambar kode).
// Bila gambar kepala gagal dimuat, fallback ke kepala SVG (game tetap jalan).
import { CLUBS } from './config.js';

/** Visual height of one character on screen, in px (Fase 1.5: 80px). */
export const VIS_H = 80;
/** Character height in prototype unit space (head top -75 .. ground 0). */
export const UNIT_H = 75;
/** Unit -> px scale for the 80px game character. */
export const CHAR_SCALE = VIS_H / UNIT_H;

/** Skin / hair / sock / shoe are shared by every club (one character template). */
const SKIN = '#f2c89b';
const HAIR = '#2b2118';
const SOCK = '#f1faee';
const SHOE = '#20242a';

/** Dark number on a light kit, white number on a dark kit. */
function numberColor(kit) {
  const hex = kit.replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#1d3557' : '#ffffff';
}

/** Darken (f < 1) or lighten (f > 1) a #rrggbb colour. Used for the
 *  jersey gradient shading (V7, guide: primary -> shadow). Exported so
 *  render.js can shade the from-behind celebration figures the same way. */
export function shadeColor(hex, f) {
  const h = hex.replace('#', '');
  const r = Math.min(255, Math.max(0, Math.round(parseInt(h.slice(0, 2), 16) * f)));
  const g = Math.min(255, Math.max(0, Math.round(parseInt(h.slice(2, 4), 16) * f)));
  const b = Math.min(255, Math.max(0, Math.round(parseInt(h.slice(4, 6), 16) * f)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/**
 * Build the per-club "look" (jersey/trim/numberColor/skin/hair/shorts/sock/
 * shoe) from a CLUBS entry. The jersey is the club home colour; the trim
 * is the club accent. Field names match eksperimen-v5/shared.js CHAR.
 */
export function clubLook(club) {
  return {
    jersey: club.home,
    trim: club.accent,
    number: '10',
    numberColor: numberColor(club.home),
    skin: SKIN,
    hair: HAIR,
    shorts: club.home,
    sock: SOCK,
    shoe: SHOE,
  };
}

// ---------------------------------------------------------------------------
// Pose joint angles — SALINAN PERSIS dari eksperimen-v5/shared.js POSES.
// (radians, screen plane — front view, as in the game. Positive = swing
// toward the character's right / viewer's right.)
// dribbleB = cerminan dribble (siklus lari pembawa bola); pass = shoot yang
// lebih lembut. windup ADA di tabel (salinan prototype) tapi TIDAK dipakai
// game: tidak ada state wind-up (tendangan instan), kick = follow-through.
// ---------------------------------------------------------------------------
export const POSES = {
  idle:      { armL: 0.08, armR: -0.08, thighL: 0,     thighR: 0,     shinL: 0.05, shinR: -0.05, lean: 0,     bob: 0,    head: 'smile',   headTilt: 0 },
  runA:      { armL: 0.5,  armR: -0.5,  thighL: -0.5,  thighR: 0.45,  shinL: 0.45, shinR: 0.1,   lean: 0.1,   bob: -1.5, head: 'smile',   headTilt: 0.03 },
  runB:      { armL: -0.5, armR: 0.5,   thighL: 0.45,  thighR: -0.5,  shinL: 0.1,  shinR: 0.45,  lean: 0.1,   bob: -1.5, head: 'smile',   headTilt: -0.03 },
  dribble:   { armL: 0.45, armR: -0.35, thighL: -0.42, thighR: 0.38,  shinL: 0.4,  shinR: 0.12,  lean: 0.14,  bob: -1.5, head: 'focused', headTilt: 0.1 },
  dribbleB:  { armL: -0.35, armR: 0.45, thighL: 0.38,  thighR: -0.42, shinL: 0.12, shinR: 0.4,   lean: 0.14,  bob: -1.5, head: 'focused', headTilt: -0.1 },
  windup:    { armL: 0.7,  armR: -0.7,  thighL: -0.15, thighR: -0.75, shinL: 0.1,  shinR: 0.55,  lean: -0.08, bob: 0,    head: 'focused', headTilt: -0.06 },
  shoot:     { armL: 0.9,  armR: -0.9,  thighL: 0.12,  thighR: 0.75,  shinL: 0.08, shinR: 0.3,   lean: 0.12,  bob: 0,    head: 'focused', headTilt: 0.05 },
  follow:    { armL: 0.9,  armR: -0.9,  thighL: 0.12,  thighR: 0.75,  shinL: 0.08, shinR: 0.3,   lean: 0.14,  bob: -1,   head: 'shout',   headTilt: 0.05 },
  pass:      { armL: 0.5,  armR: -0.5,  thighL: 0.05,  thighR: 0.45,  shinL: 0.05, shinR: 0.2,   lean: 0.06,  bob: 0,    head: 'focused', headTilt: 0.03 },
  dive:      { armL: 2.2,  armR: -2.2,  thighL: 0.2,   thighR: 0.2,   shinL: 0.1,  shinR: 0.1,   lean: 0.55,  bob: -2,   head: 'shout',   headTilt: -0.1 },
  celebrate: { armL: 2.5,  armR: -2.5,  thighL: -0.2,  thighR: 0.08,  shinL: 0.35, shinR: 0.25,  lean: -0.06, bob: -5,   head: 'cheer',   headTilt: -0.05 },
};

// ---------------------------------------------------------------------------
// SVG parts — SALINAN PERSIS dari eksperimen-v5/shared.js svgParts.
// Each part is a standalone SVG with its pivot at its origin.
// ---------------------------------------------------------------------------
function svgWrap(inner, vb, w, h) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${vb}">${inner}</svg>`;
}

export function svgParts(team, nums) {
  const C = team;
  const numbers = nums || [10];
  const headFace = (mouth) => `
    <rect x="-4.5" y="-9" width="9" height="11" fill="${C.skin}" stroke="#2b2118" stroke-width="0.8"/>
    <circle cx="0" cy="-16" r="11" fill="${C.skin}" stroke="#2b2118" stroke-width="1.2"/>
    <circle cx="-11" cy="-16" r="2.4" fill="${C.skin}" stroke="#2b2118" stroke-width="0.8"/>
    <circle cx="11" cy="-16" r="2.4" fill="${C.skin}" stroke="#2b2118" stroke-width="0.8"/>
    <path d="M -11 -15 Q -13 -30 0 -29 Q 13 -30 11 -15 Q 9 -21 5 -20 Q 3 -25 0 -20 Q -3 -24 -6 -20 Q -9 -21 -11 -15 Z" fill="${C.hair}" stroke="#2b2118" stroke-width="1"/>
    <path d="M -6 -29 L -3 -33 L -1 -29 Z M 2 -30 L 5 -34 L 7 -29 Z" fill="${C.hair}" stroke="#2b2118" stroke-width="0.8"/>
    <ellipse cx="-4" cy="-16" rx="1.6" ry="2.2" fill="#2b2118"/>
    <ellipse cx="4" cy="-16" rx="1.6" ry="2.2" fill="#2b2118"/>
    <circle cx="-3.4" cy="-16.8" r="0.6" fill="#fff"/><circle cx="4.6" cy="-16.8" r="0.6" fill="#fff"/>
    <path d="M -6.5 -20.5 Q -4 -21.8 -1.5 -20.5 M 1.5 -20.5 Q 4 -21.8 6.5 -20.5" stroke="#2b2118" stroke-width="0.9" fill="none" stroke-linecap="round"/>
    ${mouth}`;
  const smile = `<path d="M -3 -10 Q 0 -7.5 3 -10" stroke="#2b2118" stroke-width="1" fill="none" stroke-linecap="round"/>`;
  const focused = `<path d="M -3 -9.5 L 3 -9.5" stroke="#2b2118" stroke-width="1.2" fill="none" stroke-linecap="round"/>`;
  const shout = `<ellipse cx="0" cy="-9" rx="2.4" ry="3" fill="#7a2e2e" stroke="#2b2118" stroke-width="0.8"/>`;
  const cheer = `<ellipse cx="0" cy="-9" rx="3" ry="3.6" fill="#7a2e2e" stroke="#2b2118" stroke-width="0.8"/><ellipse cx="0" cy="-7.6" rx="1.5" ry="1.2" fill="#e88"/>`;
  const torsoSvg = (n) => `
      <defs><linearGradient id="jg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${C.jersey}"/><stop offset="1" stop-color="${shadeColor(C.jersey, 0.62)}"/>
      </linearGradient></defs>
      <rect x="-13" y="0" width="26" height="20" rx="5" fill="url(#jg)" stroke="${C.trim}" stroke-width="1.2"/>
      <rect x="-6" y="0" width="12" height="3" rx="1.5" fill="${C.trim}"/>
      <path d="M -5 3 L 0 8 L 5 3" stroke="${C.trim}" stroke-width="1.4" fill="none"/>
      <rect x="-13" y="4" width="2.5" height="16" fill="${C.trim}"/>
      <rect x="10.5" y="4" width="2.5" height="16" fill="${C.trim}"/>
      <text x="0" y="15" font-family="system-ui, sans-serif" font-size="11" font-weight="bold" fill="${C.numberColor}" text-anchor="middle">${n}</text>
      <rect x="-11" y="19" width="22" height="7" rx="2" fill="${C.shorts}" stroke="#2b2118" stroke-width="0.8"/>`;
  const out = {
    // pivot = neck (0,0); head spans -30..+2 in y
    headSmile: svgWrap(headFace(smile), '-15 -30 30 32', 30, 32),
    headShout: svgWrap(headFace(shout), '-15 -30 30 32', 30, 32),
    headCheer: svgWrap(headFace(cheer), '-15 -30 30 32', 30, 32),
    headFocused: svgWrap(headFace(focused), '-15 -30 30 32', 30, 32),
    // pivot = shoulder (0,0); arm hangs 0..19 in y
    arm: svgWrap(`
      <defs><linearGradient id="jg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${C.jersey}"/><stop offset="1" stop-color="${shadeColor(C.jersey, 0.62)}"/>
      </linearGradient></defs>
      <rect x="-4" y="0" width="8" height="6" fill="url(#jg)" stroke="#2b2118" stroke-width="0.7"/>
      <rect x="-4" y="4.5" width="8" height="1.5" fill="${C.trim}"/>
      <rect x="-3.2" y="5" width="6.4" height="11" rx="3" fill="${C.skin}" stroke="#2b2118" stroke-width="0.7"/>
      <circle cx="0" cy="17.5" r="2.8" fill="${C.skin}" stroke="#2b2118" stroke-width="0.7"/>`,
      '-4 0 8 19', 8, 19),
    // pivot = hip (0,0); thigh spans 0..11 in y
    thigh: svgWrap(`
      <rect x="-4.5" y="0" width="9" height="4.5" fill="${C.shorts}"/>
      <rect x="-4" y="4" width="8" height="7" rx="3.5" fill="${C.skin}" stroke="#2b2118" stroke-width="0.7"/>`,
      '-4.5 0 9 11', 9, 11),
    // pivot = knee (0,0); shin spans 0..12 in y (sock + shoe)
    shin: svgWrap(`
      <rect x="-3.5" y="0" width="7" height="9" rx="3" fill="${C.sock}" stroke="#2b2118" stroke-width="0.7"/>
      <path d="M -3.5 3 L 3.5 3 M -3.5 6 L 3.5 6" stroke="#bbb" stroke-width="0.7"/>
      <ellipse cx="1" cy="11" rx="4.5" ry="2.8" fill="${C.shoe}" stroke="#2b2118" stroke-width="0.7"/>
      <ellipse cx="1" cy="12.6" rx="4.5" ry="0.9" fill="#f1faee" stroke="#2b2118" stroke-width="0.5"/>`,
      '-4.5 0 9 13', 9, 13),
  };
  for (const n of numbers) out['torso' + n] = svgWrap(torsoSvg(n), '-14 0 28 27', 28, 27);
  out.torso = out['torso' + numbers[0]];
  return out;
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Load every SVG part for one club look as Images (data-URL, no network). */
export async function loadSvgParts(look, nums) {
  const parts = svgParts(look, nums);
  const out = {};
  const jobs = Object.entries(parts).map(([k, svg]) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { out[k] = img; resolve(); };
    img.onerror = () => { out[k] = null; resolve(); };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }));
  await Promise.all(jobs);
  return out;
}

// ---------------------------------------------------------------------------
// Drawing — SALINAN PERSIS dari eksperimen-v5/shared.js (drawShadow,
// drawPart, drawHybridChar). Tambahan game: opts.rot (kiper diving —
// memutar seluruh figur) dan opts.headband (pita putih kiper), plus
// fallback ke kepala SVG bila headImg null.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Stadium lighting (V8): the floodlights stand in the top corners, so
// every shadow falls DOWN-LEFT, away from the light — one consistent
// direction for every player and the ball, like the target mockup.
// LIGHT_DIR is a unit vector (screen space, y down); LIGHT_ANGLE is the
// rotation of a shadow ellipse's long axis. Shadows are elongated
// ellipses along that direction with soft edges (a radial gradient, dark
// at the feet end fading to transparent), never hard blobs under the
// boots. render.js imports these for the ball and celebration shadows,
// so all shadows share one light.
// ---------------------------------------------------------------------------
/** Unit vector shadows fall along (down-left, away from the top-corner floodlights). */
export const LIGHT_DIR = { x: -0.34, y: 0.94 };
/** Rotation of a shadow ellipse's long axis (radians). */
export const LIGHT_ANGLE = Math.atan2(LIGHT_DIR.y, LIGHT_DIR.x);

/** A soft directional shadow ellipse: dark at the centre, fading to
 *  transparent at the rim, long axis rotated by `angle`. Drawn in screen
 *  space; the caller positions it. */
export function drawSoftShadow(ctx, cx, cy, rx, ry, angle, alpha) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, `rgba(0,0,0,${alpha})`);
  grad.addColorStop(0.7, `rgba(0,0,0,${alpha * 0.55})`);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Player ground shadow (V8): an elongated soft ellipse along the light
 *  direction, centred slightly down-left of the feet — not a hard blob
 *  under the boots. `w` is the character's screen width (S * UNIT_H). */
export function drawShadow(ctx, x, groundY, w) {
  const rx = w * 0.36;
  const ry = w * 0.11;
  const cx = x + LIGHT_DIR.x * w * 0.09;
  const cy = groundY + 5 + LIGHT_DIR.y * w * 0.09;
  drawSoftShadow(ctx, cx, cy, rx, ry, LIGHT_ANGLE, 0.34);
}

function drawPart(ctx, img, px, py, angle, vw, vh, dy) {
  if (!img) return;
  ctx.save(); ctx.translate(px, py); ctx.rotate(angle);
  ctx.drawImage(img, -vw / 2, dy || 0, vw, vh); ctx.restore();
}

// Method C renderer: sprite head (from Method A idle PNG) + Method B
// procedural body. Unit space 52x73, ground y=70 — see shared.js header.
// x, groundY: feet position on screen. poseName: key of POSES.
// scale: px per unit (CHAR_SCALE for the 80px game character).
export function drawHybridChar(ctx, parts, headImg, x, groundY, poseName, scale, opts = {}) {
  const p = POSES[poseName] || POSES.idle;
  const o = opts;
  const S = scale || CHAR_SCALE;
  const torsoImg = parts['torso' + (o.number || 10)] || parts.torso;
  const squash = o.squash || 1;
  // shadow in screen space (unrotated), then the body in scaled space
  drawShadow(ctx, x, groundY, S * UNIT_H);
  ctx.save();
  ctx.translate(x, groundY);
  // Diving keeper: rotate the whole figure to lie along the dive line.
  if (o.rot) ctx.rotate(o.rot);
  ctx.translate(0, p.bob * S);
  ctx.rotate(p.lean);
  ctx.scale(S / Math.sqrt(squash), S * squash);
  // back arm (left), back leg, torso, front leg, front arm, head
  drawPart(ctx, parts.arm, -15, -42, p.armL, 8, 19);
  drawPart(ctx, parts.thigh, -4, -23, p.thighL, 9, 11);
  drawPart(ctx, parts.shin, -4 + Math.sin(p.thighL) * 11, -23 + Math.cos(p.thighL) * 11, p.thighL + p.shinL, 9, 13);
  drawPart(ctx, torsoImg, 0, -43, 0, 28, 27);
  drawPart(ctx, parts.thigh, 4, -23, p.thighR, 9, 11);
  drawPart(ctx, parts.shin, 4 + Math.sin(p.thighR) * 11, -23 + Math.cos(p.thighR) * 11, p.thighR + p.shinR, 9, 13);
  drawPart(ctx, parts.arm, 15, -42, p.armR, 8, 19);
  if (headImg) {
    // sprite head: same HEIGHT as the SVG head (32 units) so B and C heads
    // match; width follows the crop aspect, narrowed x0.92 (Fase 1: kepala
    // C terlalu lebar). Head tilts slightly with the pose (rotated around
    // the neck pivot at y=-43).
    const hh = 32, hw = hh * (headImg.naturalWidth / headImg.naturalHeight) * 0.92;
    ctx.save(); ctx.translate(0, -43); ctx.rotate(p.headTilt || 0);
    ctx.drawImage(headImg, -hw / 2, -hh + 2, hw, hh);
    if (o.headband) {
      // White sweatband across the forehead (goalkeeper marker).
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-hw * 0.4, -hh + 2 + hh * 0.3);
      ctx.lineTo(hw * 0.4, -hh + 2 + hh * 0.3);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    // Fallback: SVG head (same geometry as drawSvgChar in shared.js).
    const headKey = { smile: 'headSmile', focused: 'headFocused', shout: 'headShout', cheer: 'headCheer' }[p.head] || 'headSmile';
    drawPart(ctx, parts[headKey], 0, -43, p.headTilt || 0, 30, 32, -32);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Asset loading. SVG parts for all 8 clubs (numbers 1-11, the full shuffle
// range in teams.js) + the one shared sprite head (game/assets/head.png).
// Returns { parts: [per club], headImg } — headImg is null when the PNG
// cannot be loaded (the renderer falls back to the SVG head).
// ---------------------------------------------------------------------------
const HEAD_URL = './assets/head.png';
const ALL_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

function loadHeadImage(timeoutMs = 10000) {
  return new Promise((resolve) => {
    const img = new Image();
    const done = (v) => resolve(v);
    const timer = setTimeout(() => done(null), timeoutMs);
    img.onload = () => { clearTimeout(timer); done(img); };
    img.onerror = () => { clearTimeout(timer); done(null); };
    img.src = HEAD_URL;
  });
}

export async function loadCharacterAssets() {
  const parts = [];
  for (const club of CLUBS) {
    parts.push(await loadSvgParts(clubLook(club), ALL_NUMBERS));
  }
  const headImg = await loadHeadImage();
  return { parts, headImg };
}

/**
 * Draw one player with the hybrid character system.
 * assets: the object returned by loadCharacterAssets().
 * clubIndex: index into CLUBS. number: shirt number (for the torso).
 * poseName: key of POSES ('run'/'dribble' are resolved by the caller into
 * runA/runB and dribble/dribbleB; 'kick' is resolved into 'follow').
 * opts: { headband, rot }.
 */
export function drawCharacter(ctx, assets, clubIndex, number, x, groundY, poseName, opts = {}) {
  const parts = assets.parts[clubIndex];
  if (!parts) return;
  // V7: scaleMul (depth scale from the projection) scales the whole
  // figure — 1 when omitted, so the offscreen silhouette test is
  // unaffected.
  drawHybridChar(ctx, parts, assets.headImg, x, groundY, poseName, CHAR_SCALE * (opts.scaleMul || 1), {
    number,
    headband: !!opts.headband,
    rot: opts.rot || 0,
  });
}
