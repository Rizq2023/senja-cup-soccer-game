// Senja Cup — boot and the one loop. Input is read every frame, the match
// advances in fixed 1/60 s steps, and the renderer paints what is there. The
// game moves between screens: title, Cup bracket, play, paused, penalties
// (inside play) and full time.
//
// ?seed=N fixes the match. ?shot=cover|buildup|shot|goal|fulltime (with &seed=N)
// stages that scene instead of running the loop, paints it twice and sets
// window.__shotReady for a screenshot. ?selftest=1 runs the checks below and
// sets window.__selftest when they finish.
import { BEST_KEY, CELEBRATION_SECONDS, CLUBS, DIFFICULTIES, FORMATION_IDS, FORMATIONS, PITCH, STEP } from './config.js';
import { createRandom, shuffle } from './random.js';
import { createAudio } from './audio.js';
import { ACTION_CONFIRM, ACTION_PASS, ACTION_PAUSE, ACTION_SHOOT, ACTION_SWITCH, createInput } from './input.js';
import { EVENT_FULLTIME, EVENT_GOAL, EVENT_HALF, EVENT_PASS, EVENT_SAVE, EVENT_SHOT, EVENT_WHISTLE, createMatch, matchClockText, matchMinuteFor } from './match.js';
import { SCREEN_CUP, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, LINESMAN_SPOTS, aimLineFor, createRenderer, fulltimeZoomFor, goalZoomFor, mapX, poseFor, project, refereeFor, shotZoomFor, standScaleAt } from './render.js';
import { CHAR_SCALE, NECK_LIFT, POSES, SKIN_TONES, VIS_H, drawCharacter, loadCharacterAssets, shortsColor, skinToneFor } from './characters.js';
import { PLAYER } from './config.js';
import { stageShot } from './shots.js';

const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const selftest = params.get('selftest') === '1';
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const audio = createAudio();
const input = createInput(canvas);
// The renderer and the character assets are created by boot() (below): the
// game waits for the character assets (sprite head + SVG parts) before it
// draws anything, so a staged screenshot never catches a half-loaded
// character. When the head PNG cannot be loaded the renderer falls back
// to the SVG head — the game still works, only the face is simpler.
let renderer = null;
let charAssets = null;

function readBest() {
  try {
    return window.localStorage.getItem(BEST_KEY) || '';
  } catch {
    return '';
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, value);
  } catch { /* storage can be off; the best then lasts this visit only */ }
}

/** A demo match that plays itself behind the title screen. */
function demoMatch() {
  return createMatch({
    rnd: createRandom(7),
    homeClub: 0, awayClub: 1,
    difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick',
  });
}

/** One random Cup score line: 0–3 goals each, never a draw in a knockout tie. */
function cupScore(rnd) {
  let a = Math.floor(rnd() * 4);
  let b = Math.floor(rnd() * 4);
  if (a === b) b = (b + 1) % 4;
  return [a, b];
}

