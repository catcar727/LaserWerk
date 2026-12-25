/* LaserWerk – eigene Steuerung für Huepar-Kreuzlinienlaser (S02CG · S03CG · S03DG · S04CG)
   Aufbau wie WetterWerk / Tourwerk / MuskelWerk / FunkStille */
'use strict';
const N = window.N || null;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const VER = N ? N.version() : '3.4';
const APP = 'LaserWerk', UPD_REPO = 'catcar727/laserwerk';
const UPD_URL = 'https://raw.githubusercontent.com/' + UPD_REPO + '/main/latest.json';
const LS = {
  get(k, d) { try { const v = localStorage.getItem('lw_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('lw_' + k, JSON.stringify(v)); } catch (e) {} }
};
const cfg = Object.assign({model: 'S04CG', autoConnect: true, lastAddr: '', lastName: '', query: false, keepScreen: true,
  autoUpdate: true, bubble: true, writeChar: '', haptic: true, logAll: false, tiltMax: 4}, LS.get('cfg', {}));
if (!LS.get('mig11', false)) { cfg.query = false; LS.set('mig11', true); }
const saveCfg = () => LS.set('cfg', cfg);
let toastT;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), 2400); }
$$('.vlabel').forEach(e => e.textContent = VER);
const buzz = () => { if (cfg.haptic && navigator.vibrate) try { navigator.vibrate(12); } catch (e) {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ================= Protokoll ================= */
/* Huepar S-Serie (aus der Huepar-App 3.2.029 und dem Protokoll eines S03CG):
   Senden:   DB <Länge> <Daten> AA <CRC-8 über alles davor>              (Polynom 0x07)
   Empfang:  DB 0F 01 EB <float X> <float Y> FF 01 10 <Zustand> 01 AA <CRC-8 ohne AA>
   Tasten:   DB 02 01 0n schaltet eine Linie um, DB 03 01 05 01 eine Zusatzfunktion */
const hex2 = n => ('0' + (n & 255).toString(16)).slice(-2).toUpperCase();
const clean = h => String(h || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
function crc8(hex) {
  let c = 0;
  for (let i = 0; i < hex.length; i += 2) {
    c ^= parseInt(hex.substr(i, 2), 16);
    for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 255 : (c << 1) & 255;
  }
  return c;
}
const frame = body => { const h = 'DB' + clean(body) + 'AA'; return h + hex2(crc8(h)); };
function frameOk(h) {
  h = clean(h);
  if (h.length < 8 || !h.startsWith('DB') || h.substr(-4, 2) !== 'AA') return false;
  const c = parseInt(h.slice(-2), 16);
  return crc8(h.slice(0, -2)) === c || crc8(h.slice(0, -4)) === c;
}
const spaced = h => clean(h).replace(/(..)(?=.)/g, '$1 ');
const f32 = (h, o) => { const b = new DataView(new ArrayBuffer(4)); for (let i = 0; i < 4; i++) b.setUint8(i, parseInt(h.substr(o + i * 2, 2), 16)); return b.getFloat32(0, true); };
/* Statusmeldung zerlegen */
function parseStatus(h) {
  if (!/^DB0F01EB/.test(h) || h.length < 38) return null;
  const x = f32(h, 8), y = f32(h, 16);
  return {x, y, sig: h.substr(24, 10), mask: parseInt(h.substr(30, 2), 16), tail: h.substr(24, 6) + '|' + h.substr(32, 2)};
}

/* Befehls-Katalog */
const RAW = 'DB020101 DB020102 DB020103 DB020104 DB03010501 DB03010500 DB0200ED DB0301E300 DB0301E301 DB0301E302 DB0301E400 DB0301E401 DB0301E402 DB0301E500 DB0301E501 DB0301E502 DB0301EB14 ' +
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14].map(c => 'DB0401EC' + hex2(c) + '00 DB0401EC' + hex2(c) + '01').join(' ') + ' ' +
  'DBA00100 DBA00101 DBA00102 DBA00103 DBA001FF DBA00200 DBA00201 DBA00202 DBA00300 DBA00301 DBA00400 DBA00401 DBA00500 DBA00501 DBA00502 DBA00600 DBA00601 DBA00602 DBA00700 DBA00701 DBA00800 DBA00801 DBA00900 DBA00901 DBA00A00 DBA00A01 DBA00B00 DBA00B01 DBA00C00 DBA00C01 DBA01700 DBA01701 DBA0CC00 DBA0CC01 DBA0CC02 DBA0CC03 DBA0CC04 DBA0CC05 DBA0CC06 DBA0D001 ' +
  'DBA100 DBA101 DBA107 DBA110 DBA111 DBA112 DBA113 DBA116 DBA118';
const CATALOG = RAW.split(' ').filter(Boolean).map(r => {
  const body = r.slice(2), f = frame(body);
  let grp, hint = '';
  if (/^0201/.test(body) || body.startsWith('030105')) { grp = 'Tasten (S-Serie)'; hint = body.startsWith('0201') ? 'Taste ' + parseInt(body.substr(4, 2), 16) : 'Zusatzfunktion 05 = ' + body.substr(6, 2); }
  else if (/^03|^0200/.test(body)) { grp = 'Einstellungen (S-Serie)'; hint = body === '0200ED' ? 'Abfrage ED' : 'Einstellung ' + body.substr(4, 2) + ' = ' + body.substr(6, 2); }
  else if (body.startsWith('0401EC')) { grp = 'Andere Modelle'; hint = 'Kanal ' + parseInt(body.substr(6, 2), 16) + ' · ' + (body.endsWith('01') ? 'an' : 'aus'); }
  else if (body.startsWith('A1')) { grp = 'Andere Modelle'; hint = 'Abfrage ' + body.substr(2, 2); }
  else { grp = 'Andere Modelle'; hint = 'Funktion ' + body.substr(2, 2) + ' = ' + body.substr(4, 2); }
  return {f, body, grp, hint};
});

/* ================= Modelle, Tasten, Aktionen ================= */
const MODELS = {
  S02CG: ['Horizontal 360°', 'Vertikal 360°'],
  S03CG: ['Horizontal 360°', 'Vertikal vorne', 'Vertikal seitlich'],
  S03DG: ['Horizontal 360°', 'Vertikal vorne', 'Vertikal seitlich'],
  S04CG: ['Horizontal oben', 'Horizontal unten', 'Vertikal vorne', 'Vertikal seitlich']
};
const lineNames = () => (LS.get('lineNames', null) || {})[cfg.model] || MODELS[cfg.model] || MODELS.S03CG;
const nLines = () => lineNames().length;
const FUNC_NAMES = ['Puls (Empfänger)', 'Neigungsmodus', 'Helligkeit', 'Ton', 'Sperre', 'Strahl-Modus'];
/* Umschalt-Tasten: c = Befehl ohne DB/AA, bit = Zustands-Bit in der Statusmeldung, role line/func */
function defaultToggles() {
  if (nLines() >= 4) return [
    {c: '020102', role: 'line', li: 0, bit: 0x04},
    {c: '020101', role: 'line', li: 1, bit: null},
    {c: '020103', role: 'line', li: 2, bit: 0x02},
    {c: '020104', role: 'line', li: 3, bit: 0x08},
    {c: '03010501', role: 'func', n: 'Puls', bit: 0x40}
  ];
  return [
    {c: '020102', role: 'line', li: 0, bit: 0x04},
    {c: '020103', role: 'line', li: 1, bit: 0x02},
    {c: '020104', role: 'line', li: 2, bit: 0x08},
    {c: '03010501', role: 'func', n: 'Zusatzfunktion', bit: 0x40},
    {c: '020101', role: 'func', n: 'Taste 1', bit: null}
  ].slice(0, nLines() + 2);
}
/* 1.2: Chris' Laser hat 4 Linien – S03CG war nur die Vorgabe */
if (!LS.get('mig12', false)) { if (cfg.model === 'S03CG') cfg.model = 'S04CG'; LS.set('mig12', true); saveCfg(); LS.set('toggles', null); LS.set('tgChecked', false); }
let toggles = LS.get('toggles', null) || defaultToggles();
toggles.forEach(t => { if (t.c === '03010501' && t.n === 'Zusatzfunktion') t.n = 'Puls'; });
let tgChecked = LS.get('tgChecked', false);
function setModel(m) { cfg.model = m; saveCfg(); if (!tgChecked) { toggles = defaultToggles(); saveTg(); } }
const saveTg = () => { LS.set('toggles', toggles); LS.set('tgChecked', tgChecked); };
const lineTg = i => toggles.find(t => t.role === 'line' && t.li === i);
const funcTgs = () => toggles.filter(t => t.role === 'func');

/* Weitere Einzelbefehle (Helligkeit, Ton …), per Lernen zugeordnet */
let map = LS.get('map11', {});
const saveMap = () => LS.set('map11', map);
const ONESHOT = [['bright_up', 'Heller'], ['bright_down', 'Dunkler'], ['beep_on', 'Ton an'], ['beep_off', 'Ton aus'], ['power_off', 'Ausschalten'], ['custom1', 'Eigene Taste 1'], ['custom2', 'Eigene Taste 2']];
const oneLabel = k => (ONESHOT.find(x => x[0] === k) || [0, k])[1];
const MUS = {'mus:toggle': 'Musik Play/Pause', 'mus:next': 'Musik nächster Titel', 'mus:prev': 'Musik vorheriger Titel', 'mus:volUp': 'Musik lauter', 'mus:volDown': 'Musik leiser'};
const actLabel = k => {
  if (k.startsWith('scene:')) { const s = scenes.find(x => x.id === k.slice(6)); return 'Szene ' + (s ? s.n : '?'); }
  let m = /^toggle_line(\d)$/.exec(k); if (m) return (lineNames()[m[1] - 1] || 'Linie ' + m[1]) + ' umschalten';
  m = /^func:(.+)$/.exec(k); if (m) { const t = toggles.find(x => x.c === m[1]); return (t ? t.n : 'Funktion') + ' umschalten'; }
  if (MUS[k]) return MUS[k];
  return {toggle_all: 'Alle Linien umschalten', all_on: 'Alle Linien an', all_off: 'Alle Linien aus', timer: 'Auto-Aus starten/stoppen'}[k] || oneLabel(k);
};
function keyActions() {
  return lineNames().map((n, i) => ['toggle_line' + (i + 1), n + ' umschalten'])
    .concat([['toggle_all', 'Alle Linien umschalten'], ['all_on', 'Alle Linien an'], ['all_off', 'Alle Linien aus']],
      funcTgs().map(t => ['func:' + t.c, t.n + ' umschalten']),
      ONESHOT.filter(o => map[o[0]]), [['timer', 'Auto-Aus starten/stoppen']],
      scenes.map(s => ['scene:' + s.id, 'Szene ' + s.n]), Object.entries(MUS));
}

/* ================= Zustand ================= */
let conn = 'off';          // off · scan · connecting · on
let devInfoBle = null, battery = null, rxCount = 0, lastRx = '', lastRxAt = 0, lastTxAt = 0;
let found = [];
let mask = null, tilt = null, lastSig = '', statusAt = 0;
let local = LS.get('localLines', [false, false, false, false]); // Ersatz, solange keine Statusmeldung kommt
let scenes = LS.get('scenes', []);
let keys = LS.get('keys', {});       // Tastencode → Aktion
let rxKeys = LS.get('rxKeys', {});   // Laser-Ereignis → Aktion
let obs = LS.get('obs', {});         // beobachtet: Befehl → Bit
let notes = LS.get('notes', []);
let log = [];
let timerEnd = 0;
let pending = null;                  // {c, t, m0}
function addLog(kind, text) {
  log.push([Date.now(), kind, text]); if (log.length > 500) log.shift();
  if (view === 'learn') renderConsole();
}
const live = () => mask != null && Date.now() - statusAt < 4000;
const bitOn = b => b != null && mask != null && !!(mask & b);
function lineOn(i) { const t = lineTg(i); if (t && t.bit != null && mask != null) return bitOn(t.bit); return !!local[i]; }
function funcOn(t) { return t.bit != null && bitOn(t.bit); }

/* ================= Senden ================= */
function sendHex(h, why) {
  h = clean(h);
  if (!h) return false;
  addLog('tx', spaced(h) + (why ? '  · ' + why : ''));
  lastTxAt = Date.now();
  if (!N) return true;
  if (conn !== 'on') { toast('Laser ist nicht verbunden'); return false; }
  return N.write(h);
}
function sendToggle(t, why) {
  pending = {c: t.c, t: Date.now(), m0: mask};
  const ok = sendHex(frame(t.c), why);
  if (ok && !N) { /* Demo: Zustand simulieren */ if (t.bit != null) { mask = (mask || 0) ^ t.bit; statusAt = Date.now(); onState(); } }
  return ok;
}
async function doAction(k) {
  buzz();
  if (k.startsWith('scene:')) return applyScene(k.slice(6));
  if (k.startsWith('mus:')) return music(k.slice(4));
  let m = /^toggle_line(\d)$/.exec(k);
  if (m) return setLine(+m[1] - 1, !lineOn(+m[1] - 1));
  m = /^func:(.+)$/.exec(k);
  if (m) { const t = toggles.find(x => x.c === m[1]); if (t) sendToggle(t, t.n); return; }
  switch (k) {
    case 'toggle_all': return setAll(![...Array(nLines()).keys()].some(lineOn));
    case 'all_on': return setAll(true);
    case 'all_off': return setAll(false);
    case 'timer': return timerEnd ? stopTimer() : startTimer(LS.get('timerMin', 20));
  }
  if (!map[k]) { toast(actLabel(k) + ' ist noch nicht angelernt'); return; }
  sendHex(map[k], actLabel(k));
}
function setLine(i, on) {
  const t = lineTg(i);
  if (!t) { toast((lineNames()[i] || 'Linie') + ' hat noch keine Taste'); return false; }
  if (lineOn(i) === on && (live() || !N)) { renderLaser(); return false; }
  const ok = sendToggle(t, lineNames()[i] + (on ? ' an' : ' aus'));
  if (ok && (mask == null || t.bit == null)) { local[i] = on; LS.set('localLines', local); }
  renderLaser(); renderHero();
  return ok;
}
async function setAll(on) {
  for (let i = 0; i < nLines(); i++) { if (setLine(i, on)) await sleep(260); }
}
/* Funktion auf Zielzustand bringen */
async function setFunc(t, on) { if (t.bit == null) return sendToggle(t, t.n); if (funcOn(t) !== on) sendToggle(t, t.n + (on ? ' an' : ' aus')); }

/* ================= Statusmeldungen ================= */
function onState() {
  if (pending && pending.m0 != null && mask !== pending.m0 && Date.now() - pending.t < 1800) {
    const d = mask ^ pending.m0;
    if (d && !(d & (d - 1))) {
      obs[pending.c] = d; LS.set('obs', obs);
      const t = toggles.find(x => x.c === pending.c); if (t && t.bit !== d) { t.bit = d; saveTg(); }
      if (assistant && assistant.wait) assistantSaw(d);
    }
    pending = null;
  }
  if (view === 'laser') renderLaser();
  renderHero();
}

/* ================= Szenen ================= */
async function applyScene(id) {
  const s = scenes.find(x => x.id === id); if (!s) return;
  for (let i = 0; i < nLines(); i++) { if (setLine(i, !!s.l[i])) await sleep(260); }
  for (const [c, on] of Object.entries(s.f || {})) { const t = toggles.find(x => x.c === c); if (t && t.bit != null && funcOn(t) !== on) { sendToggle(t, t.n); await sleep(260); } }
  if (s.t) startTimer(s.t);
  renderHero('Szene „' + s.n + '“ ist aktiv.');
}
function saveScene() {
  openSheet('Szene speichern', `<p>Speichert die aktuellen Linien und Zusatzfunktionen als Szene. Du rufst sie mit einem Tipp oder einer Fernbedienungs-Taste ab.</p>
  <input class="inp" id="scName" placeholder="Name, z. B. Fliesen Bad" maxlength="28">
  <div class="fb-l">Auto-Aus mitspeichern</div>
  <div class="chips" id="scT">${[0, 10, 20, 30, 60].map(m => `<button class="chip ${m ? '' : 'on'}" data-m="${m}">${m ? m + ' Min' : 'nein'}</button>`).join('')}</div>
  <div class="fb-l">Vorschläge</div><div class="chips" id="scSug">${['Fliesen', 'Trockenbau', 'Bilder aufhängen', 'Küche', 'Steckdosen', 'Decke abhängen'].map(t => `<button class="chip" data-s="${t}">${t}</button>`).join('')}</div>
  <button class="btn solid wide" id="scGo">Speichern</button>`);
  let t = 0;
  $('#scT').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; t = +b.dataset.m; $$('#scT .chip').forEach(c => c.classList.toggle('on', c === b)); };
  $('#scSug').onclick = e => { const b = e.target.closest('[data-s]'); if (b) $('#scName').value = b.dataset.s; };
  $('#scGo').onclick = () => {
    const n = $('#scName').value.trim() || 'Szene ' + (scenes.length + 1);
    const f = {}; funcTgs().forEach(x => { if (x.bit != null && mask != null) f[x.c] = funcOn(x); });
    scenes.push({id: Date.now().toString(36), n, l: [...Array(nLines()).keys()].map(lineOn), f, t});
    LS.set('scenes', scenes); $('#sheet').hidden = true; renderLaser(); toast('Szene „' + n + '“ gespeichert');
  };
}

/* ================= Auto-Aus ================= */
function startTimer(min) {
  LS.set('timerMin', min);
  timerEnd = Date.now() + min * 60000;
  if (N) N.timer(min * 60000);
  renderLaser(); toast('Linien gehen in ' + min + ' Min aus');
}
function stopTimer() { timerEnd = 0; if (N) N.timer(0); renderLaser(); toast('Auto-Aus gestoppt'); }
window.onTimer = () => { timerEnd = 0; setAll(false); renderHero('Auto-Aus: Linien sind aus. Spart Akku.'); };
setInterval(() => { if (timerEnd && view === 'laser') { const e = $('#tmLeft'); if (e) e.textContent = fmtLeft(); } }, 1000);
const fmtLeft = () => { const s = Math.max(0, Math.round((timerEnd - Date.now()) / 1000)); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); };

