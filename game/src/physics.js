// The ball: rolling friction, height (z) with gravity for rising shots, wall
// bounces, and goal detection through the mouth under the crossbar. The ball
// never leaves play except through a goal mouth — arcade rules, so the match
// keeps flowing and a screenshot always shows a live ball.
import { BALL, GOAL, PITCH } from './config.js';

export function createBall() {
  return {
    x: PITCH.x + PITCH.w / 2,
    y: PITCH.y + PITCH.h / 2,
    z: 0,
    vx: 0, vy: 0, vz: 0,
    owner: null, // the player dribbling it, or null while it is loose
    lastTouch: null, // team index of the last player who touched it
    passTarget: null, // the teammate a pass is aimed at, or null
    shotBy: null, // team index when the loose ball is a shot on goal
    kickFrom: null, // where the last kick started, for the no-retrap window
    noTrap: null, // the kicker, who cannot re-trap until the ball travels
    trail: [], // recent positions, for the motion streak when it flies
  };
}

export function ballSpeed(ball) {
  return Math.hypot(ball.vx, ball.vy);
}

/** Put the ball at a player's feet, dribbling just ahead of them. */
export function attachBall(ball, player) {
  ball.owner = player;
  ball.passTarget = null;
  ball.shotBy = null;
  ball.noTrap = null;
  ball.kickFrom = null;
  ball.vx = 0; ball.vy = 0; ball.vz = 0; ball.z = 0;
  ball.x = player.x + player.facing.x * 17;
  ball.y = player.y + player.facing.y * 17;
}

/**
 * Kick the ball from (x, y) toward (tx, ty) at `speed`, rising with `rise`
 * (initial upward velocity; 0 keeps it on the ground).
 */
export function kickBall(ball, x, y, tx, ty, speed, rise) {
  const dx = tx - x;
  const dy = ty - y;
  const len = Math.hypot(dx, dy) || 1;
  ball.owner = null;
  ball.kickFrom = { x, y };
  ball.noTrap = null;
  ball.x = x;
  ball.y = y;
  ball.vx = (dx / len) * speed;
  ball.vy = (dy / len) * speed;
  ball.vz = rise || 0;
  ball.trail.length = 0;
}

/**
 * Advance the ball one step. Returns 'goal-home' | 'goal-away' when it
 * crosses a goal line inside the mouth under the crossbar, else ''.
 */
export function stepBall(ball, dt) {
  if (ball.owner) {
    attachBall(ball, ball.owner);
    return '';
  }
  ball.trail.push({ x: ball.x, y: ball.y });
  if (ball.trail.length > 7) ball.trail.shift();

  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.z += ball.vz * dt;
  if (ball.z > 0) ball.vz -= BALL.gravity * dt;
  if (ball.z <= 0) {
    ball.z = 0;
    if (ball.vz < 0) ball.vz = 0;
  }
  const damp = Math.pow(BALL.friction, dt);
  ball.vx *= damp;
  ball.vy *= damp;
  if (Math.abs(ball.vx) < 4) ball.vx = 0;
  if (Math.abs(ball.vy) < 4) ball.vy = 0;

  const left = PITCH.x;
  const right = PITCH.x + PITCH.w;
  const top = PITCH.y;
  const bottom = PITCH.y + PITCH.h;
  const midY = PITCH.y + PITCH.h / 2;
  const inMouth = Math.abs(ball.y - midY) < GOAL.halfWidth;

  // Goal mouths: crossing the line inside the mouth, under the bar, is a goal.
  // The side is reported, not the team: the teams swap ends at half time,
  // so the caller maps the side to the team attacking that way.
  if (ball.x - BALL.radius < left && inMouth && ball.z < GOAL.crossbar) return 'goal-left';
  if (ball.x + BALL.radius > right && inMouth && ball.z < GOAL.crossbar) return 'goal-right';
  // Over the bar: the net stops it and drops it back into play.
  if ((ball.x - BALL.radius < left || ball.x + BALL.radius > right) && inMouth && ball.z >= GOAL.crossbar) {
    ball.x = ball.x < left + PITCH.w / 2 ? left + BALL.radius : right - BALL.radius;
    ball.vx *= -0.25;
  }
  // Everywhere else the ball bounces off the boards and stays in play.
  if (ball.x - BALL.radius < left) { ball.x = left + BALL.radius; ball.vx = Math.abs(ball.vx) * 0.55; }
  if (ball.x + BALL.radius > right) { ball.x = right - BALL.radius; ball.vx = -Math.abs(ball.vx) * 0.55; }
  if (ball.y - BALL.radius < top) { ball.y = top + BALL.radius; ball.vy = Math.abs(ball.vy) * 0.55; }
  if (ball.y + BALL.radius > bottom) { ball.y = bottom - BALL.radius; ball.vy = -Math.abs(ball.vy) * 0.55; }
  return '';
}
