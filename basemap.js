/*
 * basemap.js
 *
 * Optional background maps and place search.
 *
 * Both are online services run by others. A background map downloads map
 * pictures (tiles) of the area being viewed, and a place search sends the
 * words typed. Either tells that service where someone is looking, so both are
 * off until the user turns them on, and the page says so. Latitude and
 * longitude entry and the offline page keep working without them.
 *
 * Providers:
 *   OpenStreetMap  tiles and search (Nominatim), free, no key. Light use only,
 *                  with credit, as their usage policies ask.
 *   VWorld         the Korean Ministry of Land, Infrastructure and Transport's
 *                  map service. Street and satellite tiles and place search,
 *                  free with a key that is tied to the website's address.
 *
 * Tiles are in Web Mercator. The simulator's map is a local flat frame a few
 * kilometres across, so each tile is placed by its corner coordinates. Over a
 * 256 pixel tile the difference between the two projections is far below a
 * pixel.
 *
 * No dependencies. Loads as a plain <script> (window.Basemap) or with
 * require() in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Basemap = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PROVIDERS = {
    osm: {
      label: 'OpenStreetMap',
      service: 'OpenStreetMap',
      tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      maxZoom: 19,
      credit: '© OpenStreetMap contributors',
      creditLink: 'https://www.openstreetmap.org/copyright',
    },
    vworld: {
      label: 'VWorld street map',
      service: 'VWorld',
      tiles: 'https://api.vworld.kr/req/wmts/1.0.0/{key}/Base/{z}/{y}/{x}.png',
      maxZoom: 19,
      needsKey: true,
      credit: 'VWorld, Ministry of Land, Infrastructure and Transport',
      creditLink: 'https://www.vworld.kr/',
    },
    vworldSat: {
      label: 'VWorld satellite',
      service: 'VWorld',
      tiles: 'https://api.vworld.kr/req/wmts/1.0.0/{key}/Satellite/{z}/{y}/{x}.jpeg',
      maxZoom: 19,
      needsKey: true,
      credit: 'VWorld, Ministry of Land, Infrastructure and Transport',
      creditLink: 'https://www.vworld.kr/',
    },
  };

  // ---------------------------------------------------------------------------
  // Tiles
  // ---------------------------------------------------------------------------

  const EARTH_CIRCUMFERENCE = 40075016.686; // metres at the equator, Web Mercator

  function tileX(lon, z) {
    return ((lon + 180) / 360) * 2 ** z;
  }
  function tileY(lat, z) {
    const r = (lat * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
  }
  function tileLon(x, z) {
    return (x / 2 ** z) * 360 - 180;
  }
  function tileLat(y, z) {
    const n = Math.PI * (1 - (2 * y) / 2 ** z);
    return (Math.atan(Math.sinh(n)) * 180) / Math.PI;
  }

  // Zoom level whose tiles are about as sharp as the screen: one tile pixel
  // per screen pixel at the map's latitude.
  function chooseZoom(lat, metresPerPixel, maxZoom = 19) {
    const z = Math.log2((EARTH_CIRCUMFERENCE * Math.cos((lat * Math.PI) / 180)) / (256 * metresPerPixel));
    return Math.max(0, Math.min(maxZoom, Math.ceil(z - 0.25)));
  }

  // Tiles covering the map. `frame` comes from Terrain.makeFrame (local metres
  // from the bottom left corner, `size` across). Positions are in CSS pixels
  // of a square `cssSize` wide, top left origin, ready for absolutely placed
  // images. `pixelRatio` asks for sharper tiles on high density screens.
  // `window` is the part of the frame on screen, in metres from its south-west
  // corner: { x0, y0, size }. It defaults to the whole frame. Zooming in gives
  // a smaller window, which earns a sharper tile zoom for the same screen size.
  function tilesFor(provider, frame, cssSize, { pixelRatio = 1, key = '', maxTiles = 64, window: win } = {}) {
    const p = typeof provider === 'string' ? PROVIDERS[provider] : provider;
    if (!p) throw new Error('Unknown map provider');
    if (p.needsKey && !key) return { tiles: [], zoom: NaN, missingKey: true };
    const w = win && win.size > 0 ? win : { x0: 0, y0: 0, size: frame.size };
    const sw = frame.toLatLon(w.x0, w.y0);
    const ne = frame.toLatLon(w.x0 + w.size, w.y0 + w.size);
    // The sharpest zoom for the screen, stepped down while it would need too
    // many tiles (large windows on high density screens). The tiles are then
    // drawn a little larger, which costs some sharpness, not the map.
    let z = chooseZoom(frame.centerLat, w.size / (cssSize * pixelRatio), p.maxZoom);
    let x0;
    let x1;
    let y0;
    let y1;
    for (;;) {
      x0 = Math.floor(tileX(sw.lon, z));
      x1 = Math.floor(tileX(ne.lon, z));
      y0 = Math.floor(tileY(ne.lat, z));
      y1 = Math.floor(tileY(sw.lat, z));
      if ((x1 - x0 + 1) * (y1 - y0 + 1) <= maxTiles || z === 0) break;
      z--;
    }
    const n = 2 ** z;
    const tiles = [];
    const toCss = (lat, lon) => {
      const q = frame.toLocal(lat, lon);
      return { left: ((q.x - w.x0) / w.size) * cssSize, top: (1 - (q.y - w.y0) / w.size) * cssSize };
    };
    for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++) {
      for (let x = x0; x <= x1; x++) {
        const wx = ((x % n) + n) % n;
        const a = toCss(tileLat(y, z), tileLon(x, z));
        const b = toCss(tileLat(y + 1, z), tileLon(x + 1, z));
        tiles.push({
          url: p.tiles.replace('{z}', z).replace('{x}', wx).replace('{y}', y).replace('{key}', encodeURIComponent(key)),
          left: a.left,
          top: a.top,
          width: b.left - a.left,
          height: b.top - a.top,
        });
      }
    }
    return { tiles, zoom: z };
  }

  // ---------------------------------------------------------------------------
  // Place search
  // ---------------------------------------------------------------------------

  // Search is run only when the user presses Search, never as they type, as
  // the OpenStreetMap search policy asks (at most one request a second).
  async function searchPlaces(provider, query, { key = '', fetchImpl = fetch, lang = 'ko,en' } = {}) {
    const q = String(query || '').trim();
    if (!q) return [];
    if (provider === 'osm') {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=${encodeURIComponent(lang)}&q=${encodeURIComponent(q)}`;
      const r = await fetchImpl(url, { headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error(`OpenStreetMap search answered ${r.status}.`);
      const list = await r.json();
      return list.map((it) => ({ name: it.display_name, lat: Number(it.lat), lon: Number(it.lon) })).filter((it) => Number.isFinite(it.lat) && Number.isFinite(it.lon));
    }
    if (provider === 'vworld' || provider === 'vworldSat') {
      if (!key) throw new Error('VWorld search needs a VWorld key.');
      const results = [];
      // Places first, then addresses (road names), as VWorld separates them.
      for (const type of ['place', 'address']) {
        const extra = type === 'address' ? '&category=road' : '';
        const url = `https://api.vworld.kr/req/search?service=search&request=search&version=2.0&crs=EPSG:4326&size=6&page=1&format=json&errorformat=json&type=${type}${extra}&query=${encodeURIComponent(q)}&key=${encodeURIComponent(key)}`;
        const j = await jsonp(url);
        const items = (j && j.response && j.response.result && j.response.result.items) || [];
        for (const it of items) {
          const lon = Number(it.point && it.point.x);
          const lat = Number(it.point && it.point.y);
          const name = it.title || (it.address && (it.address.road || it.address.parcel)) || '';
          if (Number.isFinite(lat) && Number.isFinite(lon)) results.push({ name: it.address && it.title ? `${it.title}, ${it.address.road || it.address.parcel || ''}` : name, lat, lon });
        }
        if (results.length) break;
      }
      return rankResults(results, q);
    }
    throw new Error('Unknown search provider');
  }

  // VWorld lists shops that carry a landmark's name ("강릉역 옹막") before the
  // landmark itself. Put exact name matches first, then names that start with
  // the query, keep VWorld's order otherwise, and drop repeats of one place.
  function rankResults(results, query) {
    const q = query.replace(/\s+/g, '');
    const title = (r) => r.name.split(',')[0].replace(/\s+/g, '');
    const rank = (r) => (title(r) === q ? 0 : title(r).startsWith(q) ? 1 : 2);
    const seen = new Set();
    return results
      .map((r, i) => ({ r, i }))
      .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
      .map((x) => x.r)
      .filter((r) => {
        const k = `${title(r)}|${r.lat.toFixed(4)}|${r.lon.toFixed(4)}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
  }

  // VWorld's search does not allow calls from other sites (no CORS) but
  // answers JSONP. Browser only.
  let jsonpCount = 0;
  function jsonp(url, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const name = `__basemapJsonp${Date.now()}_${jsonpCount++}`;
      const s = document.createElement('script');
      const done = (fn, v) => {
        clearTimeout(timer);
        delete window[name];
        s.remove();
        fn(v);
      };
      const timer = setTimeout(() => done(reject, new Error('The search did not answer.')), timeoutMs);
      window[name] = (data) => done(resolve, data);
      s.onerror = () => done(reject, new Error('The search could not be reached.'));
      s.src = `${url}&callback=${name}`;
      document.head.appendChild(s);
    });
  }

  return { PROVIDERS, chooseZoom, tilesFor, searchPlaces, rankResults, tileX, tileY, tileLat, tileLon };
});