/* ================= Bluetooth-Rückrufe ================= */
const isHuepar = d => /huepar|^s0[234]|laser|^hp|^gs0/i.test(d.n || '') || (d.u || []).some(u => /ffe0|fff0|ae30|abf0|ffa0|ffb0/i.test(u));
let pendingScan = false;
function startScan() {
  if (!N) { found = [{a: 'AA:BB:CC:DD:EE:01', n: 'Huepar S03CG (Demo)', r: -58, u: []}]; renderLaser(); return; }
  if (!N.btAllowed()) { pendingScan = true; N.requestBt(); return; }
  if (!N.btOn()) { N.enableBt(); toast('Bitte Bluetooth einschalten'); return; }
  found = []; conn = 'scan'; N.scan(12); renderAll();
}
window.onPerm = ok => { if (view === 'set') renderSettings(); if (ok && pendingScan) { pendingScan = false; startScan(); } else if (!ok) toast('Ohne Bluetooth-Erlaubnis findet LaserWerk keinen Laser'); };
window.onScan = d => {
  const i = found.findIndex(x => x.a === d.a);
  if (i >= 0) found[i] = Object.assign(found[i], d); else found.push(d);
  found.sort((x, y) => (isHuepar(y) - isHuepar(x)) || (y.r - x.r));
  if (cfg.autoConnect && cfg.lastAddr && d.a === cfg.lastAddr && conn === 'scan') return connect(d.a, d.n);
  if (view === 'laser') renderLaser();
};
window.onScanEnd = () => { if (conn === 'scan') { conn = 'off'; renderAll(); } };
function connect(a, n) {
  if (!N) { conn = 'on'; devInfoBle = {name: n, addr: a, write: 'Demo', chars: []}; mask = 0x04; statusAt = Date.now(); tilt = {x: .37, y: .25}; renderAll(); demoTick(); return; }
  N.stopScan(); conn = 'connecting'; cfg.lastAddr = a; cfg.lastName = n || ''; saveCfg();
  N.connect(a, cfg.writeChar || ''); renderAll();
}
function demoTick() { if (N || conn !== 'on') return; statusAt = Date.now(); tilt = {x: .37 + Math.random() * .02, y: .25 + Math.random() * .02}; renderTilt(); setTimeout(demoTick, 300); }
function disconnect() { if (N) N.disconnect(); conn = 'off'; mask = null; tilt = null; renderAll(); }
window.onConn = (state, info) => {
  if (state === 'on') {
    conn = 'on'; devInfoBle = info || {};
    addLog('in', 'Verbunden · schreibe auf ' + (devInfoBle.write || '?') + ' · ' + (devInfoBle.notify || []).length + ' Rückkanäle');
    if (N && cfg.keepScreen) N.keepScreen(true);
    if (cfg.query) setTimeout(() => sendHex(frame('0200ED'), 'Abfrage'), 600);
    renderHero(tgChecked ? 'Verbunden. Tippe auf eine Linie.' : 'Verbunden. Unter Einstellungen → „Laser anlernen“ prüft der Assistent einmal, welche Taste welche Linie ist.');
  } else if (state === 'fail') {
    conn = 'off'; addLog('in', 'Verbindung fehlgeschlagen' + (info && info.err ? ': ' + info.err : ''));
    renderHero('Das hat nicht geklappt. Ist der Laser an und nicht mit der Huepar-App verbunden?');
  } else {
    if (conn === 'on') addLog('in', 'Getrennt'); conn = 'off'; mask = null; tilt = null; if (N) N.keepScreen(false);
    renderHero('Getrennt. Tipp oben rechts zum Verbinden.');
  }
  renderAll();
};
let rxQuiet = 0;
window.onRx = (h, uuid) => {
  h = clean(h); rxCount++; lastRx = h; lastRxAt = Date.now();
  const st = parseStatus(h);
  if (st) {
    tilt = {x: st.x, y: st.y}; statusAt = Date.now();
    const changed = st.sig !== lastSig, prevMask = mask;
    if (changed || cfg.logAll) addLog('rx', spaced(h) + (changed ? '  · Zustand ' + hex2(st.mask) + (lastSig ? ' (vorher ' + (prevMask != null ? hex2(prevMask) : '?') + ')' : '') : ''));
    else rxQuiet++;
    if (changed) {
      const ext = lastSig && Date.now() - lastTxAt > 1500; // nicht durch die App ausgelöst
      lastSig = st.sig; mask = st.mask;
      if (ext && prevMask != null) {
        const ev = 'x:' + hex2(prevMask ^ st.mask);
        addLog('in', 'Am Laser oder per Fernbedienung geändert (Bit ' + hex2(prevMask ^ st.mask) + ')');
        if (learnRemote) { learnRemote = false; pushKeys(); assignKey({rx: ev}); }
        else if (rxKeys[ev]) doAction(rxKeys[ev]);
      }
      onState();
    } else { mask = st.mask; }
    renderTilt(); if (typeof MS !== 'undefined') MS.onLaser();
    return;
  }
  addLog('rx', spaced(h) + (frameOk(h) ? '' : '  · Prüfsumme?') + (uuid ? '  · ' + uuid.slice(4, 8) : ''));
  if (learnRemote && Date.now() - lastTxAt > 600) { learnRemote = false; pushKeys(); assignKey({rx: h}); return; }
  if (rxKeys[h] && Date.now() - lastTxAt > 600) doAction(rxKeys[h]);
};
window.onBattery = p => { battery = p; addLog('in', 'Akku ' + p + ' %'); renderStatus(); };
window.onTxErr = m => addLog('in', 'Senden fehlgeschlagen: ' + m);

/* ================= Tasten & Fernbedienung ================= */
let learnRemote = false;
const pushKeys = () => { if (N) N.keyBind(JSON.stringify(Object.keys(keys).map(Number)), learnRemote); };
window.onKey = (code, name) => {
  if (learnRemote) { learnRemote = false; pushKeys(); assignKey({code, name}); return; }
  const k = keys[code]; if (k) doAction(k.a);
};
function startLearnKey() {
  learnRemote = true; pushKeys();
  openSheet('Taste anlernen', `<p class="listen">Drück jetzt die Taste …</p>
  <p>Erkannt werden Bluetooth-Fernbedienungen und -Auslöser am Handy, die Lautstärketasten und alles, was der Laser selbst meldet – also auch Tasten seiner eigenen Fernbedienung, wenn sie am Laser etwas umschalten.</p>
  <button class="btn wide" id="lkStop">Abbrechen</button>`);
  $('#lkStop').onclick = () => { learnRemote = false; pushKeys(); $('#sheet').hidden = true; };
}
const rxLabel = r => r.startsWith('x:') ? 'Laser meldet Bit ' + r.slice(2) : 'Laser-Meldung ' + spaced(r).slice(0, 23);
function assignKey(src) {
  const label = src.rx ? rxLabel(src.rx) : (src.name || 'Taste ' + src.code);
  openSheet('Belegen: ' + label, `<p>Was soll diese Taste tun?</p><div class="chips" id="akC">${keyActions().map(a => `<button class="chip" data-k="${a[0]}">${esc(a[1])}</button>`).join('')}</div>`);
  $('#akC').onclick = e => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    if (src.rx) { rxKeys[src.rx] = b.dataset.k; LS.set('rxKeys', rxKeys); }
    else { keys[src.code] = {a: b.dataset.k, n: src.name || ('Taste ' + src.code)}; LS.set('keys', keys); pushKeys(); }
    $('#sheet').hidden = true; toast(label + ' → ' + actLabel(b.dataset.k)); renderLearn();
  };
}

/* ================= Lino ================= */
const TIPS = [
  'Tipp auf eine Linie, um sie an- oder auszuschalten.',
  'Der Laser meldet mir viermal pro Sekunde, was leuchtet und wie schief er steht.',
  'Szenen speichern ganze Linien-Kombinationen.',
  'Belege die freien Tasten deiner Fernbedienung unter Einstellungen → Laser anlernen.',
  'Unter „Messen“ vermisst du den Boden Punkt für Punkt.',
  'Auto-Aus schaltet die Linien nach der eingestellten Zeit ab.',
  'Bei den Werkzeugen kannst du den Laser als Wasserwaage nutzen.',
  'Steht der Laser zu schief, warne ich dich.'
];
function renderHero(msg) {
  const f = $('#lino'); f.classList.remove('happy', 'sleepy', 'wait', 'bh', 'bv');
  const names = lineNames(), on = names.map((_, i) => lineOn(i)), any = on.some(Boolean);
  if (conn === 'scan' || conn === 'connecting') {
    f.classList.add('wait'); $('#sayT').textContent = conn === 'scan' ? 'Suche …' : 'Verbinde …';
    $('#sayS').textContent = conn === 'scan' ? 'Schalte den Laser ein und halte ihn in der Nähe.' : (cfg.lastName || 'Laser');
    $('#mouth').setAttribute('d', 'M54 73h12');
  } else if (conn !== 'on') {
    f.classList.add('sleepy'); $('#sayT').textContent = 'Nicht verbunden';
    $('#sayS').textContent = cfg.lastName ? 'Zuletzt: ' + cfg.lastName : 'Tipp oben rechts, um deinen Laser zu suchen.';
    $('#mouth').setAttribute('d', 'M55 74h10');
  } else {
    const cnt = on.filter(Boolean).length, tl = tiltBad();
    if (any && !tl) f.classList.add('happy');
    names.forEach((n, i) => { if (on[i]) f.classList.add(/Vertikal/.test(n) ? 'bv' : 'bh'); });
    $('#sayT').textContent = tl ? 'Zu schief' : any ? cnt + (cnt === 1 ? ' Linie an' : ' Linien an') : 'Bereit';
    $('#sayS').textContent = (devInfoBle && devInfoBle.name || cfg.model) + (battery != null ? ' · Akku ' + battery + ' %' : '') + (timerEnd ? ' · Auto-Aus läuft' : '') + (live() ? '' : ' · wartet auf Meldung');
    $('#mouth').setAttribute('d', tl ? 'M52 75q8 -5 16 0' : any ? 'M50 71q10 9 20 0' : 'M52 72q8 5 16 0');
  }
  $('#connBtn').classList.toggle('live', conn === 'on');
  $('#connBtn').classList.toggle('busy', conn === 'scan' || conn === 'connecting');
  if (msg !== undefined && cfg.bubble) $('#bubble').textContent = msg;
}
$('#lino').addEventListener('click', () => {
  const f = $('#lino'); f.classList.remove('poke'); void f.getBoundingClientRect(); f.classList.add('poke');
  $('#bubble').textContent = TIPS[Math.floor(Math.random() * TIPS.length)];
});
$('#connBtn').addEventListener('click', () => { if (conn === 'on') disconnect(); else if (conn === 'off') startScan(); else { if (N) { N.stopScan(); N.disconnect(); } conn = 'off'; renderAll(); } });

