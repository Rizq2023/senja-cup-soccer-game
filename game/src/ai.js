// The AI: a small state machine per player. Keepers guard their line and dive
// on shots; the nearest defender presses the carrier; teammates hold their
// formation shape, shifted toward the ball, and make runs; the carrier
// dribbles, passes when pressed and shoots in range. Difficulty scales speed,
// error and reaction time.
import { AI, GOAL, PITCH } from './config.js';

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

/** The goal a team attacks: right side when attackingRight, else left. */
export function attackGoal(teamAttackingRight) {
  return teamAttackingRight
    ? { x: PITCH.x + PITCH.w, y: PITCH.y + PITCH.h / 2 }
    : { x: PITCH.x, y: PITCH.y + PITCH.h / 2 };
}

export function ownGoal(teamAttackingRight) {
  return teamAttackingRight
    ? { x: PITCH.x, y: PITCH.y + PITCH.h / 2 }
    : { x: PITCH.x + PITCH.w, y: PITCH.y + PITCH.h / 2 };
}

/** Nearest player of `team` to a point. */
export function nearestTo(team, x, y) {
  let best = null;
  let bestD = Infinity;
  for (const p of team) {
    const d = dist(p.x, p.y, x, y);
    if (d < bestD) { bestD = d; best = p; }
  }
  return { player: best, dist: bestD };
}

/** The best pass target: forward progress plus openness, minus distance. */
function choosePass(player, teammates, opponents, attackRight, rnd) {
  let best = null;
  let bestScore = -Infinity;
  for (const mate of teammates) {
    if (mate === player) continue;
    const forward = attackRight ? mate.x - player.x : player.x - mate.x;
    const d = dist(player.x, player.y, mate.x, mate.y);
    if (d < 40 || d > 520) continue;
    let nearestOpp = Infinity;
    for (const opp of opponents) nearestOpp = Math.min(nearestOpp, dist(mate.x, mate.y, opp.x, opp.y));
    const score = forward * 0.9 + Math.min(nearestOpp, 200) * 0.8 - d * 0.35 + rnd() * 40;
    if (score > bestScore) { bestScore = score; best = mate; }
  }
  return best;
}

/**
 * One AI decision for `player`. `s` is the match state the planner reads:
 * ball, teams (arrays per side), the player's team index, attackRight, the
 * difficulty row, the seeded random and the reaction clock. Returns an intent
 * {dx, dy, sprint, pass, passTo, shoot, power}.
 */
