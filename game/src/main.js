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
import { EVENT_FULLTIME, EVENT_GOAL, EVENT_HALF, EVENT_PASS, EVENT_SAVE, EVENT_SHOT, EVENT_WHISTLE, createMatch } from './match.js';
import { SCREEN_CUP, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, createRenderer, fulltimeZoomFor, goalZoomFor, mapX, poseFor, project, shotZoomFor, standScaleAt } from './render.js';
import { CHAR_SCALE, POSES, VIS_H, drawCharacter, loadCharacterAssets } from './characters.js';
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
    const panelDark = countIn(16, 638, 280, 76, (r, g, b) => r < 40 && g < 60 && b < 45);
    const panelBright = countIn(16, 638, 280, 76, (r, g, b) => r > 180 && g > 180 && b > 150);
    const mapDark = countIn(560, 638, 160, 76, (r, g, b) => r < 40 && g < 60 && b < 45);
    ok('v2 gold arc/boards/kit present', warm > 200);
    ok('v2 red kit present', red > 30);
    ok('v2 player panel present', panelDark > 3000 && panelBright > 20);
    ok('v2 minimap present', mapDark > 2000);

    // 9. The v3 visual overhaul: chibi heads (more skin), packed stadium
    // rows, a full-time celebration, and a bigger GOOOL!. Same loose pixel
    // smoke checks as v2 — the real check is the screenshots.
    const shot3 = stageShot('shot', 1);
    renderer.draw(shot3.match.state, ui8);
    const skin = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 220 && g > 170 && g < 220 && b > 130 && b < 180);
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
    const goalSkin = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 220 && g > 170 && g < 220 && b > 130 && b < 180);
    ok('v4 goal zoom shows big players (skin)', goalSkin > 150);
    const shot4 = stageShot('shot', 1);
    renderer.draw(shot4.match.state, ui8);
    const skin4 = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 220 && g > 170 && g < 220 && b > 130 && b < 180);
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
    // ~18px near the edges; V7 moves it in y too.)
    const faceP5 = project(ctrl5.x, ctrl5.y);
    const face = countIn(faceP5.x - 12, faceP5.y - 59 * faceP5.scale - 8, 24, 16, (r, g, b) => r < 90 && g < 75 && b < 65);
    ok('v5 face drawn (eyes + mouth)', face >= 3);
    // Side stands: the left strip is packed seats now, not bare backdrop.
    const sideStand = countIn(8, 150, 44, 450, (r, g, b) => r > 80 || g > 80 || b > 80);
    ok('v5 side stands present', sideStand > 200);
    // Goal crowd: during the goal zoom the top strip still shows a crowd
    // (colourful, not pitch-green), where v4 had only green + confetti.
    const goal5 = stageShot('goal', 1);
    renderer.draw(goal5.match.state, ui8);
    const goalCrowdN = countIn(100, 4, 200, 20, (r, g, b) => (r > 60 || g > 60 || b > 60) && !(g > r + 40 && g > b + 40));
    ok('v5 crowd frame visible during goal zoom', goalCrowdN > 50);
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
    const skin5 = countIn(0, 0, canvas.width, canvas.height, (r, g, b) => r > 220 && g > 170 && g < 220 && b > 130 && b < 180);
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
    const faceP12 = project(ctrl12.x, ctrl12.y);
    const face12 = countIn(faceP12.x - 12, faceP12.y - 59 * faceP12.scale - 8, 24, 16, (r, g, b) => r < 90 && g < 75 && b < 65);
    ok('premium sprite face drawn (eyes + mouth)', face12 >= 3);
    // 13. The V6 2.5D broadcast style: mild trapezoid pitch, 3D goals,
    // organised ad boards, floodlight towers, individual crowd figures.
    // (Pixel counts are loose smoke checks; the screenshots are the real
    // check.) The cover scene shows the whole pitch, both goals, the
    // stands, the boards and the towers.
    const cover13 = stageShot('cover', 1);
    renderer.draw(cover13.match.state, ui8);
    const isGreen13 = (r, g, b) => g > 100 && g > r + 40 && g > b + 40;
    const greenSpan = (y) => {
      const row = px.getImageData(0, y, canvas.width, 1).data;
      let minX = -1;
      let maxX = -1;
      for (let x = 0; x < canvas.width; x += 1) {
        const i = x * 4;
        if (isGreen13(row[i], row[i + 1], row[i + 2])) {
          if (minX < 0) minX = x;
          maxX = x;
        }
      }
      return maxX - minX;
    };
    const topSpan = greenSpan(PITCH.y + 6);
    const botSpan = greenSpan(PITCH.y + PITCH.h - 6);
    ok('v6 trapezoid pitch (top edge narrower than bottom)', botSpan - topSpan > 40);
    // 3D goal: white mesh ABOVE the goal mouth (the roof), where the old
    // flat net had nothing. (V7: the stronger trapezoid pushed the goal
    // mouth right — the roof is now at x ~98..138, so the region moves.)
    const roofWhite = countIn(95, 255, 45, 45, (r, g, b) => r > 200 && g > 200 && b > 200);
    ok('v6 3D goal net (white mesh above the mouth)', roofWhite > 20);
    // Vertical side board: gold text down the left edge.
    const sideGold = countIn(0, 300, 22, 120, (r, g, b) => r > 200 && g > 160 && b < 120);
    ok('v6 side ad board (gold text, left edge)', sideGold > 10);
    // (V11: the long banner is BIGGER — 24px tall (y 72..96, was 14px)
    // with 14px text (was 11px), like the target mockup — Rizky: the
    // v10 banner was a thin line. It still sits directly above the
    // pitch, BELOW the top stands (now 5 rows ending at y~72), so it
    // covers NO spectator. Proof: gold text pixels in the centre gap
    // (x 400..880, where only the banner text sits — the gold boards
    // flank it in the same band) and ZERO skin pixels in the whole band
    // y 72..96. The old V10 sample (y 84..94, text at x 320/640/960)
    // is obsolete: the banner text moved to the centre (x 490/640/790)
    // and the boards moved into the same band.)
    const bannerGold13 = countIn(400, 78, 480, 12, (r, g, b) => r > 200 && g > 160 && b < 120);
    const bannerSkin13 = countIn(100, 72, 1100, 24, (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b);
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
    const topSpan7 = greenSpan(PITCH.y + 6);
    const botSpan7 = greenSpan(PITCH.y + PITCH.h - 6);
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
    // sampled above the shorts, which start at SVG y=19).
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
      const d = octx7.getImageData(86, 68, 28, 6).data;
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
    const botDimRed = countIn(300, 646, 200, 60, (r, g, b) => r > 110 && r < 190 && g > 25 && g < 90 && b > 25 && b < 90);
    const botBrightRed = countIn(300, 646, 200, 60, (r, g, b) => r > 200 && g < 110 && b < 110);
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
    // Top band: the tier line under the first row (y=0) sits at y≈13;
    // x 900..1100 is clear of the scoreboard, boards and towers.
    const topLine = avgGreen(900, 13, 200, 1);
    const topGap = avgGreen(900, 12, 200, 1);
    // Side band: the tier line under the row at y=117 sits at y≈135;
    // x 30..140 is inside the row (it runs to the slanted pitch edge).
    const sideLine = avgGreen(30, 135, 110, 1);
    const sideGap = avgGreen(30, 134, 110, 1);
    // Bottom band: the tier line under the first bottom row (y=649)
    // sits at y≈671; x 300..500 is clear of the panels and minimap.
    const botLine = avgGreen(300, 671, 200, 1);
    const botGap = avgGreen(300, 670, 200, 1);
    ok('v9 tier lines visible (line brighter than the gap beside it)', topLine > topGap + 3 && sideLine > sideGap + 15 && botLine > botGap + 15);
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
    // panel is 480x66 at y=10; the score sits at y~44.) Measured V8
    // (28px score): 83 sampled white pixels; V7 (22px) would be ~51
    // (area scales with the square of the size), so >65 separates them.
    const scoreWhite = countIn(400, 10, 480, 66, (r, g, b) => r > 200 && g > 200 && b > 200);
    ok('v8 scoreboard bigger (more white text in the panel)', scoreWhite > 65);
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
    // (b) Side rows are HORIZONTAL: the heads of one side row sit on a
    // single baseline (skin pixels in the head band of the row at y=117),
    // and NO heads sit in the gap below the figures (the row's figures
    // end at y≈133; the next row starts at y=136). Measured: 57 sampled
    // skin pixels in the head band, 1 in the gap — so the row reads as
    // one aligned tier, not scattered dots. (V11: the gap sample is
    // y 133..134 ONLY — the tier line sits at y=135, and with the
    // bigger heads (r 5s) + the warm light cone the line row itself now
    // reads as warm-toned (it matches the broad skin predicate), so
    // sampling y=135 would count the line, not stray heads. The line
    // looks fine in the screenshots; this is a test artefact, not a
    // visual defect.)
    const isSkin9 = (r, g, b) => r > 120 && g > 90 && b > 60 && r > g && g > b;
    const sideHeads = countIn(30, 118, 110, 8, isSkin9);
    const sideGapSkin = countIn(30, 133, 110, 2, isSkin9);
    ok('v9 side rows horizontal (heads aligned, none between rows)', sideHeads > 15 && sideGapSkin < 5);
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
    const topHeadRun = maxSkinRun(900, 5, 200, 8);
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
    // first bottom row (y=649). Sample y 638..648, x 300..560 (between
    // the left panel and the minimap, clear of both): no skin, no
    // saturated shirts. Measured: skin 1 (a head top just touching the
    // y=649 boundary), colorful 0 — so < 5 separates clean from covered.
    const isColorful17 = (r, g, b) => { const m = Math.max(r, g, b); const n = Math.min(r, g, b); return (m - n > 90) && m > 120; };
    const botGapSkin17 = countIn(300, 638, 260, 10, isSkin17);
    const botGapColor17 = countIn(300, 638, 260, 10, isColorful17);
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
    // (c) Vertical side boards stand out: gold text present on the left
    // board (measured 186) with the stronger 2px solid-gold border and
    // 12px text, and the side rows 8px clear of the board.
    const vertGold17 = countIn(0, 300, 22, 120, isGold17);
    ok('v10 vertical side boards stand out (gold text)', vertGold17 > 50);
    // (d) V11: 5 top rows (not 4) — the 5th row sits at y=56, its
    // figures ending at y~72 just above the bigger banner (y 72..96).
    // Sample the strip y 70..72, x 900..1100 (clear of the scoreboard,
    // boards and towers): in V11 it holds the 5th row's shirt-coloured
    // bodies; in V10 (4 rows ending y~69, banner at y 82) it was bare
    // stand. (The old V10 "top gap" check — no spectator in y 72..81 —
    // is obsolete: that strip IS the banner now, and the section-13
    // banner test already proves the band y 72..96 is spectator-free.)
    const fifthRowColor = countIn(900, 70, 200, 2, isColorful17);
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
    // y~79, so gold pixels appear in y 78..84 (centre gap, banner text
    // only). In V10 the 11px text (baseline 92) did not reach above
    // y~84, and y 78..82 was bare stand above the old banner (y 82).
    const bannerTopGold = countIn(400, 78, 480, 6, isGold18);
    ok('v11 banner text bigger (gold reaches y 78..84)', bannerTopGold > 10);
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
    const clockWhite18 = countIn(600, 56, 80, 12, isWhite18);
    ok('v11 scoreboard clock white (white pixels in the clock strip)', clockWhite18 > 20);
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