/* ================= Neigung ================= */
const fmt = (x, d = 1) => (Math.round(x * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d).replace('.', ',');
const tiltAbs = () => tilt ? Math.sqrt(tilt.x * tilt.x + tilt.y * tilt.y) : 0;
const tiltBad = () => tilt && live() && tiltAbs() > cfg.tiltMax;
let wasBad = false;
function renderTilt() {
  if (tilt) {
    const bad = tiltBad();
    if (bad && !wasBad) { buzz(); renderHero('Der Laser steht schiefer als ' + fmt(cfg.tiltMax, 1) + '°. Bitte gerader aufstellen.'); }
    if (!bad && wasBad) renderHero('Wieder im Nivellierbereich.');
    wasBad = !!bad;
  }
  if (view === 'laser') {
    const e = $('#tiltBox'); if (!e || !tilt) return;
    const sc = 46 / Math.max(1, cfg.tiltMax);
    const bx = Math.max(-46, Math.min(46, tilt.x * sc)), by = Math.max(-46, Math.min(46, tilt.y * sc));
    $('#tlB').style.transform = `translate(${bx}px,${by}px)`;
    $('#tlX').textContent = fmt(tilt.x, 2) + '°'; $('#tlY').textContent = fmt(tilt.y, 2) + '°';
    $('#tlS').textContent = tiltBad() ? 'außerhalb des Nivellierbereichs' : 'im Nivellierbereich · ' + fmt(tiltAbs(), 2) + '° gesamt';
    $('#tlS').className = tiltBad() ? 'tagw' : 'tagok';
  }
  if (view === 'tools' && tool === 'level' && lvSrc === 'laser') drawLevel();
}

/* ================= Laser-Ansicht ================= */
const LINE_ART = n => /Vertikal seitlich/.test(n) ? '<svg viewBox="0 0 44 44"><rect x="12" y="16" width="20" height="16" rx="4" class="m"/><path d="M8 4l28 36"/></svg>'
  : /Vertikal/.test(n) ? '<svg viewBox="0 0 44 44"><rect x="12" y="16" width="20" height="16" rx="4" class="m"/><path d="M22 2v40"/></svg>'
  : /unten/.test(n) ? '<svg viewBox="0 0 44 44"><rect x="12" y="12" width="20" height="16" rx="4" class="m"/><path d="M2 34h40"/></svg>'
  : '<svg viewBox="0 0 44 44"><rect x="12" y="16" width="20" height="16" rx="4" class="m"/><path d="M2 24h40"/></svg>';
function sec(t, right, body) { return `<div class="sec"><h2>${t}${right ? '<span class="muted">' + right + '</span>' : ''}</h2>${body}</div>`; }
function renderLaser() {
  let h = '';
  if (conn !== 'on') {
    let d = '';
    if (!found.length) d = `<div class="empty">${conn === 'scan' ? 'Ich suche nach Bluetooth-Geräten …' : 'Noch kein Laser gefunden.'}<br><span class="muted" style="font-size:12.5px">Laser einschalten · Huepar-App schließen · Handy in die Nähe</span></div>`;
    else d = found.slice(0, 20).map(x => `<div class="dev${isHuepar(x) ? ' hp' : ''}" data-a="${esc(x.a)}" data-n="${esc(x.n || '')}"><div class="l"><div class="n">${esc(x.n || 'Unbenanntes Gerät')}</div><div class="p">${esc(x.a)}</div></div><span class="rssi">${x.r} dBm</span><button class="btn">Verbinden</button></div>`).join('');
    h += sec('Verbindung', conn === 'scan' ? 'sucht …' : found.length + ' Geräte', d +
      `<div class="big-row"><button class="btn solid" data-do="scan">${conn === 'scan' ? 'Sucht …' : 'Laser suchen'}</button>${cfg.lastAddr ? '<button class="btn" data-do="last">Zuletzt: ' + esc(cfg.lastName || cfg.lastAddr) + '</button>' : ''}</div>`);
  }
  const names = lineNames();
  h += sec('Linien', conn !== 'on' ? 'offline' : live() ? 'live vom Laser' : '', `<div class="lines">${names.map((n, i) => {
    const on = lineOn(i), t = lineTg(i);
    return `<button class="lbtn ${on ? 'on' : ''} ${tgChecked ? '' : 'unk'}" data-line="${i}">${LINE_ART(n)}<div><b>${esc(n)}</b><small>${t ? (on ? 'an' : 'aus') : 'keine Taste'}</small></div></button>`;
  }).join('')}</div>
  <div class="big-row"><button class="btn" data-do="all_on">Alle an</button><button class="btn" data-do="all_off">Alle aus</button></div>` +
    `<div class="chips" style="margin-top:12px">${Object.keys(MODELS).map(m => `<button class="chip ${cfg.model === m ? 'on' : ''}" data-m="${m}">${m} · ${MODELS[m].length} Linien</button>`).join('')}</div>` +
    (tgChecked ? '' : '<p class="muted" style="font-size:12.5px;line-height:1.5;margin:10px 0 0">Noch nicht geprüft, welche Taste welche Linie ist. Unter <b style="font-weight:500;color:var(--tx)">Einstellungen → Laser anlernen</b> dauert das eine Minute.</p>'));
  const fx = funcTgs().map(t => `<button class="chip ${funcOn(t) ? 'on' : ''}" data-tg="${t.c}">${esc(t.n)}${t.bit != null && mask != null ? (funcOn(t) ? ' · an' : ' · aus') : ''}</button>`)
    .concat(ONESHOT.filter(o => map[o[0]]).map(o => `<button class="chip" data-act="${o[0]}">${o[1]}</button>`));
  h += sec('Funktionen', '', `<div class="acts">${fx.join('')}</div><p class="muted" style="font-size:12.5px;line-height:1.5;margin:10px 0 0">Die Namen vergibt der Assistent unter „Laser anlernen“, sobald du gesehen hast, was die Taste am Laser macht.</p>`);
  h += `<div id="tiltWrap">${conn === 'on' ? sec('Neigung des Lasers', '', `<div class="tilt" id="tiltBox"><div class="tl"><i></i><b id="tlB"></b></div><div class="tlv"><div><span id="tlX">–</span><small>X</small></div><div><span id="tlY">–</span><small>Y</small></div></div></div><div id="tlS" class="muted" style="font-size:12.5px;margin-top:8px">wartet auf Meldung</div>`) : ''}</div>`;
  h += sec('Szenen', scenes.length ? scenes.length + '' : '', `<div class="acts">${scenes.map(s => `<button class="chip" data-scene="${s.id}">${esc(s.n)}</button>`).join('')}<button class="chip" data-do="scene">+ Aktuelle speichern</button></div>` +
    (scenes.length ? '<p class="muted" style="font-size:12px;margin:10px 0 0">Lange drücken zum Löschen.</p>' : ''));
  h += sec('Auto-Aus', timerEnd ? '<span id="tmLeft">' + fmtLeft() + '</span> übrig' : '', `<div class="acts">${[5, 10, 20, 30, 60, 120].map(m => `<button class="chip" data-tm="${m}">${m < 60 ? m + ' Min' : m / 60 + ' Std'}</button>`).join('')}${timerEnd ? '<button class="chip on" data-do="tmstop">Stoppen</button>' : ''}</div>
    <p class="muted" style="font-size:12.5px;line-height:1.5;margin:10px 0 0">Schaltet alle Linien ab, wenn du den Laser vergisst. Läuft auch weiter, wenn das Handy gesperrt ist.</p>`);
  h += `<div id="statusBox"></div>`;
  $('#laserBody').innerHTML = h;
  renderStatus(); renderTilt();
}
function renderStatus() {
  const e = $('#statusBox'); if (!e) return;
  if (conn !== 'on') { e.innerHTML = ''; return; }
  const d = devInfoBle || {};
  e.innerHTML = sec('Status', '', `<div class="rowx"><div class="l">${esc(d.name || cfg.lastName || 'Laser')}<small>${esc(d.addr || cfg.lastAddr)}</small></div><button class="btn" data-do="disc">Trennen</button></div>
   ${battery != null ? `<div class="rowx"><div class="l">Akku<small>über Bluetooth gemeldet</small></div><span>${battery} %</span></div>` : ''}
   <div class="rowx"><div class="l">Zustand<small class="mono">${mask != null ? 'Bits ' + hex2(mask) + ' · ' + rxCount + ' Meldungen' : 'noch keine Meldung'}</small></div><span class="${live() ? 'tagok' : 'tagw'}">${live() ? 'live' : '–'}</span></div>`);
}
$('#laserBody').addEventListener('click', e => {
  const t = e.target;
  const dv = t.closest('.dev'); if (dv) return connect(dv.dataset.a, dv.dataset.n);
  const ln = t.closest('[data-line]'); if (ln) { buzz(); return setLine(+ln.dataset.line, !lineOn(+ln.dataset.line)); }
  const tg = t.closest('[data-tg]'); if (tg) { buzz(); const x = toggles.find(y => y.c === tg.dataset.tg); if (x) sendToggle(x, x.n); return; }
  const ac = t.closest('[data-act]'); if (ac) return doAction(ac.dataset.act);
  const sc = t.closest('[data-scene]'); if (sc) return applyScene(sc.dataset.scene);
  const tm = t.closest('[data-tm]'); if (tm) return startTimer(+tm.dataset.tm);
  const m = t.closest('[data-m]'); if (m) { setModel(m.dataset.m); renderLaser(); renderHero(); return; }
  const d = t.closest('[data-do]'); if (!d) return;
  switch (d.dataset.do) {
    case 'scan': return startScan();
    case 'last': return connect(cfg.lastAddr, cfg.lastName);
    case 'all_on': return setAll(true);
    case 'all_off': return setAll(false);
    case 'scene': return saveScene();
    case 'tmstop': return stopTimer();
    case 'disc': return disconnect();
  }
});
let lpT;
$('#laserBody').addEventListener('touchstart', e => {
  const sc = e.target.closest('[data-scene]'); if (!sc) return;
  lpT = setTimeout(() => { const s = scenes.find(x => x.id === sc.dataset.scene); if (s && confirm('Szene „' + s.n + '“ löschen?')) { scenes = scenes.filter(x => x !== s); LS.set('scenes', scenes); renderLaser(); } }, 650);
}, {passive: true});
['touchend', 'touchmove'].forEach(ev => $('#laserBody').addEventListener(ev, () => clearTimeout(lpT), {passive: true}));

/* ================= Lernen ================= */
/* Assistent: drückt jede bekannte Taste, sieht am Zustand, welches Bit sich ändert, und fragt, was am Laser passiert ist */
let assistant = null; // {i, wait, bit, timeout}
let learnFilter = 'Tasten (S-Serie)';
const ASSIST = () => toggles.slice();
function assistantStep() {
  if (!assistant) return;
  const t = ASSIST()[assistant.i];
  if (!t) { finishAssistant(); return; }
  assistant.wait = true; assistant.bit = null;
  sendToggle(t, 'Assistent: ' + (t.role === 'line' ? 'Linien-Taste' : t.n));
  clearTimeout(assistant.to);
  assistant.to = setTimeout(() => { if (assistant && assistant.wait) { assistant.wait = false; renderLearn(); } }, 2200);
  renderLearn();
}
function assistantSaw(bit) { if (!assistant) return; assistant.wait = false; assistant.bit = bit; clearTimeout(assistant.to); renderLearn(); }
function assistantAnswer(v) {
  const t = ASSIST()[assistant.i];
  if (/^L\d$/.test(v)) {
    const li = +v.slice(1);
    toggles.forEach(x => { if (x !== t && x.role === 'line' && x.li === li) { x.role = 'func'; x.n = x.n || 'Taste ' + x.c.slice(-2); delete x.li; } });
    t.role = 'line'; t.li = li; delete t.n;
  } else if (v === 'none') { if (t.role === 'line') { t.role = 'func'; delete t.li; } t.n = t.n || 'Taste ' + t.c.slice(-2); t.hide = true; }
  else { t.role = 'func'; delete t.li; t.n = v; t.hide = false; }
  if (assistant.bit != null) t.bit = assistant.bit;
  saveTg();
  /* zurückschalten, damit der Laser wieder wie vorher ist */
  if (assistant.bit != null) sendToggle(t, 'Assistent: zurück');
  assistant.i++;
  setTimeout(assistantStep, 900);
  renderLearn();
}
function finishAssistant() { assistant = null; tgChecked = true; toggles = toggles.filter(t => !(t.hide && t.role === 'func' && t.bit == null)); saveTg(); toast('Fertig – die Linien sind zugeordnet'); renderLearn(); renderHero(); }
function renderLearn() {
  let h = '';
  const names = lineNames();
  if (!assistant) {
    h += sec('Linien-Assistent', tgChecked ? 'geprüft' : 'empfohlen', `<p class="muted" style="font-size:13px;line-height:1.5;margin:0 0 12px">Der Assistent drückt nacheinander jede Taste des ${cfg.model} per Bluetooth. LaserWerk sieht an der Rückmeldung, dass sich etwas geändert hat – du tippst nur an, was am Laser passiert ist. Danach schaltet er wieder zurück.</p><button class="btn solid wide" data-l="asStart">${tgChecked ? 'Erneut prüfen' : 'Assistent starten'}</button>`);
  } else {
    const t = ASSIST()[assistant.i], n = ASSIST().length;
    const body = assistant.wait ? '<div class="result listen">Taste ' + (assistant.i + 1) + ' von ' + n + '<small>Warte auf den Laser …</small></div>'
      : `<div class="result">Taste ${assistant.i + 1} von ${n}<small>${assistant.bit != null ? 'Der Laser meldet eine Änderung (Bit ' + hex2(assistant.bit) + '). Was ist passiert?' : 'Keine Rückmeldung vom Laser. Hat sich trotzdem etwas getan?'}</small></div>
      <div class="chips" id="asC">${names.map((x, i) => `<button class="chip" data-as="L${i}">${esc(x)}</button>`).join('')}${FUNC_NAMES.map(x => `<button class="chip" data-as="${esc(x)}">${esc(x)}</button>`).join('')}<button class="chip" data-as="none">Nichts zu sehen</button></div>`;
    h += sec('Linien-Assistent', esc(t ? '' : ''), body + '<div class="big-row"><button class="btn" data-l="asRe">Nochmal drücken</button><button class="btn" data-l="asEnd">Beenden</button></div>');
  }
  /* Tasten-Übersicht */
  h += sec('Tasten des Lasers', toggles.length + '', toggles.map(t => `<div class="rowx"><div class="l">${esc(t.role === 'line' ? (names[t.li] || 'Linie ' + (t.li + 1)) : t.n)}<small class="mono">${spaced(frame(t.c))}${t.bit != null ? ' · <span class="tagok">Bit ' + hex2(t.bit) + '</span>' : ' · ohne Rückmeldung'}</small></div><button class="btn" data-tsend="${t.c}">Drücken</button><button class="btn" data-tren="${t.c}">Name</button></div>`).join(''));
  /* Einzelbefehle */
  h += sec('Weitere Befehle', Object.keys(map).length + ' zugeordnet', ONESHOT.filter(o => map[o[0]]).map(o => `<div class="rowx"><div class="l">${esc(o[1])}<small class="mono">${spaced(map[o[0]])}</small></div><button class="btn" data-send="${map[o[0]]}">Senden</button><button class="ring-btn small" data-unmap="${o[0]}" aria-label="Entfernen"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></button></div>`).join('') || '<p class="muted" style="font-size:12.5px;margin:0">Helligkeit, Ton oder Ausschalten ordnest du im Katalog unten zu, sobald du weißt, welcher Befehl es ist.</p>');
  /* Katalog */
  const groups = [...new Set(CATALOG.map(c => c.grp))];
  h += sec('Befehle aus der Huepar-App', CATALOG.length + '', `<div class="chips row" id="grpC">${groups.map(g => `<button class="chip ${g === learnFilter ? 'on' : ''}" data-g="${esc(g)}">${esc(g)}</button>`).join('')}</div>` +
    CATALOG.filter(c => c.grp === learnFilter).map(c => `<div class="rowx"><div class="l">${esc(c.hint)}<small class="mono">${spaced(c.f)}${obs[c.body] ? ' · <span class="tagok">schaltet Bit ' + hex2(obs[c.body]) + '</span>' : ''}</small></div><button class="btn" data-send="${c.f}" data-body="${c.body}">Senden</button><button class="btn" data-assign="${c.f}" data-body="${c.body}">Zuordnen</button></div>`).join('') +
    '<p class="muted" style="font-size:12px;line-height:1.5;margin:10px 0 0">„Andere Modelle“ sind Befehle für Huepar-Laser außerhalb der S-Serie. Dein S03CG reagiert auf die Tasten-Befehle.</p>');
  /* Tasten */
  const kl = Object.entries(keys).map(([c, k]) => `<div class="rowx"><div class="l"><span class="keycap">${esc(k.n)}</span><small>${esc(actLabel(k.a))}</small></div><button class="ring-btn small" data-unkey="${c}" aria-label="Entfernen"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></button></div>`)
    .concat(Object.entries(rxKeys).map(([r, a]) => `<div class="rowx"><div class="l"><span class="keycap">${esc(rxLabel(r))}</span><small>${esc(actLabel(a))}</small></div><button class="ring-btn small" data-unrx="${r}" aria-label="Entfernen"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg></button></div>`)).join('');
  h += sec('Fernbedienung &amp; Tasten', Object.keys(keys).length + Object.keys(rxKeys).length + '', (kl || '<div class="empty" style="padding:12px 0">Noch keine Taste belegt.</div>') + '<button class="btn solid wide" data-l="key">Taste anlernen</button>');
  /* Eigener Befehl */
  h += sec('Eigener Befehl', '', `<input class="inp mono" id="ownHex" placeholder="z. B. 020102" autocomplete="off" spellcheck="false">
    <label class="set"><div class="l">Rahmen und Prüfsumme ergänzen<small>DB … AA + CRC-8 automatisch</small></div><span class="sw"><input type="checkbox" id="ownFr" checked><span></span></span></label>
    <div class="muted mono" id="ownPrev" style="min-height:16px"></div>
    <div class="big-row"><button class="btn solid" data-l="own">Senden</button><button class="btn" data-l="ownAssign">Zuordnen</button></div>`);
  /* Kanal */
  const d = devInfoBle || {};
  h += sec('Bluetooth-Kanal', '', (d.chars && d.chars.length ? d.chars.filter(c => /w/.test(c.p)).map(c => `<div class="rowx"><div class="l">${esc(c.u)}<small>Dienst ${esc(c.s)} · ${esc(c.p)}</small></div>${d.write === c.u ? '<span class="tagok" style="font-size:13px">aktiv</span>' : `<button class="btn" data-wc="${esc(c.u)}">Nutzen</button>`}</div>`).join('')
    : '<div class="empty" style="padding:12px 0">Nach dem Verbinden stehen hier die Schreib-Kanäle des Lasers.</div>') + (cfg.writeChar ? '<button class="btn wide" data-l="wcAuto">Automatisch wählen</button>' : ''));
  /* Konsole */
  h += sec('Protokoll', log.length + '', `<label class="set"><div class="l">Jede Statusmeldung aufzeichnen<small>Sonst nur, wenn sich am Laser etwas ändert</small></div><span class="sw"><input type="checkbox" id="logAll" ${cfg.logAll ? 'checked' : ''}><span></span></span></label><div class="con" id="con"></div><div class="big-row"><button class="btn" data-l="logShare">Teilen</button><button class="btn" data-l="logClear">Leeren</button></div>`);
  h += sec('Zurücksetzen', '', '<div class="rowx"><div class="l">Tasten-Zuordnung zurücksetzen<small>Stellt die Vorbelegung für die S-Serie wieder her</small></div><button class="btn" data-l="reset">Zurücksetzen</button></div>');
  $('#learnBody').innerHTML = h;
  renderConsole();
  const oh = $('#ownHex'), op = $('#ownPrev');
  const prev = () => { const v = clean(oh.value); op.textContent = v ? spaced($('#ownFr').checked ? frame(v.replace(/^DB/, '').replace(/AA..$/, '')) : v) : ''; };
  oh.oninput = prev; $('#ownFr').onchange = prev;
  $('#logAll').onchange = e => { cfg.logAll = e.target.checked; saveCfg(); };
}
const ownBody = () => { const v = clean($('#ownHex').value); return $('#ownFr').checked ? v.replace(/^DB/, '').replace(/AA..$/, '') : ''; };
const ownFrame = () => { const v = clean($('#ownHex').value); if (!v) return ''; return $('#ownFr').checked ? frame(ownBody()) : v; };
function renderConsole() {
  const c = $('#con'); if (!c) return;
  c.innerHTML = log.slice(-150).map(l => `<div class="${l[1]}">${new Date(l[0]).toLocaleTimeString('de-DE')} ${l[1] === 'tx' ? '→' : l[1] === 'rx' ? '←' : '·'} ${esc(l[2])}</div>`).join('') || '<div class="in">Noch leer. Gesendete Befehle (→) und Änderungen am Laser (←) erscheinen hier.</div>';
  c.scrollTop = c.scrollHeight;
}
const logText = () => log.map(l => new Date(l[0]).toLocaleTimeString('de-DE') + ' ' + (l[1] === 'tx' ? '→' : l[1] === 'rx' ? '←' : '·') + ' ' + l[2]).join('\n');
function assignFrame(f, body) {
  const opts = names => names.map((n, i) => ['L' + i, n + ' (Umschalt-Taste)']).concat([['F', 'Zusatzfunktion (Umschalt-Taste)']], ONESHOT);
  openSheet('Befehl zuordnen', `<p class="mono">${spaced(f)}</p><p>Was hat der Laser gemacht?</p><div class="chips" id="asC2">${opts(lineNames()).map(a => `<button class="chip" data-k="${a[0]}">${esc(a[1])}</button>`).join('')}</div>`);
  $('#asC2').onclick = e => {
    const b = e.target.closest('[data-k]'); if (!b) return; const k = b.dataset.k;
    if ((k[0] === 'L' || k === 'F') && body) {
      let t = toggles.find(x => x.c === body); if (!t) { t = {c: body, bit: obs[body] || null}; toggles.push(t); }
      if (k === 'F') { t.role = 'func'; t.n = t.n || 'Funktion ' + body.slice(-4); delete t.li; }
      else { const li = +k.slice(1); toggles.forEach(x => { if (x !== t && x.role === 'line' && x.li === li) { x.role = 'func'; x.n = 'Taste ' + x.c.slice(-2); delete x.li; } }); t.role = 'line'; t.li = li; delete t.n; }
      saveTg();
    } else if (k[0] !== 'L' && k !== 'F') { map[k] = f; saveMap(); }
    $('#sheet').hidden = true; toast('Gespeichert'); renderLearn();
  };
}
function renameTg(c) {
  const t = toggles.find(x => x.c === c); if (!t) return;
  openSheet('Taste benennen', `<p class="mono">${spaced(frame(c))}</p><div class="chips" id="rnC">${lineNames().map((n, i) => `<button class="chip ${t.role === 'line' && t.li === i ? 'on' : ''}" data-r="L${i}">${esc(n)}</button>`).join('')}${FUNC_NAMES.map(n => `<button class="chip ${t.n === n ? 'on' : ''}" data-r="${esc(n)}">${esc(n)}</button>`).join('')}</div>
    <input class="inp" id="rnT" placeholder="Eigener Name" value="${t.role === 'func' ? esc(t.n) : ''}" maxlength="24"><button class="btn solid wide" id="rnGo">Speichern</button>`);
  $('#rnC').onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; assistant = {i: toggles.indexOf(t), bit: t.bit}; assistantAnswerRename(t, b.dataset.r); };
  $('#rnGo').onclick = () => { const v = $('#rnT').value.trim(); if (v) assistantAnswerRename(t, v); };
}
function assistantAnswerRename(t, v) {
  assistant = null;
  if (/^L\d$/.test(v)) { const li = +v.slice(1); toggles.forEach(x => { if (x !== t && x.role === 'line' && x.li === li) { x.role = 'func'; x.n = 'Taste ' + x.c.slice(-2); delete x.li; } }); t.role = 'line'; t.li = li; delete t.n; }
  else { t.role = 'func'; delete t.li; t.n = v; }
  saveTg(); $('#sheet').hidden = true; renderLearn();
}
$('#learnBody').addEventListener('click', e => {
  const t = e.target;
  const as = t.closest('[data-as]'); if (as && assistant) return assistantAnswer(as.dataset.as);
  const ts = t.closest('[data-tsend]'); if (ts) { buzz(); const x = toggles.find(y => y.c === ts.dataset.tsend); if (x) sendToggle(x, 'Test ' + (x.n || 'Linie')); return; }
  const tr = t.closest('[data-tren]'); if (tr) return renameTg(tr.dataset.tren);
  const s = t.closest('[data-send]'); if (s) { buzz(); if (s.dataset.body) pending = {c: s.dataset.body, t: Date.now(), m0: mask}; return sendHex(s.dataset.send, 'Test'); }
  const a = t.closest('[data-assign]'); if (a) return assignFrame(a.dataset.assign, a.dataset.body);
  const g = t.closest('[data-g]'); if (g) { learnFilter = g.dataset.g; return renderLearn(); }
  const um = t.closest('[data-unmap]'); if (um) { delete map[um.dataset.unmap]; saveMap(); return renderLearn(); }
  const uk = t.closest('[data-unkey]'); if (uk) { delete keys[uk.dataset.unkey]; LS.set('keys', keys); pushKeys(); return renderLearn(); }
  const ur = t.closest('[data-unrx]'); if (ur) { delete rxKeys[ur.dataset.unrx]; LS.set('rxKeys', rxKeys); return renderLearn(); }
  const wc = t.closest('[data-wc]'); if (wc) { cfg.writeChar = wc.dataset.wc; saveCfg(); if (N) N.setWriteChar(wc.dataset.wc); if (devInfoBle) devInfoBle.write = wc.dataset.wc; toast('Schreibe jetzt auf ' + wc.dataset.wc.slice(4, 8)); return renderLearn(); }
  const l = t.closest('[data-l]'); if (!l) return;
  switch (l.dataset.l) {
    case 'asStart': if (conn !== 'on' && N) return toast('Bitte zuerst den Laser verbinden'); assistant = {i: 0}; return assistantStep();
    case 'asRe': if (assistant) assistantStep(); return;
    case 'asEnd': assistant = null; return renderLearn();
    case 'key': return startLearnKey();
    case 'own': { const f = ownFrame(); if (f) { if (ownBody()) pending = {c: ownBody(), t: Date.now(), m0: mask}; sendHex(f, 'Eigener Befehl'); } return; }
    case 'ownAssign': { const f = ownFrame(); if (f) assignFrame(f, ownBody()); return; }
    case 'wcAuto': cfg.writeChar = ''; saveCfg(); if (N) N.setWriteChar(''); toast('Wird beim nächsten Verbinden automatisch gewählt'); return renderLearn();
    case 'logShare': return N ? N.share(APP + ' Protokoll', APP + ' ' + VER + ' · ' + cfg.model + '\n' + logText()) : toast('Teilen geht nur auf dem Handy');
    case 'logClear': log = []; return renderLearn();
    case 'reset': if (!confirm('Tasten-Zuordnung zurücksetzen?')) return; toggles = defaultToggles(); tgChecked = false; saveTg(); toast('Zurückgesetzt'); return renderLearn();
  }
});