export function planPlayer(player, s) {
  const intent = { dx: 0, dy: 0, sprint: false, pass: false, passTo: null, shoot: false, power: 0.7 };
  const ball = s.ball;
  const myTeam = s.teams[player.team];
  const oppTeam = s.teams[1 - player.team];
  const goal = attackGoal(s.attackRight[player.team]);
  const myGoal = ownGoal(s.attackRight[player.team]);
  const diff = s.difficulty;
  const toGoal = dist(player.x, player.y, goal.x, goal.y);

  function moveToward(x, y, sprint) {
    const dx = x - player.x;
    const dy = y - player.y;
    const len = Math.hypot(dx, dy);
    if (len < 6) return;
    intent.dx = dx / len;
    intent.dy = dy / len;
    intent.sprint = !!sprint && len > 90;
  }

  // ---- Goalkeeper: hold the line between ball and goal, dive on shots. ----
  if (player.role === 'GK') {
    const shotIncoming = ball.shotBy === 1 - player.team && ball.owner === null;
    if (shotIncoming) {
      // Dive across toward where the ball will cross the line. The dive
      // is a guess: a little noise, so a well-placed shot beats the keeper.
      const t = Math.abs(ball.vx) > 20 ? (myGoal.x - ball.x) / ball.vx : 0;
      const crossY = ball.y + ball.vy * Math.max(0, t) + (s.rnd() - 0.5) * 56;
      moveToward(myGoal.x + (s.attackRight[player.team] ? -14 : 14), crossY, true);
      return intent;
    }
    const gx = myGoal.x + (s.attackRight[player.team] ? 26 : -26);
    const gy = myGoal.y + (ball.y - myGoal.y) * 0.32;
    moveToward(gx, gy, false);
    return intent;
  }

  const carrier = ball.owner;
  const loose = carrier === null;
  const myBall = carrier && carrier.team === player.team;

  // ---- I have the ball: dribble upfield, pass when pressed, shoot in range. ----
  if (carrier === player) {
    const presser = nearestTo(oppTeam, player.x, player.y);
    const pressed = presser.dist < 95;
    // Angle to the goal measured from the attack direction: straight ahead
    // is 0 whether the team attacks left or right.
    const attackDir = s.attackRight[player.team] ? 1 : -1;
    const gdx = goal.x - player.x;
    const gdy = goal.y - player.y;
    const gLen = Math.hypot(gdx, gdy) || 1;
    const cosAngle = Math.max(-1, Math.min(1, (gdx * attackDir) / gLen));
    const angle = Math.acos(cosAngle);
    // Chances below are per second; s.dt scales them to this step.
    if (toGoal < AI.shootRange && angle < 1.1 && s.rnd() < AI.shootChance * s.dt * diff.error) {
      intent.shoot = true;
      intent.power = 0.6 + 0.35 * s.rnd();
      return intent;
    }
    if (pressed && s.rnd() < AI.passChance * s.dt) {
      const target = choosePass(player, myTeam, oppTeam, s.attackRight[player.team], s.rnd);
      if (target) { intent.pass = true; intent.passTo = target; return intent; }
    }
    // Dribble toward goal, steering around the nearest opponent.
    let tx = goal.x;
    let ty = goal.y + (player.y < goal.y ? -70 : 70) * (s.rnd() - 0.3);
    if (presser.dist < 70) {
      const away = Math.atan2(player.y - presser.player.y, player.x - presser.player.x);
      tx = player.x + Math.cos(away) * 120;
      ty = player.y + Math.sin(away) * 120;
    }
    moveToward(tx, ty, false);
    return intent;
  }

  // ---- A pass is coming to me: run to meet it, don't wait for it. ----
  if (loose && ball.passTarget === player) {
    moveToward(ball.x, ball.y, true);
    return intent;
  }

  // ---- Loose ball: the nearest outfield player chases it. ----
  if (loose) {
    const chase = nearestTo(myTeam.filter((p) => p.role !== 'GK'), ball.x, ball.y);
    if (chase.player === player) {
      moveToward(ball.x, ball.y, true);
      return intent;
    }
  }

  // ---- Off the ball: press, mark, or hold shape. ----
  if (!myBall && carrier) {
    const press = nearestTo(myTeam.filter((p) => p.role !== 'GK'), carrier.x, carrier.y);
    if (press.player === player && press.dist < AI.pressRadius) {
      moveToward(carrier.x, carrier.y, true);
      return intent;
    }
    // Second defender: goal-side of the carrier, between carrier and my goal.
    const gx = (carrier.x + myGoal.x) / 2;
    const gy = (carrier.y + myGoal.y) / 2;
    moveToward(gx, gy, false);
    return intent;
  }

  // ---- My team has the ball: hold formation shape, shifted toward the ball. ----
  const spot = player.spot;
  const shiftX = (ball.x - (PITCH.x + PITCH.w / 2)) * 0.22;
  const shiftY = (ball.y - (PITCH.y + PITCH.h / 2)) * 0.18;
  let sx = spot.x + shiftX;
  let sy = spot.y + shiftY;
  // Forwards push up when we attack; defenders drop when we lose the ball.
  if (player.role === 'FW' && myBall) sx += s.attackRight[player.team] ? 60 : -60;
  if (player.role === 'DF' && !myBall) sx += s.attackRight[player.team] ? -40 : 40;
  moveToward(
    Math.min(PITCH.x + PITCH.w - 20, Math.max(PITCH.x + 20, sx)),
    Math.min(PITCH.y + PITCH.h - 20, Math.max(PITCH.y + 20, sy)),
    false,
  );
  return intent;
}
