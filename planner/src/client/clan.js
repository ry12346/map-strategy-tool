// "Castles and the clan": what the castles of one's own side give in this scene, and how far it is to 150 members or to the
// money for a technology.
import { CASTLE_ROWS, MEMBER_GOAL, castleFacts, castleTotals, castlesFor, hoursTo } from '../shared/castles.js';
import { FACTION } from '../shared/facilities.js';
import { LIMITS } from '../shared/plan.js';
import { ask, dialog, h, toast } from './dom.js';

const num = n => n.toLocaleString('ja-JP'), MAN = 10000;
const man = n => n % MAN || !n ? num(n) : `${num(n / MAN)}万`;
const placeKind = p => p.kind === 'gate' ? '関所' : '城';
export const sumText = t => `城${t.cities}・関所${t.gates}`;
const duration = hours => {
  const m = Math.ceil(hours * 60), d = Math.floor(m / 1440), hh = Math.floor(m % 1440 / 60);
  return d ? `約${d}日${hh ? `${hh}時間` : ''}` : hh ? `約${hh}時間${m % 60 ? `${m % 60}分` : ''}` : `約${m}分`;
};

/** The numbers of one castle as [name, value], for the panel. */
export function factLines(row) {
  return [['種類', row.type], ['耐久度', num(row.durability)], ['駐城部隊', `${num(row.troops[0])}×${row.troops[1]}`], ['城防衛軍', `${num(row.guard[0])}×${row.guard[1]}`],
    row.hegemony ? ['覇業枠', `+${row.hegemony}`] : null, ['資源', `+${num(row.resource)}/時間`], ['一門蔵入金', `+${num(row.treasury)}/時間`], ['メンバー上限', `+${row.members}`]].filter(Boolean);
}
/** Member limit of a scene: {total, left} or null while the part that does not come from castles is unknown. */
export function memberState(clan, sum) {
  if (clan?.members === undefined) return null;
  const total = clan.members + sum.members;
  return { total, left: Math.max(0, MEMBER_GOAL - total) };
}

