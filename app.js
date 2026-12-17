/* MAPAA: mapa de fotos aéreas que segue o GPS.
 * Uma única animação por quadro controla centro, zoom, rotação e o marcador,
 * para tudo andar suave e sem brigar entre si. */
(() => {
  'use strict';

  // ---------- Configuração ----------
  const ORTO_TILES =
    'https://geocg.campogrande.ms.gov.br/geoserver/gwc/service/wmts/rest/' +
    'sefaz:ortofotos//EPSG:900913/EPSG:900913:{z}/{y}/{x}?format=image/jpeg';

  // Distâncias da barra (de cima pra baixo: mais perto -> mais longe)
  const LEVELS = [
    { name: 'Rua', zoom: 20.2 },
    { name: 'Trecho', zoom: 18 },
    { name: 'Bairro', zoom: 15.4 },
  ];
  const START = { lng: -54.5459, lat: -20.4728 }; // Maria Aparecida Pedrossian
  const ZOOM_MS = 1100;             // duração da troca de distância
  const POS_TAU = 0.35;             // suavização da posição (s)
  const BEARING_TAU = 1.0;          // suavização da rotação (s)
  const MIN_SPEED_FOR_HEADING = 1.5; // m/s: abaixo disso usa o deslocamento
  const MIN_STEP_M = 12;            // metros andados para recalcular direção
  const COURSE_OFFSET = 0.28;       // no modo direção, você fica mais embaixo na tela

  const params = new URLSearchParams(location.search);
  const DPR = window.devicePixelRatio || 1;
  const SHARP = DPR >= 1.5;
  // 1 pixel da foto ≈ 1 pixel da tela: 256 em tela comum, 128 em 2x, 64 em 3x
  const TILE_CSS = DPR >= 2.5 ? 64 : DPR >= 1.5 ? 128 : 256;
  const DEMO = params.has('demo');

  // ---------- Estado ----------
  const state = {
    level: Number(localStorage.getItem('mapaa.level') ?? 1),
    courseUp: localStorage.getItem('mapaa.courseUp') === '1',
    following: true,
    fix: null,          // último ponto do GPS
    prevFix: null,
    anchor: null,       // ponto de referência para calcular direção andando
    course: 0,          // direção do movimento (graus, 0 = norte)
    shown: { lng: START.lng, lat: START.lat }, // posição suavizada desenhada
    bearing: 0,
    offset: 0,
    zoom: null,
    zoomAnim: null,
  };
  if (!(state.level in LEVELS)) state.level = 1;
  state.zoom = LEVELS[state.level].zoom;

  // ---------- Mapa ----------
  const map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: {
        orto: {
          type: 'raster',
          tiles: [ORTO_TILES],
          // Em tela de alta densidade, declarar 128 faz o mapa pedir fotos um nível
          // mais detalhado (o celular mostra cada pixel da foto em ~1 pixel da tela).
          tileSize: TILE_CSS,
          minzoom: 10,
          maxzoom: 21,
          attribution: 'Fotos: Prefeitura de Campo Grande (GeoCG)',
        },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#1b2027' } },
        { id: 'orto', type: 'raster', source: 'orto', paint: { 'raster-fade-duration': 150 } },
      ],
    },
    center: [START.lng, START.lat],
    zoom: state.zoom,
    maxZoom: 21.5,
    minZoom: 11,
    pitchWithRotate: false,
    dragRotate: false,
    touchPitch: false,
    attributionControl: { compact: true },
    fadeDuration: 150,
  });
  map.touchZoomRotate.disableRotation();

  // Marcador: seta que aponta para onde você está indo + círculo de precisão
  const meEl = document.createElement('div');
  meEl.className = 'me';
  meEl.innerHTML =
    '<div class="acc"></div>' +
    '<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="13" fill="#fff"/>' +
    '<path d="M22 11 L30 30 L22 26 L14 30 Z" fill="#4da3ff"/></svg>';
  const accEl = meEl.querySelector('.acc');
  const marker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map' })
    .setLngLat([START.lng, START.lat])
    .addTo(map);

  // ---------- UI ----------
  const $ = (s) => document.querySelector(s);
  const levelBtns = [...document.querySelectorAll('#levels button')];
  const levelLabel = $('#level-label');
  const compass = $('#compass');
  const compassSvg = compass.querySelector('svg');
  const recenterBtn = $('#recenter');
  const toast = $('#toast');
  const gpsEl = $('#gps');
  function setGps(cls, text) { gpsEl.className = cls; gpsEl.textContent = text; }
  let labelTimer = 0;

  function showToast(text, ms = 0) {
    toast.textContent = text;
    toast.hidden = !text;
    if (ms) setTimeout(() => { if (toast.textContent === text) toast.hidden = true; }, ms);
  }

  function setLevel(i, animate = true) {
    state.level = i;
    localStorage.setItem('mapaa.level', String(i));
    levelBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.level) === i));
    levelLabel.textContent = LEVELS[i].name;
    levelLabel.style.top = levelBtns[i].offsetTop + levelBtns[i].offsetHeight / 2 + 'px';
    levelLabel.classList.add('show');
    clearTimeout(labelTimer);
    labelTimer = setTimeout(() => levelLabel.classList.remove('show'), 1200);
    const to = LEVELS[i].zoom;
    const from = state.following ? state.zoom : map.getZoom();
    state.zoomAnim = animate ? { from, to, t0: performance.now() } : null;
    if (!animate) state.zoom = to;
    if (!state.following) recenter();
  }
  levelBtns.forEach((b) => b.addEventListener('click', () => setLevel(Number(b.dataset.level))));

  // Arrastar o dedo pela barra também troca a distância
  $('#levels').addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    const el = document.elementFromPoint(t.clientX, t.clientY)?.closest('#levels button');
    if (el && Number(el.dataset.level) !== state.level) setLevel(Number(el.dataset.level));
    e.preventDefault();
  }, { passive: false });

  function setCourseUp(on) {
    state.courseUp = on;
    localStorage.setItem('mapaa.courseUp', on ? '1' : '0');
    compass.classList.toggle('course', on);
  }
  compass.addEventListener('click', () => {
    setCourseUp(!state.courseUp);
    if (!state.following) recenter();
  });

  function recenter() {
    state.following = true;
    recenterBtn.hidden = true;
    state.bearing = map.getBearing();
    state.zoom = map.getZoom();
    state.zoomAnim = { from: state.zoom, to: LEVELS[state.level].zoom, t0: performance.now() };
    // volta deslizando a partir de onde o mapa está
    const c = map.getCenter();
    state.camFrom = { lng: c.lng, lat: c.lat, t0: performance.now() };
  }
  recenterBtn.addEventListener('click', recenter);

  // Mexeu no mapa com o dedo: para de seguir até tocar no botão
  const stopFollow = (e) => {
    if (!e.originalEvent || !state.following) return;
    state.following = false;
    state.zoomAnim = null;
    recenterBtn.hidden = false;
  };
  map.on('dragstart', stopFollow);
  map.on('zoomstart', stopFollow);

  // ---------- Geometria ----------
  const R = 6371008.8;
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  function distance(a, b) {
    const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function bearingBetween(a, b) {
    const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
    const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
      Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
    return (deg(Math.atan2(y, x)) + 360) % 360;
  }
  function move(p, bearingDeg, meters) {
    const d = meters / R, br = rad(bearingDeg), la = rad(p.lat), lo = rad(p.lng);
    const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(br));
    const lo2 = lo + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
    return { lat: deg(la2), lng: deg(lo2) };
  }
  const angleDiff = (a, b) => ((b - a + 540) % 360) - 180;
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

  // ---------- GPS ----------
  // Filtro de Kalman simples (em graus, com variância em m²): junta os pontos
  // ponderando pela precisão de cada um, para o marcador não pular pro vizinho.
  const KF_Q = 3; // m²/s: quanto a posição pode mudar sozinha por segundo
  const kf = { lat: 0, lng: 0, v: -1, t: 0 };
  function kalman(lat, lng, acc, t) {
    acc = Math.max(acc, 3);
    if (kf.v < 0) { Object.assign(kf, { lat, lng, v: acc * acc, t }); return; }
    const dt = Math.max(0, (t - kf.t) / 1000);
    kf.t = t;
    kf.v += dt * KF_Q * Math.max(1, (state.speed || 0) ** 2);
    const K = kf.v / (kf.v + acc * acc);
    kf.lat += K * (lat - kf.lat);
    kf.lng += K * (lng - kf.lng);
    kf.v *= 1 - K;
  }

  // ---------- Imóveis: segura a posição dentro do lote ----------
  // Lotes da prefeitura (camada sefaz:imoveis_areas), buscados em volta de você.
  // Regra: se o sinal ficou a maior parte dos últimos segundos dentro de um imóvel,
  // a posição fica presa nele. Sinal caindo no vizinho ou no fundo é puxado de volta;
  // sair pra rua é sempre permitido. Só muda pro outro imóvel depois de 2 minutos
  // se o sinal estiver vindo principalmente de lá.
  const LOT_URL = 'https://geocg.campogrande.ms.gov.br/geoserver/ows?service=WFS&version=2.0.0' +
    '&request=GetFeature&typeNames=sefaz:imoveis_areas&outputFormat=application/json' +
    '&srsName=EPSG:3857&propertyName=codelote,geom&bbox=';
  const LOCK = {
    gatherMs: 20000,   // janela para decidir que você está num imóvel
    minHits: 4,        // pontos mínimos dentro dele nessa janela
    share: 0.7,        // fração dos pontos dentro dele
    holdMs: 120000,    // tempo mínimo preso antes de aceitar outro imóvel
    switchMs: 30000,   // janela para ver se o sinal mudou de imóvel
    switchShare: 0.6,
    streetRelease: 3,  // pontos seguidos na rua soltam o imóvel
    maxSpeed: 2,       // m/s: acima disso (correndo, de carro) segue o GPS
  };
  const WM = 6378137;
  const toWM = (p) => [WM * rad(p.lng), WM * Math.log(Math.tan(Math.PI / 4 + rad(p.lat) / 2))];
  const fromWM = (x, y) => ({ lng: deg(x / WM), lat: deg(2 * Math.atan(Math.exp(y / WM)) - Math.PI / 2) });
  const lots = { list: [], center: null, loading: false };

  // Ajuste fino (calibração): quanto a foto e os lotes estão deslocados em relação ao GPS.
  // Em unidades do Web Mercator (x pro leste, y pro norte; ~1,07 m de chão por unidade aqui).
  // Medido pelo Tony em 16/12/2026 no Maria Aparecida Pedrossian (73 pontos de GPS parado).
  const CAL_DEFAULT = { photo: [0.06, 5.83], lots: [2.32, -1.40] };
  const CAL = (() => {
    try { const c = JSON.parse(localStorage.getItem('mapaa.cal')); if (c?.photo && c?.lots) return c; } catch {}
    return { photo: [...CAL_DEFAULT.photo], lots: [...CAL_DEFAULT.lots] };
  })();
  const shiftWM = (p, d) => { const [x, y] = toWM(p); return fromWM(x + d[0], y + d[1]); };
  function ringToLngLat(ring) {
    return ring.map(([x, y]) => { const p = fromWM(x + CAL.lots[0], y + CAL.lots[1]); return [p.lng, p.lat]; });
  }
  function lotsGeoJSON() {
    return { type: 'FeatureCollection', features: lots.list.map((l) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ringToLngLat(l.ring)] } })) };
  }
  const lotHist = [];
  let lock = null;
  let streetRun = 0;

  async function loadLots(p) {
    const [x, y] = toWM(p);
    if (lots.loading || (lots.center && Math.hypot(x - lots.center[0], y - lots.center[1]) < 200)) return;
    lots.loading = true;
    const r = 400;
    try {
      const res = await fetch(LOT_URL + [x - r, y - r, x + r, y + r].map(Math.round).join(',') + ',EPSG:3857');
      const d = await res.json();
      const byKey = new Map();
      for (const f of d.features || []) {
        if (!f.geometry) continue;
        const polys = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates];
        for (const poly of polys) {
          const ring = poly[0];
          if (!ring || ring.length < 4) continue;
          const key = ring.length + ':' + ring[0].join(',');
          if (byKey.has(key)) continue; // frações do mesmo terreno
          let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity, cx = 0, cy = 0;
          for (const [px, py] of ring) {
            minx = Math.min(minx, px); maxx = Math.max(maxx, px);
            miny = Math.min(miny, py); maxy = Math.max(maxy, py);
            cx += px; cy += py;
          }
          byKey.set(key, { key, ring, minx, miny, maxx, maxy, c: [cx / ring.length, cy / ring.length] });
        }
      }
      lots.list = [...byKey.values()];
      lots.center = [x, y];
    } catch { /* sem lotes: segue só o GPS */ }
    lots.loading = false;
  }

  function insideRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function lotAt(x, y) {
    for (const l of lots.list) {
      if (x >= l.minx && x <= l.maxx && y >= l.miny && y <= l.maxy && insideRing(x, y, l.ring)) return l;
    }
    return null;
  }
  // ponto do imóvel mais perto de (x, y), um pouco pra dentro da divisa
  function clampInto(l, x, y) {
    let best = null, bd = Infinity;
    for (let i = 0; i < l.ring.length - 1; i++) {
      const [ax, ay] = l.ring[i], [bx, by] = l.ring[i + 1];
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
      const px = ax + t * dx, py = ay + t * dy, d = (px - x) ** 2 + (py - y) ** 2;
      if (d < bd) { bd = d; best = [px, py]; }
    }
    const vx = l.c[0] - best[0], vy = l.c[1] - best[1], L = Math.hypot(vx, vy) || 1, m = Math.min(1, L * 0.5);
    return [best[0] + (vx / L) * m, best[1] + (vy / L) * m];
  }

  function setLockOutline() {
    const src = map.getSource('lot');
    if (!src) return;
    src.setData(lock
      ? { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ringToLngLat(lock.lot.ring)] } }
      : { type: 'FeatureCollection', features: [] });
  }
  function setLock(l, now) {
    const changed = (lock?.lot.key || null) !== (l?.key || null);
    lock = l ? { lot: l, since: now } : null;
    if (changed) setLockOutline();
  }

  function constrainToLot(raw, now) {
    if (!lots.list.length) return raw;
    // compara no "referencial dos lotes": posição na foto menos o deslocamento dos lotes
    let [x, y] = toWM(raw);
    x -= CAL.lots[0]; y -= CAL.lots[1];
    const here = lotAt(x, y);
    const key = here?.key || null;
    lotHist.push({ t: now, key });
    while (lotHist.length && now - lotHist[0].t > LOCK.holdMs) lotHist.shift();
    const share = (k, win) => {
      let n = 0, tot = 0;
      for (const e of lotHist) if (now - e.t <= win) { tot++; if (e.key === k) n++; }
      return [n, tot];
    };

    if ((state.speed || 0) >= LOCK.maxSpeed) { setLock(null, now); return raw; }
    if (!here) { // na rua: sempre pode
      if (++streetRun >= LOCK.streetRelease) setLock(null, now);
      return raw;
    }
    streetRun = 0;
    if (!lock) {
      const [n, tot] = share(key, LOCK.gatherMs);
      if (n >= LOCK.minHits && n / tot >= LOCK.share) setLock(here, now);
      return raw;
    }
    if (key === lock.lot.key) return raw;
    // sinal caiu em outro imóvel: só troca depois de 2 min, se ele dominar os últimos 30 s
    const [n, tot] = share(key, LOCK.switchMs);
    if (now - lock.since >= LOCK.holdMs && tot >= 3 && n / tot >= LOCK.switchShare) {
      setLock(here, now);
      return raw;
    }
    const [cx, cy] = clampInto(lock.lot, x, y);
    return { ...raw, ...fromWM(cx + CAL.lots[0], cy + CAL.lots[1]) };
  }

  let bestRecent = { acc: Infinity, t: 0 };
  function onFix(pos) {
    const c = pos.coords;
    const now = performance.now();
    const raw = {
      lng: c.longitude, lat: c.latitude, acc: c.accuracy || 20,
      speed: Number.isFinite(c.speed) ? c.speed : null,
      heading: Number.isFinite(c.heading) ? c.heading : null,
    };
    if (state.onRawFix) state.onRawFix(raw); // calibração: GPS sem ajuste
    Object.assign(raw, shiftWM(raw, CAL.photo)); // leva o GPS pro referencial da foto
    const first = !state.fix;
    if (!DEMO) setGps(raw.acc <= 15 ? 'ok' : 'weak', `GPS ±${Math.round(raw.acc)} m`);

    // Ponto bem pior que os recentes (ex.: veio do Wi-Fi/antena): ignora
    if (now - bestRecent.t > 15000) bestRecent = { acc: Infinity, t: 0 };
    if (!first && raw.acc > 40 && raw.acc > bestRecent.acc * 2.5) return;
    if (raw.acc <= bestRecent.acc) bestRecent = { acc: raw.acc, t: now };

    if (raw.speed != null) state.speed = raw.speed;
    loadLots(raw);
    const kept = constrainToLot(raw, now);
    kalman(kept.lat, kept.lng, raw.acc, now);
    const fix = { lng: kf.lng, lat: kf.lat, acc: Math.sqrt(kf.v), t: now, speed: raw.speed };
    state.prevFix = state.fix;
    state.fix = fix;

    // velocidade estimada a partir dos pontos filtrados, se o GPS não informar
    if (raw.speed == null && state.prevFix) {
      const dt = (fix.t - state.prevFix.t) / 1000;
      if (dt > 0) state.speed = 0.6 * (state.speed || 0) + 0.4 * (distance(state.prevFix, fix) / dt);
    }

    // Direção do movimento (não para onde o celular aponta)
    if (raw.speed != null && raw.speed >= MIN_SPEED_FOR_HEADING && raw.heading != null) {
      state.course = raw.heading;
      state.anchor = fix;
    } else if (!state.anchor) {
      state.anchor = fix;
    } else {
      const d = distance(state.anchor, fix);
      if (d >= Math.max(MIN_STEP_M, raw.acc * 1.5)) {
        // mistura com a direção anterior para não ficar balançando
        const b = bearingBetween(state.anchor, fix);
        state.course = (state.course + angleDiff(state.course, b) * 0.5 + 360) % 360;
        state.anchor = fix;
      }
    }

    // previsão entre um ponto e outro só de carro; a pé ela mais atrapalha
    fix.vel = (state.speed || 0) >= 3 ? { speed: state.speed, course: state.course } : null;

    if (first) {
      state.shown = { lng: fix.lng, lat: fix.lat };
      showToast('');
    }
    prefetchAround(fix);
  }

  // Busca de antemão as fotos das distâncias mais longe, para a troca não mostrar buraco
  let lastPrefetch = null;
  function tileXY(p, z) {
    const n = 2 ** z;
    return [Math.floor(((p.lng + 180) / 360) * n),
      Math.floor(((1 - Math.asinh(Math.tan(rad(p.lat))) / Math.PI) / 2) * n)];
  }
  function prefetchAround(p) {
    // o servidor manda não guardar as fotos; só o service worker guarda, então sem ele não adianta
    if (!navigator.serviceWorker?.controller) return;
    if (lastPrefetch && distance(lastPrefetch, p) < 250) return;
    lastPrefetch = { lng: p.lng, lat: p.lat };
    for (const [z, r] of (TILE_CSS === 64 ? [[16, 1], [17, 2], [18, 3]] : SHARP ? [[15, 1], [16, 2], [17, 3]] : [[14, 1], [15, 2], [16, 2], [17, 2]])) {
      const [cx, cy] = tileXY(p, z);
      for (let x = cx - r; x <= cx + r; x++) {
        for (let y = cy - r; y <= cy + r; y++) {
          const url = ORTO_TILES.replace('{z}', z).replace('{x}', x).replace('{y}', y);
          fetch(url, { mode: 'cors' }).catch(() => {});
        }
      }
    }
  }

  function onGeoError(err) {
    if (err.code === 1) {
      setGps('off', 'Localização bloqueada');
      showToast('Localização bloqueada. Libere para este site no navegador e toque no selo vermelho.');
    } else if (!state.fix) {
      setGps('off', 'Sem GPS');
      showToast('Sem GPS. Ligue a localização do celular e toque no selo vermelho.');
    }
  }

  function startGps() {
    if (DEMO) return startDemo();
    if (!('geolocation' in navigator)) return showToast('Este navegador não tem GPS.');
    showToast('Procurando GPS…');
    setGps('wait', 'Procurando GPS');
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = navigator.geolocation.watchPosition(onFix, onGeoError, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 20000,
    });
  }
  let watchId = null;
  // Sem GPS: tocar no selo tenta de novo, e voltar pro app também
  gpsEl.addEventListener('click', () => { if (!DEMO && gpsEl.classList.contains('off')) startGps(); });
  document.addEventListener('visibilitychange', () => {
    if (!DEMO && document.visibilityState === 'visible' && gpsEl.classList.contains('off')) startGps();
  });

  // Modo demonstração (?demo): um carro dando voltas no bairro
  function startDemo() {
    const route = [
      { lng: -54.54585, lat: -20.47460 }, { lng: -54.54585, lat: -20.47283 },
      { lng: -54.54400, lat: -20.47283 }, { lng: -54.54400, lat: -20.47460 },
    ];
    let seg = 0, p = { ...route[0] };
    const speed = 9; // m/s (~32 km/h)
    setInterval(() => {
      let left = speed;
      while (left > 0) {
        const tgt = route[(seg + 1) % route.length];
        const d = distance(p, tgt);
        if (d <= left) { p = { ...tgt }; left -= d; seg = (seg + 1) % route.length; }
        else { p = move(p, bearingBetween(p, tgt), left); left = 0; }
      }
      const noisy = move(p, Math.random() * 360, Math.random() * 3);
      onFix({ coords: { longitude: noisy.lng, latitude: noisy.lat, accuracy: 5, speed: null, heading: null } });
    }, 1000);
    setGps('demo', 'DEMO (simulado)');
    showToast('Modo demonstração: posição falsa. Abra sem ?demo para usar seu GPS.', 4000);
  }

  // ---------- Animação ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const k = (tau) => 1 - Math.exp(-dt / tau);

    // posição prevista: último ponto + velocidade desde então (no máximo 1,5 s)
    if (state.fix) {
      let target = state.fix;
      if (state.fix.vel) {
        const ahead = Math.min(1, (now - state.fix.t) / 1000) * state.fix.vel.speed;
        target = move(state.fix, state.fix.vel.course, ahead);
      }
      state.shown.lng += (target.lng - state.shown.lng) * k(POS_TAU);
      state.shown.lat += (target.lat - state.shown.lat) * k(POS_TAU);
    }

    if (state.calib) { requestAnimationFrame(frame); return; }
    marker.setLngLat([state.shown.lng, state.shown.lat]);
    marker.setRotation(state.course);

    if (state.following) {
      // zoom suave entre as distâncias
      if (state.zoomAnim) {
        const t = Math.min(1, (now - state.zoomAnim.t0) / ZOOM_MS);
        state.zoom = state.zoomAnim.from + (state.zoomAnim.to - state.zoomAnim.from) * easeInOut(t);
        if (t >= 1) state.zoomAnim = null;
      }
      const targetBearing = state.courseUp ? state.course : 0;
      state.bearing += angleDiff(state.bearing, targetBearing) * k(BEARING_TAU);
      state.offset += ((state.courseUp ? COURSE_OFFSET : 0) - state.offset) * k(0.5);

      let center = [state.shown.lng, state.shown.lat];
      if (state.camFrom) {
        const t = Math.min(1, (now - state.camFrom.t0) / 700);
        const e = easeInOut(t);
        center = [
          state.camFrom.lng + (center[0] - state.camFrom.lng) * e,
          state.camFrom.lat + (center[1] - state.camFrom.lat) * e,
        ];
        if (t >= 1) state.camFrom = null;
      }
      const h = map.getContainer().clientHeight;
      map.jumpTo({
        center, zoom: state.zoom, bearing: state.bearing,
        padding: { top: h * state.offset, bottom: 0, left: 0, right: 0 },
      });
    }

    // bússola mostra onde fica o norte
    compassSvg.style.transform = `rotate(${-map.getBearing()}deg)`;

    // círculo de precisão em pixels
    if (state.fix) {
      const mpp = (156543.03392 * Math.cos(rad(state.shown.lat))) / 2 ** map.getZoom();
      const px = Math.min(400, (2 * state.fix.acc) / mpp);
      accEl.style.width = accEl.style.height = px + 'px';
      accEl.style.display = px > 30 ? '' : 'none';
    }
    requestAnimationFrame(frame);
  }

  // ---------- Tela sempre ligada ----------
  let wakeLock = null;
  async function keepAwake() {
    try {
      if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch { /* sem suporte ou negado */ }
  }
  document.addEventListener('visibilitychange', keepAwake);
  document.addEventListener('pointerdown', keepAwake, { once: true });

  // ---------- Início ----------
  setCourseUp(state.courseUp);
  map.on('load', () => {
    // contorno discreto do imóvel em que a posição está presa
    map.addSource('lot', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'lot-line', type: 'line', source: 'lot',
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.55, 'line-width': 1.5, 'line-dasharray': [2, 2] } });
    setLevel(state.level, false);
    levelLabel.classList.remove('show');
    startGps();
    keepAwake();
    requestAnimationFrame(frame);
  });
  window.addEventListener('resize', () => map.resize());

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js');
  }

  window.__mapaa = {
    state, map, lots, marker, CAL, CAL_DEFAULT, toWM, fromWM, lotsGeoJSON, setLevel,
    getLock: () => lock && { key: lock.lot.key, since: lock.since },
    refreshLot: setLockOutline,
  };
  if (params.has('calibrar')) {
    const s = document.createElement('script');
    s.src = 'calib.js';
    document.body.appendChild(s);
  } // para testes
})();
