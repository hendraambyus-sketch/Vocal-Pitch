// Tahap 3a+3b: deteksi pitch (YIN) + blok nada otomatis di atas piano roll
const $ = id => document.getElementById(id);
const bpmEl = $('bpm'), playBtn = $('play'), stopBtn = $('stop'), delBtn = $('del');
const wave = $('wave'), roll = $('roll'), playhead = $('playhead'), posEl = $('pos'), tl = $('tl');

const ROW = 22, WAVE_H = 70, MIN = 36, MAX = 84, SNAP = 0.25, MAXW = 8000;
const NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const BLACK = [1,3,6,8,10];

let ctx = null, buffer = null, source = null, oscs = [];
let startedAt = 0, endT = 0, raf = 0, playing = false;
let pitch = null, lastBpm = 120, worker = null;
let ppb = 80, notes = [], sel = null, nextId = 1, drag = null, editMode = true;

const getBpm = () => Math.min(240, Math.max(40, Number(bpmEl.value) || 120));
const beatSec = () => 60 / getBpm();
const freq = m => 440 * Math.pow(2, (m - 69) / 12);
const snap = b => Math.round(b / SNAP) * SNAP;

function ensureCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
}

function beep(m) {
  ensureCtx();
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
  o.frequency.value = freq(m);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.2, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + 0.32);
}

function buildKeys() {
  const k = $('keys');
  k.innerHTML = '<div class="sp0" style="height:' + WAVE_H + 'px"></div>';
  for (let m = MAX; m >= MIN; m--) {
    const d = document.createElement('div');
    d.className = 'k' + (m % 12 === 0 ? ' c' : '');
    d.style.height = ROW + 'px';
    d.textContent = NAMES[m % 12] + (Math.floor(m / 12) - 1);
    k.appendChild(d);
  }
}

function totalWidth() {
  const beats = Math.max(8, Math.ceil(buffer.duration / beatSec()) + 2);
  return beats * ppb;
}

function layout() {
  if (!buffer) return;
  while (totalWidth() > MAXW && ppb > 30) ppb *= 0.9;
  const W = Math.round(totalWidth());
  wave.width = roll.width = W;
  wave.height = WAVE_H;
  roll.height = (MAX - MIN + 1) * ROW;
  drawWave(W);
  drawRoll(W);
}

function drawGrid(g, W, H) {
  const beats = W / ppb;
  for (let b = 0; b <= beats; b++) {
    const x = Math.round(b * ppb) + .5;
    g.strokeStyle = b % 4 === 0 ? '#46505e' : '#2a313a';
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    if (ppb >= 60) {
      g.strokeStyle = '#22272e';
      for (let s = 1; s < 4; s++) {
        const xs = Math.round((b + s / 4) * ppb) + .5;
        g.beginPath(); g.moveTo(xs, 0); g.lineTo(xs, H); g.stroke();
      }
    }
  }
}

function drawWave(W) {
  const g = wave.getContext('2d');
  g.clearRect(0, 0, W, WAVE_H);
  drawGrid(g, W, WAVE_H);
  const d = buffer.getChannelData(0);
  const wavW = buffer.duration * ppb / beatSec();
  const spp = d.length / wavW;
  g.fillStyle = '#5ad1c4';
  for (let x = 0; x < wavW; x++) {
    let min = 1, max = -1;
    const i0 = Math.floor(x * spp), i1 = Math.min(d.length, Math.floor((x + 1) * spp));
    const stp = Math.max(1, Math.floor((i1 - i0) / 20));
    for (let i = i0; i < i1; i += stp) {
      const v = d[i]; if (v < min) min = v; if (v > max) max = v;
    }
    if (min > max) continue;
    g.fillRect(x, (1 + min) * WAVE_H / 2, 1, Math.max(1, (max - min) * WAVE_H / 2));
  }
}

