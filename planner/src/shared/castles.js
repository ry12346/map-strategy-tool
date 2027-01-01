// What a castle holds and what it gives to the clan that owns it, by level. Only numbers seen in the game (castles.json).
import spec from '../../castles.json' with { type: 'json' };
import { GATE_PLUS } from './zones.js';

export const CASTLE_ROWS = spec.levels, MEMBER_GOAL = spec.memberGoal;

/**
 * The numbers of a castle. A gate that goes up when it is taken keeps the rewards of its own level; what defends it is that of the
 * new level, and `before` then holds the defence until it is taken (empty when it has not been seen).
 */
export function castleFacts(place) {
  const row = level => CASTLE_ROWS.find(r => r.kind === place.kind && r.level === level), own = row(place.level), plus = place.kind === 'gate' && GATE_PLUS.get(place.name);
  if (!plus) return own;
  const defence = ({ durability, troops, guard }) => ({ durability, troops, guard });
  return { ...own, ...defence(row(place.level + plus)), level: place.level + plus, before: defence(own) };
}

/** What all castles of one side give together. `castles`: {place id: side}. */
export function castleTotals(castles, places, side = 'own') {
  const sum = { cities: 0, gates: 0, resource: 0, treasury: 0, members: 0, hegemony: 0 };
  for (const p of places) {
    if (castles?.[p.id] !== side) continue;
    sum[p.kind === 'gate' ? 'gates' : 'cities']++;
    const r = castleFacts(p);
    for (const k of ['resource', 'treasury', 'members', 'hegemony']) sum[k] += r[k] ?? 0;
  }
  return sum;
}

/** How many more castles of one level it takes to gain this many members; only levels of which that many are left on the map. */
export const castlesFor = (members, castles, places, side = 'own') => CASTLE_ROWS.filter(r => r.kind === 'city').map(r => ({ level: r.level, count: Math.ceil(members / r.members) }))
  .filter(c => places.filter(p => p.kind === 'city' && p.level === c.level && castles?.[p.id] !== side).length >= c.count);

/** Hours until the treasury holds `goal`; 0 when it already does, null when it never will. */
export const hoursTo = (goal, funds, income) => funds >= goal ? 0 : income > 0 ? (goal - funds) / income : null;