function runShot(name) {
  const staged = stageShot(name, seed);
  const match = staged.match;
  const ui = {
    screen: staged.screen, time: 0,
    difficulty: DIFFICULTIES[1], formationLabel: FORMATIONS['2-1-1'].label,
    bracket: [], best: readBest(),
  };
  let painted = 0;
  function paint() {
    renderer.draw(match.state, ui);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runSelftest() {
  const log = [];
  const ok = (name, cond) => log.push(`${cond ? 'PASS' : 'FAIL'} ${name}`);
  try {
    // 1. A match boots 5v5 with the ball at the centre spot.
    const m1 = createMatch({ rnd: createRandom(1), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    ok('boot 5v5', m1.state.teams[0].length === 5 && m1.state.teams[1].length === 5);
    ok('ball at centre', Math.abs(m1.state.ball.x - 640) < 60);
    ok('controlled player picked', m1.state.controlled !== null && m1.state.controlled.team === 0);

    // 2. A pass leaves the foot and is trapped by a teammate.
    const kicker = m1.state.ball.owner;
    m1.doPass(kicker, null);
    let trapped = false;
    for (let i = 0; i < 240; i += 1) {
      m1.step(STEP, { dx: 0, dy: 0 });
      if (m1.state.ball.owner && m1.state.ball.owner.team === 0) { trapped = true; break; }
    }
    ok('pass trapped by teammate', trapped);

    // 3. A shot from close range ends in a goal, a save, or a live ball.
    const m2 = createMatch({ rnd: createRandom(2), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    const shooter = m2.state.teams[0][4];
    shooter.x = 1020; shooter.y = 360;
    m2.state.ball.owner = shooter;
    m2.state.ball.x = shooter.x + 17; m2.state.ball.y = shooter.y;
    m2.doShoot(shooter, 0.9, null);
    let resolved = false;
    for (let i = 0; i < 300; i += 1) {
      const ev = m2.step(STEP, { dx: 0, dy: 0 });
      if (m2.state.phase === 'goal' || (ev & EVENT_SAVE) || m2.state.ball.owner) { resolved = true; break; }
    }
    ok('shot resolves (goal/save/trap)', resolved);

    // 4. Sprinting drains stamina; standing still restores it.
    const m3 = createMatch({ rnd: createRandom(3), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    const runner = m3.state.controlled;
    const before = runner.stamina;
    for (let i = 0; i < 300; i += 1) m3.step(STEP, { dx: 1, dy: 0, sprint: true });
    ok('sprint drains stamina', runner.stamina < before - 10);

    // 5. A full match plays out to the full-time whistle with statistics.
    const m4 = createMatch({ rnd: createRandom(4), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    let steps = 0;
    while (m4.state.phase !== 'fulltime' && steps < 40000) {
      const ctrl = m4.state.controlled;
      m4.step(STEP, ctrl ? m4.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
      steps += 1;
    }
    ok('full match reaches full time', m4.state.phase === 'fulltime');
    ok('match lasted two halves', m4.state.half === 2 && steps > 15000);
    ok('stats recorded', m4.state.stats.passes[0] + m4.state.stats.passes[1] > 5);
    ok('man of the match picked', m4.state.manOfMatch !== null);

    // 6. A drawn Cup tie goes to penalties and produces a winner.
    const m5 = createMatch({ rnd: createRandom(5), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'cup' });
    m5.state.half = 2;
    m5.state.clock = 199;
    m5.state.score = [1, 1];
    for (let i = 0; i < 120 && m5.state.phase !== 'penalties'; i += 1) {
      m5.step(STEP, { dx: 0, dy: 0 });
    }
    ok('drawn cup tie goes to penalties', m5.state.phase === 'penalties');
    let kicks = 0;
    while (m5.state.phase === 'penalties' && kicks < 14) {
      m5.penaltyKick(m5.aiPenaltyDir(true), m5.aiPenaltyDir(false));
      kicks += 1;
    }
    ok('penalties produce a winner', m5.state.phase === 'fulltime' && m5.state.winner !== null);

    // 7. The visual patch: a hard shot is flagged for the gold trail, and
    // the goal celebration (with confetti) draws without error.
    const m6 = createMatch({ rnd: createRandom(6), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    const shooter6 = m6.state.teams[0][4];
    shooter6.x = 1020; shooter6.y = 360;
    m6.state.ball.owner = shooter6;
    m6.state.ball.x = shooter6.x + 17; m6.state.ball.y = shooter6.y;
    m6.doShoot(shooter6, 0.9, null);
    ok('hard shot flagged (shotBy + speed over pass)', m6.state.ball.shotBy === 0 && Math.hypot(m6.state.ball.vx, m6.state.ball.vy) > 800);
    const m7 = createMatch({ rnd: createRandom(7), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    m7.state.phase = 'goal';
    m7.state.phaseTimer = CELEBRATION_SECONDS;
    m7.state.crowd = 1;
    m7.state.banner = { text: 'GOOOL!', sub: 'Pantai Senja FC — 1 : 0', team: 0, t: CELEBRATION_SECONDS };
    let drewGoal = false;
    try {
      renderer.draw(m7.state, { screen: SCREEN_PLAY, time: 0, difficulty: DIFFICULTIES[1], formationLabel: FORMATIONS['2-1-1'].label, bracket: [], best: '' });
      drewGoal = true;
    } catch { drewGoal = false; }
    ok('goal celebration draws (confetti)', drewGoal);

    // 8. The v2 visual overhaul: every staged scene draws without error, and
    // the canvas actually carries the new visuals (gold arc/ad boards,
    // player figures, bottom panels + minimap). Pixel counts are loose
    // smoke checks, not exact art — the real check is the screenshots.
    const px = canvas.getContext('2d');
    function countIn(x0, y0, w, h, pred) {
      const data = px.getImageData(x0, y0, w, h).data;
      let n = 0;
      for (let i = 0; i < data.length; i += 16) {
        if (pred(data[i], data[i + 1], data[i + 2])) n += 1;
      }
      return n;
    }
    const ui8 = { screen: SCREEN_PLAY, time: 0, difficulty: DIFFICULTIES[1], formationLabel: FORMATIONS['2-1-1'].label, bracket: [], best: '' };
    let drewAll = true;
    for (const name of ['cover', 'shot', 'goal', 'fulltime']) {
      try {
        const staged = stageShot(name, 1);
        renderer.draw(staged.match.state, { ...ui8, screen: staged.screen });
      } catch { drewAll = false; }
    }
    ok('v2 scenes draw (cover/shot/goal/fulltime)', drewAll);
    try {
      renderer.draw(demoMatch().state, { ...ui8, screen: SCREEN_TITLE });
    } catch { drewAll = false; }
    ok('v2 title draws', drewAll);
    // The shot scene again, then look for the golden arc + ad boards (warm
    // gold/orange), the red kit, and the bottom panels (dark + bright).
    const shotStaged = stageShot('shot', 1);
    renderer.draw(shotStaged.match.state, ui8);
    const warm = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 200 && g > 110 && b < 160);
    const red = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 170 && g < 110 && b < 110);
    const panelDark = countIn(16, 650, 280, 64, (r, g, b) => r < 40 && g < 60 && b < 45);
    const panelBright = countIn(16, 650, 280, 64, (r, g, b) => r > 180 && g > 180 && b > 150);
    const mapDark = countIn(560, 650, 160, 64, (r, g, b) => r < 40 && g < 60 && b < 45);
    ok('v2 gold arc/boards/kit present', warm > 200);
    ok('v2 red kit present', red > 30);
    ok('v2 player panel present', panelDark > 3000 && panelBright > 20);
    ok('v2 minimap present', mapDark > 2000);

    // 9. The v3 visual overhaul: chibi heads (more skin), packed stadium
    // rows, a full-time celebration, and a bigger GOOOL!. Same loose pixel
    // smoke checks as v2 — the real check is the screenshots.
    const shot3 = stageShot('shot', 1);
    renderer.draw(shot3.match.state, ui8);
    const skin = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 120 && g > 70 && b > 30 && r > g + 15 && g > b + 10 && r - b < 130);
    ok('v3 chibi skin present', skin > 100);
    const stand = countIn(0, 0, 400, 50, (r, g, b) => !(r < 40 && g < 60 && b < 50));
    ok('v3 stadium rows present', stand > 200);
    const full3 = stageShot('fulltime', 1);
    renderer.draw(full3.match.state, { ...ui8, screen: SCREEN_OVER });
    // One winner's torso (red kit, full brightness) in the celebration row.
    // The v4 celebration is bigger and zoomed, so the region moved from the
    // v3 spot (580, 640) to the second celebrant's torso. (V7: the jersey
    // gradient darkens the torso's BOTTOM half, so the region moves up to
    // the bright top half — measured 271 bright samples there, vs 86 in
    // the old spot.)
    const celeb = countIn(540, 610, 90, 40, (r, g, b) => (r > 200 && g > 160 && b < 80) || (r > 170 && g < 110 && b < 110));
    ok('v3 celebration draws (fulltime)', celeb > 150);
    const goal3 = stageShot('goal', 1);
    renderer.draw(goal3.match.state, ui8);
    const bigGool = countIn(200, 180, 880, 160, (r, g, b) => r > 200 && g > 160 && b < 120);
    ok('v3 big GOOOL present', bigGool > 300);

    // 10. The v4 visual overhaul: bigger sprites (picture 2x, physics
    // unchanged) and the goal/full-time camera zoom. Same loose pixel
    // smoke checks as v2/v3 — the real check is the screenshots.
    const goal4 = stageShot('goal', 1);
    const gz = goalZoomFor(goal4.match.state);
    ok('v4 goal zoom active (1.6x on scorer)', gz !== null && gz.z > 1.4 && gz.fx >= 0 && gz.fx <= 1280 && gz.fy >= 0 && gz.fy <= 720);
    const fz = fulltimeZoomFor();
    ok('v4 fulltime zoom active (1.3x on celebration)', fz !== null && fz.z > 1.2 && fz.fx === 640 && fz.fy === 640);
    renderer.draw(goal4.match.state, ui8);
    const goalSkin = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 120 && g > 70 && b > 30 && r > g + 15 && g > b + 10 && r - b < 130);
    ok('v4 goal zoom shows big players (skin)', goalSkin > 150);
    const shot4 = stageShot('shot', 1);
    renderer.draw(shot4.match.state, ui8);
    const skin4 = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 120 && g > 70 && b > 30 && r > g + 15 && g > b + 10 && r - b < 130);
    ok('v4 big sprites (skin)', skin4 > 200);
    let drew4 = true;
    for (const name of ['cover', 'shot', 'goal', 'fulltime']) {
      try {
        const staged = stageShot(name, 1);
        renderer.draw(staged.match.state, { ...ui8, screen: staged.screen });
      } catch { drew4 = false; }
    }
    ok('v4 scenes draw (cover/shot/goal/fulltime)', drew4);

    // 11. The v5 visual overhaul: faces + KICK/PASS poses, stands around
    // the pitch + a crowd frame during the goal zoom, and the shooting
    // camera. Same loose pixel smoke checks as v2–v4 — the real check is
    // the screenshots.
    const m8 = createMatch({ rnd: createRandom(8), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    const shooter8 = m8.state.teams[0][4];
    shooter8.x = 1020; shooter8.y = 360;
    m8.state.ball.owner = shooter8;
    m8.state.ball.x = shooter8.x + 17; m8.state.ball.y = shooter8.y;
    ok('v5 pose run (ball owned)', poseFor(m8.state, shooter8) === 'run');
    m8.doShoot(shooter8, 0.9, null);
    ok('v5 pose kick (shot in flight)', poseFor(m8.state, shooter8) === 'kick');
    // A teammate not involved in the shot is 'run' or 'idle' (never kick /
    // pass / dive). He is standing still at this instant — no steps have
    // run yet — so 'idle' is the correct pose for him here.
    ok('v5 pose run/idle for a teammate during a shot', ['run', 'idle'].includes(poseFor(m8.state, m8.state.teams[0][3])));
    // The KICK pose reads as a kick: the follow-through silhouette (arms
    // flung wide + leg out) is wider than the idle silhouette. Rendered on
    // an offscreen canvas so the test does not depend on match state or on
    // the ball covering the foot right after the kick. (An earlier version
    // of this test counted dark pixels in a fixed box beside the shooter;
    // that box is wrong for the hybrid character — the follow-through foot
    // lands close to the ball, which covers it in the frozen post-kick
    // frame, while the staged shot frame shows it clearly.)
    const off = document.createElement('canvas');
    off.width = 200; off.height = 120;
    const octx = off.getContext('2d');
    const silhouetteWidth = (poseName) => {
      octx.fillStyle = '#2f7d32'; octx.fillRect(0, 0, 200, 120);
      drawCharacter(octx, charAssets, 0, 10, 100, 100, poseName, {});
      const d = octx.getImageData(0, 0, 200, 120).data;
      let minX = 200, maxX = 0;
      for (let y = 0; y < 120; y += 1) for (let x = 0; x < 200; x += 1) {
        const i = (y * 200 + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (!(r > 30 && r < 70 && g > 100 && g < 150 && b > 30 && b < 70)) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      return maxX - minX;
    };
    ok('v5 KICK pose silhouette wider than idle', silhouetteWidth('follow') > silhouetteWidth('idle') + 4);
    const m9 = createMatch({ rnd: createRandom(9), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    const passer9 = m9.state.ball.owner;
    m9.doPass(passer9, null);
    ok('v5 pose pass (pass in flight)', poseFor(m9.state, passer9) === 'pass');
    let passSettledRun = false;
    for (let i = 0; i < 240; i += 1) {
      m9.step(STEP, { dx: 0, dy: 0 });
      // The pass pose must not stick once the ball is trapped: the passer
      // is back to 'run' (or 'idle' if he is standing still at that
      // instant — he has barely started moving after the pass).
      if (m9.state.ball.owner) { passSettledRun = ['run', 'idle'].includes(poseFor(m9.state, passer9)); break; }
    }
    ok('v5 pose run/idle after the pass is trapped', passSettledRun);
    // Faces: dark eyes + mouth on the controlled player's head in the
    // cover scene. The head now sits 80px tall (Fase 2 hybrid character),
    // so the face is around y-62, not y-24 as in the v5 primitive figure.
    // The box sits below the hairline, so hair cannot fake it; the ring,
    // name and ball all sit outside it.
    const cover5 = stageShot('cover', 1);
    renderer.draw(cover5.match.state, ui8);
    const ctrl5 = cover5.match.state.controlled;
    // V7: the face is drawn at the PROJECTED position (both x and y — the
    // foreshortening lifts the head) at a depth-scaled height: the eyes
    // sit ~59*scale above the feet. (V6: the map shifted the head by up to
    // ~18px near the edges; V7 moves it in y too.) V15: the head is
    // lifted NECK_LIFT (6 units) for the neck, so the eyes sit ~65*scale
    // above the feet.
    const faceP5 = project(ctrl5.x, ctrl5.y);
    const face = countIn(faceP5.x - 12, faceP5.y - 65 * faceP5.scale - 8, 24, 16, (r, g, b) => r < 90 && g < 75 && b < 65);
    ok('v5 face drawn (eyes + mouth)', face >= 3);
    // Side stands: the left strip is packed seats now, not bare backdrop.
    const sideStand = countIn(8, 150, 44, 450, (r, g, b) => r > 80 || g > 80 || b > 80);
    ok('v5 side stands present', sideStand > 200);
    // Goal crowd: REMOVED in V15 (Rizky — spectators were standing ON the
    // pitch during the goal zoom). The top strip of the goal scene must
    // now be pitch-green, not crowd: the screen-space goal-crowd frame
    // is gone, so the zoomed top strip shows grass (plus the scoreboard
    // panel at x 400..880 — the sample x 100..300 is clear of it).
    const goal5 = stageShot('goal', 1);
    renderer.draw(goal5.match.state, ui8);
    const goalTopGreen = countIn(100, 4, 200, 20, (r, g, b) => g > 100 && g > r + 20 && g > b + 10);
    ok('v15 no crowd on the pitch during goal zoom (top strip is green)', goalTopGreen > 50);
    // Shooting camera: the staged shot is caught fully zoomed, and the
    // ball and the attacked goal both sit inside the zoomed window.
    const shot5 = stageShot('shot', 1);
    const sz = shotZoomFor(shot5.match.state);
    ok('v5 shooting camera active (1.2x)', sz !== null && sz.z > 1.1);
    if (sz) {
      const lx = sz.fx - sz.fx / sz.z;
      const rx = sz.fx + (1280 - sz.fx) / sz.z;
      const ly = sz.fy - sz.fy / sz.z;
      const ry = sz.fy + (720 - sz.fy) / sz.z;
      const b5 = shot5.match.state.ball;
      const gx = shot5.match.state.attackRight[b5.shotBy] ? 1200 : 80;
      ok('v5 shooting camera keeps ball + goal in frame', b5.x >= lx && b5.x <= rx && b5.y >= ly && b5.y <= ry && gx >= lx && gx <= rx && 360 >= ly && 360 <= ry);
    } else {
      ok('v5 shooting camera keeps ball + goal in frame', false);
    }
    renderer.draw(shot5.match.state, ui8);
    const skin5 = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 120 && g > 70 && b > 30 && r > g + 15 && g > b + 10 && r - b < 130);
    ok('v5 shot scene still shows big sprites (skin)', skin5 > 200);

    // 12. The v5-premium hybrid character system (Fase 2): sprite head +
    // procedural SVG body, 80px visual, collision radius untouched.
    ok('premium assets loaded (8 clubs)', charAssets !== null && charAssets.parts.length === 8
      && charAssets.parts.every((p) => p !== null && p.torso10 !== null));
    ok('premium sprite head loaded', charAssets !== null && charAssets.headImg !== null);
    ok('premium visual height 80px', VIS_H === 80 && Math.abs(CHAR_SCALE - 80 / 75) < 0.001);
    ok('premium collision radius still 15', PLAYER.radius === 15);
    ok('premium poses exist (idle/run/dribble/shoot/follow/pass/dive/celebrate)',
      ['idle', 'runA', 'runB', 'dribble', 'dribbleB', 'shoot', 'follow', 'pass', 'dive', 'celebrate']
        .every((k) => Object.prototype.hasOwnProperty.call(POSES, k)));
    const m12 = createMatch({ rnd: createRandom(12), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    const idle12 = m12.state.teams[0][1];
    idle12.vx = 0; idle12.vy = 0;
    ok('premium pose idle (standing, no ball)', poseFor(m12.state, idle12) === 'idle');
    const drib12 = m12.state.ball.owner;
    drib12.vx = 120; drib12.vy = 0;
    ok('premium pose dribble (ball owner on the move)', poseFor(m12.state, drib12) === 'dribble');
    const goal12 = stageShot('goal', 1);
    const scorer12 = goal12.match.state.teams[goal12.match.state.banner.team]
      .find((p) => p.name === goal12.match.state.scorers[goal12.match.state.banner.team].slice(-1)[0].name);
    ok('premium pose celebrate (scorer during goal)', scorer12 !== undefined && poseFor(goal12.match.state, scorer12) === 'celebrate');
    // The four staged scenes still draw with the new characters, and the
    // controlled player's face (sprite head) is visible in the cover.
    let drew12 = true;
    for (const name of ['cover', 'shot', 'goal', 'fulltime']) {
      try {
        const staged = stageShot(name, 1);
        renderer.draw(staged.match.state, { ...ui8, screen: staged.screen });
      } catch { drew12 = false; }
    }
    ok('premium scenes draw (cover/shot/goal/fulltime)', drew12);
    const cover12 = stageShot('cover', 1);
    renderer.draw(cover12.match.state, ui8);
    const ctrl12 = cover12.match.state.controlled;
    // V7: the sprite head is drawn at the projected position (see above).
    // V15: + the neck lift, so the eyes sit ~65*scale above the feet.
    const faceP12 = project(ctrl12.x, ctrl12.y);
    const face12 = countIn(faceP12.x - 12, faceP12.y - 65 * faceP12.scale - 8, 24, 16, (r, g, b) => r < 90 && g < 75 && b < 65);
    ok('premium sprite face drawn (eyes + mouth)', face12 >= 3);
    // 13. The V6 2.5D broadcast style: mild trapezoid pitch, 3D goals,
    // organised ad boards, floodlight towers, individual crowd figures.
    // (Pixel counts are loose smoke checks; the screenshots are the real
    // check.) The cover scene shows the whole pitch, both goals, the
    // stands, the boards and the towers.
    const cover13 = stageShot('cover', 1);
    renderer.draw(cover13.match.state, ui8);
    // (V15c: the goal clear zone paints the side strips pitch green, so
    // a GREEN span can no longer see the pitch edge — the zone and the
    // pitch are the same green. The pitch's WHITE outline is the edge
    // now: it is redrawn by drawPitch after the zone paint. Measure the
    // span between the leftmost white pixel in the left half and the
    // rightmost white pixel in the right half, at y=126 / y=594 — clear
    // of the corner arcs (r=14 at y=96/624), the penalty boxes
    // (y 230-490), players and panels. Only the outline is white there.)
    const isWhite13 = (r, g, b) => r > 200 && g > 200 && b > 200;
    const whiteSpan = (y) => {
      const row = px.getImageData(0, y, canvas.width, 1).data;
      let left = -1;
      let right = -1;
      for (let x = 0; x < 640; x += 1) {
        const i = x * 4;
        if (isWhite13(row[i], row[i + 1], row[i + 2])) { left = x; break; }
      }
      for (let x = canvas.width - 1; x > 640; x -= 1) {
        const i = x * 4;
        if (isWhite13(row[i], row[i + 1], row[i + 2])) { right = x; break; }
      }
      return right - left;
    };
    const topSpan = whiteSpan(PITCH.y + 30);
    const botSpan = whiteSpan(PITCH.y + PITCH.h - 30);
    ok('v6 trapezoid pitch (top edge narrower than bottom)', botSpan - topSpan > 40);
    // 3D goal: white mesh ABOVE the goal mouth (the roof), where the old
    // flat net had nothing. (V7: the stronger trapezoid pushed the goal
    // mouth right — the roof is now at x ~98..138, so the region moves.)
    const roofWhite = countIn(95, 255, 45, 45, (r, g, b) => r > 200 && g > 200 && b > 200);
    ok('v6 3D goal net (white mesh above the mouth)', roofWhite > 20);
    // Vertical side board: REMOVED in V15 (Rizky — the straight boards
    // read as a border, not part of the pitch). The left edge must now
    // be GREEN, not gold: no gold pixels in the old board strip
    // (x 0..22, y 300..420). (V15c: the edge is plain goal-zone green —
    // the old "crowd present" check would pass on the green itself via
    // its loose predicate, so it is replaced by a green check.)
    const sideGold = countIn(0, 300, 22, 120, (r, g, b) => r > 200 && g > 160 && b < 120);
    const sideGreen = countIn(0, 300, 22, 120, (r, g, b) => g > 100 && g > r + 20 && g > b + 10);
    ok('v15 vertical side board gone (left edge is green, no gold)', sideGold < 5 && sideGreen > 200);
    // (V11: the long banner is BIGGER — 24px tall (y 72..96, was 14px)
    // with 14px text (was 11px), like the target mockup — Rizky: the
    // v10 banner was a thin line. It still sits directly above the
    // pitch, BELOW the top stands (now 5 rows ending at y~56), so it
    // covers NO spectator. Proof: gold text pixels on the boards
    // (x 100..300, the left board group's text — the centre-gap text
    // is gone in V18, hidden behind the scoreboard, so the boards
    // carry the name now) and ZERO skin pixels in the centre gap
    // (x 400..880, y 60..84 — the scoreboard covers the stands there,
    // so any skin would be a spectator poking under it; the sides are
    // covered by the opaque boards, and the 5th row's position is
    // proven by the section-17 test instead. Note: the board text's
    // anti-aliased gold edges read as "skin" to the loose predicate,
    // so the sides cannot be sampled for skin.) V18: the band moved
    // UP 12px (y 60..84, was 72..96) so a 12px grass strip opens
    // below it for the linesman; the top rows run on a 10px pitch
    // (5 rows ending y~56), so the banner still covers no spectator.)
    const bannerGold13 = countIn(100, 66, 200, 12, (r, g, b) => r > 200 && g > 160 && b < 120);
    const bannerSkin13 = countIn(400, 60, 480, 24, (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b);
    ok('v11 long banner bigger, covers no spectators (gold text, zero skin)', bannerGold13 > 50 && bannerSkin13 < 5);
    // Floodlight tower: bright white lamps in the top-left corner.
    const towerWhite = countIn(10, 6, 52, 28, (r, g, b) => r > 220 && g > 220 && b > 220);
    ok('v6 floodlight tower (bright lamps, top corner)', towerWhite > 10);
    // Crowd figures: skin-tone heads in the top stands (not just dots).
    // (V7: depth fog dims the far rows, so the predicate accepts fogged
    // skin too — warm tones, r>g>b — instead of only full-bright skin.)
    const crowdSkin = countIn(0, 0, 400, 50, (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b);
    ok('v6 crowd figures (skin heads in the stands)', crowdSkin > 10);

    // 14. The V7 2.5D projection (StadiumRenderer25D `project()`): stronger
    // trapezoid + vertical foreshortening + soft depth scale, jersey
    // gradient, goal shadow, crowd depth fog. (Pixel counts are loose
    // smoke checks; the screenshots are the real check.)
    // Foreshortening: the mid-pitch line maps ABOVE its linear position,
    // while the top and bottom edges stay put.
    const midProj = project(640, 360);
    ok('v7 foreshortening (mid-pitch lifted, edges fixed)',
      midProj.y < 356 && midProj.y > 340
      && Math.abs(project(640, 96).y - 96) < 0.5
      && Math.abs(project(640, 624).y - 624) < 0.5);
    // Stronger trapezoid: the top edge is ~16% narrower than the bottom
    // (the V6 gap was ~86px; V7 is ~177px).
    // (V15c: same as v6 — the trapezoid is measured on the white pitch
    // outline now, not on the green span, because the goal clear zone
    // paints the side strips the same green as the pitch.)
    const topSpan7 = whiteSpan(PITCH.y + 30);
    const botSpan7 = whiteSpan(PITCH.y + PITCH.h - 30);
    ok('v7 trapezoid stronger (top ~16% narrower)', botSpan7 - topSpan7 > 120);
    // Depth scale: 0.85 at the far edge, 1.05 at the near edge.
    ok('v7 depth scale (0.85 far, 1.05 near)',
      Math.abs(project(640, 96).scale - 0.85) < 0.01
      && Math.abs(project(640, 624).scale - 1.05) < 0.01
      && project(640, 360).scale > 0.9 && project(640, 360).scale < 0.95);
    // Goal shadow: the grass apron behind the left goal mouth, under the
    // net's roof, is darker than open pitch (the shadow shows through the
    // semi-transparent roof). The roof fill lightens the shadowed grass a
    // little, so the predicate allows r up to 80. (Without the apron the
    // shadow fell on dark stands and read as nothing — measured 6.)
    const goalCover = stageShot('cover', 1);
    renderer.draw(goalCover.match.state, ui8);
    const shadowDark = countIn(90, 300, 30, 50, (r, g, b) => r >= 25 && r <= 80 && g >= 80 && g <= 140 && b >= 30 && b <= 85);
    const openPitch = countIn(900, 300, 30, 50, (r, g, b) => r >= 25 && r <= 80 && g >= 80 && g <= 140 && b >= 30 && b <= 85);
    ok('v7 goal shadow on grass (mouth darker than open pitch)', shadowDark > openPitch + 10 && shadowDark > 20);
    // Jersey gradient: the torso has a bright top AND a darker bottom
    // (PSF yellow kit: #f5c518 at the top, ~0.62-shaded at the bottom;
    // sampled above the shorts, which start at SVG y=18 in V15 — the
    // bottom sample moved up from y=68 to y=66 so it stays on the
    // jersey, clear of the taller shorts band).
    const off7 = document.createElement('canvas');
    off7.width = 200; off7.height = 120;
    const octx7 = off7.getContext('2d');
    octx7.fillStyle = '#2f7d32'; octx7.fillRect(0, 0, 200, 120);
    drawCharacter(octx7, charAssets, 0, 10, 100, 100, 'idle', {});
    const torsoTop = (() => {
      const d = octx7.getImageData(86, 54, 28, 6).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] > 220 && d[i + 1] > 170 && d[i + 2] < 80) n += 1; }
      return n;
    })();
    const torsoBottom = (() => {
      const d = octx7.getImageData(86, 66, 28, 6).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] >= 120 && d[i] <= 190 && d[i + 1] >= 90 && d[i + 1] <= 150 && d[i + 2] < 60) n += 1; }
      return n;
    })();
    ok('v7 jersey gradient (bright top, darker bottom)', torsoTop > 5 && torsoBottom > 5);
    // Crowd fog: the far (top) rows are dimmer than the near (bottom)
    // rows. Fogged red shirts are dim red; unfogged red is bright red.
    // (Cover scene: the goal crowd is not drawn, so only the stands count.)
    const topDimRed = countIn(0, 0, 400, 50, (r, g, b) => r > 110 && r < 190 && g > 25 && g < 90 && b > 25 && b < 90);
    const topBrightRed = countIn(0, 0, 400, 50, (r, g, b) => r > 200 && g < 110 && b < 110);
    const botDimRed = countIn(300, 652, 200, 54, (r, g, b) => r > 110 && r < 190 && g > 25 && g < 90 && b > 25 && b < 90);
    const botBrightRed = countIn(300, 652, 200, 54, (r, g, b) => r > 200 && g < 110 && b < 110);
    ok('v7 crowd fog (top rows dimmer than bottom rows)', topDimRed > topBrightRed && botBrightRed > botDimRed);
    // Goal zoom now includes the net: the goal mouth's projected position
    // and the scorer's projected x both sit inside the zoomed window.
    const goal7 = stageShot('goal', 1);
    const gz7 = goalZoomFor(goal7.match.state);
    const gteam7 = goal7.match.state.banner.team;
    const gmouthX7 = goal7.match.state.attackRight[gteam7] ? PITCH.x + PITCH.w : PITCH.x;
    if (gz7) {
      const fp7 = project(gz7.fx, gz7.fy);
      const left7 = fp7.x * (1 - 1 / gz7.z);
      const right7 = fp7.x + (1280 - fp7.x) / gz7.z;
      const top7 = fp7.y * (1 - 1 / gz7.z);
      const bottom7 = fp7.y + (720 - fp7.y) / gz7.z;
      const mouth7 = project(gmouthX7, PITCH.y + PITCH.h / 2);
      const scorer7 = goal7.match.state.teams[gteam7]
        .find((p) => p.name === goal7.match.state.scorers[gteam7].slice(-1)[0].name);
      const scorerSX7 = scorer7 ? project(scorer7.x, scorer7.y).x : null;
      ok('v7 goal zoom includes the net + scorer',
        mouth7.x >= left7 && mouth7.x <= right7
        && mouth7.y >= top7 && mouth7.y <= bottom7
        && scorerSX7 !== null && scorerSX7 >= left7 && scorerSX7 <= right7);
    } else {
      ok('v7 goal zoom includes the net + scorer', false);
    }
    // 15. The V8 fixes (Rizky, 8 Des 04:58 WIB): tiered side stands,
    // floating banner removed, bigger scoreboard, cyan ground ring,
    // directional shadows. (Pixel counts are loose smoke checks; the
    // screenshots are the real check.)
    const cover15 = stageShot('cover', 1);
    renderer.draw(cover15.match.state, ui8);
    // (a) Tier lines VISIBLE (V9, V10): one 0.25 line under every tier
    // row. A line row is much brighter than the plain gap row 1px above
    // it. V10 re-calibration (cover scene): top line (under the row at
    // y=2, line y=18) 106.9 vs gap 84.1; side line (under the row at
    // y=117, line y=135) 109.4 vs gap 65.1; bottom line (under the row
    // at y=649, line y=671) 92.8 vs gap 37.3 — so +15 separates them
    // with room to spare on all three sides. V11: the top rows are
    // TIGHTER (14px pitch, 16px figures, 5 rows) — the tier line under
    // the first row (y=0, line y=13) sits INSIDE the figures' bodies,
    // showing only in the 2px horizontal gaps between figures, so the
    // top line reads much fainter than the side/bottom lines (which sit
    // in clear gaps). The top threshold is therefore looser (+3); the
    // step surfaces (alternating light/dark bands) carry the top tiers.
    // The old V10 top sample at y=18 no longer exists: the top rows
    // moved to y=0,14,28,42,56.
    function avgGreen(x0, y0, w, h) {
      const d = px.getImageData(x0, y0, w, h).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i + 1];
      return sum / (d.length / 4);
    }
    // Top band: the tier line under the first row (y=0) sits at y≈9
    // (row pitch 10 in V18, was 14 — line at row.y + p - 1); x 900..1100
    // is clear of the scoreboard, boards and towers.
    const topLine = avgGreen(900, 9, 200, 1);
    const topGap = avgGreen(900, 8, 200, 1);
    // Side band: GONE in V15c (Rizky — the side stands are plain green
    // now, no rows, no tier lines). The side is verified green by the
    // V15c test instead; only the top and bottom tier lines remain.
    // Bottom band: the tier line under the first bottom row (y=649)
    // sits at y≈671; x 300..500 is clear of the panels and minimap.
    const botLine = avgGreen(300, 671, 200, 1);
    const botGap = avgGreen(300, 670, 200, 1);
    ok('v9 tier lines visible (line brighter than the gap beside it)', topLine > topGap + 3 && botLine > botGap + 15);
    // (b) V10 25px side gap: the strip between the slanted pitch edge
    // and the nearest side row is the dark-green apron, with NO
    // spectator in it. At world y=200 the edge projects to screen
    // (ex, ey); sample the 25px strip just inside the edge for skin /
    // saturated-shirt / white pixels. Measured: 0 / 0 / 0.
    const edge200 = project(PITCH.x, 200);
    const isSkin15 = (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b;
    const isColorful15 = (r, g, b) => { const m = Math.max(r, g, b); const n = Math.min(r, g, b); return (m - n > 90) && m > 120; };
    const gapSkin = countIn(Math.round(edge200.x - 24), Math.round(edge200.y - 6), 22, 12, isSkin15);
    const gapColor = countIn(Math.round(edge200.x - 24), Math.round(edge200.y - 6), 22, 12, isColorful15);
    ok('v10 25px side gap (apron empty of spectators)', gapSkin < 3 && gapColor < 5);
    // (c) Scoreboard bigger: the score digits are larger — more white
    // text pixels in the scoreboard panel than V7's smaller type. (The
    // panel is 480x66 at y=10; the score sits at y~44.) V15: the whole
    // panel's white count fell (the minutes-only clock "46'" has ~60%
    // fewer white pixels than "1H 01:16", and the names are 20px not
    // 24px) — so the sample is now the SCORE strip only (x 580..700,
    // y 12..38, the 28px score alone): V15 measures 63 sampled white
    // pixels there, vs ~39 for the smaller V7 22px score (area scales
    // with the square of the size), so >50 separates them.
    const scoreWhite = countIn(580, 12, 120, 26, (r, g, b) => r > 200 && g > 200 && b > 200);
    ok('v8 scoreboard bigger (more white text in the score strip)', scoreWhite > 50);
    // (d) Cyan ground ring: cyan pixels on the ground ellipse around the
    // controlled player (LESTARI, the ball owner in the cover scene).
    // Sample a thin horizontal strip at the player's feet, where the
    // ellipse crosses it — cyan (r low, g/b high), not the V7 gold ring.
    const ctrl15 = cover15.match.state.controlled;
    const ringP = project(ctrl15.x, ctrl15.y);
    const ringCyan = countIn(Math.round(ringP.x - 34), Math.round(ringP.y - 2), 68, 5, (r, g, b) => r < 90 && g > 200 && b > 170);
    ok('v8 active ring is cyan (cyan pixels at the ball owner\'s feet)', ringCyan >= 3);
    // (e) Directional shadow: a shadow darkens the grass (g drops below
    // the plain-grass green, but stays greener than the stand dark). The
    // shadow falls down-left of a player's feet, so a box down-left of
    // the feet has shadow pixels and a box up-right does not.
    const far9 = cover15.match.state.teams[0].find((p) => p.number === 9);
    const farP = project(far9.x, far9.y);
    const isShadowed = (r, g, b) => g < 130 && g > r + 30 && r < 80;
    const shDownLeft = countIn(Math.round(farP.x - 20), Math.round(farP.y + 12), 16, 12, isShadowed);
    const shUpRight = countIn(Math.round(farP.x + 6), Math.round(farP.y - 30), 16, 12, isShadowed);
    ok('v8 shadow is directional (dark down-left of the feet, not up-right)', shDownLeft > 5 && shDownLeft > shUpRight);
    // 16. The V9 stands (Rizky, 8 Des 05:15 WIB): ALL stands rebuilt as
    // horizontal tiered rows with visible tier lines, bigger figures,
    // depth-scaled size/spacing, and stand shapes that follow the
    // trapezoid pitch. (Pixel counts are loose smoke checks; the
    // screenshots are the real check.)
    // (a) Depth scale: the same 0.85 (far) -> 1.05 (near) as project().
    ok('v9 stand depth scale (0.85 far, 1.05 near)',
      Math.abs(standScaleAt(0) - 0.85) < 0.001
      && Math.abs(standScaleAt(PITCH.y) - 0.85) < 0.001
      && Math.abs(standScaleAt(PITCH.y + PITCH.h) - 1.05) < 0.001
      && Math.abs(standScaleAt(720) - 1.05) < 0.001
      && Math.abs(standScaleAt(PITCH.y + PITCH.h / 2) - 0.95) < 0.001);
    // (b) Rows are HORIZONTAL: the heads of one row sit on a single
    // baseline (skin pixels in the head band), and NO heads sit in the
    // gap below the figures. (V15c: the SIDE rows are gone — the side
    // stands are plain green now — so this checks the BOTTOM band row
    // at y=649 instead, the same horizontal-tier construction. Its
    // heads sit at y 651..658 (measured 94 skin px), x 300..500 is
    // between the left panel and the minimap. The nominal gap below
    // (y 669..671) is filled by the figures' feet and the warm tier
    // line, so a raw skin COUNT there (measured 5-12) cannot separate
    // a head from a leg — instead the gap is checked by the longest
    // horizontal skin RUN: a head is ~10-13px wide, legs and the line
    // give runs of at most 5. Measured: heads 94, gap run 5.
    // maxSkinRun is defined in (c) below; function declarations hoist,
    // so it is available here.)
    const isSkin9 = (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b;
    const sideHeads = countIn(300, 651, 200, 8, isSkin9);
    const sideGapRun = maxSkinRun(300, 669, 200, 2);
    ok('v9 bottom rows horizontal (heads aligned, none between rows)', sideHeads > 15 && sideGapRun < 8);
    // (c) Figures are BIGGER near than far: the longest run of skin
    // pixels in a head band is a head's diameter — ~8px in the far top
    // band (scale 0.85, heads r≈4.25) vs ~10px in the near bottom band
    // (scale 1.05, heads r≈5.25). (V11: heads grew from r 4.6s to 5s,
    // so the runs grow from ~8/10 to ~8.5/10.5; thresholds tightened
    // from >=5/>=8 to >=6/>=9. V10: the bottom rows moved to y=649, so
    // the bottom head band is y 652..660, not 641..649 — the old sample
    // is empty now, measured 0.)
    function maxSkinRun(x0, y0, w, h) {
      const data = px.getImageData(x0, y0, w, h).data;
      let best = 0;
      for (let y = 0; y < h; y += 1) {
        let run = 0;
        for (let x = 0; x < w; x += 1) {
          const i = (y * w + x) * 4;
          if (isSkin9(data[i], data[i + 1], data[i + 2])) { run += 1; if (run > best) best = run; }
          else run = 0;
        }
      }
      return best;
    }
    // V18: the top rows run on a 10px pitch now (was 14), so the
    // second row starts at y=10 — the old top sample (y 5..13) would
    // catch two rows' heads and inflate the run. Sample only the
    // first row's heads (centred y~4) at y 2..6 instead.
    const topHeadRun = maxSkinRun(900, 2, 200, 4);
    const botHeadRun = maxSkinRun(780, 652, 190, 8);
    ok('v9 figures bigger near (heads wider in the bottom band)', topHeadRun >= 6 && botHeadRun >= 9 && botHeadRun > topHeadRun);
    // 17. The V10 stands (Rizky, 8 Des 05:32 WIB): tribun seperti target
    // — plang panjang kembali DI BAWAH tribun (tidak menutupi penonton),
    // celah 25px di semua sisi, anak tangga beton, papan iklan menonjol
    // di latar bersih, penonton lebih besar/detail. (Pixel counts are
    // loose smoke checks; the screenshots are the real check.)
    const cover17 = stageShot('cover', 1);
    renderer.draw(cover17.match.state, ui8);
    const isSkin17 = (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b;
    const isGold17 = (r, g, b) => r > 200 && g > 160 && b < 120;
    // (a) Bottom gap: 25px between the pitch bottom edge (y=624) and the
    // first bottom row (y=649). Sample y 634..644, x 300..560 (between
    // the left panel and the minimap, clear of both): no skin, no
    // saturated shirts. V16: the old band (y 638..648) ended ON the row
    // (V18: the gap is now the 12px grass strip for the linesman
    // (y 624..636) — the ticker moved down to y 636..650 and the
    // bottom banner sits under it, so the old gap band (y 634..644)
    // is the ticker now. Sample the strip itself (y 626..634): plain
    // grass, no spectators. The old "colorful" check would match the
    // GRASS itself (pitchA's green channel beats red by 95), so the
    // colour check is now "not green" — anything in the strip that
    // is not grass (a shirt, a head, a board) fails it. The new band
    // ends 5px clear of the ticker, so no HUD text can reach it;
    // measured 0/0 against the same < 5 bar.)
    const isColorful17 = (r, g, b) => !(g > 100 && g > r + 20 && g > b + 10);
    const botGapSkin17 = countIn(300, 626, 260, 8, isSkin17);
    const botGapColor17 = countIn(300, 626, 260, 8, isColorful17);
    ok('v10 25px bottom gap (no spectators below the pitch)', botGapSkin17 < 5 && botGapColor17 < 5);
    // (b) Gold boards readable on a clean background: gold text present
    // and no skin showing through the now-opaque boards (the V10 boards
    // are fill alpha 1.0, so figures behind them are fully hidden).
    // (V11: the boards moved DOWN into the banner band (y 72..96, was
    // y 58..82) so the top stands regain their 5th row — the sample
    // moves with them. The old y=58 sample is now top stands.)
    const boardGold17 = countIn(20, 72, 185, 24, isGold17);
    const boardSkin17 = countIn(20, 72, 185, 24, isSkin17);
    ok('v10 gold boards readable on clean background', boardGold17 > 50 && boardSkin17 < 5);
    // (c) Vertical side boards: REMOVED in V15 (Rizky — the straight
    // boards read as a border). The right edge must now be GREEN, not
    // gold: no gold pixels in the old right-board strip (x 1258..1280,
    // y 300..420). (V15c: the edge is plain goal-zone green — the old
    // "crowd present" check would pass on the green itself via its
    // loose predicate, so it is replaced by a green check. The left
    // edge is covered by the section-13 test.)
    const vertGold17 = countIn(1258, 300, 22, 120, isGold17);
    const vertGreen17 = countIn(1258, 300, 22, 120, (r, g, b) => g > 100 && g > r + 20 && g > b + 10);
    ok('v15 vertical side boards gone (right edge is green, no gold)', vertGold17 < 5 && vertGreen17 > 200);
    // (d) V11: 5 top rows (not 4) — the 5th row sits at y=40, its
    // figures ending at y~56 just above the bigger banner (y 60..84).
    // V18: the rows run on a 10px pitch now, so the 5th row sits at
    // y=40, its figures ending at y~56 just above the banner (moved
    // up to y 60..84). Sample the strip y 54..56, x 900..1100 (clear
    // of the scoreboard, boards and towers): it holds the 5th row's
    // shirt-coloured bodies. (The old V10 "top gap" check — no
    // spectator in y 72..81 — is obsolete: that strip IS the banner
    // now, and the section-13 banner test already proves the band
    // y 60..84 is spectator-free.)
    const fifthRowColor = countIn(900, 54, 200, 2, isColorful17);
    ok('v11 five top rows (5th row bodies just above the banner)', fifthRowColor > 5);
    // 18. The V11 fixes (Rizky, 8 Des 05:52 WIB — "Semuanya"): all six
    // V10 defects fixed. (Pixel counts are loose smoke checks; the
    // screenshots are the real check. The light cones are verified
    // visually only — no pixel test separates a soft 0.10-alpha cone
    // from the mowing stripes — and the bigger figures are covered by
    // the tightened v9 head-run thresholds in section 16c.)
    const cover18 = stageShot('cover', 1);
    renderer.draw(cover18.match.state, ui8);
    const isWhite18 = (r, g, b) => r > 200 && g > 200 && b > 200;
    const isGold18 = (r, g, b) => r > 200 && g > 160 && b < 120;
    // (a) Bigger banner text (14px, was 11px): the text top now reaches
    // y~67, so gold pixels appear in y 66..72 on the boards (x 100..300,
    // the left board group's text — the centre-gap text is gone in
    // V18, hidden behind the scoreboard). In V10 the 11px text
    // (baseline 92) did not reach above y~84, and y 78..82 was bare
    // stand above the old banner (y 82).
    const bannerTopGold = countIn(100, 66, 200, 6, isGold18);
    ok('v11 banner text bigger (gold reaches y 66..72)', bannerTopGold > 10);
    // (b) Bigger goals (60x60 visual, was 40x42): more white mesh and
    // frame in the left-goal region (x 40..180, y 250..450) than the
    // smaller V10 net. (The LOGICAL mouth is unchanged — goal tests in
    // sections 1-6 still pass.)
    const goalWhite18 = countIn(40, 250, 140, 200, isWhite18);
    ok('v11 goals bigger (more white mesh in the goal region)', goalWhite18 > 100);
    // (c) Bigger floodlight towers (64x36 head, 5x4 = 20 lamps, was
    // 52x28 with 4x3 = 12 lamps): more bright-white lamp pixels in the
    // top-left tower head. (countIn subsamples 1-in-4 pixels, so the
    // counted 135 ≈ 540 actual white pixels for 20 lamps; the V10
    // tower (12 smaller lamps) would count ≈ 72 — so >100 separates
    // them. The old >400 assumed full pixel counts and was wrong.)
    const towerWhite18 = countIn(4, 4, 64, 36, isWhite18);
    ok('v11 floodlight tower bigger (more lamp pixels)', towerWhite18 > 100);
    // (d) White clock (#ffffff, was pale green hudMuted): white pixels
    // in the clock strip (x 600..680, y 56..68, below the score at
    // y 24..44 and clear of the sub-labels). The pale-green V10 clock
    // (r=167) fails the white predicate (r>200), so this separates them.
    // V15: the clock is minutes only ("46'", 3 chars not 8), so the
    // strip holds 30 sampled white pixels, not >20 — the threshold
    // drops to >8.
    const clockWhite18 = countIn(600, 56, 80, 12, isWhite18);
    ok('v11 scoreboard clock white (white pixels in the clock strip)', clockWhite18 > 8);
    // 19. The V12 dense dot crowd (Rizky, 8 Des 06:41 WIB — "Iyaa"):
    // tribun hybrid — thousands of tiny seeded dots fill the stand
    // areas as a background mass under the detailed 16px figures, like
    // Solstice Strikers' packed stands. (Pixel counts are loose smoke
    // checks; the screenshots are the real check. Thresholds calibrated
    // from the measured V11 -> V12 cover values.)
    const cover19 = stageShot('cover', 1);
    renderer.draw(cover19.match.state, ui8);
    const isColorful19 = (r, g, b) => { const m = Math.max(r, g, b); const n = Math.min(r, g, b); return (m - n > 90) && m > 120; };
    const isSkin19 = (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b;
    // (a) Thousands of dots generated (seeded, pre-rendered once to an
    // offscreen canvas, so the per-frame cost is one drawImage).
    ok(`v12 dense dot crowd (${renderer.denseDotCount} dots)`, renderer.denseDotCount > 3000);
    // (b) Top band denser: colourful pixels in the top band (right of
    // the scoreboard, clear of the towers) rise vs V11 (1190 -> 1648).
    const topColor19 = countIn(880, 0, 320, 72, isColorful19);
    ok('v12 top stands denser (more colourful crowd pixels)', topColor19 > 1400);
    // (c) Bottom band denser: colourful pixels between the left panel
    // and the minimap rise vs V11 (1574 -> 2203; the bottom gaps were
    // the emptiest in V11, 24.7% dark).
    const botColor19 = countIn(300, 649, 260, 66, isColorful19);
    ok('v12 bottom stands denser (more colourful crowd pixels)', botColor19 > 1850);
    // (d) Figures still on top: skin (heads) in the top band rises vs
    // V11 (1101 -> 1715) — the dots are UNDER the figures, so heads
    // stay visible and the dot skins add to them, never hide them.
    const topSkin19 = countIn(880, 0, 320, 72, isSkin19);
    ok('v12 figures still on top (skin heads not hidden by dots)', topSkin19 > 1300);
    // (e) No dots on the pitch: open grass stays clean of skin dots
    // (V11 and V12 both 0 here; the colourful count is the pitch
    // confetti, identical in both).
    const pitchSkin19 = countIn(900, 300, 30, 50, isSkin19);
    ok('v12 no dots on the pitch (open grass has no skin dots)', pitchSkin19 < 3);
    // 20. The V13 goal clear zone (Rizky, 8 Des 06:56 WIB — "Hilangkan
    // atau geser lagi penonton dibelakang gawang jangan mepet gawang
    // seperti itu"): no spectator — no 16px figure, no dense dot, no
    // goal-crowd seat — inside a 28px clear zone around each drawn net
    // box (screen edge to the net's back edge + 28, 28 above the roof /
    // below the floor), so the goal breathes with a visible green apron
    // gap on every side. (Pixel counts are loose smoke checks; the
    // screenshots are the real check. Thresholds calibrated from the
    // measured V12 -> V13 cover values.)
    const cover20 = stageShot('cover', 1);
    renderer.draw(cover20.match.state, ui8);
    // Skin predicate, narrowed for the goal zone: real spectator skin
    // (heads, dots, raised arms) is saturated — r-g is 20..80 even
    // after fog — while the two structural things that cross the zone
    // are not: the white net mesh (near-white, r-g <= 5, including its
    // anti-aliased edges) and the 1px tier lines (warm grey (128,125,
    // 103), r-g ~= 3). A broad r>g>b predicate catches both and would
    // fail forever; r-g > 15 separates them. (Verified by pixel dumps
    // of the cover: mesh edges (200,190,180)/(252,226,191), tier line
    // (128,125,103), real skin (185,102,62).)
    const isSkin20 = (r, g, b) => r > 120 && g > 90 && b > 60 && (r - g) > 15 && g > b;
    const isWhite20 = (r, g, b) => r > 200 && g > 200 && b > 200;
    // (a) Left goal zone clear: no saturated skin in the zone's core
    // behind the left net. The rect is inset 4px from the zone's outer
    // edge (x 32..102 of zone x 0..106): a figure standing just outside
    // the zone can anti-alias one skin pixel onto the boundary column,
    // and that figure's arm is still ~29px from the net, so it is not
    // a spectator in the zone — the inset keeps the test honest.
    const leftZoneSkin = countIn(32, 200, 70, 230, isSkin20);
    ok('v13 left goal clear (no spectators behind left goal)', leftZoneSkin < 3);
    // (b) Right goal zone clear: same, mirrored (zone x 1174..1280,
    // sampled x 1178..1248, clear of the right board at x>1250).
    const rightZoneSkin = countIn(1178, 200, 70, 230, isSkin20);
    ok('v13 right goal clear (no spectators behind right goal)', rightZoneSkin < 3);
    // (c) The net itself is untouched: white mesh/frame still reads in
    // the left-goal region (same region/threshold as the v11 goal test).
    const goalWhite20 = countIn(40, 250, 140, 200, isWhite20);
    ok('v13 goals still readable (white mesh in the goal region)', goalWhite20 > 100);
    // (d) The apron behind the goal is now visible green, not crowd:
    // apron-green pixels in the left apron (x 50..90, y 300..400 —
    // inside the drawn apron quad, clear of the net mesh). The apron
    // was drawn in V12 too, but its surround was crowd; now the whole
    // zone around it is green.
    const isApron20 = (r, g, b) => r > 30 && r < 100 && g > 120 && g < 190 && b > 40 && b < 120;
    const apronGreen20 = countIn(50, 300, 40, 100, isApron20);
    ok('v13 goal apron visible (green behind the left goal)', apronGreen20 > 50);
    // (e) The crowd is kept everywhere else: the dense dots only lost
    // the ones inside the two goal zones (V12: 5674), so the count
    // stays well above the v12 floor of 3000.
    ok(`v13 dense crowd kept elsewhere (${renderer.denseDotCount} dots)`, renderer.denseDotCount > 3000);
    // 21. The V14 competitor features (Rizky, 8 Des 06:57 WIB — "Iya
    // mau"): Indonesian commentator ticker, live stats in the HUD,
    // and an aim line while shooting — the three additions from
    // Golden Hour Derby / Solstice Strikers / Neon Striker Cup /
    // Kampung Cup. (Pixel counts are loose smoke checks; the
    // screenshots are the real check.)
    const isWhite21 = (r, g, b) => r > 200 && g > 200 && b > 200;
    const isGold21 = (r, g, b) => r > 200 && g > 160 && b < 120;
    // (a) Ticker shows a LIVE goal event: the goal scene's commentary
    // ends with the goal line (from the real onGoal event, with the
    // scorer and the club), and white ticker text is drawn in the
    // strip (y 636..650, x 100..1180 — clear of the live dot; V18:
    // the ticker moved down 12px off the linesman strip).
    const goal21 = stageShot('goal', 1);
    const feed21 = goal21.match.state.commentary || [];
    const last21 = feed21.length ? feed21[feed21.length - 1] : null;
    ok('v14 ticker shows the goal event (live commentary state)',
      last21 !== null && last21.text.startsWith('GOOOL!') && last21.text.includes('mencetak gol untuk'));
    renderer.draw(goal21.match.state, ui8);
    const tickerWhite21 = countIn(100, 636, 1080, 14, isWhite21);
    ok('v14 ticker text drawn in the goal scene (white text in the strip)', tickerWhite21 > 20);
    // (b) Ticker shows a LIVE shot event: the shot scene's commentary
    // ends with the shot (or the save that stopped it) — a real event
    // from the staged play, not static text.
    const shot21 = stageShot('shot', 1);
    const feedS21 = shot21.match.state.commentary || [];
    const lastS21 = feedS21.length ? feedS21[feedS21.length - 1] : null;
    ok('v14 ticker shows the shot event (live commentary state)',
      lastS21 !== null && (lastS21.text.includes('menembak') || lastS21.text.includes('menyelamatkan')));
    renderer.draw(shot21.match.state, ui8);
    const tickerWhiteS21 = countIn(100, 636, 1080, 14, isWhite21);
    ok('v14 ticker text drawn in the shot scene (white text in the strip)', tickerWhiteS21 > 20);
    // (c) Live stats pill: white text in the pill (x 76..396,
    // y 12..40) in the cover, and the numbers are LIVE — a match
    // played 120s has more shots / more possession than at kick-off
    // (not a static label).
    const cover21 = stageShot('cover', 1);
    renderer.draw(cover21.match.state, ui8);
    const pillWhite21 = countIn(76, 12, 320, 28, isWhite21);
    ok('v14 live stats pill drawn (white text in the top-left pill)', pillWhite21 > 20);
    const mLive21 = createMatch({ rnd: createRandom(21), homeClub: 0, awayClub: 1, difficulty: DIFFICULTIES[1], formationId: '2-1-1', mode: 'quick' });
    const shotsAtKickoff21 = mLive21.state.stats.shots[0] + mLive21.state.stats.shots[1];
    for (let i = 0; i < 7200; i += 1) {
      const ctrl = mLive21.state.controlled;
      mLive21.step(STEP, ctrl ? mLive21.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
    }
    const shotsLater21 = mLive21.state.stats.shots[0] + mLive21.state.stats.shots[1];
    const possLater21 = mLive21.state.stats.possession[0] + mLive21.state.stats.possession[1];
    ok(`v14 live stats change as the match plays (shots ${shotsAtKickoff21}->${shotsLater21}, possession ${possLater21.toFixed(0)}s)`,
      shotsLater21 > shotsAtKickoff21 && possLater21 > 60);
    // (d) Aim line: present while a shot flies (the shot scene), its
    // end on the attacked goal line, and CYAN pixels along it — and NO
    // gold pixels along it (V16: the line is cyan now, so it cannot be
    // confused with the golden shot arc; the arc stays gold, ~200px
    // behind the ball, far outside this box); absent in the cover when
    // the carrier is out of shooting range (no clutter). The midpoint
    // sample is mapped through the shot zoom (1.2x) to canvas space,
    // like the renderer does. (Re-draw the shot scene first: section
    // (c) left the cover on the canvas.)
    renderer.draw(shot21.match.state, ui8);
    const aim21 = aimLineFor(shot21.match.state);
    ok('v14 aim line present while a shot flies', aim21 !== null);
    if (aim21) {
      const goalX21 = shot21.match.state.attackRight[shot21.match.state.ball.shotBy] ? PITCH.x + PITCH.w : PITCH.x;
      ok('v14 aim line ends on the attacked goal line', Math.abs(aim21.x2 - project(goalX21, PITCH.y + PITCH.h / 2).x) < 60);
      const sz21 = shotZoomFor(shot21.match.state);
      const fp21 = sz21 ? project(sz21.fx, sz21.fy) : null;
      const midFX21 = (aim21.x1 + aim21.x2) / 2;
      const midFY21 = (aim21.y1 + aim21.y2) / 2;
      const midCX21 = fp21 ? fp21.x + (midFX21 - fp21.x) * sz21.z : midFX21;
      const midCY21 = fp21 ? fp21.y + (midFY21 - fp21.y) * sz21.z : midFY21;
      // The line is 3px wide and countIn samples every 4th pixel, so a
      // 12x12 box can miss it entirely (the 3x3 sample grid straddles
      // the line); a 24x24 box around the midpoint catches several
      // pixels of the line itself. The shot's gold arc is ~200px
      // behind the ball, far outside this box.
      const isCyan21 = (r, g, b) => g > 180 && b > 150 && r < 100;
      const aimCyan21 = countIn(Math.round(midCX21) - 12, Math.round(midCY21) - 12, 24, 24, isCyan21);
      const aimGold21 = countIn(Math.round(midCX21) - 12, Math.round(midCY21) - 12, 24, 24, isGold21);
      ok('v14 aim line drawn (cyan pixels on the line, no gold)', aimCyan21 > 0 && aimGold21 === 0);
    } else {
      ok('v14 aim line ends on the attacked goal line', false);
      ok('v14 aim line drawn (cyan pixels on the line, no gold)', false);
    }
    const aimCover21 = aimLineFor(cover21.match.state);
    ok('v14 aim line absent in the cover (carrier out of range)', aimCover21 === null);
    // 22. The V15 fixes (Rizky, 8 Des 07:31 WIB — 10 perbaikan): plain
    // green goal zones, vertical boards gone, mixed skin tones, distinct
    // keeper kits, PS-style scoreboard with minutes only, no D arc, no
    // spectators on the pitch at a goal, necks, shorts, a glowing ring,
    // a gradient ball. (Pixel counts are loose smoke checks; the
    // screenshots are the real check.)
    const cover22 = stageShot('cover', 1);
    renderer.draw(cover22.match.state, ui8);
    const isBrightGreen22 = (r, g, b) => g > 100 && g > r + 20 && g > b + 10;
    const greenShare22 = (x0, y0, w, h) => countIn(x0, y0, w, h, isBrightGreen22) / ((w * h) / 4);
    // (1a) Goal zone plain green: the top strip (y 200..218, above the
    // net's roof at y~237) and the bottom strip (y 418..434, below the
    // net's floor at y~423) of the left zone are >=80% bright green —
    // no tier line, no step surface, no stand background left in them.
    // (The floodlight glow / light cone tint the green slightly, like
    // the pitch itself — the predicate tolerates that.)
    const zoneTopGreen = greenShare22(8, 200, 90, 18);
    const zoneBotGreen = greenShare22(8, 418, 90, 16);
    ok(`v15 goal zone plain green (top ${Math.round(zoneTopGreen * 100)}%, bottom ${Math.round(zoneBotGreen * 100)}%)`,
      zoneTopGreen >= 0.8 && zoneBotGreen >= 0.8);
    // (1b) Vertical boards gone: no gold in the old left-board strip
    // (x 0..22, y 300..420), and the gold horizontal boards on top are
    // untouched (section 17b still passes).
    const vertGold22 = countIn(0, 300, 22, 120, (r, g, b) => r > 200 && g > 160 && b < 120);
    ok('v15 vertical side boards gone (no gold in the old board strip)', vertGold22 < 5);
    // (2) Mixed skin tones: sample each on-pitch player's face in the
    // cover, average the skin pixels, and bucket by the nearest of the
    // four SKIN_TONES. All four tones are present across the two squads
    // (PSF numbers 1,7,9,10,11 -> tones 1,3,1,2,3; GMR -> 2,0,2,3,0),
    // so all 4 distinct tones must be found. (V16: the V15 set measured
    // only 3 — the two lightest tones collided after the multiply tint
    // and bucketed together; the respread set must measure 4.) (A
    // player whose head is covered by the scoreboard contributes
    // nothing — the test only counts players with a readable face.)
    const isSkin22 = (r, g, b) => r > 120 && g > 70 && b > 30 && r > g + 15 && g > b + 10 && r - b < 130;
    const tonesSeen22 = new Set();
    for (let t = 0; t < 2; t += 1) {
      for (const p of cover22.match.state.teams[t]) {
        const fp = project(p.x, p.y);
        // Face skin sits at units -61.6..-47 above the feet (the bottom
        // of the head PNG): the box covers -66..-50 units, scaled.
        const d = px.getImageData(Math.round(fp.x) - 12, Math.round(fp.y - 66 * fp.scale), 24, Math.max(4, Math.round(16 * fp.scale))).data;
        let sr = 0, sg = 0, sb = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (isSkin22(d[i], d[i + 1], d[i + 2])) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n += 1; }
        }
        if (n >= 3) {
          const mean = [sr / n, sg / n, sb / n];
          let best = 0, bestD = Infinity;
          SKIN_TONES.forEach((tone, ti) => {
            const tr = parseInt(tone.slice(1, 3), 16), tg = parseInt(tone.slice(3, 5), 16), tb = parseInt(tone.slice(5, 7), 16);
            const dist = (mean[0] - tr) ** 2 + (mean[1] - tg) ** 2 + (mean[2] - tb) ** 2;
            if (dist < bestD) { bestD = dist; best = ti; }
          });
          tonesSeen22.add(best);
        }
      }
    }
    ok(`v15 mixed skin tones (${tonesSeen22.size} distinct tones on the pitch)`, tonesSeen22.size >= 4);
    // (3) Keeper kit distinct: draw a keeper and an outfield player of
    // the same club offscreen and compare the torso colours — the keeper
    // (dark green #166534) must be far from the outfield yellow, and
    // must itself read as dark green.
    const offK = document.createElement('canvas');
    offK.width = 200; offK.height = 120;
    const octxK = offK.getContext('2d');
    octxK.fillStyle = '#2f7d32'; octxK.fillRect(0, 0, 200, 120);
    drawCharacter(octxK, charAssets, 0, 1, 60, 100, 'idle', { keeper: true });
    drawCharacter(octxK, charAssets, 0, 7, 150, 100, 'idle', {});
    const meanIn22 = (ctx, x0, y0, w, h) => {
      const d = ctx.getImageData(x0, y0, w, h).data;
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n += 1; }
      return [sr / n, sg / n, sb / n];
    };
    const keeperTorso = meanIn22(octxK, 52, 56, 16, 8);
    const fieldTorso = meanIn22(octxK, 142, 56, 16, 8);
    const torsoDist = Math.hypot(keeperTorso[0] - fieldTorso[0], keeperTorso[1] - fieldTorso[1], keeperTorso[2] - fieldTorso[2]);
    ok(`v15 keeper kit distinct (keeper ${keeperTorso.map((v) => Math.round(v))} vs outfield ${fieldTorso.map((v) => Math.round(v))}, dist ${Math.round(torsoDist)})`,
      torsoDist > 80 && keeperTorso[1] > keeperTorso[0] + 20 && keeperTorso[0] < 120);
    // (4) PS-style scoreboard: full club names in team colours beside
    // the score (home yellow left, away red right) and an elapsed
    // "MM:SS" clock (V15b: the cover clock reads "19:00", 181s in half
    // 1 reads "45:15" — the ticker keeps the minute form, matchMinuteFor:
    // 181s in half 1 = 46'). The clock strip holds more white than the
    // old 3-char "46'" (30 px) — >20 proves a clock is drawn, <120
    // proves it is the short MM:SS form, not a longer label.
    const homeNameYellow = countIn(460, 20, 120, 20, (r, g, b) => r > 200 && g > 170 && b < 80);
    const awayNameRed = countIn(700, 20, 140, 20, (r, g, b) => r > 170 && g < 110 && b < 110);
    const clockWhite22 = countIn(600, 56, 80, 12, (r, g, b) => r > 200 && g > 200 && b > 200);
    ok(`v15 scoreboard full names + MM:SS clock (clock white ${clockWhite22})`,
      homeNameYellow > 5 && awayNameRed > 5 && clockWhite22 > 20 && clockWhite22 < 120
      && matchClockText(1, 181) === '45:15' && matchClockText(2, 40) === '55:00'
      && matchMinuteFor(1, 181) === 46 && matchMinuteFor(2, 0) === 46);
    // (5) No D arc: move every player + the ball to the right half so
    // the left penalty area is empty, then count exact white pixels in
    // the strip the left arc's tip used to cross (x 270..274, y 332..360
    // — the arc tip sat at (271,346); the box edge is at x<=268 there).
    // With the arc gone the strip is pure grass.
    const arcState = cover22.match.state;
    for (const t of arcState.teams) for (const p of t) { p.x = 800 + p.number * 20; p.y = 200 + (p.number % 3) * 100; }
    arcState.ball.x = 900; arcState.ball.y = 360; arcState.ball.owner = null;
    arcState.ball.vx = 0; arcState.ball.vy = 0; arcState.ball.shotBy = null;
    arcState.ball.trail = []; arcState.ball.kickFrom = null;
    renderer.draw(arcState, ui8);
    const arcWhite = (() => {
      const d = px.getImageData(270, 332, 4, 28).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) n += 1; }
      return n;
    })();
    ok(`v15 D arc gone (white pixels in the old arc strip: ${arcWhite})`, arcWhite < 10);
    // (6) No spectators on the pitch at a goal: in the goal scene the
    // top-left corner (where the old screen-space goal-crowd frame's
    // left column stood, y 100..160 — far above the celebrating players
    // at the goal) must hold no skin. (The top strip is covered by the
    // section-11 test.)
    const goal22 = stageShot('goal', 1);
    renderer.draw(goal22.match.state, ui8);
    const goalCornerSkin = countIn(8, 100, 40, 60, isSkin22);
    ok('v15 no spectators on the pitch at a goal (no skin in the goal corner)', goalCornerSkin < 3);
    // (7) Neck visible + (8) shorts visible: one offscreen character
    // (PSF, number 10). The neck band (y 50..54, the skin column between
    // the chin at y~50 and the jersey at y~54 — the head is lifted
    // NECK_LIFT units) must be skin; the shorts band (y 74..82, the
    // torso's shorts rect) must be navy, contrasting with the yellow
    // jersey. The keeper's shorts (same canvas as test 3) must be black.
    const offN = document.createElement('canvas');
    offN.width = 200; offN.height = 120;
    const octxN = offN.getContext('2d');
    octxN.fillStyle = '#2f7d32'; octxN.fillRect(0, 0, 200, 120);
    drawCharacter(octxN, charAssets, 0, 10, 100, 100, 'idle', {});
    const neckSkin = (() => {
      const d = octxN.getImageData(96, 50, 8, 4).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) { if (isSkin22(d[i], d[i + 1], d[i + 2])) n += 1; }
      return n;
    })();
    ok(`v15 neck visible (skin pixels in the neck band: ${neckSkin})`, neckSkin >= 8);
    const shortsNavy = (() => {
      const d = octxN.getImageData(90, 74, 20, 8).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] < 80 && d[i + 1] < 110 && d[i + 2] > 50 && d[i + 2] > d[i] + 15) n += 1; }
      return n;
    })();
    const keeperShorts = (() => {
      const d = octxK.getImageData(52, 74, 16, 8).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) { if (d[i] < 60 && d[i + 1] < 60 && d[i + 2] < 60) n += 1; }
      return n;
    })();
    ok(`v15 shorts visible (navy outfield ${shortsNavy}, black keeper ${keeperShorts})`, shortsNavy >= 20 && keeperShorts >= 20);
    // (9) Ring glows: the light pool under the controlled player is a
    // radial gradient, not a flat colour. (b-r) is stripe-independent
    // (both mowing greens have b-r = 14) and no player part, ball or
    // confetti has (b-r) > 25 — only the cyan light does. Sample a box
    // inside the pool (left of the feet, clear of the shadow, the shoes
    // and the ball) and one outside it: the inside box must hold
    // glowing pixels, the outside box must hold none. (Fresh cover:
    // test 5 moved the players in cover22's state.)
    const cover22b = stageShot('cover', 1);
    renderer.draw(cover22b.match.state, ui8);
    const ctrl22 = cover22b.match.state.controlled;
    const ringP22 = project(ctrl22.x, ctrl22.y);
    const glowIn = countIn(Math.round(ringP22.x - 16), Math.round(ringP22.y - 6), 8, 6, (r, g, b) => (b - r) > 25);
    const glowOut = countIn(Math.round(ringP22.x - 67), Math.round(ringP22.y - 6), 8, 6, (r, g, b) => (b - r) > 25);
    ok(`v15 ring glows (cyan-light pixels inside ${glowIn}, outside ${glowOut})`, glowIn > 3 && glowOut < 2);
    // (10) Ball gradient: the ball's top-left is brighter than its
    // bottom-right (radial gradient + shading overlay), so it reads as
    // round, not a flat sticker.
    const ball22 = cover22b.match.state.ball;
    const bp22 = project(ball22.x, ball22.y);
    const meanBright22 = (x0, y0, w, h) => {
      const d = px.getImageData(Math.round(x0), Math.round(y0), w, h).data;
      let s = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { s += (d[i] + d[i + 1] + d[i + 2]) / 3; n += 1; }
      return s / n;
    };
    const ballTL = meanBright22(bp22.x - 6, bp22.y - 6, 4, 4);
    const ballBR = meanBright22(bp22.x + 3, bp22.y + 3, 4, 4);
    ok(`v15 ball gradient (top-left ${Math.round(ballTL)} vs bottom-right ${Math.round(ballBR)})`, ballTL > ballBR + 30);
    // 23. The V15b fixes (Rizky, 8 Des 08:01 WIB — pilihan A): clean
    // heads (no white box from the skin tint), MM:SS scoreboard clock,
    // "Match 1"/"Match 2" half indicator, "SENJA CUP" gone from the
    // scoreboard, and the goal clear zone extended above/below the net.
    // (Pixel counts are loose smoke checks; the screenshots are the
    // real check.)
    // (a) Heads keep their alpha: each tinted head canvas carries the
    // ORIGINAL head.png alpha exactly (destination-in restore) — the
    // transparent corners stay transparent, so no white box can appear
    // behind a head. (The visual proof is the screenshots; this checks
    // the asset itself, tone by tone.)
    let alphaMismatch23 = 0;
    let transparent23 = Infinity;
    if (charAssets.headImg && charAssets.headImgs) {
      const ow23 = charAssets.headImg.naturalWidth;
      const oh23 = charAssets.headImg.naturalHeight;
      const oc23 = document.createElement('canvas');
      oc23.width = ow23; oc23.height = oh23;
      const octx23 = oc23.getContext('2d');
      octx23.drawImage(charAssets.headImg, 0, 0);
      const odata23 = octx23.getImageData(0, 0, ow23, oh23).data;
      for (let t = 0; t < charAssets.headImgs.length; t += 1) {
        const tc23 = charAssets.headImgs[t];
        if (!tc23) { alphaMismatch23 = Infinity; break; }
        const tdata23 = tc23.getContext('2d').getImageData(0, 0, tc23.width, tc23.height).data;
        let transp = 0;
        for (let i = 3; i < odata23.length; i += 4) {
          if (Math.abs(tdata23[i] - odata23[i]) > 2) alphaMismatch23 += 1;
          if (odata23[i] < 10 && tdata23[i] < 10) transp += 1;
        }
        transparent23 = Math.min(transparent23, transp);
      }
    } else {
      alphaMismatch23 = Infinity;
    }
    ok(`v15b heads keep their alpha (mismatches ${alphaMismatch23}, transparent px per tone ${transparent23})`,
      alphaMismatch23 === 0 && transparent23 > 2000);
    // (b) MM:SS clock: the goal scene (half 1) and the full-time scene
    // (half 2) both read as elapsed "MM:SS" — never "1H"/"2H", never
    // the minute-only "46'" form. Unit values pin the formula:
    // kick-off 00:00, 181s in half 1 = 45:15, 40s in half 2 = 55:00
    // (Rizky's example), full time 95:00.
    const goal23 = stageShot('goal', 1);
    const full23 = stageShot('fulltime', 1);
    const goalClock23 = matchClockText(goal23.match.state.half, goal23.match.state.clock);
    const fullClock23 = matchClockText(full23.match.state.half, full23.match.state.clock);
    const isMMSS23 = (s) => /^\d{2}:\d{2}$/.test(s);
    ok(`v15b MM:SS clock (goal ${goalClock23}, fulltime ${fullClock23})`,
      isMMSS23(goalClock23) && isMMSS23(fullClock23)
      && matchClockText(1, 0) === '00:00' && matchClockText(1, 181) === '45:15'
      && matchClockText(2, 40) === '55:00' && matchClockText(2, 200) === '95:00');
    // (c) "Match 1" / "Match 2" half indicator, bottom-right of the
    // scoreboard: muted text pixels in the corner in the cover (half 1)
    // and in the full-time state (half 2, drawn with the play screen so
    // the panel is undimmed). The cover is quick mode, so the corner
    // was empty dark panel before V15b; the label comes from the live
    // half, so it cannot be static.
    const cover23 = stageShot('cover', 1);
    renderer.draw(cover23.match.state, ui8);
    const match1px = countIn(790, 58, 80, 14, (r, g, b) => r > 120 && g > 150 && b > 110);
    renderer.draw(full23.match.state, ui8);
    const match2px = countIn(790, 58, 80, 14, (r, g, b) => r > 120 && g > 150 && b > 110);
    ok(`v15b Match 1/2 indicator (half 1 px ${match1px}, half 2 px ${match2px}, halves ${cover23.match.state.half}/${full23.match.state.half})`,
      match1px > 3 && match2px > 3 && cover23.match.state.half === 1 && full23.match.state.half === 2);
    // (d) "SENJA CUP" gone from the scoreboard: the bottom-left corner
    // of the panel (where it sat, x 410..480, y 58..72) holds no muted
    // text pixels any more. The gold "SENJA CUP 2026" boards above the
    // pitch are untouched (section 17b still passes).
    renderer.draw(cover23.match.state, ui8);
    const senjaCup23 = countIn(408, 56, 90, 16, (r, g, b) => r > 120 && g > 150 && b > 110);
    ok(`v15b SENJA CUP gone from scoreboard (muted px in the old spot: ${senjaCup23})`, senjaCup23 < 3);
    // (e) Goal zone extended above/below the net (V15b: CLEAR_Y=64):
    // the new flank strips — y 162..178 above the old zone top (194)
    // and y 446..462 below the old zone bottom (438) — are >=80%
    // bright green with no skin in them, so the goal is ringed by
    // green on ALL sides, not just behind it. (The V15 strips at y
    // 200..218 / 418..434 still pass — they sit inside the taller zone.)
    const flankTopGreen = greenShare22(8, 162, 90, 16);
    const flankBotGreen = greenShare22(8, 446, 90, 16);
    const flankTopSkin = countIn(8, 162, 90, 32, isSkin20);
    const flankBotSkin = countIn(8, 442, 90, 32, isSkin20);
    ok(`v15b goal zone flanks green (top ${Math.round(flankTopGreen * 100)}%, bottom ${Math.round(flankBotGreen * 100)}%, skin ${flankTopSkin}/${flankBotSkin})`,
      flankTopGreen >= 0.8 && flankBotGreen >= 0.8 && flankTopSkin < 3 && flankBotSkin < 3);
    // 24. The V15c full-height goal zone (Rizky, 8 Des 08:12 WIB —
    // "Lihat dengan jelas yang salah lingkari masih ada" + "Anda sangat
    // tidak teliti"): the V15b zone (y 159-474, x to the net's back edge
    // + 28 = 106 / 1174) left spectators in the side stands ABOVE it
    // (y 96-159) and BELOW it (y 474-640) — the two green circles Rizky
    // drew — AND a wedge beside the net (the stands follow the
    // trapezoid, so at the top they reach x 145 / 1135, wider than
    // 106 / 1174). The zone is now the FULL side strip (x 0-170 /
    // 1110-1280, y 96-640). This test samples the WHOLE zone — six
    // rects that lie entirely in the stand region (clear of the pitch
    // edge, goals, keepers and panels): top wedge, mid wedge above the
    // net, and bottom, both sides — and requires each to be >=80%
    // bright green with no skin and no colourful crowd pixels. (The
    // V15b test above only sampled two narrow strips inside the old
    // zone's x-range — that is why it passed while Rizky's circles
    // still showed crowd. This one must fail on V15b and pass on V15c.)
    const cover24 = stageShot('cover', 1);
    renderer.draw(cover24.match.state, ui8);
    const isCrowd24 = (r, g, b) => (Math.max(r, g, b) - Math.min(r, g, b)) > 60 && !(g > r + 20 && g > b + 10);
    const zoneRects24 = [
      [108, 100, 26, 50, 'top wedge L'],
      [1146, 100, 26, 50, 'top wedge R'],
      [108, 160, 14, 45, 'mid wedge L'],
      [1162, 160, 10, 45, 'mid wedge R'],
      [8, 480, 42, 140, 'bottom L'],
      [1230, 480, 42, 140, 'bottom R'],
    ];
    let zoneOk24 = true;
    const zoneBits24 = [];
    for (const [x, y, w, h, label] of zoneRects24) {
      const g = greenShare22(x, y, w, h);
      const s = countIn(x, y, w, h, isSkin20);
      const c = countIn(x, y, w, h, isCrowd24);
      zoneBits24.push(`${label} green ${Math.round(g * 100)}% skin ${s} crowd ${c}`);
      if (!(g >= 0.8 && s < 3 && c < 3)) zoneOk24 = false;
    }
    ok(`v15c full goal zone green, all 4 corners (${zoneBits24.join('; ')})`, zoneOk24);
    // 25. The V16 fixes (Rizky, 8 Des 14:44 WIB — "Semuanya", pilihan B):
    // four skin tones that actually measure distinct, GOOOL! clear of
    // the sub-line, the goal zoom keeping the net in frame, a cyan aim
    // line (see the updated v14 test), texture in the goal zones, and
    // a bottom-gap test with real clearance. (Pixel counts are loose
    // smoke checks; the screenshots are the real check.)
    // (a) Four skin tones, all distinct: re-sample every on-pitch face
    // in the cover, average the skin pixels per face, bucket by the
    // nearest SKIN_TONES — all four buckets must be hit, and the
    // closest pair of bucket means must be >= 40 apart (V15 measured
    // ~14 between the two lightest tones, so they bucketed together).
    const cover25 = stageShot('cover', 1);
    renderer.draw(cover25.match.state, ui8);
    const toneMeans25 = new Map();
    for (let t = 0; t < 2; t += 1) {
      for (const p of cover25.match.state.teams[t]) {
        const fp = project(p.x, p.y);
        const d = px.getImageData(Math.round(fp.x) - 12, Math.round(fp.y - 66 * fp.scale), 24, Math.max(4, Math.round(16 * fp.scale))).data;
        let sr = 0, sg = 0, sb = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (isSkin22(d[i], d[i + 1], d[i + 2])) { sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; n += 1; }
        }
        if (n >= 3) {
          const mean = [sr / n, sg / n, sb / n];
          let best = 0, bestD = Infinity;
          SKIN_TONES.forEach((tone, ti) => {
            const tr = parseInt(tone.slice(1, 3), 16), tg = parseInt(tone.slice(3, 5), 16), tb = parseInt(tone.slice(5, 7), 16);
            const dist = (mean[0] - tr) ** 2 + (mean[1] - tg) ** 2 + (mean[2] - tb) ** 2;
            if (dist < bestD) { bestD = dist; best = ti; }
          });
          if (!toneMeans25.has(best)) toneMeans25.set(best, []);
          toneMeans25.get(best).push(mean);
        }
      }
    }
    const bucketMeans25 = [...toneMeans25.entries()].map(([ti, means]) => {
      const m = [0, 0, 0];
      for (const mean of means) { m[0] += mean[0]; m[1] += mean[1]; m[2] += mean[2]; }
      return [ti, [m[0] / means.length, m[1] / means.length, m[2] / means.length]];
    });
    let minPair25 = Infinity;
    for (let i = 0; i < bucketMeans25.length; i += 1) {
      for (let j = i + 1; j < bucketMeans25.length; j += 1) {
        const a = bucketMeans25[i][1], b = bucketMeans25[j][1];
        minPair25 = Math.min(minPair25, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
      }
    }
    ok(`v16 four skin tones distinct (${bucketMeans25.length} buckets, closest pair ${Math.round(minPair25)} apart)`,
      bucketMeans25.length === 4 && minPair25 >= 40);
    // (b) GOOOL! clear of the sub-line: the lifted GOOOL! (baseline
    // 228) and its glow end above the sub pill (top y=292). The gap
    // strip between them holds the celebrating players' yellow kits,
    // so the raw gold count there is NOT the glow — measure the glow
    // as the difference against the same frame with the banner text
    // blanked (same zoom, same players, same confetti): the glow must
    // be < 20 sampled pixels, and the white sub must read inside the
    // pill. (The first version of this test counted raw gold in the
    // strip — 206 — and that was the players' kits, not the glow.)
    const goal25 = stageShot('goal', 1);
    renderer.draw(goal25.match.state, ui8);
    const gapGold25 = countIn(475, 270, 330, 22, isGold21);
    const subWhite25 = countIn(480, 296, 320, 28, isWhite21);
    const noText25 = { ...goal25.match.state, banner: { ...goal25.match.state.banner, text: '' } };
    renderer.draw(noText25, ui8);
    const gapGoldNoText25 = countIn(475, 270, 330, 22, isGold21);
    const glowGold25 = gapGold25 - gapGoldNoText25;
    ok(`v16 GOOOL! clear of the sub pill (gold in the gap ${gapGold25}, players-only ${gapGoldNoText25}, glow ${glowGold25}, white in the pill ${subWhite25})`,
      glowGold25 < 20 && subWhite25 > 50);
    // (c) Goal zoom keeps the net in frame: for the staged goal (left
    // goal), the net back edge (mouth screen x - 60, the visual net
    // depth) must land >= 12px from the left edge after the zoom.
    // Computed from goalZoomFor + project, the same mapping the
    // renderer applies — so this fails exactly when the screenshot
    // would show the net cut off.
    const gz25 = goalZoomFor(goal25.match.state);
    const gf25 = gz25 ? project(gz25.fx, gz25.fy) : null;
    const mouth25 = project(PITCH.x, PITCH.y + PITCH.h / 2);
    const netBack25 = gf25 ? gf25.x + ((mouth25.x - 60) - gf25.x) * gz25.z : -999;
    ok(`v16 goal zoom net margin (net back edge at ${Math.round(netBack25)}px)`, netBack25 >= 12);
    // (d) Goal-zone texture: the mowing bands are really there — the
    // pitchA band (x 68..74) measures greener than the pitchB band
    // next to it (x 80..86) at the same depth, at two heights (the
    // floodlight tint is near-identical 6px apart, so the difference
    // is the stripe, not the light). A flat plain-green zone would
    // measure ~0. (The first version of this test read the green range
    // of a rect — that measured the light cone, not the stripes, and
    // it also read the goal scene instead of the cover.) The V15c test
    // (section 24) still proves the zone is >=80% green with no skin
    // and no crowd.
    renderer.draw(cover25.match.state, ui8);
    const meanG25 = (x0, y0, w, h) => {
      const d = px.getImageData(x0, y0, w, h).data;
      let s = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { s += d[i + 1]; n += 1; }
      return s / n;
    };
    const stripe210 = meanG25(68, 205, 6, 10) - meanG25(80, 205, 6, 10);
    const stripe400 = meanG25(68, 395, 6, 10) - meanG25(80, 395, 6, 10);
    ok(`v16 goal-zone texture (stripe Δg ${stripe210.toFixed(1)} @y210, ${stripe400.toFixed(1)} @y400)`,
      stripe210 >= 5 && stripe400 >= 5);
    // (e) Bottom gap is real, not empty stands: the V18 grass strip
    // (y 624..636, sampled y 626..634) is empty AND the first bottom
    // row below it (y 649..659) still holds spectators — so the test
    // would catch a crowd that crept into the gap.
    const botRowSkin25 = countIn(300, 649, 260, 10, isSkin17);
    ok(`v16 bottom gap meaningful (gap skin ${botGapSkin17}, row below skin ${botRowSkin25})`,
      botGapSkin17 < 5 && botGapColor17 < 5 && botRowSkin25 > 0);
    // 26. The V17 referee + corner flags (Rizky, 8 Des 14:58 WIB —
    // "B. Perbaiki lagi. 1. Bisakah kasih jarak lapangan kosong untuk
    // wasit dan kasih bendera di setiap sudut lapangan?"): a referee
    // in a black kit who trails the ball with a clear ring around
    // him, and a corner flag (pole + yellow triangle) at each of the
    // four pitch corners. (Pixel counts are loose smoke checks; the
    // screenshots are the real check.)
    const isBlack26 = (r, g, b) => r < 50 && g < 50 && b < 50;
    const isGold26 = (r, g, b) => r > 200 && g > 160 && b < 120;
    // Final screen position of a world point under the scene's camera.
    const finalPos26 = (state, screen) => {
      const ref = refereeFor(state);
      const p = project(ref.x, ref.y);
      let zoom = null;
      if (screen === SCREEN_OVER) zoom = fulltimeZoomFor();
      else zoom = goalZoomFor(state) || shotZoomFor(state);
      if (!zoom || zoom.z <= 1.001) return { x: p.x, y: p.y, z: 1 };
      const fp = screen === SCREEN_OVER ? { x: zoom.fx, y: zoom.fy } : project(zoom.fx, zoom.fy);
      return { x: fp.x + (p.x - fp.x) * zoom.z, y: fp.y + (p.y - fp.y) * zoom.z, z: zoom.z };
    };
    const finalPosOf26 = (state, screen, wx, wy) => {
      const p = project(wx, wy);
      let zoom = null;
      if (screen === SCREEN_OVER) zoom = fulltimeZoomFor();
      else zoom = goalZoomFor(state) || shotZoomFor(state);
      if (!zoom || zoom.z <= 1.001) return p;
      const fp = screen === SCREEN_OVER ? { x: zoom.fx, y: zoom.fy } : project(zoom.fx, zoom.fy);
      return { x: fp.x + (p.x - fp.x) * zoom.z, y: fp.y + (p.y - fp.y) * zoom.z };
    };
    // (a) The referee is drawn in every staged scene: black-kit
    // pixels around his final screen position.
    const refScenes26 = [
      ['cover', stageShot('cover', 1), SCREEN_PLAY],
      ['shot', stageShot('shot', 1), SCREEN_PLAY],
      ['goal', stageShot('goal', 1), SCREEN_PLAY],
      ['fulltime', stageShot('fulltime', 1), SCREEN_OVER],
    ];
    const refBits26 = [];
    let refOk26 = true;
    for (const [name, staged, screen] of refScenes26) {
      renderer.draw(staged.match.state, { ...ui8, screen });
      const fp = finalPos26(staged.match.state, screen);
      const bx = Math.max(0, Math.round(fp.x) - 25);
      const by = Math.max(0, Math.round(fp.y) - 130);
      const black = countIn(bx, by, 50, 130, isBlack26);
      refBits26.push(`${name} black ${black} @(${Math.round(fp.x)},${Math.round(fp.y)})`);
      if (!(black > 80)) refOk26 = false;
    }
    ok(`v17 referee visible in all 4 scenes (${refBits26.join('; ')})`, refOk26);
    // (b) The referee keeps a clear ring: nearest player / ball, in
    // screen px, in the three play scenes (full time draws no world
    // players, so the ring is trivially clear there — the check is
    // that he stands outside the stats panel instead, see (c)).
    const clearBits26 = [];
    let clearOk26 = true;
    for (const [name, staged, screen] of refScenes26.slice(0, 3)) {
      const st = staged.match.state;
      renderer.draw(st, { ...ui8, screen });
      const fp = finalPos26(st, screen);
      let minD = Infinity;
      for (let t = 0; t < 2; t += 1) for (const pl of st.teams[t]) {
        const pp = finalPosOf26(st, screen, pl.x, pl.y);
        minD = Math.min(minD, Math.hypot(pp.x - fp.x, pp.y - fp.y));
      }
      const bp = finalPosOf26(st, screen, st.ball.x, st.ball.y);
      const ballD = Math.hypot(bp.x - fp.x, bp.y - fp.y);
      clearBits26.push(`${name} nearest ${Math.round(minD)}px ball ${Math.round(ballD)}px`);
      if (!(minD >= 35 && ballD >= 35)) clearOk26 = false;
    }
    ok(`v17 referee clear ring (>=35px to players/ball; ${clearBits26.join('; ')})`, clearOk26);
    // (c) Full time: the referee stands outside the stats panel
    // (x 260..1020, y 130..570) and left of the celebrating row.
    const full26 = stageShot('fulltime', 1);
    renderer.draw(full26.match.state, { ...ui8, screen: SCREEN_OVER });
    const fullFp26 = finalPos26(full26.match.state, SCREEN_OVER);
    const outsidePanel26 = fullFp26.x < 260 || fullFp26.x > 1020 || fullFp26.y > 570;
    ok(`v17 referee outside the full-time panel (@${Math.round(fullFp26.x)},${Math.round(fullFp26.y)})`, outsidePanel26);
    // (d) Corner flags: yellow triangle pixels at each of the four
    // pitch corners in the cover (top flags read over the gold boards,
    // bottom flags on the open pitch).
    const cover26 = stageShot('cover', 1);
    renderer.draw(cover26.match.state, ui8);
    const flagBoxes26 = [
      [170, 66, 20, 13, 'TL'],
      [1090, 66, 20, 13, 'TR'],
      [80, 594, 20, 13, 'BL'],
      [1180, 594, 20, 13, 'BR'],
    ];
    const flagBits26 = [];
    let flagOk26 = true;
    for (const [x, y, w, h, label] of flagBoxes26) {
      const gold = countIn(x, y, w, h, isGold26);
      flagBits26.push(`${label} gold ${gold}`);
      // The triangle is small (20x13, thin) and its 1px dark stroke
      // covers much of it, so a real flag measures ~18-21 gold px —
      // the threshold only needs to separate "flag present" from
      // "no flag" (0-2 px on the open pitch / board edge).
      if (!(gold > 10)) flagOk26 = false;
    }
    ok(`v17 four corner flags (${flagBits26.join('; ')})`, flagOk26);
    // (e) The referee never enters the goal clear zones (screen
    // x < 170 / > 1110, y 96..640): his projected position in the
    // three play scenes stays inside the central strip.
    const zoneBits26 = [];
    let zoneOk26b = true;
    for (const [name, staged, screen] of refScenes26.slice(0, 3)) {
      const ref = refereeFor(staged.match.state);
      const p = project(ref.x, ref.y);
      const inZone = (p.x < 170 || p.x > 1110) && p.y >= 96 && p.y <= 640;
      zoneBits26.push(`${name} x=${Math.round(p.x)}`);
      if (inZone) zoneOk26b = false;
    }
    ok(`v17 referee clear of the goal zones (${zoneBits26.join('; ')})`, zoneOk26b);
    // 27. The V18 linesmen + bald, numberless referee (Rizky, 8 Des
    // 15:11 WIB — "B. Perbaiki lagi. 1. Papan iklan dan tribun
    // dimundurkan sedikit kasih ruangan lapangan untuk wasit garis.
    // 2. Wasi kasih kepala botak saja. 3. Apakah baju wasit memang ada
    // nomor? Jika tidak ada hapus saja!"): the boards + stands moved
    // back 12px, opening a grass strip on each touchline for a
    // linesman; the referee is bald; no number on the referee's shirt.
    // (Pixel counts are loose smoke checks; the screenshots are the
    // real check.)
    const isKitBlack27 = (r, g, b) => r < 30 && g < 30 && b < 30;
    const isGreen27 = (r, g, b) => g > 100 && g > r + 20 && g > b + 10;
    const isSkin27 = (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b;
    const isWhite27 = (r, g, b) => r > 200 && g > 200 && b > 200;
    const cover27 = stageShot('cover', 1);
    renderer.draw(cover27.match.state, ui8);
    // (a) The touchline strips are open grass: the top strip
    // (y 84..96) and the bottom strip (y 624..636) read green, sampled
    // in the middle (x 500..700) clear of the linesmen and the HUD.
    const topStripGreen = countIn(500, 86, 200, 8, isGreen27);
    const botStripGreen = countIn(500, 626, 200, 8, isGreen27);
    ok(`v18 touchline strips are open grass (top green ${topStripGreen}, bottom green ${botStripGreen})`, topStripGreen > 100 && botStripGreen > 100);
    // (b) The linesmen stand on the strips: black-kit pixels around
    // each LINESMAN_SPOTS position in the cover (no zoom, so the
    // screen position is the spot itself). The tight black predicate
    // (all channels < 30) isolates the #151515 kit from the dark
    // stands/banner (green channel 42-43).
    const lineBits27 = [];
    let lineOk27 = true;
    for (const spot of LINESMAN_SPOTS) {
      const bx = Math.max(0, Math.round(spot.x) - 25);
      const by = Math.max(0, Math.round(spot.y) - 130);
      const black = countIn(bx, by, 50, 130, isKitBlack27);
      lineBits27.push(`(${spot.x},${spot.y}) black ${black}`);
      if (!(black > 50)) lineOk27 = false;
    }
    ok(`v18 linesmen visible on the strips (${lineBits27.join('; ')})`, lineOk27);
    // (c) The referee is bald: the top of his head is skin, not hair.
    // His head spans unit y -78..-46 above his feet (32 units); the
    // hair was the top 55% (unit -78..-60). Sample that band (cover
    // has no zoom, so the projected position is final).
    const refWorld27 = refereeFor(cover27.match.state);
    const refProj27 = project(refWorld27.x, refWorld27.y);
    const refS27 = CHAR_SCALE * refProj27.scale;
    const hairTop27 = Math.round(refProj27.y - 78 * refS27);
    const hairBot27 = Math.round(refProj27.y - 60 * refS27);
    const hairH27 = Math.max(4, hairBot27 - hairTop27);
    const headSkin27 = countIn(Math.round(refProj27.x) - 12, hairTop27, 24, hairH27, isSkin27);
    const headDark27 = countIn(Math.round(refProj27.x) - 12, hairTop27, 24, hairH27, isKitBlack27);
    ok(`v18 referee bald (skin ${headSkin27} / dark ${headDark27} on the head top)`, headSkin27 > 15 && headDark27 < 10);
    // (d) No number on the referee's shirt: the chest (unit y -34..-22
    // above his feet, the old "10" spot) has no white digits. The
    // white trim is at the collar (unit -43..-40) and the sides, so
    // the narrow centre box avoids it.
    const chestTop27 = Math.round(refProj27.y - 34 * refS27);
    const chestH27 = Math.max(4, Math.round(12 * refS27));
    const chestWhite27 = countIn(Math.round(refProj27.x) - 8, chestTop27, 16, chestH27, isWhite27);
    ok(`v18 no number on the referee's shirt (white px on the chest: ${chestWhite27})`, chestWhite27 < 8);
    // (e) The players still wear numbers: the same chest box on GMR
    // (red kit, white number) outfield players holds white digits —
    // proving the removal is referee-only. Take the best (most
    // visible) player, so one covered chest cannot fail the test.
    const st27 = cover27.match.state;
    let pChestWhite27 = 0;
    for (const pl of st27.teams[1]) {
      if (pl.role === 'GK') continue;
      const pp = project(pl.x, pl.y);
      const pS = CHAR_SCALE * pp.scale;
      const pTop = Math.round(pp.y - 34 * pS);
      const pH = Math.max(4, Math.round(12 * pS));
      pChestWhite27 = Math.max(pChestWhite27, countIn(Math.round(pp.x) - 8, pTop, 16, pH, isWhite27));
    }
    ok(`v18 players still wear numbers (best white px on a GMR chest: ${pChestWhite27})`, pChestWhite27 >= 5);
  } catch (err) {
    log.push(`FAIL exception: ${err.message}`);
  }
  window.__selftest = { done: true, log, pass: log.every((line) => line.startsWith('PASS')) };
  document.title = log.every((line) => line.startsWith('PASS')) ? 'Senja Cup — selftest PASS' : 'Senja Cup — selftest FAIL';
}

function runGame() {
  let screen = SCREEN_TITLE;
  let match = demoMatch();
  let best = readBest();
  let difficultyIndex = 1; // Pro
  let formationIndex = 0;
  let accumulator = 0;
  let last = performance.now();
  let time = 0;
  let cup = null; // {rounds, current, message, over}
  let penDir = 'center';

  function announce(message) {
    status.textContent = message;
  }

  function ui() {
    return {
      screen, time,
      difficulty: DIFFICULTIES[difficultyIndex],
      formationLabel: FORMATIONS[FORMATION_IDS[formationIndex]].label,
      bracket: cup ? cup.rounds : [],
      message: cup ? cup.message : '',
      best,
    };
  }

  function startQuick() {
    match = createMatch({
      rnd: createRandom(seed),
      homeClub: 0, awayClub: 1,
      difficulty: DIFFICULTIES[difficultyIndex],
      formationId: FORMATION_IDS[formationIndex],
      mode: 'quick',
    });
    cup = null;
    screen = SCREEN_PLAY;
    audio.unlock();
    audio.whistle(1);
    announce(`Quick match started. Pantai Senja FC against Gelora Merdeka, ${DIFFICULTIES[difficultyIndex].label}.`);
  }

  function newCup() {
    const rnd = createRandom(seed);
    const clubs = shuffle(rnd, [1, 2, 3, 4, 5, 6, 7]);
    const qf = [];
    for (let i = 0; i < 4; i += 1) {
      qf.push({ a: i === 0 ? 0 : clubs[i * 2 - 1], b: clubs[i * 2], sa: 0, sb: 0, played: false, aWon: false, bWon: false });
    }
    cup = { rounds: [qf, [], []], current: 0, message: '', over: false, rnd };
    screen = SCREEN_CUP;
    audio.unlock();
    announce('Senja Cup bracket. You are Pantai Senja FC. Press Enter to play your quarter-final.');
  }

  /** Simulate every tie in the current round that does not involve the player. */
  function simulateRound() {
    const round = cup.rounds[cup.current];
    for (const tie of round) {
      if (tie.played) continue;
      if (tie.a === 0 || tie.b === 0) continue; // the player's tie is played live
      const [sa, sb] = cupScore(cup.rnd);
      tie.sa = sa; tie.sb = sb; tie.played = true;
      tie.aWon = sa > sb; tie.bWon = sb > sa;
    }
  }

  function playerTie() {
    const round = cup.rounds[cup.current];
    return round.find((tie) => !tie.played && (tie.a === 0 || tie.b === 0)) || null;
  }

  function nextRoundName() {
    return ['Quarter-finals', 'Semi-finals', 'Final'][cup.current];
  }

  function startCupTie() {
    const tie = playerTie();
    if (!tie) {
      cup.message = 'No tie left in this round.';
      return;
    }
    const opponent = tie.a === 0 ? tie.b : tie.a;
    match = createMatch({
      rnd: createRandom(seed + cup.current * 13 + 1),
      homeClub: 0, awayClub: opponent,
      difficulty: DIFFICULTIES[1],
      formationId: FORMATION_IDS[formationIndex],
      mode: 'cup',
      cupRound: nextRoundName(),
    });
    screen = SCREEN_PLAY;
    audio.unlock();
    audio.whistle(1);
    announce(`Senja Cup ${nextRoundName()}: Pantai Senja FC against ${CLUBS[opponent].name}.`);
  }

  /** After a Cup tie ends, record it and build the next round. */
  function finishCupTie() {
    const tie = playerTie();
    if (!tie) return;
    const won = match.state.winner === 0;
    tie.sa = match.state.score[0];
    tie.sb = match.state.score[1];
    tie.played = true;
    tie.aWon = tie.a === 0 ? won : !won;
    tie.bWon = tie.b === 0 ? won : !won;
    simulateRound();
    if (!won) {
      cup.over = true;
      cup.message = `Knocked out in the ${nextRoundName()}. Enter — back to the menu.`;
      saveBest(`${nextRoundName()} — knocked out`);
      best = readBest();
      return;
    }
    const winners = cup.rounds[cup.current].map((t) => (t.aWon ? t.a : t.b));
    if (cup.current === 2) {
      cup.over = true;
      cup.message = 'CHAMPIONS! Pantai Senja FC win the Senja Cup. Enter — back to the menu.';
      saveBest('CHAMPIONS — Senja Cup winners');
      best = readBest();
      return;
    }
    const next = [];
    for (let i = 0; i < winners.length; i += 2) {
      next.push({ a: winners[i], b: winners[i + 1], sa: 0, sb: 0, played: false, aWon: false, bWon: false });
    }
    cup.current += 1;
    cup.rounds[cup.current] = next;
    cup.message = `Through to the ${nextRoundName()}! Enter — play the next tie.`;
  }

  function cycleControlled() {
    const home = match.state.teams[0].filter((p) => p.role !== 'GK');
    home.sort((a, b) => {
      const da = Math.hypot(a.x - match.state.ball.x, a.y - match.state.ball.y);
      const db = Math.hypot(b.x - match.state.ball.x, b.y - match.state.ball.y);
      return da - db;
    });
    const idx = home.indexOf(match.state.controlled);
    match.state.controlled = home[(idx + 1) % home.length];
  }

  function toLogical(point) {
    const dpr = window.devicePixelRatio || 1;
    const v = renderer.view;
    return {
      x: (point.x * dpr - v.x) / v.scale,
      y: (point.y * dpr - v.y) / v.scale,
    };
  }

  function handleTitleKey(key) {
    if (key === 'Digit1') { difficultyIndex = 0; startQuick(); }
    else if (key === 'Digit2') { difficultyIndex = 1; startQuick(); }
    else if (key === 'Digit3') { difficultyIndex = 2; startQuick(); }
    else if (key === 'KeyC') newCup();
    else if (key === 'KeyF') {
      formationIndex = (formationIndex + 1) % FORMATION_IDS.length;
      audio.click();
    } else if (key === 'Enter') startQuick();
  }

  function handlePenalties(actions, key) {
    if (key === 'ArrowLeft' || key === 'KeyA') penDir = 'left';
    else if (key === 'ArrowRight' || key === 'KeyD') penDir = 'right';
    else if (key === 'ArrowUp' || key === 'KeyW') penDir = 'center';
    if (!(actions & ACTION_CONFIRM) && !(actions & ACTION_PASS)) return;
    const pen = match.state.penalty;
    if (!pen || pen.done) return;
    audio.unlock();
    if (pen.turn === 0) {
      // The player shoots; the keeper dives on its own.
      const result = match.penaltyKick(penDir, match.aiPenaltyDir(false));
      if (result === 'goal') { audio.cheer(); announce('Penalty scored!'); }
      else { audio.groan(); announce(result === 'saved' ? 'Saved!' : 'Off target!'); }
    } else {
      // The opponent shoots; the player dives.
      const result = match.penaltyKick(match.aiPenaltyDir(true), penDir);
      if (result === 'goal') { audio.groan(); announce('They scored the penalty.'); }
      else { audio.cheer(); announce(result === 'saved' ? 'You saved it!' : 'They missed!'); }
    }
    penDir = 'center';
  }

  function handleActions(actions, key) {
    if (key) audio.unlock();
    if (screen === SCREEN_TITLE) {
      handleTitleKey(key);
      return;
    }
    if (screen === SCREEN_CUP) {
      if (key === 'Enter') {
        if (cup.over) screen = SCREEN_TITLE;
        else startCupTie();
      } else if (key === 'Escape') screen = SCREEN_TITLE;
      return;
    }
    if (screen === SCREEN_OVER) {
      if (key === 'Enter') {
        if (cup && !cup.over) screen = SCREEN_CUP;
        else { screen = SCREEN_TITLE; match = demoMatch(); }
      }
      return;
    }
    if (screen === SCREEN_PAUSED) {
      if (actions & (ACTION_PAUSE | ACTION_CONFIRM) || key === 'Enter') {
        if (key === 'Enter') { screen = SCREEN_TITLE; match = demoMatch(); }
        else { screen = SCREEN_PLAY; announce('Playing.'); }
      }
      return;
    }
    // SCREEN_PLAY
    if (match.state.phase === 'penalties') {
      handlePenalties(actions, key);
      if (actions & ACTION_PAUSE) screen = SCREEN_PAUSED;
      return;
    }
    if (actions & ACTION_PAUSE) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    }
  }

  function step(actions, click) {
    if (screen === SCREEN_TITLE) {
      // The demo match plays itself behind the menu.
      const ctrl = match.state.controlled;
      match.step(STEP, ctrl ? match.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
      if (match.state.phase === 'fulltime') match = demoMatch();
      return;
    }
    if (screen !== SCREEN_PLAY) return;
    const dir = input.direction();
    const human = {
      dx: dir.x, dy: dir.y,
      sprint: input.sprinting(),
      pass: !!(actions & ACTION_PASS),
      shoot: !!(actions & ACTION_SHOOT),
      aim: click ? toLogical(click) : null,
      power: 0.75,
    };
    if (actions & ACTION_SWITCH) cycleControlled();
    const events = match.step(STEP, human);
    if (events & EVENT_PASS) audio.pass();
    if (events & EVENT_SHOT) audio.kick(0.8);
    if (events & EVENT_SAVE) audio.groan();
    if (events & EVENT_GOAL) {
      audio.cheer();
      const scorer = match.state.score[0] > match.state.score[1] ? 'Pantai Senja FC' : CLUBS[match.state.awayClub].name;
      announce(`Goal! ${scorer} score. ${match.state.score[0]} - ${match.state.score[1]}.`);
    }
    if (events & EVENT_HALF) {
      audio.whistle(2);
      announce(`Half time. ${match.state.score[0]} - ${match.state.score[1]}.`);
    }
    if (events & EVENT_FULLTIME) {
      audio.whistle(3);
      if (match.state.phase === 'fulltime') {
        screen = SCREEN_OVER;
        if (cup) finishCupTie();
        announce(`Full time. ${match.state.score[0]} - ${match.state.score[1]}.`);
      } else {
        announce('Full time — level. Penalties!');
      }
    }
    audio.crowd(match.state.crowd);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    time = now / 1000;
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    // Read the input once per frame; handleActions and step share it.
    const actions = input.takeActions();
    const key = input.takeKey();
    const click = input.takeClick();
    handleActions(actions, key);
    if (screen === SCREEN_TITLE || screen === SCREEN_PLAY) {
      // One-shot presses act on the first sub-step only; later sub-steps in
      // the same frame see a clean slate, so Q never cycles twice at once.
      let first = true;
      while (accumulator >= STEP && (screen === SCREEN_TITLE || screen === SCREEN_PLAY)) {
        step(first ? actions : 0, first ? click : null);
        first = false;
        accumulator -= STEP;
      }
    } else {
      accumulator = 0;
    }
    renderer.draw(match.state, ui());
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      announce('Paused.');
    }
  });

  announce('Senja Cup. Press 1, 2 or 3 for a quick match, or C for the cup.');
  requestAnimationFrame(frame);
}

// Boot: load the character assets first (sprite head + SVG parts for all
// 8 clubs), then build the renderer with them, then run the requested mode.
// A staged screenshot only sets window.__shotReady after the assets are
// in, so it never catches a character mid-load.
async function boot() {
  charAssets = await loadCharacterAssets();
  renderer = createRenderer(canvas, charAssets);
  if (shot) runShot(shot);
  else if (selftest) runSelftest();
  else runGame();
}

boot();