function drawRoll(W) {
  W = W || roll.width;
  const H = roll.height, g = roll.getContext('2d');
  g.clearRect(0, 0, W, H);
  for (let m = MAX; m >= MIN; m--) {
    const y = (MAX - m) * ROW;
    g.fillStyle = BLACK.includes(m % 12) ? '#191c21' : '#20252b';
    g.fillRect(0, y, W, ROW);
    g.fillStyle = m % 12 === 0 ? '#3a4350' : '#14161a';
    g.fillRect(0, y + ROW - 1, W, 1);
  }
  drawGrid(g, W, H);
  for (const n of notes) {
    const x = n.start * ppb, y = (MAX - n.midi) * ROW, w = n.len * ppb;
    g.fillStyle = n.auto ? '#3f7ae0' : '#8b7cff';
    g.fillRect(x, y + 1, w - 1, ROW - 2);
    if (!n.auto) { g.fillStyle = '#b8afff'; g.fillRect(x + w - 5, y + 1, 4, ROW - 2); }
    if (n === sel) { g.strokeStyle = '#ffb454'; g.lineWidth = 2; g.strokeRect(x + 1, y + 2, w - 3, ROW - 4); g.lineWidth = 1; }
  }
  drawCurve(g);
}

function drawCurve(g) {
  if (!pitch) return;
  const bs = beatSec(), m = pitch.midi;
  g.strokeStyle = '#ffd166'; g.lineWidth = 1.5; g.beginPath();
  let pen = false;
  for (let i = 0; i < m.length; i++) {
    if (m[i] <= 0) { pen = false; continue; }
    const x = (pitch.off + i * pitch.hop) / bs * ppb, y = (MAX - m[i] + 0.5) * ROW;
    if (pen) g.lineTo(x, y); else g.moveTo(x, y);
    pen = true;
  }
  g.stroke(); g.lineWidth = 1;
}

// Pecah kurva pitch jadi blok nada (ala Newtone)
function segment(p) {
  const out = [], bs = beatSec(), m = p.midi;
  let cur = null, gap = 0;
  const close = c => {
    if (c.e - c.s + 1 < 6) return;
    const v = c.v.slice().sort((a, b) => a - b), det = v[v.length >> 1];
    const t0 = p.off + c.s * p.hop, t1 = p.off + (c.e + 1) * p.hop;
    out.push({ id: nextId++, auto: true, det, midi: Math.min(MAX, Math.max(MIN, Math.round(det))),
      start: t0 / bs, len: Math.max(SNAP, (t1 - t0) / bs) });
  };
  for (let i = 0; i < m.length; i++) {
    if (m[i] > 0) {
      if (cur) {
        const r = cur.v.slice(-8), ref = r.reduce((a, b) => a + b, 0) / r.length;
        if (Math.abs(m[i] - ref) > 0.8) { close(cur); cur = null; }
      }
      if (!cur) cur = { s: i, e: i, v: [m[i]] }; else { cur.e = i; cur.v.push(m[i]); }
      gap = 0;
    } else if (cur && ++gap > 3) { close(cur); cur = null; }
  }
  if (cur) close(cur);
  return out;
}

function analyze() {
  const info = $('fdur'), dur = buffer.duration.toFixed(1) + ' detik';
  if (worker) worker.terminate();
  const n = buffer.length, ch = buffer.numberOfChannels, x = new Float32Array(n);
  for (let c = 0; c < ch; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < n; i++) x[i] += d[i] / ch; }
  info.textContent = dur + ' · analisis pitch...';
  worker = new Worker('pitch.js');
  worker.onmessage = e => {
    pitch = e.data;
    notes = notes.filter(n => !n.auto).concat(segment(pitch));
    info.textContent = dur + ' · ' + notes.filter(n => n.auto).length + ' nada';
    drawRoll();
  };
  worker.onerror = () => { info.textContent = dur + ' · analisis gagal'; };
  worker.postMessage({ x, sr: buffer.sampleRate }, [x.buffer]);
}

function pt(e) {
  const r = roll.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  return { x, beat: x / ppb, midi: Math.min(MAX, Math.max(MIN, MAX - Math.floor(y / ROW))) };
}

roll.addEventListener('pointerdown', e => {
  if (!editMode || !buffer) return;
  const p = pt(e);
  let n = notes.find(n => n.midi === p.midi && p.beat >= n.start && p.beat <= n.start + n.len);
  if (n) {
    const edge = !n.auto && p.x > (n.start + n.len) * ppb - Math.min(18, n.len * ppb / 2);
    drag = { n, type: edge ? 'resize' : 'move', dx: p.beat - n.start };
  } else {
    n = { id: nextId++, midi: p.midi, start: Math.max(0, Math.floor(p.beat / SNAP) * SNAP), len: 1 };
    notes.push(n);
    drag = { n, type: 'move', dx: p.beat - n.start };
  }
  sel = n; delBtn.disabled = false;
  beep(n.midi);
  roll.setPointerCapture(e.pointerId);
  drawRoll();
});

