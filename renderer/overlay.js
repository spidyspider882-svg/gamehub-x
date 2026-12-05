const API = 'http://127.0.0.1:8765/api';
const $ = s => document.querySelector(s);
let log = [], cfg = {}, seen = {};
async function api(p, m = 'GET', b) {
  const r = await fetch(API + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  return r.json();
}
function draw() {
  const e = $('#log'); e.textContent = '';
  (log.length ? log : [{ r: 'm', t: 'Hi! Ask me about this game, your FPS, or press LOOK to share one screenshot.' }]).forEach(m => {
    const d = document.createElement('div'); d.className = 'm' + (m.r === 'u' ? ' u' : ''); d.textContent = m.t; e.appendChild(d);
  });
  e.scrollTop = e.scrollHeight;
}
const hist = () => log.filter(m => m.t && !m.pending && !m.bad).slice(-8).map(m => ({ role: m.r === 'u' ? 'user' : 'model', text: m.t }));
function speak(t) { if (cfg.ai_mode === 'active' && cfg.speak && window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(t.slice(0, 400))); }
async function ask(text, image) {
  const h = hist(); log.push({ r: 'u', t: image ? text + ' (screenshot shared)' : text }); log.push({ r: 'm', t: 'Thinking...', pending: true }); draw();
  try {
    const r = image ? await api('/ai/vision', 'POST', { message: text, image, history: h }) : await api('/ai/chat', 'POST', { message: text, history: h });
    log[log.length - 1] = { r: 'm', t: r.reply, bad: r.error }; if (!r.error) speak(r.reply);
  } catch (e) { log[log.length - 1] = { r: 'm', t: e.message, bad: true }; }
  draw();
}
function send() { const q = $('#q'), t = q.value.trim(); if (t) { q.value = ''; ask(t); } }
$('#go').onclick = send; $('#q').onkeydown = e => { if (e.key === 'Enter') send(); };
$('#x').onclick = () => window.gx.hide();
$('#look').onclick = async () => { const img = await window.gx.capture(); if (!img) return; const q = $('#q'); const t = q.value.trim() || 'What is happening and what should I do?'; q.value = ''; ask(t, img); };
$('#mic').onclick = () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) { $('#tip').textContent = 'Voice input is not available here. Please type.'; return; }
  const r = new SR(); r.lang = 'en-US'; r.onresult = e => { $('#q').value = e.results[0][0].transcript; send(); }; r.onerror = () => { $('#tip').textContent = 'Voice did not work. Please type.'; }; r.start(); $('#tip').textContent = 'Listening...';
};
(async function () {
  try { cfg = await api('/settings'); } catch (e) {}
  draw();
  setInterval(async () => {
    try {
      const g = await api('/running'); $('#gm').textContent = g.length ? 'Playing: ' + g[0].name : 'Companion';
      cfg = await api('/settings');
      if (cfg.ai_mode !== 'silent') (await api('/ai/tips')).forEach(t => { if (!seen[t.id] || Date.now() - seen[t.id] > 300000) { seen[t.id] = Date.now(); $('#tip').textContent = t.text; speak(t.text); } });
    } catch (e) {}
  }, 10000);
})();