export function openClan({ editor, places, goTo }) {
  const ro = editor.readonly, live = [], totals = (s = editor.scene) => castleTotals(s.castles, places), clan = () => editor.doc.clan ?? {};
  const update = () => { for (const f of live) f(); };
  const text = (get, tag = 'p', cls = 'note') => { const el = h(tag, { class: cls }); live.push(() => { const t = get(); el.textContent = t ?? ''; el.hidden = !t; }); return el; };
  /** A number of the clan; `unit` is what one typed step stands for. */
  function field(key, label, unit, after) {
    const shown = () => clan()[key] === undefined ? '' : String(clan()[key] / unit);
    const el = h('input', { type: 'number', class: 'field small', id: `clan-${key}`, min: 0, step: 'any', inputmode: 'decimal', placeholder: '未入力', disabled: ro, onchange: () => {
      const t = el.value.trim(), n = t === '' ? null : Math.round(Number(t) * unit);
      if (el.validity.badInput || (n !== null && !(n >= 0 && n <= LIMITS.clan))) { toast('0以上の数字を入れてください', 'bad'); el.value = shown(); } else editor.setClan(key, n);
      update();
    } });
    live.push(() => { if (document.activeElement !== el) el.value = shown(); });
    return h('label', { class: 'row', for: el.id }, h('span', {}, label), h('span', { class: 'unit' }, el, after));
  }
  async function fromGame() {
    const sum = totals(), t = await ask({ title: 'ゲームの上限から計算', label: `ゲームに出ている、今の一門メンバーの上限（この場面の城の分は+${sum.members}）`, max: 4, ok: '計算' });
    if (t === null) return;
    const n = Number(t.normalize('NFKC'));
    if (!t || !Number.isInteger(n) || n < sum.members) return toast(`${sum.members}以上の整数を入れてください。城の選び方も確かめてください`, 'bad');
    editor.setClan('members', n - sum.members);
    update();
  }

  // ---- members ----
  const bar = h('i'), members = h('section', {}, h('h3', {}, '一門メンバーの上限'),
    text(() => { const m = memberState(clan(), totals()); return m ? `${m.total} / ${MEMBER_GOAL}` : `城の分 +${totals().members}`; }, 'p', 'big'), h('div', { class: 'meter', 'aria-hidden': 'true' }, bar),
    text(() => {
      const m = memberState(clan(), totals());
      if (!m) return `城以外の分を入れると、${MEMBER_GOAL}まであと何人かがわかります。`;
      if (!m.left) return `${MEMBER_GOAL}に届いています。`;
      const ways = castlesFor(m.left, editor.scene.castles, places);
      return `あと${m.left}人。${ways.length ? `同じレベルの城だけで増やすなら、${ways.map(c => `Lv.${c.level}をあと${c.count}城`).join('、')}です。` : ''}`;
    }),
    h('dl', {}, h('dt', {}, '城の分'), text(() => `+${totals().members}`, 'dd', '')), field('members', '城以外の分', 1, '人'),
    ro ? null : h('button', { type: 'button', class: 'btn', id: 'clan-from-game', onclick: fromGame }, 'ゲームの今の上限から計算'));
  live.push(() => { const m = memberState(clan(), totals()); bar.style.setProperty('width', `${m ? Math.min(100, m.total / MEMBER_GOAL * 100) : 0}%`); });

  // ---- money ----
  const income = s => totals(s).treasury + (clan().treasury ?? 0);
  const money = h('section', {}, h('h3', {}, '一門蔵入金'), text(() => `+${num(income())}/時間`, 'p', 'big'),
    text(() => {
      const { funds, goal } = clan();
      if (goal === undefined) return '今ある額と必要な額を入れると、たまるまでの時間がわかります。';
      const t = hoursTo(goal, funds ?? 0, income());
      return t === null ? '収入がないので、たまりません。' : t ? `${man(goal)}まで、あと${duration(t)}です。` : `${man(goal)}に足りています。`;
    }),
    h('dl', {}, h('dt', {}, '城の分'), text(() => `+${num(totals().treasury)}/時間`, 'dd', '')), field('treasury', '城以外の分', 1, '/時間'), field('funds', '今ある額', MAN, '万'), field('goal', '必要な額', MAN, '万'),
    h('p', { class: 'note' }, '例: 軍勢技術「難攻不落」の研究は98万です。'));

  // ---- every scene ----
  const table = (head, rows, label) => h('div', { class: 'table', role: 'region', 'aria-label': label, tabindex: 0 }, h('table', {}, h('thead', {}, h('tr', {}, head.map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows)));
  const sceneBox = h('section', { class: 'full' });
  live.push(() => sceneBox.replaceChildren(h('h3', {}, '場面ごとの合計（自軍）'), table(['場面', '城・関所', '資源', '一門蔵入金', 'メンバー上限'], editor.doc.scenes.map(s => {
    const t = totals(s), m = memberState(clan(), t);
    return h('tr', { class: s === editor.scene ? 'now' : '' }, h('th', { scope: 'row' }, s.name), h('td', {}, sumText(t)), h('td', {}, `+${num(t.resource)}/時間`), h('td', {}, `+${num(income(s))}/時間`), h('td', {}, m ? `${m.total}（あと${m.left}）` : `+${t.members}`));
  }), '場面ごとの合計')));

  // ---- list of castles ----
  const search = h('input', { type: 'search', class: 'field', id: 'castle-search', placeholder: '城・関所の名前', 'aria-label': '城・関所の名前で絞り込む', oninput: () => fill() });
  const option = (v, t) => h('option', { value: v }, t), pick = (id, label, options) => h('select', { class: 'field', id, 'aria-label': label, onchange: () => fill() }, options);
  const provinces = [...new Set(places.flatMap(p => p.province.split('|')))], province = pick('castle-province', '地方', [option('', 'すべての地方'), ...provinces.map(p => option(p, p))]);
  const level = pick('castle-level', 'レベル', [option('', 'すべてのレベル'), ...[...new Set(places.map(p => p.level))].sort((a, b) => b - a).map(l => option(l, `Lv.${l}`))]);
  const only = h('input', { type: 'checkbox', id: 'castle-only', onchange: () => fill() }), list = h('div', { class: 'castle-list' }), unknown = text(() => {
    const u = totals().unknown;
    return u.length ? `数字が未確認のため、合計に入っていない所: ${u.map(p => p.name).join('、')}` : '';
  }, 'p', 'note bad');
  function fill() {
    const word = search.value.normalize('NFKC').trim(), owned = editor.scene.castles ?? {};
    const hit = places.filter(p => p.name.includes(word) && (!province.value || p.province.split('|').includes(province.value)) && (!level.value || p.level === Number(level.value)) && (!only.checked || owned[p.id] === 'own'));
    list.replaceChildren(...(hit.length ? hit.map(p => {
      const r = castleFacts(p), side = owned[p.id];
      return h('div', { class: 'castle-row' }, h('label', {}, h('input', { type: 'checkbox', checked: side === 'own', disabled: ro, 'data-castle': p.id, onchange: e => { editor.setCastles([p.id], e.target.checked ? 'own' : null); update(); } }),
        h('span', {}, h('b', {}, p.name), h('small', {}, `${placeKind(p)} Lv.${p.level}${p.taken ? `→${p.taken}` : ''}　${p.province.replace('|', '・')}${side && side !== 'own' ? `　${FACTION.get(side).name}` : ''}`), h('small', {}, r ? `資源+${num(r.resource)}　蔵入金+${r.treasury}　上限+${r.members}` : '数字は未確認'))),
        h('button', { type: 'button', class: 'btn small', onclick: () => { close(null); goTo(p); } }, '地図'));
    }) : [h('p', { class: 'note' }, '当てはまる城がありません。')]));
  }

  // ---- by level ----
  const levels = ['city', 'gate'].flatMap(kind => [...new Set(places.filter(p => p.kind === kind).map(p => p.level))].sort((a, b) => a - b).map(l => {
    const r = CASTLE_ROWS.find(q => q.kind === kind && (q.from ?? q.level) === l), name = `${kind === 'gate' ? '関所' : '城'} Lv.${l}${r?.from ? `→${r.level}` : ''}`;
    return h('tr', {}, h('th', { scope: 'row' }, name), r ? [num(r.durability), `${num(r.troops[0])}×${r.troops[1]}`, `${num(r.guard[0])}×${r.guard[1]}`, `+${num(r.resource)}`, `+${r.treasury}`, `+${r.members}`].map(t => h('td', {}, t)) : h('td', { colspan: 6, class: 'dim' }, '未確認'));
  }));

  let close = () => {};
  fill();
  update();
  return dialog({
    title: `城と一門の計算（${editor.scene.name}）`, wide: true, buttons: [{ id: 'ok', label: '閉じる', kind: 'primary' }], onOpen: (el, c) => { close = c; el.classList.add('clan'); },
    body: [h('div', { class: 'clan-cards' }, members, money, sceneBox),
      h('h3', {}, '自軍の城・関所'), h('p', { class: 'note' }, ro ? 'この場面で、作者が自軍とした城です。' : 'この場面で一門が持っている（取る予定の）城に、チェックを入れます。'), unknown, h('div', { class: 'castle-filter' }, search, province, level, h('label', { class: 'check-line' }, only, '自軍だけ')), list,
      h('h3', {}, 'レベルごとの数字'), table(['', '耐久度', '駐城部隊', '城防衛軍', '資源/時間', '蔵入金/時間', 'メンバー上限'], levels, 'レベルごとの数字'),
      h('p', { class: 'note' }, 'ゲームの画面で確かめた数字です。「→8」は、占領でレベルが上がった後の数字です。耐久度は、軍勢技術「難攻不落」で10%増えます。')]
  });
}