/* ================= Werkzeuge ================= */
let tool = 'level', oriOk = false, lvSrc = 'phone';
const lvCal = Object.assign({fx: 0, fy: 0, e: 0, lx: 0, ly: 0}, LS.get('lvCal', {}));
/* Wasserwaage 3.3: rechnet mit dem Schwerkraftvektor statt mit Euler-Winkeln.
   Euler-Winkel (beta/gamma) springen, sobald das Handy hochkant oder quer steht – der Vektor nicht. */
const LV = {g: null, t: 0, mode: 'flat', hist: [], shown: {}, steady: false, src: 0, force: LS.get('lvForce', 'auto')};
function lvMode(x, y, z) {
  const ax = Math.abs(x), ay = Math.abs(y), m = LV.mode, edge = () => (m === 'land' || m === 'port') && Math.abs(ax - ay) < 0.25 ? m : ax > ay ? 'land' : 'port';
  if (LV.force === 'flat') return 'flat';
  if (LV.force === 'edge') return edge();
  /* Neigung gegenüber flach: unter 40° = flach, über 55° = Kante, dazwischen bleibt die bisherige Lage (Hysterese) */
  const phi = Math.acos(Math.min(1, Math.abs(z))) * 180 / Math.PI;
  if (phi < 40) return 'flat';
  if (phi > 55) return edge();
  return m === 'flat' ? 'flat' : edge();
}
window.onGrav = (x, y, z, src) => {
  if (![x, y, z].every(Number.isFinite)) return;
  const n = Math.hypot(x, y, z); if (!(n > 3)) return; x /= n; y /= n; z /= n; oriOk = true; LV.src = src;
  /* Median der letzten 9 Werte schluckt einzelne Ausreißer (Stöße, Vibration) */
  LV.raw = (LV.raw || []).concat([[x, y, z]]).slice(-9);
  const med = i => { const v = LV.raw.map(r => r[i]).sort((p, q) => p - q); return v[v.length >> 1]; };
  x = med(0); y = med(1); z = med(2);
  const now = performance.now(), dt = LV.t ? Math.min(0.2, (now - LV.t) / 1000) : 0.03; LV.t = now;
  if (!LV.g) LV.g = [x, y, z];
  /* Bewegungsabhängige Glättung: ruhig = stark geglättet (präzise), Bewegung = schnell folgen */
  const d = Math.hypot(x - LV.g[0], y - LV.g[1], z - LV.g[2]), tau = d > 0.03 ? 0.08 : d > 0.01 ? 0.25 : 0.6, a = 1 - Math.exp(-dt / tau);
  LV.g = LV.g.map((v, i) => v + ([x, y, z][i] - v) * a);
  if (!LV.g.every(Number.isFinite)) LV.g = [x, y, z];
  LV.hist.push(d); if (LV.hist.length > 20) LV.hist.shift();
  LV.steady = LV.hist.length > 12 && LV.hist.reduce((t, v) => t + v, 0) / LV.hist.length < 0.004;
  LV.mode = lvMode(...LV.g);
  if (view === 'tools' && tool === 'level' && lvSrc === 'phone') drawLevel();
};
/* Fallback ohne native Sensoren (Browser) */
window.addEventListener('devicemotion', e => { if (N && N.hasGrav) return; const g = e.accelerationIncludingGravity; if (g && g.x != null) onGrav(g.x, g.y, g.z); });
function lvAngles() {
  const [x, y, z] = LV.g || [0, 0, 1], R = 180 / Math.PI;
  if (LV.mode === 'flat') { const zz = Math.abs(z) || 1e-6; return {mode: 'flat', ax: Math.atan2(x, zz) * R - lvCal.fx, ay: Math.atan2(y, zz) * R - lvCal.fy}; }
  const th = Math.atan2(x, y) * R, rot = Math.round(th / 90) * 90;
  return {mode: LV.mode, rot: ((rot % 360) + 360) % 360, e: th - rot - lvCal.e, lean: Math.atan2(z, Math.hypot(x, y)) * R};
}
/* Anzeige nur ändern, wenn sich der Wert um mehr als die halbe Stelle bewegt (kein Zappeln der Ziffern) */
function lvShow(k, v, step) { const o = LV.shown[k]; if (o == null || Math.abs(v - o) >= step * 0.6) LV.shown[k] = Math.round(v / step) * step; return LV.shown[k]; }
function lvSet(on) { if (N && N.grav) N.grav(!!on); }
const deg2pc = d => Math.tan(d * Math.PI / 180) * 100;
const num = v => parseFloat(String(v).replace(',', '.'));
function renderTools() {
  $$('#toolTabs .chip').forEach(c => c.classList.toggle('on', c.dataset.t === tool));
  let h = '';
  if (tool === 'level') {
    h = `<div class="chips" id="lvSrc" style="justify-content:center;margin:4px 0 6px"><button class="chip ${lvSrc === 'phone' ? 'on' : ''}" data-src="phone">Handy</button><button class="chip ${lvSrc === 'laser' ? 'on' : ''}" data-src="laser">Laser${conn === 'on' ? '' : ' (nicht verbunden)'}</button></div>
      <div class="lvbox" id="lvBox">
        <div class="lvflat" id="lvFlat"><div class="lvl" id="lvl"><div class="c"></div><div class="b" id="lvB"></div></div>
          <div class="lvlnum"><div id="lvY">0,0°<small>lange Seite</small></div><div id="lvX">0,0°<small>kurze Seite</small></div></div></div>
        <div class="lvedge" id="lvEdge" hidden><div class="lvrot" id="lvRot">
          <div class="lvtube" id="lvTube"><i class="m l"></i><i class="m r"></i><b id="lvTB"></b></div>
          <div class="lvbig" id="lvBig">0,0°</div><div class="lvsub" id="lvSub">0,00 % · 0,0 mm/m</div><div class="lvlean" id="lvLean"></div></div></div>
      </div>
      <div class="muted lvhint" id="lvHint">Flach hinlegen = Libelle · an eine Kante halten (hoch oder quer) = Balken</div>
      <div class="chips lvforce">${[['auto', 'Lage automatisch'], ['flat', 'Immer flach'], ['edge', 'Immer Kante']].map(([k, t]) => `<button class="chip ${LV.force === k ? 'on' : ''}" data-lvf="${k}">${t}</button>`).join('')}</div>
      <div class="lvdiag" id="lvDiag"></div>
      <div class="big-row"><button class="btn" data-tl="cal">Nullpunkt setzen</button><button class="btn" data-tl="calReset">Zurücksetzen</button></div>
      <p class="muted" style="font-size:12.5px;line-height:1.5">Die Anzeige erkennt selbst, ob das Handy flach liegt, hochkant oder quer steht, und dreht sich mit. „ruhig“ heißt: Der Wert steht. Nullpunkt gilt je Lage (flach bzw. Kante). Genauer als jeder Nullpunkt: einmal messen, Handy um 180° drehen, nochmal messen – der Mittelwert ist die wahre Neigung.</p>
      ${lvSrc === 'laser' ? '<p class="muted" style="font-size:12.5px;line-height:1.5">Quelle Laser: Der Laser meldet seine eigene Neigung. Stell ihn auf eine Fläche, um sie zu prüfen – z. B. ein Brett oder eine Fensterbank.</p>' : oriOk || !N ? '' : '<p class="tagw" style="font-size:12.5px">Warte auf den Lagesensor …</p>'}`;
  } else if (tool === 'slope') {
    const s = LS.get('slope', {len: 200, pc: 2, mm: ''});
    h = `<div class="sec" style="border:0;margin:0;padding-top:4px"><h2>Gefälle über eine Strecke</h2>
      <div class="f2"><div><label>Länge (cm)</label><input class="inp" id="sLen" inputmode="decimal" value="${s.len}"></div><div><label>Gefälle (%)</label><input class="inp" id="sPc" inputmode="decimal" value="${s.pc}"></div></div>
      <div class="result" id="sRes"></div></div>
      <div class="sec"><h2>Höhenunterschied → Gefälle</h2>
      <div class="f2"><div><label>Länge (cm)</label><input class="inp" id="rLen" inputmode="decimal" value="${s.rlen || 300}"></div><div><label>Unterschied (mm)</label><input class="inp" id="rMm" inputmode="decimal" value="${s.rmm || 30}"></div></div>
      <div class="result" id="rRes"></div></div>
      <div class="sec"><h2>Vom Laser messen</h2>
      <div class="f2"><div><label>Laserlinie über Boden (cm)</label><input class="inp" id="hL" inputmode="decimal" value="${s.hl || 100}"></div><div><label>Gewünschte Höhe (cm)</label><input class="inp" id="hT" inputmode="decimal" value="${s.ht || 120}"></div></div>
      <div class="result" id="hRes"></div></div>
      <p class="muted" style="font-size:12.5px;line-height:1.5">Typisch: Dusche 1–2 %, Balkon 1,5–2 %, Abwasserrohr 1–2 %.</p>`;
  } else if (tool === 'grid') {
    const g = LS.get('grid', {w: 300, n: 3, o: 40, edge: 'gleich'});
    h = `<div class="f2"><div><label>Wandbreite (cm)</label><input class="inp" id="gW" inputmode="decimal" value="${g.w}"></div><div><label>Anzahl</label><input class="inp" id="gN" inputmode="numeric" value="${g.n}"></div>
      <div><label>Breite je Stück (cm)</label><input class="inp" id="gO" inputmode="decimal" value="${g.o}"></div><div><label>Randabstand (cm, leer = gleich)</label><input class="inp" id="gE" inputmode="decimal" value="${g.e || ''}"></div></div>
      <div class="ruler" id="gRuler"></div><div id="gRes"></div>
      <p class="muted" style="font-size:12.5px;line-height:1.5">Für Bilder, Regale, Steckdosen oder Lampen: Senkrechte Laserlinie an die angezeigten Maße schieben und markieren.</p>`;
  } else {
    h = `<input class="inp" id="nT" placeholder="Raum oder Notiz, z. B. Bad: Fliesenhöhe 120 cm" maxlength="400"><button class="btn solid wide" data-tl="nAdd">Notiz speichern</button>` +
      (notes.length ? notes.slice().reverse().map(n => `<div class="note"><div class="t">${esc(n.t)}</div><div class="d"><span>${new Date(n.d).toLocaleDateString('de-DE')}</span><span><button class="muted" data-ns="${n.d}">Teilen</button> · <button class="muted" data-nd="${n.d}">Löschen</button></span></div></div>`).join('')
        : '<div class="empty">Hier notierst du Maße und Höhen pro Raum.</div>');
  }
  $('#toolBody').innerHTML = h;
  if (tool === 'slope') { calcSlope(); $$('#toolBody .inp').forEach(i => i.oninput = calcSlope); }
  if (tool === 'grid') { calcGrid(); $$('#toolBody .inp').forEach(i => i.oninput = calcGrid); }
  if (tool === 'level') drawLevel();
}
function drawLevel() {
  if (!$('#lvBox')) return;
  const useL = lvSrc === 'laser' && tilt;
  const A = useL ? {mode: 'flat', ax: -(tilt.x - (lvCal.lx || 0)), ay: tilt.y - (lvCal.ly || 0)} : lvAngles();
  const flat = A.mode === 'flat';
  $('#lvFlat').hidden = !flat; $('#lvEdge').hidden = flat;
  const st = LV.steady || useL;
  $('#lvHint').innerHTML = (st ? '<b class="tagok">● ruhig</b> · ' : '<span class="muted">● bewegt</span> · ') + (flat ? 'flach – Libelle' : A.mode === 'land' ? 'quer an der Kante' : 'hochkant an der Kante');
  if (LV.g && $('#lvDiag')) $('#lvDiag').textContent = 'Sensor ' + (LV.src ? 'Schwerkraft' : N ? 'Beschleunigung' : 'Browser') + ' · x ' + LV.g[0].toFixed(3) + ' · y ' + LV.g[1].toFixed(3) + ' · z ' + LV.g[2].toFixed(3) + ' · ' + (useL ? 'Laser' : LV.mode);
  if (flat) {
    const x = lvShow('fx', A.ax, 0.1), y = lvShow('fy', A.ay, 0.1);
    const cx = Math.max(-1, Math.min(1, A.ax / 8)) * 95, cy = Math.max(-1, Math.min(1, A.ay / 8)) * 95;
    $('#lvB').style.transform = `translate(${cx}px,${-cy}px)`;
    $('#lvl').classList.toggle('ok', Math.abs(A.ax) < .25 && Math.abs(A.ay) < .25);
    $('#lvX').firstChild.nodeValue = fmt(x) + '°'; $('#lvY').firstChild.nodeValue = fmt(y) + '°';
    return;
  }
  /* Kante: Inhalt so drehen, dass er für dich aufrecht steht; Blase wandert zum höheren Ende */
  $('#lvRot').style.transform = `rotate(${A.rot}deg)`;
  const e = lvShow('e', A.e, 0.05), pc = Math.tan(A.e * Math.PI / 180) * 100;
  const bx = Math.max(-1, Math.min(1, A.e / 4)) * 120;
  $('#lvTB').style.transform = `translateX(${bx}px)`;
  const ok = Math.abs(A.e) < .15; $('#lvTube').classList.toggle('ok', ok); $('#lvBig').classList.toggle('ok', ok);
  $('#lvBig').textContent = fmt(Math.abs(e), 2) + '°';
  $('#lvSub').textContent = fmt(Math.abs(lvShow('pc', pc, 0.01)), 2) + ' % · ' + fmt(Math.abs(lvShow('mm', pc * 10, 0.1)), 1) + ' mm/m' + (Math.abs(A.e) >= .15 ? (A.e > 0 ? ' · rechts höher' : ' · links höher') : '');
  $('#lvLean').textContent = Math.abs(A.lean) > 6 ? 'Handy ' + fmt(Math.abs(A.lean), 0) + '° gekippt – senkrechter halten' : '';
}
function calcSlope() {
  const len = num($('#sLen').value), pc = num($('#sPc').value);
  const s = {len: $('#sLen').value, pc: $('#sPc').value, rlen: $('#rLen').value, rmm: $('#rMm').value, hl: $('#hL').value, ht: $('#hT').value};
  LS.set('slope', s);
  $('#sRes').innerHTML = isFinite(len * pc) ? fmt(len * 10 * pc / 100, 1) + ' mm<small>Höhenunterschied · ' + fmt(Math.atan(pc / 100) * 180 / Math.PI, 2) + '° · ' + fmt(pc * 10, 1) + ' mm/m</small>' : '–';
  const rl = num(s.rlen), rm = num(s.rmm);
  $('#rRes').innerHTML = rl > 0 && isFinite(rm) ? fmt(rm / (rl * 10) * 100, 2) + ' %<small>' + fmt(Math.atan(rm / (rl * 10)) * 180 / Math.PI, 2) + '° · ' + fmt(rm / (rl / 100), 1) + ' mm/m</small>' : '–';
  const hl = num(s.hl), ht = num(s.ht);
  $('#hRes').innerHTML = isFinite(hl - ht) ? fmt(Math.abs(ht - hl), 1) + ' cm ' + (ht >= hl ? 'über' : 'unter') + ' der Linie<small>Ab der Laserlinie mit dem Zollstock ' + (ht >= hl ? 'nach oben' : 'nach unten') + ' messen</small>' : '–';
}
function calcGrid() {
  const w = num($('#gW').value), n = Math.max(1, Math.round(num($('#gN').value))), o = num($('#gO').value) || 0, ev = $('#gE').value.trim(), e = ev === '' ? null : num(ev);
  LS.set('grid', {w: $('#gW').value, n: $('#gN').value, o: $('#gO').value, e: ev});
  if (!(w > 0) || n * o > w) { $('#gRes').innerHTML = '<div class="empty">Passt nicht auf die Wand.</div>'; $('#gRuler').innerHTML = ''; return; }
  let gap, start;
  if (e == null) { gap = (w - n * o) / (n + 1); start = gap; } else { gap = n > 1 ? (w - 2 * e - n * o) / (n - 1) : 0; start = n > 1 ? e : (w - o) / 2; }
  if (gap < 0) { $('#gRes').innerHTML = '<div class="empty">Randabstand zu groß.</div>'; $('#gRuler').innerHTML = ''; return; }
  const items = []; for (let i = 0; i < n; i++) { const l = start + i * (o + gap); items.push([l, l + o / 2, l + o]); }
  const W = $('#gRuler').clientWidth || 300, sc = W / w;
  $('#gRuler').innerHTML = items.map(it => `<i style="left:${it[0] * sc}px;width:${Math.max(2, o * sc)}px"></i><u style="left:${it[1] * sc}px"></u>`).join('');
  $('#gRes').innerHTML = `<div class="result">${fmt(gap, 1)} cm<small>Abstand zwischen den Stücken</small></div>` +
    items.map((it, i) => `<div class="rowx"><div class="l">Stück ${i + 1}<small>links ${fmt(it[0], 1)} · rechts ${fmt(it[2], 1)} cm</small></div><span class="tagok">Mitte ${fmt(it[1], 1)} cm</span></div>`).join('');
}
$('#toolTabs').addEventListener('click', e => { const c = e.target.closest('[data-t]'); if (!c) return; tool = c.dataset.t; lvSet(view === 'tools' && tool === 'level'); renderTools(); });
$('#toolBody').addEventListener('click', e => {
  const t = e.target, l = t.closest('[data-tl]');
  const sr = t.closest('[data-src]'); if (sr) { lvSrc = sr.dataset.src; return renderTools(); }
  const lf = t.closest('[data-lvf]'); if (lf) { LV.force = lf.dataset.lvf; LS.set('lvForce', LV.force); LV.shown = {}; if (LV.g) LV.mode = lvMode(...LV.g); return renderTools(); }
  const ns = t.closest('[data-ns]'); if (ns) { const n = notes.find(x => x.d == ns.dataset.ns); if (n) N ? N.share('Notiz', n.t) : toast(n.t); return; }
  const nd = t.closest('[data-nd]'); if (nd) { notes = notes.filter(x => x.d != nd.dataset.nd); LS.set('notes', notes); return renderTools(); }
  if (!l) return;
  if (l.dataset.tl === 'cal') {
    if (lvSrc === 'laser' && tilt) { lvCal.lx = tilt.x; lvCal.ly = tilt.y; toast('Nullpunkt Laser gesetzt'); }
    else { const A0 = lvAngles(); if (A0.mode === 'flat') { lvCal.fx += A0.ax; lvCal.fy += A0.ay; toast('Nullpunkt flach gesetzt'); } else { lvCal.e += A0.e; toast('Nullpunkt Kante gesetzt'); } }
    LS.set('lvCal', lvCal); LV.shown = {}; drawLevel(); }
  if (l.dataset.tl === 'calReset') { Object.assign(lvCal, {fx: 0, fy: 0, e: 0, lx: 0, ly: 0}); LS.set('lvCal', lvCal); LV.shown = {}; toast('Nullpunkt zurückgesetzt'); drawLevel(); }
  if (l.dataset.tl === 'nAdd') { const v = $('#nT').value.trim(); if (!v) return; notes.push({t: v, d: Date.now()}); LS.set('notes', notes); renderTools(); }
});

