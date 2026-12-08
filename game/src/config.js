// Senja Cup — every tuning number, colour and club in one place.
// The pitch is a fixed 1280x720 logical area; the renderer scales it to the
// window, so no rule below depends on the screen size.
export const FIELD = { width: 1280, height: 720 };

// The pitch itself, with room above and below it for the two stands.
export const PITCH = { x: 80, y: 96, w: 1120, h: 528 };
export const GOAL = {
  halfWidth: 62, // goal mouth half-height in pitch units
  depth: 26, // how far the net sticks out past the goal line
  crossbar: 44, // ball height (z) under which a crossing counts as a goal
};

/** Fixed simulation step: 60 updates a second whatever the display rate. */
export const STEP = 1 / 60;

/** A half lasts 3 real minutes; a full match is two halves plus stoppage. */
export const HALF_SECONDS = 180;
export const STOPPAGE_SECONDS = 20;
/** Seconds the goal celebration banner and crowd wave last. */
export const CELEBRATION_SECONDS = 2.6;
/** Seconds the half-time panel shows before the second half kicks off. */
export const HALFTIME_SECONDS = 3.5;

export const PLAYER = {
  radius: 15,
  baseSpeed: 205,
  sprintSpeed: 268,
  accel: 1500,
  dribbleOffset: 17,
  staminaDrain: 16, // per second while sprinting
  staminaRegen: 9, // per second while not sprinting
  lowStamina: 30, // below this, speed and passing suffer
};

export const BALL = {
  radius: 8,
  friction: 0.35, // velocity kept per second while rolling
  trapRadius: 30,
  trapSpeed: 820, // a ball faster than this cannot be trapped
  passShort: 500,
  passLong: 720,
  shotMin: 850,
  shotMax: 1150,
  shotRiseMin: 170,
  shotRiseMax: 380,
  gravity: 1500,
};

export const AI = {
  pressRadius: 240, // how close the nearest defender presses the carrier
  shootRange: 320, // inside this, an attacker may shoot
  shootChance: 0.7, // per second inside range with a decent angle
  passChance: 0.9, // per second when pressured and a lane is open
  stealRate: 0.35, // steals per second of close contact with the carrier
  keeperDive: 300, // goalkeeper dive speed on a shot
  keeperSpeed: 235,
};

export const DIFFICULTIES = [
  { id: 'amateur', label: 'Amateur', speed: 0.88, error: 1.35, reaction: 0.45 },
  { id: 'pro', label: 'Pro', speed: 1.0, error: 1.0, reaction: 0.3 },
  { id: 'legend', label: 'Legend', speed: 1.1, error: 0.75, reaction: 0.18 },
];

/** Three shapes a manager can pick; they move the outfield spots and the AI's runs. */
export const FORMATIONS = {
  '2-1-1': { label: '2-1-1 Balanced', spots: { GK: [0.06, 0.5], DF: [0.28, 0.28], DF2: [0.28, 0.72], MF: [0.52, 0.5], FW: [0.74, 0.5] } },
  '1-2-1': { label: '1-2-1 Attacking', spots: { GK: [0.06, 0.5], DF: [0.3, 0.5], MF: [0.55, 0.28], MF2: [0.55, 0.72], FW: [0.78, 0.5] } },
  '1-1-2': { label: '1-1-2 Twin Strike', spots: { GK: [0.06, 0.5], DF: [0.3, 0.5], MF: [0.55, 0.5], FW: [0.76, 0.3], FW2: [0.76, 0.7] } },
};
export const FORMATION_IDS = ['2-1-1', '1-2-1', '1-1-2'];

/**
 * Eight invented clubs for the Senja Cup. No real club names, no real players:
 * every name below was made up for this game.
 */
export const CLUBS = [
  { name: 'Pantai Senja FC', short: 'PSF', home: '#f5c518', away: '#1d3557', accent: '#e63946', keeper: '#166534', stadium: 'Stadion Senja Raya' },
  { name: 'Gelora Merdeka', short: 'GMR', home: '#e63946', away: '#f1faee', accent: '#1d3557', keeper: '#1e40af', stadium: 'Stadion Gelora Merdeka' },
  { name: 'Bukit Angin United', short: 'BAU', home: '#2a9d8f', away: '#fefae0', accent: '#e76f51', keeper: '#991b1b', stadium: 'Stadion Bukit Angin' },
  { name: 'Sungai Biru FC', short: 'SBF', home: '#4361ee', away: '#ffd60a', accent: '#f1faee', keeper: '#166534', stadium: 'Stadion Sungai Biru' },
  { name: 'Kopi Pahit SC', short: 'KPS', home: '#6c3a1f', away: '#f4f1de', accent: '#bc6c25', keeper: '#1e40af', stadium: 'Stadion Kopi Pahit' },
  { name: 'Lembah Hijau FC', short: 'LHF', home: '#588157', away: '#dad7cd', accent: '#a3b18a', keeper: '#991b1b', stadium: 'Stadion Lembah Hijau' },
  { name: 'Pesisir United', short: 'PSU', home: '#ff7b00', away: '#003049', accent: '#eae2b7', keeper: '#1e40af', stadium: 'Stadion Pesisir' },
  { name: 'Pelita Malam FC', short: 'PMF', home: '#8338ec', away: '#ffbe0b', accent: '#3a0ca3', keeper: '#166534', stadium: 'Stadion Pelita Malam' },
];

/** First names and family names to build fictional squads from. */
export const NAME_POOL = {
  first: ['Agus', 'Budi', 'Citra', 'Dewi', 'Eko', 'Fajar', 'Gilang', 'Hendra', 'Intan', 'Joko', 'Kirana', 'Lukman', 'Made', 'Nadia', 'Putra', 'Raka', 'Sinta', 'Tono', 'Umar', 'Wulan', 'Yoga', 'Zaki', 'Arif', 'Bayu', 'Dimas'],
  last: ['Saputra', 'Wijaya', 'Santoso', 'Pratama', 'Nugroho', 'Hidayat', 'Kusuma', 'Ramadhan', 'Setiawan', 'Gunawan', 'Maharani', 'Anggraini', 'Firmansyah', 'Lestari', 'Purnama', 'Utama', 'Siregar', 'Halim', 'Rahmawati', 'Subrata'],
};

export const PALETTE = {
  backdrop: '#0c1a12',
  standTop: '#1c2b22',
  standBottom: '#16241c',
  pitchA: '#3f9e4d',
  pitchB: '#379245',
  line: 'rgba(255,255,255,0.92)',
  goalNet: 'rgba(255,255,255,0.85)',
  ball: '#f8f9fa',
  ballPatch: '#212529',
  trail: 'rgba(255,255,255,0.35)',
  hud: 'rgba(8,18,12,0.88)',
  hudText: '#f1faee',
  hudMuted: '#a7c4a0',
  panel: 'rgba(10,22,15,0.94)',
  panelEdge: '#f5c518',
  text: '#f1faee',
  muted: '#b7c9b3',
  gold: '#f5c518',
  red: '#e63946',
  banner: '#f5c518',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where the best Cup result is kept between visits (this browser only). */
export const BEST_KEY = 'senja-cup.best';
