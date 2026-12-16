/* Modo calibração (abre com ?calibrar).
 * 1. Foto: fique parado, espere a média do GPS e arraste o mapa até a seta
 *    ficar onde você realmente está na foto.
 * 2. Lotes: arraste o contorno dos lotes até bater com os muros da foto.
 * Os números mostrados são o deslocamento a corrigir. */
(() => {
  'use strict';
  const M = window.__mapaa;
  const { map, state, marker, CAL, toWM, fromWM } = M;
  state.calib = true;

  const css = document.createElement('style');
  css.textContent = `
  #cal { position: fixed; left: 50%; transform: translateX(-50%); top: calc(52px + env(safe-area-inset-top));
    width: min(92vw, 360px); padding: 10px 12px; border-radius: 16px; font-size: 13px; line-height: 1.4;
    background: rgba(18,22,28,.82); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
  #cal .tabs, #cal .row { display: flex; gap: 6px; }
  #cal .tabs { margin-bottom: 8px; }
  #cal button { flex: 1; min-height: 40px; border: 0; border-radius: 10px; font: inherit; font-weight: 600;
    color: #fff; background: rgba(255,255,255,.12); }
  #cal .tabs button.on { background: #4da3ff; }
  #cal .row { margin-top: 8px; }
  #cal-out { font-family: ui-monospace, monospace; font-size: 12px; margin-top: 6px; white-space: pre-wrap; }
  #cal-help { color: rgba(255,255,255,.85); }
  #cal-gps { margin-top: 6px; font-weight: 600; }
  #levels { display: none; }`;
  document.head.appendChild(css);

  const box = document.createElement('div');
  box.id = 'cal';
  box.innerHTML = `
    <div class="tabs"><button data-s="photo" class="on">1. Foto</button><button data-s="lots">2. Lotes</button></div>
    <div id="cal-help"></div>
    <div id="cal-gps"></div>
    <div id="cal-out"></div>
    <div class="row"><button id="cal-reset">Zerar média</button><button id="cal-save">Aplicar</button><button id="cal-copy">Copiar</button></div>`;
  document.body.appendChild(box);
  const $ = (s) => box.querySelector(s);

  const HELP = {
    photo: 'Fique parado num ponto que você reconhece na foto. Espere a média juntar uns 30 pontos e arraste o mapa até a seta ficar exatamente onde você está.',
    lots: 'Agora arraste com o dedo o tracejado dos lotes até ele bater com os muros e divisas da foto.',
  };
  let step = 'photo';

  // Média do GPS cru (sem nenhum ajuste)
  let pts = [];
  state.onRawFix = (r) => {
    if (r.acc > 30) return;
    pts.push(toWM(r));
    if (pts.length > 180) pts.shift();
  };
  function avg() {
    if (!pts.length) return null;
    let x = 0, y = 0;
    for (const p of pts) { x += p[0]; y += p[1]; }
    x /= pts.length; y /= pts.length;
    let s = 0;
    for (const p of pts) s += (p[0] - x) ** 2 + (p[1] - y) ** 2;
    return { x, y, spread: Math.sqrt(s / pts.length) };
  }

  let placed = false;
  const scale = () => Math.cos((map.getCenter().lat * Math.PI) / 180); // unidade WM -> metro
  const fmt = (d) => {
    const k = scale();
    const e = d[0] * k, n = d[1] * k;
    return `${Math.abs(e).toFixed(1)} m ${e >= 0 ? 'leste' : 'oeste'}, ${Math.abs(n).toFixed(1)} m ${n >= 0 ? 'norte' : 'sul'}`;
  };

  function setStep(s) {
    step = s;
    box.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.s === s));
    $('#cal-help').textContent = HELP[s];
    if (s === 'lots') { map.dragPan.disable(); map.getSource('lot')?.setData(M.lotsGeoJSON()); }
    else { map.dragPan.enable(); M.refreshLot(); }
  }
  box.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setStep(b.dataset.s)));
  $('#cal-reset').addEventListener('click', () => { pts = []; });

  function report() {
    const a = avg();
    return `MAPAA calibração\nfoto: ${CAL.photo.map((v) => v.toFixed(2)).join(', ')} (${fmt(CAL.photo)})\n` +
      `lotes: ${CAL.lots.map((v) => v.toFixed(2)).join(', ')} (${fmt(CAL.lots)})\n` +
      (a ? `gps: ${pts.length} pontos, espalhamento ${(a.spread * scale()).toFixed(1)} m, ` +
        `em ${fromWM(a.x, a.y).lat.toFixed(6)}, ${fromWM(a.x, a.y).lng.toFixed(6)}` : 'gps: sem pontos');
  }
  $('#cal-save').addEventListener('click', () => {
    localStorage.setItem('mapaa.cal', JSON.stringify(CAL));
    $('#cal-save').textContent = 'Aplicado ✓';
    setTimeout(() => { $('#cal-save').textContent = 'Aplicar'; }, 1500);
  });
  $('#cal-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(report()); $('#cal-copy').textContent = 'Copiado ✓'; }
    catch { $('#cal-copy').textContent = 'Tire um print'; }
    setTimeout(() => { $('#cal-copy').textContent = 'Copiar'; }, 1500);
  });

  // Passo 2: arrastar os lotes
  let drag = null;
  const cv = map.getCanvasContainer();
  cv.addEventListener('pointerdown', (e) => {
    if (step !== 'lots') return;
    drag = toWM(map.unproject([e.clientX, e.clientY]));
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    if (step !== 'lots' || !drag) return;
    const p = toWM(map.unproject([e.clientX, e.clientY]));
    CAL.lots[0] += p[0] - drag[0];
    CAL.lots[1] += p[1] - drag[1];
    drag = p;
    map.getSource('lot')?.setData(M.lotsGeoJSON());
  });
  const end = () => { drag = null; };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);

  function loop() {
    const a = avg();
    $('#cal-gps').textContent = a
      ? `Média do GPS: ${pts.length} pontos (espalhados ${(a.spread * scale()).toFixed(1)} m)`
      : 'Esperando GPS…';
    if (a) {
      if (!placed && map.isStyleLoaded()) {
        placed = true;
        const c = fromWM(a.x + CAL.photo[0], a.y + CAL.photo[1]);
        map.jumpTo({ center: [c.lng, c.lat], zoom: 20.2, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      }
      if (placed) {
        if (step === 'photo') {
          // a seta fica no centro; o deslocamento é centro do mapa - média do GPS
          const c = map.getCenter();
          const [cx, cy] = toWM(c);
          CAL.photo[0] = cx - a.x;
          CAL.photo[1] = cy - a.y;
          marker.setLngLat(c);
        } else {
          const c = fromWM(a.x + CAL.photo[0], a.y + CAL.photo[1]);
          marker.setLngLat([c.lng, c.lat]);
        }
        marker.setRotation(0);
      }
    }
    $('#cal-out').textContent = `Foto:  ${fmt(CAL.photo)}\nLotes: ${fmt(CAL.lots)}`;
    requestAnimationFrame(loop);
  }

  const start = () => {
    map.setPaintProperty('lot-line', 'line-color', '#ffe600');
    map.setPaintProperty('lot-line', 'line-opacity', 0.9);
    setStep('photo');
    loop();
  };
  if (map.isStyleLoaded()) start(); else map.once('load', start);
})();