/* ================= Navigation ================= */
let view = 'laser';
function show(v) {
  if (v === 'fb') return openFeedback();
  if (v === 'mat') { MS.state.tab = 'mat'; MS.state.tabInit = true; v = 'mess'; navSel = 'mat'; }
  else if (v === 'mess' && navSel === 'mat' && view === 'mess') { MS.state.tab = 'mess'; navSel = null; }
  else navSel = null;
  view = v;
  $$('.view').forEach(x => x.classList.toggle('active', x.id === 'v-' + v));
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === (navSel || (v === 'learn' ? 'set' : v))));
  if (v === 'laser') { renderLaser(); renderHero(); }
  if (v === 'tools') renderTools();
  lvSet(v === 'tools' && tool === 'level');
  if (v === 'learn') renderLearn();
  if (v === 'set') renderSettings();
  if (v === 'mess') MS.render(); else if (N) N.keepScreen(cfg.keepScreen && conn === 'on');
}
let navSel = null;
document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) show(g.dataset.goto); });
/* Material-Punkt in der Leiste: aktiv, solange der Material-Reiter offen ist */
function syncNav() { if (view !== 'mess') return; const m = MS.state.tab === 'mat'; navSel = m ? 'mat' : null; $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === (m ? 'mat' : 'mess'))); }
function renderAll() { renderHero(); if (view === 'laser') renderLaser(); if (view === 'learn') renderLearn(); if (view === 'set') renderSettings(); }
$('#nav').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) show(b.dataset.v); });

