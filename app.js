// Tahap 1: kerangka, input BPM, import audio, play/stop
const $ = id => document.getElementById(id);
const bpmEl = $('bpm'), playBtn = $('play'), stopBtn = $('stop');
const canvas = $('wave'), playhead = $('playhead'), posEl = $('pos');

let ctx = null, buffer = null, source = null;
let startedAt = 0, raf = 0, playing = false;

const getBpm = () => Math.min(240, Math.max(40, Number(bpmEl.value) || 120));

function ensureCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
}

async function loadFile(file) {
  if (!file) return;
  stop();
  ensureCtx();
  try {
    const data = await file.arrayBuffer();
    buffer = await ctx.decodeAudioData(data);
  } catch (e) {
    alert('File tidak bisa dibaca. Coba export ulang sebagai WAV dari FL Studio.');
    return;
  }
  $('empty').hidden = true;
  $('stage').hidden = false;
  $('fname').textContent = file.name;
  $('fdur').textContent = buffer.duration.toFixed(1) + ' detik';
  playBtn.disabled = false;
  drawWave();
  showPos(0);
}

function drawWave() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);
  if (!buffer) return;

  // garis ketukan sesuai BPM
  const beat = 60 / getBpm();
  const pxPerSec = w / buffer.duration;
  g.lineWidth = 1;
  for (let t = 0, i = 0; t < buffer.duration; t += beat, i++) {
    g.strokeStyle = i % 4 === 0 ? '#3a4350' : '#262c34';
    const x = Math.round(t * pxPerSec) + .5;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke();
  }

  // bentuk gelombang
  const d = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(d.length / w));
  g.fillStyle = '#5ad1c4';
  for (let x = 0; x < w; x++) {
    let min = 1, max = -1;
    for (let j = 0; j < step; j++) {
      const v = d[x * step + j] || 0;
      if (v < min) min = v; if (v > max) max = v;
    }
    g.fillRect(x, (1 + min) * h / 2, 1, Math.max(1, (max - min) * h / 2));
  }
}

function showPos(t) {
  const beat = 60 / getBpm();
  const total = Math.floor(t / beat);
  posEl.textContent = (Math.floor(total / 4) + 1) + ' . ' + (total % 4 + 1);
  const pct = buffer ? Math.min(1, t / buffer.duration) : 0;
  playhead.style.left = (pct * 100) + '%';
}

function tick() {
  if (!playing) return;
  const t = ctx.currentTime - startedAt;
  showPos(t);
  raf = requestAnimationFrame(tick);
}

function play() {
  if (!buffer) return;
  ensureCtx();
  stop();
  source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.onended = () => { if (playing) stop(); };
  startedAt = ctx.currentTime;
  source.start();
  playing = true;
  stopBtn.disabled = false;
  tick();
}

function stop() {
  playing = false;
  cancelAnimationFrame(raf);
  if (source) { source.onended = null; try { source.stop(); } catch (e) {} source = null; }
  stopBtn.disabled = true;
  showPos(0);
}

$('file').addEventListener('change', e => loadFile(e.target.files[0]));
$('file2').addEventListener('change', e => loadFile(e.target.files[0]));
playBtn.addEventListener('click', play);
stopBtn.addEventListener('click', stop);
bpmEl.addEventListener('change', () => { bpmEl.value = getBpm(); drawWave(); });
window.addEventListener('resize', drawWave);
