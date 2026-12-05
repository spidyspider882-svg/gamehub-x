const API = 'http://127.0.0.1:8765/api';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function api(p, m = 'GET', b) {
  const r = await fetch(API + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText);
  return r.json();
}
const ICON = { home: 'M3 11l9-8 9 8v10H3z', games: 'M2 8h20v10H2zM7 11v4M5 13h4', perf: 'M3 17l5-6 4 4 8-9', ai: 'M12 3a9 9 0 100 18 9 9 0 000-18zM8 13s1.5 3 4 3 4-3 4-3', rec: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 9a3 3 0 100 6 3 3 0 000-6z', clip: 'M4 5l16 7-16 7z', creator: 'M12 3l2.5 6 6.5.5-5 4.3 1.6 6.4L12 16.5 6.4 20.2 8 13.8 3 9.5 9.5 9z', opt: 'M13 2L4 14h7l-1 8 9-12h-7z', set: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2v3M12 19v3M2 12h3M19 12h3' };
const NAV = [['home', 'Home'], ['games', 'My Games'], ['perf', 'Performance'], ['opt', 'Optimizer'], ['ai', 'AI Companion'], ['rec', 'Recorder'], ['clip', 'ClipForge'], ['creator', 'Creator Center'], ['set', 'Settings']];
const PROFS = ['Lightweight', 'Balanced', 'Quality', 'High'];
const TIER = { 'Low-end': 'Lightweight', Balanced: 'Balanced', Quality: 'Quality' };
let page = 'home', games = [], sys = null, cfg = { accent: '#22D3EE', folders: [] }, rec = { running: false }, recInfo = null, recList = [], jobs = [], aiLog = [], hist = { cpu: [], gpu: [], ram: [] }, upd = { state: 'idle', msg: '' }, selFile = '', hl = null, coverV = 1, tipSeen = {}, seenJobs = {}, query = '';

