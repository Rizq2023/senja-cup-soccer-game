// The match: clock, halves, score, kick-offs, goals, full time, penalties
// and the statistics the full-time screen shows. No drawing and no browser in
// it — the renderer reads this state, and the AI plans from it.
import {
  AI, BALL, CELEBRATION_SECONDS, CLUBS, GOAL, HALFTIME_SECONDS, HALF_SECONDS,
  PITCH, PLAYER, STEP, STOPPAGE_SECONDS,
} from './config.js';
import { attachBall, ballSpeed, createBall, kickBall, stepBall } from './physics.js';
import { attackGoal, ownGoal, planPlayer } from './ai.js';
import { kickoffSpot, makeSquad } from './teams.js';

export const EVENT_GOAL = 1;
export const EVENT_HALF = 2;
export const EVENT_FULLTIME = 4;
export const EVENT_SAVE = 8;
export const EVENT_SHOT = 16;
export const EVENT_PASS = 32;
export const EVENT_WHISTLE = 64;

/** Match minute for a half/clock pair (V15: the scoreboard shows minutes
 *  only — "46'" — so the renderer shares this exact formula with the
 *  ticker instead of re-deriving it). A 360s match maps to 90 minutes. */
export function matchMinuteFor(half, clock) {
  const total = (half - 1) * HALF_SECONDS + clock;
  return Math.max(1, Math.floor(total / 4) + 1);
}

/** Match clock as elapsed "MM:SS" (V15b, Rizky — jam papan skor "55:00"):
 *  the same total game seconds as matchMinuteFor, rendered as elapsed
 *  match time instead of the minute in progress. 4 game-seconds = 1
 *  match-minute, so each game-second is 15 match-seconds: half 1 clock
 *  181 -> 45:15 (the ticker still says 46', the minute in progress);
 *  half 2 clock 40 -> 55:00, Rizky's example. The ticker keeps the
 *  minute form — only the scoreboard clock uses this. */
