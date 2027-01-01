// What a castle holds and what it gives to the clan that owns it, by level. Only numbers seen in the game (castles.json).
import spec from '../../castles.json' with { type: 'json' };
import { GATE_PLUS } from './zones.js';

export const CASTLE_ROWS = spec.levels, MEMBER_GOAL = spec.memberGoal;

/** The row for a castle once it is taken, or null when that level has not been seen in the game. */
export function castleFacts(place) {
  if (place.kind === 'city') return CASTLE_ROWS.find(r => r.kind === 'city' && r.level === place.level) ?? null;
  const plus = GATE_PLUS.get(place.name); // gates were only seen after they went up
  return plus ? CASTLE_ROWS.find(r => r.kind === 'gate' && r.from === place.level && r.level === place.level + plus) ?? null : null;
}

/** What all castles of one side give together. `castles`: {place id: side}. `unknown`: owned, but their numbers are not known. */
export function castleTotals(castles, places, side = 'own') {
  const sum = { cities: 0, gates: 0, resource: 0, treasury: 0, members: 0, hegemony: 0, unknown: [] };
  for (const p of places) {
    if (castles?.[p.id] !== side) continue;
    sum[p.kind === 'gate' ? 'gates' : 'cities']++;
    const r = castleFacts(p);
    if (!r) { sum.unknown.push(p); continue; }
    for (const k of ['resource', 'treasury', 'members', 'hegemony']) sum[k] += r[k] ?? 0;
  }
  return sum;
}

/** How many more castles of one level it takes to gain this many members; only levels of which that many are left on the map. */
export const castlesFor = (members, castles, places, side = 'own') => CASTLE_ROWS.filter(r => r.kind === 'city').map(r => ({ level: r.level, count: Math.ceil(members / r.members) }))
  .filter(c => places.filter(p => p.kind === 'city' && p.level === c.level && castles?.[p.id] !== side).length >= c.count);

/** Hours until the treasury holds `goal`; 0 when it already does, null when it never will. */
export const hoursTo = (goal, funds, income) => funds >= goal ? 0 : income > 0 ? (goal - funds) / income : null;