function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('show'), 3500); }
function cover(n) { let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360; return `linear-gradient(135deg,hsl(${h} 70% 45%),hsl(${(h + 60) % 360} 70% 22%))`; }
function bg(g) { return g.cover ? `url(${API}/cover/${g.id}?v=${coverV}) center/cover` : cover(g.name); }
function hrs(s) { return s < 60 ? 'Not played yet' : s < 3600 ? Math.floor(s / 60) + ' min played' : (s / 3600).toFixed(1) + ' h played'; }
function ago(t) { if (!t) return 'Never played'; const d = Math.floor((Date.now() / 1000 - t) / 86400); return d < 1 ? 'Played today' : d === 1 ? 'Played yesterday' : 'Played ' + d + ' days ago'; }
function fmtT(s) { const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = Math.floor(s % 60), p = n => String(n).padStart(2, '0'); return (h ? h + ':' : '') + p(m) + ':' + p(x); }
const totalH = () => games.reduce((a, g) => a + g.playtime, 0) / 3600;
const opts = (arr, sel) => arr.map(x => `<option value="${esc(x)}" ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');
const gameOpts = () => '<option value="">No game</option>' + games.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
const recProf = g => (g && g.rec_profile) || TIER[sys?.profile] || 'Balanced';

function side() {
  const lv = 1 + Math.floor(totalH() / 2), pct = (totalH() % 2) / 2 * 100, rank = ['Rookie Gamer', 'Gamer', 'Pro Gamer', 'Elite', 'Legend'][Math.min(4, Math.floor(lv / 5))];
  $('#side').innerHTML = '<div class="logo">GAMEHUB <b>X</b></div>' + NAV.map(([k, n]) =>
    `<button class="nav ${k === page ? 'on' : ''}" data-nav="${k}"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="${ICON[k]}"/></svg>${n}${k === 'rec' && rec.running ? ' <span class="rec"></span>' : ''}</button>`).join('') +
    `<div style="flex:1"></div><div class="glass" style="padding:14px"><div style="font:700 16px Bahnschrift,'Segoe UI';color:#fff;letter-spacing:.06em">PLAYER ONE</div><div class="lbl">Level ${lv} · ${rank}</div><div class="bar" style="margin:8px 0 2px"><i style="width:${pct}%;background:linear-gradient(90deg,#A855F7,var(--acc))"></i></div><div class="sub">GAMEHUB X v${esc(cfg.version || '10.0.0')} · BETA</div></div>`;
}
function bar(id, label, color) { return `<div class="lbl" style="display:flex;justify-content:space-between"><span>${label}</span><b id="${id}-t">--</b></div><div class="bar"><i id="${id}-b" style="width:0;background:${color}"></i></div>`; }
function poster(g) {
  return `<div class="poster" style="background:linear-gradient(0deg,rgba(0,0,0,.85),transparent 65%),${bg(g)}"><div class="pt">${esc(g.name)}</div><div class="lbl" style="color:#E8EAF2">${hrs(g.playtime)} · ${esc(g.source)}</div>
  <div class="acts"><button class="btn sm" data-launch="${g.id}">${g.running ? 'RUNNING' : 'PLAY'}</button><button class="btn sm ghost" data-fav="${g.id}" aria-label="Favorite">${g.favorite ? '★' : '☆'}</button><button class="btn sm ghost" data-det="${g.id}" aria-label="Game details">⚙</button><button class="btn sm ghost" data-del="${g.id}" aria-label="Remove from library">✕</button></div></div>`;
}
function gauge() {
  return `<svg width="120" height="120" viewBox="0 0 120 120" role="img" aria-label="PC power score"><circle cx="60" cy="60" r="50" fill="none" stroke="#232A3F" stroke-width="10"/><circle id="g-arc" cx="60" cy="60" r="50" fill="none" stroke="var(--acc)" stroke-width="10" stroke-linecap="round" stroke-dasharray="0 314" transform="rotate(-90 60 60)"/><text id="g-n" x="60" y="62" text-anchor="middle" fill="#fff" font-size="30" font-weight="700">--</text><text x="60" y="80" text-anchor="middle" fill="#A9B1C6" font-size="10">PC POWER</text></svg>`;
}
function recRows(list, acts) {
  return list.map(f => `<div class="item"><div><div>${esc(f.name)}</div><div class="sub">${f.kind === 'clip' ? 'Clip' : f.kind === 'import' ? 'Imported' : 'Recording'} · ${f.size_mb} MB · ${new Date(f.mtime * 1000).toLocaleString()}</div></div><div class="acts">${acts ? `<button class="btn sm ghost" data-clipit="${esc(f.path)}">CLIP IT</button>` : ''}<button class="btn sm ghost" data-delrec="${esc(f.kind + '|' + f.name)}" aria-label="Delete file">✕</button></div></div>`).join('') || '<div class="lbl">Nothing here yet.</div>';
}
function drawAch() {
  const e = $('#ach'); if (!e) return; const h = totalH();
  e.innerHTML = [['First launch', games.some(g => g.last_played)], ['10 hours', h >= 10], ['50 hours', h >= 50], ['5 games', games.length >= 5], ['First record', recList.some(f => f.kind === 'recording')], ['First clip', recList.some(f => f.kind === 'clip')]]
    .map(([t, on]) => `<div class="bdg ${on ? 'on' : ''}"><i></i>${t}</div>`).join('');
}
function showUpd(u) {
  upd = u; const m = $('#upmsg'); if (m) m.textContent = u.msg;
  const b = $('#banner'), btn = (a, t) => ` <button class="btn sm" data-act="${a}">${t}</button>`;
  if (u.state === 'available') { b.innerHTML = esc(u.msg) + btn('updl', 'DOWNLOAD'); b.className = 'show'; }
  else if (u.state === 'downloading') { b.textContent = u.msg; b.className = 'show'; }
  else if (u.state === 'ready') { b.innerHTML = esc(u.msg) + btn('upinstall', 'RESTART NOW'); b.className = 'show'; }
  else b.className = '';
  const p = $('#uppill');
  if (p) p.innerHTML = u.state === 'available' ? 'Update available ' + btn('updl', 'DOWNLOAD') : u.state === 'ready' ? 'Update ready ' + btn('upinstall', 'RESTART') : 'v' + esc(cfg.version || '') + ' · ' + (u.state === 'latest' ? 'Up to date' : u.state === 'downloading' ? esc(u.msg) : 'Beta');
}
async function loadOpt() {
  const e = $('#twl'); if (!e) return;
  try {
    const o = await api('/opt');
    e.innerHTML = o.tweaks.map(t => `<label class="item" style="cursor:pointer"><span><b>${esc(t.title)}</b><div class="sub">${esc(t.desc)}</div></span><input type="checkbox" data-tw="${t.id}" ${t.on ? 'checked' : ''} ${o.windows ? '' : 'disabled'}></label>`).join('');
    $('#tmp').textContent = o.temp_mb + ' MB of old temporary files';
  } catch (x) { e.textContent = x.message; }
}
const PAGES = {
  home() {
    const hero = [...games].sort((a, b) => (b.last_played || 0) - (a.last_played || 0))[0];
    const tile = (nav, ic, t, d) => `<button class="tile" data-nav="${nav}"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="${ICON[ic]}"/></svg><b>${t}</b><span>${d}</span></button>`;
    return {
      html: `<div class="row between"><div><h1>Welcome back, Player One</h1><div class="lbl">Your games. Your AI. Your studio.</div></div><div id="uppill" class="pill"></div></div><div class="row">
    ${hero ? `<div class="hero" style="background:linear-gradient(100deg,rgba(9,11,18,.1),rgba(9,11,18,.8)),${bg(hero)}"><div class="row" style="gap:8px"><span class="tag">${hero.last_played ? 'Continue playing' : 'Ready to play'}</span><span class="tag">${esc(hero.source)}</span><span class="tag">${esc(recProf(hero))} recording</span></div><div class="t">${esc(hero.name)}</div><div class="row" style="align-items:center"><button class="btn" data-launch="${hero.id}">PLAY NOW</button><button class="btn ghost" data-nav="opt">OPTIMIZE</button><span class="lbl" style="color:#E8EAF2">${ago(hero.last_played)}</span></div></div>`
          : `<div class="hero glass empty" style="justify-content:center"><div class="t" style="font-size:30px">No games yet</div><div><button class="btn" data-act="scan">SCAN FOR GAMES</button></div></div>`}
    <div class="glass row" style="width:350px;align-items:center">${gauge()}<div style="flex:1"><h2>System</h2>${bar('cpu', 'CPU', '#8B5CF6')}${bar('gpu', 'GPU', '#22D3EE')}${bar('ram', 'RAM', '#F472B6')}</div></div></div>
    <div class="tiles">${tile('opt', 'opt', 'Optimize PC', 'Boost FPS safely')}${tile('rec', 'rec', 'Record', 'Your own recorder')}${tile('clip', 'clip', 'Make a Short', 'Auto highlights')}${tile('ai', 'ai', 'Ask AI', 'Your game coach')}<button class="tile" data-act="overlay"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 5h18v12H3zM8 21h8"/></svg><b>In-game AI</b><span>Ctrl+Shift+G</span></button></div>
    <div class="row"><div class="glass stat"><b>${games.length}</b><span class="lbl">Games</span></div><div class="glass stat"><b>${totalH().toFixed(1)}</b><span class="lbl">Hours played</span></div><div class="glass stat"><b id="hrec">${recList.length}</b><span class="lbl">Recordings and clips</span></div><div class="glass stat"><b style="font-size:20px;line-height:36px">${esc({ silent: 'Silent', companion: 'Companion', active: 'Active' }[cfg.ai_mode] || 'Companion')}</b><span class="lbl">AI mode</span></div></div>
    <div class="row between"><h2>My library</h2><button class="btn sm ghost" data-nav="games">View all</button></div>
    <div class="grid">${games.slice(0, 5).map(poster).join('') || '<div class="lbl">Your games will appear here.</div>'}</div>
    <div class="row"><div class="glass" style="flex:1"><h2>Achievements</h2><div class="row" id="ach" style="gap:10px;flex-wrap:wrap"></div></div><div class="glass" style="flex:1"><h2>Latest clips and recordings</h2><div id="hclips"></div></div></div>`,
      after: async () => { showUpd(upd); drawAch(); await loadRecList(); drawAch(); const e = $('#hclips'); if (e) e.innerHTML = recRows(recList.slice(0, 3), false); const h = $('#hrec'); if (h) h.textContent = recList.length; }
    };
  },
  games() {
    return {
      html: `<div class="row between"><h1>My Games</h1><div class="acts"><input type="text" id="gq" placeholder="Search" aria-label="Search games" value="${esc(query)}" style="width:200px"><button class="btn sm" data-act="scan">SCAN FOR GAMES</button><button class="btn sm ghost" data-act="add">+ ADD GAME</button></div></div>
    <div class="grid" id="ggrid"></div><div class="empty" id="gempty"></div>`,
      after: () => { const draw = () => { const f = games.filter(g => g.name.toLowerCase().includes(query.toLowerCase())); $('#ggrid').innerHTML = f.map(poster).join(''); $('#gempty').textContent = f.length ? '' : 'No games found. Press Scan for games (Steam, Epic, your folders) or add one by hand.'; }; draw(); $('#gq').oninput = e => { query = e.target.value; draw(); }; }
    };
  },
  opt() {
    return {
      html: `<h1>Optimizer</h1><div class="lbl">Safe tweaks. Nothing changes without your click, every change is saved, and you can restore the original any time.</div>
    <div class="row"><div class="glass" style="flex:1.4"><div class="row between"><h2>PC tweaks</h2><div class="acts"><button class="btn sm" data-act="optall">OPTIMIZE MY PC</button><button class="btn sm ghost" data-act="optrestore">RESTORE ORIGINAL</button></div></div><div id="twl">Loading...</div></div>
    <div class="glass" style="flex:1"><h2>Free up space</h2><div class="sub">Temporary files older than 2 days. Never touches your games or documents.</div><div id="tmp" style="margin:10px 0">...</div><button class="btn sm" data-act="tempclean">CLEAN TEMP FILES</button>
    <h2 style="margin-top:18px">Per game</h2><div class="sub">In My Games, press the gear on a game to use the dedicated graphics card and turn off fullscreen optimizations for that game only.</div>
    <label style="display:flex;gap:8px;margin-top:12px"><input type="checkbox" data-chk="high_priority" ${cfg.high_priority ? 'checked' : ''}> Give the game high CPU priority when it starts</label>
    <div class="sub" style="margin-top:10px">Game Boost (closing background apps) is on the Performance page.</div></div></div>`,
      after: loadOpt
    };
  },
  perf() {
    return {
      html: `<h1>Performance</h1><div class="row"><div class="glass" style="flex:1"><h2>Live</h2>${bar('cpu', 'CPU', '#8B5CF6')}${bar('gpu', 'GPU (3D engine)', '#22D3EE')}${bar('ram', 'RAM', '#F472B6')}<canvas id="spark" width="560" height="80" style="width:100%;height:80px" aria-label="Last 2 minutes graph"></canvas></div>
    <div class="glass row" style="width:420px;align-items:center">${gauge()}<div><h2>Tier</h2><div id="prof" style="font:700 22px Bahnschrift,'Segoe UI';color:var(--acc)">--</div></div></div></div>
    <div class="row"><div class="glass" style="flex:1"><h2>Your PC</h2><div id="hw" class="lbl" style="line-height:2"></div><h2 style="margin-top:12px">Suggested settings</h2><div id="rec">--</div><div class="sub" style="margin-top:6px">Estimate from your hardware. Real FPS and frame-time capture needs a game overlay and is planned for a later update.</div></div>
    <div class="glass" style="flex:1"><h2>Game Boost</h2><div class="sub">Pick background apps to close and free RAM. Only your own apps are listed, and nothing closes without your tick and click.</div><div id="boost" style="margin:10px 0">Looking...</div><button class="btn sm" data-act="boostgo">CLOSE SELECTED</button> <button class="btn sm ghost" data-act="boostref">REFRESH</button></div></div>`,
      after: loadBoost
    };
  },
  ai() {
    return {
      html: `<div class="row between"><h1>AI Companion</h1><div class="seg" role="group" aria-label="AI mode">${['silent', 'companion', 'active'].map(m => `<button data-mode="${m}" class="${cfg.ai_mode === m ? 'a' : ''}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div></div>
    <div class="lbl">Silent: no alerts. Companion: performance and recording alerts. Active: alerts plus spoken answers. The microphone is only used when you press the mic button.</div>
    <div class="glass"><div class="row between" style="margin-bottom:10px"><div class="acts"><select id="aig" aria-label="Game">${gameOpts()}</select></div><div class="acts"><button class="btn sm ghost" data-act="overlay">IN-GAME OVERLAY (Ctrl+Shift+G)</button></div></div>
    <div class="chat" id="chat" aria-live="polite"></div>
    <div class="row" style="margin-top:12px"><input type="text" id="aiq" placeholder="Ask anything, e.g. Why is my game lagging?" aria-label="Question"><button class="btn sm" data-act="aisend">SEND</button><button class="btn sm ghost" data-act="aimic" aria-label="Voice input">MIC</button><button class="btn sm ghost" data-act="look">LOOK AT MY SCREEN</button></div>
    ${cfg.has_key ? '' : '<div class="sub" style="margin-top:8px">Basic answers work offline. Add a free Gemini API key in Settings for full AI answers.</div>'}</div>`,
      after: () => { drawChat(); $('#aiq').onkeydown = e => { if (e.key === 'Enter') sendAI(); }; }
    };
  },
  rec() {
    return {
      html: `<h1>Recorder</h1><div class="row"><div class="glass" style="flex:1;display:flex;flex-direction:column;gap:10px"><h2>Smart setup</h2>
    <div class="field"><label>Quality profile</label><select id="rp">${PROFS.map(p => `<option ${p === recProf() ? 'selected' : ''}>${p}</option>`).join('')}</select><span class="sub" id="rpi">Lightweight 720p30 · Balanced 900p30 · Quality 1080p30 · High 1080p60</span></div>
    <div class="field"><label>Game</label><select id="rg">${gameOpts()}</select></div>
    <div class="field"><label>Audio source</label><select id="ra" data-sel="audio_dev"><option value="">No audio</option></select></div>
    <div class="sub" id="rinfo">Testing encoders on your PC...</div></div>
    <div class="glass" style="flex:1"><h2>Dashboard</h2><div id="rdash"></div></div></div>
    <div class="glass"><div class="row between"><h2>Recordings and clips</h2><button class="btn sm ghost" data-act="openrec">OPEN FOLDER</button></div><div id="rlist"></div></div>`,
      after: async () => {
        drawRecDash(); await loadRecList(); $('#rlist').innerHTML = recRows(recList, true);
        try {
          recInfo = await api('/rec/info');
          $('#ra').innerHTML = '<option value="">No audio</option>' + opts(recInfo.audio, cfg.audio_dev);
          $('#rinfo').textContent = 'Best encoder: ' + (recInfo.encoders.find(e => e.code === recInfo.best)?.label || 'CPU (x264)') + ' · Working: ' + (recInfo.encoders.map(e => e.label).join(', ') || 'none') + '. Recording captures your whole screen, so play in borderless-windowed mode.';
        } catch (e) { $('#rinfo').textContent = e.message; }
      }
    };
  },
  clip() {
    const files = recList.map(f => f.path);
    if (selFile && !files.includes(selFile)) files.unshift(selFile);
    return {
      html: `<h1>ClipForge</h1>
    <div class="glass" style="display:flex;flex-direction:column;gap:10px"><h2>Auto Clips (AI)</h2>
    <div class="sub">Paste a link to YOUR video, stream replay or clip (YouTube, Kick, TikTok, Instagram, Twitch). GAMEHUB X downloads it, finds the best parts, cuts Shorts or a best-of video, and writes the title, description and hashtags. Some sites (TikTok, Instagram) may refuse links that need a login.</div>
    <div class="row"><input type="text" id="url" placeholder="https://..." aria-label="Video link"><button class="btn sm" data-act="import">IMPORT LINK</button></div>
    <label style="display:flex;gap:8px"><input type="checkbox" id="own"> I own this video or have permission to use it</label>
    <div class="row" style="flex-wrap:wrap"><select id="am" aria-label="Mode"><option value="shorts">Shorts (about 30 sec each)</option><option value="long">Best-of video (long)</option></select>
    <select id="an" aria-label="How many clips"><option value="3">3 clips</option><option value="5">5 clips</option><option value="8">8 clips</option></select>
    <select id="amin" aria-label="Long video length"><option value="3">Long: 3 min</option><option value="5" selected>Long: 5 min</option><option value="10">Long: 10 min</option></select>
    <select id="ag" aria-label="Game"><option value="">Game (optional)</option>${games.map(g => `<option>${esc(g.name)}</option>`).join('')}</select>
    <select id="ap" aria-label="Platform"><option>YouTube Shorts</option><option>YouTube</option><option>Kick</option><option>TikTok</option><option>Instagram Reels</option></select>
    <button class="btn" data-act="autopilot">AUTOPILOT</button></div>
    <div class="sub">Autopilot uses the video chosen below (imported links are chosen automatically). After it finishes, press a platform button to open its upload page, copy the text, and upload.</div></div>
    <div class="row"><div class="glass" style="flex:1;display:flex;flex-direction:column;gap:10px"><h2>1. Choose video</h2>
    <select id="cf" aria-label="Video">${files.length ? files.map(p => `<option value="${esc(p)}" ${p === selFile ? 'selected' : ''}>${esc(p.split(/[\\/]/).pop())}</option>`).join('') : '<option value="">No videos yet</option>'}</select>
    <div class="acts"><button class="btn sm ghost" data-act="browsevid">BROWSE...</button><button class="btn sm" data-act="highlights">FIND HIGHLIGHTS</button></div>
    <div class="sub">Highlights are the loudest moments (fights, explosions, reactions). It listens to the audio, no internet needed.</div><div id="hl"></div></div>
    <div class="glass" style="flex:1;display:flex;flex-direction:column;gap:10px"><h2>2. Trim and export</h2>
    <div class="row"><div class="field" style="flex:1"><label>Start (sec)</label><input type="text" id="cs" value="0"></div><div class="field" style="flex:1"><label>End (sec)</label><input type="text" id="ce" value="30"></div></div>
    <div class="field"><label>Preset</label><select id="cp"><option value="shorts">YouTube Shorts 9:16 (blurred background)</option><option value="youtube">YouTube 16:9 1080p</option><option value="kick">Kick clip 16:9 1080p</option><option value="custom">Custom size</option></select></div>
    <div class="row"><div class="field" style="flex:1"><label>Width</label><input type="text" id="cw" value="1280"></div><div class="field" style="flex:1"><label>Height</label><input type="text" id="ch" value="720"></div><div class="field" style="flex:1"><label>FPS</label><input type="text" id="cfp" value="30"></div></div>
    <div class="row"><div class="field" style="flex:1"><label>Volume (1 = same)</label><input type="text" id="cv" value="1"></div><label style="flex:1;display:flex;align-items:end;gap:8px"><input type="checkbox" id="cn"> Even out loudness</label></div>
    <button class="btn" data-act="export">EXPORT CLIP</button></div></div>
    <div class="row"><div class="glass" style="flex:1"><div class="row between"><h2>Progress and results</h2><button class="btn sm ghost" data-act="openclips">OPEN CLIPS FOLDER</button></div><div id="jobs"></div></div>
    <div class="glass" style="width:340px"><h2>Clip Mind AI</h2><div class="sub" style="margin-bottom:10px">Open your existing Clip Mind AI tool from here. Set its program path in Settings.</div><button class="btn sm" data-act="clipmind">OPEN CLIP MIND AI</button></div></div>`,
      after: () => { drawJobs(); }
    };
  },
  creator() {
    return {
      html: `<h1>Creator Center</h1><div class="row"><div class="glass" style="flex:1;display:flex;flex-direction:column;gap:10px"><h2>Title and description helper</h2>
    <div class="field"><label>Game</label><select id="crg"><option value="">Type below</option>${games.map(g => `<option>${esc(g.name)}</option>`).join('')}</select></div>
    <div class="field"><label>What happens in the video?</label><input type="text" id="crt" placeholder="e.g. 1v4 clutch on low-end laptop"></div>
    <div class="field"><label>Platform</label><select id="crp"><option>YouTube</option><option>YouTube Shorts</option><option>Kick</option></select></div>
    <button class="btn sm" data-act="crgo">GENERATE</button></div>
    <div class="glass" style="flex:1.3"><div class="row between"><h2>Result</h2><button class="btn sm ghost" data-act="crcopy">COPY</button></div><pre class="out" id="crout">Your titles, description and hashtags appear here. Nothing is uploaded anywhere.</pre></div></div>
    <div class="glass"><h2>Upload-ready library</h2><div class="sub" style="margin-bottom:6px">Clips exported from ClipForge. Upload them yourself to YouTube or Kick.</div><div id="crl"></div></div>`,
      after: async () => { await loadRecList(); $('#crl').innerHTML = recRows(recList.filter(f => f.kind === 'clip'), false); }
    };
  },
  set() {
    const f = (t, d, body) => `<div class="glass"><h2>${t}</h2>${d ? `<div class="sub" style="margin-bottom:8px">${d}</div>` : ''}${body}</div>`;
    return {
      html: `<h1>Settings</h1>${f('Look', '', `<input type="color" id="acc" value="${cfg.accent}" aria-label="Accent color">`)}
    ${f('Game folders', 'Each sub-folder inside is treated as one game. GAMEHUB X only reads these folders, never changes them.', `<div style="margin:6px 0">${cfg.folders.map((x, i) => `<div class="row between" style="margin-bottom:6px"><span>${esc(x)}</span><button class="btn sm ghost" data-rmf="${i}">Remove</button></div>`).join('') || '<span class="lbl">None added</span>'}</div><button class="btn sm" data-act="addfolder">+ ADD FOLDER</button>`)}
    ${f('Recording', 'Where recordings and clips are saved: ' + esc(cfg.rec_dir || 'Videos\\GAMEHUBX (default)'), `<div class="acts"><button class="btn sm ghost" data-act="recdir">CHANGE FOLDER</button><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-chk="auto_record" ${cfg.auto_record ? 'checked' : ''}> Start recording when I press Play</label></div>`)}
    ${f('AI (Gemini)', 'Your key is encrypted with Windows and stays on this PC. It is only used when you ask the AI something. Get a free key at aistudio.google.com.', `<div class="row"><input type="text" id="key" placeholder="${cfg.has_key ? 'Key saved. Paste a new one to replace it' : 'Paste Gemini API key'}" autocomplete="off"><button class="btn sm" data-act="savekey">SAVE KEY</button><button class="btn sm ghost" data-act="clearkey">REMOVE</button><button class="btn sm ghost" data-act="aitest">TEST AI</button></div><div class="sub" id="aitest" style="margin-top:8px"></div><div class="row" style="margin-top:10px"><input type="text" id="model" value="${esc(cfg.model)}" aria-label="Model name"><button class="btn sm ghost" data-act="savemodel">SAVE MODEL</button></div><label style="display:flex;gap:8px;margin-top:10px"><input type="checkbox" data-chk="speak" ${cfg.speak ? 'checked' : ''}> Speak answers aloud in Active mode</label><div class="sub" style="margin-top:8px">Only a key that Google accepts is saved. Press Ctrl+Shift+G while playing (borderless-windowed) to show the in-game companion. It is a separate window and never touches the game.</div>`)}
    ${f('Clip Mind AI', 'Program path: ' + esc(cfg.clipmind || 'not set'), `<button class="btn sm ghost" data-act="clipmindpath">CHOOSE PROGRAM (.exe)</button>`)}
    ${f('Updates', 'You choose when to download and when to restart.', `<label style="display:flex;gap:8px;margin-bottom:8px"><input type="checkbox" data-chk="auto_update" ${cfg.auto_update ? 'checked' : ''}> Check for updates automatically</label><div id="upmsg" class="lbl" style="margin:6px 0">${esc(upd.msg || 'Version ' + (cfg.version || ''))}</div><div class="acts"><button class="btn sm" data-act="upcheck">CHECK FOR UPDATES</button><button class="btn sm ghost" data-act="updl">DOWNLOAD</button><button class="btn sm ghost" data-act="upinstall">RESTART AND UPDATE</button></div>`)}
    ${f('Beta feedback', 'Found a problem? Describe it and create a report. Check what it says, then send it to the developer yourself. Nothing is sent automatically, and it has no keys or passwords.', `<textarea id="fb" placeholder="What happened? What were you doing?"></textarea><div class="acts" style="margin:8px 0"><button class="btn sm" data-act="fbmake">CREATE REPORT</button><button class="btn sm ghost" data-act="fbcopy">COPY</button></div><pre class="out" id="fbout"></pre>`)}
    ${f('About', '', `<div class="lbl" style="line-height:1.8">GAMEHUB X v${esc(cfg.version || '10.0.0')} (beta) · Your Games. Your AI. Your Studio.<br>Game files are never modified or deleted. Recording and microphone only run when you start them.</div>`)}`,
      after: () => { $('#acc').oninput = e => { cfg.accent = e.target.value; applyAccent(); }; $('#acc').onchange = () => api('/settings', 'POST', { accent: cfg.accent }); }
    };
  }
};
function render() {
  side();
  const p = PAGES[page]();
  $('#main').innerHTML = p.html; live();
  if (p.after) Promise.resolve(p.after()).catch(e => toast(e.message));
}
function setBar(id, v) { const b = $('#' + id + '-b'), t = $('#' + id + '-t'); if (!b) return; b.style.width = (v ?? 0) + '%'; t.textContent = v == null ? 'n/a' : Math.round(v) + '%'; }
function spark() {
  const c = $('#spark'); if (!c) return; const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
  [['cpu', '#8B5CF6'], ['gpu', '#22D3EE'], ['ram', '#F472B6']].forEach(([k, col]) => {
    x.beginPath(); x.strokeStyle = col; x.lineWidth = 2;
    hist[k].forEach((v, i) => { const px = i / 59 * c.width, py = c.height - (v ?? 0) / 100 * (c.height - 4) - 2; i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke();
  });
}
function live() {
  if (!sys) return;
  setBar('cpu', sys.cpu); setBar('gpu', sys.gpu_load); setBar('ram', sys.ram);
  const a = $('#g-arc'); if (a) { a.setAttribute('stroke-dasharray', (sys.score * 3.14) + ' 314'); $('#g-n').textContent = sys.score; }
  if ($('#prof')) {
    $('#prof').textContent = sys.profile + ' PC'; $('#rec').textContent = sys.recommendation;
    $('#hw').innerHTML = `CPU: ${esc(sys.cpu_name)} (${sys.cores} threads)<br>GPU: ${esc(sys.gpu_name)}<br>RAM: ${sys.ram_total} GB<br>Free disk: ${sys.disk_free ?? '?'} GB`;
  }
  spark();
}
function drawRecDash() {
  const e = $('#rdash'); if (!e) return;
  e.innerHTML = `<div style="margin-bottom:10px;font:700 20px Bahnschrift,'Segoe UI';color:#fff">${rec.running ? '<span class="rec"></span>RECORDING ' + fmtT(rec.elapsed) : 'Ready'}</div>
  <div class="lbl" style="line-height:1.9">Profile: ${esc(rec.profile || '-')} · Encoder: ${esc(rec.encoder || '-')}<br>FPS: ${rec.fps ?? '-'} · Dropped frames: ${rec.dropped ?? 0}<br>File size: ${rec.size_mb ?? 0} MB · Free storage: ${rec.free_gb ?? '?'} GB</div>
  ${rec.error ? `<div class="lbl" style="color:#FCA5A5;margin-top:6px">Stopped: ${esc(rec.error)}</div>` : ''}
  <div style="margin-top:12px"><button class="btn" data-act="${rec.running ? 'recstop' : 'recstart'}">${rec.running ? 'STOP' : 'START RECORDING'}</button></div>`;
}
function drawJobs() {
  const e = $('#jobs'); if (!e) return;
  const plat = [['youtube', 'YouTube'], ['kick', 'Kick'], ['tiktok', 'TikTok'], ['instagram', 'Instagram']];
  e.innerHTML = jobs.slice().reverse().map(j => `<div class="item" style="flex-direction:column;align-items:stretch"><div><b>${esc(j.preset === 'import' ? 'Import link' : j.preset === 'auto' ? 'Autopilot' : (j.out || '').split(/[\\/]/).pop())}</b></div>
    <div class="bar" style="margin:6px 0 2px"><i style="width:${j.progress}%;background:var(--acc)"></i></div><div class="sub">${j.status === 'error' ? esc(j.error) : j.status === 'done' ? esc(j.stage || 'Done') : esc(j.stage || '') + ' ' + Math.round(j.progress) + '%'}</div>
    ${(j.results || []).map((r, k) => `<div class="glass" style="margin-top:10px;padding:12px"><b>${esc(r.name)}</b> <span class="sub">${fmtT(r.start)} - ${fmtT(r.end)}</span><pre class="out" style="margin:8px 0;font-size:12px">${esc(r.text)}</pre>
      <div class="acts"><button class="btn sm ghost" data-cpy="${j.id}|${k}">COPY TEXT</button>${plat.map(([p, n]) => `<button class="btn sm" data-pub="${p}|${j.id}|${k}">${n}</button>`).join('')}</div></div>`).join('')}</div>`).join('') || '<div class="lbl">No exports yet.</div>';
}
function drawChat() {
  const e = $('#chat'); if (!e) return;
  e.innerHTML = aiLog.map(m => `<div class="msg ${m.r === 'u' ? 'u' : ''}">${esc(m.t)}${(m.ag || []).map(a => `<span class="chip">${esc(a)}</span>`).join('')}</div>`).join('') || '<div class="lbl">Hi! Ask me about performance, recording settings, missions or bosses.</div>';
  e.scrollTop = e.scrollHeight;
}
function applyAccent() { document.documentElement.style.setProperty('--acc', cfg.accent); }
async function load() { try { games = await api('/games'); } catch (e) { toast(e.message); } }
async function refresh() { await load(); render(); }
async function loadRecList() { try { recList = await api('/rec/list'); } catch (e) { } }
async function loadBoost() {
  const e = $('#boost'); if (!e) return;
  try { const l = await api('/boost'); e.innerHTML = l.map(a => `<label class="item" style="cursor:pointer"><span><input type="checkbox" data-bn="${esc(a.name)}"> ${esc(a.name)} ${a.count > 1 ? '(x' + a.count + ')' : ''}</span><span class="lbl">${a.mb} MB</span></label>`).join('') || '<span class="lbl">No heavy background apps found.</span>'; } catch (x) { e.textContent = x.message; }
}
async function sendAI() {
  const q = $('#aiq'), t = q.value.trim(); if (!t) return; q.value = '';
  const hist8 = aiLog.filter(m => m.t && !m.bad).slice(-8).map(m => ({ role: m.r === 'u' ? 'user' : 'model', text: m.t }));
  aiLog.push({ r: 'u', t }); aiLog.push({ r: 'm', t: 'Thinking...' }); drawChat();
  try {
    const r = await api('/ai/chat', 'POST', { message: t, history: hist8, game_id: +($('#aig')?.value) || null });
    aiLog[aiLog.length - 1] = { r: 'm', t: r.reply, ag: r.agents, bad: r.error }; drawChat();
    if (cfg.ai_mode === 'active' && cfg.speak && window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(r.reply.slice(0, 500)));
  } catch (e) { aiLog[aiLog.length - 1] = { r: 'm', t: e.message, bad: true }; drawChat(); }
}
async function lookAI() {
  const img = await window.gx.capture(); if (!img) return toast('Could not capture the screen');
  const q = $('#aiq'), t = (q && q.value.trim()) || 'What is happening and what should I do?'; if (q) q.value = '';
  const h8 = aiLog.filter(m => m.t && !m.bad).slice(-8).map(m => ({ role: m.r === 'u' ? 'user' : 'model', text: m.t }));
  aiLog.push({ r: 'u', t: t + ' (screenshot shared)' }); aiLog.push({ r: 'm', t: 'Looking...' }); drawChat();
  try { const r = await api('/ai/vision', 'POST', { message: t, image: img, history: h8 }); aiLog[aiLog.length - 1] = { r: 'm', t: r.reply, ag: r.agents, bad: r.error }; }
  catch (e) { aiLog[aiLog.length - 1] = { r: 'm', t: e.message, bad: true }; }
  drawChat();
}
function mic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast('Voice input is not available in this build. Please type your question.');
  const r = new SR(); r.lang = 'en-US';
  r.onresult = e => { $('#aiq').value = e.results[0][0].transcript; sendAI(); };
  r.onerror = () => toast('Voice input did not work here. Please type your question.');
  r.start(); toast('Listening...');
}
async function startRec(g) {
  const prof = $('#rp')?.value || recProf(g), game = g ? g.name : ($('#rg')?.selectedOptions[0]?.text || 'Capture');
  rec = await api('/rec/start', 'POST', { profile: prof, game: game === 'No game' ? 'Capture' : game, audio: $('#ra')?.value ?? cfg.audio_dev }); drawRecDash(); side();
}
function details(id) {
  const g = games.find(x => x.id == id); if (!g) return;
  $('#modal').innerHTML = `<div class="modal" role="dialog" aria-label="Game details"><div class="glass"><h2>${esc(g.name)}</h2>
  <div class="field"><label>Launch arguments</label><input type="text" id="ma" value="${esc(g.args || '')}" placeholder="e.g. -windowed -novid"></div>
  <div class="field"><label>Recording profile</label><select id="mp"><option value="">Automatic for my PC</option>${PROFS.map(p => `<option ${g.rec_profile === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
  <div class="field"><label>Notes</label><textarea id="mn">${esc(g.notes || '')}</textarea></div>
  <div class="field"><label>Optimize this game</label><label><input type="checkbox" id="mgpu"> Use the dedicated graphics card (if you have one)</label><label><input type="checkbox" id="mfso"> Turn off fullscreen optimizations</label><div class="acts"><button class="btn sm" data-gopt="${g.id}">APPLY</button><button class="btn sm ghost" data-goptr="${g.id}">RESTORE</button></div></div>
  <div class="acts"><button class="btn sm" data-msave="${g.id}">SAVE</button><button class="btn sm ghost" data-mcover="${g.id}">SET COVER IMAGE</button><button class="btn sm ghost" data-mclose="1">CLOSE</button></div>
  <div class="sub">${esc(g.source)} · ${esc(g.exe || g.folder || '')}</div></div></div>`;
  api('/opt/game/' + g.id).then(o => { $('#mgpu').checked = o.gpu; $('#mfso').checked = o.fso; }).catch(() => { });
}
const pick = k => window.gx.pickFile(k);
const H = {
  nav: async v => { page = v; await load(); render(); },
  launch: async v => { await api(`/games/${v}/launch`, 'POST'); toast('Launching game...'); const g = games.find(x => x.id == v); if (cfg.auto_record && !rec.running) setTimeout(() => startRec(g).catch(e => toast(e.message)), 6000); setTimeout(refresh, 1500); },
  fav: async v => { await api(`/games/${v}/favorite`, 'POST'); refresh(); },
  del: async v => { if (confirm('Remove from library? Game files are NOT deleted.')) { await api(`/games/${v}`, 'DELETE'); refresh(); } },
  det: v => details(v),
  gopt: async v => { await api('/opt/game/' + v, 'POST', { gpu: $('#mgpu').checked, fso: $('#mfso').checked }); toast('Game optimized. You can restore it any time.'); },
  goptr: async v => { await api('/opt/game/' + v, 'POST', { restore: true }); $('#mgpu').checked = false; $('#mfso').checked = false; toast('Original settings restored'); },
  mclose: () => { $('#modal').innerHTML = ''; },
  msave: async v => { await api(`/games/${v}`, 'PATCH', { args: $('#ma').value, rec_profile: $('#mp').value, notes: $('#mn').value }); $('#modal').innerHTML = ''; toast('Saved'); refresh(); },
  mcover: async v => { const p = await pick('image'); if (p) { await api(`/games/${v}/cover`, 'POST', { path: p }); coverV++; $('#modal').innerHTML = ''; refresh(); } },
  mode: async v => { cfg.ai_mode = v; await api('/settings', 'POST', { ai_mode: v }); render(); },
  rmf: async v => { cfg.folders.splice(+v, 1); await api('/settings', 'POST', { folders: cfg.folders }); render(); },
  clipit: v => { selFile = v; page = 'clip'; render(); },
  delrec: async v => { const [kind, name] = v.split('|'); if (confirm('Delete this file from your PC?')) { await api('/rec/delete', 'POST', { kind, name }); await loadRecList(); render(); } },
  cpy: async v => { const [id, k] = v.split('|'); await navigator.clipboard.writeText(jobs.find(x => x.id === id).results[+k].text); toast('Text copied'); },
  pub: async v => { const [p, id, k] = v.split('|'), r = jobs.find(x => x.id === id).results[+k]; await navigator.clipboard.writeText(r.text); await api('/clip/publish', 'POST', { platform: p, file: r.file }); toast('Text copied. Upload the file shown in Explorer on the page that opened.'); },
  hlx: async v => { const [s, e, p] = v.split(','); $('#cs').value = s; $('#ce').value = e; $('#cp').value = p; await H.act('export'); },
  act: async v => {
    if (v === 'scan') { toast('Scanning...'); const r = await api('/scan', 'POST'); toast(`Found ${r.found} games, ${r.new} new`); refresh(); }
    else if (v === 'add') { const p = await pick('exe'); if (p) { await api('/games', 'POST', { exe: p }); refresh(); } }
    else if (v === 'addfolder') { const f = await window.gx.pickFolder(); if (f) { cfg.folders.push(f); await api('/settings', 'POST', { folders: cfg.folders }); render(); } }
    else if (v === 'boostref') loadBoost();
    else if (v === 'boostgo') { const n = [...document.querySelectorAll('[data-bn]:checked')].map(x => x.dataset.bn); if (!n.length) return toast('Tick the apps you want to close'); const r = await api('/boost/close', 'POST', { names: n }); toast(`Closed ${r.closed} processes`); setTimeout(loadBoost, 1200); }
    else if (v === 'aisend') sendAI();
    else if (v === 'aimic') mic();
    else if (v === 'recstart') await startRec(null);
    else if (v === 'recstop') { toast('Saving recording...'); rec = await api('/rec/stop', 'POST'); await loadRecList(); drawRecDash(); side(); if ($('#rlist')) $('#rlist').innerHTML = recRows(recList, true); }
    else if (v === 'openrec') api('/rec/open', 'POST', {});
    else if (v === 'openclips') api('/rec/open', 'POST', { kind: 'clip' });
    else if (v === 'browsevid') { const p = await pick('video'); if (p) { selFile = p; render(); } }
    else if (v === 'highlights') {
      const f = $('#cf').value; if (!f) return toast('Choose a video first'); selFile = f; $('#hl').textContent = 'Listening for the best moments...';
      const r = await api('/clip/highlights', 'POST', { file: f, count: 5 });
      $('#hl').innerHTML = r.clips.map(c => `<div class="item"><div>${fmtT(c.start)} - ${fmtT(c.end)} <span class="sub">intensity ${c.score}%</span></div><div class="acts"><button class="btn sm" data-hlx="${c.start},${c.end},shorts">SHORTS</button><button class="btn sm ghost" data-hlx="${c.start},${c.end},youtube">16:9</button></div></div>`).join('') || '<div class="lbl">No clear highlights found. Trim by hand on the right.</div>';
    }
    else if (v === 'export') {
      const file = $('#cf')?.value; if (!file) return toast('Choose a video first');
      await api('/clip/export', 'POST', { file, start: +$('#cs').value, end: +$('#ce').value, preset: $('#cp').value, volume: +$('#cv').value || 1, normalize: $('#cn').checked, w: +$('#cw').value, h: +$('#ch').value, fps: +$('#cfp').value });
      toast('Exporting...'); jobs = await api('/clip/jobs'); drawJobs();
    }
    else if (v === 'clipmind') await api('/clip/clipmind', 'POST');
    else if (v === 'import') { await api('/clip/import', 'POST', { url: $('#url').value, own: $('#own').checked }); toast('Importing...'); jobs = await api('/clip/jobs'); drawJobs(); }
    else if (v === 'autopilot') {
      const file = $('#cf')?.value; if (!file) return toast('Import a link or choose a video first');
      await api('/clip/autopilot', 'POST', { file, mode: $('#am').value, count: +$('#an').value, minutes: +$('#amin').value, game: $('#ag').value, platform: $('#ap').value });
      toast('Autopilot started'); jobs = await api('/clip/jobs'); drawJobs();
    }
    else if (v === 'clipmindpath') { const p = await pick('exe'); if (p) { cfg.clipmind = p; await api('/settings', 'POST', { clipmind: p }); render(); } }
    else if (v === 'recdir') { const f = await window.gx.pickFolder(); if (f) { cfg.rec_dir = f; await api('/settings', 'POST', { rec_dir: f }); render(); } }
    else if (v === 'savekey') { const k = $('#key').value.trim(); if (!k) return toast('Paste your key first'); await api('/settings', 'POST', { gemini_key: k }); cfg.has_key = true; toast('Key saved securely'); render(); }
    else if (v === 'clearkey') { await api('/settings', 'POST', { gemini_key: '' }); cfg.has_key = false; toast('Key removed'); render(); }
    else if (v === 'aitest') { const o = $('#aitest'); o.textContent = 'Testing...'; const r = await api('/ai/test', 'POST', {}); o.textContent = r.ok ? 'AI works. Answered by: ' + r.model_used : r.text; }
    else if (v === 'savemodel') { cfg.model = $('#model').value.trim() || 'gemini-flash-latest'; await api('/settings', 'POST', { model: cfg.model }); toast('Model saved'); }
    else if (v === 'crgo') {
      const out = $('#crout'); out.textContent = 'Writing...';
      const r = await api('/ai/creator', 'POST', { game: $('#crg').value, topic: $('#crt').value, platform: $('#crp').value });
      out.textContent = r.text + (r.note ? '\n\n' + r.note : '');
    }
    else if (v === 'upcheck') { upd = await window.gx.checkUpdate(); const m = $('#upmsg'); if (m) m.textContent = upd.msg || 'Checking...'; }
    else if (v === 'upinstall') await window.gx.installUpdate();
    else if (v === 'updl') await window.gx.downloadUpdate();
    else if (v === 'overlay') window.gx.toggleOverlay();
    else if (v === 'look') await lookAI();
    else if (v === 'optall') { for (const id of ['gamemode', 'gamedvr', 'power']) { try { await api('/opt/toggle', 'POST', { id, on: true }); } catch (e) { toast(e.message); } } toast('Optimized. You can restore the original any time.'); loadOpt(); }
    else if (v === 'optrestore') { await api('/opt/restore', 'POST', {}); toast('Original settings restored'); loadOpt(); }
    else if (v === 'tempclean') { if (confirm('Delete temporary files older than 2 days?')) { const r = await api('/opt/temp', 'POST', {}); toast('Freed ' + r.freed_mb + ' MB'); loadOpt(); } }
    else if (v === 'ack') { await api('/settings', 'POST', { seen_version: cfg.version }); cfg.seen_version = cfg.version; $('#modal').innerHTML = ''; }
    else if (v === 'retry') location.reload();
    else if (v === 'copylog') { await navigator.clipboard.writeText($('#elog').textContent); toast('Copied. Send it to the developer'); }
    else if (v === 'fbmake') { const r = await api('/report', 'POST', { note: $('#fb').value }); $('#fbout').textContent = r.text; toast('Report saved on your Desktop as GAMEHUBX_report.txt'); }
    else if (v === 'fbcopy') { const t = $('#fbout').textContent; if (!t) return toast('Create the report first'); await navigator.clipboard.writeText(t); toast('Copied. Paste it in your message to the developer'); }
    else if (v === 'crcopy') { await navigator.clipboard.writeText($('#crout').textContent); toast('Copied'); }
  }
};
const SEL = Object.keys(H).map(k => `[data-${k}]`).join(',');
document.addEventListener('click', async e => {
  const t = e.target.closest(SEL); if (!t) return;
  for (const k of Object.keys(H)) if (k in t.dataset) { try { await H[k](t.dataset[k], t); } catch (err) { toast(err.message); } break; }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.chk) { cfg[t.dataset.chk] = t.checked; api('/settings', 'POST', { [t.dataset.chk]: t.checked }).catch(e => toast(e.message)); if (t.dataset.chk === 'auto_update') window.gx.setAutoUpdate(t.checked); }
  if (t.dataset.tw) api('/opt/toggle', 'POST', { id: t.dataset.tw, on: t.checked }).then(loadOpt).catch(e => { toast(e.message); loadOpt(); });
  if (t.dataset.sel) { cfg[t.dataset.sel] = t.value; api('/settings', 'POST', { [t.dataset.sel]: t.value }); }
});

(async function start() {
  $('#main').innerHTML = '<div class="glass empty"><h1>Starting GAMEHUB X...</h1><p>Getting the engine ready. The first start can take up to a minute.</p></div>';
  for (let i = 0; i < 120; i++) {
    try { await api('/health'); break; }
    catch (e) { if (i % 3 === 2) { const s = await window.gx.engineState().catch(() => null); if (s && !s.alive && s.restarts >= 3) break; } await new Promise(r => setTimeout(r, 1000)); }
  }
  try { cfg = await api('/settings'); applyAccent(); await load(); if (!games.length) { await api('/scan', 'POST'); await load(); } } catch (e) { toast('Backend not ready: ' + e.message); }
  if (window.gx.onUpdate) window.gx.onUpdate(showUpd);
  if (!cfg.version) { $('#main').innerHTML = '<div class="glass empty"><h1>GAMEHUB X could not start its engine</h1><p>Close the app and open it again. If it keeps happening, restart your PC. Your antivirus may be blocking backend.exe. Details are saved in %APPDATA%\\GAMEHUBX\\backend.log</p><button class="btn" data-act="retry">TRY AGAIN</button> <button class="btn ghost" data-act="copylog">COPY ERROR DETAILS</button><pre class="out" id="elog" style="text-align:left;max-height:230px;overflow:auto;font-size:11px;margin-top:14px"></pre></div>'; $('#elog').textContent = await window.gx.engineLog().catch(() => ''); return; }
  render(); let n = 0;
  if (cfg.seen_version !== cfg.version) $('#modal').innerHTML = '<div class="modal" role="dialog" aria-label="Beta notice"><div class="glass"><h2>Welcome to GAMEHUB X BETA</h2><div style="line-height:1.6">This is a <b>beta</b> version. It works, but you may find bugs, and things can change.<br><br>Please try the features and tell us what feels wrong. If something breaks: <b>Settings &gt; Beta feedback &gt; Create report</b>, then send it to the developer.<br><br>Updates arrive here automatically. GAMEHUB X never changes or deletes your game files. Recording, screenshots and the microphone only work when you press the button.</div><div class="acts"><button class="btn" data-act="ack">GOT IT</button></div></div></div>';
  setInterval(async () => {
    n++;
    try {
      if (n % 2 === 0) { sys = await api('/system'); ['cpu', 'gpu', 'ram'].forEach(k => { hist[k].push(k === 'gpu' ? sys.gpu_load : sys[k]); if (hist[k].length > 60) hist[k].shift(); }); live(); }
      if (page === 'rec' || rec.running) { const was = rec.running; rec = await api('/rec/status'); if (page === 'rec') drawRecDash(); if (was !== rec.running) side(); }
      if (page === 'clip' || jobs.some(j => j.status === 'running')) {
        jobs = await api('/clip/jobs'); drawJobs();
        const done = jobs.find(j => j.preset === 'import' && j.status === 'done' && !seenJobs[j.id]);
        if (done) { seenJobs[done.id] = 1; selFile = done.out; toast('Video imported. Press AUTOPILOT to make clips.'); if (page === 'clip') render(); }
      }
      if (n % 10 === 0 && cfg.ai_mode !== 'silent') (await api('/ai/tips')).forEach(t => { if (!tipSeen[t.id] || Date.now() - tipSeen[t.id] > 300000) { tipSeen[t.id] = Date.now(); toast('Companion: ' + t.text); if (cfg.ai_mode === 'active' && cfg.speak && window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(t.text)); } });
      if (n % 30 === 0 && (page === 'home' || page === 'games') && !$('#gq')?.matches(':focus')) { await load(); render(); }
    } catch (e) { }
  }, 1000);
})();
