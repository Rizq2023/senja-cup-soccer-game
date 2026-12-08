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

/** Skin tones (V15, Rizky — "Bisakah campur warna kulit pemain?"; V16
 *  respread, 8 Des — "Semuanya"): four tones mixed across every squad,
 *  like a real team — light, medium-light, tan, dark. A player keeps the
 *  same tone in every scene (it is derived from his shirt number + club,
 *  never random per frame). The head sprite (head.png, measured
 *  face-skin average (248,206,166)) is multiply-tinted to the tone at
 *  load time; the SVG body parts are built per tone.
 *  V16: the V15 set ['#f7d7b5', '#f2c89b', ...] measured only 3 of 4
 *  distinct — the multiply tint renders min(base, tone) per channel, so
 *  '#f7d7b5' rendered (247,206,166) and '#f2c89b' rendered (242,200,155)
 *  (Euclidean ~14) and both bucketed to the same tone. The new set
 *  spreads the tones so every rendered pair is >= ~65 apart: light
 *  (247,206,166), honey (226,164,104), tan (184,122,69), deep
 *  (138,84,38). */
export const SKIN_TONES = ['#f7d7b5', '#e2a468', '#b87a45', '#8a5426'];
/** Measured average face-skin colour of game/assets/head.png (the tint
 *  baseline for the multiply tint — see tintHeadImage). */
const HEAD_SKIN_BASE = [248, 206, 166];
const HAIR = '#2b2118';
const SOCK = '#f1faee';
const SHOE = '#20242a';

/** Which of the four skin tones a player has: shirt number + club, so the
 *  same player always has the same skin and the two teams do not mirror. */
export function skinToneFor(clubIndex, number) {
  return SKIN_TONES[((number || 10) + (clubIndex || 0)) % SKIN_TONES.length];
}

