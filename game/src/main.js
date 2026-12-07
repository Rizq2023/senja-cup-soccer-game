// Senja Cup — boot and the one loop. Input is read every frame, the match
// advances in fixed 1/60 s steps, and the renderer paints what is there. The
// game moves between screens: title, Cup bracket, play, paused, penalties
// (inside play) and full time.
//
// ?seed=N fixes the match. ?shot=cover|buildup|shot|goal|fulltime (with &seed=N)
// stages that scene instead of running the loop, paints it twice and sets
// window.__shotReady for a screenshot. ?selftest=1 runs the checks below and
// sets window.__selftest when they finish.
import { BEST_KEY, CELEBRATION_SECONDS, CLUBS, DIFFICULTIES, FORMATION_IDS, FORMATIONS, STEP } from './config.js';
import { createRandom, shuffle } from './random.js';
import { createAudio } from './audio.js';
import { ACTION_CONFIRM, ACTION_PASS, ACTION_PAUSE, ACTION_SHOOT, ACTION_SWITCH, createInput } from './input.js';
import { EVENT_FULLTIME, EVENT_GOAL, EVENT_HALF, EVENT_PASS, EVENT_SAVE, EVENT_SHOT, EVENT_WHISTLE, createMatch } from './match.js';
import { SCREEN_CUP, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, createRenderer } from './render.js';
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
const renderer = createRenderer(canvas);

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

if (shot) runShot(shot);
else if (selftest) runSelftest();
else runGame();
