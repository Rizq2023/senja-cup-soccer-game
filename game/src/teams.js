// Squads and formations: eight invented clubs, five invented players each.
// No real club names, no real players — every name was made up for this game.
import { CLUBS, FORMATIONS, FORMATION_IDS, NAME_POOL, PITCH } from './config.js';
import { pick, shuffle } from './random.js';

const ROLES = ['GK', 'DF', 'DF', 'MF', 'FW'];

/** Build a 5-player squad for a club: names, shirt numbers, small skill gaps. */
export function makeSquad(clubIndex, random) {
  const club = CLUBS[clubIndex];
  const firsts = shuffle(random, NAME_POOL.first);
  const lasts = shuffle(random, NAME_POOL.last);
  const numbers = shuffle(random, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  return ROLES.map((role, i) => ({
    role,
    name: `${firsts[i]} ${lasts[i]}`,
    number: numbers[i],
    // Keepers are slower but steadier; forwards are quicker, defenders tougher.
    speed: role === 'GK' ? 0.78 : role === 'FW' ? 1.08 : role === 'MF' ? 1.02 : 0.98,
    skill: 0.85 + random() * 0.3,
    club: clubIndex,
  }));
}

/**
 * Base spots for a formation, as fractions of the pitch, for a team attacking
 * to the right. The caller mirrors them for a team attacking left. The spot
 * keys are role slots; a formation with two DFs uses DF and DF2.
 */
export function formationSpots(formationId) {
  const formation = FORMATIONS[formationId] || FORMATIONS['2-1-1'];
  return formation.spots;
}

/** Where a squad member stands at kick-off, given the formation and side. */
export function kickoffSpot(playerIndex, formationId, attackingRight) {
  const spots = formationSpots(formationId);
  const keys = Object.keys(spots);
  const key = keys[Math.min(playerIndex, keys.length - 1)];
  const [fx, fy] = spots[key];
  const x = attackingRight ? fx : 1 - fx;
  return {
    x: PITCH.x + x * PITCH.w,
    y: PITCH.y + fy * PITCH.h,
  };
}

export { CLUBS, FORMATION_IDS };