export function matchClockText(half, clock) {
  const total = (half - 1) * HALF_SECONDS + clock;
  const totalMatchSeconds = Math.floor(total * 15);
  const mm = Math.floor(totalMatchSeconds / 60);
  const ss = totalMatchSeconds % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

function makePlayer(spec, team, x, y) {
  return {
    role: spec.role,
    name: spec.name,
    number: spec.number,
    speed: spec.speed,
    skill: spec.skill,
    team,
    x, y,
    vx: 0, vy: 0,
    facing: { x: team === 0 ? 1 : -1, y: 0 },
    stamina: 100,
    spot: { x, y },
  };
}

export function createMatch(options) {
  const rnd = options.rnd;
  const homeSquad = makeSquad(options.homeClub, rnd);
  const awaySquad = makeSquad(options.awayClub, rnd);
  const state = {
    mode: options.mode || 'quick', // 'quick' | 'cup'
    difficulty: options.difficulty,
    formationId: options.formationId || '2-1-1',
    homeClub: options.homeClub,
    awayClub: options.awayClub,
    cupRound: options.cupRound || '',
    attackRight: [true, false], // home attacks right in the first half
    phase: 'kickoff', // kickoff | play | goal | halftime | fulltime | penalties
    phaseTimer: 0,
    half: 1,
    clock: 0,
    score: [0, 0],
    teams: [[], []],
    ball: createBall(),
    controlled: null,
    kickoffTeam: 0,
    scorers: [[], []],
    stats: {
      shots: [0, 0], onTarget: [0, 0], passes: [0, 0], completed: [0, 0],
      possession: [0, 0], tackles: [0, 0], saves: [0, 0],
    },
    crowd: 0.25,
    banner: null, // {text, sub, team, t}
    penalty: null, // {kicks: [{team, dir, dive, result}], turn: 0|1, round: 1, done}
    events: [],
    commentary: [], // live commentator lines {minute, text} (V14) — latest last, capped at 5
    winner: null,
    manOfMatch: null,
  };

  // Live commentator feed (V14, Rizky — ticker komentator Bahasa
  // Indonesia, seperti Kampung Cup / Solstice Strikers): every real
  // match event pushes one line {minute, text} (latest last, capped
  // at 5), so the renderer can show the newest event in the ticker
  // strip. The lines are Indonesian, built from the actual event
  // (scorer, keeper, score) — never static text. Corners are NOT in
  // the feed: the game has no corner mechanic (the ball bounces off
  // the boards and stays in play), so there is no corner event.
  function say(text) {
    state.commentary.push({ minute: matchMinute(), text });
    if (state.commentary.length > 5) state.commentary.shift();
  }

  function buildTeams() {
    state.teams = [homeSquad, awaySquad].map((squad, team) =>
      squad.map((spec, i) => {
        const spot = kickoffSpot(i, state.formationId, state.attackRight[team]);
        return makePlayer(spec, team, spot.x, spot.y);
      }),
    );
  }

  function resetPositions(kickoffTeam) {
    state.teams.forEach((team, t) => {
      team.forEach((player, i) => {
        const spot = kickoffSpot(i, state.formationId, state.attackRight[t]);
        player.x = spot.x;
        player.y = spot.y;
        player.spot = { x: spot.x, y: spot.y };
        player.vx = 0; player.vy = 0;
        player.stamina = 100;
        player.facing = { x: state.attackRight[t] ? 1 : -1, y: 0 };
      });
    });
    state.ball = createBall();
    const kicker = state.teams[kickoffTeam][4]; // the forward takes kick-off
    kicker.x = PITCH.x + PITCH.w / 2 - (state.attackRight[kickoffTeam] ? 26 : -26);
    kicker.y = PITCH.y + PITCH.h / 2;
    attachBall(state.ball, kicker);
    state.ball.lastTouch = kickoffTeam;
    state.kickoffTeam = kickoffTeam;
    pickControlled();
  }

  function pickControlled() {
    const home = state.teams[0].filter((p) => p.role !== 'GK');
    let best = home[0];
    let bestD = Infinity;
    for (const p of home) {
      const d = dist(p.x, p.y, state.ball.x, state.ball.y);
      if (d < bestD) { bestD = d; best = p; }
    }
    state.controlled = best;
  }

  function autoSwitch() {
    if (!state.controlled) return;
    const ball = state.ball;
    if (ball.owner && ball.owner.team === 0 && ball.owner.role !== 'GK') {
      state.controlled = ball.owner;
      return;
    }
    if (ball.owner === null) {
      const home = state.teams[0].filter((p) => p.role !== 'GK');
      let best = state.controlled;
      let bestD = dist(best.x, best.y, ball.x, ball.y);
      for (const p of home) {
        const d = dist(p.x, p.y, ball.x, ball.y);
        if (d < bestD - 120) { bestD = d; best = p; }
      }
      state.controlled = best;
    }
  }

  /** Move a player by an intent for one step; stamina drains on sprint. */
  function applyMove(player, intent, dt) {
    const len = Math.hypot(intent.dx, intent.dy);
    const nx = len > 0 ? intent.dx / len : 0;
    const ny = len > 0 ? intent.dy / len : 0;
    const tired = player.stamina < PLAYER.lowStamina;
    const speedCap = PLAYER.baseSpeed * player.speed
      * (intent.sprint ? PLAYER.sprintSpeed / PLAYER.baseSpeed : 1)
      * (tired ? 0.72 : 1);
    player.vx += nx * PLAYER.accel * dt;
    player.vy += ny * PLAYER.accel * dt;
    const vLen = Math.hypot(player.vx, player.vy);
    if (vLen > speedCap) {
      player.vx = (player.vx / vLen) * speedCap;
      player.vy = (player.vy / vLen) * speedCap;
    }
    if (len === 0) { player.vx *= 0.82; player.vy *= 0.82; }
    player.x += player.vx * dt;
    player.y += player.vy * dt;
    player.x = Math.min(PITCH.x + PITCH.w - 12, Math.max(PITCH.x + 12, player.x));
    player.y = Math.min(PITCH.y + PITCH.h - 12, Math.max(PITCH.y + 12, player.y));
    if (len > 0) {
      player.facing = { x: nx, y: ny };
    }
    if (intent.sprint && len > 0) player.stamina = Math.max(0, player.stamina - PLAYER.staminaDrain * dt);
    else player.stamina = Math.min(100, player.stamina + PLAYER.staminaRegen * dt);
  }

  /** Pick the teammate best placed to receive a pass toward (ax, ay). */
  function passTarget(player, ax, ay) {
    const mates = state.teams[player.team].filter((p) => p !== player);
    let best = null;
    let bestScore = -Infinity;
    for (const mate of mates) {
      const d = dist(player.x, player.y, mate.x, mate.y);
      if (d < 40) continue;
      let align = 0;
      if (ax !== undefined) {
        const adx = ax - player.x;
        const ady = ay - player.y;
        const alen = Math.hypot(adx, ady) || 1;
        align = ((mate.x - player.x) * adx + (mate.y - player.y) * ady) / (d * alen);
      }
      const forward = state.attackRight[player.team] ? mate.x - player.x : player.x - mate.x;
      const score = align * 300 + forward * 0.5 - d * 0.3 + rnd() * 20;
      if (score > bestScore) { bestScore = score; best = mate; }
    }
    return best;
  }

  function doPass(player, aim) {
    const target = aim && aim.player ? aim.player : passTarget(player, aim ? aim.x : undefined, aim ? aim.y : undefined);
    if (!target) return false;
    const d = dist(player.x, player.y, target.x, target.y);
    const speed = d > 260 ? BALL.passLong : BALL.passShort;
    // A tired passer misses more: the ball drifts off the receiver's line.
    const err = (100 - player.stamina) / 100 * 0.35 + (1 - player.skill) * 0.25;
    const lead = 0.35;
    const tx = target.x + target.vx * lead + (rnd() - 0.5) * err * 160;
    const ty = target.y + target.vy * lead + (rnd() - 0.5) * err * 160;
    state.ball.passTarget = target;
    state.ball.shotBy = null;
    state.ball.lastTouch = player.team;
    kickBall(state.ball, player.x, player.y, tx, ty, speed, 0);
    state.ball.noTrap = player; // the passer cannot re-trap his own pass
    state.stats.passes[player.team] += 1;
    return true;
  }

  function doShoot(player, power, aim) {
    const goal = attackGoal(state.attackRight[player.team]);
    const p = power || 0.75;
    const speed = BALL.shotMin + (BALL.shotMax - BALL.shotMin) * p;
    // Aim at the far post by default; a click aims where the player pointed.
    let ty = goal.y + (player.y < goal.y ? -GOAL.halfWidth * 0.55 : GOAL.halfWidth * 0.55);
    if (aim) ty = Math.min(goal.y + GOAL.halfWidth - 8, Math.max(goal.y - GOAL.halfWidth + 8, aim.y));
    const err = 0.22 + (100 - player.stamina) / 100 * 0.3 + (1 - player.skill) * 0.25;
    // Long shots miss more: the error grows with distance to the goal.
    const distToGoal = dist(player.x, player.y, goal.x, goal.y);
    ty += (rnd() - 0.5) * err * 300 * (0.6 + distToGoal / 350);
    const rise = BALL.shotRiseMin + (BALL.shotRiseMax - BALL.shotRiseMin) * p;
    state.ball.shotBy = player.team;
    state.ball.passTarget = null;
    state.ball.lastTouch = player.team;
    kickBall(state.ball, player.x, player.y, goal.x, ty, speed, rise);
    state.ball.noTrap = player; // the shooter cannot re-trap his own shot
    state.stats.shots[player.team] += 1;
    say(`${player.name} menembak ke arah gawang!`);
    // On-target is counted where the shot ends up (goal or save), not at the
    // kick: a rising shot can clear the bar even when aimed inside the mouth.
    return true;
  }

  function tryTrap(player) {
    const ball = state.ball;
    if (ball.owner) return false;
    // The kicker cannot take the ball back until it has travelled clear.
    if (ball.noTrap === player && ball.kickFrom
      && dist(ball.x, ball.y, ball.kickFrom.x, ball.kickFrom.y) < 60) return false;
    const d = dist(player.x, player.y, ball.x, ball.y);
    const speed = ballSpeed(ball);
    const isTarget = ball.passTarget === player;
    const range = isTarget ? BALL.trapRadius : BALL.trapRadius * 0.7;
    const maxSpeed = isTarget ? BALL.trapSpeed : 430;
    if (d < range && speed < maxSpeed && ball.z < 26) {
      const wasPass = ball.passTarget !== null;
      const passTeam = ball.lastTouch;
      attachBall(ball, player);
      ball.lastTouch = player.team;
      // A pass counts as completed when a teammate of the passer takes it.
      if (wasPass && player.team === passTeam) state.stats.completed[player.team] += 1;
      return true;
    }
    return false;
  }

  function trySteal(player, dt) {
    const ball = state.ball;
    const carrier = ball.owner;
    if (!carrier || carrier.team === player.team) return;
    const d = dist(player.x, player.y, carrier.x, carrier.y);
    if (d > 26) return;
    const pressFactor = player.stamina / 100;
    const holdFactor = 0.6 + (carrier.stamina / 100) * 0.6;
    if (rnd() < (AI.stealRate * pressFactor / holdFactor) * dt) {
      // Won the ball: it breaks loose toward the tackler half the time.
      if (rnd() < 0.5) {
        attachBall(ball, player);
        ball.lastTouch = player.team;
      } else {
        kickBall(ball, carrier.x, carrier.y, player.x, player.y, 240, 0);
        ball.lastTouch = player.team;
      }
      state.stats.tackles[player.team] += 1;
    }
  }

  /** Push players apart so nobody ever stands exactly on a teammate. */
  function separatePlayers() {
    const all = [...state.teams[0], ...state.teams[1]];
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        const a = all[i];
        const b = all[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const min = 26;
        if (d > 0.01 && d < min) {
          const push = (min - d) / 2;
          const nx = dx / d;
          const ny = dy / d;
          a.x -= nx * push; a.y -= ny * push;
          b.x += nx * push; b.y += ny * push;
        }
      }
    }
  }

  function trySave() {    const ball = state.ball;
    if (ball.owner || ball.shotBy === null) return false;
    const defending = 1 - ball.shotBy;
    const keeper = state.teams[defending].find((p) => p.role === 'GK');
    if (!keeper) return false;
    const d = dist(keeper.x, keeper.y, ball.x, ball.y);
    if (d < 20 && ball.z < GOAL.crossbar && ballSpeed(ball) > 240) {
      state.stats.onTarget[ball.shotBy] += 1; // a save is a shot on target
      const goal = ownGoal(state.attackRight[defending]);
      const away = Math.atan2(ball.y - goal.y, ball.x - goal.x);
      kickBall(ball, ball.x, ball.y, ball.x + Math.cos(away) * 120, ball.y + Math.sin(away) * 120, 420, 160);
      ball.shotBy = null;
      state.stats.saves[defending] += 1;
      state.crowd = Math.min(1, state.crowd + 0.25);
      say(`${keeper.name} menyelamatkan tendangan!`);
      return true;
    }
    return false;
  }

  function onGoal(scoringTeam) {
    state.score[scoringTeam] += 1;
    // A goal from open play that was not a shot (a cross that rolls in)
    // still counts as a shot, so shots never fall below on-target.
    if (state.ball.shotBy === null) state.stats.shots[scoringTeam] += 1;
    state.stats.onTarget[scoringTeam] += 1; // a goal is a shot on target
    const shooter = state.teams[scoringTeam].reduce((best, p) =>
      (best === null || dist(p.x, p.y, state.ball.x, state.ball.y) < dist(best.x, best.y, state.ball.x, state.ball.y) ? p : best), null);
    state.scorers[scoringTeam].push({ name: (shooter || { name: '—' }).name, minute: matchMinute() });
    state.phase = 'goal';
    state.phaseTimer = CELEBRATION_SECONDS;
    state.crowd = 1;
    state.banner = {
      text: 'GOOOL!',
      sub: `${CLUBS[scoringTeam === 0 ? state.homeClub : state.awayClub].name} — ${state.score[0]} : ${state.score[1]}`,
      team: scoringTeam,
      t: CELEBRATION_SECONDS,
    };
    say(`GOOOL! ${(shooter || { name: '—' }).name} mencetak gol untuk ${CLUBS[scoringTeam === 0 ? state.homeClub : state.awayClub].name}!`);
    state.kickoffTeam = 1 - scoringTeam; // the team that conceded kicks off
    state.ball = createBall();
    state.ball.x = PITCH.x + PITCH.w / 2;
    state.ball.y = PITCH.y + PITCH.h / 2;
  }

  function matchMinute() {
    return matchMinuteFor(state.half, state.clock);
  }

  function endHalf() {
    if (state.half === 1) {
      state.phase = 'halftime';
      state.phaseTimer = HALFTIME_SECONDS;
      state.half = 2;
      state.clock = 0;
      state.attackRight = [false, true]; // teams swap ends
      say(`Babak pertama berakhir! Skor ${state.score[0]}-${state.score[1]}.`);
      return EVENT_HALF | EVENT_WHISTLE;
    }
    return endMatch();
  }

  function endMatch() {
    if (state.mode === 'cup' && state.score[0] === state.score[1]) {
      startPenalties();
      return EVENT_FULLTIME | EVENT_WHISTLE;
    }
    state.phase = 'fulltime';
    state.winner = state.score[0] > state.score[1] ? 0 : state.score[0] < state.score[1] ? 1 : null;
    computeManOfMatch();
    say(state.winner === null
      ? `Pertandingan berakhir imbang ${state.score[0]}-${state.score[1]}!`
      : `Pertandingan berakhir! ${CLUBS[state.winner === 0 ? state.homeClub : state.awayClub].name} menang ${state.score[0]}-${state.score[1]}!`);
    return EVENT_FULLTIME | EVENT_WHISTLE;
  }

  function computeManOfMatch() {
    let best = null;
    let bestScore = -1;
    for (let t = 0; t < 2; t += 1) {
      for (const p of state.teams[t]) {
        const goals = state.scorers[t].filter((s) => s.name === p.name).length;
        const score = goals * 10 + p.skill * 2 + (p.stamina > 40 ? 1 : 0);
        if (score > bestScore) { bestScore = score; best = p; }
      }
    }
    state.manOfMatch = best;
  }

  // ---- Penalties: 5 kicks each, then sudden death. ----
  function startPenalties() {
    state.phase = 'penalties';
    state.penalty = { kicks: [], turn: 0, round: 1, done: false, awaiting: 'shoot', message: '' };
    state.banner = { text: 'ADU PENALTI', sub: '5 tendangan bergantian — pilih arah, tekan Space', team: 0, t: 3 };
    say('Adu penalti! Lima tendangan menentukan pemenang!');
  }

  /** Resolve one kick. dir/dive: 'left' | 'center' | 'right'. */
  function penaltyKick(shootDir, diveDir) {
    const pen = state.penalty;
    const shooterTeam = pen.turn;
    let result = 'goal';
    if (shootDir === diveDir) result = 'saved';
    else if (shootDir === 'center' && diveDir !== 'center') result = 'goal';
    if (result === 'goal' && shootDir !== 'center' && rnd() < 0.1) result = 'missed';
    pen.kicks.push({ team: shooterTeam, dir: shootDir, dive: diveDir, result });
    if (result === 'goal') say('Gol dari titik penalti!');
    else if (result === 'saved') say('Tendangan penalti berhasil diselamatkan!');
    else say('Tendangan penalti meleset!');
    if (result === 'goal') state.score[shooterTeam] += 1;
    pen.turn = 1 - pen.turn;
    if (pen.turn === 0) pen.round += 1;
    // Early decision after 3 rounds each, or a winner after 5.
    const taken = [0, 0];
    const made = [0, 0];
    for (const k of pen.kicks) { taken[k.team] += 1; if (k.result === 'goal') made[k.team] += 1; }
    const remaining = [Math.max(0, 5 - taken[0]), Math.max(0, 5 - taken[1])];
    let winner = null;
    if (pen.round > 5 && taken[0] === taken[1]) winner = made[0] > made[1] ? 0 : made[0] < made[1] ? 1 : null;
    else if (made[0] > made[1] + remaining[1]) winner = 0;
    else if (made[1] > made[0] + remaining[0]) winner = 1;
    if (winner !== null) {
      pen.done = true;
      state.phase = 'fulltime';
      state.winner = winner;
      computeManOfMatch();
      state.banner = { text: 'PENALTI SELESAI', sub: `${CLUBS[winner === 0 ? state.homeClub : state.awayClub].name} menang adu penalti`, team: winner, t: 4 };
      say(`${CLUBS[winner === 0 ? state.homeClub : state.awayClub].name} menang adu penalti!`);
    }
    return result;
  }

  /** The AI picks a penalty direction; keepers dive the other way more often. */
  function aiPenaltyDir(shooting) {
    const r = rnd();
    if (shooting) return r < 0.4 ? 'left' : r < 0.8 ? 'right' : 'center';
    return r < 0.42 ? 'left' : r < 0.84 ? 'right' : 'center';
  }

  buildTeams();
  resetPositions(0);
  state.phase = 'play';
  say(`Kick-off! ${CLUBS[state.homeClub].name} vs ${CLUBS[state.awayClub].name} dimulai!`);

  return {
    state,
    resetPositions,
    pickControlled,
    doPass,
    doShoot,
    penaltyKick,
    aiPenaltyDir,
    matchMinute,
    matchMinuteFor,
    /** The autopilot intent for the human team (drives staged screenshots). */
    autopilotIntent(player) {
      return planPlayer(player, {
        ball: state.ball,
        teams: state.teams,
        attackRight: state.attackRight,
        difficulty: state.difficulty,
        rnd,
        dt: STEP,
      });
    },
    /** One fixed step. `human` is the intent for the controlled player. */
    step(dt, human) {
      let events = 0;
      if (state.phase === 'goal') {
        state.phaseTimer -= dt;
        state.banner.t = Math.max(0, state.banner.t - dt);
        state.crowd = Math.max(0.3, state.crowd - dt * 0.25);
        if (state.phaseTimer <= 0) {
          state.banner = null;
          resetPositions(state.kickoffTeam);
          state.phase = 'play';
          say(`Kick-off! ${CLUBS[state.kickoffTeam === 0 ? state.homeClub : state.awayClub].name} memulai kembali.`);
        }
        return events;
      }
      if (state.phase === 'halftime') {
        state.phaseTimer -= dt;
        if (state.phaseTimer <= 0) {
          resetPositions(0);
          state.phase = 'play';
          say('Babak kedua dimulai!');
        }
        return events;
      }
      if (state.phase !== 'play') return events;

      state.clock += dt;
      state.crowd += ((ballOwnerTeam() === 0 ? 0.32 : 0.28) - state.crowd) * dt * 0.2;
      if (state.ball.owner) state.stats.possession[state.ball.owner.team] += dt;

      // Human-controlled player.
      const ctrl = state.controlled;
      if (ctrl && human) {
        applyMove(ctrl, human, dt);
        if (human.pass && state.ball.owner === ctrl) {
          const target = human.passTo ? { player: human.passTo } : human.aim;
          if (doPass(ctrl, target)) events |= EVENT_PASS;
        } else if (human.shoot && state.ball.owner === ctrl) {
          if (doShoot(ctrl, human.power || 0.75, human.aim)) events |= EVENT_SHOT;
        }
      }

      // Everyone else plays the AI state machine.
      for (let t = 0; t < 2; t += 1) {
        for (const player of state.teams[t]) {
          if (player === state.controlled) continue;
          const intent = planPlayer(player, {
            ball: state.ball,
            teams: state.teams,
            attackRight: state.attackRight,
            difficulty: state.difficulty,
            rnd,
            dt,
          });
          applyMove(player, intent, dt);
          if (intent.pass && state.ball.owner === player) {
            if (doPass(player, { player: intent.passTo })) events |= EVENT_PASS;
          } else if (intent.shoot && state.ball.owner === player) {
            if (doShoot(player, intent.power)) events |= EVENT_SHOT;
          }
        }
      }

      // Steals, traps, saves, then the ball itself.
      for (let t = 0; t < 2; t += 1) {
        for (const player of state.teams[t]) {
          trySteal(player, dt);
          tryTrap(player);
        }
      }
      separatePlayers();
      if (trySave()) events |= EVENT_SAVE;
      const goal = stepBall(state.ball, dt);
      // The team attacking a side scores when the ball crosses that side.
      const rightAttacker = state.attackRight[0] ? 0 : 1;
      if (goal === 'goal-right') { onGoal(rightAttacker); events |= EVENT_GOAL; }
      else if (goal === 'goal-left') { onGoal(1 - rightAttacker); events |= EVENT_GOAL; }

      autoSwitch();

      if (state.clock >= HALF_SECONDS + STOPPAGE_SECONDS) {
        events |= endHalf();
      }
      return events;
    },
  };

  function ballOwnerTeam() {
    return state.ball.owner ? state.ball.owner.team : -1;
  }
}
