// "From a picture": a screenshot of the game becomes facilities on the map. Everything happens in the browser; the
// picture is never stored or sent.
import { gameFrame, toMap, toPicture } from '../shared/camera.js';
import { readPicture } from '../shared/detect.js';
import { FACILITIES, FACILITY, FACTIONS, FACTION, footprint } from '../shared/facilities.js';
import { inMap, parseCoordinate } from '../shared/map.js';
import { inWar } from '../shared/zones.js';
import { h, icon, pickFile, toast } from './dom.js';

// what the colours of the game mean, and the side each becomes; the player's own green goes with the clan's blue
const TINTS = { blue: { name: '青・緑（自分の一門）', f: 'own' }, teal: { name: 'エメラルド（味方）', f: 'ally' }, red: { name: '赤（敵）', f: 'enemy' }, yellow: { name: '黄色（捕虜の敵）', f: 'enemy' } };
const groupOf = tint => tint === 'green' ? 'blue' : tint;
const MAX_SIDE = 4096;
const NAMES = [...FACILITIES.map(f => [f.name, f.id]), ['主城', 'honjo']].sort((a, b) => b[0].length - a[0].length); // 鉄砲櫓 before 櫓
/** The facility named in front of or behind a coordinate, as in 「稽古場 930,1507」 or 「本山営所 925,1474」. */
const kindIn = text => NAMES.find(([name]) => text.normalize('NFKC').includes(name))?.[1] ?? null;

