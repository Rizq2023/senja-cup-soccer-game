// The screenshot scenes behind ?shot=cover|buildup|goal|fulltime. Each one
// plays the real rules forward from a fresh match with a fixed seed, steered
// by the same autopilot that drives the AI, so every frame is what a real
// game looks like and the same seed always gives the same frame.
import { STEP } from './config.js';
import { createMatch } from './match.js';
import { createRandom } from './random.js';
import { SCREEN_OVER, SCREEN_PLAY } from './render.js';

const MAX_STEPS = 40000;

/** Run `steps` fixed steps of autopilot football on `match`. */
function autopilot(match, steps) {
  for (let i = 0; i < steps; i += 1) {
    const ctrl = match.state.controlled;
    const intent = ctrl ? match.autopilotIntent(ctrl) : { dx: 0, dy: 0 };
    match.step(STEP, intent);
  }
}

function freshMatch(seed) {
  return createMatch({
    rnd: createRandom(seed),
    homeClub: 0, // Pantai Senja FC
    awayClub: 1, // Gelora Merdeka
    difficulty: { id: 'pro', label: 'Pro', speed: 1.0, error: 1.0, reaction: 0.3 },
    formationId: '2-1-1',
    mode: 'quick',
  });
}

/**
 * Set up the named scene and return the match plus the screen to draw over
 * it. cover: open play mid-match. buildup: a pass flying upfield.
 * shot: a hard shot mid-flight, ball rising off its shadow. goal: the
 * celebration just after a goal, crowd roaring. fulltime: the full-time
 * panel with the final score and statistics.
 */
export function stageShot(name, seed) {
  const match = freshMatch(seed);
  if (name === 'goal') {
    // Play until somebody scores, then freeze inside the celebration.
    for (let i = 0; i < MAX_STEPS; i += 1) {
      const ctrl = match.state.controlled;
      match.step(STEP, ctrl ? match.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
      if (match.state.phase === 'goal') break;
    }
    autopilot(match, Math.floor(0.9 / STEP));
    return { match, screen: SCREEN_PLAY };
  }
  if (name === 'buildup') {
    // Play until the home side threads a pass upfield, then freeze mid-flight
    // with the receiver running to meet it.
    for (let i = 0; i < MAX_STEPS; i += 1) {
      const ctrl = match.state.controlled;
      match.step(STEP, ctrl ? match.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
      const ball = match.state.ball;
      const upfield = ball.x > 700;
      const settled = match.state.clock > 20; // not the kick-off pass
      if (ball.owner === null && ball.passTarget && ball.lastTouch === 0 && upfield && settled) break;
    }
    autopilot(match, Math.floor(0.35 / STEP));
    return { match, screen: SCREEN_PLAY };
  }
  if (name === 'shot') {
    // Play until the home side takes a hard shot on goal, then freeze
    // mid-flight: the ball rising off its shadow on a gold-orange streak,
    // the keeper diving across. The shot is already inside shooting range,
    // so only a few steps pass before the freeze and the ball is still live.
    for (let i = 0; i < MAX_STEPS; i += 1) {
      const ctrl = match.state.controlled;
      match.step(STEP, ctrl ? match.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
      const ball = match.state.ball;
      const attackingRight = match.state.attackRight[0];
      const inThird = attackingRight ? ball.x > 780 : ball.x < 500;
      const rising = ball.owner === null && ball.shotBy === 0 && ball.z > 6 && inThird;
      if (match.state.phase === 'play' && rising) {
        for (let k = 0; k < 10; k += 1) {
          const c2 = match.state.controlled;
          match.step(STEP, c2 ? match.autopilotIntent(c2) : { dx: 0, dy: 0 });
          if (match.state.phase !== 'play' || match.state.ball.owner !== null) break;
        }
        return { match, screen: SCREEN_PLAY };
      }
    }
    // No shot came in a whole match: fall back to the buildup frame rather
    // than handing back an empty shot.
    return stageShot('buildup', seed);
  }
  if (name === 'fulltime') {
    // Play the whole match out to the full-time whistle.
    for (let i = 0; i < MAX_STEPS; i += 1) {
      const ctrl = match.state.controlled;
      match.step(STEP, ctrl ? match.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
      if (match.state.phase === 'fulltime') break;
      if (match.state.phase === 'penalties') break; // a draw in a cup tie only
    }
    return { match, screen: SCREEN_OVER };
  }
  // cover: open play in the attacking third, both teams spread out.
  // Skate through the first minute, then wait for the home side to carry
  // the ball upfield; if that never comes, the minute-one frame still stands.
  autopilot(match, Math.floor(60 / STEP));
  for (let i = 0; i < Math.floor(90 / STEP); i += 1) {
    const ctrl = match.state.controlled;
    match.step(STEP, ctrl ? match.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
    const ball = match.state.ball;
    const inThird = ball.x > 780 && ball.y > 240 && ball.y < 480;
    if (match.state.phase === 'play' && ball.owner && ball.owner.team === 0 && inThird) break;
  }
  for (let i = 0; i < 600 && match.state.phase !== 'play'; i += 1) {
    const ctrl = match.state.controlled;
    match.step(STEP, ctrl ? match.autopilotIntent(ctrl) : { dx: 0, dy: 0 });
  }
  return { match, screen: SCREEN_PLAY };
}
