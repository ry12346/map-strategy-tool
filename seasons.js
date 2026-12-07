'use strict';

// Season registry and loader. The active season is chosen by ?season=, then by the last season used
// on this device, then PK2. Switching season reloads the page so no route result can cross seasons.
(() => {
  const ASSET_VERSION = 'v13';
  const LINEAR = { m00:1.2761893137143974, m01:-1.1086900344981845, m10:0.6801900753291124, m11:0.5251276563399424, im00:0.368696339593132, im01:0.7784201660829038, im10:-0.47756690772933746, im11:0.8960227535412332 };
  const seasons = {
    pk2: {
      id: 'pk2', label: 'PK2', title: '真戦 PK2マップ',
      dataScript: 'pk2_embedded_data.js', dataGlobal: 'PK2_EMBEDDED', stateKey: 'pk2-mobile-state',
      mapImage: 'map.png', zoneImage: 'resource_zones.png',
      width: 2000, height: 3250, displayWidth: 2595, displayHeight: 2134,
      transform: { ...LINEAR, tx:1815.506342488914, ty:-559.1567323436 },
      resourceZoneGateIds: [126,127,128,129,131,132,133,136,137,138,139,142,143]
    },
    pk3: {
      id: 'pk3', label: 'PK3', title: '真戦 PK3マップ',
      dataScript: 'pk3_embedded_data.js', dataGlobal: 'PK3_EMBEDDED', stateKey: 'pk3-mobile-state',
      mapImage: 'pk3_map.png', zoneImage: null,
      width: 2000, height: 3250, displayWidth: 2623, displayHeight: 1687,
      transform: { ...LINEAR, tx:1836, ty:-633 },
      resourceZoneGateIds: []
    }
  };
  const SEASON_KEY = 'pk-season';
  const has = key => Object.prototype.hasOwnProperty.call(seasons, key);
  const params = new URLSearchParams(location.search);
  let id = String(params.get('season') || '').toLowerCase();
  if (!has(id)) { try { id = localStorage.getItem(SEASON_KEY) || ''; } catch { id = ''; } }
  if (!has(id)) id = 'pk2';
  try { localStorage.setItem(SEASON_KEY, id); } catch {}

  window.PK_SEASONS = seasons;
  window.PK_ACTIVE_SEASON = seasons[id];
  window.PK_SWITCH_SEASON = next => {
    if (!has(next) || next === id) return;
    try { localStorage.setItem(SEASON_KEY, next); } catch {}
    const url = new URL(location.href);
    url.searchParams.set('season', next);
    location.replace(url.toString());
  };
  document.title = seasons[id].title;
  for (const src of [seasons[id].dataScript, 'app.js']) {
    const script = document.createElement('script');
    script.src = `${src}?v=${ASSET_VERSION}`;
    script.async = false;
    document.body.appendChild(script);
  }
})();