roll.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = pt(e), n = drag.n;
  if (drag.type === 'move') {
    if (!n.auto) n.start = Math.max(0, snap(p.beat - drag.dx));
    if (p.midi !== n.midi) { n.midi = p.midi; beep(n.midi); }
  } else {
    n.len = Math.max(SNAP, snap(p.beat - n.start));
  }
  drawRoll();
});

const endDrag = () => { drag = null; };
roll.addEventListener('pointerup', endDrag);
roll.addEventListener('pointercancel', endDrag);

delBtn.addEventListener('click', () => {
  if (!sel) return;
  notes = notes.filter(n => n !== sel);
  sel = null; delBtn.disabled = true;
  drawRoll();
});

$('modeBtn').addEventListener('click', e => {
  editMode = !editMode;
  tl.classList.toggle('edit', editMode);
  e.target.textContent = editMode ? 'Mode: Edit' : 'Mode: Geser';
});

$('zi').addEventListener('click', () => { ppb = Math.min(200, ppb * 1.25); layout(); });
$('zo').addEventListener('click', () => { ppb = Math.max(30, ppb / 1.25); layout(); });

async function loadFile(file) {
  if (!file) return;
  stop();
  ensureCtx();
  try {
    buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch (e) {
    alert('File tidak bisa dibaca. Coba export ulang sebagai WAV dari FL Studio.');
    return;
  }
  notes = []; sel = null; delBtn.disabled = true; pitch = null; lastBpm = getBpm();
  $('empty').hidden = true;
  $('stage').hidden = false;
  $('fname').textContent = file.name;
  $('fdur').textContent = buffer.duration.toFixed(1) + ' detik';
  playBtn.disabled = false;
  buildKeys();
  layout();
  tl.scrollTop = (MAX - 72) * ROW;
  analyze();
  showPos(0);
}

function showPos(t) {
  const bs = beatSec(), total = Math.floor(t / bs);
  posEl.textContent = (Math.floor(total / 4) + 1) + ' . ' + (total % 4 + 1);
  const x = t / bs * ppb;
  playhead.style.left = x + 'px';
  return x;
}

function tick() {
  if (!playing) return;
  const t = ctx.currentTime - startedAt;
  if (t > endT) { stop(); return; }
  const x = showPos(t);
  const keysW = 44;
  if (x > tl.scrollLeft + tl.clientWidth - keysW - 20 || x < tl.scrollLeft) tl.scrollLeft = x - 20;
  raf = requestAnimationFrame(tick);
}

function play() {
  if (!buffer) return;
  ensureCtx(); stop();
  const bs = beatSec();
  startedAt = ctx.currentTime + 0.05;
  source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start(startedAt);
  endT = buffer.duration;
  for (const n of notes) {
    if (n.auto) continue;
    const t0 = startedAt + n.start * bs, t1 = t0 + n.len * bs;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = freq(n.midi);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.18, t0 + 0.01);
    g.gain.setValueAtTime(0.18, Math.max(t0 + 0.01, t1 - 0.03));
    g.gain.linearRampToValueAtTime(0, t1);
    o.connect(g).connect(ctx.destination);
    o.start(t0); o.stop(t1 + 0.02);
    oscs.push(o);
    endT = Math.max(endT, n.start * bs + n.len * bs);
  }
  playing = true;
  stopBtn.disabled = false;
  tick();
}

function stop() {
  playing = false;
  cancelAnimationFrame(raf);
  if (source) { try { source.stop(); } catch (e) {} source = null; }
  oscs.forEach(o => { try { o.stop(); } catch (e) {} });
  oscs = [];
  stopBtn.disabled = true;
  showPos(0);
  tl.scrollLeft = 0;
}

$('file').addEventListener('change', e => loadFile(e.target.files[0]));
$('file2').addEventListener('change', e => loadFile(e.target.files[0]));
playBtn.addEventListener('click', play);
stopBtn.addEventListener('click', stop);
bpmEl.addEventListener('change', () => {
  bpmEl.value = getBpm(); stop();
  const r = getBpm() / lastBpm; lastBpm = getBpm();
  for (const n of notes) if (n.auto) { n.start *= r; n.len *= r; }
  layout();
});