/* ================= Einstellungen ================= */
function sw(id, on) { return `<label class="sw"><input type="checkbox" data-set="${id}" ${on ? 'checked' : ''}><span></span></label>`; }
function row(l, s, right) { return `<div class="set"><div class="l">${l}${s ? '<small>' + s + '</small>' : ''}</div>${right}</div>`; }
const ok = '<span class="tagok" style="font-size:13px">✓</span>';
function renderSettings() {
  const bt = N ? N.btAllowed() : true, ov = N ? N.canOverlay() : false, nt = N ? N.notifAllowed() : true;
  let h = '';
  h += '<div class="sec-t">Feedback</div>';
  h += row('Feedback', 'Lob, Fehler oder Wünsche teilen', '<button class="btn" data-act="fb">Senden</button>');
  h += '<div class="sec-t">Laser</div>';
  h += row('Modell', 'Bestimmt die Linien auf der Startseite', `<span class="muted" style="font-size:13px">${cfg.model}</span>`);
  h += `<div class="chips" style="margin:2px 0 10px" id="setModel">${Object.keys(MODELS).map(m => `<button class="chip ${cfg.model === m ? 'on' : ''}" data-m="${m}">${m}</button>`).join('')}</div>`;
  h += row('Linien umbenennen', lineNames().join(' · '), '<button class="btn" data-act="names">Ändern</button>');
  h += row('Automatisch verbinden', cfg.lastName ? 'Mit ' + esc(cfg.lastName) + ' beim Suchen' : 'Mit dem zuletzt genutzten Laser', sw('autoConnect', cfg.autoConnect));
  h += row('Warnung bei Schieflage', 'Ab ' + fmt(cfg.tiltMax, 1) + '° Neigung (Nivellierbereich S-Serie ±4°)', `<span class="muted" style="font-size:13px">${fmt(cfg.tiltMax, 1)}°</span>`);
  h += `<div class="chips" style="margin:2px 0 10px" id="setTilt">${[2, 3, 3.5, 4].map(v => `<button class="chip ${cfg.tiltMax === v ? 'on' : ''}" data-tm2="${v}">${fmt(v, 1)}°</button>`).join('')}</div>`;
  h += row('Bildschirm anlassen', 'Solange ein Laser verbunden ist', sw('keepScreen', cfg.keepScreen));
  h += row('Vibration beim Tippen', '', sw('haptic', cfg.haptic));
  h += row('Lino spricht', 'Hinweise unter Lino anzeigen', sw('bubble', cfg.bubble));
  h += row('Laser anlernen', 'Linien-Assistent, Tasten, Fernbedienung, Protokoll', '<button class="btn" data-act="learn">Öffnen</button>');
  h += '<div class="sec-t">Berechtigungen</div>';
  h += row('Bluetooth in der Nähe', bt ? 'Erteilt' : 'Nötig, um den Laser zu finden', bt ? ok : '<button class="btn" data-act="bt">Erlauben</button>');
  h += row('Mitteilungen', nt ? 'Erteilt' : 'Für den Hinweis nach Updates', nt ? ok : '<button class="btn" data-act="notif">Erlauben</button>');
  h += row('Über anderen Apps einblenden', ov ? 'Erteilt' : 'Optional: Neustart nach Updates', ov ? ok : '<button class="btn" data-act="relaunch">Einrichten</button>');
  { const ma = N && N.musicAccess ? N.musicAccess() : false; h += row('Musiktitel (Benachrichtigungszugriff)', ma ? 'Erteilt – Titel und Interpret unter ♪' : 'Optional: zeigt unter ♪, was gerade läuft', ma ? ok : '<button class="btn" data-act="musInfoOn">Erlauben</button>'); }
  h += '<div class="sec-t">Daten</div>';
  h += row('Zuordnungen teilen', 'Als Text sichern oder an Claude schicken', '<button class="btn" data-act="exp">Teilen</button>');
  h += row('Zuordnungen einfügen', 'Aus einem geteilten Text übernehmen', '<button class="btn" data-act="imp">Einfügen</button>');
  h += '<div class="sec-t">Updates</div>';
  h += row('Bei jedem Öffnen nach Updates suchen', 'Sieht bei GitHub nach (' + UPD_REPO + ')', sw('autoUpdate', cfg.autoUpdate));
  h += row('Jetzt nach Updates suchen', LS.get('updLast', ''), '<button class="btn" data-act="updCheck">Suchen</button>');
  h += row('Nach dem Update automatisch starten', ov ? 'Ist eingerichtet' : 'Braucht einmalig „Über anderen Apps einblenden“. Ohne: Meldung zum Öffnen.', ov ? ok : '<button class="btn" data-act="relaunch">Einrichten</button>');
  h += '<div class="sec-t">Info &amp; Hilfe</div>';
  h += row('Neuigkeiten', 'Was sich in den letzten Versionen getan hat', '<button class="btn" data-act="news">Ansehen</button>');
  h += row('Einführung', 'Was LaserWerk alles kann', '<button class="btn" data-act="intro">Ansehen</button>');
  h += row('Datenschutz', 'Kein Konto, kein Tracking, keine Datenweitergabe', '<button class="btn" data-act="priv">Lesen</button>');
  h += `<div class="foot">${APP} ${VER}<br>${N ? esc(N.deviceInfo()) : ''}</div>`;
  $('#settings').innerHTML = h;
}
$('#settings').addEventListener('change', e => {
  const k = e.target.dataset.set; if (!k) return;
  cfg[k] = e.target.checked; saveCfg();
  if (k === 'keepScreen' && N) N.keepScreen(cfg.keepScreen && conn === 'on');
  renderSettings();
});
$('#settings').addEventListener('click', e => {
  const m = e.target.closest('[data-m]'); if (m) { setModel(m.dataset.m); renderSettings(); renderHero(); return; }
  const tm2 = e.target.closest('[data-tm2]'); if (tm2) { cfg.tiltMax = +tm2.dataset.tm2; saveCfg(); return renderSettings(); }
  const b = e.target.closest('[data-act]'); if (!b) return;
  switch (b.dataset.act) {
    case 'bt': return N && N.requestBt();
    case 'notif': return N && N.requestNotif();
    case 'relaunch': return N && N.allowOverlay();
    case 'names': return editNames();
    case 'learn': return show('learn');
    case 'exp': { const t = JSON.stringify({app: APP, v: VER, model: cfg.model, toggles, map, keys, rxKeys, scenes}); return N ? N.share(APP + ' Zuordnungen', t) : toast('Teilen geht nur auf dem Handy'); }
    case 'imp': return importMap();
    case 'updCheck': return checkUpdate(true);
    case 'news': return openNews(NEWS.slice(0, 6), 'Neuigkeiten');
    case 'intro': return openNews(INTRO, 'Einführung');
    case 'fb': return openFeedback();
    case 'musInfoOn': cfg.musHide = false; saveCfg(); return N && !N.musicAccess() ? musAccessSheet() : toast('Titelanzeige ist an');
    case 'priv': return openSheet('Datenschutz', PRIVACY);
  }
});
function editNames() {
  const n = lineNames();
  openSheet('Linien umbenennen', n.map((x, i) => `<label class="muted" style="font-size:11.5px">Linie ${i + 1}</label><input class="inp" data-ni="${i}" value="${esc(x)}" maxlength="24">`).join('') +
    '<p class="muted" style="font-size:12px">Enthält ein Name „Vertikal“, zeigt Lino einen senkrechten Strahl.</p><div class="big-row"><button class="btn" id="nmReset">Standard</button><button class="btn solid" id="nmGo">Speichern</button></div>');
  const all = LS.get('lineNames', {}) || {};
  $('#nmGo').onclick = () => { all[cfg.model] = $$('[data-ni]').map(i => i.value.trim() || 'Linie ' + (+i.dataset.ni + 1)); LS.set('lineNames', all); $('#sheet').hidden = true; renderSettings(); };
  $('#nmReset').onclick = () => { delete all[cfg.model]; LS.set('lineNames', all); $('#sheet').hidden = true; renderSettings(); };
}
function importMap() {
  openSheet('Zuordnungen einfügen', '<textarea id="impT" rows="6" placeholder="Geteilten Text hier einfügen"></textarea><button class="btn solid wide" id="impGo">Übernehmen</button>');
  $('#impGo').onclick = () => {
    try {
      const o = JSON.parse($('#impT').value);
      if (o.toggles) { toggles = o.toggles; tgChecked = true; saveTg(); } if (o.map) map = o.map; if (o.keys) keys = o.keys; if (o.rxKeys) rxKeys = o.rxKeys; if (o.scenes) scenes = o.scenes; if (o.model) cfg.model = o.model;
      saveMap(); LS.set('keys', keys); LS.set('rxKeys', rxKeys); LS.set('scenes', scenes); saveCfg(); pushKeys();
      $('#sheet').hidden = true; toast('Übernommen'); renderAll();
    } catch (e) { toast('Das ist kein gültiger LaserWerk-Text'); }
  };
}
function openSheet(t, html) { $('#sheetTitle').textContent = t; $('#sheetBody').onclick = null; $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; }
$('#sheetClose').addEventListener('click', () => { $('#sheet').hidden = true; if (learnRemote) { learnRemote = false; pushKeys(); } });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') { $('#sheet').hidden = true; if (learnRemote) { learnRemote = false; pushKeys(); } } });
const PRIVACY = '<div class="ds"><h4>Kurz gesagt</h4><ul><li>Kein Konto, keine Werbung, kein Tracking.</li><li>Die Verbindung zum Laser läuft direkt per Bluetooth – ohne Huepar-Konto und ohne Cloud.</li><li>Zuordnungen, Szenen und Notizen bleiben auf dem Handy.</li></ul><h4>Was ins Internet geht</h4><ul><li>Update-Prüfung: eine Abfrage bei GitHub (' + UPD_REPO + ').</li><li>Feedback und Protokoll nur, wenn du es selbst über das Teilen-Menü verschickst.</li></ul><h4>Berechtigungen</h4><ul><li>Bluetooth in der Nähe: Laser finden und steuern. Der Standort wird nicht genutzt.</li><li>Mitteilungen (optional): Hinweis nach Updates.</li><li>Über anderen Apps einblenden (optional): Neustart nach Updates.</li></ul></div>';