/** Resolves with the facilities to place, [{t, x, y, f}], or null. */
export function openPhoto({ file = null, places, editor, terrain }) {
  return new Promise(resolve => {
    const canvas = h('canvas', { class: 'photo-map', 'aria-label': '読み込んだ画像' }), side = h('div', { class: 'photo-side' }), coord = h('div', { class: 'photo-coord', hidden: true });
    const el = h('dialog', { class: 'photo', 'aria-label': '画像からまとめて配置' },
      h('div', { class: 'dialog-head' }, h('h2', {}, '画像からまとめて配置'), h('button', { type: 'button', class: 'icon-btn', 'aria-label': '閉じる', onclick: () => close(null) }, icon('close'))),
      h('div', { class: 'photo-body' }, h('div', { class: 'photo-stage' }, canvas, coord), side));
    const ctx = canvas.getContext('2d');
    const s = { image: null, bitmap: null, frame: null, view: { x: 0, y: 0, k: 1 }, points: [], camera: null, problem: '', agree: null, sure: false, found: [], ground: null, off: new Set(), tool: 'move', add: 'honjo', faction: 'own', factions: Object.fromEntries(Object.entries(TINTS).map(([k, t]) => [k, t.f])), box: null, busy: false, next: 1 };
    let result = null, width = 0, height = 0;
    const close = value => { result = value; el.close(); };
    const factionOf = o => o.tint ? s.factions[o.tint] : o.f;
    const done = () => s.points.filter(p => p.at), shown = () => s.found.filter(o => !s.off.has(o.t));

    // ---- picture ----
    async function load(blob) {
      if (!blob) return;
      if (!/^image\//.test(blob.type)) return toast('画像のファイルを選んでください', 'bad');
      try {
        const bitmap = await createImageBitmap(blob), k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height)), c = document.createElement('canvas');
        c.width = Math.round(bitmap.width * k);
        c.height = Math.round(bitmap.height * k);
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(bitmap, 0, 0, c.width, c.height);
        bitmap.close();
        const image = g.getImageData(0, 0, c.width, c.height);
        Object.assign(s, { bitmap: c, image, frame: gameFrame(image), points: [], camera: null, found: [], ground: null, problem: '', off: new Set(), tool: 'move', next: 1 });
      } catch { return toast('この画像は読み込めません', 'bad'); }
      resize();
      fit();
      render();
    }
    function fit() {
      const k = Math.min(width / s.image.width, height / s.image.height);
      s.view = { k, x: (width - s.image.width * k) / 2, y: (height - s.image.height * k) / 2 };
    }
    const toImage = p => ({ u: (p.x - s.view.x) / s.view.k, v: (p.y - s.view.y) / s.view.k });
    const cellAt = p => { const { u, v } = toImage(p), g = s.camera && toMap(s.camera, u, v), c = g && [Math.floor(g.x), Math.floor(g.y)]; return c && inMap(...c) ? c : null; };

    // ---- known spots ----
    function addPoint({ u, v }) {
      if (u < 0 || v < 0 || u > s.image.width || v > s.image.height) return;
      s.points = s.points.filter(p => p.at); // a spot without a place was only a try
      s.points.push({ id: s.next++, u, v, text: '', at: null });
      render();
      side.querySelector('.spot:last-child input')?.focus();
    }
    function setPlace(p, text) {
      const c = parseCoordinate(text), name = text.normalize('NFKC').trim(), hits = name ? places.filter(q => q.name === name) : [], hit = hits[0] ?? (name ? places.find(q => q.name.includes(name)) : null);
      p.text = text;
      p.bad = '';
      p.at = null;
      p.item = c && inMap(...c) && kindIn(text) ? { t: kindIn(text), x: c[0], y: c[1] } : null;
      if (c && inMap(...c)) { const r = p.item ? footprint(FACILITY.get(p.item.t), ...c) : { x0: c[0], y0: c[1], x1: c[0], y1: c[1] }; p.at = { x: (r.x0 + r.x1 + 1) / 2, y: (r.y0 + r.y1 + 1) / 2 }; }
      else if (!c && hit) { p.at = { x: (hit.xmin + hit.xmax + 1) / 2, y: (hit.ymin + hit.ymax + 1) / 2 }; p.text = hit.name; } else if (name) p.bad = c ? 'マップの外の座標です' : '見つかりません。座標は「1000,1500」か「稽古場 930,1507」の形で入れてください';
      read();
    }
    const none = new Map(), fits = (kind, x, y) => { const r = editor.check(kind, x, y, none); return r.ok && !r.warnings.length && (kind === 'fence' || kind === 'yagura' || !inWar(x, y)); };
    function read() {
      const known = done().map(p => ({ ...p.at, u: p.u, v: p.v }));
      s.camera = null;
      s.ground = null;
      s.problem = '';
      for (const q of s.points) q.miss = 0;
      s.found = s.found.filter(o => o.hand);
      if (!known.length) return render();
      s.busy = true;
      render();
      setTimeout(() => {
        const r = readPicture(s.image, known, s.frame, fits), hand = s.found;
        s.busy = false;
        Object.assign(s, { camera: r.camera, problem: r.problem, agree: r.agree, sure: r.sure });
        if (!r.camera) return render();
        done().forEach((p, i) => { p.miss = r.miss[i]; });
        const seen = r.found.map(o => ({ t: o.kind, x: o.x, y: o.y, tint: groupOf(o.tint) }));
        const named = done().filter(p => p.item && editor.check(p.item.t, p.item.x, p.item.y, none).ok).map(p => ({ ...p.item, ...(tint => tint ? { tint } : { f: s.faction })(seen.find(o => overlap(o, p.item))?.tint) })); // what the person says stands there counts more than the picture
        const told = [...hand, ...named.filter((o, i) => ![...hand, ...named.slice(0, i)].some(q => overlap(o, q)))];
        s.found = [...told, ...seen.filter(o => !told.some(q => overlap(o, q)))];
        s.ground = groundPaths();
        render();
      }, 30);
    }
    const overlap = (a, b) => { const p = footprint(FACILITY.get(a.t), a.x, a.y), q = footprint(FACILITY.get(b.t), b.x, b.y); return p.x0 <= q.x1 && q.x0 <= p.x1 && p.y0 <= q.y1 && q.y0 <= p.y1; };
    const corners = r => [[r.x0, r.y0], [r.x1 + 1, r.y0], [r.x1 + 1, r.y1 + 1], [r.x0, r.y1 + 1]].map(([x, y]) => toPicture(s.camera, x, y));
    /** Roads, rivers and castles of the map, laid over the picture so that the person can see whether it fits. */
    function groundPaths() {
      const road = new Path2D(), water = new Path2D(), city = new Path2D(), f = s.frame, reach = 90, [mx, my] = [Math.round(s.camera.x0), Math.round(s.camera.y0)];
      const add = (path, r) => { const c = corners(r); if (c.some(p => p.depth < 2) || !c.some(p => p.u > f.left && p.v > f.top && p.u < f.left + f.width && p.v < f.top + f.height)) return; c.forEach((p, i) => i ? path.lineTo(p.u, p.v) : path.moveTo(p.u, p.v)); path.closePath(); };
      for (let y = my - reach; y <= my + reach; y++) for (let x = mx - reach; x <= mx + reach; x++) {
        const id = terrain.at(x, y)?.id;
        if (id === 'road' || id === 'river' || id === 'tributary') add(id === 'road' ? road : water, { x0: x, y0: y, x1: x, y1: y });
      }
      for (const p of places) if (Math.abs(p.cx - mx) < reach && Math.abs(p.cy - my) < reach) add(city, { x0: p.xmin, y0: p.ymin, x1: p.xmax, y1: p.ymax });
      return { road, water, city };
    }

    // ---- drawing ----
    function resize() {
      const r = canvas.parentElement.getBoundingClientRect(), dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const first = !width;
      Object.assign(canvas, { width: Math.max(1, Math.round(r.width * dpr)), height: Math.max(1, Math.round(r.height * dpr)) });
      width = r.width;
      height = r.height;
      if (first && s.image) fit();
      draw();
    }
    let pending = false;
    const request = () => { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; draw(); }); } };
    function draw() {
      const dpr = canvas.width / (width || 1), { x, y, k } = s.view, px = 1 / k;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#0b1016';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (!s.image) return;
      ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);
      ctx.imageSmoothingEnabled = k < 2.5;
      ctx.drawImage(s.bitmap, 0, 0);
      if (s.ground) {
        ctx.lineWidth = 1 * px;
        for (const [path, fill, stroke] of [[s.ground.road, 'rgba(255,214,90,.30)', 'rgba(255,214,90,.8)'], [s.ground.water, 'rgba(70,190,255,.16)', 'rgba(70,190,255,.0)'], [s.ground.city, 'rgba(255,255,255,.08)', '#fff']]) { ctx.fillStyle = fill; ctx.fill(path); ctx.strokeStyle = stroke; ctx.stroke(path); }
      }
      if (s.camera) for (const o of shown()) {
        const spec = FACILITY.get(o.t), c = corners(footprint(spec, o.x, o.y)), color = FACTION.get(factionOf(o)).color;
        if (c.some(p => p.depth < 1)) continue;
        ctx.beginPath();
        c.forEach((p, i) => i ? ctx.lineTo(p.u, p.v) : ctx.moveTo(p.u, p.v));
        ctx.closePath();
        ctx.fillStyle = `${color}40`;
        ctx.fill();
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#0b1016';
        ctx.lineWidth = 3.4 * px;
        ctx.stroke();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5 * px;
        ctx.stroke();
        const size = Math.min(18 * px, Math.hypot(c[0].u - c[2].u, c[0].v - c[2].v) * 0.42);
        if (size * k < 8) continue;
        ctx.font = `800 ${size}px system-ui,sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = '#0b1016';
        ctx.lineWidth = 3 * px;
        const u = (c[0].u + c[2].u) / 2, v = (c[0].v + c[2].v) / 2;
        ctx.strokeText(spec.glyph, u, v);
        ctx.fillStyle = '#fff';
        ctx.fillText(spec.glyph, u, v);
      }
      s.points.forEach((p, i) => {
        ctx.beginPath();
        ctx.arc(p.u, p.v, 11 * px, 0, 7);
        ctx.fillStyle = p.at ? '#ffe14d' : '#fff';
        ctx.fill();
        ctx.strokeStyle = '#111820';
        ctx.lineWidth = 2 * px;
        ctx.stroke();
        ctx.fillStyle = '#111820';
        ctx.font = `800 ${13 * px}px system-ui,sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(i + 1, p.u, p.v);
      });
      if (s.box) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.strokeStyle = '#ff5b50';
        ctx.fillStyle = 'rgba(255,91,80,.2)';
        ctx.lineWidth = 1.5;
        const b = s.box;
        ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      }
    }

    // ---- side: what to do now ----
    const p = (...t) => h('p', { class: 'note' }, t), choose = async () => load(await pickFile('image/*'));
    const factionSelect = (value, label, set) => h('select', { class: 'field small-select', 'aria-label': label, onchange: e => { set(e.target.value); render(); } }, FACTIONS.map(f => h('option', { value: f.id, selected: f.id === value }, f.name)));
    function render() {
      request();
      canvas.dataset.tool = !s.camera || s.busy ? 'spot' : s.tool;
      const focus = side.contains(document.activeElement) ? document.activeElement.id : '';
      side.replaceChildren(...(!s.image ? intro() : [spots(), s.busy ? p('画像を読み取っています…') : s.camera || s.problem ? review() : null].filter(Boolean)));
      if (focus) side.querySelector(`#${CSS.escape(focus)}`)?.focus();
    }
    const intro = () => [h('section', {}, h('h3', {}, 'ゲームの画面を用意する'),
      p('ゲームのスクリーンショットから、本城や幕舎をまとめて配置します。画面を切り取らず、そのまま使ってください。'),
      p('地図を引いて、建物が赤・青・エメラルドなどの色で塗られて見える画面だと、自動で見つけます。近づいた画面では、手で押して置けます。'),
      p('引き具合は、いちばん近づいた画面から数えて、ホイール15回ほどで幕舎・稽古場・馬防柵・櫓まで、20〜25回で主城を広く読み取れます。スマホの画面なら、主城が見える範囲でいちばん引いても、小さな建物まで読み取れます。26回からは主城が消えるので使えません。'),
      p('座標がわかる場所（城・関所・自分の本城など）が1か所、写っている必要があります。'),
      h('button', { type: 'button', class: 'btn primary', id: 'photo-pick', onclick: choose }, icon('photo'), '画像を選ぶ'),
      p('画像をここへドラッグするか、Ctrl+V で貼り付けることもできます。画像はこの端末の中だけで使い、どこにも送りません。'))];
    const missNote = o => {
      if (!s.camera || s.busy || s.problem === 'spots' || !o.at || o.miss < (s.sure ? 1.6 : 0.9)) return null;
      return s.sure ? h('p', { class: 'note' }, `約${Math.round(o.miss)}マスずれていたので、建物と地形に合わせて直しました。`) : h('p', { class: 'note bad' }, `画像と約${Math.round(o.miss)}マスずれています。押した場所と座標を確かめてください。`);
    };
    const PROBLEMS = {
      more: '建物が少なくて、1か所だけでは位置が決まりません。もう1か所教えてください。',
      far: '引きすぎていて、主城が写っていません。いちばん近づいた画面から、ホイール25回までの画面を使ってください。',
      spots: '教えてもらった座標と画像が合いません。押した場所と座標を確かめるか、もう1か所教えてください。',
      apart: '場所どうしの間隔が、画像と合いません。どれかの座標か、押した場所が違っています。直すか、もう1か所教えてください。',
      ground: '川や山に重なる建物が多すぎます。座標か押した場所が違うようです。黄色の線が道に重なっているか確かめてください。'
    };
    function spots() {
      const first = !done().length, more = s.problem && s.problem !== 'far';
      return h('section', {}, h('h3', {}, '1. 場所を教える'),
        p(first ? '座標のわかる場所を1か所、画像の中で押してください。旗や名前の札ではなく、建物の真ん中を押します。' : more ? '画像を押して、もう1か所教えてください。離れた場所ほど正確です。' : '画像を押すと、場所を足せます。'),
        h('datalist', { id: 'photo-places' }, places.map(q => h('option', { value: q.name }))),
        h('div', { class: 'spots' }, s.points.map((o, i) => h('div', { class: 'spot' }, h('b', {}, i + 1),
          h('div', {}, h('input', { type: 'text', class: 'field', id: `spot-${o.id}`, list: 'photo-places', autocomplete: 'off', value: o.text, placeholder: '稽古場 930,1507 か 城の名前', 'aria-label': `${i + 1}番の座標か城の名前`, onchange: e => setPlace(o, e.target.value), onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.target.blur(); } } }),
            o.bad ? h('p', { class: 'note bad' }, o.bad) : missNote(o)),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `${i + 1}番を消す`, onclick: () => { s.points = s.points.filter(q => q !== o); read(); } }, icon('close'))))),
        h('button', { type: 'button', class: 'btn', onclick: choose }, '別の画像にする'));
    }
    function review() {
      const list = shown(), n = list.length, count = (key, v) => s.found.filter(o => o[key] === v).length, tool = (id, label) => h('button', { type: 'button', 'aria-pressed': String(s.tool === id), 'data-photo-tool': id, onclick: () => { s.tool = id; render(); } }, label);
      const checks = list.map(o => editor.check(o.t, o.x, o.y)).filter(r => r.ok), fresh = checks.length, odd = checks.filter(r => r.warnings.length).length;
      const problem = s.problem && h('p', { class: 'note bad', id: 'photo-problem' }, PROBLEMS[s.problem]), blocked = !!s.problem && s.problem !== 'ground';
      if (!s.camera) return h('section', {}, h('h3', {}, '2. 確かめて直す'), problem);
      return h('section', {}, h('h3', {}, '2. 確かめて直す'),
        problem || p(s.sure ? '建物の並びと、川や山の位置が合いました。' : s.agree === null ? '黄色の線が道に、青い帯が川に重なっているか確かめてください。ずれていたら、場所を教え直してください。' : '建物の並びと合いました。黄色の線が道に重なっているか確かめてください。ずれていたら、もう1か所教えてください。'),
        s.found.length ? h('div', { class: 'photo-kinds', role: 'group', 'aria-label': '置く種類' }, FACILITIES.filter(f => count('t', f.id)).map(f => h('label', {}, h('input', { type: 'checkbox', checked: !s.off.has(f.id), 'data-kind': f.id, onchange: e => { s.off[e.target.checked ? 'delete' : 'add'](f.id); render(); } }), `${f.name} ${count('t', f.id)}`))) : null,
        s.found.length ? p('置かない種類は、チェックを外します。陣城は本城と読み取ります。鉄砲櫓・軍楽陣・物見櫓・仲介所は読み取らないので、「足す」で置いてください。') : !s.problem ? p('建物を自動では見つけられませんでした。「足す」で、画像を押して置けます。') : null,
        Object.entries(TINTS).filter(([k]) => count('tint', k)).map(([k, t]) => h('label', { class: 'row' }, h('span', {}, `${t.name} ${count('tint', k)}`), factionSelect(s.factions[k], t.name, v => { s.factions[k] = v; }))),
        h('div', { class: 'segmented', role: 'group', 'aria-label': '画像の操作' }, tool('move', '動かす'), tool('add', '足す'), tool('erase', '消す')),
        s.tool === 'add' ? h('div', { class: 'row' }, h('select', { class: 'field small-select', 'aria-label': '足す設備', onchange: e => { s.add = e.target.value; } }, FACILITIES.map(f => h('option', { value: f.id, selected: f.id === s.add }, f.name))), factionSelect(s.faction, '足す設備の勢力', v => { s.faction = v; })) : null,
        p({ move: 'ドラッグで動かし、ホイールか2本指で拡大します。', add: '画像のマスを押すと、選んだ設備を足します。', erase: '押すと1つ、ドラッグで囲むとまとめて消します。' }[s.tool]),
        h('button', { type: 'button', class: 'btn primary', id: 'photo-place', disabled: !fresh || blocked, onclick: () => close(shown().map(o => ({ t: o.t, x: o.x, y: o.y, f: factionOf(o) }))) }, fresh ? `${fresh}個を今の場面に置く` : '置けるものがありません'),
        odd ? p(`${odd}個は、マップでは置けない地面（川・山など）にかかっています。画像のとおりに置きます。`) : null,
        n > fresh ? p(`${n - fresh}個は、今の場面の設備や城と重なるため置きません。`) : null);
    }

    // ---- pointer ----
    const pointers = new Map();
    let g = null;
    const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const zoom = (k, at) => { const v = s.view, next = Math.max(0.1, Math.min(12, v.k * k)), q = next / v.k; s.view = { k: next, x: at.x - (at.x - v.x) * q, y: at.y - (at.y - v.y) * q }; request(); };
    const hit = at => { const c = cellAt(at); return c && shown().find(o => { const r = footprint(FACILITY.get(o.t), o.x, o.y); return c[0] >= r.x0 && c[0] <= r.x1 && c[1] >= r.y0 && c[1] <= r.y1; }); };
    canvas.addEventListener('pointerdown', e => {
      if (!s.image || s.busy || pointers.size > 1) return;
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      const at = local(e), i = toImage(at);
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; s.box = null; g = { mode: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; return; }
      const spot = e.button === 0 && s.points.find(q => Math.hypot(q.u - i.u, q.v - i.v) * s.view.k < 14);
      g = { mode: spot ? 'spot' : e.button === 0 && s.camera && s.tool === 'erase' ? 'erase' : 'pan', spot, start: at, last: at, moved: false, button: e.button };
    });
    canvas.addEventListener('pointermove', e => {
      const at = local(e);
      if (!pointers.has(e.pointerId)) { const c = s.image && cellAt(at); coord.hidden = !c; if (c) coord.textContent = c.join(); return; }
      pointers.set(e.pointerId, at);
      if (g?.mode === 'pinch') { const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, x = (a.x + b.x) / 2, y = (a.y + b.y) / 2; s.view.x += x - g.x; s.view.y += y - g.y; zoom(d / g.d, { x, y }); Object.assign(g, { d, x, y }); return; }
      if (!g || (!g.moved && Math.hypot(at.x - g.start.x, at.y - g.start.y) < (e.pointerType === 'mouse' ? 4 : 9))) return;
      g.moved = true;
      if (g.mode === 'pan') { s.view.x += at.x - g.last.x; s.view.y += at.y - g.last.y; }
      if (g.mode === 'spot') Object.assign(g.spot, toImage(at));
      if (g.mode === 'erase') s.box = { x0: Math.min(g.start.x, at.x), y0: Math.min(g.start.y, at.y), x1: Math.max(g.start.x, at.x), y1: Math.max(g.start.y, at.y) };
      g.last = at;
      request();
    });
    const up = e => {
      if (!pointers.delete(e.pointerId) || !g) return;
      const was = g, at = local(e), box = s.box;
      g = null;
      s.box = null;
      if (was.mode === 'pinch' || e.type === 'pointercancel') return request();
      if (was.mode === 'spot') return was.moved && was.spot.at ? read() : (side.querySelector(`#spot-${was.spot.id}`)?.focus(), request());
      if (box) { s.found = s.found.filter(o => { if (s.off.has(o.t)) return true; const c = corners(footprint(FACILITY.get(o.t), o.x, o.y)), x = (c[0].u + c[2].u) / 2 * s.view.k + s.view.x, y = (c[0].v + c[2].v) / 2 * s.view.k + s.view.y; return x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1; }); return render(); }
      if (was.moved || was.button !== 0) return request();
      if (!s.camera || s.tool === 'move') return addPoint(toImage(at));
      const old = hit(at);
      if (s.tool === 'erase') { s.found = s.found.filter(o => o !== old); return render(); }
      s.off.delete(s.add);
      const c = cellAt(at), item = c && { t: s.add, x: c[0], y: c[1], f: s.faction, hand: true };
      if (!item) return;
      const check = editor.check(item.t, item.x, item.y, new Map());
      if (!check.ok) return toast(`置けません: ${check.errors[0]}`, 'bad');
      if (s.found.some(o => overlap(o, item))) return toast('ほかの建物と重なります。先に「消す」で消してください', 'bad');
      s.found = [...s.found, item];
      render();
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', () => { coord.hidden = true; });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('wheel', e => { e.preventDefault(); if (s.image) zoom(Math.exp(-Math.max(-240, Math.min(240, e.deltaY * (e.deltaMode === 1 ? 30 : 1))) * 0.0018), local(e)); }, { passive: false });
    el.addEventListener('dragover', e => e.preventDefault());
    el.addEventListener('drop', e => { e.preventDefault(); load(e.dataTransfer.files[0]); });
    el.addEventListener('paste', e => { const f = imageIn(e.clipboardData); if (f) { e.preventDefault(); load(f); } });
    el.addEventListener('cancel', e => { if (s.points.length) e.preventDefault(); }); // Esc must not throw the work away
    el.addEventListener('close', () => { watch.disconnect(); el.remove(); resolve(result); });
    const watch = new ResizeObserver(resize);

    document.body.append(el);
    el.showModal();
    watch.observe(canvas.parentElement);
    resize();
    render();
    if (file) load(file);
    if (__TEST__) window.__photo = { s, toPicture: (x, y) => toPicture(s.camera, x, y) };
  });
}
export const imageIn = data => [...(data?.files ?? [])].find(f => /^image\//.test(f.type)) ?? null;