/** Hex #rrggbb -> [r, g, b]. */
function hexRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Shorts colour for a jersey (V15, Rizky — "Kenapa pemain kita seperti
 *  tidak punya celana"): the shorts must CONTRAST with the jersey, so the
 *  band at the hips reads as shorts instead of more shirt. Light jerseys
 *  get dark-navy shorts, dark jerseys get white shorts. */
export function shortsColor(jerseyHex) {
  const [r, g, b] = hexRgb(jerseyHex);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#1d3557' : '#f1faee';
}

/** How far the head sits above the torso so the neck shows (V15, Rizky —
 *  "Kenapa pemain kita seperti tidak punya leher"): the head is lifted
 *  this many units and a skin neck rect fills the gap. Unit space. */
export const NECK_LIFT = 5;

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
 * V15: the shorts CONTRAST with the jersey (shortsColor) so the hips read
 * as shorts, not more shirt; `skin` is the default tone (per-player tones
 * come from skinToneFor + the tone part sets, see loadCharacterAssets).
 */
export function clubLook(club) {
  return {
    jersey: club.home,
    trim: club.accent,
    number: '10',
    numberColor: numberColor(club.home),
    skin: SKIN_TONES[1],
    hair: HAIR,
    shorts: shortsColor(club.home),
    sock: SOCK,
    shoe: SHOE,
  };
}

/** The goalkeeper look (V15, Rizky — "Bisakah motif atau warna baju setiap
 *  kiper bedakan dengan pemain lainnya"): a keeper wears the club's
 *  `keeper` colour (config.js — dark green for PSF, dark blue for GMR,
 *  always far from both teams' outfield kits), white trim, black shorts.
 *  The white headband stays as a second keeper marker. */
export function keeperLook(club) {
  return {
    jersey: club.keeper || '#166534',
    trim: '#f1faee',
    number: '10',
    numberColor: numberColor(club.keeper || '#166534'),
    skin: SKIN_TONES[1],
    hair: HAIR,
    shorts: '#20242a',
    sock: SOCK,
    shoe: SHOE,
  };
}

/** The referee look (V17, Rizky — "kasih jarak lapangan kosong untuk
 *  wasit"): an all-black kit (black jersey, white trim, black shorts,
 *  white socks) — far from both teams' outfield kits (PSF yellow, GMR
 *  red) and from the keepers (dark green / dark blue), so the figure
 *  reads as the referee at a glance. No headband (that is the keeper
 *  marker). V18 (Rizky — "Apakah baju wasit memang ada nomor? Jika
 *  tidak ada hapus saja!"): a real referee wears NO number — only a
 *  badge, never a shirt number like a player — so `noNumber` omits
 *  the number from the torso SVG entirely (clubSvgParts honours it).
 *  The black kit + the bald head (baldHeadImage) are the identifiers.
 *  Skin tone is fixed (honey) so the referee is the same person in
 *  every scene. */
export function refereeLook() {
  return {
    jersey: '#151515',
    trim: '#f1faee',
    number: '10',
    numberColor: '#ffffff',
    noNumber: true,
    skin: SKIN_TONES[1],
    hair: HAIR,
    shorts: '#151515',
    sock: '#f1faee',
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
// ---------------------------------------------------------------------------
// SVG parts — SALINAN PERSIS dari eksperimen-v5/shared.js svgParts, split
// V15 into two sets so skin can vary per player without rebuilding the
// jerseys: clubSvgParts (jersey/trim/shorts/sock/shoe/numbers — NO skin)
// and toneSvgParts (skin only: the four SVG heads, the forearm + hand, the
// thigh). The split parts share ONE coordinate frame with the original
// single images (arm '-4 0 8 19', thigh '-4.5 0 9 11'), so drawing sleeve
// + forearm at the same pivot/size/angle overlays exactly like the old
// single arm image, and thighTop + thighSkin like the old thigh.
// Each part is a standalone SVG with its pivot at its origin.
// ---------------------------------------------------------------------------
function svgWrap(inner, vb, w, h) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${vb}">${inner}</svg>`;
}

/** Club parts (no skin): sleeve, shorts-top, shin, torsos. `team` is a
 *  clubLook / keeperLook. The torso's shorts band is TALLER now (V15:
 *  y 18..27, was 19..26) and in the contrasting shorts colour, so the
 *  shorts read clearly at the hips. */
export function clubSvgParts(team, nums) {
  const C = team;
  const numbers = nums || [10];
  const torsoSvg = (n) => `
      <defs><linearGradient id="jg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${C.jersey}"/><stop offset="1" stop-color="${shadeColor(C.jersey, 0.62)}"/>
      </linearGradient></defs>
      <rect x="-13" y="0" width="26" height="20" rx="5" fill="url(#jg)" stroke="${C.trim}" stroke-width="1.2"/>
      <rect x="-6" y="0" width="12" height="3" rx="1.5" fill="${C.trim}"/>
      <path d="M -5 3 L 0 8 L 5 3" stroke="${C.trim}" stroke-width="1.4" fill="none"/>
      <rect x="-13" y="4" width="2.5" height="16" fill="${C.trim}"/>
      <rect x="10.5" y="4" width="2.5" height="16" fill="${C.trim}"/>
      ${C.noNumber ? '' : `<text x="0" y="15" font-family="system-ui, sans-serif" font-size="11" font-weight="bold" fill="${C.numberColor}" text-anchor="middle">${n}</text>`}
      <rect x="-11" y="18" width="22" height="9" rx="2" fill="${C.shorts}" stroke="#2b2118" stroke-width="0.8"/>`;
  const out = {
    // pivot = shoulder (0,0); the sleeve covers y 0..6 of the 19-unit arm
    sleeve: svgWrap(`
      <defs><linearGradient id="jg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${C.jersey}"/><stop offset="1" stop-color="${shadeColor(C.jersey, 0.62)}"/>
      </linearGradient></defs>
      <rect x="-4" y="0" width="8" height="6" fill="url(#jg)" stroke="#2b2118" stroke-width="0.7"/>
      <rect x="-4" y="4.5" width="8" height="1.5" fill="${C.trim}"/>`,
      '-4 0 8 19', 8, 19),
    // pivot = hip (0,0); the shorts top covers y 0..5.5 of the 11-unit thigh
    thighTop: svgWrap(`
      <rect x="-4.5" y="0" width="9" height="5.5" fill="${C.shorts}"/>`,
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

/** Skin-tone parts (skin only): the four SVG heads, the forearm + hand,
 *  the thigh. `skin` is one of SKIN_TONES. The forearm / thighSkin share
 *  the arm / thigh frames, so they overlay their club halves exactly. */
export function toneSvgParts(skin) {
  const headFace = (mouth) => `
    <rect x="-4.5" y="-9" width="9" height="11" fill="${skin}" stroke="#2b2118" stroke-width="0.8"/>
    <circle cx="0" cy="-16" r="11" fill="${skin}" stroke="#2b2118" stroke-width="1.2"/>
    <circle cx="-11" cy="-16" r="2.4" fill="${skin}" stroke="#2b2118" stroke-width="0.8"/>
    <circle cx="11" cy="-16" r="2.4" fill="${skin}" stroke="#2b2118" stroke-width="0.8"/>
    <path d="M -11 -15 Q -13 -30 0 -29 Q 13 -30 11 -15 Q 9 -21 5 -20 Q 3 -25 0 -20 Q -3 -24 -6 -20 Q -9 -21 -11 -15 Z" fill="${HAIR}" stroke="#2b2118" stroke-width="1"/>
    <path d="M -6 -29 L -3 -33 L -1 -29 Z M 2 -30 L 5 -34 L 7 -29 Z" fill="${HAIR}" stroke="#2b2118" stroke-width="0.8"/>
    <ellipse cx="-4" cy="-16" rx="1.6" ry="2.2" fill="#2b2118"/>
    <ellipse cx="4" cy="-16" rx="1.6" ry="2.2" fill="#2b2118"/>
    <circle cx="-3.4" cy="-16.8" r="0.6" fill="#fff"/><circle cx="4.6" cy="-16.8" r="0.6" fill="#fff"/>
    <path d="M -6.5 -20.5 Q -4 -21.8 -1.5 -20.5 M 1.5 -20.5 Q 4 -21.8 6.5 -20.5" stroke="#2b2118" stroke-width="0.9" fill="none" stroke-linecap="round"/>
    ${mouth}`;
  const smile = `<path d="M -3 -10 Q 0 -7.5 3 -10" stroke="#2b2118" stroke-width="1" fill="none" stroke-linecap="round"/>`;
  const focused = `<path d="M -3 -9.5 L 3 -9.5" stroke="#2b2118" stroke-width="1.2" fill="none" stroke-linecap="round"/>`;
  const shout = `<ellipse cx="0" cy="-9" rx="2.4" ry="3" fill="#7a2e2e" stroke="#2b2118" stroke-width="0.8"/>`;
  const cheer = `<ellipse cx="0" cy="-9" rx="3" ry="3.6" fill="#7a2e2e" stroke="#2b2118" stroke-width="0.8"/><ellipse cx="0" cy="-7.6" rx="1.5" ry="1.2" fill="#e88"/>`;
  return {
    // pivot = neck (0,0); head spans -30..+2 in y
    headSmile: svgWrap(headFace(smile), '-15 -30 30 32', 30, 32),
    headShout: svgWrap(headFace(shout), '-15 -30 30 32', 30, 32),
    headCheer: svgWrap(headFace(cheer), '-15 -30 30 32', 30, 32),
    headFocused: svgWrap(headFace(focused), '-15 -30 30 32', 30, 32),
    // pivot = shoulder (0,0); the forearm + hand cover y 5..19 of the arm
    forearm: svgWrap(`
      <rect x="-3.2" y="5" width="6.4" height="11" rx="3" fill="${skin}" stroke="#2b2118" stroke-width="0.7"/>
      <circle cx="0" cy="17.5" r="2.8" fill="${skin}" stroke="#2b2118" stroke-width="0.7"/>`,
      '-4 0 8 19', 8, 19),
    // pivot = hip (0,0); the bare thigh covers y 5..11 of the thigh
    thighSkin: svgWrap(`
      <rect x="-4" y="5" width="8" height="6" rx="3.5" fill="${skin}" stroke="#2b2118" stroke-width="0.7"/>`,
      '-4.5 0 9 11', 9, 11),
  };
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Load a set of SVG strings as Images (data-URL, no network). */
async function loadSvgSet(parts) {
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

/** Multiply-tint the sprite head to a skin tone (V15): the face skin in
 *  head.png averages HEAD_SKIN_BASE, so filling with tone/base per channel
 *  (clamped to 1) shifts the skin to the tone while the dark hair and eyes
 *  stay dark (multiply only darkens them slightly). Returns a canvas,
 *  usable as a drawImage source — drawHybridChar reads width/height when
 *  naturalWidth is undefined (a canvas has none).
 *  V15b: the multiply fill is FULLY OPAQUE, so it also fills head.png's
 *  transparent corners — every player grew a white box behind his head.
 *  The fix re-applies the ORIGINAL alpha afterwards (destination-in with
 *  the source image): the tinted colour survives only where the sprite
 *  was opaque, and the transparent corners stay transparent — the head
 *  reads clean again, like V14, while the skin tone still varies. */
function tintHeadImage(img, tone) {
  const [tr, tg, tb] = hexRgb(tone);
  const r = Math.min(1, tr / HEAD_SKIN_BASE[0]);
  const g = Math.min(1, tg / HEAD_SKIN_BASE[1]);
  const b = Math.min(1, tb / HEAD_SKIN_BASE[2]);
  const c = document.createElement('canvas');
  // A canvas source has no naturalWidth — fall back to width/height
  // (baldHeadImage passes a repainted canvas back through here).
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
  ctx.fillRect(0, 0, c.width, c.height);
  // Restore the sprite's own alpha: keep the tinted colour only where
  // the original image was opaque (destination-in masks by the source
  // image's alpha, including its anti-aliased edges).
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  return c;
}

/** A bald version of the sprite head (V18, Rizky — "Wasi kasih kepala
 *  botak saja"). The hair in head.png is ONE connected dark mass — the
 *  crown on top plus the sides framing the face — while the eyes, brows
 *  and mouth are separate dark islands inside the face, divided from
 *  the hair by skin. A flood fill from the topmost dark pixel (the hair
 *  crown — the face sits lower) repaints ONLY that connected hair mass
 *  with the base skin colour, so the face keeps every feature and the
 *  head becomes uniformly skin: a bald head with the same silhouette
 *  and the same skin tone as the face. The repainted canvas is then
 *  multiply-tinted like tintHeadImage, so the bald scalp tints to
 *  exactly the face's tone (the repaint uses HEAD_SKIN_BASE, the tint
 *  baseline, so both end up the same colour). */
function baldHeadImage(img, tone) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const imageData = ctx.getImageData(0, 0, w, h);
  const d = imageData.data;
  // Hair-dark: opaque and dark brown/black (the hair is #2b2118; the
  // face skin is ~(248,206,166), far above this threshold, so the fill
  // can never leak into the face).
  const isHair = (i) => d[i + 3] > 128 && d[i] < 120 && d[i + 1] < 110 && d[i + 2] < 100;
  // Seed: the topmost dark pixel — the hair crown.
  let seed = -1;
  for (let i = 0; i < d.length; i += 4) {
    if (isHair(i)) { seed = i; break; }
  }
  if (seed >= 0) {
    const seen = new Uint8Array(w * h);
    const stack = [seed];
    seen[seed / 4] = 1;
    while (stack.length) {
      const cur = stack.pop();
      d[cur] = HEAD_SKIN_BASE[0];
      d[cur + 1] = HEAD_SKIN_BASE[1];
      d[cur + 2] = HEAD_SKIN_BASE[2];
      const px = (cur / 4) % w;
      const py = Math.floor((cur / 4) / w);
      const nb = [];
      if (px > 0) nb.push(cur - 4);
      if (px < w - 1) nb.push(cur + 4);
      if (py > 0) nb.push(cur - w * 4);
      if (py < h - 1) nb.push(cur + w * 4);
      for (const n of nb) {
        if (!seen[n / 4] && isHair(n)) { seen[n / 4] = 1; stack.push(n); }
      }
    }
  }
  ctx.putImageData(imageData, 0, 0);
  return tintHeadImage(c, tone);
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
  // back arm (left), back leg, torso, front leg, front arm, neck, head.
  // V15: the arm is sleeve + forearm and the thigh is shorts-top + bare
  // thigh, drawn at the same pivots/sizes/angles as the old single images
  // — so the silhouette is unchanged, only the skin tone varies per player.
  drawPart(ctx, parts.sleeve, -15, -42, p.armL, 8, 19);
  drawPart(ctx, parts.forearm, -15, -42, p.armL, 8, 19);
  drawPart(ctx, parts.thighTop, -4, -23, p.thighL, 9, 11);
  drawPart(ctx, parts.thighSkin, -4, -23, p.thighL, 9, 11);
  drawPart(ctx, parts.shin, -4 + Math.sin(p.thighL) * 11, -23 + Math.cos(p.thighL) * 11, p.thighL + p.shinL, 9, 13);
  drawPart(ctx, torsoImg, 0, -43, 0, 28, 27);
  drawPart(ctx, parts.thighTop, 4, -23, p.thighR, 9, 11);
  drawPart(ctx, parts.thighSkin, 4, -23, p.thighR, 9, 11);
  drawPart(ctx, parts.shin, 4 + Math.sin(p.thighR) * 11, -23 + Math.cos(p.thighR) * 11, p.thighR + p.shinR, 9, 13);
  drawPart(ctx, parts.sleeve, 15, -42, p.armR, 8, 19);
  drawPart(ctx, parts.forearm, 15, -42, p.armR, 8, 19);
  // Neck (V15): a skin column between the head and the jersey. The head is
  // lifted NECK_LIFT above the torso top (-43), so the neck shows as a
  // short skin band instead of the head sitting straight on the shirt.
  if (o.skin) {
    ctx.fillStyle = o.skin;
    ctx.fillRect(-4.5, -43 - NECK_LIFT - 2, 9, NECK_LIFT + 4);
  }
  if (headImg) {
    // sprite head: same HEIGHT as the SVG head (32 units) so B and C heads
    // match; width follows the crop aspect, narrowed x0.92 (Fase 1: kepala
    // C terlalu lebar). Head tilts slightly with the pose (rotated around
    // the neck pivot at y=-43-NECK_LIFT). (A tinted head is a canvas, not
    // an Image, so naturalWidth is undefined — fall back to width/height.)
    const hh = 32;
    const iw = headImg.naturalWidth || headImg.width;
    const ih = headImg.naturalHeight || headImg.height;
    const hw = hh * (iw / ih) * 0.92;
    ctx.save(); ctx.translate(0, -43 - NECK_LIFT); ctx.rotate(p.headTilt || 0);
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
    drawPart(ctx, parts[headKey], 0, -43 - NECK_LIFT, p.headTilt || 0, 30, 32, -32);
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
  const keeperParts = [];
  for (const club of CLUBS) {
    parts.push(await loadSvgSet(clubSvgParts(clubLook(club), ALL_NUMBERS)));
    keeperParts.push(await loadSvgSet(clubSvgParts(keeperLook(club), ALL_NUMBERS)));
  }
  const tones = [];
  for (const tone of SKIN_TONES) tones.push(await loadSvgSet(toneSvgParts(tone)));
  const headImg = await loadHeadImage();
  // One multiply-tinted head per skin tone (V15); headImg itself is kept
  // as the untinted original (the section-12 "sprite head loaded" check
  // and any caller that wants the plain head). Null when the PNG failed
  // to load — the renderer then falls back to the SVG heads.
  const headImgs = headImg ? SKIN_TONES.map((tone) => tintHeadImage(headImg, tone)) : [null, null, null, null];
  // The referee (V17): the black-kit look merged with the fixed honey
  // skin tone, plus the honey-tinted head — a single part set, like one
  // club's merged set, so drawReferee is one drawHybridChar call.
  // V18 (Rizky — "Wasi kasih kepala botak saja"): the referee is bald
  // — the hair mass is repainted with the base skin colour, then
  // tinted to the same honey tone as the face, so the scalp matches.
  const refereeClubParts = await loadSvgSet(clubSvgParts(refereeLook(), ALL_NUMBERS));
  const refereeParts = { ...refereeClubParts, ...tones[1] };
  const refereeHead = headImg ? baldHeadImage(headImg, SKIN_TONES[1]) : null;
  // Merged part sets per (club, keeper?, tone), so drawCharacter does not
  // build an object per player per frame: merged[club][0|1][toneIndex].
  const merged = [];
  for (let c = 0; c < CLUBS.length; c += 1) {
    merged[c] = [[], []];
    for (let k = 0; k < 2; k += 1) {
      for (let t = 0; t < SKIN_TONES.length; t += 1) {
        merged[c][k][t] = { ...(k === 1 ? keeperParts[c] : parts[c]), ...tones[t] };
      }
    }
  }
  return { parts, keeperParts, tones, headImg, headImgs, merged, refereeParts, refereeHead };
}

/**
 * Draw one player with the hybrid character system.
 * assets: the object returned by loadCharacterAssets().
 * clubIndex: index into CLUBS. number: shirt number (for the torso).
 * poseName: key of POSES ('run'/'dribble' are resolved by the caller into
 * runA/runB and dribble/dribbleB; 'kick' is resolved into 'follow').
 * opts: { headband, rot, keeper, scaleMul }. V15: the skin tone comes from
 * the shirt number + club (skinToneFor) and the keeper wears the keeper
 * look (opts.keeper) — so the same player always has the same skin and
 * the keeper is always visibly different.
 */
export function drawCharacter(ctx, assets, clubIndex, number, x, groundY, poseName, opts = {}) {
  const toneIndex = SKIN_TONES.indexOf(skinToneFor(clubIndex, number));
  const keeper = !!opts.keeper;
  const merged = assets.merged
    ? assets.merged[clubIndex][keeper ? 1 : 0][toneIndex]
    : assets.parts[clubIndex]; // fallback for hand-built assets in tests
  const head = assets.headImgs ? assets.headImgs[toneIndex] : assets.headImg;
  // V7: scaleMul (depth scale from the projection) scales the whole
  // figure — 1 when omitted, so the offscreen silhouette test is
  // unaffected.
  drawHybridChar(ctx, merged, head, x, groundY, poseName, CHAR_SCALE * (opts.scaleMul || 1), {
    number,
    headband: !!opts.headband,
    rot: opts.rot || 0,
    skin: SKIN_TONES[toneIndex],
  });
}

/**
 * Draw the referee (V17). Same hybrid character system as the players,
 * but the all-black kit from refereeLook() — never a club kit, never a
 * headband. The referee stands and watches (pose 'idle' in the staged
 * scenes); the caller may pass 'run'/'runA'/'runB' while play moves.
 * opts: { rot, scaleMul }. Falls back to the first club's parts when
 * the referee part set is missing (hand-built assets in tests).
 */
export function drawReferee(ctx, assets, x, groundY, poseName, opts = {}) {
  const parts = assets.refereeParts || assets.parts[0];
  const head = assets.refereeHead || assets.headImg;
  drawHybridChar(ctx, parts, head, x, groundY, poseName, CHAR_SCALE * (opts.scaleMul || 1), {
    number: 10,
    headband: false,
    rot: opts.rot || 0,
    skin: SKIN_TONES[1],
  });
}