/* ================= Einführung & Neuigkeiten ================= */
const ART = {
  logo: '<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="34" stroke-width="1.8"/><path class="a float" d="M8 60h104"/><path class="m" d="M60 8v104"/><circle class="fa pulse" cx="60" cy="60" r="4"/></svg>',
  lines: '<svg viewBox="0 0 200 200"><rect x="78" y="86" width="44" height="40" rx="10"/><circle class="m" cx="100" cy="98" r="6"/><path class="a pulse" d="M14 106h172"/><path class="a pulse" d="M100 18v172"/><path class="m" d="M40 40l120 120"/></svg>',
  learn: '<svg viewBox="0 0 200 200"><rect x="40" y="46" width="78" height="108" rx="12"/><path class="m" d="M56 70h46M56 90h46M56 110h30"/><g class="float"><path class="a" d="M132 80h40M160 68l12 12-12 12" stroke-width="1.6"/></g><circle class="fa pulse" cx="150" cy="128" r="6"/></svg>',
  remote: '<svg viewBox="0 0 200 200"><rect x="74" y="30" width="52" height="140" rx="18"/><circle cx="100" cy="64" r="12"/><circle class="fa pulse" cx="88" cy="104" r="6"/><circle class="fa pulse" cx="112" cy="104" r="6"/><path class="m" d="M88 132h24M88 146h24"/><path class="m wave" d="M100 20q10-8 20 0"/></svg>',
  scene: '<svg viewBox="0 0 200 200"><path class="m" d="M30 150h140"/><rect x="40" y="60" width="50" height="34" rx="8"/><rect x="110" y="60" width="50" height="34" rx="8" class="a"/><rect x="40" y="108" width="50" height="34" rx="8" class="a"/><rect x="110" y="108" width="50" height="34" rx="8"/></svg>',
  timer: '<svg viewBox="0 0 200 200"><circle cx="100" cy="108" r="54"/><path d="M100 108V76"/><path class="a" d="M100 108l24 14" stroke-width="1.8"/><path class="m" d="M86 40h28"/><circle class="fa pulse" cx="100" cy="108" r="4"/></svg>',
  level: '<svg viewBox="0 0 200 200"><rect x="26" y="84" width="148" height="34" rx="17"/><path class="m" d="M100 84v34"/><g class="float"><rect class="a" x="86" y="92" width="28" height="18" rx="9"/></g><path class="m" d="M40 150h120"/></svg>',
  grid: '<svg viewBox="0 0 200 200"><path class="m" d="M20 160h160"/><rect x="34" y="70" width="28" height="36" rx="3"/><rect x="86" y="70" width="28" height="36" rx="3"/><rect x="138" y="70" width="28" height="36" rx="3"/><path class="a pulse" d="M48 30v140M100 30v140M152 30v140"/></svg>',
  lino: '<svg viewBox="0 0 120 120"><path class="a" d="M-10 60h140"/><g class="float"><circle cx="60" cy="60" r="34" stroke-width="2.2" style="fill:#000"/><circle class="fa pulse" cx="60" cy="26" r="4.5"/><path d="M43 58q5-7 10 0M67 58q5-7 10 0" stroke-width="1.8"/><path d="M50 71q10 9 20 0" stroke-width="1.8"/></g></svg>',
  tilt: '<svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="60"/><path class="m" d="M40 100h120M100 40v120"/><circle class="m" cx="100" cy="100" r="16" stroke-dasharray="4 4"/><g class="float"><circle class="fa" cx="108" cy="94" r="11"/></g></svg>',
  feedback: '<svg viewBox="0 0 200 200"><path d="M46 52h108a14 14 0 0 1 14 14v52a14 14 0 0 1-14 14H96l-30 24v-24H46a14 14 0 0 1-14-14V66a14 14 0 0 1 14-14z"/><path class="m" d="M60 80h80M60 98h52"/><circle class="fa pulse" cx="150" cy="58" r="6"/></svg>'
};
const INTRO = [
  {art: 'logo', t: 'Willkommen bei LaserWerk', p: 'Deine eigene Steuerung für Huepar-Kreuzlinienlaser der S-Serie. Ohne Konto, ohne Cloud – direkt per Bluetooth.'},
  {art: 'lines', t: 'Jede Linie einzeln', p: 'Oben rechts verbinden, dann jede 360°-Linie per Tipp an- und ausschalten. Lino zeigt dir mit seinen Strahlen, was gerade leuchtet.'},
  {art: 'learn', t: 'Einmal prüfen, dann passt es', p: 'Der Linien-Assistent drückt jede Taste des Lasers per Bluetooth. LaserWerk sieht an der Rückmeldung, was sich geändert hat – du tippst nur an, welche Linie es war.'},
  {art: 'tilt', t: 'Neigung live', p: 'Der Laser meldet viermal pro Sekunde, wie schief er steht. LaserWerk zeigt das als Libelle und warnt, bevor er den Nivellierbereich verlässt.'},
  {art: 'remote', t: 'Freie Tasten belegen', p: 'Belege die Tasten einer Bluetooth-Fernbedienung oder die Lautstärketasten: Linie umschalten, Szene abrufen, Auto-Aus starten.'},
  {art: 'scene', t: 'Szenen', p: 'Speichere Kombinationen wie „Fliesen“ oder „Trockenbau“ und ruf sie mit einem Tipp ab.'},
  {art: 'timer', t: 'Auto-Aus', p: 'Vergessen gibt es nicht mehr: Nach 5 Minuten bis 2 Stunden schaltet LaserWerk alle Linien ab.'},
  {art: 'grid', t: 'Boden vermessen', p: 'Unter „Messen“: Grundriss mit Raster, Punkt für Punkt den Abstand zur Laserlinie eintragen, Heatmap, Schichtdicke, Material und Export für ChatGPT oder Claude.'},
  {art: 'level', t: 'Werkzeuge', p: 'Wasserwaage mit Nullpunkt, Gefälle-Rechner, Abstands-Raster für Bilder und Regale und Notizen pro Raum.'},
  {art: 'lino', t: 'Das ist Lino', p: 'Lino strahlt, wenn Linien an sind, wartet beim Suchen und döst, wenn nichts verbunden ist. Tipp ihn an für einen Hinweis.'},
  {art: 'feedback', t: 'Feedback & Updates', p: 'Feedback mit Vorauswahl findest du in den Einstellungen. Neue Versionen findet LaserWerk bei jedem Öffnen selbst.'}
];
const NEWS = [
  {v: '3.4', art: 'level', t: 'Wasserwaage: Lage wählbar', p: 'Flach liegend zeigt die Libelle jetzt „lange Seite“ und „kurze Seite“ – egal wie herum du das Handy hinlegst. Die Lage-Erkennung ist robuster, und mit „Immer flach“ oder „Immer Kante“ legst du sie fest. Die kleine Zeile darunter zeigt die Rohwerte des Sensors.'},
  {v: '3.3', art: 'level', t: 'Ruhige Wasserwaage', p: 'Die Wasserwaage rechnet jetzt direkt mit dem Schwerkraftsensor – kein Springen mehr, auch nicht quer. Sie erkennt selbst flach, hochkant oder quer und dreht die Anzeige mit, damit du sie lesen kannst. Ausreißer werden geschluckt, „● ruhig“ zeigt, wann der Wert steht. Nullpunkt gilt je Lage.'},
  {v: '3.2', art: 'grid', t: 'Flächen je Raum', p: 'Material → Flächen: für jeden Raum die Quadratmeter direkt eintragen, z. B. ausgemessen oder aus dem Bauplan. Daneben steht die Fläche aus dem Plan, unten die Summe, die in die Menge eingeht. Ausgeschlossene Bereiche werden jetzt automatisch abgezogen.'},
  {v: '3.1', art: 'scene', t: 'Türdurchgänge messen', p: 'Messen → „Türen“: Die ganze Etage erscheint, du tippst mitten in einen Durchgang – die App legt dort eine Tür ◆ an und erkennt die beiden Räume. Wert eingeben, fertig. Auto › springt von Tür zu Tür. Bestehende Messungen bleiben unberührt.'},
  {v: '3.1', art: 'grid', t: 'Zielhöhe an den Türen ausrichten', p: 'Auswerten → Türdurchgänge: alle Türen mit ihrer Höhe im Vergleich zu den Räumen daneben. Mit „Zielhöhe ausrichten an: Türen“ wählst du höchste Tür, Ø aller Türen, tiefste Tür oder eine bestimmte – plus wie viel Schicht an der Tür liegen soll.'},
  {v: '3.1', art: 'tilt', t: 'Jeden Raum einzeln', p: 'Unter der Heatmap wählst du einen Raum: Die Karte zoomt hinein und darunter steht, wie viel du dort gießen musst (Ø, dünnste und dickste Stelle, kg, Säcke), was höher liegt als das Ziel und wie seine Türen passen. „Je Raum“ antippen geht auch.'},
  {v: '3.0', art: 'tilt', t: 'Berge abschleifen', p: 'Auswerten → „Höchste Punkte“: eine Tabelle zeigt für 5 bis 30 mm tiefere Zielhöhe, wie viele Punkte herausragen, wie tief und wie viel Fläche du schleifen müsstest – und wie dick die Schicht und wie viele Säcke es dann noch sind. Die Empfehlung ★ ist der größte Abtrag mit höchstens 1 m² Schleiffläche. Zeile antippen, um sie auf der Karte zu sehen. Auch im PDF auf Seite 2.'},
  {v: '2.9', art: 'grid', t: 'Ziel je Raum', p: 'Auswerten oder Material → Zielhöhe: „Gemeinsame Höhe“ oder „Ziel je Raum“. Je Raum wird jeder Raum für sich eben – Räume, die ohne Schwelle ineinander übergehen müssen, verbindest du. Beide Varianten stehen mit Schichtdicke, Kilo und Säcken direkt nebeneinander.'},
  {v: '2.9', art: 'tilt', t: 'Ausreißer finden', p: 'Die Plausibilität zeigt Punkte, die stark von ihren Nachbarn abweichen, und rechnet vor, wie dick die Schicht ohne sie wäre. Ein Tipp auf „Karte ›“ bringt dich direkt zum Punkt – nachmessen, korrigieren oder ausschließen, dann mit einem Tipp zurück.'},
  {v: '2.9', art: 'scene', t: 'Material unten in der Leiste', p: 'Material hat jetzt einen festen Platz unten – mit Produkt-Vorlagen (dünn, Standard, dick, Fließestrich) und einem Hinweis, was zu tun ist, wenn die Schicht dicker wird als dein Produkt erlaubt. Feedback findest du ganz oben in den Einstellungen.'},
  {v: '2.9', art: 'feedback', t: 'PDF mit Abtrag & Musiktitel', p: 'Das PDF bekommt eine zweite Seite mit den höchsten Punkten und dem Abtrag-Rechner. Und unter ♪ steht jetzt, was gerade läuft – einmal den Benachrichtigungszugriff erlauben.'},
  {v: '2.8', art: 'tilt', t: 'Höchste Punkte & Abtrag', p: 'Auswerten → Heatmap: Liste der höchsten Punkte und ein Abtrag-Rechner. Wähle 2–15 mm und sieh sofort, welche Stellen abzutragen wären, wie dünn die Schicht dann wird und wie viel Masse und Geld du sparst. Karte „Abtrag“ zeigt die Stellen in Orange/Rot.'},
  {v: '2.7', art: 'feedback', t: 'PDF zum Ausdrucken', p: 'Unter Auswerten → Export (oder „PDF ›“ bei der Heatmap): eine A4-Seite mit beiden Heatmaps, nötiger Schichtdicke in Grün/Rot, Kennzahlen, Raumtabelle, Material und Kosten. Quer- oder Hochformat, mit Vorschau.'},
  {v: '2.6', art: 'tilt', t: 'Nötige Schichtdicke auf einen Blick', p: 'Unter Auswerten → Heatmap steht jetzt ganz oben, wie dick du an der tiefsten Stelle ausgleichen musst – grün, wenn es zur Maximalschicht deines Produkts passt, rot, wenn nicht.'},
  {v: '2.5', art: 'scene', t: 'Punkte einzeln ausschließen', p: '⋯ → „Punkte ausschließen“: alle Punkte antippen, die nicht mitzählen sollen (rot markiert), dann „Ausschließen“. Mit „Aufnehmen“ holst du sie genauso zurück. Die Werte bleiben gespeichert.'},
  {v: '2.4', art: 'tilt', t: 'Karte drehen', p: 'Im Messbildschirm drehst du die Karte frei mit zwei Fingern – so, wie du gerade im Raum stehst. Der Knopf ⟳ dreht in 90°-Schritten. Zahlen und Werte bleiben immer aufrecht lesbar.'},
  {v: '2.3', art: 'scene', t: 'Räume und Bereiche ausschließen', p: 'Im Messbildschirm unter ⋯: „Bereich ausschließen“ (zwei Ecken antippen, z. B. um einen Absatz) oder „Ganzen Raum ausschließen“. Die Werte bleiben gespeichert, zählen aber nicht mehr für Höhenunterschied, Zielhöhe, Heatmap und Material. Einzelne Punkte: ⋯ → „Nicht werten“.'},
  {v: '2.2', art: 'remote', t: 'Musiksteuerung', p: 'Oben rechts neben Bluetooth: ♪ antippen für Play/Pause, Titel vor/zurück und Lautstärke. Steuert die laufende Musik-App (YouTube Music, Spotify …). Die Befehle lassen sich auch auf Fernbedienungs-Tasten legen.'},
  {v: '2.1', art: 'tilt', t: '„Lücken schätzen“ verbessert', p: 'Schätzt jetzt alle offenen, übersprungenen und nicht messbaren Punkte eines Raums, sobald dort mindestens zwei Werte gemessen sind – schraffiert dargestellt. Eine Meldung sagt, wie viele Felder geschätzt wurden.'},
  {v: '2.0', art: 'grid', t: 'Messen ganz neu', p: 'Die Karte ist jetzt der Messbildschirm: groß, mit zwei Fingern zoombar, Punkte fingergroß. Punkt antippen, Wert tippen, Speichern – fertig. Gemessene Punkte färben sich sofort nach Höhe und zeigen ihren Wert.'},
  {v: '2.0', art: 'scene', t: 'Drei klare Bereiche', p: 'Messen · Auswerten · Einrichten. Räume wechselst du direkt auf der Karte: „Übersicht“ antippen, dann den Raum. Seltene Aktionen (Überspringen, Nicht messbar, Laser versetzen) liegen hinter ⋯ oder einem langen Druck auf den Punkt.'},
  {v: '2.0', art: 'learn', t: 'Eigene Punkte & Auto-weiter', p: 'Mit „＋ Punkt“ setzt du per Tipp eigene Messpunkte – auch ganz ohne Raster (Einrichten → Punkte → Frei). „Auto-weiter“ springt nach dem Speichern zum nächsten Punkt und lässt sich abschalten.'},
  {v: '1.13', art: 'scene', t: 'Raum wechseln – immer erreichbar', p: 'Oben im Messmodus steht jetzt fest die Raumleiste mit „Raum wechseln“, auch beim Scrollen. Alternativ tippst du unten in der Eingabeleiste auf den Raumnamen.'},
  {v: '1.12', art: 'learn', t: 'Nicht messbare zurückholen', p: 'Nicht messbare Punkte stehen als graues ✕ auf der Karte. Antippen → „Wieder aufnehmen und jetzt messen?“ – falls das Hindernis weg ist. Auch über „Werte“ und die Raum-fertig-Seite.'},
  {v: '1.11', art: 'scene', t: 'Bleibt im Raum', p: 'LaserWerk springt nicht mehr von selbst in den nächsten Raum. Ist ein Raum erledigt, entscheidest du: nächster Raum, Übersprungene nachmessen oder anderer Raum. Auf der Mini-Karte stehen die Punktnummern, ein Tipp fragt erst nach.'},
  {v: '1.10', art: 'learn', t: 'Kompakte Zifferntasten', p: 'Im Messmodus tippst du jetzt auf einer eigenen, flachen Zifferntastatur mit zwei Reihen. Die große Android-Tastatur bleibt zu, Grundriss und Messpunkte bleiben sichtbar. Umschalten im Projektmenü unter „Eingabe“.'},
  {v: '1.9', art: 'learn', t: 'Eingabe immer sichtbar', p: 'Beim Eintippen eines Messwerts sitzt die Eingabezeile jetzt direkt über der Tastatur – mit Punktnummer, großem Wert und „Speichern & weiter“. Nichts wird mehr verdeckt.'},
  {v: '1.8', art: 'remote', t: 'Laser versetzen – Schritt für Schritt', p: 'Tipp im Messmodus auf „Laser versetzen“ und wähl den Raum. LaserWerk sucht den passenden Übergabepunkt, sagt dir, was du vorher noch messen musst, wartet bis der Laser steht und rechnet den Höhenunterschied selbst ein.'},
  {v: '1.7', art: 'tilt', t: 'Zwischenstand beim Messen', p: 'Unter der Eingabe siehst du jetzt laufend: höchster und tiefster Punkt bisher, Unterschied im Raum, eine Mini-Heatmap des Raums und die letzten Werte. Die Auswertung funktioniert auch mit wenigen Punkten.'},
  {v: '1.7', art: 'learn', t: 'Nicht messbar & Laser versetzen', p: 'Neue Knöpfe im Messmodus: „Nicht messbar“ für verstellte Stellen und „Laser versetzen“ – führt dich mit Kontrollpunkt durch den Standortwechsel, damit alle Werte vergleichbar bleiben.'},
  {v: '1.6', art: 'scene', t: 'Räume selbst wählen', p: 'Unter Messen → Plan → 4 · Räume legst du fest, welche Räume du misst (Nummer antippen) und in welcher Reihenfolge (↑ ↓). Im Messmodus tippst du auf den Raumnamen und springst direkt in einen anderen Raum.'},
  {v: '1.5', art: 'grid', t: 'Grobe Übersicht', p: 'Unter Messen → Plan → Punkte jetzt „Grobe Übersicht“ wählen: etwa 10, 20, 30 oder 50 Punkte pro Raum, gleichmäßig verteilt. Für genaue Werte später aufs feste Raster wechseln – gemessene Punkte bleiben.'},
  {v: '1.5', art: 'learn', t: 'Raum fertig', p: 'Im Messmodus springst du mit „Raum fertig“ jederzeit in den nächsten Raum. Keine feste Punktzahl mehr – die Auswertung nimmt, was gemessen ist.'},
  {v: '1.4', art: 'feedback', t: 'Updates direkt von GitHub', p: 'LaserWerk sucht bei jedem Start im Repo catcar727/laserwerk nach neuen Versionen und installiert sie auf Wunsch selbst – danach öffnet sich die App wieder.'},
  {v: '1.3', art: 'grid', t: 'Neu: Boden vermessen', p: 'Der Bereich „Messen“ führt dich Punkt für Punkt durch deinen Keller: Grundriss mit Raster, Abstand zur Laserlinie eintippen, „Speichern & weiter“. Mit Korrektur, Rückgängig und Fortsetzen nach Neustart.'},
  {v: '1.3', art: 'tilt', t: 'Heatmap & Auswertung', p: 'Bodenhöhe und Schichtdicke als Heatmap, höchster und tiefster Punkt, Zielhöhe, Abtrag-Stellen und Laser-Sessions mit Kontrollpunkt.'},
  {v: '1.3', art: 'feedback', t: 'Export für ChatGPT & Claude', p: 'Bericht, beide Heatmaps als Bild und alle Messwerte als CSV mit einem Tipp teilen. Dazu JSON-Sicherung und Import mit Vorschau.'},
  {v: '1.3', art: 'scene', t: 'Ausgleichsmasse berechnen', p: 'Verbrauch, Sackgewicht, Preis und Reserve eintragen – LaserWerk rechnet Kilo, Säcke und Kosten je Raum aus. „Lernen“ findest du jetzt in den Einstellungen.'},
  {v: '1.2', art: 'lines', t: 'Alle vier Linien', p: 'Horizontal oben und unten, Vertikal vorne und seitlich. Die vierte Linie liegt auf Taste 1. Das Modell wählst du jetzt direkt unter den Linien.'},
  {v: '1.1', art: 'lines', t: 'Linien schalten jetzt richtig', p: 'Dein S03CG schaltet über Tasten-Befehle mit Rückmeldung. LaserWerk zeigt live, welche Linie wirklich leuchtet – auch wenn du am Laser selbst drückst.'},
  {v: '1.1', art: 'learn', t: 'Neuer Linien-Assistent', p: 'Drückt jede Taste per Bluetooth, erkennt die Änderung selbst und fragt nur noch, welche Linie es war. Danach schaltet er zurück.'},
  {v: '1.1', art: 'tilt', t: 'Neigung des Lasers', p: 'Libelle mit X/Y in Grad direkt vom Laser, Warnung bei Schieflage und der Laser als Wasserwaage in den Werkzeugen.'},
  {v: '1.1', art: 'remote', t: 'Fernbedienung erkennen', p: 'Ändert sich am Laser etwas, ohne dass die App es war, merkt LaserWerk das. So lassen sich auch Tasten der Laser-Fernbedienung belegen, wenn sie am Laser etwas umschalten.'},
  {v: '1.0', art: 'logo', t: 'LaserWerk ist da', p: 'Huepar-Protokoll eingebaut (Rahmen + CRC-8), Linien-Assistent, 120 Befehle zum Anlernen, Szenen, Auto-Aus, Tasten-Belegung und Werkzeuge.'}
];
const vNum = v => String(v || '0').split('.').reduce((a, x, i) => a + (+x || 0) / Math.pow(100, i), 0);
let newsIdx = 0, newsList = [];
function maybeShowNews() {
  const seen = LS.get('newsSeen', null);
  LS.set('newsSeen', VER);
  if (!seen) {
    const neu = NEWS.filter(n => n.v === VER);
    return openNews(INTRO.concat(neu.length ? [{art: 'logo', v: VER, t: 'Neu in ' + VER, p: neu.map(n => n.t).join(' · ')}] : []), 'Willkommen · Version ' + VER);
  }
  if (seen === VER) return;
  const list = NEWS.filter(n => vNum(n.v) > vNum(seen) && vNum(n.v) <= vNum(VER));
  if (list.length) openNews(list, 'Neu seit Version ' + seen);
}
function openNews(list, kicker) {
  newsList = list; newsIdx = 0;
  $('#newsKicker').textContent = kicker || 'Neuigkeiten';
  $('#newsTrack').innerHTML = list.map(n => `<div class="slide"><div class="art">${ART[n.art] || ''}</div><div class="tag">${n.v ? 'Version ' + n.v : APP}</div><h3>${n.t}</h3><p>${n.p}</p></div>`).join('');
  $('#newsDots').innerHTML = list.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('');
  $('#news').hidden = false; $('#newsTrack').scrollLeft = 0; newsMark(0);
}
function newsMark(i) {
  newsIdx = i;
  $$('#newsDots i').forEach((d, k) => d.classList.toggle('on', k === i));
  $$('#newsTrack .slide').forEach((d, k) => d.classList.toggle('vis', k === i));
  $('#newsNext').textContent = i === newsList.length - 1 ? 'Los geht’s' : 'Weiter';
}
function closeNews() { $('#news').hidden = true; askPermsOnce(); }
$('#newsTrack').addEventListener('scroll', e => { const t = e.target, i = Math.round(t.scrollLeft / t.clientWidth); if (i !== newsIdx) newsMark(i); });
$('#newsNext').addEventListener('click', () => {
  if (newsIdx >= newsList.length - 1) return closeNews();
  const t = $('#newsTrack'); t.scrollTo({left: (newsIdx + 1) * t.clientWidth, behavior: 'smooth'}); newsMark(newsIdx + 1);
});
$('#newsClose').addEventListener('click', closeNews);
/* Berechtigungen gesammelt beim ersten Start */
function askPermsOnce() {
  if (!N || LS.get('permAsked', false)) return;
  LS.set('permAsked', true);
  if (!N.btAllowed() || !N.notifAllowed()) N.requestAll();
}

/* ================= Feedback ================= */
const FB = {
  type: ['Lob', 'Fehler', 'Idee / Wunsch', 'Frage'],
  area: ['Verbindung', 'Linien', 'Messen', 'Heatmap', 'Export', 'Lernen', 'Fernbedienung', 'Szenen', 'Auto-Aus', 'Werkzeuge', 'Lino', 'Updates', 'Design', 'Sonstiges'],
  quick: ['Laser wird nicht gefunden', 'Verbindung bricht ab', 'Linie schaltet nicht', 'Falsche Linie schaltet', 'Laser antwortet nicht', 'Taste wird nicht erkannt', 'Wasserwaage ungenau', 'Wasserwaage springt', 'Update klappt nicht', 'Gefällt mir sehr']
};
const fbSel = {type: 'Lob', area: new Set(), quick: new Set(), rate: 0};
function fbRender() {
  $('#fbType').innerHTML = FB.type.map(t => `<button class="chip ${fbSel.type === t ? 'on' : ''}" data-fbt="${t}">${t}</button>`).join('');
  $('#fbArea').innerHTML = FB.area.map(t => `<button class="chip ${fbSel.area.has(t) ? 'on' : ''}" data-fba="${t}">${t}</button>`).join('');
  $('#fbQuick').innerHTML = FB.quick.map(t => `<button class="chip ${fbSel.quick.has(t) ? 'on' : ''}" data-fbq="${t}">${t}</button>`).join('');
  const words = ['', 'geht so', 'okay', 'gut', 'sehr gut', 'großartig'];
  $('#fbRate').innerHTML = [1, 2, 3, 4, 5].map(i => `<button class="${i <= fbSel.rate ? 'on' : ''}" data-fbr="${i}" aria-label="${i} von 5"></button>`).join('') + `<span>${fbSel.rate ? fbSel.rate + ' / 5 · ' + words[fbSel.rate] : 'antippen'}</span>`;
}
const devInfo = () => { try { return N ? N.deviceInfo() : navigator.userAgent; } catch (e) { return ''; } };
function openFeedback() { fbRender(); $('#fbDevInfo').textContent = APP + ' ' + VER + ' · ' + devInfo(); $('#fb').hidden = false; }
function closeFeedback() { $('#fb').hidden = true; }
function fbCompose() {
  const L = [APP + ' ' + VER + ' – Feedback', '', 'Art: ' + fbSel.type];
  if (fbSel.area.size) L.push('Bereich: ' + [...fbSel.area].join(', '));
  if (fbSel.rate) L.push('Bewertung: ' + '●'.repeat(fbSel.rate) + '○'.repeat(5 - fbSel.rate) + ' (' + fbSel.rate + '/5)');
  if (fbSel.quick.size) L.push('', ...[...fbSel.quick].map(q => '• ' + q));
  const txt = $('#fbText').value.trim(); if (txt) L.push('', txt);
  if ($('#fbDev').checked) L.push('', '—', 'App: ' + APP + ' ' + VER, 'Gerät: ' + devInfo(), 'Laser: ' + cfg.model + ' · ' + (cfg.lastName || '–') + ' · ' + conn + ' · Bits ' + (mask != null ? hex2(mask) : '–') + ' · Tasten ' + JSON.stringify(toggles));
  if ($('#fbLog').checked) L.push('', '— Protokoll —', logText().split('\n').slice(-60).join('\n'), '', 'Tasten: ' + JSON.stringify(toggles));
  return L.join('\n');
}
$('#fb').addEventListener('click', e => {
  if (e.target.id === 'fb') return closeFeedback();
  const b = e.target.closest('[data-fbt],[data-fba],[data-fbq],[data-fbr]'); if (!b) return;
  if (b.dataset.fbt) fbSel.type = b.dataset.fbt;
  const tog = (set, v) => set.has(v) ? set.delete(v) : set.add(v);
  if (b.dataset.fba) tog(fbSel.area, b.dataset.fba);
  if (b.dataset.fbq) tog(fbSel.quick, b.dataset.fbq);
  if (b.dataset.fbr) fbSel.rate = +b.dataset.fbr === fbSel.rate ? 0 : +b.dataset.fbr;
  fbRender();
});
$('#fbClose').addEventListener('click', closeFeedback);
$('#fbSend').addEventListener('click', () => {
  const text = fbCompose();
  if (N) N.share(APP + ' ' + VER + ' – Feedback', text);
  else { try { navigator.clipboard.writeText(text); toast('In die Zwischenablage kopiert'); } catch (e) {} }
  closeFeedback(); $('#fbText').value = ''; fbSel.area.clear(); fbSel.quick.clear(); fbSel.rate = 0;
});

/* ================= Updates (Repo-Kanal latest.json) ================= */
let updInfo = null, sessionSkip = 0;
async function checkUpdate(manual) {
  if (!manual && (!cfg.autoUpdate || !N)) return;
  if (!$('#upd').hidden) return;
  try {
    const r = await fetch(UPD_URL + '?t=' + Date.now(), {cache: 'no-store'});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const myCode = N ? N.versionCode() : 1;
    LS.set('updLast', 'Zuletzt geprüft: ' + new Date().toLocaleString('de-DE', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) + ' · neueste Version ' + (j.version || '–'));
    if (view === 'set') renderSettings();
    if (!j.url || !(j.versionCode > myCode)) { if (manual) toast(APP + ' ist aktuell'); return; }
    if (!manual && sessionSkip === j.versionCode) return;
    updInfo = j; openUpd();
  } catch (e) { if (manual) toast('Update-Suche fehlgeschlagen'); }
}
function openUpd() {
  const u = updInfo; if (!u) return;
  $('#updTitle').textContent = 'Update auf ' + u.version + ' verfügbar';
  $('#updSub').textContent = 'Installiert: ' + VER + (u.size ? ' · ' + (u.size / 1048576).toFixed(2).replace('.', ',') + ' MB' : '') + (u.date ? ' · ' + new Date(u.date).toLocaleDateString('de-DE') : '');
  $('#updNotes').textContent = String(u.notes || '').trim() || 'Neue Version von ' + APP + '.';
  $('#updBar').hidden = true; $('#updState').textContent = ''; $('#updGo').disabled = false; $('#updGo').textContent = 'Jetzt installieren';
  $('#updRelaunch').hidden = !N || N.canOverlay();
  $('#upd').hidden = false;
}
function closeUpd() { $('#upd').hidden = true; if (updInfo) sessionSkip = updInfo.versionCode; }
$('#updClose').addEventListener('click', closeUpd);
$('#relaunchAllow').addEventListener('click', () => N && N.allowOverlay());
$('#updGo').addEventListener('click', () => {
  if (!updInfo) return;
  if (!N) return window.open(updInfo.url);
  if (!N.canInstall()) {
    LS.set('pendingUpd', Object.assign({at: Date.now()}, updInfo));
    $('#updState').textContent = 'Erlaube ' + APP + ' einmalig „Unbekannte Apps installieren“. Danach geht es automatisch weiter.';
    return N.allowInstall();
  }
  $('#updGo').disabled = true; $('#updGo').textContent = 'Lade herunter …';
  $('#updBar').hidden = false; $('#updFill').style.width = '0';
  N.installUpdate(updInfo.url, updInfo.size || 0, updInfo.sha256 || '');
});
window.onUpdProgress = pc => {
  if (pc > 100) { $('#updFill').style.width = '100%'; $('#updGo').textContent = 'Installation läuft …'; $('#updState').textContent = 'Android fragt gleich nach der Bestätigung. Danach startet ' + APP + ' neu.'; return; }
  $('#updFill').style.width = pc + '%'; $('#updState').textContent = pc + ' %';
};
window.onUpdError = m => { $('#updGo').disabled = false; $('#updGo').textContent = 'Erneut versuchen'; $('#updState').textContent = 'Fehler: ' + m; };
function resumePendingUpdate() {
  const p = LS.get('pendingUpd', null); if (!p) return false;
  LS.set('pendingUpd', null);
  if (Date.now() - p.at > 10 * 60000 || !N || !N.canInstall() || !(p.versionCode > N.versionCode())) return false;
  updInfo = p; openUpd(); setTimeout(() => $('#updGo').click(), 400); return true;
}

/* ================= Zurück & Fortsetzen ================= */
window.onBack = () => {
  for (const id of ['#upd', '#fb', '#sheet', '#news']) if (!$(id).hidden) { if (id === '#upd') closeUpd(); else { $(id).hidden = true; if (id === '#sheet' && learnRemote) { learnRemote = false; pushKeys(); } } return true; }
  if (view !== 'laser') { show('laser'); return true; }
  return false;
};
window.onResume = () => {
  sessionSkip = 0;
  if (view === 'set') renderSettings();
  setTimeout(() => { if (!resumePendingUpdate()) checkUpdate(false); }, 800);
};

/* ================= Start ================= */
renderHero(''); renderLaser(); pushKeys();
(() => {
  const sp = $('#splash'); if (!sp) return;
  const hide = () => { sp.classList.add('out'); setTimeout(() => { sp.remove(); maybeShowNews(); if ($('#news').hidden) askPermsOnce(); }, 300); };
  setTimeout(hide, 1250);
  sp.addEventListener('click', hide, {once: true});
})();
setTimeout(() => { if (!resumePendingUpdate()) checkUpdate(false); }, 2600);
setTimeout(() => { try { const v = N ? N.updatedTo() : ''; if (v) toast(APP + ' ' + v + ' ist installiert'); } catch (e) {} }, 2300);
setTimeout(() => { if (N && cfg.autoConnect && cfg.lastAddr && N.btAllowed() && N.btOn() && conn === 'off') startScan(); }, 1800);

/* ================= Tastatur ================= */
/* Android meldet, wie weit die Tastatur die App verdeckt. Dann bekommt der Body die Klasse kb
   und das fokussierte Feld wird in den sichtbaren Bereich geschoben. */
let imeH = 0;
function keepFocusVisible() {
  const el = document.activeElement; if (!el || !/INPUT|TEXTAREA/.test(el.tagName)) return;
  if (el.closest('.kentry')) return; // Messmodus: Eingabeleiste sitzt fest über der Tastatur
  const sc = el.closest('.sheet-in') || el.closest('.view'); if (!sc) return;
  /* Feld und den Bestätigen-Knopf direkt darunter sichtbar machen */
  const r = el.getBoundingClientRect(); let bottom = r.bottom;
  const btn = [...sc.querySelectorAll('.btn.solid')].find(b => { const q = b.getBoundingClientRect(); return q.top >= r.top && q.top - r.bottom < 200; });
  if (btn) bottom = btn.getBoundingClientRect().bottom;
  const limit = window.innerHeight - imeH - 12;
  if (bottom > limit) sc.scrollTop += bottom - limit;
  else if (r.top < 70) sc.scrollTop -= 70 - r.top;
}
window.onIme = h => {
  imeH = h || 0;
  document.body.classList.toggle('kb', imeH > 40);
  setTimeout(keepFocusVisible, 60);
};
document.addEventListener('focusin', () => setTimeout(keepFocusVisible, 250));
/* Ohne Meldung von Android (z. B. im Browser): sichtbaren Bereich über visualViewport schätzen */
if (window.visualViewport) visualViewport.addEventListener('resize', () => {
  if (N && imeH) return;
  const h = Math.max(0, window.innerHeight - visualViewport.height);
  if (!N) { document.documentElement.style.setProperty('--ime', h + 'px'); window.onIme(h); }
});

/* ================= Musiksteuerung ================= */
function music(cmd) {
  const v = N ? N.media(cmd || '') : 50;
  const e = $('#musVol'); if (e) e.textContent = v >= 0 ? v + ' %' : '–';
  if (cmd === 'toggle' || !cmd) setTimeout(musState, 500);
  return v;
}
function musState() { $('#musBtn').classList.toggle('live', !!(N && N.musicActive())); musInfo(); }
/* Titel & Interpret – braucht einmalig Benachrichtigungszugriff */
function musInfo() {
  const el = $('#musInfo'); if (!el || $('#musBar').hidden) return;
  if (N && N.musicAccess && !N.musicAccess()) {
    if (cfg.musHide) { el.innerHTML = ''; el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '<span class="mi-t muted">Titel anzeigen?</span><button class="mi-b" data-mu="access">Zugriff erlauben</button><button class="mi-x" data-mu="noInfo" aria-label="Nicht mehr fragen">×</button>';
    return;
  }
  let o = null; try { o = N ? JSON.parse(N.musicInfo() || 'null') : {t: 'Beispieltitel', a: 'Interpret', app: 'YouTube', play: true}; } catch (e) {}
  el.hidden = false;
  el.innerHTML = o && (o.t || o.a) ? `<span class="mi-t">${esc(o.t || 'Unbekannter Titel')}</span><span class="mi-a">${esc([o.a, o.app].filter(Boolean).join(' · '))}</span>`
    : '<span class="mi-a">Gerade läuft nichts' + (o && o.app ? ' · ' + esc(o.app) : '') + '</span>';
}
function musAccessSheet() {
  openSheet('Musiktitel anzeigen', '<p>Damit LaserWerk Titel und Interpret von YouTube, Spotify & Co. anzeigen kann, braucht es den <b>Benachrichtigungszugriff</b>. LaserWerk liest damit nur die laufende Musik aus – keine Nachrichten, nichts wird gespeichert oder verschickt.</p><p class="muted">Ist der Schalter ausgegraut („Eingeschränkte Einstellung“): App-Info öffnen → oben rechts ⋮ → „Eingeschränkte Einstellungen zulassen“, dann nochmal hier.</p><div class="big-row"><button class="btn solid" id="maGo">Zugriff erlauben</button><button class="btn" id="maInfo">App-Info</button></div>');
  $('#maGo').onclick = () => { $('#sheet').hidden = true; if (N) N.openMusicAccess(); else toast('Nur auf dem Handy'); };
  $('#maInfo').onclick = () => { if (N) N.openAppInfo(); };
}
$('#musBtn').addEventListener('click', () => { const b = $('#musBar'); b.hidden = !b.hidden; $('#musBtn').classList.toggle('open', !b.hidden); if (!b.hidden) music(''); });
$('#musBar').addEventListener('click', e => { const b = e.target.closest('[data-mu]'); if (!b) return; buzz();
  if (b.dataset.mu === 'access') return musAccessSheet();
  if (b.dataset.mu === 'noInfo') { cfg.musHide = true; saveCfg(); return musInfo(); }
  music(b.dataset.mu); });
setInterval(() => { if (!document.hidden && !$('#musBar').hidden) musInfo(); }, 2000);
setInterval(() => { if (!document.hidden) musState(); }, 4000);
