/* LaserWerk · Messen (KellerMess) – Bodenvermessung mit dem Kreuzlinienlaser */
'use strict';
const MS = (() => {
  const S = {p: null, list: [], tab: 'plan', mode: 'view', vb: null, excA: null, moveId: null, ret: null, hm: 'height', est: false,
    q: '', fst: 'all', froom: 'all', drag: null, tiltBase: null, lastHmTap: null, pendingImport: null, warnOk: false};
  const IMG = {bestaetigt: {src: 'plan-bestaetigt.png', w: 1319, h: 817}, original: {src: 'plan-original.png', w: 1319, h: 747}};
  const fname = id => 'km_' + id.replace(/[^A-Za-z0-9]/g, '') + '.json';
  const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : null; };
  const f1 = (x, d = 1) => x == null || !isFinite(x) ? '–' : (Math.round(x * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d).replace('.', ',');
  const mm = x => x == null ? '–' : Math.round(x) + ' mm';
  const m2 = x => f1(x, 2) + ' m²';
  const vib = () => { if (S.p && S.p.settings.vibrate && navigator.vibrate) try { navigator.vibrate(35); } catch (e) {} };
  const roomById = id => S.p.rooms.find(r => r.id === id);
  const ptById = id => S.p.points.find(x => x.id === id);
  const STL = {open: 'offen', done: 'gemessen', skip: 'übersprungen', excl: 'ausgeschlossen'};
  const KIND = {grid: 'Raster', extra: 'Zusatz', 'tuer-l': 'Tür links', 'tuer-m': 'Tür mittig', 'tuer-r': 'Tür rechts', ecke: 'Ecke', senke: 'Senke', erhebung: 'Erhebung', kontroll: 'Kontrollpunkt'};

  /* ================= Speichern ================= */
  function persist() {
    const p = S.p; if (!p) return false;
    p.updated = Date.now();
    const text = JSON.stringify(p);
    try {
      if (N) return N.fsWrite(fname(p.id), text);
      localStorage.setItem('km_' + p.id, text); return true;
    } catch (e) { return false; }
  }
  function readProj(id) {
    try {
      const t = N ? N.fsRead(fname(id)) : localStorage.getItem('km_' + id);
      if (!t) return null; const o = JSON.parse(t); return KM.validateBackup(o).length ? null : KM.migrate(o);
    } catch (e) { return null; }
  }
  function loadList() {
    let ids = [];
    try {
      if (N) ids = JSON.parse(N.fsList()).map(n => n.replace(/^km_|\.json$/g, ''));
      else ids = Object.keys(localStorage).filter(k => k.startsWith('km_')).map(k => k.slice(3));
    } catch (e) {}
    S.list = ids.map(id => { const o = readProj(id); return o ? {id: o.id, name: o.name, demo: o.demo, updated: o.updated, n: o.points.length, m: Object.keys(o.meas).length} : null; }).filter(Boolean)
      .sort((a, b) => b.updated - a.updated);
  }
  function open(id) { const o = readProj(id); if (!o) { toast('Projekt konnte nicht geladen werden'); return; } S.p = o; S.vb = null; LS.set('kmCur', id); }
  function createProject(demo) {
    const p = KM.newProject(demo ? 'DEMO – Beispielwerte' : 'Keller', demo);
    if (demo) {
      p.confirm = {calib: true, bounds: true, grid: true, ref: true}; p.ref.desc = 'Demo: Laserlinie ca. 1 m über Boden';
      KM.generateGrid(p);
      p.points.forEach((pt, i) => {
        if (i % 23 === 7) { pt.status = 'skip'; return; }
        const v = Math.round(1000 + 11 * Math.sin(pt.x / 2100) + 7 * Math.cos(pt.y / 1400) + pt.x / 16460 * 14 + ((i * 37) % 5) - 2);
        KM.setMeasurement(p, pt.id, v, 'demo');
      });
      p.hist = [];
    }
    S.p = p; LS.set('kmCur', p.id);
    if (!persist()) toast('Speichern fehlgeschlagen');
    loadList();
  }

  /* ================= Karte (SVG in mm) ================= */
  function fullBox(p) {
    const b = KM.bbox(p.rooms.flatMap(r => r.zones.map(z => z.poly)));
    return [b.x0 - 300, b.y0 - 300, b.x1 - b.x0 + 600, b.y1 - b.y0 + 600];
  }
  const VIR = ['#440154', '#46327e', '#365c8d', '#277f8e', '#1fa187', '#4ac16d', '#a0da39', '#fde725'];
  const grindCol = t => { t = Math.max(0, Math.min(1, t)); return `rgb(${Math.round(232 + 3 * t)},${Math.round(176 - 110 * t)},${Math.round(75 - 20 * t)})`; };
  function ramp(t) {
    t = Math.max(0, Math.min(1, t)); const k = t * (VIR.length - 1), i = Math.floor(k), f = k - i;
    const a = VIR[i], b = VIR[Math.min(VIR.length - 1, i + 1)];
    const c = j => Math.round(parseInt(a.substr(j, 2), 16) * (1 - f) + parseInt(b.substr(j, 2), 16) * f);
    return 'rgb(' + c(1) + ',' + c(3) + ',' + c(5) + ')';
  }
  /* Wert je Punkt für die Heatmap */
  function heatValues(an) {
    const p = S.p, out = [];
    an.all.forEach(i => {
      if (isDoor(i.pt)) return;
      if (i.pt.status === 'excl' && !S.est) return;
      let d = i.pt.status === 'excl' ? null : i.d, est = false;
      if (d == null && S.est) { d = KM.estimate(p, i.pt, an); est = d != null; }
      let v = null, cut = false, thick = false, flat = false;
      if (d != null) {
        if (S.hm === 'grind') { if (i.layer != null && !est) { const dep = abV() + p.mat.minLayer - i.layer; if (dep > 0) v = dep; else flat = true; } }
        else if (S.hm === 'height') v = an.maxD != null ? an.maxD - d : null;
        else if (i.room.level && zr(an, i.room) != null) { v = d - (i.room.finish || 0) - zr(an, i.room); cut = v < 0; thick = v > p.mat.maxLayer; }
      }
      out.push({i, d, v, est, cut, thick, flat});
    });
    return out;
  }
  const zr = (an, r) => an.zRooms && an.zRooms[r.id] != null ? an.zRooms[r.id] : null;
  /* Produkt-Vorlagen: Richtwerte, die Angaben auf dem Sack haben Vorrang */
  const TPL = [
    {n: 'Ausgleichsmasse dünn', d: '1–10 mm', cons: 1.5, minLayer: 1, maxLayer: 10, bag: 25},
    {n: 'Ausgleichsmasse Standard', d: '2–30 mm', cons: 1.6, minLayer: 2, maxLayer: 30, bag: 25},
    {n: 'Ausgleichsmasse dick', d: '5–60 mm', cons: 1.7, minLayer: 5, maxLayer: 60, bag: 25},
    {n: 'Fließ-/Schnellestrich', d: '20–80 mm', cons: 2.0, minLayer: 20, maxLayer: 80, bag: 25}];
  /* Analyse mit anderer Zielart oder ohne bestimmte Punkte – für Vergleiche */
  function anWith(o) {
    const p = S.p, q = Object.assign({}, p, {mat: Object.assign({}, p.mat, o.mat || {})});
    if (o.drop) q.points = p.points.map(pt => o.drop.has(pt.id) ? Object.assign({}, pt, {status: 'excl'}) : pt);
    return KM.analyze(q);
  }
  const maxOf = an => { const ly = an.all.filter(i => i.layer != null); return ly.length ? Math.max(...ly.map(i => i.layer)) : null; };
  const meanOf = an => { const ly = an.all.filter(i => i.layer != null); return ly.length ? ly.reduce((t, i) => t + Math.max(0, i.layer), 0) / ly.length : null; };
  /* Hinweis, wenn die nötige Schicht über der Maximalschicht des Produkts liegt */
  function thickHint(an, maxL) {
    const p = S.p, mx = p.mat.maxLayer; if (maxL == null || maxL <= mx) return '';
    const th = an.all.filter(i => i.tooThick), rooms = [...new Set(th.map(i => i.room.code))];
    const area = th.reduce((t, i) => { const g = KM.cellOf(p, i.pt) / 1000; return t + g * g; }, 0);
    const need = Math.ceil(maxL / 5) * 5, fit = TPL.filter(t => t.maxLayer >= maxL);
    return `<div class="kls warn kthick"><b>${th.length} Punkte</b> (≈ ${f1(area, 1)} m²${rooms.length ? ' · ' + rooms.join(', ') : ''}) brauchen mehr als die ${f1(mx, 0)} mm deines Produkts. Möglichkeiten:
      <ul><li>Produkt bis mindestens ${need} mm wählen${fit.length ? ' – z. B. Vorlage „' + fit[0].n + '“ unter Material' : ''}</li><li>In ${Math.ceil(maxL / mx)} Lagen arbeiten (jede ≤ ${f1(mx, 0)} mm, Zwischentrocknung und Grundierung nach Hersteller)</li>${p.mat.zMode !== 'room' ? '<li>„Ziel je Raum“ einschalten, wenn nicht alle Räume schwellenlos ineinander übergehen müssen</li>' : ''}<li>Tiefe Stellen vorab mit Estrich oder Mörtel auffüllen</li></ul></div>`;
  }
  /* Zielart: eine gemeinsame Höhe für alles oder je Raum eine eigene */
  function zBlock(an) {
    const p = S.p, room = an.zMode === 'room';
    const other = anWith({mat: {zMode: room ? 'common' : 'room'}});
    const A = room ? other : an, B = room ? an : other;
    const col = (o, t, on) => `<div class="kzc${on ? ' on' : ''}"><small>${t}</small><b>${maxOf(o) != null ? f1(maxOf(o), 0) : '–'} mm</b><span>max. Schicht · Ø ${meanOf(o) != null ? f1(meanOf(o), 0) : '–'} mm</span><span>${f1(o.kg, 0)} kg · ${o.bags} Säcke${p.mat.price ? ' · ' + f1(o.cost, 0) + ' €' : ''}</span></div>`;
    let h = `<div class="chips"><button class="chip ${room ? '' : 'on'}" data-zm="common">Gemeinsame Höhe</button><button class="chip ${room ? 'on' : ''}" data-zm="room">Ziel je Raum</button></div>
      <div class="kzcmp">${col(A, 'Gemeinsame Höhe', !room)}${col(B, 'Ziel je Raum', room)}</div>
      <p class="muted ks">${room ? 'Jeder Raum wird für sich eben – an Türen zwischen nicht verbundenen Räumen entsteht ein Absatz. Räume, die ohne Schwelle ineinander übergehen müssen, hier verbinden: Sie bekommen eine gemeinsame Höhe.' : 'Alle nivellierten Räume bekommen exakt dieselbe Höhe – keine Absätze an den Türen, aber die tiefste Stelle im ganzen Keller bestimmt die Dicke.'}</p>`;
    if (room) h += '<div class="fb-l">Schwellenlos verbunden</div>' + p.rooms.filter(r => r.level && !r.exclude).map(r => { const o = an.rooms.find(x => x.room === r);
      return `<div class="rowx"><div class="l">${esc(r.code)} · ${esc(r.name)}<small>${o && o.z != null ? 'Ziel ' + Math.round(o.z) + ' mm' + (o.maxLayer != null ? ' · max. Schicht ' + f1(o.maxLayer, 0) + ' mm' : '') : 'noch keine Werte'}</small></div><button class="chip ${r.link ? 'on' : ''}" data-zlink="${r.id}">${r.link ? 'verbunden' : 'eigene Höhe'}</button></div>`; }).join('');
    return h;
  }
  /* Ein Raum einzeln: was muss hier gegossen oder abgeschliffen werden, um auf die gemeinsame Höhe zu kommen */
  function roomCard(an, r) {
    const p = S.p, o = an.rooms.find(x => x.room === r); if (!o) return '';
    const ref = an.zRef === 'door' ? an.refName + ' ' + an.refD + ' mm' : an.zMode === 'room' && !r.link ? 'eigene Höhe dieses Raums' : 'höchster Punkt';
    const ds = (an.doors || []).filter(x => x.rooms.includes(r) && x.i.d != null);
    let h = `<div class="kroomcard"><div class="krh"><b>${esc(r.code)} · ${esc(r.name)}</b><span>${o.z != null ? 'Ziel ' + Math.round(o.z) + ' mm · ' + ref : 'noch kein Ziel'}</span></div>`;
    if (!r.level) h += '<p class="muted ks">Dieser Raum wird nicht nivelliert (Einrichten → Räume).</p>';
    else if (o.meanLayer != null) {
      h += `<div class="kstats k3"><div><b>${f1(o.meanLayer, 0)}</b><small>mm Ø gießen</small></div><div><b>${f1(Math.max(0, o.layerMin), 0)}–${f1(o.maxLayer, 0)}</b><small>mm dünn–dick</small></div><div><b>${f1(o.kg, 0)}</b><small>kg${p.mat.bag ? ' · ' + Math.ceil(o.kg * (1 + (p.mat.reserve || 0) / 100) / p.mat.bag) + ' Säcke' : ''}</small></div></div>`;
      if (o.cutCount) h += `<div class="kls warn">${o.cutCount} Stelle${o.cutCount > 1 ? 'n liegen' : ' liegt'} höher als das Ziel – bis ${f1(-o.cutMax, 0)} mm abschleifen oder Ziel anheben.</div>`;
      h += `<p class="muted ks">Boden hier im Mittel ${Math.round(o.medD)} mm (${o.minD}–${o.maxD}). Damit liegt dieser Raum ${o.z != null ? Math.round(o.medD - o.z - (r.finish || 0)) + ' mm' : '–'} unter der Zielhöhe.</p>`;
    }
    if (ds.length) h += '<div class="fb-l">Türen dieses Raums</div>' + ds.map(x => `<div class="rowx kgo" data-gdoor="${x.i.pt.id}"><div class="l">${doorName(x.i.pt)}<small>${x.i.d} mm · ${x.i.layer != null ? (x.i.layer < 0 ? 'liegt ' + f1(-x.i.layer, 0) + ' mm über dem Ziel' : 'Schicht ' + f1(x.i.layer, 0) + ' mm') : '–'}</small></div><span class="kgoa">Karte ›</span></div>`).join('');
    return h + '</div>';
  }
  /* Türdurchgänge: Übersicht, Vergleich mit den Räumen, Zielhöhe daran ausrichten */
  function doorBlock(an) {
    const p = S.p, dl = an.doors || [], dm = dl.filter(o => o.i.d != null), mt = p.mat;
    let h = '';
    if (!dl.length) return `<p class="muted ks">Türdurchgänge sind meist die ebensten Stellen – und genau dort muss der neue Boden später anschließen. Miss in jedem Durchgang einen Punkt mittig in der Laibung, dann kannst du die Zielhöhe daran ausrichten.</p><button class="btn wide solid" data-k="goDoors">Türen messen ›</button>`;
    if (dm.length) h += `<div class="kstats"><div><b>${dm.length}/${dl.length}</b><small>Türen gemessen</small></div><div><b>${an.doorMax - an.doorMin}</b><small>mm Spanne (${an.doorMin}–${an.doorMax})</small></div></div>`;
    h += dl.slice().sort((a, b) => +a.i.pt.label.slice(1) - +b.i.pt.label.slice(1)).map(o => { const pt = o.i.pt;
      return `<div class="rowx kgo" data-gdoor="${pt.id}"><div class="l">${doorName(pt)}<small>${o.i.d != null ? o.side.filter(x => x.diff != null).map(x => esc(x.r.code) + ' Ø ' + Math.round(x.med) + ' (Tür ' + (x.diff <= 0 ? Math.abs(Math.round(x.diff)) + ' mm höher' : Math.round(x.diff) + ' mm tiefer') + ')').join(' · ') || 'Räume noch ohne Werte' : 'noch nicht gemessen'}</small></div><span class="kv">${o.i.d != null ? o.i.d : '–'}</span></div>`; }).join('');
    const without = p.rooms.filter(r => r.level && !r.exclude && an.rooms.some(o => o.room === r && o.measured) && !dl.some(o => o.rooms.includes(r)));
    if (without.length) h += `<p class="muted ks">Noch ohne Tür: ${without.map(r => esc(r.code)).join(', ')}.</p>`;
    h += '<button class="btn wide" data-k="goDoors">Türen messen / ergänzen ›</button>';
    h += `<div class="fb-l">Zielhöhe ausrichten an</div><div class="chips"><button class="chip ${mt.zRef === 'door' ? '' : 'on'}" data-zref="auto">Höchster Punkt</button><button class="chip ${mt.zRef === 'door' ? 'on' : ''}" data-zref="door"${dm.length ? '' : ' disabled'}>Türen</button></div>`;
    if (mt.zRef === 'door' && dm.length) {
      const rd = mt.refDoor || 'high';
      h += `<div class="chips">${[['high', 'höchste Tür'], ['avg', 'Ø aller Türen'], ['low', 'tiefste Tür']].map(([k, t]) => `<button class="chip ${rd === k ? 'on' : ''}" data-rdoor="${k}">${t}</button>`).join('')}${dm.slice().sort((a, b) => +a.i.pt.label.slice(1) - +b.i.pt.label.slice(1)).map(o => `<button class="chip ${rd === o.i.pt.id ? 'on' : ''}" data-rdoor="${o.i.pt.id}">${esc(o.i.pt.label)}</button>`).join('')}</div>
        <div class="f2"><div><label>Schicht an der Tür (mm)</label><input class="inp" data-mat="doorLayer" inputmode="decimal" value="${mt.doorLayer != null && mt.doorLayer !== '' ? mt.doorLayer : f1(mt.minLayer, 0)}"></div><div><label>Ergibt Zielabstand</label><div class="inp ro">${an.z != null ? Math.round(an.z) + ' mm' : '–'}</div></div></div>
        <p class="muted ks">Ziel = ${esc(an.refName || '')} ${an.refD != null ? Math.round(an.refD) : ''} mm − ${f1(mt.doorLayer != null && mt.doorLayer !== '' ? +mt.doorLayer : mt.minLayer, 0)} mm. 0 = der neue Boden schließt bündig an die Tür an. Alles, was höher liegt als das Ziel, wird zum Abschleifen markiert. Manueller Zielabstand (unten) hat Vorrang.</p>`;
    }
    return h;
  }
  function heatRange(hv, an) {
    if (S.hm === 'grind') return [0, Math.max(1, abV())];
    if (S.hm === 'height') return [0, Math.max(1, an.diff || 1)];
    const vs = hv.filter(h => h.v != null && !h.cut).map(h => h.v);
    return [0, Math.max(S.p.mat.maxLayer, vs.length ? Math.max(...vs) : 1)];
  }
  function mapSVG(o) {
    const p = S.p; o = o || {};
    const vb = o.vb || S.vb || fullBox(p);
    const c = p.calib, kx = c.m[0] / (c.px[2] - c.px[0]), ky = c.m[1] / (c.px[3] - c.px[1]), im = IMG[c.img] || IMG.bestaetigt;
    let s = `<svg class="kmap${o.cls ? ' ' + o.cls : ''}" viewBox="${vb.join(' ')}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">`;
    s += '<defs><pattern id="hatch" width="160" height="160" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V160" stroke="#7d7d7d" stroke-width="30"/></pattern>' +
      '<pattern id="hatchE" width="120" height="120" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V120" stroke="rgba(0,0,0,.55)" stroke-width="40"/></pattern>';
    if (o.heat) p.rooms.forEach(r => { s += `<clipPath id="cl-${r.id}">${r.zones.map(z => `<polygon points="${z.poly.map(q => q.join(',')).join(' ')}"/>`).join('')}</clipPath>`; });
    s += '</defs>';
    if (!o.noImg) s += `<image class="kimg" href="${im.src}" x="${-c.px[0] * kx}" y="${-c.px[1] * ky}" width="${im.w * kx}" height="${im.h * ky}" preserveAspectRatio="none"/>`;
    p.rooms.forEach(r => {
      const cur = o.room && o.room === r.id;
      r.zones.forEach(z => { s += `<polygon class="kz${cur ? ' cur' : o.focus ? ' dim' : ''}${r.level ? '' : ' nolv'}${r.measure === false || r.exclude ? ' off' : ''}" points="${z.poly.map(q => q.join(',')).join(' ')}"/>`; });
    });
    /* Heatmap-Zellen */
    if (o.heat) {
      const an = o.an, hv = o.hv, [lo, hi] = heatRange(hv, an);
      hv.forEach(h => {
        const g = KM.cellOf(p, h.i.pt), x = h.i.pt.x - g / 2, y = h.i.pt.y - g / 2;
        const fill = h.flat ? '#3b3b3b' : h.v == null ? '#262626' : S.hm === 'grind' ? grindCol((h.v - lo) / (hi - lo || 1)) : h.cut ? '#e5674f' : ramp((h.v - lo) / (hi - lo || 1));
        s += `<rect class="hc${h.est ? ' est' : ''}" data-hp="${h.i.pt.id}" x="${x}" y="${y}" width="${g}" height="${g}" fill="${fill}" clip-path="url(#cl-${h.i.room.id})"/>`;
        if (h.est) s += `<rect x="${x}" y="${y}" width="${g}" height="${g}" fill="url(#hatchE)" clip-path="url(#cl-${h.i.room.id})" pointer-events="none"/>`;
        if (h.thick) s += `<rect x="${x + 25}" y="${y + 25}" width="${g - 50}" height="${g - 50}" fill="none" stroke="#e8b04b" stroke-width="40" pointer-events="none" clip-path="url(#cl-${h.i.room.id})"/>`;
      });
      p.rooms.forEach(r => r.zones.forEach(z => { s += `<polygon class="kzo" points="${z.poly.map(q => q.join(',')).join(' ')}"/>`; }));
      (an.doors || []).forEach(o => { const pt = o.i.pt, v = o.i.d == null ? null : S.hm === 'height' ? an.maxD - o.i.d : o.i.layer != null ? Math.round(o.i.layer) : null;
        s += `<g class="mdoor" data-hp="${pt.id}"><rect x="${pt.x - 170}" y="${pt.y - 170}" width="340" height="340" transform="rotate(45 ${pt.x} ${pt.y})"/><text x="${pt.x}" y="${pt.y + 62}">${v == null ? esc(pt.label) : v}</text></g>`; });
      if (an.highest) s += `<g class="mk hi"><circle cx="${an.highest.pt.x}" cy="${an.highest.pt.y}" r="150"/><text x="${an.highest.pt.x}" y="${an.highest.pt.y - 210}">▲ höchster</text></g>`;
      if (an.lowest) s += `<g class="mk lo"><circle cx="${an.lowest.pt.x}" cy="${an.lowest.pt.y}" r="150"/><text x="${an.lowest.pt.x}" y="${an.lowest.pt.y - 210}">▼ tiefster</text></g>`;
    }
    p.rooms.forEach(r => (r.excl || []).forEach(e => { s += `<polygon class="kex" data-ex="${r.id}:${e.id}" points="${e.poly.map(q => q.join(',')).join(' ')}"/>`; }));
    p.walls.forEach(w => { s += `<line class="kwall" x1="${w.line[0][0]}" y1="${(w.line[0][1] + w.line[1][1]) / 2}" x2="${w.line[1][0]}" y2="${(w.line[0][1] + w.line[1][1]) / 2}"/>`; });
    /* Punkte */
    if (!o.heat && !o.noPts) {
      const big = vb[2] < 6000;
      p.points.forEach(pt => {
        if (o.room && pt.room !== o.room && !o.allPts) return;
        const cls = 'kp ' + pt.status + (pt.kind !== 'grid' ? ' xtra' : '') + (o.cur === pt.id ? ' now' : '') + (o.next === pt.id ? ' nx' : '');
        if (pt.status === 'excl') { const q = big || o.focus ? 85 : 65; s += `<g class="kx" data-pt="${pt.id}"><circle cx="${pt.x}" cy="${pt.y}" r="${q + 40}" fill="transparent"/><path d="M${pt.x - q} ${pt.y - q}L${pt.x + q} ${pt.y + q}M${pt.x + q} ${pt.y - q}L${pt.x - q} ${pt.y + q}"/></g>`; }
        else s += `<circle class="${cls}" data-pt="${pt.id}" cx="${pt.x}" cy="${pt.y}" r="${o.cur === pt.id ? 150 : big ? 75 : 60}"/>`;
        if (o.labels && (big || o.focus)) { const fs = Math.round(Math.max(80, vb[2] / 34)); s += `<text class="kl" x="${pt.x}" y="${pt.y - fs * 0.9}" style="font-size:${fs}px">${esc(String(+(pt.label.split('-')[1] || 0)) || pt.label)}</text>`; }
      });
      if (o.cur) { const c2 = ptById(o.cur); if (c2) s += `<circle class="kring" cx="${c2.x}" cy="${c2.y}" r="260"/>`; }
    }
    /* Raumnamen */
    if (!o.noNames) p.rooms.forEach(r => { const b = KM.bbox(r.zones.map(z => z.poly)), z0 = r.zones[r.zones.length - 1]; const cb = KM.bbox([z0.poly]); s += `<text class="kn" x="${(cb.x0 + cb.x1) / 2}" y="${cb.y0 + 260}">${esc(r.code)}</text>`; });
    /* Editor-Griffe */
    if (S.mode === 'edit' && o.edit) p.rooms.forEach((r, ri) => r.zones.forEach((z, zi) => z.poly.forEach((q, vi) => { s += `<circle class="kh" data-h="${ri}:${zi}:${vi}" cx="${q[0]}" cy="${q[1]}" r="140"/>`; })));
    if (S.excA && o.edit) s += `<circle class="kh a" cx="${S.excA[0]}" cy="${S.excA[1]}" r="120"/>`;
    s += '</svg>';
    return s;
  }
  /* Zoomen & Verschieben mit Fingern */
  function bindMap(el, onTap, opts) {
    const svg = el.querySelector('svg'); if (!svg) return;
    const ptrs = new Map(); let start = null, moved = false;
    const rg = svg.querySelector('g.rot');
    const conv = el => (cx, cy) => { const pt = svg.createSVGPoint(); pt.x = cx; pt.y = cy; const m = el.getScreenCTM(); if (!m) return [0, 0]; const r = pt.matrixTransform(m.inverse()); return [r.x, r.y]; };
    const toMm = conv(rg || svg), toView = conv(svg);
    let g2 = null;
    const getVB = () => svg.getAttribute('viewBox').split(' ').map(Number);
    const setVB = v => { svg.setAttribute('viewBox', v.join(' ')); if (opts && opts.store) opts.store(v); else if (!opts || !opts.fixed) S.vb = v; };
    let lpT = null, lpFired = false;
    svg.addEventListener('pointerdown', e => {
      svg.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const h = e.target.closest && e.target.closest('[data-h]');
      if (h && S.mode === 'edit') { const [ri, zi, vi] = h.dataset.h.split(':').map(Number); S.drag = {ri, zi, vi}; }
      start = {vb: getVB(), pts: [...ptrs.values()].map(a => a.slice()), t: e.target}; moved = false;
      clearTimeout(lpT); lpFired = false;
      if (opts && opts.onLong && ptrs.size === 1) { const cx = e.clientX, cy = e.clientY, tg = e.target; lpT = setTimeout(() => { if (!moved && ptrs.size === 1) { lpFired = true; opts.onLong(toMm(cx, cy), tg); } }, 520); }
    });
    svg.addEventListener('pointermove', e => {
      if (!ptrs.has(e.pointerId) || !start) return;
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const cur = [...ptrs.values()];
      if (Math.hypot(cur[0][0] - start.pts[0][0], cur[0][1] - start.pts[0][1]) > 8 || cur.length > 1) { moved = true; clearTimeout(lpT); }
      if (S.drag) {
        const q = toMm(e.clientX, e.clientY), r = S.p.rooms[S.drag.ri];
        r.zones[S.drag.zi].poly[S.drag.vi] = [Math.round(q[0] / 10) * 10, Math.round(q[1] / 10) * 10];
        const hEl = svg.querySelector(`[data-h="${S.drag.ri}:${S.drag.zi}:${S.drag.vi}"]`); if (hEl) { hEl.setAttribute('cx', q[0]); hEl.setAttribute('cy', q[1]); }
        return;
      }
      if (opts && opts.fixed) return;
      const r = svg.getBoundingClientRect(), v = start.vb;
      if (cur.length >= 2 && start.pts.length >= 2 && opts && opts.rot && rg) {
        /* zwei Finger: zoomen, verschieben und drehen um die Fingermitte */
        const sp = start.pts, ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
        if (!g2) g2 = {a0: rotA(), ang0: ang(sp[0], sp[1]), d0: Math.hypot(sp[0][0] - sp[1][0], sp[0][1] - sp[1][1]), pm: toMm((sp[0][0] + sp[1][0]) / 2, (sp[0][1] + sp[1][1]) / 2), on: false, a: rotA()};
        let da = ang(cur[0], cur[1]) - g2.ang0; da = ((da + 540) % 360) - 180;
        if (!g2.on && Math.abs(da) > 12) { g2.on = true; g2.off = da; }
        g2.a = g2.on ? g2.a0 + da - g2.off : g2.a0;
        const d1 = Math.hypot(cur[0][0] - cur[1][0], cur[0][1] - cur[1][1]), f = Math.max(0.15, Math.min(6, g2.d0 / (d1 || 1)));
        const w = Math.max(opts.minW || 1500, Math.min(30000, v[2] * f)), hh = w * v[3] / v[2];
        const fx = ((cur[0][0] + cur[1][0]) / 2 - r.left) / r.width, fy = ((cur[0][1] + cur[1][1]) / 2 - r.top) / r.height;
        const V = toV(g2.pm, g2.a), rc = rotC();
        rg.setAttribute('transform', `rotate(${g2.a} ${rc[0]} ${rc[1]})`);
        setVB([V[0] - fx * w, V[1] - fy * hh, w, hh]);
      } else if (cur.length >= 2 && start.pts.length >= 2) {
        const d0 = Math.hypot(start.pts[0][0] - start.pts[1][0], start.pts[0][1] - start.pts[1][1]), d1 = Math.hypot(cur[0][0] - cur[1][0], cur[0][1] - cur[1][1]);
        const f = Math.max(0.15, Math.min(6, d0 / (d1 || 1)));
        const w = Math.max((opts && opts.minW) || 1500, Math.min(30000, v[2] * f)), hh = w * v[3] / v[2];
        const mx = (start.pts[0][0] + start.pts[1][0]) / 2, my = (start.pts[0][1] + start.pts[1][1]) / 2;
        const fx = (mx - r.left) / r.width, fy = (my - r.top) / r.height;
        setVB([v[0] + fx * (v[2] - w), v[1] + fy * (v[3] - hh), w, hh]);
      } else if (cur.length === 1) {
        const sc = v[2] / r.width;
        setVB([v[0] - (cur[0][0] - start.pts[0][0]) * sc, v[1] - (cur[0][1] - start.pts[0][1]) * sc, v[2], v[3]]);
      }
    });
    const end = e => {
      ptrs.delete(e.pointerId);
      if (S.drag) { const d = S.drag; S.drag = null; persist(); if (Object.keys(S.p.meas).length) toast('Grenze geändert – vorhandene Punkte bleiben, wie sie sind'); render(); return; }
      clearTimeout(lpT);
      if (g2 && ptrs.size < 2) { const gg = g2; g2 = null; if (gg.on && opts.onRotEnd) { ptrs.clear(); start = null; return opts.onRotEnd(gg.a); } }
      if (!moved && !lpFired && start && ptrs.size === 0) { const q = toMm(e.clientX, e.clientY); onTap && onTap(q, start.t); }
      if (ptrs.size === 0) start = null; else start = {vb: getVB(), pts: [...ptrs.values()].map(a => a.slice()), t: null};
    };
    svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', e => { ptrs.delete(e.pointerId); start = null; S.drag = null; });
    svg.addEventListener('wheel', e => { e.preventDefault(); const v = getVB(), f = e.deltaY > 0 ? 1.15 : 0.87, q = toView(e.clientX, e.clientY); setVB([q[0] - (q[0] - v[0]) * f, q[1] - (q[1] - v[1]) * f, v[2] * f, v[3] * f]); }, {passive: false});
  }

  /* ================= Render ================= */
  const TABS = [['plan', 'Plan'], ['mess', 'Messen'], ['werte', 'Werte'], ['ausw', 'Auswertung'], ['mat', 'Material'], ['exp', 'Export']];
  function render() {
    const root = $('#messBody'); if (!root) return;
    if (!S.p) { const id = LS.get('kmCur', null); if (id) open(id); }
    if (!S.p) {
      loadList();
      if (S.list.length) { open(S.list[0].id); }
    }
    if (!S.p) {
      root.innerHTML = `<div class="page-t">Messen</div><p class="lead">Boden mit dem Kreuzlinienlaser vermessen: Abstand Boden → Laserlinie an jedem Rasterpunkt eintragen, LaserWerk rechnet Höhen, Schichtdicke und Ausgleichsmasse aus.</p>
        ${sec('Projekt', '', `<button class="btn solid wide" data-k="newKeller">Kellerprojekt anlegen</button><p class="muted" style="font-size:12.5px;line-height:1.5">Mit deinem Grundriss: 8 Räume, ca. 138 m². Kalibrierung, Grenzen und Raster bestätigst du vor dem Messen.</p><button class="btn wide" data-k="newDemo">Demoprojekt mit Beispielwerten</button>`)}`;
      return;
    }
    const p = S.p, an = KM.analyze(p);
    const act = p.points.filter(x => x.status !== 'excl' && KM.roomActive(p, x.room));
    const tot = act.length, done = act.filter(x => x.status === 'done').length, nAct = p.rooms.filter(r => r.measure !== false).length;
    if (!S.tabInit) { S.tabInit = true; const c = p.confirm; S.tab = c.calib && c.bounds && c.grid && c.ref ? 'mess' : 'plan'; }
    const area = S.tab === 'plan' ? 'plan' : S.tab === 'mess' ? 'mess' : 'ausw';
    let h = `<div class="kseg">${[['mess', 'Messen'], ['ausw', 'Auswerten'], ['plan', 'Einrichten']].map(t => `<button class="${area === t[0] ? 'on' : ''}" data-tab="${t[0]}">${t[1]}</button>`).join('')}</div>`;
    if (area !== 'mess') h += `<div class="kh-top"><button class="kproj" data-k="proj"><span class="page-t">${esc(p.name)}</span><svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg></button>${p.demo ? '<span class="demo">DEMO</span>' : ''}</div>
      <div class="kprog"><i style="width:${tot ? done / tot * 100 : 0}%"></i></div><div class="muted ksub">${done} von ${tot} Punkten gemessen${nAct < p.rooms.length ? ' · ' + nAct + ' von ' + p.rooms.length + ' Räumen' : ''}${an.locked.length ? ' · <span class="tagw">Kontrollpunkt fehlt</span>' : ''}</div>`;
    if (area === 'ausw') h += `<div class="chips row ktabs">${[['ausw', 'Heatmap'], ['werte', 'Werte'], ['mat', 'Material'], ['exp', 'Export']].map(t => `<button class="chip ${S.tab === t[0] ? 'on' : ''}" data-tab="${t[0]}">${t[1]}</button>`).join('')}</div>`;
    h += '<div id="kTab"></div>';
    root.innerHTML = h;
    ({plan: rPlan, mess: rMess, werte: rWerte, ausw: rAusw, mat: rMat, exp: rExp})[S.tab](an);
    padLayout(); if (typeof syncNav === 'function') syncNav();
    if (N) N.keepScreen((S.tab === 'mess' && p.settings.keepAwake) || (cfg.keepScreen && conn === 'on'));
  }
  const tabEl = () => $('#kTab');

  /* ---------- Plan ---------- */
  function rPlan(an) {
    const p = S.p, c = p.confirm, ok = v => v ? '<span class="tagok">✓</span>' : '<span class="tagw">offen</span>';
    const measured = Object.keys(p.meas).length > 0;
    let h = `<div class="kmapw" id="kMap">${mapSVG({edit: true, labels: true})}</div>
      <div class="chips kmodes">${[['view', 'Ansehen'], ['edit', 'Ecken verschieben'], ['excl', 'Ausschluss zeichnen'], ['add', 'Zusatzpunkt'], ['move', 'Punkt verschieben']].map(m => `<button class="chip ${S.mode === m[0] ? 'on' : ''}" data-mode="${m[0]}">${m[1]}</button>`).join('')}<button class="chip" data-k="fit">Ganzer Plan</button><button class="chip" data-k="img">${p.calib.img === 'original' ? 'Bild: Original' : 'Bild: bestätigt'}</button></div>
      <div class="muted khint">${({view: 'Zwei Finger zum Zoomen, ein Finger zum Verschieben. Punkt antippen für Details.', edit: 'Weiße Griffe an den Ecken ziehen. Raster danach neu erzeugen.', excl: S.excA ? 'Zweite Ecke des Ausschlusses antippen.' : 'Erste Ecke antippen – z. B. Treppenstufen, Schacht, Einbau. Bestehenden Ausschluss antippen zum Löschen.', add: 'Stelle antippen, an der ein Zusatzpunkt hinkommt (Tür, Ecke, Senke …).', move: S.moveId ? 'Neue Position für ' + esc((ptById(S.moveId) || {}).label) + ' antippen.' : 'Erst einen Punkt antippen, dann die neue Stelle.'})[S.mode]}</div>`;
    h += sec('1 · Kalibrierung', ok(c.calib), `<div class="f2"><div><label>Gesamtbreite oben (m)</label><input class="inp" id="cX" inputmode="decimal" value="${f1(p.calib.m[0] / 1000, 2)}"></div><div><label>Höhe links (m)</label><input class="inp" id="cY" inputmode="decimal" value="${f1(p.calib.m[1] / 1000, 2)}"></div></div>
      <p class="muted ks">Vorgabe aus dem Plan: 16,46 m oben, 9,08 m links. Miss beide Maße vor Ort nach und trag sie hier ein. Exakte Maße nicht aus Bildpixeln ableiten.</p><button class="btn ${c.calib ? '' : 'solid'} wide" data-k="calib">${c.calib ? 'Erneut übernehmen' : 'Übernehmen & bestätigen'}</button>`);
    h += sec('2 · Grenzen & Hindernisse', ok(c.bounds), `<p class="muted ks">Prüfe Raumgrenzen und die Lage der Treppe vor Ort. Treppenstufen, Schächte und Einbauten als Ausschluss zeichnen. Die bestehende Wand zwischen Flur und Treppe ist rot markiert – die Punkte führen links um sie herum.</p>
      <button class="btn ${c.bounds ? '' : 'solid'} wide" data-k="bounds">${c.bounds ? 'Bestätigt' : 'Grenzen bestätigen'}</button>`);
    const room = KM.gridMode(p) === 'room';
    h += sec('3 · Punkte', ok(c.grid) + ' · ' + p.points.length + ' Punkte', `<div class="chips"><button class="chip ${room ? 'on' : ''}" data-gmode="room">Grobe Übersicht</button><button class="chip ${KM.gridMode(p) === 'free' ? 'on' : ''}" data-gmode="free">Frei</button><button class="chip ${KM.gridMode(p) === 'raster' ? 'on' : ''}" data-gmode="raster">Festes Raster</button></div>` +
      (KM.gridMode(p) === 'free' ? '<p class="muted ks">Keine vorgegebenen Punkte: Du setzt jeden Messpunkt selbst, indem du im Messbildschirm auf die Karte tippst. „Punkte erzeugen“ entfernt noch offene Rasterpunkte, gemessene bleiben.</p>' : room ? `<div class="fb-l">Punkte pro Raum</div><div class="chips">${[10, 15, 20, 30, 50].map(n => `<button class="chip ${p.grid.perRoom === n ? 'on' : ''}" data-per="${n}">${n}</button>`).join('')}<input class="inp kper" id="gPer" inputmode="numeric" value="${p.grid.perRoom || 20}" aria-label="Eigene Anzahl"></div>
        <p class="muted ks">LaserWerk verteilt in jedem Raum etwa so viele Punkte gleichmäßig – kleine Räume dichter, große weiter auseinander. Ideal für einen schnellen Überblick. Fürs genaue Ausgleichen später auf „Festes Raster“ wechseln: Deine Messwerte bleiben erhalten.</p>`
      : `<div class="chips">${[250, 500, 750, 1000].map(g => `<button class="chip ${p.grid.g === g ? 'on' : ''}" data-grid="${g}">${g / 10} cm</button>`).join('')}</div>
      <div class="f2"><div><label>Ursprung X (mm)</label><input class="inp" id="gOx" inputmode="numeric" value="${p.grid.ox}"></div><div><label>Ursprung Y (mm)</label><input class="inp" id="gOy" inputmode="numeric" value="${p.grid.oy}"></div></div>`) + `
      <p class="muted ks">Im Messmodus kannst du mit „Raum fertig“ jederzeit zum nächsten Raum springen – es muss nicht jeder Punkt gemessen werden. Punkte neu erzeugen behält alle gemessenen, übersprungenen, ausgeschlossenen und Zusatzpunkte samt Nummer. Nur offene Rasterpunkte werden ersetzt.</p><button class="btn ${c.grid ? '' : 'solid'} wide" data-k="grid">${p.points.length ? 'Raster neu erzeugen' : 'Punkte erzeugen'}</button>`);
    let no = 0;
    h += sec('4 · Räume & Reihenfolge', p.rooms.filter(r => r.measure !== false).length + ' von ' + p.rooms.length + ' ausgewählt', p.roomOrder.map((id, i) => {
      const r = roomById(id), on = r.measure !== false, pts = p.points.filter(x => x.room === id), d = pts.filter(x => x.status === 'done').length;
      return `<div class="rowx kroomrow${on ? '' : ' off'}"><button class="knum${on ? ' on' : ''}" data-ract="${id}" aria-label="${on ? 'Abwählen' : 'Auswählen'}">${on ? ++no : '–'}</button><div class="l">${esc(r.code)} · ${esc(r.name)}<small>${on ? (d ? d + '/' : '') + pts.length + ' Punkte' : 'wird nicht gemessen'} · ${m2(r.area)}${r.level ? '' : ' · nicht nivellieren'}</small></div><button class="ring-btn small" data-mv="${i}:-1" aria-label="Nach oben" ${i ? '' : 'disabled'}><svg viewBox="0 0 24 24"><path d="M7 14l5-5 5 5"/></svg></button><button class="ring-btn small" data-mv="${i}:1" aria-label="Nach unten" ${i < p.roomOrder.length - 1 ? '' : 'disabled'}><svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg></button><button class="btn" data-room="${id}">…</button></div>`;
    }).join('') + `<div class="acts" style="margin-top:10px"><button class="chip" data-rall="1">Alle auswählen</button><button class="chip" data-rall="0">Keinen</button></div><p class="muted ks">Nummer antippen = Raum an- oder abwählen. Mit ↑ ↓ legst du fest, in welcher Reihenfolge du misst. Innerhalb eines Raums geht es in Schlangenlinien. Im Messmodus kannst du außerdem jederzeit in einen anderen Raum springen.</p>`);
    h += sec('5 · Laserreferenz', ok(c.ref), `<label class="muted" style="font-size:11.5px">Beschreibung der Referenz</label><input class="inp" id="rDesc" placeholder="z. B. Linie ca. 1 m über Boden, Markierung an 4 Wänden" value="${esc(p.ref.desc)}">
      <div class="f2"><div><label>Ungefähre Höhe (mm)</label><input class="inp" id="rH" inputmode="numeric" value="${p.ref.heightMm}"></div><div><label>Plausibel von–bis (mm)</label><input class="inp" id="rPl" inputmode="numeric" value="${p.plaus.min}–${p.plaus.max}"></div></div>
      <p class="muted ks">Feste horizontale Laserlinie, an mehreren Wänden dauerhaft markieren. Bei Laserwechsel die Referenz übertragen und unter Auswertung → Sessions mit einem Kontrollpunkt prüfen.</p><button class="btn ${c.ref ? '' : 'solid'} wide" data-k="ref">${c.ref ? 'Gespeichert' : 'Referenz bestätigen'}</button>`);
    const ready = c.calib && c.bounds && c.grid && c.ref && (p.points.length || KM.gridMode(p) === 'free');
    h += `<div class="sec"><button class="btn solid wide big" data-k="start" ${ready ? '' : 'disabled'}>${measured ? 'Weiter messen' : 'Messen starten'}</button>${ready ? '' : '<p class="muted ks" style="text-align:center">Erst die Schritte 1–5 bestätigen.</p>'}</div>`;
    tabEl().innerHTML = h;
    bindMap($('#kMap'), planTap);
  }
  function planTap(q, t) {
    const p = S.p;
    const ptEl = t && t.closest && t.closest('[data-pt]');
    if (S.mode === 'excl') {
      const ex = t && t.closest && t.closest('[data-ex]');
      if (ex && !S.excA) { const [rid, eid] = ex.dataset.ex.split(':'); if (confirm('Diesen Ausschluss löschen?')) { const r = roomById(rid); r.excl = r.excl.filter(e => e.id !== eid); persist(); render(); } return; }
      if (!S.excA) { if (!p.rooms.some(r => r.zones.some(z => KM.pip(q, z.poly)))) return toast('Bitte innerhalb eines Raums tippen'); S.excA = [Math.round(q[0]), Math.round(q[1])]; return render(); }
      const a = S.excA; S.excA = null; const r = p.rooms.find(rr => rr.zones.some(z => KM.pip(a, z.poly)));
      if (r && Math.abs(q[0] - a[0]) > 50 && Math.abs(q[1] - a[1]) > 50) {
        const x0 = Math.min(a[0], q[0]), x1 = Math.max(a[0], q[0]), y0 = Math.min(a[1], q[1]), y1 = Math.max(a[1], q[1]);
        r.excl.push({id: KM.uid(), poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(v => v.map(Math.round))});
        const hit = p.points.filter(pt => pt.room === r.id && pt.status === 'open' && pt.kind === 'grid' && !KM.inRoom([pt.x, pt.y], r));
        p.points = p.points.filter(pt => !hit.includes(pt));
        const hm = p.points.filter(pt => pt.room === r.id && pt.status !== 'excl' && !KM.inRoom([pt.x, pt.y], r));
        hm.forEach(pt => KM.setStatus(p, pt.id, 'excl'));
        KM.orderPoints(p); persist();
        toast('Ausschluss angelegt' + (hit.length ? ' · ' + hit.length + ' offene Punkte entfernt' : '') + (hm.length ? ' · ' + hm.length + ' Punkte ausgeschlossen' : ''));
      }
      return render();
    }
    if (S.mode === 'move') {
      if (!S.moveId) { if (ptEl) { S.moveId = ptEl.dataset.pt; render(); } return; }
      const pt = ptById(S.moveId); const r = roomById(pt.room);
      if (!KM.inRoom(q, r)) return toast('Nur innerhalb von ' + r.code + ' möglich');
      pt.x = Math.round(q[0]); pt.y = Math.round(q[1]); pt.touched = true; S.moveId = null; KM.orderPoints(p); persist(); toast(pt.label + ' verschoben'); return render();
    }
    if (ptEl) return pointSheet(ptEl.dataset.pt);
    if (S.mode === 'add') {
      if (!KM.roomOf(p, q)) return toast('Nur in begehbaren Flächen');
      openSheet('Zusatzpunkt', `<p>Welche Art von Punkt?</p><div class="chips" id="kAdd">${Object.entries(KIND).filter(k => k[0] !== 'grid').map(k => `<button class="chip" data-kind="${k[0]}">${k[1]}</button>`).join('')}</div>`);
      $('#kAdd').onclick = e => { const b = e.target.closest('[data-kind]'); if (!b) return; const pt = KM.addPoint(p, q[0], q[1], b.dataset.kind); $('#sheet').hidden = true; if (pt && persist()) toast(pt.label + ' angelegt'); render(); };
    }
  }

  /* ---------- Punkt-Details ---------- */
  function pointSheet(id, from) {
    const p = S.p, pt = ptById(id); if (!pt) return;
    const r = roomById(pt.room), m = p.meas[id], s = m ? KM.session(p, m.ses) : null, n = KM.norm(p, id);
    const an = KM.analyze(p), it = an.all.find(i => i.pt === pt);
    openSheet(pt.label + ' · ' + r.name, `<div class="muted ks">${KIND[pt.kind] || pt.kind} · ${STL[pt.status]} · x ${f1(pt.x / 1000, 2)} m, y ${f1(pt.y / 1000, 2)} m</div>
      ${m ? `<div class="result">${m.raw} mm<small>Rohwert · ${esc(s ? s.name : '?')}${s && s.offset ? ' · normalisiert ' + n + ' mm' : ''}${it && it.layer != null ? ' · Schicht ' + f1(it.layer, 0) + ' mm' : ''}</small></div>` : '<div class="result">–<small>noch nicht gemessen</small></div>'}
      <input class="inp kin2" id="psIn" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" placeholder="Abstand Boden → Laserlinie in mm" value="${m ? m.raw : ''}">
      <div id="psMsg" class="kmsg"></div>
      <div class="big-row"><button class="btn solid" id="psSave">Speichern</button><button class="btn" id="psGo">Hier messen</button></div>
      <div class="acts" style="margin-top:12px">
        ${pt.status !== 'skip' ? '<button class="chip" data-ps="skip">Überspringen</button>' : '<button class="chip" data-ps="open">Wieder offen</button>'}
        ${pt.status !== 'excl' ? '<button class="chip" data-ps="excl">Deaktivieren</button>' : '<button class="chip on" data-ps="reopen">Wieder aufnehmen &amp; messen</button>'}
        ${m ? '<button class="chip" data-ps="clear">Wert löschen</button>' : ''}
        <button class="chip" data-ps="move">Verschieben</button>
        ${pt.kind !== 'kontroll' ? '<button class="chip" data-ps="ctrl">Als Kontrollpunkt</button>' : ''}
        ${pt.kind !== 'grid' && !m ? '<button class="chip" data-ps="del">Punkt löschen</button>' : ''}
      </div>`);
    const save = () => {
      const v = KM.parseInput($('#psIn').value, p.plaus);
      if (v.empty) return $('#psMsg').textContent = 'Leer bleibt ungemessen. Zum Entfernen „Wert löschen“.';
      if (v.err) return $('#psMsg').textContent = v.err;
      if (!commit(id, v.v)) return $('#psMsg').textContent = 'Speichern fehlgeschlagen – nichts geändert.';
      $('#sheet').hidden = true; toast(pt.label + ': ' + v.v + ' mm gespeichert'); render();
    };
    $('#psSave').onclick = save; $('#psIn').onkeydown = e => { if (e.key === 'Enter') save(); };
    $('#psGo').onclick = () => { $('#sheet').hidden = true; goMeasure(id, true); };
    $('#sheetBody').querySelector('.acts').onclick = e => {
      const b = e.target.closest('[data-ps]'); if (!b) return; const a = b.dataset.ps;
      if (a === 'clear') { if (!confirm('Messwert von ' + pt.label + ' löschen? Der Punkt wird wieder offen.')) return; KM.clearMeasurement(p, id); }
      else if (a === 'del') { if (!confirm(pt.label + ' löschen?')) return; p.points = p.points.filter(x => x !== pt); KM.orderPoints(p); }
      else if (a === 'move') { S.tab = 'plan'; S.mode = 'move'; S.moveId = id; $('#sheet').hidden = true; persist(); return render(); }
      else if (a === 'ctrl') { pt.kind = 'kontroll'; pt.touched = true; }
      else if (a === 'reopen') { $('#sheet').hidden = true; return goMeasure(id, true); }
      else KM.setStatus(p, id, a === 'open' ? (p.meas[id] ? 'done' : 'open') : a);
      if (!persist()) toast('Speichern fehlgeschlagen');
      $('#sheet').hidden = true; render();
    };
  }
  /* Messwert festschreiben – nur wenn das lokale Speichern klappt */
  function commit(id, v) {
    const p = S.p; KM.setMeasurement(p, id, v);
    if (typeof tilt !== 'undefined' && tilt && typeof live === 'function' && live()) p.meas[id].tilt = [Math.round(tilt.x * 1000) / 1000, Math.round(tilt.y * 1000) / 1000];
    if (!persist()) { KM.undo(p); return false; }
    return true;
  }

  /* ---------- Messmodus ---------- */
  /* nicht messbaren Punkt wieder aufnehmen (z. B. Hindernis weggeräumt) */
  function reactivate(id) {
    const p = S.p, pt = ptById(id); if (!pt || pt.status !== 'excl') return false;
    KM.setStatus(p, id, p.meas[id] ? 'done' : 'open'); if (pt.note === 'nicht messbar') pt.note = '';
    return true;
  }
  function goMeasure(id, edit) {
    const p = S.p;
    if (reactivate(id)) { edit = true; toast((ptById(id) || {}).label + ' wieder aufgenommen'); }
    S.ret = null; S.overview = false;
    p.pos.cur = id; const g = ptById(id); if (g) p.pos.room = g.room; persist(); S.tab = 'mess'; render();
  }
  /* Im Raum bleiben: nach dem Speichern nur innerhalb des aktuellen Raums weiter */
  const stayIn = () => S.p.settings.stayInRoom !== false;
  function nextIn(fromId) {
    const p = S.p, from = ptById(fromId);
    if (S.door) { const l = doors(), i = l.indexOf(from), rot = l.slice(i + 1).concat(l.slice(0, i + 1)); return rot.find(x => x.status === 'open' && x !== from) || null; }
    if (!stayIn() || !from) return KM.nextOpen(p, fromId);
    const list = p.points.filter(x => x.room === from.room && x.status !== 'excl' && (!isDoor(x) || x === from));
    const i = list.indexOf(from), rot = list.slice(i + 1).concat(list.slice(0, i + 1));
    return rot.find(x => x.status === 'open' && x !== from) || null;
  }
  function setCur(next, fromPt) {
    const p = S.p;
    p.pos.cur = next ? next.id : null;
    if (next) p.pos.room = next.room; else if (fromPt) p.pos.room = fromPt.room;
  }
  function curPoint() {
    const p = S.p; let c = p.pos.cur && ptById(p.pos.cur);
    if (S.door) { if (c && isDoor(c)) { p.pos.room = c.room; return c; } return null; }
    if (c) { p.pos.room = c.room; return c; }
    if (!p.pos.room || !roomById(p.pos.room)) {
      c = KM.nextOpen(p, null);
      if (c) { p.pos.cur = c.id; p.pos.room = c.room; } else p.pos.room = p.roomOrder[0];
      return c;
    }
    c = p.points.find(x => x.room === p.pos.room && x.status === 'open' && !isDoor(x)) || null;
    p.pos.cur = c ? c.id : null; return c;
  }
  const autoNext = () => S.p.settings.auto !== false;
  const isDoor = pt => pt && pt.kind === 'door';
  const doors = () => S.p.points.filter(x => isDoor(x) && x.status !== 'excl');
  const doorName = pt => { const a = roomById(pt.room), b = pt.room2 && roomById(pt.room2); return esc(pt.label) + ' · ' + (a ? esc(a.code) : '?') + (b ? ' ↔ ' + esc(b.code) : ''); };
  function enterDoors(on) {
    const p = S.p; S.door = on; S.addMode = false; S.overview = false; S.mvb = null; S.mvbRoom = null;
    if (on) { const c = p.pos.cur && ptById(p.pos.cur); if (!isDoor(c)) { const f = doors().find(x => x.status === 'open'); p.pos.cur = f ? f.id : null; } }
    else { const c = p.pos.cur && ptById(p.pos.cur); if (isDoor(c)) p.pos.cur = null; }
    persist();
  }
  const addMode = () => S.addMode != null ? S.addMode : KM.gridMode(S.p) === 'free';
  function laserWarn() {
    const p = S.p, ses = KM.session(p, p.curSession); let h = '';
    if (ses && !ses.verified) h += `<div class="kls warn">Laser versetzt, Kontrollpunkt fehlt noch. <button class="btn" data-k="verify">Kontrollpunkt</button></div>`;
    if (typeof conn === 'undefined' || conn !== 'on' || !tilt || !live()) return h;
    if (tiltBad()) h += '<div class="kls warn">Laser steht zu schief – nicht messen</div>';
    else if (S.tiltBase && Math.hypot(tilt.x - S.tiltBase[0], tilt.y - S.tiltBase[1]) > 0.25) h += `<div class="kls warn">Laser bewegt? Neigung um ${f1(Math.hypot(tilt.x - S.tiltBase[0], tilt.y - S.tiltBase[1]), 2)}° geändert. <button class="btn" data-k="tiltOk">Passt</button></div>`;
    return h;
  }
  /* Kartendrehung im Messbildschirm: Ansicht = um die Planmitte gedrehter Plan */
  const rotA = () => (S.p && S.p.settings.rot) || 0;
  function rotC() { const f = fullBox(S.p); return [f[0] + f[2] / 2, f[1] + f[3] / 2]; }
  function toV(q, a) { a = (a == null ? rotA() : a) * Math.PI / 180; const c = rotC(), x = q[0] - c[0], y = q[1] - c[1]; return [c[0] + x * Math.cos(a) - y * Math.sin(a), c[1] + x * Math.sin(a) + y * Math.cos(a)]; }
  function viewBoxOf(polys, pad) { const b = KM.bbox(polys.map(pl => pl.map(q => toV(q)))); return [b.x0 - pad, b.y0 - pad, b.x1 - b.x0 + pad * 2, b.y1 - b.y0 + pad * 2]; }
  function fitAspect(v, el) { const W = el.clientWidth || 360, H = el.clientHeight || 400, k = W / H; let [x, y, w, h] = v;
    if (w / h < k) { const nw = h * k; x -= (nw - w) / 2; w = nw; } else { const nh = w / k; y -= (nh - h) / 2; h = nh; } return [x, y, w, h]; }
  function roomBoxOld(r) { const b = KM.bbox(r.zones.map(z => z.poly)), pad = 450; return [b.x0 - pad, b.y0 - pad, b.x1 - b.x0 + pad * 2, b.y1 - b.y0 + pad * 2]; }
  const ptR = pt => Math.max(120, Math.min(300, KM.cellOf(S.p, pt) * 0.34));
  /* Karte für den Messbildschirm: große Punkte, gemessene sofort eingefärbt und mit Wert */
  function measSVG(vb, an, cur) {
    const p = S.p, c = p.calib, kx = c.m[0] / (c.px[2] - c.px[0]), ky = c.m[1] / (c.px[3] - c.px[1]), im = IMG[c.img] || IMG.bestaetigt;
    const over = !!S.overview;
    let s = `<svg class="kmap mm" viewBox="${vb.join(' ')}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">`;
    s += '<defs><pattern id="hatch" width="160" height="160" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V160" stroke="#7d7d7d" stroke-width="30"/></pattern></defs>';
    const A = rotA(), rc = rotC(), back = (x, y) => A ? ` transform="rotate(${-A} ${x} ${y})"` : '';
    s += `<g class="rot" transform="rotate(${A} ${rc[0]} ${rc[1]})">`;
    s += `<image class="kimg" href="${im.src}" x="${-c.px[0] * kx}" y="${-c.px[1] * ky}" width="${im.w * kx}" height="${im.h * ky}" preserveAspectRatio="none"/>`;
    p.rooms.forEach(r => r.zones.forEach(z => { s += `<polygon class="kz${r.id === p.pos.room ? ' cur' : ' dim'}${r.measure === false ? ' off' : ''}${r.exclude ? ' xr' : ''}" points="${z.poly.map(q => q.join(',')).join(' ')}"/>`; }));
    p.rooms.forEach(r => (r.excl || []).forEach(e => { s += `<polygon class="kex" points="${e.poly.map(q => q.join(',')).join(' ')}"/>`; }));
    p.walls.forEach(w => { s += `<line class="kwall" x1="${w.line[0][0]}" y1="${(w.line[0][1] + w.line[1][1]) / 2}" x2="${w.line[1][0]}" y2="${(w.line[0][1] + w.line[1][1]) / 2}"/>`; });
    const byId = {}; an.all.forEach(i => byId[i.pt.id] = i);
    p.points.forEach(pt => {
      const dr = isDoor(pt), R = dr ? 190 : ptR(pt), it = byId[pt.id], m = p.meas[pt.id], isCur = cur === pt.id;
      if (S.door && !dr) { s += `<circle class="mghost" cx="${pt.x}" cy="${pt.y}" r="${R * 0.35}"${m && it && it.d != null && an.diff ? ` style="fill:${ramp((an.maxD - it.d) / an.diff)}"` : ''}/>`; return; }
      if (dr) {
        const d = it ? it.d : null, t = d == null ? null : an.diff ? (an.maxD - d) / an.diff : 0.5, show = S.door || !over;
        let g = `<g class="mp md ${pt.status}${isCur ? ' now' : ''}" data-pt="${pt.id}">`;
        if (isCur) g += `<rect class="halo" x="${pt.x - R * 1.5}" y="${pt.y - R * 1.5}" width="${R * 3}" height="${R * 3}" transform="rotate(45 ${pt.x} ${pt.y})"/>`;
        g += `<rect class="c" x="${pt.x - R}" y="${pt.y - R}" width="${R * 2}" height="${R * 2}" transform="rotate(45 ${pt.x} ${pt.y})" stroke-width="${R * 0.12}"${m && t != null ? ` style="fill:${ramp(t)}"` : ''}/>`;
        if (show) g += `<text${back(pt.x, pt.y)} x="${pt.x}" y="${pt.y + R * 0.27}" font-size="${R * (m ? 0.62 : 0.72)}" fill="${m && t != null && t > 0.55 ? '#000' : '#fff'}">${m ? (d != null ? d : m.raw) : esc(pt.label)}</text>`;
        s += g + '</g>'; return;
      }
      const no = String(+(pt.label.split('-')[1] || 0));
      let g = `<g class="mp ${pt.status}${S.selM && S.selM.has(pt.id) ? ' sel' : ''}${isCur && !S.selM ? ' now' : ''}${pt.room === p.pos.room ? '' : ' far'}" data-pt="${pt.id}">`;
      if (S.selM && S.selM.has(pt.id)) g += `<circle class="selr" cx="${pt.x}" cy="${pt.y}" r="${R * 1.3}"/>`;
      if (isCur && !S.selM) g += `<circle class="halo" cx="${pt.x}" cy="${pt.y}" r="${R * 1.55}"/>`;
      if (pt.status === 'excl') { const q = R * 0.55; g += `<circle class="c" cx="${pt.x}" cy="${pt.y}" r="${R}"/><path d="M${pt.x - q} ${pt.y - q}L${pt.x + q} ${pt.y + q}M${pt.x + q} ${pt.y - q}L${pt.x - q} ${pt.y + q}" stroke-width="${R * 0.16}"/>`; }
      else if (m) {
        const d = it ? it.d : null, t = d == null ? null : an.diff ? (an.maxD - d) / an.diff : 0.5;
        g += `<circle class="c" cx="${pt.x}" cy="${pt.y}" r="${R}" style="fill:${t == null ? '#555' : ramp(t)}" stroke-width="${R * 0.1}"/>`;
        if (!over) g += `<text${back(pt.x, pt.y)} x="${pt.x}" y="${pt.y + R * 0.25}" font-size="${R * 0.72}" fill="${t != null && t > 0.55 ? '#000' : '#fff'}">${d != null ? d : m.raw}</text>`;
      } else {
        g += `<circle class="c" cx="${pt.x}" cy="${pt.y}" r="${R}" stroke-width="${R * 0.1}"/>`;
        if (!over) g += `<text class="n"${back(pt.x, pt.y)} x="${pt.x}" y="${pt.y + R * 0.3}" font-size="${R * 0.85}">${no}</text>`;
      }
      s += g + '</g>';
    });
    if (S.exA) s += `<circle cx="${S.exA[0]}" cy="${S.exA[1]}" r="110" style="fill:var(--warm)"/>`;
    if (over) p.rooms.forEach(r => { const z = r.zones.slice().sort((a, b) => KM.polyArea(b.poly) - KM.polyArea(a.poly))[0], b = KM.bbox([z.poly]), pts = p.points.filter(x => x.room === r.id && x.status !== 'excl');
      s += `<text class="rl"${back((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2)} x="${(b.x0 + b.x1) / 2}" y="${(b.y0 + b.y1) / 2 + 120}">${esc(r.code)} ${pts.filter(x => x.status === 'done').length}/${pts.length}</text>`; });
    return s + '</g></svg>';
  }
  function rMess(an) {
    const p = S.p, pt = curPoint();
    if (!S.tiltBase && typeof tilt !== 'undefined' && tilt && live()) S.tiltBase = [tilt.x, tilt.y];
    const r = roomById(p.pos.room) || roomById(p.roomOrder[0]);
    const rp = p.points.filter(x => x.room === r.id && x.status !== 'excl'), rd = rp.filter(x => x.status === 'done').length;
    const rm = an.all.filter(i => i.room === r && i.d != null && i.pt.status !== 'excl');
    const dRoom = rm.length > 1 ? Math.max(...rm.map(i => i.d)) - Math.min(...rm.map(i => i.d)) : null;
    /* Kartenausschnitt: Raum einpassen bei Raumwechsel, sonst Zoom des Nutzers behalten */
    if (S.door) { if (!S.mvb || S.mvbRoom !== 'door') { S.mvb = viewBoxOf(p.rooms.flatMap(x => x.zones.map(z => z.poly)), 300); S.mvbRoom = 'door'; } }
    else if (S.overview) S.mvb = viewBoxOf(p.rooms.flatMap(x => x.zones.map(z => z.poly)), 300);
    else {
      /* bei mehrteiligen oder sehr langen Räumen auf die Teilfläche des aktuellen Punkts zoomen */
      const zi = pt && r.zones.length > 1 ? r.zones.findIndex(z => KM.pip([pt.x, pt.y], z.poly)) : -1, key = r.id + ':' + zi;
      if (!S.mvb || S.mvbRoom !== key) {
        let v = viewBoxOf(zi >= 0 ? [r.zones[zi].poly] : r.zones.map(z => z.poly), 450);
        if (pt) { const q = toV([pt.x, pt.y]);
          if (v[2] > 7000) v = [Math.max(v[0], Math.min(v[0] + v[2] - 7000, q[0] - 3500)), v[1], 7000, v[3]];
          if (v[3] > 9000) v = [v[0], Math.max(v[1], Math.min(v[1] + v[3] - 9000, q[1] - 4500)), v[2], 9000]; }
        S.mvb = v; S.mvbRoom = key;
      }
    }
    if (pt && !S.overview && !S.door) { const v = S.mvb, mx = v[2] * 0.08, my = v[3] * 0.08, q = toV([pt.x, pt.y]);
      if (q[0] < v[0] + mx || q[0] > v[0] + v[2] - mx || q[1] < v[1] + my || q[1] > v[1] + v[3] - my) S.mvb = [q[0] - v[2] / 2, q[1] - v[3] / 2, v[2], v[3]]; }
    const m = pt ? p.meas[pt.id] : null, it = pt ? an.all.find(i => i.pt === pt) : null;
    let info = '';
    if (pt) {
      if (pt.status === 'excl') info = m ? `ausgeschlossen · Wert ${m.raw} mm bleibt gespeichert` : 'nicht messbar · Wert eingeben holt ihn zurück';
      else if (r.exclude && m) info = `gemessen <b>${m.raw} mm</b> · Raum ist ausgeschlossen`;
      else if (m) info = `gemessen <b>${m.raw} mm</b>` + (it && it.d != null && an.maxD != null ? (it.d !== m.raw ? ' (norm. ' + it.d + ')' : '') + ' · ' + (an.maxD - it.d) + ' mm über tiefstem' : ' · wartet auf Kontrollpunkt') ;
      else info = pt.status === 'skip' ? 'übersprungen' : 'offen' + (isDoor(pt) ? ' · Türdurchgang, mittig in der Laibung messen' : pt.kind !== 'grid' ? ' · ' + (KIND[pt.kind] || pt.kind) : '');
      if (isDoor(pt) && m && it && it.d != null) { const o = (an.doors || []).find(x => x.i.pt === pt); if (o) info += ' · ' + o.side.filter(x => x.diff != null).map(x => esc(x.r.code) + ' ' + (x.diff <= 0 ? Math.abs(Math.round(x.diff)) + ' mm höher' : Math.round(x.diff) + ' mm tiefer')).join(' · '); }
    }
    let entry;
    if (pt) entry = `<div class="mrow"><div class="mlab"><b>${isDoor(pt) ? doorName(pt) : esc(pt.label)}</b><small>${info}</small></div>
        <div class="kval"><input id="mIn" class="kin" inputmode="none" readonly autocomplete="off" placeholder="${m ? m.raw : '––––'}"><span>mm</span></div></div>
      <div id="mMsg" class="kmsg"></div>
      <div class="kpad">${['1', '2', '3', '4', '5', '6', 'del', '7', '8', '9', '0'].map(k => `<button class="kk${k === 'del' ? ' del' : ''}" data-kp="${k}">${k === 'del' ? '⌫' : k}</button>`).join('')}<button class="kk ok" data-kp="ok">${m ? 'Ändern' : 'Speichern'} ›</button><button class="kk more" data-k="more" aria-label="Mehr">⋯</button></div>`;
    else if (S.door) {
      const dl = doors(), dd = dl.filter(x => p.meas[x.id]).length;
      entry = `<div class="mdone"><b>${dl.length ? (dd === dl.length ? '✓ Alle ' + dl.length + ' Türen gemessen' : dd + ' von ' + dl.length + ' Türen gemessen') : 'Noch keine Türen'}</b>
        <small>Tippe mitten in einen Türdurchgang – dort wird eine Tür angelegt und du gibst den Wert ein. Am besten mittig in der Laibung messen, wo später der Boden anschließt.</small>
        <div class="big-row"><button class="btn solid" data-k="doorMode">Fertig</button><button class="btn" data-k="toDoorAusw">Auswertung ›</button></div></div>`;
    } else {
      const sk = p.points.filter(x => x.room === r.id && x.status === 'skip').length;
      const idx = p.roomOrder.indexOf(r.id), order = p.roomOrder.slice(idx + 1).concat(p.roomOrder.slice(0, idx));
      const nextR = order.map(roomById).find(x => x.measure !== false && p.points.some(q => q.room === x.id && q.status === 'open'));
      entry = `<div class="mdone"><b>${rp.length ? '✓ ' + esc(r.name) + ': nichts mehr offen' : esc(r.name) + ': noch keine Punkte'}</b>
        <small>${addMode() ? 'Tippe auf die Karte, um einen Punkt zu setzen.' : rp.length ? 'Punkt antippen zum Ändern – oder anderen Raum auf der Karte antippen.' : 'Schalte „＋ Punkt“ ein und tippe auf die Karte.'}</small>
        <div class="big-row">${nextR ? `<button class="btn solid" data-gor="${nextR.id}">Weiter: ${esc(nextR.name)}</button>` : ''}${sk ? `<button class="btn" data-k="redoSkip">${sk} Übersprungene</button>` : ''}<button class="btn" data-k="ovw">Übersicht</button><button class="btn" data-k="more">⋯</button></div></div>`;
    }
    tabEl().innerHTML = `<div class="mfull">
      ${S.door ? `<button class="mstat" data-k="doorMode"><b>Türen</b><span>${doors().filter(x => p.meas[x.id]).length}/${doors().length} gemessen${an.doorMin != null ? ' · ' + an.doorMin + '–' + an.doorMax + ' mm (Spanne ' + (an.doorMax - an.doorMin) + ')' : ''}</span></button>` : `<button class="mstat" data-k="ovw"><b>${S.overview ? 'Alle Räume' : esc(r.name) + (r.exclude ? ' (ausgeschlossen)' : '')}</b><span>${S.overview ? 'Raum antippen' : rd + '/' + rp.length + (dRoom != null ? ' · Δ ' + dRoom + ' mm' : '') + (an.diff != null ? ' · gesamt Δ ' + an.diff : '')}</span></button>`}
      <div id="mLas">${laserWarn()}</div>
      <div class="mmap" id="mMap">${measSVG(S.mvb, an, pt ? pt.id : null)}
        <div class="mleg"><i style="background:linear-gradient(90deg,${VIR.join(',')})"></i><span>tief</span><span>hoch</span></div>
        ${S.selM ? '<div class="mhint">Punkte antippen, die nicht mitzählen sollen</div>' : S.exM ? `<div class="mhint tap">${S.exA ? 'Gegenüberliegende Ecke antippen' : 'Bereich ausschließen: erste Ecke antippen'} · <button data-k="exCancel">Abbrechen</button></div>` : S.door ? '<div class="mhint">Türdurchgang antippen = neue Tür · ◆ antippen = messen</div>' : addMode() ? '<div class="mhint">Freie Stelle antippen = neuer Punkt</div>' : ''}
      </div>
      ${S.back && !S.selM ? `<div class="mtools selbar kback"><span>${S.door ? 'Tür prüfen' : 'Ausreißer prüfen'}</span><button class="mt" data-k="backAusw">‹ Zurück zur Auswertung</button></div>` : ''}
      ${S.selM ? `<div class="mtools selbar"><span>${S.selM.size} gewählt</span><button class="mt on warm" data-k="selEx">Ausschließen</button><button class="mt" data-k="selIn">Aufnehmen</button><button class="mt" data-k="selCancel">Abbrechen</button></div>` : `<div class="mtools">${S.door ? '' : `<button class="mt${S.overview ? ' on' : ''}" data-k="ovw">${S.overview ? 'Zum Raum' : 'Übersicht'}</button><button class="mt${addMode() ? ' on warm' : ''}" data-k="addMode">＋ Punkt</button>`}<button class="mt${S.door ? ' on warm' : ''}" data-k="doorMode">${S.door ? '‹ Räume' : 'Türen'}</button><button class="mt${autoNext() ? ' on' : ''}" data-k="auto">Auto ›</button><button class="mt" data-k="rot" aria-label="Karte drehen">⟳</button><button class="mt" data-k="undo" aria-label="Rückgängig">↶</button></div>`}
      <div class="mentry">${entry}</div></div>`;
    padLayout();
    { const el = $('#mMap'), sv = el.querySelector('svg'); S.mvb = fitAspect(S.mvb, el); sv.setAttribute('viewBox', S.mvb.join(' ')); sv.setAttribute('preserveAspectRatio', 'none'); }
    bindMap($('#mMap'), measTap, {rot: true, onRotEnd: a => { S.p.settings.rot = ((Math.round(a) % 360) + 360) % 360; persist(); render(); }, store: v => { S.mvb = v; }, onLong: (q, t) => { const n = nearest(q); if (n) { selectPt(n, true); moreSheet(); } }, minW: 700});
  }
  function nearest(q) {
    const p = S.p, thr = Math.max(380, (S.mvb ? S.mvb[2] : 5000) / 9); let best = null, bd = thr;
    p.points.forEach(pt => { if (S.door && !isDoor(pt)) return; const d = Math.hypot(pt.x - q[0], pt.y - q[1]); if (d < bd) { bd = d; best = pt; } });
    return best;
  }
  function selectPt(pt, quiet) { const p = S.p; p.pos.cur = pt.id; p.pos.room = pt.room; S.overview = false; if (!isDoor(pt)) S.door = false; S.ret = null; persist(); if (!quiet) render(); }
  /* Rechteck-Bereich ausschließen: Punkte darin zählen nicht mehr mit (Werte bleiben gespeichert) */
  function exclRect(a, q) {
    const p = S.p, r = p.rooms.find(rr => rr.zones.some(z => KM.pip(a, z.poly)));
    if (!r || Math.abs(q[0] - a[0]) < 80 || Math.abs(q[1] - a[1]) < 80) return toast('Bereich zu klein – bitte zwei gegenüberliegende Ecken antippen');
    const x0 = Math.min(a[0], q[0]), x1 = Math.max(a[0], q[0]), y0 = Math.min(a[1], q[1]), y1 = Math.max(a[1], q[1]);
    r.excl = r.excl || []; r.excl.push({id: KM.uid(), poly: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(v => v.map(Math.round))});
    const inside = p.points.filter(pt => pt.room === r.id && pt.x >= x0 && pt.x <= x1 && pt.y >= y0 && pt.y <= y1);
    const gone = inside.filter(pt => pt.status === 'open' && pt.kind === 'grid' && !p.meas[pt.id]);
    p.points = p.points.filter(pt => !gone.includes(pt));
    const ex = inside.filter(pt => !gone.includes(pt) && pt.status !== 'excl'); ex.forEach(pt => KM.setStatus(p, pt.id, 'excl'));
    if (p.pos.cur && !ptById(p.pos.cur)) p.pos.cur = null;
    KM.orderPoints(p); if (!persist()) toast('Speichern fehlgeschlagen');
    else toast('Bereich ausgeschlossen · ' + ex.length + ' Punkte zählen nicht mehr mit' + (gone.length ? ', ' + gone.length + ' offene entfernt' : ''));
  }
  function measTap(q) {
    const p = S.p, n = nearest(q), r = KM.roomOf(p, q) || p.rooms.find(rr => rr.zones.some(z => KM.pip(q, z.poly)));
    if (S.selM) { if (n) { S.selM.has(n.id) ? S.selM.delete(n.id) : S.selM.add(n.id); render(); } return; }
    if (S.door) {
      if (n && Math.hypot(n.x - q[0], n.y - q[1]) < 700) return selectPt(n);
      const d = KM.addDoor(p, q[0], q[1]);
      if (!d) return toast('Hier ist kein Raum in der Nähe – bitte direkt in den Durchgang tippen');
      persist(); toast(doorName(d).replace(/&[a-z]+;/g, '') + ' angelegt' + (d.room2 ? '' : ' (nur ein Raum erkannt)')); return selectPt(d);
    }
    if (S.exM) {
      if (!p.rooms.some(rr => rr.zones.some(z => KM.pip(q, z.poly)))) return toast('Bitte innerhalb eines Raums tippen');
      if (!S.exA) { S.exA = [Math.round(q[0]), Math.round(q[1])]; return render(); }
      const a = S.exA; S.exA = null; S.exM = false; exclRect(a, q); return render();
    }
    /* Tipp in einen ausgeschlossenen Bereich (kein Punkt in der Nähe): aufheben? */
    if (!n) for (const rr of p.rooms) { const e = (rr.excl || []).find(x => KM.pip(q, x.poly)); if (e) {
      if (!confirm('Diesen ausgeschlossenen Bereich wieder aufnehmen?')) return;
      rr.excl = rr.excl.filter(x => x !== e);
      p.points.forEach(pt => { if (pt.room === rr.id && pt.status === 'excl' && KM.pip([pt.x, pt.y], e.poly)) reactivate(pt.id); });
      persist(); toast('Bereich wieder aufgenommen'); return render(); } }
    if (addMode() && r && !(n && Math.hypot(n.x - q[0], n.y - q[1]) < ptR(n) * 1.1)) {
      const pt = KM.addPoint(p, q[0], q[1], 'extra'); if (!pt) return;
      r.measure = true; return selectPt(pt);
    }
    if (n) return selectPt(n);
    if (r && (r.id !== p.pos.room || S.overview)) {
      r.measure = true; p.pos.room = r.id; const f = p.points.find(x => x.room === r.id && x.status === 'open');
      p.pos.cur = f ? f.id : null; S.overview = false; S.mvb = null; persist(); return render();
    }
  }
  /* Menü zum aktuellen Punkt (⋯ oder langer Druck) */
  function moreSheet() {
    const p = S.p, pt = p.pos.cur && ptById(p.pos.cur), r = roomById(p.pos.room), m = pt && p.meas[pt.id];
    const b = (k, t, s) => `<button class="kwr" data-k="${k}"><b>${t}</b>${s ? '<small>' + s + '</small>' : ''}</button>`;
    let h = '';
    if (pt) {
      h += `<div class="fb-l" style="margin-top:0">Punkt ${esc(pt.label)}</div>`;
      if (m) h += b('clearVal', 'Wert löschen', 'Der Punkt wird wieder offen');
      if (pt.status === 'excl') h += b('reopenPt', 'Wieder aufnehmen', 'Hindernis ist weg');
      else h += b('skip', 'Überspringen', 'Kommt am Ende des Raums nochmal') + (m ? b('nope', 'Nicht werten', 'Wert bleibt gespeichert, zählt aber nicht mit') : b('nope', 'Nicht messbar', 'Möbel, Kessel, Stufe …'));
      if (isDoor(pt)) h += b('delPt', 'Tür entfernen', 'Falsch gesetzt oder doppelt');
      else if (pt.kind !== 'grid' && !m) h += b('delPt', 'Punkt entfernen', 'Selbst gesetzten Punkt löschen');
      h += b('details', 'Details & Verlauf', 'Position, Art, verschieben, Kontrollpunkt');
    }
    h += `<div class="fb-l">${esc(r ? r.name : 'Raum')}</div>` + b('selMode', 'Punkte ausschließen', 'Absatz, Podest: Punkte einzeln antippen, dann bestätigen') + b('exRoom', r && r.exclude ? 'Raum wieder werten' : 'Ganzen Raum ausschließen', r && r.exclude ? 'Messwerte zählen wieder mit' : 'Messwerte bleiben, zählen aber nicht mit') + b('roomDone', 'Raum fertig', 'Offene Punkte hier auslassen') + b('moveLaser', 'Laser versetzen', 'Assistent mit Kontrollpunkt') + b('roomPick', 'Raumliste', 'Alle Räume mit Fortschritt');
    openSheet(pt ? pt.label : 'Mehr', h);
    $('#sheetBody').onclick = e => { if (!e.target.closest('[data-k]')) return; $('#sheet').hidden = true; onClick(e); };
  }
  const usePad = () => true;
  function padLayout() {
    const nav = $('#nav'), top = $('#top'), rs = document.documentElement.style;
    rs.setProperty('--navh', (nav ? nav.offsetHeight : 64) + 'px'); rs.setProperty('--toph', (top ? top.offsetHeight : 66) + 'px');
    document.body.classList.toggle('mmode', S.tab === 'mess' && typeof view !== 'undefined' && view === 'mess' && !!$('.mfull'));
  }
  function padKey(k) {
    const inp = $('#mIn'); if (!inp) return;
    if (k === 'ok') return saveCur();
    if (k === 'del') inp.value = inp.value.slice(0, -1);
    else if (/^\d$/.test(k) && inp.value.length < 5) inp.value += k;
    const msg = $('#mMsg'); if (msg && msg.textContent && !msg.querySelector('button')) msg.textContent = '';
    if (navigator.vibrate && S.p.settings.vibrate) try { navigator.vibrate(8); } catch (e) {}
  }
  function saveCur(force) {
    const p = S.p, pt = curPoint(); if (!pt) return;
    const inp = $('#mIn'), msg = $('#mMsg');
    const v = KM.parseInput(inp.value, p.plaus);
    if (v.empty) { msg.textContent = 'Bitte erst einen Wert eintippen.'; return; }
    if (v.err) { msg.textContent = v.err; return; }
    if (!force) {
      const w = KM.neighborWarn(p, pt, v.v);
      if (w) {
        msg.innerHTML = `Weicht um ${w.diff > 0 ? '+' : ''}${w.diff} mm vom Umfeld ab (Ø ${w.avg} mm). <button class="btn" id="mForce">Trotzdem speichern</button>`;
        $('#mForce').onclick = () => saveCur(true); return;
      }
      if (typeof tiltBad === 'function' && tiltBad()) { msg.innerHTML = 'Der Laser steht zu schief. <button class="btn" id="mForce">Trotzdem speichern</button>'; $('#mForce').onclick = () => saveCur(true); return; }
    }
    if (!commit(pt.id, v.v)) { msg.textContent = 'Speichern fehlgeschlagen – bitte erneut versuchen. Es wurde nichts übernommen.'; return; }
    vib();
    S.ret = null;
    if (autoNext()) { setCur(nextIn(pt.id), pt); persist(); }
    render();
  }
  function lastEdit() {
    const p = S.p; const h = [...p.hist].reverse().find(x => x.act === 'messen' || x.act === 'ändern');
    if (!h) return toast('Noch nichts gemessen');
    goMeasure(h.pt, true);
  }
  function doUndo() {
    const p = S.p; const h = KM.undo(p); if (!h) return toast('Nichts zum Rückgängigmachen');
    if (!persist()) { toast('Speichern fehlgeschlagen'); return; }
    p.pos.cur = h.pt; persist(); toast('Rückgängig: ' + h.label + (h.old != null ? ' wieder ' + h.old + ' mm' : ' wieder offen')); render();
  }

  /* ---------- Werte ---------- */
  function rWerte(an) {
    const p = S.p;
    let h = `<input class="inp" id="wQ" placeholder="Suchen: Nummer, z. B. FT-012" value="${esc(S.q)}">
      <div class="chips row">${[['all', 'Alle'], ['open', 'Offen'], ['done', 'Gemessen'], ['skip', 'Übersprungen'], ['excl', 'Ausgeschlossen'], ['warn', 'Auffällig']].map(f => `<button class="chip ${S.fst === f[0] ? 'on' : ''}" data-fst="${f[0]}">${f[1]}</button>`).join('')}</div>
      <div class="chips row">${[['all', 'Alle Räume']].concat(p.roomOrder.map(id => [id, roomById(id).code])).map(f => `<button class="chip ${S.froom === f[0] ? 'on' : ''}" data-froom="${f[0]}">${esc(f[1])}</button>`).join('')}</div>`;
    const q = S.q.trim().toLowerCase();
    const list = an.all.filter(i => (S.fst === 'all' || (S.fst === 'warn' ? (i.cut || i.tooThick) : i.pt.status === S.fst)) && (S.froom === 'all' || i.room.id === S.froom) && (!q || i.pt.label.toLowerCase().includes(q)));
    h += `<div class="muted ks">${list.length} Punkte</div><div id="wList">` + list.slice(0, 400).map(i => {
      const m = p.meas[i.pt.id];
      return `<div class="rowx kw" data-pt="${i.pt.id}"><div class="l">${esc(i.pt.label)}<small>${esc(i.room.code)} · ${STL[i.pt.status]}${i.pt.kind !== 'grid' ? ' · ' + KIND[i.pt.kind] : ''}${m && i.d != null && i.d !== m.raw ? ' · norm. ' + i.d : ''}${i.layer != null ? ' · Schicht ' + f1(i.layer, 0) : ''}</small></div><span class="kv ${i.cut ? 'tagw' : ''}">${m ? m.raw : '–'}</span></div>`;
    }).join('') + (list.length > 400 ? '<div class="empty">… nur die ersten 400 – Suche oder Filter nutzen</div>' : '') + '</div>';
    h += sec('Verlauf', p.hist.length + '', [...p.hist].reverse().slice(0, 30).map(x => `<div class="rowx"><div class="l">${esc(x.label)} · ${esc(x.act)}<small>${x.old != null ? x.old : '–'} → ${x.new != null ? x.new : '–'}${x.newSt ? ' · ' + STL[x.newSt] : ''} · ${new Date(x.t).toLocaleString('de-DE', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'})}</small></div></div>`).join('') || '<div class="empty">Noch keine Änderungen</div>') +
      (p.hist.length ? '<button class="btn wide" data-k="undo">Letzte Änderung rückgängig</button>' : '');
    tabEl().innerHTML = h;
    const wq = $('#wQ'); wq.oninput = () => { S.q = wq.value; const pos = wq.selectionStart; rWerte(KM.analyze(p)); const n = $('#wQ'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} };
  }

  /* ---------- Auswertung ---------- */
  function legend(hv, an) {
    const [lo, hi] = heatRange(hv, an), steps = 5;
    const ticks = [...Array(steps + 1).keys()].map(i => lo + (hi - lo) * i / steps);
    return `<div class="kleg"><div class="kbar" style="background:${S.hm === 'grind' ? 'linear-gradient(90deg,#e8b04b,#eb4237)' : 'linear-gradient(90deg,' + VIR.join(',') + ')'}"></div><div class="kticks">${ticks.map(t => `<span>${Math.round(t)}</span>`).join('')}</div>
      <div class="muted ks">${S.hm === 'grind' ? 'abzutragen in mm · orange → rot = mehr · grau = bleibt' : S.hm === 'height' ? 'mm über dem tiefsten Punkt · hell = höher' : 'Schichtdicke in mm · hell = dicker'}</div>
      <div class="kkeys"><span><i style="background:#262626"></i>nicht gemessen</span>${S.hm === 'layer' ? '<span><i style="background:#e5674f"></i>Abtrag nötig</span><span><i style="border:2px solid #e8b04b"></i>über Max-Schicht</span>' : ''}${S.est ? '<span><i class="hz"></i>geschätzt</span>' : ''}</div></div>`;
  }
  function rAusw(an) {
    const p = S.p;
    let h = '';
    if (an.locked.length) h += `<div class="kls warn">Gesperrt: Session ${an.locked.map(esc).join(', ')} ist ungeprüft. Ihre Messwerte fließen nicht ein, bis der Kontrollpunkt gemessen ist.</div>`;
    if (!an.all.some(i => i.d != null)) { tabEl().innerHTML = h + '<div class="empty">Noch keine gültigen Messwerte.</div>'; return; }
    if (!an.final) { const m = an.all.filter(i => i.d != null).length; h += `<div class="kls">Zwischenstand aus ${m} Messwerten (${Math.round(an.coverage * 100)} % der ausgewählten Räume). Die Werte ändern sich noch, solange du misst.</div>`; }
    { const ly = an.all.filter(i => i.layer != null);
      if (ly.length) {
        const mx = ly.reduce((x, y) => y.layer > x.layer ? y : x), maxL = mx.layer, mean = ly.reduce((t, i) => t + Math.max(0, i.layer), 0) / ly.length, ok = maxL <= p.mat.maxLayer, cut = ly.filter(i => i.cut).length;
        h += `<div class="kneed ${ok ? 'ok' : 'bad'}"><small>Nötige Schichtdicke, um alles auszugleichen</small><b>${f1(maxL, 0)} mm</b>
          <span>an der tiefsten Stelle (${esc(mx.pt.label)}) · im Schnitt ${f1(mean, 0)} mm · dünnste Stelle ${f1(p.mat.minLayer, 0)} mm</span>
          <em>${ok ? '✓ Passt: liegt innerhalb der Maximalschicht von ' + f1(p.mat.maxLayer, 0) + ' mm' : '✕ Zu dick: Maximalschicht ist ' + f1(p.mat.maxLayer, 0) + ' mm'}${cut ? ' · ' + cut + ' Punkte müssten abgetragen werden' : ''}${an.zMode === 'room' ? ' · Ziel je Raum' : ''}</em></div>` + thickHint(an, maxL);
      } }
    h += `<div class="kstats">
      <div><b>${an.diff}</b><small>mm Höhenunterschied</small></div>
      <div><b>${Math.round(an.coverage * 100)} %</b><small>gemessen</small></div>
      <div><b>${an.zMode === 'room' ? 'je Raum' : an.z != null ? Math.round(an.z) : '–'}</b><small>${an.zMode === 'room' ? 'Zielhöhe' : 'mm Zielabstand' + (an.zAuto ? '' : ' (manuell)')}</small></div>
      <div><b>${an.rooms.filter(o => o.maxLayer != null).length ? f1(Math.max(...an.rooms.filter(o => o.maxLayer != null).map(o => o.maxLayer)), 0) : '–'}</b><small>mm max. Schicht</small></div></div>
      <div class="rowx"><div class="l">▲ Höchster Bodenpunkt<small>${esc(an.highest.pt.label)} · ${esc(an.highest.room.name)}</small></div><span>${an.minD} mm</span></div>
      <div class="rowx"><div class="l">▼ Tiefster Bodenpunkt<small>${esc(an.lowest.pt.label)} · ${esc(an.lowest.room.name)}</small></div><span>${an.maxD} mm</span></div>`;
    const hv = heatValues(an);
    h += sec('Heatmap', '', `<div class="chips"><button class="chip ${S.hm === 'height' ? 'on' : ''}" data-hm="height">Bodenhöhe</button><button class="chip ${S.hm === 'layer' ? 'on' : ''}" data-hm="layer">Schichtdicke</button><button class="chip ${S.est ? 'on' : ''}" data-k="est">Lücken schätzen</button><button class="chip ${S.hm === 'grind' ? 'on' : ''}" data-hm="grind">Abtrag</button><button class="chip" data-k="toPdf">PDF ›</button></div>
      <div class="chips kroomc"><button class="chip ${S.hRoom ? '' : 'on'}" data-hroom="">Alle Räume</button>${p.rooms.filter(r => !r.exclude && an.rooms.some(o => o.room === r && o.measured)).map(r => `<button class="chip ${S.hRoom === r.id ? 'on' : ''}" data-hroom="${r.id}">${esc(r.code)}</button>`).join('')}</div>
      <div class="kmapw heat" id="kHeat">${mapSVG(Object.assign({heat: true, an, hv, noImg: true}, S.hRoom && roomById(S.hRoom) ? {room: S.hRoom, focus: true} : {}))}</div>${S.hRoom && roomById(S.hRoom) ? roomCard(an, roomById(S.hRoom)) : ''}<div id="kHtip" class="muted ks">Feld antippen für Details.</div>${legend(hv, an)}`);
    { const ol = outliers(an), ms = an.all.filter(i => i.d != null && !i.room.exclude);
      const sorted = ms.map(i => i.d).sort((a, b) => a - b), q = f => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(f * (sorted.length - 1))))];
      const core = sorted.length >= 10 ? q(0.95) - q(0.05) : null;
      h += sec('Plausibilität', ol.length ? ol.length + ' auffällig' : 'unauffällig', `<p class="muted ks">Der Höhenunterschied ist immer höchster minus tiefster Punkt – ein einzelner Ausreißer reicht für einen großen Wert.${core != null ? ` Ohne die obersten und untersten 5 % der Punkte sind es <b style="color:var(--tx);font-weight:500">${core} mm</b> statt ${an.diff} mm.` : ''}</p>` +
        (ol.length ? (() => { const w = anWith({drop: new Set(ol.map(o => o.i.pt.id))}), m1 = maxOf(an), m2v = maxOf(w);
          return `<div class="kzcmp"><div class="kzc"><small>Mit allen Punkten</small><b>${m1 != null ? f1(m1, 0) : '–'} mm</b><span>Δ ${an.diff} mm · Ø ${f1(meanOf(an) || 0, 0)} mm</span><span>${f1(an.kg, 0)} kg</span></div><div class="kzc on"><small>Ohne die ${ol.length} auffälligen</small><b>${m2v != null ? f1(m2v, 0) : '–'} mm</b><span>Δ ${w.diff != null ? w.diff : '–'} mm · Ø ${f1(meanOf(w) || 0, 0)} mm</span><span>${f1(w.kg, 0)} kg</span></div></div><p class="muted ks">Nur zur Ansicht – ausgeschlossen wird nichts. Tippe einen Punkt an, um ihn auf der Karte nachzumessen, zu korrigieren oder auszuschließen.</p>`; })() + '<div class="fb-l">Weichen stark von ihren Nachbarn ab</div>' + ol.slice(0, 8).map(o => `<div class="rowx kgo" data-gopt="${o.i.pt.id}"><div class="l">${esc(o.i.pt.label)} · ${esc(o.i.room.name)}<small>${o.i.d} mm · Nachbarn ≈ ${Math.round(o.med)} mm · ${o.dev > 0 ? 'tiefer' : 'höher'} um ${Math.abs(Math.round(o.dev))} mm</small><small class="kwarn">Tippfehler, Fuge, Schwelle oder Laser verstellt?</small></div><span class="kgoa">Karte ›</span></div>`).join('')
          : '<p class="muted ks">Keine Punkte, die stark von ihren direkten Nachbarn abweichen (Grenze 15 mm).</p>') +
        '<button class="btn wide" data-k="ai">Messwerte & Heatmap teilen (für ChatGPT oder Claude)</button>'); }
    { const g = grindPlan(an, abV()), hi = an.all.filter(i => i.d != null && !i.room.exclude).sort((x, y) => x.d - y.d).slice(0, 8);
      if (g) h += sec('Höchste Punkte – lohnt sich Abtragen?', '', `<p class="muted ks">Legst du die Zielhöhe tiefer, ragen die höchsten Stellen wie Berge heraus. Die schleifst oder fräst du ab – dafür wird die Ausgleichsschicht überall dünner.</p>
        ${(() => { const t = grindTable(an); return `<div class="kgt"><div class="kgr kgh"><span>Ziel tiefer</span><span>schleifen</span><span>Fläche</span><span>max. Schicht</span><span>Säcke</span></div>` +
          t.rows.map(r => `<button class="kgr${abV() === r.a ? ' on' : ''}${t.rec === r.a ? ' rec' : ''}" data-ab="${r.a || 0}"><span>${r.a ? r.a + ' mm' : 'heute'}</span><span>${r.g.pts.length ? r.g.pts.length + ' P. · ' + f1(r.g.depth, 0) + ' mm' : '–'}</span><span>${r.g.pts.length ? '≈ ' + f1(r.g.area, 1) + ' m²' : '–'}</span><span class="${r.g.maxNew <= p.mat.maxLayer ? 'tagok' : ''}">${f1(r.g.maxNew, 0)} mm</span><span>${r.g.bagsNew}</span></button>`).join('') +
          `</div><p class="muted ks">Zeile antippen, um sie auf der Karte zu sehen.${t.rec ? ` <b style="color:var(--tx);font-weight:500">Empfehlung ${t.rec} mm:</b> größter Abtrag mit höchstens 1 m² Schleiffläche.` : ''} „schleifen“ = Anzahl Punkte und tiefste Schleifstelle; danach liegen überall noch ${f1(p.mat.minLayer, 0)} mm Masse. Fläche grob: jeder Punkt steht für sein Rasterfeld.</p>`; })()}
        <div class="kstats"><div><b>${g.pts.length}</b><small>Punkte abtragen${g.rooms.length ? ' (' + g.rooms.join(', ') + ')' : ''}</small></div><div><b>≈ ${f1(g.area, 1)}</b><small>m² Fläche</small></div>
          <div><b class="${g.maxNew <= p.mat.maxLayer ? 'tagok' : 'tagw'}">${f1(g.maxNow, 0)} → ${f1(g.maxNew, 0)}</b><small>mm nötige Schicht</small></div><div><b>−${f1(Math.max(0, g.kgNow - g.kgNew), 0)}</b><small>kg Masse${p.mat.price && p.mat.bag ? ' · ≈ −' + f1(Math.floor((g.kgNow - g.kgNew) * (1 + p.mat.reserve / 100) / p.mat.bag) * p.mat.price, 0) + ' €' : ''}</small></div></div>
        ${g.maxNow > p.mat.maxLayer && g.maxNew <= p.mat.maxLayer ? '<div class="kls ok">Mit diesem Abtrag passt die Schicht in die Maximalschicht deines Produkts.</div>' : ''}
        <button class="btn wide" data-hm="grind">Auf der Karte zeigen</button>
        <div class="fb-l">Die höchsten Punkte</div>` + hi.map((i, k) => { const ab = an.minD != null ? i.d - an.minD : 0; return `<div class="rowx kw" data-pt="${i.pt.id}"><div class="l">${k + 1}. ${esc(i.pt.label)} · ${esc(i.room.name)}<small>${i.d - an.minD === 0 ? 'höchster Punkt' : ab + ' mm unter dem höchsten'} · ${an.maxD - i.d} mm über dem tiefsten</small></div><span>${i.d} mm</span></div>`; }).join('')); }
    h += `<div id="kDoors"></div>` + sec('Türdurchgänge', (an.doors || []).length ? (an.doors.filter(o => o.i.d != null).length + '/' + an.doors.length) : 'noch keine', doorBlock(an));
    h += sec('Zielhöhe: gemeinsam oder je Raum', '', zBlock(an));
    h += sec('Je Raum', 'antippen = einzeln', an.rooms.filter(o => o.n).map(o => `<div class="rowx kgo" data-hroom="${o.room.id}" data-scroll="1"><div class="l">${esc(o.room.code)} · ${esc(o.room.name)}<small>${o.layerMin != null && o.room.level ? 'gießen ' + f1(Math.max(0, o.layerMin), 0) + '–' + f1(o.maxLayer, 0) + ' mm · ' : ''}${o.measured}/${o.n} gemessen${o.minD != null ? ' · ' + o.minD + '–' + o.maxD + ' mm (Δ ' + (o.maxD - o.minD) + ')' : ''}${o.meanLayer != null ? ' · Ø Schicht ' + f1(o.meanLayer, 1) + ' mm · max. ' + f1(o.maxLayer, 0) + ' mm' : ''}${o.room.level ? '' : ' · nicht nivelliert'}${o.room.exclude ? ' · ausgeschlossen' : ''}</small>${o.cutCount || o.thickCount ? `<small class="kwarn">${[o.cutCount ? o.cutCount + '× Abtrag' : '', o.thickCount ? o.thickCount + '× zu dick' : ''].filter(Boolean).join(' · ')}</small>` : ''}</div></div>`).join(''));
    h += sec('Ziel & Schicht', '', `<div class="f2"><div><label>Mindestschicht (mm)</label><input class="inp" data-mat="minLayer" inputmode="decimal" value="${f1(p.mat.minLayer, 1)}"></div><div><label>Max. Schicht Produkt (mm)</label><input class="inp" data-mat="maxLayer" inputmode="decimal" value="${f1(p.mat.maxLayer, 1)}"></div></div>
      <label class="muted" style="font-size:11.5px;display:block;margin-top:12px">Manueller Zielabstand zur Laserlinie (mm, leer = automatisch)</label><input class="inp" data-mat="manualZ" inputmode="numeric" value="${p.mat.manualZ != null ? p.mat.manualZ : ''}" placeholder="automatisch: ${an.minD != null ? an.minD - p.mat.minLayer : ''}">
      <p class="muted ks">${an.zMode === 'room' ? 'Bei „Ziel je Raum“ gilt der manuelle Wert für die verbundenen Räume. ' : ''}z = höchster Punkt − Mindestschicht. Mindest- und Maximalschicht hängen vom Produkt ab. Gefälle zu Abläufen, Treppen- und Türanschlüsse sowie Bewegungsfugen gesondert beachten. Räume mit Sollgefälle unter Plan → Räume aus der Nivellierung nehmen.</p>`);
    h += sec('Laser-Sessions', p.sessions.length + '', p.sessions.map(s => { const n = Object.values(p.meas).filter(m => m.ses === s.id).length; return `<div class="rowx"><div class="l">${esc(s.name)}${s.id === p.curSession ? ' · aktiv' : ''}<small>${s.ref ? 'Referenz' : 'Offset ' + (s.verified ? (s.offset > 0 ? '+' : '') + s.offset + ' mm' : 'ungeprüft')}${s.ctrl ? ' · Kontrolle ' + esc((ptById(s.ctrl.pt) || {}).label || '') + ': ' + s.ctrl.ref + ' → ' + s.ctrl.ses : ''} · ${n} Werte</small></div>${s.id !== p.curSession ? `<button class="btn" data-ses="${s.id}">Aktiv</button>` : ''}${!s.verified ? `<button class="btn solid" data-k="verify">Prüfen</button>` : ''}</div>`; }).join('') +
      '<button class="btn wide" data-k="moveLaser">Laser versetzen (Assistent)</button><p class="muted ks">Musste die Laserhöhe geändert werden, misst du einen unveränderten Kontrollpunkt neu. Offset = alter Wert − neuer Wert. Rohwerte bleiben unverändert gespeichert.</p>');
    tabEl().innerHTML = h;
    bindMap($('#kHeat'), (q, t) => {
      const el = t && t.closest && t.closest('[data-hp]'); if (!el) return;
      const dd = (an.doors || []).find(o => o.i.pt.id === el.dataset.hp);
      if (dd) { $('#kHtip').innerHTML = `<b style="color:var(--tx);font-weight:500">${doorName(dd.i.pt)}</b> · ${dd.i.d != null ? dd.i.d + ' mm' + (dd.i.layer != null ? ' · ' + (dd.i.layer < 0 ? f1(-dd.i.layer, 0) + ' mm über Ziel' : 'Schicht ' + f1(dd.i.layer, 0) + ' mm') : '') : 'nicht gemessen'} <button class="btn" data-gdoor="${dd.i.pt.id}">Öffnen</button>`; return; }
      const x = hv.find(v => v.i.pt.id === el.dataset.hp); if (!x) return;
      $('#kHtip').innerHTML = `<b style="color:var(--tx);font-weight:500">${esc(x.i.pt.label)}</b> · ${esc(x.i.room.name)} · ${x.d != null ? (x.est ? '≈ ' + Math.round(x.d) + ' mm geschätzt' : x.d + ' mm') : 'nicht gemessen'}${S.hm === 'grind' ? (x.v != null ? ' · <b style="color:var(--warm)">' + f1(x.v, 0) + ' mm abtragen</b>' : x.d != null ? ' · bleibt' : '') : ''}${x.v != null && S.hm !== 'grind' ? ' · ' + (S.hm === 'height' ? Math.round(x.v) + ' mm über tiefstem' : 'Schicht ' + f1(x.v, 0) + ' mm' + (x.cut ? ' (Abtrag)' : '')) : ''} <button class="btn" data-k="openPt" data-id="${x.i.pt.id}">Öffnen</button>`;
    });
  }
  function verifySheet() {
    const p = S.p, s = KM.session(p, p.curSession);
    const cands = p.points.filter(pt => { const m = p.meas[pt.id]; if (!m) return false; const ms = KM.session(p, m.ses); return ms && ms.verified && m.ses !== s.id; })
      .sort((a, b) => { const c = ptById(p.pos.cur || '') || a; const k = (b.kind === 'kontroll') - (a.kind === 'kontroll'); return k || Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y); });
    if (!cands.length) return toast('Es gibt noch keinen geprüften Messpunkt als Kontrolle');
    openSheet('Kontrollpunkt für „' + s.name + '“', `<p>Miss einen Punkt neu, dessen Boden sich nicht verändert hat – am besten einen markierten Kontrollpunkt. LaserWerk berechnet daraus den Offset.</p>
      <div class="chips" id="vC">${cands.slice(0, 40).map((pt, i) => `<button class="chip ${i ? '' : 'on'}" data-v="${pt.id}">${esc(pt.label)}${pt.kind === 'kontroll' ? ' ★' : ''} · ${KM.norm(p, pt.id)}</button>`).join('')}</div>
      <input class="inp kin2" id="vIn" inputmode="numeric" placeholder="neuer Wert am Kontrollpunkt (mm)"><div id="vMsg" class="kmsg"></div><button class="btn solid wide" id="vGo">Offset berechnen</button>`);
    let sel = cands[0].id;
    $('#vC').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; sel = b.dataset.v; $$('#vC .chip').forEach(c => c.classList.toggle('on', c === b)); };
    $('#vGo').onclick = () => {
      const v = KM.parseInput($('#vIn').value, p.plaus); if (v.err || v.empty) return $('#vMsg').textContent = v.err || 'Bitte Wert eingeben';
      const off = KM.verifySession(p, s.id, sel, v.v); if (off == null) return $('#vMsg').textContent = 'Kontrollpunkt ungültig';
      if (!persist()) return $('#vMsg').textContent = 'Speichern fehlgeschlagen';
      $('#sheet').hidden = true; toast('Session geprüft · Offset ' + (off > 0 ? '+' : '') + off + ' mm'); render();
    };
  }


  /* ================= Assistent: Laser in einen anderen Raum versetzen =================
     Schritte: Raum wählen → Übergabepunkt (mit altem Standort gemessen) → Laser umstellen → Übergabepunkt neu messen → weiter messen */
  function distToRoom(r, pt) {
    if (KM.inRoom([pt.x, pt.y], r)) return 0;
    return Math.min(...r.zones.map(z => { const b = KM.bbox([z.poly]); return Math.hypot(Math.max(b.x0 - pt.x, 0, pt.x - b.x1), Math.max(b.y0 - pt.y, 0, pt.y - b.y1)); }));
  }
  const refOk = (p, pt) => { const m = p.meas[pt.id]; if (!m) return false; const s = KM.session(p, m.ses); return !!(s && s.verified); };
  /* bester Übergabepunkt: mit dem aktuellen Standort gemessen und möglichst nah am Zielraum */
  function handoverPlan(p, r) {
    const meas = p.points.filter(pt => refOk(p, pt) && pt.status !== 'excl').map(pt => ({pt, d: distToRoom(r, pt) - (pt.kind === 'kontroll' ? 400 : 0)})).sort((a, b) => a.d - b.d);
    if (meas.length && meas[0].d <= 1500) return {ctrl: meas[0].pt, measureFirst: false};
    /* sonst: Punkt im Zielraum, der dem bisher gemessenen Bereich am nächsten liegt (meist an der Tür) */
    const anchor = meas.length ? meas[0].pt : ptById(p.pos.cur || '') || null;
    const cand = p.points.filter(pt => pt.room === r.id && pt.status !== 'excl');
    if (!cand.length) return {ctrl: meas.length ? meas[0].pt : null, measureFirst: false};
    if (!anchor) return {ctrl: cand[0], measureFirst: true};
    cand.sort((a, b) => Math.hypot(a.x - anchor.x, a.y - anchor.y) - Math.hypot(b.x - anchor.x, b.y - anchor.y));
    return {ctrl: cand[0], measureFirst: true};
  }
  const STEPS = ['Ziel', 'Übergabe', 'Umstellen', 'Kontrolle', 'Fertig'];
  function wizHead(i) { return `<div class="kwz">${STEPS.map((t, k) => `<span class="${k < i ? 'ok' : k === i ? 'on' : ''}">${k < i ? '✓' : k + 1}<small>${t}</small></span>`).join('<i></i>')}</div>`; }
  function wizMini(pt, r) {
    const b = KM.bbox(r.zones.map(z => z.poly).concat([[[pt.x, pt.y]]])), pad = 700;
    return `<div class="kmini wz">${mapSVG({vb: [b.x0 - pad, b.y0 - pad, b.x1 - b.x0 + pad * 2, b.y1 - b.y0 + pad * 2], room: r.id, cur: pt.id, noNames: false, allPts: true})}</div>`;
  }
  function moveWizard(step, data) {
    const p = S.p; data = data || S.mw || {}; S.mw = data;
    const close = () => { $('#sheet').hidden = true; S.mw = null; };
    if (step === 0) {
      const curR = (ptById(p.pos.cur || '') || {}).room;
      openSheet('Laser versetzen', wizHead(0) + `<p class="wz-q">In welchen Raum stellst du den Laser?</p>` +
        p.roomOrder.map(id => { const r = roomById(id), pts = p.points.filter(x => x.room === id && x.status !== 'excl'), d = pts.filter(x => x.status === 'done').length;
          return `<button class="kwr${id === curR ? ' cur' : ''}" data-wr="${id}"><b>${esc(r.name)}</b><small>${d}/${pts.length} gemessen${r.measure === false ? ' · nicht ausgewählt' : ''}${id === curR ? ' · hier misst du gerade' : ''}</small></button>`; }).join(''));
      $('#sheetBody').onclick = e => { const b = e.target.closest('[data-wr]'); if (!b) return; moveWizard(1, {room: b.dataset.wr}); };
      return;
    }
    const r = roomById(data.room);
    if (step === 1) {
      const plan = handoverPlan(p, r);
      if (!plan.ctrl) { openSheet('Laser versetzen', wizHead(1) + '<p class="wz-q">Noch kein Messwert vorhanden.</p><p>Wenn noch nichts gemessen ist, musst du nichts übertragen: Stell den Laser einfach in den neuen Raum und miss los.</p><button class="btn solid wide big" id="wzGo">Laser steht – messen</button>'); $('#wzGo').onclick = () => moveWizard(4, data); return; }
      data.ctrl = plan.ctrl.id;
      const pt = plan.ctrl, cr = roomById(pt.room);
      if (plan.measureFirst && !refOk(p, pt)) {
        openSheet('Laser versetzen', wizHead(1) + `<p class="wz-q">Laser noch <b>nicht</b> bewegen.</p>
          <p>Miss zuerst mit dem <b style="font-weight:500">jetzigen</b> Standort den Übergabepunkt <b style="font-weight:500">${esc(pt.label)}</b> in ${esc(cr.name)} – er liegt am nächsten an dem, was du schon gemessen hast. Markier die Stelle mit Kreuz oder Klebeband.</p>
          ${wizMini(pt, r)}
          <div class="kinw"><input id="wzIn" class="kin" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" placeholder="––––"><span>mm</span></div><div id="wzMsg" class="kmsg"></div>
          <button class="btn solid wide big" id="wzGo">Gemessen – weiter</button><button class="btn wide" id="wzAlt">Anderen Punkt wählen</button>`);
        const go = () => { const v = KM.parseInput($('#wzIn').value, p.plaus); if (v.empty || v.err) { $('#wzMsg').textContent = v.err || 'Bitte Wert eingeben'; return; }
          if (!commit(pt.id, v.v)) { $('#wzMsg').textContent = 'Speichern fehlgeschlagen'; return; } pt.kind = pt.kind === 'grid' ? 'kontroll' : pt.kind; pt.touched = true; persist(); vib(); moveWizard(2, data); };
        $('#wzGo').onclick = go; $('#wzIn').onkeydown = e => { if (e.key === 'Enter') go(); }; setTimeout(() => $('#wzIn').focus(), 80);
        $('#wzAlt').onclick = () => pickCtrl(data); return;
      }
      openSheet('Laser versetzen', wizHead(1) + `<p class="wz-q">Dein Übergabepunkt: <b>${esc(pt.label)}</b></p>
        <p>Er ist schon mit ${KM.norm(p, pt.id)} mm gemessen und liegt ${distToRoom(r, pt) ? 'nah an ' + esc(r.name) : 'in ' + esc(r.name)}. Markier die Stelle am Boden, falls noch nicht geschehen. Vom neuen Standort musst du sie mit dem Laser erreichen.</p>
        ${wizMini(pt, r)}
        <button class="btn solid wide big" id="wzGo">Passt – weiter</button><button class="btn wide" id="wzAlt">Anderen Punkt wählen</button>`);
      $('#wzGo').onclick = () => { if (pt.kind === 'grid') { pt.kind = 'kontroll'; pt.touched = true; persist(); } moveWizard(2, data); };
      $('#wzAlt').onclick = () => pickCtrl(data); return;
    }
    if (step === 2) {
      const pt = ptById(data.ctrl);
      openSheet('Laser versetzen', wizHead(2) + `<p class="wz-q">Jetzt den Laser umstellen.</p>
        <div class="rowx"><div class="l">1 · Laser in ${esc(r.name)} aufstellen<small>So, dass die Linie den Übergabepunkt ${esc(pt.label)} und möglichst den ganzen Raum trifft.</small></div></div>
        <div class="rowx"><div class="l">2 · Einschalten und warten<small>Bis er sich selbst waagerecht ausgerichtet hat und die Linien ruhig stehen. Die Höhe ist egal.</small></div></div>
        <div id="wzLas"></div>
        <button class="btn solid wide big" id="wzGo">Laser steht</button>`);
      const upd = () => { const e = $('#wzLas'); if (!e || !S.mw || S.mw !== data) return; e.innerHTML = typeof conn !== 'undefined' && conn === 'on' && tilt && live() ? (tiltBad() ? '<div class="kls warn">Laser steht noch zu schief</div>' : `<div class="kls ok">Laser waagerecht · X ${f1(tilt.x, 2)}° · Y ${f1(tilt.y, 2)}°</div>`) : ''; setTimeout(upd, 800); };
      upd();
      $('#wzGo').onclick = () => { if (typeof tiltBad === 'function' && tiltBad() && !confirm('Der Laser meldet, dass er zu schief steht. Trotzdem weiter?')) return; KM.newSession(p, 'Standort ' + r.code); persist(); S.tiltBase = null; moveWizard(3, data); };
      return;
    }
    if (step === 3) {
      const pt = ptById(data.ctrl), ref = KM.norm(p, pt.id);
      openSheet('Laser versetzen', wizHead(3) + `<p class="wz-q">Miss den Übergabepunkt ${esc(pt.label)} jetzt nochmal.</p><p>Vorher: ${ref} mm. Der neue Wert darf ganz anders sein, der Laser steht ja auf anderer Höhe.</p>
        ${wizMini(pt, r)}
        <div class="kinw"><input id="wzIn" class="kin" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" placeholder="––––"><span>mm</span></div><div id="wzMsg" class="kmsg"></div>
        <button class="btn solid wide big" id="wzGo">Übernehmen</button>`);
      const go = () => {
        const v = KM.parseInput($('#wzIn').value, p.plaus); if (v.empty || v.err) { $('#wzMsg').textContent = v.err || 'Bitte Wert eingeben'; return; }
        const off = KM.verifySession(p, p.curSession, pt.id, v.v);
        if (off == null) { $('#wzMsg').textContent = 'Das hat nicht geklappt – bitte nochmal.'; return; }
        if (!persist()) { $('#wzMsg').textContent = 'Speichern fehlgeschlagen'; return; }
        vib(); data.off = off; moveWizard(4, data);
      };
      $('#wzGo').onclick = go; $('#wzIn').onkeydown = e => { if (e.key === 'Enter') go(); }; setTimeout(() => $('#wzIn').focus(), 80);
      return;
    }
    if (step === 4) {
      r.measure = true;
      const f = KM.firstInRoom(p, r.id); if (f) { p.pos.cur = f.id; S.ret = null; }
      persist();
      openSheet('Laser versetzen', wizHead(4) + `<p class="wz-q">Fertig – der Laser ist übertragen.</p>
        ${data.off != null ? `<p>Höhenunterschied zum alten Standort: <b style="font-weight:500">${data.off > 0 ? '+' : ''}${data.off} mm</b>. LaserWerk rechnet ihn automatisch auf alle neuen Werte, du tippst einfach ab, was du misst.</p>` : ''}
        ${Math.abs(data.off || 0) > 400 ? '<div class="kls warn">Ungewöhnlich großer Unterschied. Prüfe, ob du wirklich denselben Punkt gemessen hast.</div>' : ''}
        <button class="btn solid wide big" id="wzGo">${f ? 'Weiter mit ' + esc(f.label) + ' in ' + esc(r.name) : 'Weiter messen'}</button>`);
      $('#wzGo').onclick = () => { close(); S.tab = 'mess'; render(); };
    }
  }
  function pickCtrl(data) {
    const p = S.p, r = roomById(data.room);
    const list = p.points.filter(pt => pt.status !== 'excl').map(pt => ({pt, d: distToRoom(r, pt)})).sort((a, b) => a.d - b.d).slice(0, 30);
    openSheet('Übergabepunkt wählen', `<p>Nimm einen Punkt, den du vom alten und vom neuen Standort mit dem Laser triffst – z. B. in der Tür.</p>` +
      list.map(o => `<div class="rowx"><div class="l">${esc(o.pt.label)}<small>${esc(roomById(o.pt.room).name)}${refOk(p, o.pt) ? ' · gemessen ' + KM.norm(p, o.pt.id) + ' mm' : ' · noch nicht gemessen'}${o.d ? ' · ' + f1(o.d / 1000, 1) + ' m entfernt' : ''}</small></div><button class="btn" data-pc="${o.pt.id}">Wählen</button></div>`).join(''));
    $('#sheetBody').onclick = e => { const b = e.target.closest('[data-pc]'); if (!b) return; const pt = ptById(b.dataset.pc);
      data.ctrl = pt.id; if (refOk(p, pt)) { if (pt.kind === 'grid') { pt.kind = 'kontroll'; pt.touched = true; persist(); } moveWizard(2, data); }
      else { const h = handoverPlan; data.forced = pt.id; forceMeasure(pt, data); } };
  }
  function forceMeasure(pt, data) {
    const p = S.p, r = roomById(data.room);
    openSheet('Laser versetzen', wizHead(1) + `<p class="wz-q">Laser noch <b>nicht</b> bewegen.</p><p>Miss mit dem jetzigen Standort ${esc(pt.label)} und markier die Stelle.</p>${wizMini(pt, r)}
      <div class="kinw"><input id="wzIn" class="kin" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" placeholder="––––"><span>mm</span></div><div id="wzMsg" class="kmsg"></div><button class="btn solid wide big" id="wzGo">Gemessen – weiter</button>`);
    const go = () => { const v = KM.parseInput($('#wzIn').value, p.plaus); if (v.empty || v.err) { $('#wzMsg').textContent = v.err || 'Bitte Wert eingeben'; return; }
      if (!commit(pt.id, v.v)) { $('#wzMsg').textContent = 'Speichern fehlgeschlagen'; return; } if (pt.kind === 'grid') pt.kind = 'kontroll'; pt.touched = true; persist(); vib(); moveWizard(2, data); };
    $('#wzGo').onclick = go; $('#wzIn').onkeydown = e => { if (e.key === 'Enter') go(); }; setTimeout(() => $('#wzIn').focus(), 80);
  }

  /* ---------- Material ---------- */
  function rMat(an) {
    const p = S.p, mt = p.mat;
    const fld = (k, l, u) => `<div><label>${l}${u ? ' (' + u + ')' : ''}</label><input class="inp" data-mat="${k}" inputmode="decimal" value="${mt[k] != null ? f1(mt[k], k === 'price' || k === 'cons' ? 2 : 1).replace(/,0+$/, '') : ''}"></div>`;
    let h = an.final ? '' : `<div class="kls warn">Vorläufige Schätzung: ${an.coarse ? 'grobe Übersicht mit ca. ' + p.grid.perRoom + ' Punkten pro Raum, ' : ''}${Math.round(an.coverage * 100)} % gemessen${an.locked.length ? ', Session ungeprüft' : ''}. Keine verbindliche Bestellmenge ohne vollständige Vermessung im festen Raster.</div>`;
    { const ly = an.all.filter(i => i.layer != null); if (ly.length) h += thickHint(an, Math.max(...ly.map(i => i.layer))); }
    h += sec('Vorlagen', 'Richtwerte', `<div class="ktpl">${TPL.map((t, i) => `<button class="ktp${mt.product === t.n ? ' on' : ''}" data-ptpl="${i}"><b>${t.n}</b><small>${t.d} · ${f1(t.cons, 1)} kg/m²/mm</small></button>`).join('')}</div><p class="muted ks">Setzt Verbrauch, Mindest- und Maximalschicht und Sackgewicht. Dein Preis bleibt. Die Angaben auf deinem Sack haben immer Vorrang.</p>`);
    h += sec('Produkt', '', `<input class="inp" data-mat="product" placeholder="Produktname (optional)" value="${esc(mt.product || '')}"><div class="f2">${fld('cons', 'Verbrauch', 'kg/m²/mm')}${fld('bag', 'Sackgewicht', 'kg')}${fld('price', 'Preis je Sack', '€')}${fld('reserve', 'Reserve', '%')}${fld('minLayer', 'Mindestschicht', 'mm')}${fld('maxLayer', 'Max. Schicht', 'mm')}</div>`);
    { const lv = an.rooms.filter(o => o.room.level && !o.room.exclude && o.kg != null), tot = lv.reduce((t, o) => t + o.area, 0);
      h += sec('Flächen', f1(tot, 1) + ' m² in der Menge', `<p class="muted ks">Die Fläche bestimmt die Menge direkt: 1 m² weniger spart bei 20 mm Schicht rund 32 kg. Trag hier die echten Werte ein – z. B. ausgemessen oder aus dem Bauplan. Ausgeschlossene Bereiche werden automatisch abgezogen.</p>` +
        p.rooms.map(r => { const o = an.rooms.find(x => x.room === r), exA = (r.excl || []).reduce((t, e) => t + KM.polyArea(e.poly), 0) / 1e6, plan = KM.zoneArea(r) + exA;
          return `<div class="rowx karea${r.level && !r.exclude ? '' : ' off'}"><div class="l">${esc(r.code)} · ${esc(r.name)}<small>Plan ${f1(plan, 1)} m²${exA ? ' · −' + f1(exA, 1) + ' m² ausgeschlossen → zählt ' + f1(o ? o.area : 0, 1) + ' m²' : ''}${!r.level || r.exclude ? ' · zählt nicht' : o && o.kg == null ? ' · noch ohne Messwerte, zählt noch nicht' : ''}</small></div><div class="kar"><input class="inp" data-area="${r.id}" inputmode="decimal" value="${f1(r.area != null && r.area !== '' ? +r.area : plan, 2)}"><span>m²</span></div></div>`; }).join('') +
        `<div class="rowx"><div class="l"><b style="font-weight:500">Summe in der Menge</b><small>${lv.map(o => esc(o.room.code)).join(' + ')}</small></div><span class="kv">${f1(tot, 1)} m²</span></div>`); }
    h += sec('Zielhöhe', '', zBlock(an));
    h += sec('Je Raum', '', an.rooms.map(o => `<div class="rowx"><div class="l">${esc(o.room.code)} · ${esc(o.room.name)}<small>${m2(o.area)} · ${Math.round(o.coverage * 100)} % gemessen${o.meanLayer != null ? ' · Ø ' + f1(o.meanLayer, 1) + ' mm' : ''}${o.room.finish ? ' · Aufbau ' + o.room.finish + ' mm' : ''}${o.room.level ? '' : ' · ausgenommen'}</small></div><span>${o.kg != null ? f1(o.kg, 0) + ' kg' : '–'}</span><button class="btn" data-room="${o.room.id}">Ändern</button></div>`).join(''));
    h += `<div class="kstats"><div><b>${f1(an.kg, 0)}</b><small>kg Masse</small></div><div><b>${f1(an.kgRes, 0)}</b><small>kg mit ${f1(mt.reserve, 0)} % Reserve</small></div><div><b>${an.bags}</b><small>Säcke à ${f1(mt.bag, 0)} kg</small></div><div><b>${mt.price ? f1(an.cost, 2) + ' €' : '–'}</b><small>Kosten</small></div></div>
      <p class="muted ks">Masse = Ø Schichtdicke (nur positive Werte) × Fläche × Verbrauch. Stellen mit Abtrag werden nicht gegengerechnet. Säcke = aufgerundet (kg × (1 + Reserve) ÷ Sackgewicht).</p>`;
    tabEl().innerHTML = h;
  }
  function roomSheet(id) {
    const r = roomById(id);
    openSheet(r.code + ' · ' + r.name, `<label class="muted" style="font-size:11.5px">Name</label><input class="inp" id="rmN" value="${esc(r.name)}">
      <div class="f2"><div><label>Fläche (m²)</label><input class="inp" id="rmA" inputmode="decimal" value="${f1(r.area, 2)}"></div><div><label>Bodenaufbau später (mm)</label><input class="inp" id="rmF" inputmode="numeric" value="${r.finish || 0}"></div></div>
      <p class="muted ks">Fläche aus dem Plan: ${m2(KM.zoneArea(r))} gezeichnet. Mit dem Bodenaufbau (z. B. Fliese 12 mm statt Vinyl 4 mm) gleicht LaserWerk auf gleiche Fertigfußbodenhöhe aus.</p>
      <label class="set"><div class="l">In die Nivellierung einbeziehen<small>Aus bei Räumen mit Sollgefälle</small></div><span class="sw"><input type="checkbox" id="rmL" ${r.level ? 'checked' : ''}><span></span></span></label>
      <label class="set"><div class="l">Aus der Auswertung ausschließen<small>Messwerte bleiben gespeichert, zählen aber nirgends mit</small></div><span class="sw"><input type="checkbox" id="rmX" ${r.exclude ? 'checked' : ''}><span></span></span></label>
      <button class="btn solid wide" id="rmGo">Speichern</button>`);
    $('#rmGo').onclick = () => { r.name = $('#rmN').value.trim() || r.name; const a = num($('#rmA').value); if (a != null && a > 0) r.area = a; r.finish = Math.max(0, Math.round(num($('#rmF').value) || 0)); r.level = $('#rmL').checked; r.exclude = $('#rmX').checked; if (!persist()) toast('Speichern fehlgeschlagen'); $('#sheet').hidden = true; render(); };
  }

  /* ---------- Export ---------- */
  function heatSVGExport(mode) {
    const p = S.p, an = KM.analyze(p), keep = [S.hm, S.est]; S.hm = mode; S.est = false;
    const hv = heatValues(an), [lo, hi] = heatRange(hv, an), fb = fullBox(p);
    fb[1] -= 250; fb[3] += 250; const W = 1800, scale = W / fb[2], H = Math.round(fb[3] * scale) + 330;
    let inner = mapSVG({heat: true, an, hv, noImg: true, vb: fb}).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
    const css = '.kz{fill:none;stroke:none}.kzo{fill:none;stroke:#fff;stroke-width:40}.kex{fill:url(#hatch);stroke:#aaa;stroke-width:20}.kwall{stroke:#e5674f;stroke-width:90}.kn{fill:#fff;font:600 230px sans-serif;text-anchor:middle}.mk circle{fill:none;stroke:#fff;stroke-width:45}.mk text{fill:#fff;font:500 190px sans-serif;text-anchor:middle}.hc{stroke:#000;stroke-width:8}';
    S.hm = keep[0]; S.est = keep[1];
    const steps = 5, ticks = [...Array(steps + 1).keys()].map(i => lo + (hi - lo) * i / steps);
    const lg = `<g transform="translate(60,${H - 200})"><text x="0" y="-20" fill="#fff" font-family="sans-serif" font-size="30">${mode === 'height' ? 'Bodenhöhe: mm über dem tiefsten Punkt (hell = höher)' : 'Schichtdicke in mm (rot = Abtrag nötig, gelber Rahmen = über Max-Schicht)'}</text>
      <defs><linearGradient id="lg">${VIR.map((c, i) => `<stop offset="${i / (VIR.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient></defs><rect width="900" height="36" y="10" fill="url(#lg)"/>
      ${ticks.map((t, i) => `<text x="${i * 900 / steps}" y="84" fill="#ccc" font-family="sans-serif" font-size="26" text-anchor="middle">${Math.round(t)}</text>`).join('')}
      <rect x="1000" y="10" width="36" height="36" fill="#262626" stroke="#555"/><text x="1050" y="38" fill="#ccc" font-family="sans-serif" font-size="26">nicht gemessen</text>
      <text x="0" y="140" fill="#888" font-family="sans-serif" font-size="24">${esc(p.name)} · ${new Date().toLocaleDateString('de-DE')} · ${KM.gridMode(p) === 'room' ? 'Übersicht ' + p.grid.perRoom + ' Punkte/Raum' : 'Raster ' + p.grid.g / 10 + ' cm'} · ${Math.round(an.coverage * 100)} % gemessen · Δ ${an.diff} mm · LaserWerk ${VER}</text></g>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#000"/><style>${css}</style>
      <text x="60" y="60" fill="#fff" font-family="sans-serif" font-size="40" font-weight="300">${mode === 'height' ? 'Heatmap Bodenhöhe' : 'Heatmap Schichtdicke'} – ${esc(p.name)}</text>
      <svg x="0" y="80" width="${W}" height="${H - 330}" viewBox="${fb.join(' ')}">${inner}</svg>${lg}</svg>`;
  }
  function svgToPng(svg) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => { try { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); res(c.toDataURL('image/png').split(',')[1]); } catch (e) { rej(e); } };
      img.onerror = rej;
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
  }
  function report() {
    const p = S.p, an = KM.analyze(p), d = new Date();
    const L = [`# Bodenvermessung – ${p.name}${p.demo ? ' (DEMO, keine echten Werte)' : ''}`, '', `Erstellt mit LaserWerk ${VER} am ${d.toLocaleString('de-DE')}.`, '',
      '## Methode', '- Messwert d = Abstand vom Boden bis zur horizontalen Laserlinie in mm. **Kleinerer Wert = höherer Boden.**',
      '- Koordinaten x/y in mm, Ursprung oben links am Gebäude, x nach rechts, y nach unten.',
      (KM.gridMode(p) === 'room' ? `- Grobe Übersicht: ca. ${p.grid.perRoom} Punkte pro Raum, gleichmäßig verteilt (Abstand je Raum siehe Spalte raster_mm). Laserreferenz:` : `- Raster ${p.grid.g / 10} cm, Ursprung (${p.grid.ox}, ${p.grid.oy}) mm. Laserreferenz:`) + ` ${p.ref.desc || '–'} (ca. ${p.ref.heightMm} mm).`,
      '- Normalisiert: d_norm = d_roh + Offset der Laser-Session (Offset = Kontrollpunkt Referenz − Kontrollpunkt Session).',
      `- Zielabstand z = ${an.zAuto ? 'höchster Punkt − Mindestschicht' : 'manuell festgelegt'}${an.zMode === 'room' ? ', je Raum eigene Höhe (verbundene Räume: ' + (S.p.rooms.filter(r => r.link && r.level).map(r => r.code).join(', ') || 'keine') + ')' : ', eine gemeinsame Höhe für alle nivellierten Räume'}; Schicht je Punkt = d_norm − Bodenaufbau des Raums − z.`, '',
      '## Ergebnis', `- Abdeckung: ${Math.round(an.coverage * 100)} %${an.final ? '' : ' – **vorläufig**'}${an.locked.length ? ' – gesperrte Session: ' + an.locked.join(', ') : ''}`];
    if (an.highest) L.push(`- Höchster Bodenpunkt: ${an.highest.pt.label} (${an.highest.room.name}) d = ${an.minD} mm`, `- Tiefster Bodenpunkt: ${an.lowest.pt.label} (${an.lowest.room.name}) d = ${an.maxD} mm`, `- Höhenunterschied: ${an.diff} mm`);
    L.push(`- Zielabstand z: ${an.z != null ? Math.round(an.z) + ' mm' : '–'} · Mindestschicht ${p.mat.minLayer} mm · max. Schicht Produkt ${p.mat.maxLayer} mm`, '',
      '## Je Raum', '| Raum | Fläche m² | gemessen | min–max d (mm) | Ø Schicht mm | max Schicht mm | Abtrag-Punkte | Masse kg |', '|---|---:|---:|---:|---:|---:|---:|---:|');
    an.rooms.forEach(o => L.push(`| ${o.room.code} ${o.room.name}${o.room.level ? '' : ' (ausgenommen)'} | ${f1(o.area, 2)} | ${o.measured}/${o.n} | ${o.minD != null ? o.minD + '–' + o.maxD : '–'} | ${o.meanLayer != null ? f1(o.meanLayer, 1) : '–'} | ${o.maxLayer != null ? f1(o.maxLayer, 0) : '–'} | ${o.cutCount || 0} | ${o.kg != null ? f1(o.kg, 0) : '–'} |`));
    L.push('', '## Material', `- Produkt: ${p.mat.product || '–'} · Verbrauch ${f1(p.mat.cons, 2)} kg/m²/mm · Sack ${p.mat.bag} kg · Reserve ${p.mat.reserve} %`,
      `- Masse ${f1(an.kg, 0)} kg, mit Reserve ${f1(an.kgRes, 0)} kg → ${an.bags} Säcke${p.mat.price ? ', ca. ' + f1(an.cost, 2) + ' €' : ''}${an.final ? '' : ' (vorläufig)'}`, '',
      '## Türdurchgänge'); { const dl = an.doors || []; if (!dl.length) L.push('- keine gemessen'); else { L.push(`- Zielhöhe ausgerichtet an: ${an.zRef === 'door' ? an.refName + ' (' + Math.round(an.refD) + ' mm) − Schicht an der Tür' : 'höchstem Punkt'}`, '| Tür | Räume | d (mm) | Schicht mm | Vergleich zu den Räumen (Median) |', '|---|---|---:|---:|---|');
      dl.forEach(o => L.push(`| ${o.i.pt.label} | ${o.rooms.map(r => r.code).join(' ↔ ')} | ${o.i.d != null ? o.i.d : '–'} | ${o.i.layer != null ? f1(o.i.layer, 0) : '–'} | ${o.side.filter(x => x.diff != null).map(x => x.r.code + ' ' + Math.round(x.med) + ' (Tür ' + (x.diff <= 0 ? Math.abs(Math.round(x.diff)) + ' höher' : Math.round(x.diff) + ' tiefer') + ')').join(', ')} |`)); } }
    L.push('', '## Laser-Sessions'); p.sessions.forEach(s => L.push(`- ${s.name}: ${s.ref ? 'Referenz' : s.verified ? 'Offset ' + s.offset + ' mm' : 'ungeprüft'}`));
    L.push('', '## Räume (Polygone in mm)'); p.rooms.forEach(r => L.push(`- ${r.code}: ` + r.zones.map(z => z.n + ' ' + JSON.stringify(z.poly)).join(' · ') + ((r.excl || []).length ? ' · Ausschlüsse ' + JSON.stringify(r.excl.map(e => e.poly)) : '')));
    { const ol = outliers(an); L.push('', '## Auffällige Werte (Abweichung ≥ 15 mm vom Median der Nachbarn im selben Raum)'); if (!ol.length) L.push('- keine'); ol.slice(0, 20).forEach(o => L.push(`- ${o.i.pt.label} (${o.i.room.name}): ${o.i.d} mm, Nachbarn ≈ ${Math.round(o.med)} mm, Abweichung ${o.dev > 0 ? '+' : ''}${Math.round(o.dev)} mm`)); }
    L.push('', '## Hinweise für die Auswertung', '- Ungemessene Punkte nicht als 0 behandeln. Interpolation nur innerhalb eines Raums, nicht durch Wände.',
      '- Heatmap bitte über x_mm/y_mm zeichnen; Spalte normalisiert_mm ist der vergleichbare Wert.', '', '## Messwerte (CSV, Trenner ;)', '```csv', KM.toCSV(p, an), '```');
    return L.join('\n');
  }
  const stamp = () => new Date().toISOString().slice(0, 10);
  const slug = () => S.p.name.replace(/[^A-Za-z0-9äöüÄÖÜß]+/g, '-').replace(/[äöüÄÖÜß]/g, c => ({ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss'}[c])).replace(/^-|-$/g, '') || 'Messung';
  /* ================= PDF zum Ausdrucken =================
     Seite als SVG (A4, 200 dpi, heller Druck-Look) → JPEG über Canvas → kleines PDF mit eingebettetem Bild */
  const PDPI = 200, A4 = {port: [1654, 2339], land: [2339, 1654]};
  const PFONT = "Helvetica, Arial, sans-serif";
  const PCSS = `.kz{fill:none;stroke:none}.kzo{fill:none;stroke:#111;stroke-width:34}.kex{fill:url(#hatch);stroke:#888;stroke-width:16}.kwall{stroke:#c0392b;stroke-width:80}
    .kn{fill:#111;font:700 230px ${PFONT};text-anchor:middle;paint-order:stroke;stroke:#fff;stroke-width:50}
    .mk circle{fill:none;stroke:#000;stroke-width:46}.mk text{fill:#000;font:700 180px ${PFONT};text-anchor:middle;paint-order:stroke;stroke:#fff;stroke-width:46}
    .hc{stroke:#fff;stroke-width:10}.hc[fill="#262626"]{fill:#e9e9e9}.hc[fill="#3b3b3b"]{fill:#cfe8d3}`;
  const pt = (x, y, s, size, o) => { o = o || {}; return `<text x="${x}" y="${y}" font-family="${PFONT}" font-size="${size}" fill="${o.c || '#111'}"${o.b ? ' font-weight="700"' : o.l ? ' font-weight="300"' : ''}${o.a ? ' text-anchor="' + o.a + '"' : ''}>${esc(s)}</text>`; };
  function heatBlock(mode, x, y, w, an) {
    const p = S.p, keep = [S.hm, S.est]; S.hm = mode; S.est = false;
    const hv = heatValues(an), [lo, hi] = heatRange(hv, an), fb = fullBox(p); fb[1] -= 260; fb[3] += 260;
    const inner = mapSVG({heat: true, an, hv, noImg: true, vb: fb}).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
    S.hm = keep[0]; S.est = keep[1];
    const fs = Math.max(19, Math.round(w / 62)), h = Math.round(w * fb[3] / fb[2]), lw = Math.min(w * 0.55, 700), ly = y + fs * 1.5 + h + 16;
    let s = pt(x, y + fs, mode === 'height' ? 'Bodenhöhe (mm über dem tiefsten Punkt)' : mode === 'grind' ? 'Abtrag bei ' + abV() + ' mm (mm abzutragen)' : 'Schichtdicke Ausgleichsmasse (mm)', fs * 1.15, {b: 1});
    s += `<svg x="${x}" y="${y + fs * 1.5}" width="${w}" height="${h}" viewBox="${fb.join(' ')}">${inner}</svg>`;
    s += `<defs><linearGradient id="pg${mode}">${(mode === 'grind' ? ['#e8b04b', '#eb4237'] : VIR).map((c, i, A) => `<stop offset="${i / (A.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient></defs><rect x="${x}" y="${ly}" width="${lw}" height="${fs * 0.9}" fill="url(#pg${mode})"/>`;
    for (let i = 0; i <= 5; i++) s += pt(x + lw * i / 5, ly + fs * 2.1, String(Math.round(lo + (hi - lo) * i / 5)), fs * 0.85, {a: 'middle', c: '#333'});
    let kx = x + lw + 30; const key = (col, t, st) => { const r = `<rect x="${kx}" y="${ly}" width="${fs}" height="${fs * 0.9}" fill="${col}"${st ? ' stroke="' + st + '" stroke-width="4"' : ''}/>` + pt(kx + fs * 1.3, ly + fs * 0.8, t, fs * 0.85, {c: '#333'}); kx += fs * 1.5 + t.length * fs * 0.5; return r; };
    s += key('#e9e9e9', 'nicht gemessen');
    if (mode === 'layer') { s += key('#e5674f', 'Abtrag nötig'); s += key('#fff', 'über Max.', '#e8b04b'); }
    if (mode === 'grind') s += key('#cfe8d3', 'bleibt');
    return {s, h: ly + fs * 2.4 - y};
  }
  /* Abtrag-Rechner: a mm an den höchsten Stellen abschleifen → Ziel z + a, dünnere Schicht, weniger Masse */
  function grindPlan(an, a) {
    const p = S.p, ly = an.all.filter(i => i.layer != null && !i.room.exclude);
    if (!ly.length) return null;
    /* Ziel wird um a mm abgesenkt → überall a mm dünner; wo dann weniger als die Mindestschicht bliebe, wird abgetragen */
    const ml = p.mat.minLayer, pts = ly.filter(i => i.layer - a < ml).map(i => ({i, depth: ml + a - i.layer})).sort((x, y) => y.depth - x.depth);
    const maxNow = Math.max(...ly.map(i => i.layer));
    let kg = 0; an.rooms.forEach(o => { if (!o.room.level || o.room.exclude || o.kg == null) return;
      const its = ly.filter(i => i.room === o.room); if (!its.length) return;
      kg += its.reduce((t, i) => t + Math.max(ml, i.layer - a), 0) / its.length * o.area * p.mat.cons; });
    const areaPerPt = pts.reduce((t, o) => { const g = KM.cellOf(p, o.i.pt) / 1000; return t + g * g; }, 0);
    const bags = k => p.mat.bag > 0 ? Math.ceil(k * (1 + (p.mat.reserve || 0) / 100) / p.mat.bag - 1e-9) : 0;
    return {pts, maxNow, maxNew: maxNow - a, kgNow: an.kg, kgNew: kg, bagsNow: bags(an.kg), bagsNew: bags(kg), area: areaPerPt, depth: pts.length ? pts[0].depth : 0, rooms: [...new Set(pts.map(o => o.i.room.code))]};
  }
  const AB = [0, 5, 10, 15, 20, 25, 30];
  const abV = () => S.ab == null ? 3 : S.ab;
  /* Abtrag-Kurve: für mehrere Tiefen auf einen Blick; Empfehlung = größter Abtrag mit höchstens 1 m² Schleiffläche */
  function grindTable(an) {
    const rows = AB.map(a => ({a, g: grindPlan(an, a)})).filter(r => r.g);
    let rec = null; rows.forEach(r => { if (r.a && r.g.pts.length && r.g.area <= 1.0) rec = r.a; });
    return {rows, rec};
  }
  /* Auffällige Werte: weichen deutlich vom Median ihrer Nachbarn im selben Raum ab */
  function outliers(an, lim) {
    const p = S.p, ms = an.all.filter(i => i.d != null && !i.room.exclude && !isDoor(i.pt)); lim = lim || 15;
    const out = [];
    ms.forEach(i => {
      const g = KM.cellOf(p, i.pt) * 1.7;
      const nb = ms.filter(j => j !== i && j.room === i.room && Math.hypot(j.pt.x - i.pt.x, j.pt.y - i.pt.y) <= g).map(j => j.d).sort((a, b) => a - b);
      if (nb.length < 2) return;
      const med = nb.length % 2 ? nb[(nb.length - 1) / 2] : (nb[nb.length / 2 - 1] + nb[nb.length / 2]) / 2;
      const dev = i.d - med; if (Math.abs(dev) >= lim) out.push({i, med, dev});
    });
    return out.sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev));
  }
  function needInfo(an) {
    const p = S.p, ly = an.all.filter(i => i.layer != null); if (!ly.length) return null;
    const mx = ly.reduce((a, b) => b.layer > a.layer ? b : a);
    return {max: mx.layer, at: mx.pt.label, mean: ly.reduce((t, i) => t + Math.max(0, i.layer), 0) / ly.length, ok: mx.layer <= p.mat.maxLayer, cut: ly.filter(i => i.cut).length};
  }
  function needBox(x, y, w, h, an) {
    const p = S.p, n = needInfo(an);
    if (!n) return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="#f3f3f3"/>` + pt(x + 28, y + h / 2 + 10, 'Noch keine auswertbaren Messwerte', 30);
    const col = n.ok ? '#2e8b3e' : '#c0392b', bg = n.ok ? '#e7f5e9' : '#fbe9e6', big = Math.min(h - 150, w * 0.1, 110);
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="${bg}" stroke="${col}" stroke-width="5"/>` +
      pt(x + 28, y + 42, 'Nötige Schichtdicke, um alles auszugleichen', 26, {c: '#333'}) +
      pt(x + 28, y + 42 + big * 1.05, f1(n.max, 0) + ' mm', big, {c: col, b: 1}) +
      pt(x + 28, y + h - 58, `tiefste Stelle ${n.at} · Ø ${f1(n.mean, 0)} mm · dünnste Stelle ${f1(p.mat.minLayer, 0)} mm`, 23, {c: '#333'}) +
      pt(x + 28, y + h - 22, (n.ok ? '✓ passt – Maximalschicht ' : '✕ zu dick – Maximalschicht ') + f1(p.mat.maxLayer, 0) + ' mm' + (n.cut ? ' · ' + n.cut + ' Punkte abtragen' : ''), 23, {c: col, b: 1});
  }
  function statsRow(x, y, w, an, cols) {
    const items = [[an.diff != null ? an.diff + ' mm' : '–', 'Höhenunterschied'], [an.zMode === 'room' ? 'je Raum' : an.z != null ? Math.round(an.z) + ' mm' : '–', 'Zielabstand zur Laserlinie'],
      [Math.round(an.coverage * 100) + ' %', 'gemessen' + (an.coarse ? ' (grobe Übersicht)' : '')], [an.highest ? an.highest.pt.label + ' / ' + an.lowest.pt.label : '–', 'höchster / tiefster Punkt']];
    cols = cols || 4; const cw = w / cols; let s = '';
    items.forEach((it, i) => { const cx = x + (i % cols) * cw, cy = y + Math.floor(i / cols) * 100; s += pt(cx, cy + 44, it[0], 40, {l: 1}) + pt(cx, cy + 78, it[1], 21, {c: '#555'}); });
    return s;
  }
  function roomTable(x, y, w, an, fs) {
    fs = fs || 22; const rh = fs * 1.85;
    const cols = [['Raum', 0.34, 'start'], ['m²', 0.1, 'end'], ['gem.', 0.11, 'end'], ['Δ mm', 0.11, 'end'], ['Ø Schicht', 0.13, 'end'], ['max', 0.09, 'end'], ['kg', 0.12, 'end']];
    let s = '', cx = x; const xs = cols.map(c => { const r = c[2] === 'end' ? cx + c[1] * w - 6 : cx; cx += c[1] * w; return r; });
    cols.forEach((c, i) => s += pt(xs[i], y + fs, c[0], fs * 0.9, {b: 1, a: c[2], c: '#333'}));
    s += `<line x1="${x}" y1="${y + fs * 1.4}" x2="${x + w}" y2="${y + fs * 1.4}" stroke="#111" stroke-width="2"/>`;
    let yy = y + fs * 1.4;
    an.rooms.forEach((o, k) => {
      yy += rh; const r = o.room, off = r.exclude || r.measure === false || !r.level;
      if (k % 2) s += `<rect x="${x}" y="${yy - rh + 6}" width="${w}" height="${rh}" fill="#f4f4f4"/>`;
      const name = r.code + ' ' + (r.name.length > 16 ? r.name.slice(0, 15) + '…' : r.name) + (r.exclude ? ' (ausgeschl.)' : !r.level ? ' (ohne Niv.)' : '');
      const v = [name, f1(o.area, 1), o.measured + '/' + o.n, o.minD != null ? String(o.maxD - o.minD) : '–', o.meanLayer != null ? f1(o.meanLayer, 1) : '–', o.maxLayer != null ? f1(o.maxLayer, 0) : '–', o.kg != null ? f1(o.kg, 0) : '–'];
      v.forEach((t, i) => s += pt(xs[i], yy, t, fs, {a: cols[i][2], c: off ? '#999' : (i === 5 && o.maxLayer > S.p.mat.maxLayer ? '#c0392b' : '#111')}));
    });
    return {s, h: yy - y + 12};
  }
  function matBox(x, y, w, an) {
    const p = S.p, m = p.mat, L = [];
    L.push(['Produkt', m.product || '–']);
    L.push(['Verbrauch', f1(m.cons, 2) + ' kg/m²/mm']);
    L.push(['Masse', f1(an.kg, 0) + ' kg · mit ' + f1(m.reserve, 0) + ' % Reserve ' + f1(an.kgRes, 0) + ' kg']);
    L.push(['Säcke', an.bags + ' × ' + f1(m.bag, 0) + ' kg']);
    L.push(['Preis je Sack', m.price ? f1(m.price, 2) + ' €' : '–']);
    let s = pt(x, y + 30, 'Material & Kosten', 30, {b: 1}), yy = y + 40;
    L.forEach(l => { yy += 38; s += pt(x, yy, l[0], 23, {c: '#555'}) + pt(x + w, yy, l[1], 23, {a: 'end'}); });
    yy += 18; s += `<line x1="${x}" y1="${yy}" x2="${x + w}" y2="${yy}" stroke="#111" stroke-width="2"/>`;
    yy += 50; s += pt(x, yy, 'Kosten gesamt', 28, {b: 1}) + pt(x + w, yy, m.price ? f1(an.cost, 2) + ' €' : '–', 40, {a: 'end', b: 1});
    if (!an.final) { yy += 38; s += pt(x, yy, 'Vorläufig: ' + Math.round(an.coverage * 100) + ' % gemessen' + (an.coarse ? ', grobe Übersicht' : '') + (an.locked.length ? ', Kontrollpunkt fehlt' : ''), 21, {c: '#b36b00'}); }
    return {s, h: yy - y + 10};
  }
  function printSVG(fmt) {
    const p = S.p, an = KM.analyze(p), [W, H] = A4[fmt], M = fmt === 'port' ? 90 : 80;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><style>${PCSS}</style><rect width="${W}" height="${H}" fill="#fff"/>`;
    const sub = new Date().toLocaleString('de-DE', {day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'}) + ' · ' +
      (KM.gridMode(p) === 'room' ? 'Übersicht ca. ' + p.grid.perRoom + ' Punkte/Raum' : KM.gridMode(p) === 'free' ? 'freie Punkte' : 'Raster ' + p.grid.g / 10 + ' cm') +
      ' · ' + an.all.filter(i => i.d != null).length + ' Messwerte · Messwert = Abstand Boden → Laserlinie';
    s += pt(M, M + 38, 'Bodenvermessung – ' + p.name + (p.demo ? ' (DEMO)' : ''), 48, {b: 1}) + pt(M, M + 80, sub, 22, {c: '#555'});
    const top = M + 112;
    if (fmt === 'port') {
      const cw = W - 2 * M;
      s += needBox(M, top, cw, 230, an);
      s += statsRow(M, top + 240, cw, an, 4);
      const hl = heatBlock('layer', M, top + 350, cw * 0.96, an); s += hl.s;
      let y2 = top + 350 + hl.h + 22;
      const lw = cw * 0.56, rx = M + lw + 40, rw = cw - lw - 40;
      const t = roomTable(M, y2, lw, an, 20); s += t.s;
      s += matBox(M, y2 + t.h + 12, lw, an).s;
      s += heatBlock('height', rx, y2, rw, an).s;
    } else {
      const lw = 1360, rx = M + lw + 60, rw = W - M - rx;
      const hl = heatBlock('layer', M, top, lw, an); s += hl.s;
      const y2 = top + hl.h + 24, hw = 600;
      const hh = heatBlock('height', M, y2, hw, an); s += hh.s;
      const mb = matBox(M + hw + 60, y2 + 10, lw - hw - 60, an); s += mb.s;
      s += needBox(rx, top, rw, 230, an);
      s += statsRow(rx, top + 250, rw, an, 2);
      const t = roomTable(rx, top + 470, rw, an, 20); s += t.s;
    }
    s += pt(M, H - 40, 'LaserWerk ' + VER + ' · Ausgleichsmasse: Herstellerangaben zu Mindest-/Maximalschicht, Gefälle, Rand- und Bewegungsfugen beachten.', 19, {c: '#777'});
    return s + '</svg>';
  }
  /* Seite 2: Höchste Punkte & Abtrag */
  function printSVG2(fmt) {
    const p = S.p, an = KM.analyze(p), [W, H] = A4[fmt], M = fmt === 'port' ? 90 : 80, a = abV(), g = grindPlan(an, a);
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><style>${PCSS}</style><rect width="${W}" height="${H}" fill="#fff"/>`;
    s += pt(M, M + 38, 'Höchste Punkte & Abtrag – ' + p.name, 48, {b: 1}) + pt(M, M + 80, 'Was bringt es, die höchsten Stellen um ' + a + ' mm abzuschleifen oder abzufräsen?', 22, {c: '#555'});
    const top = M + 112, port = fmt === 'port', mw = port ? W - 2 * M : 1300;
    const hb = heatBlock('grind', M, top, mw * 0.96, an); s += hb.s;
    let x = port ? M : M + mw + 60, y = port ? top + hb.h + 30 : top, w = port ? W - 2 * M : W - M - x;
    if (g) {
      const it = [[g.pts.length + ' Punkte', 'abzutragen' + (g.rooms.length ? ' (' + g.rooms.join(', ') + ')' : '')], ['≈ ' + f1(g.area, 1) + ' m²', 'Fläche'],
        [f1(g.maxNow, 0) + ' → ' + f1(g.maxNew, 0) + ' mm', 'nötige Schicht'], ['−' + f1(Math.max(0, g.kgNow - g.kgNew), 0) + ' kg', 'Masse' + (p.mat.price && p.mat.bag ? ' · ≈ −' + f1(Math.floor((g.kgNow - g.kgNew) * (1 + p.mat.reserve / 100) / p.mat.bag) * p.mat.price, 0) + ' €' : '')]];
      const cols = 2, cw = w / cols;
      it.forEach((v, i) => { const cx = x + (i % cols) * cw, cy = y + Math.floor(i / cols) * 100; s += pt(cx, cy + 44, v[0], 38, {b: 1, c: i === 2 ? (g.maxNew <= p.mat.maxLayer ? '#2e8b3e' : '#c0392b') : '#111'}) + pt(cx, cy + 76, v[1], 21, {c: '#555'}); });
      y += 250;
    }
    { const t = grindTable(an), cx = [0, 0.2, 0.47, 0.66, 0.86].map(f => x + f * w), hd = ['Ziel tiefer', 'schleifen', 'Fläche', 'max. Schicht', 'Säcke'];
      s += pt(x, y, 'Abtrag-Tiefen im Vergleich', 30, {b: 1}); y += 44;
      hd.forEach((t2, i) => s += pt(cx[i], y, t2, 20, {b: 1, c: '#333'})); y += 10; s += `<line x1="${x}" y1="${y}" x2="${x + w}" y2="${y}" stroke="#111" stroke-width="2"/>`;
      t.rows.forEach((r, k) => { y += 36; if (r.a === a) s += `<rect x="${x}" y="${y - 26}" width="${w}" height="36" fill="#fff3d6"/>`; else if (k % 2) s += `<rect x="${x}" y="${y - 26}" width="${w}" height="36" fill="#f4f4f4"/>`;
        const v = [r.a ? r.a + ' mm' + (t.rec === r.a ? ' ★' : '') : 'heute', r.g.pts.length ? r.g.pts.length + ' P. · bis ' + f1(r.g.depth, 0) + ' mm' : '–', r.g.pts.length ? '≈ ' + f1(r.g.area, 1) + ' m²' : '–', f1(r.g.maxNew, 0) + ' mm', String(r.g.bagsNew)];
        v.forEach((t2, i) => s += pt(cx[i], y, t2, 20, {c: i === 3 && r.g.maxNew > p.mat.maxLayer ? '#c0392b' : '#111'})); });
      y += 30; if (t.rec) { s += pt(x, y, '★ Empfehlung: größter Abtrag mit höchstens 1 m² Schleiffläche', 19, {c: '#555'}); y += 20; } y += 40; }
    s += pt(x, y, 'Die höchsten Punkte', 30, {b: 1}); y += 14;
    const hi = an.all.filter(i => i.d != null && !i.room.exclude).sort((q, r) => q.d - r.d).slice(0, port ? 10 : 8);
    hi.forEach((i, k) => { y += 40; if (k % 2) s += `<rect x="${x}" y="${y - 28}" width="${w}" height="40" fill="#f4f4f4"/>`;
      s += pt(x + 8, y, (k + 1) + '. ' + i.pt.label + ' · ' + i.room.name, 22) + pt(x + w * 0.72, y, i.d - an.minD === 0 ? 'höchster' : '+' + (i.d - an.minD) + ' mm', 22, {a: 'end', c: '#555'}) + pt(x + w - 8, y, i.d + ' mm', 22, {a: 'end', b: 1}); });
    s += pt(M, H - 40, 'LaserWerk ' + VER + ' · Messwert = Abstand Boden → Laserlinie (kleiner = höher). Abtrag nur nach Prüfung von Leitungen und Abdichtung im Boden.', 19, {c: '#777'});
    return s + '</svg>';
  }
  function svgToJpeg(svg, scale) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => { try { const c = document.createElement('canvas'); c.width = Math.round(img.width * (scale || 1)); c.height = Math.round(img.height * (scale || 1));
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
        res({url: c.toDataURL('image/jpeg', 0.9), w: c.width, h: c.height}); } catch (e) { rej(e); } };
      img.onerror = rej;
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
  }
  /* minimales PDF: eine Seite je Bild (A4), JPEG direkt eingebettet */
  function jpegPdf(pages) {
    const enc = s => { const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a; };
    const parts = [], offs = []; let len = 0;
    const add = x => { const a = typeof x === 'string' ? enc(x) : x; parts.push(a); len += a.length; };
    const obj = (n, body) => { offs[n] = len; add(n + ' 0 obj\n'); body(); add('\nendobj\n'); };
    add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const n = pages.length, kids = pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ');
    obj(1, () => add('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => add(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
    pages.forEach((pg, i) => {
      const po = 3 + i * 3, co = po + 1, io = po + 2;
      const bin = atob(pg.url.split(',')[1]), img = enc(bin);
      const cs = `q ${pg.ptW} 0 0 ${pg.ptH} 0 0 cm /Im0 Do Q`;
      obj(po, () => add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pg.ptW} ${pg.ptH}] /Resources << /XObject << /Im0 ${io} 0 R >> >> /Contents ${co} 0 R >>`));
      obj(co, () => { add(`<< /Length ${cs.length} >>\nstream\n`); add(cs); add('\nendstream'); });
      obj(io, () => { add(`<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`); add(img); add('\nendstream'); });
    });
    const xref = len, total = 3 + n * 3;
    let x = `xref\n0 ${total}\n0000000000 65535 f \n`; for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
    add(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const all = new Uint8Array(len); let o = 0; parts.forEach(a => { all.set(a, o); o += a.length; });
    let b = ''; for (let i = 0; i < all.length; i += 0x8000) b += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000));
    return btoa(b);
  }
  async function makePdf(fmt) {
    const pt2 = fmt === 'port' ? [595.28, 841.89] : [841.89, 595.28], pages = [];
    const svgs = [printSVG(fmt)]; if (S.pdfAb !== false && grindPlan(KM.analyze(S.p), abV())) svgs.push(printSVG2(fmt));
    for (const sv of svgs) { const j = await svgToJpeg(sv, 1); pages.push({url: j.url, w: j.w, h: j.h, ptW: pt2[0], ptH: pt2[1]}); }
    return {name: 'laserwerk-' + slug() + '-' + stamp() + '-' + (fmt === 'port' ? 'hochformat' : 'querformat') + '.pdf', mime: 'application/pdf', data: jpegPdf(pages), b64: true};
  }
  async function pdfPreview() {
    const el = $('#pdfPrev'); if (!el) return;
    const fmt = S.pdfFmt || 'land';
    try { const j = await svgToJpeg(printSVG(fmt), 0.42); let im = `<img src="${j.url}" alt="Vorschau Seite 1" class="${fmt}">`;
      if (S.pdfAb !== false && grindPlan(KM.analyze(S.p), abV())) { const j2 = await svgToJpeg(printSVG2(fmt), 0.42); im += `<img src="${j2.url}" alt="Vorschau Seite 2" class="${fmt}">`; }
      if ($('#pdfPrev')) $('#pdfPrev').innerHTML = im; }
    catch (e) { el.textContent = 'Vorschau nicht möglich'; }
  }
  async function pdfOut(how) {
    try {
      toast('PDF wird erstellt …');
      const f = await makePdf(S.pdfFmt || 'land');
      if (!N) { toast(f.name + ' erstellt (' + Math.round(f.data.length * 0.75 / 1024) + ' KB)'); S.lastPdf = f; return; }
      if (how === 'share') { if (!N.shareFiles(f.name, JSON.stringify([f]))) toast('Teilen fehlgeschlagen'); }
      else N.saveDoc(f.name, f.mime, f.data, true);
    } catch (e) { toast('PDF fehlgeschlagen'); }
  }

  function rExp(an) {
    const fmt = S.pdfFmt || 'land';
    let h = sec('PDF zum Ausdrucken', 'A4', `<p class="muted ks">Seite 1: Heatmap Schichtdicke und Bodenhöhe, nötige Schichtdicke (grün/rot), Kennzahlen, Raumtabelle, Material und Kosten. Seite 2 (optional): höchste Punkte und Abtrag – die Abtragtiefe stellst du unter Auswerten ein. Heller Druck-Look, spart Tinte.</p>
      <div class="chips"><button class="chip ${fmt === 'land' ? 'on' : ''}" data-pdf="land">Querformat · empfohlen</button><button class="chip ${fmt === 'port' ? 'on' : ''}" data-pdf="port">Hochformat</button><button class="chip ${S.pdfAb !== false ? 'on' : ''}" data-k="pdfAb">+ Seite Abtrag (${abV()} mm)</button></div>
      <div class="pdfprev" id="pdfPrev"><span class="muted ks">Vorschau wird erstellt …</span></div>
      <div class="big-row"><button class="btn solid" data-k="pdfSave">PDF speichern</button><button class="btn" data-k="pdfShare">Teilen / Drucken</button></div>`);
    h += sec('An ChatGPT oder Claude übergeben', '', `<p class="muted ks">Teilt den Bericht (Methode, Ergebnis, Räume, alle Messwerte), beide Heatmaps als Bild und die CSV in einem Rutsch – z. B. direkt in den Chat.</p><button class="btn solid wide big" data-k="ai">Alles teilen</button><button class="btn wide" data-k="repText">Nur Bericht als Text teilen</button>`);
    h += sec('Einzeln', '', `<div class="rowx"><div class="l">Heatmap Bodenhöhe<small>PNG</small></div><button class="btn" data-x="png-height:share">Teilen</button><button class="btn" data-x="png-height:save">Speichern</button></div>
      <div class="rowx"><div class="l">Heatmap Schichtdicke<small>PNG</small></div><button class="btn" data-x="png-layer:share">Teilen</button><button class="btn" data-x="png-layer:save">Speichern</button></div>
      <div class="rowx"><div class="l">Messwerte<small>CSV mit stabilen IDs, mm</small></div><button class="btn" data-x="csv:share">Teilen</button><button class="btn" data-x="csv:save">Speichern</button></div>
      <div class="rowx"><div class="l">Bericht<small>Markdown</small></div><button class="btn" data-x="md:share">Teilen</button><button class="btn" data-x="md:save">Speichern</button></div>
      <div class="rowx"><div class="l">Sicherung<small>JSON mit Geometrie, Raster, Sessions, Messungen, Verlauf</small></div><button class="btn" data-x="json:share">Teilen</button><button class="btn" data-x="json:save">Speichern</button></div>`);
    h += sec('Importieren', '', `<div class="rowx"><div class="l">Sicherung laden<small>JSON · mit Vorschau, nichts wird still überschrieben</small></div><button class="btn" data-k="impJson">Öffnen</button></div>
      <div class="rowx"><div class="l">Korrekturen aus CSV<small>Rohwerte über ID/Nummer · mit Vorschau</small></div><button class="btn" data-k="impCsv">Öffnen</button></div>`);
    tabEl().innerHTML = h;
    pdfPreview();
  }
  async function makeFile(kind) {
    const p = S.p, base = 'laserwerk-' + slug() + '-' + stamp();
    if (kind === 'csv') return {name: base + '.csv', mime: 'text/csv', data: '﻿' + KM.toCSV(p), b64: false};
    if (kind === 'md') return {name: base + '-bericht.md', mime: 'text/markdown', data: report(), b64: false};
    if (kind === 'json') return {name: base + '.json', mime: 'application/json', data: JSON.stringify(p, null, 1), b64: false};
    const mode = kind.split('-')[1];
    return {name: base + '-heatmap-' + (mode === 'height' ? 'hoehe' : 'schicht') + '.png', mime: 'image/png', data: await svgToPng(heatSVGExport(mode)), b64: true};
  }
  async function exportX(spec) {
    const [kind, how] = spec.split(':');
    try {
      const f = await makeFile(kind);
      if (!N) { toast(f.name + ' erstellt (nur auf dem Handy teil-/speicherbar)'); return; }
      if (how === 'share') { if (!N.shareFiles(f.name, JSON.stringify([f]))) toast('Teilen fehlgeschlagen'); }
      else N.saveDoc(f.name, f.mime, f.data, f.b64);
    } catch (e) { toast('Export fehlgeschlagen'); }
  }
  async function shareAll() {
    try {
      const fs = [await makeFile('md'), await makeFile('png-height'), await makeFile('png-layer'), await makeFile('csv')];
      if (!N) return toast(fs.length + ' Dateien erstellt (nur auf dem Handy teilbar)');
      if (!N.shareFiles('Bodenvermessung ' + S.p.name, JSON.stringify(fs))) toast('Teilen fehlgeschlagen');
    } catch (e) { toast('Export fehlgeschlagen'); }
  }
  window.onDocSaved = ok => toast(ok ? 'Gespeichert' : 'Nicht gespeichert');
  let openKind = null;
  window.onDocOpened = (name, text, err) => {
    if (text == null) { if (err) toast('Öffnen fehlgeschlagen: ' + err); return; }
    if (openKind === 'csv' || /\.csv$/i.test(name)) return csvPreview(text);
    let o; try { o = JSON.parse(text); } catch (e) { return toast('Keine gültige JSON-Datei'); }
    const errs = KM.validateBackup(o);
    if (errs.length) return openSheet('Import nicht möglich', '<p>' + errs.map(esc).join('<br>') + '</p>');
    KM.migrate(o);
    const exists = S.list.find(x => x.id === o.id) || (S.p && S.p.id === o.id);
    openSheet('Sicherung importieren', `<div class="rowx"><div class="l">${esc(o.name)}${o.demo ? ' · DEMO' : ''}<small>Version ${o.v} · ${o.rooms.length} Räume · ${o.points.length} Punkte · ${Object.keys(o.meas).length} Messungen · ${o.sessions.length} Sessions · ${o.hist.length} Änderungen · Stand ${new Date(o.updated).toLocaleString('de-DE')}</small></div></div>
      ${exists ? '<p class="tagw">Ein Projekt mit dieser ID ist schon vorhanden.</p>' : ''}
      <div class="big-row">${exists ? '<button class="btn" id="imRep">Vorhandenes ersetzen</button>' : ''}<button class="btn solid" id="imNew">${exists ? 'Als Kopie anlegen' : 'Importieren'}</button></div>`);
    const fin = rep => { if (!rep && exists) { o.id = KM.uid(); o.name += ' (Kopie)'; } S.p = o; if (!persist()) return toast('Speichern fehlgeschlagen'); LS.set('kmCur', o.id); loadList(); $('#sheet').hidden = true; toast('Importiert'); render(); };
    $('#imNew').onclick = () => fin(false); if ($('#imRep')) $('#imRep').onclick = () => { if (confirm('Vorhandenes Projekt wirklich ersetzen?')) fin(true); };
  };
  function csvPreview(text) {
    const p = S.p, pl = KM.csvPlan(p, KM.parseCSV(text.replace(/^﻿/, '')));
    openSheet('CSV-Korrekturen', `<p>${pl.plan.length} Änderungen${pl.errors.length ? ', ' + pl.errors.length + ' Fehler' : ''}.</p>
      <div class="con">${pl.plan.slice(0, 200).map(c => `<div>${esc(c.pt.label)}: ${c.old != null ? c.old : '–'} → <b>${c.nu}</b></div>`).join('') || '<div>Keine Änderungen</div>'}${pl.errors.map(e => `<div class="tagw">${esc(e)}</div>`).join('')}</div>
      ${pl.plan.length ? '<button class="btn solid wide" id="csvGo">Übernehmen</button>' : ''}`);
    if ($('#csvGo')) $('#csvGo').onclick = () => { pl.plan.forEach(c => KM.setMeasurement(p, c.pt.id, c.nu, 'csv')); if (!persist()) toast('Speichern fehlgeschlagen'); $('#sheet').hidden = true; toast(pl.plan.length + ' Werte übernommen'); render(); };
  }

  /* ---------- Projekte ---------- */
  function projSheet() {
    loadList();
    openSheet('Projekte', S.list.map(x => `<div class="rowx"><div class="l">${esc(x.name)}${x.demo ? ' · DEMO' : ''}<small>${x.m}/${x.n} gemessen · ${new Date(x.updated).toLocaleString('de-DE', {day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit'})}</small></div>${S.p && x.id === S.p.id ? '<span class="tagok" style="font-size:13px">offen</span>' : `<button class="btn" data-po="${x.id}">Öffnen</button>`}</div>`).join('') +
      `<div class="acts" style="margin-top:14px"><button class="chip" data-pa="new">+ Neues Kellerprojekt</button><button class="chip" data-pa="demo">+ Demoprojekt</button><button class="chip" data-pa="ren">Umbenennen</button><button class="chip" data-pa="del">Löschen</button><button class="chip" data-pa="aw">Bildschirm wach: ${S.p.settings.keepAwake ? 'an' : 'aus'}</button><button class="chip" data-pa="vib">Vibration: ${S.p.settings.vibrate ? 'an' : 'aus'}</button><button class="chip" data-pa="stay">Im Raum bleiben: ${stayIn() ? 'an' : 'aus'}</button></div>`);
    $('#sheetBody').onclick = e => {
      const o = e.target.closest('[data-po]'); if (o) { open(o.dataset.po); $('#sheet').hidden = true; S.tab = 'plan'; return render(); }
      const a = e.target.closest('[data-pa]'); if (!a) return;
      const k = a.dataset.pa;
      if (k === 'new' || k === 'demo') { createProject(k === 'demo'); $('#sheet').hidden = true; S.tab = 'plan'; return render(); }
      if (k === 'ren') { const n = prompt('Projektname', S.p.name); if (n && n.trim()) { S.p.name = n.trim(); persist(); } $('#sheet').hidden = true; return render(); }
      if (k === 'del') { const n = prompt('Zum Löschen den Projektnamen eintippen: ' + S.p.name); if (n !== S.p.name) return toast('Nicht gelöscht'); if (N) N.fsDelete(fname(S.p.id)); else localStorage.removeItem('km_' + S.p.id); S.p = null; LS.set('kmCur', null); $('#sheet').hidden = true; return render(); }
      if (k === 'aw') S.p.settings.keepAwake = !S.p.settings.keepAwake;
      if (k === 'vib') S.p.settings.vibrate = !S.p.settings.vibrate;
      if (k === 'pad') S.p.settings.ownPad = !usePad();
      if (k === 'stay') S.p.settings.stayInRoom = !stayIn();
      persist(); projSheet();
    };
  }

  /* ================= Ereignisse ================= */
  function onClick(e) {
    const t = e.target, p = S.p;
    const tb = t.closest('[data-tab]'); if (tb) { S.back = null; S.tab = tb.dataset.tab; S.mode = S.tab === 'plan' ? S.mode : 'view'; return render(); }
    const md = t.closest('[data-mode]'); if (md) { S.mode = md.dataset.mode; S.excA = null; S.moveId = null; return render(); }
    const gr = t.closest('[data-grid]'); if (gr) { p.grid.g = +gr.dataset.grid; p.confirm.grid = false; persist(); return render(); }
    const gm = t.closest('[data-gmode]'); if (gm) { p.grid.mode = gm.dataset.gmode; if (!p.grid.perRoom) p.grid.perRoom = 20; p.confirm.grid = false; persist(); return render(); }
    const pr = t.closest('[data-per]'); if (pr) { p.grid.perRoom = +pr.dataset.per; p.confirm.grid = false; persist(); return render(); }
    const mv = t.closest('[data-mv]'); if (mv) { const [i, d] = mv.dataset.mv.split(':').map(Number); if (KM.moveRoom(p, i, d)) persist(); return render(); }
    const ra = t.closest('[data-ract]'); if (ra) { const r = roomById(ra.dataset.ract); r.measure = r.measure === false; persist(); return render(); }
    const rall = t.closest('[data-rall]'); if (rall) { p.rooms.forEach(r => r.measure = rall.dataset.rall === '1'); persist(); return render(); }
    const rp = t.closest('[data-rpick]'); if (rp) { const r = roomById(rp.dataset.rpick); r.measure = true; const f = KM.firstInRoom(p, r.id); p.pos.room = r.id; p.pos.cur = f && f.status !== 'done' ? f.id : null; S.ret = null; persist(); $('#sheet').hidden = true; S.tab = 'mess'; return render(); }
    const rm = t.closest('[data-room]'); if (rm) return roomSheet(rm.dataset.room);
    const fs = t.closest('[data-fst]'); if (fs) { S.fst = fs.dataset.fst; return render(); }
    const fr = t.closest('[data-froom]'); if (fr) { S.froom = fr.dataset.froom; return render(); }
    const kw = t.closest('.kw[data-pt]'); if (kw) return pointSheet(kw.dataset.pt);
    const go = t.closest('[data-gopt]'); if (go) { S.back = {tab: S.tab, y: $('#v-mess').scrollTop}; goMeasure(go.dataset.gopt, true); return; }
    const hr = t.closest('[data-hroom]'); if (hr) { S.hRoom = hr.dataset.hroom || null; if (S.hRoom && S.hm === 'height') S.hm = 'layer'; const r = S.hRoom && roomById(S.hRoom); S.vb = r ? roomBoxOld(r) : null; const y = $('#v-mess').scrollTop; render(); if (hr.dataset.scroll) { const e = $('#kHeat'); if (e) e.scrollIntoView({block: 'start'}); } else $('#v-mess').scrollTop = y; return; }
    const gd = t.closest('[data-gdoor]'); if (gd) { S.back = {tab: S.tab, y: $('#v-mess').scrollTop}; enterDoors(true); S.p.pos.cur = gd.dataset.gdoor; S.tab = 'mess'; return render(); }
    const zr2 = t.closest('[data-zref]'); if (zr2) { if (zr2.disabled) return; p.mat.zRef = zr2.dataset.zref; persist(); const y = $('#v-mess').scrollTop; render(); $('#v-mess').scrollTop = y; return; }
    const rdo = t.closest('[data-rdoor]'); if (rdo) { p.mat.refDoor = rdo.dataset.rdoor; persist(); const y = $('#v-mess').scrollTop; render(); $('#v-mess').scrollTop = y; return; }
    const zm = t.closest('[data-zm]'); if (zm) { p.mat.zMode = zm.dataset.zm; persist(); const y = $('#v-mess').scrollTop; render(); $('#v-mess').scrollTop = y; return; }
    const zl = t.closest('[data-zlink]'); if (zl) { const r = roomById(zl.dataset.zlink); r.link = !r.link; persist(); const y = $('#v-mess').scrollTop; render(); $('#v-mess').scrollTop = y; return; }
    const tp = t.closest('[data-ptpl]'); if (tp) { const x = TPL[+tp.dataset.ptpl]; Object.assign(p.mat, {product: x.n, cons: x.cons, minLayer: x.minLayer, maxLayer: x.maxLayer, bag: x.bag}); persist(); toast(x.n + ' übernommen'); const y = $('#v-mess').scrollTop; render(); $('#v-mess').scrollTop = y; return; }
    const hm = t.closest('[data-hm]'); if (hm) { S.hm = hm.dataset.hm; render(); if (hm.classList.contains('btn')) { const el = $('#kHeat'); if (el) el.scrollIntoView({block: 'center'}); } return; }
    const ab = t.closest('[data-ab]'); if (ab) { S.ab = +ab.dataset.ab; const y = $('#v-mess').scrollTop; render(); $('#v-mess').scrollTop = y; return; }
    const se = t.closest('[data-ses]'); if (se) { p.curSession = se.dataset.ses; persist(); return render(); }
    const x = t.closest('[data-x]'); if (x) return exportX(x.dataset.x);
    const pf = t.closest('[data-pdf]'); if (pf) { S.pdfFmt = pf.dataset.pdf; return render(); }
    const kp = t.closest('[data-kp]'); if (kp) return padKey(kp.dataset.kp);
    const gor = t.closest('[data-gor]'); if (gor) { const f = p.points.find(x => x.room === gor.dataset.gor && x.status === 'open'); p.pos.room = gor.dataset.gor; p.pos.cur = f ? f.id : null; persist(); return render(); }
    const k = t.closest('[data-k]'); if (!k) return;
    switch (k.dataset.k) {
      case 'newKeller': createProject(false); return render();
      case 'newDemo': createProject(true); return render();
      case 'proj': return projSheet();
      case 'fit': S.vb = null; return render();
      case 'img': p.calib.img = p.calib.img === 'original' ? 'bestaetigt' : 'original'; persist(); return render();
      case 'calib': {
        const mx = num($('#cX').value), my = num($('#cY').value);
        if (!(mx > 1 && my > 1)) return toast('Bitte beide Maße in Metern eingeben');
        if (Object.keys(p.meas).length && !confirm('Es gibt schon Messwerte. Kalibrierung trotzdem ändern? Punkte werden mitverschoben, Werte bleiben.')) return;
        KM.recalibrate(p, Math.round(mx * 1000), Math.round(my * 1000)); p.confirm.calib = true; S.vb = null; persist(); toast('Kalibrierung übernommen'); return render();
      }
      case 'bounds': p.confirm.bounds = true; persist(); return render();
      case 'grid': {
        if ($('#gOx')) { const ox = parseInt($('#gOx').value, 10), oy = parseInt($('#gOy').value, 10); if (isFinite(ox)) p.grid.ox = ox; if (isFinite(oy)) p.grid.oy = oy; }
        if ($('#gPer')) { const n = parseInt($('#gPer').value, 10); if (n >= 1 && n <= 300) p.grid.perRoom = n; }
        const r = KM.generateGrid(p); p.confirm.grid = true;
        if (!persist()) return toast('Speichern fehlgeschlagen');
        toast(r.added + ' neue Punkte' + (r.kept ? ' · ' + r.kept + ' behalten' : '') + (r.removed ? ' · ' + r.removed + ' offene ersetzt' : '')); return render();
      }
      case 'ref': { p.ref.desc = $('#rDesc').value.trim(); const hh = parseInt($('#rH').value, 10); if (hh > 0) p.ref.heightMm = hh; const pl = $('#rPl').value.split(/[^0-9]+/).map(Number).filter(n => n > 0); if (pl.length === 2 && pl[0] < pl[1]) { p.plaus.min = pl[0]; p.plaus.max = pl[1]; } p.confirm.ref = true; persist(); toast('Referenz gespeichert'); return render(); }
      case 'start': S.tab = 'mess'; return render();
      case 'save': return saveCur();
      case 'skip': { const pt = curPoint(); if (!pt) return; KM.setStatus(p, pt.id, 'skip'); const nx = nextIn(pt.id); S.ret = null; setCur(nx, pt); if (!persist()) toast('Speichern fehlgeschlagen'); return render(); }
      case 'last': return lastEdit();
      case 'nope': {
        const pt = curPoint(); if (!pt) return;
        KM.setStatus(p, pt.id, 'excl'); pt.note = 'nicht messbar';
        const nx = S.ret ? ptById(S.ret) : nextIn(pt.id); S.ret = null; setCur(nx, pt);
        if (!persist()) toast('Speichern fehlgeschlagen'); ;
        return render();
      }
      case 'moveLaser': { const cs = KM.session(p, p.curSession); if (cs && !cs.verified) return verifySheet(); return moveWizard(0); }
      case 'redoExcl': { p.points.forEach(x => { if (x.room === p.pos.room && x.status === 'excl') reactivate(x.id); }); p.pos.cur = null; persist(); return render(); }
      case 'more': return moreSheet();
      case 'rot': p.settings.rot = (Math.round(rotA() / 90) * 90 + 90) % 360; S.mvb = null; persist(); return render();
      case 'selMode': { S.selM = new Set(); const c = p.pos.cur && ptById(p.pos.cur); if (c && k.closest('#sheetBody') && c.status !== 'excl' && p.meas[c.id]) S.selM.add(c.id); S.overview = false; return render(); }
      case 'selCancel': S.selM = null; return render();
      case 'selEx': case 'selIn': {
        const ids = [...(S.selM || [])]; let n = 0;
        ids.forEach(id => { const pt = ptById(id); if (!pt) return;
          if (k.dataset.k === 'selEx' && pt.status !== 'excl') { KM.setStatus(p, id, 'excl'); n++; }
          if (k.dataset.k === 'selIn' && pt.status === 'excl') { reactivate(id); n++; } });
        S.selM = null; if (!persist()) toast('Speichern fehlgeschlagen'); else toast(n + (k.dataset.k === 'selEx' ? ' Punkte ausgeschlossen – Werte bleiben gespeichert' : ' Punkte wieder aufgenommen'));
        return render();
      }
      case 'exArea': S.exM = true; S.exA = null; S.overview = false; return render();
      case 'exCancel': S.exM = false; S.exA = null; return render();
      case 'exRoom': { const r = roomById(p.pos.room); if (r) { r.exclude = !r.exclude; persist(); toast(r.name + (r.exclude ? ' zählt nicht mehr mit' : ' zählt wieder mit')); } return render(); }
      case 'ovw': S.overview = !S.overview; if (!S.overview) S.mvb = null; return render();
      case 'addMode': S.addMode = !addMode(); return render();
      case 'doorMode': enterDoors(!S.door); S.tab = 'mess'; return render();
      case 'toDoorAusw': S.door = false; S.tab = 'ausw'; render(); { const e = $('#kDoors'); if (e) e.scrollIntoView({block: 'start'}); } return;
      case 'goDoors': enterDoors(true); S.tab = 'mess'; return render();
      case 'auto': p.settings.auto = !autoNext(); persist(); return render();
      case 'clearVal': { const pt = curPoint(); if (pt && p.meas[pt.id]) { KM.clearMeasurement(p, pt.id); if (!persist()) toast('Speichern fehlgeschlagen'); } return render(); }
      case 'reopenPt': { const pt = curPoint(); if (pt) { reactivate(pt.id); persist(); } return render(); }
      case 'delPt': { const pt = curPoint(); if (pt && isDoor(pt) && p.meas[pt.id] && !confirm('Tür ' + pt.label + ' mit Messwert entfernen?')) return; if (pt && isDoor(pt)) delete p.meas[pt.id]; if (pt && pt.kind !== 'grid' && !p.meas[pt.id]) { p.points = p.points.filter(x => x !== pt); p.pos.cur = null; KM.orderPoints(p); persist(); } return render(); }
      case 'details': { const pt = curPoint(); if (pt) pointSheet(pt.id); return; }
      case 'redoSkip': { p.points.forEach(x => { if (x.room === p.pos.room && x.status === 'skip') KM.setStatus(p, x.id, 'open'); }); p.pos.cur = null; persist(); return render(); }
      case 'roomPick': {
        let no = 0;
        openSheet('Raum wählen', p.roomOrder.map(id => { const r = roomById(id), on = r.measure !== false, pts = p.points.filter(x => x.room === id && x.status !== 'excl'), d = pts.filter(x => x.status === 'done').length;
          return `<div class="rowx${on ? '' : ' off'}"><span class="knum${on ? ' on' : ''}">${on ? ++no : '–'}</span><div class="l">${esc(r.name)}<small>${d}/${pts.length} gemessen${on ? '' : ' · nicht ausgewählt'}</small></div><button class="btn${on ? ' solid' : ''}" data-rpick="${id}">${on ? 'Hier messen' : 'Auswählen & messen'}</button></div>`; }).join('') + '<button class="btn wide" data-k="moveLaser">Laser in einen anderen Raum versetzen …</button><p class="muted ks">Reihenfolge und Auswahl änderst du unter Plan → 4 · Räume & Reihenfolge.</p>');
        $('#sheetBody').onclick = onClick;
        return;
      }
      case 'roomDone': {
        const pt = curPoint(); if (!pt) return; const r = roomById(pt.room);
        const open = p.points.filter(x => x.room === r.id && x.status === 'open').length;
        if (open > 1 && !confirm(r.name + ' beenden? ' + open + ' offene Punkte werden ausgelassen – du kannst sie unter „Werte“ später wieder öffnen.')) return;
        KM.finishRoom(p, r.id);
        S.ret = null; p.pos.cur = null; p.pos.room = r.id;
        if (!persist()) toast('Speichern fehlgeschlagen');
        return render();
      }
      case 'undo': return doUndo();
      case 'tiltOk': S.tiltBase = tilt ? [tilt.x, tilt.y] : null; return render();
      case 'verify': return verifySheet();
      case 'newSes': { const n = prompt('Name der neuen Session', 'Laser ' + (p.sessions.length + 1)); if (!n) return; KM.newSession(p, n); persist(); S.tiltBase = null; verifySheet(); return render(); }
      case 'est': {
        S.est = !S.est;
        if (S.est) { const an2 = KM.analyze(p), n = heatValues(an2).filter(h => h.est).length, gaps = an2.all.filter(i => i.d == null).length;
          toast(n ? n + ' Felder geschätzt (schraffiert)' : gaps ? 'Zu wenig Messwerte: je Raum mindestens 2 nötig' : 'Keine Lücken – alle Punkte sind gemessen'); }
        return render();
      }
      case 'openPt': return pointSheet(k.dataset.id);
      case 'backAusw': { const b = S.back; S.back = null; S.door = false; S.mvb = null; S.tab = b ? b.tab : 'ausw'; render(); if (b) $('#v-mess').scrollTop = b.y; return; }
      case 'pdfAb': S.pdfAb = S.pdfAb === false; return render();
      case 'ai': return shareAll();
      case 'pdfSave': return pdfOut('save');
      case 'pdfShare': return pdfOut('share');
      case 'toPdf': S.tab = 'exp'; return render();
      case 'repText': return N ? N.share('Bodenvermessung ' + p.name, report()) : toast('Teilen geht nur auf dem Handy');
      case 'impJson': openKind = 'json'; return N ? N.openDoc('application/json') : toast('Nur auf dem Handy');
      case 'impCsv': openKind = 'csv'; return N ? N.openDoc('*/*') : toast('Nur auf dem Handy');
    }
  }
  function onChange(e) {
    if (e.target.dataset && e.target.dataset.area && S.p) { const r = roomById(e.target.dataset.area), v = num(e.target.value);
      if (r && v != null && v > 0) { r.area = Math.round(v * 100) / 100; if (!persist()) toast('Speichern fehlgeschlagen'); else toast(r.code + ': ' + f1(r.area, 2) + ' m² gespeichert'); }
      const y = $('#v-mess').scrollTop; render(); $('#v-mess').scrollTop = y; return; }
    const t = e.target, k = t.dataset && t.dataset.mat; if (!k || !S.p) return;
    if (k === 'product') S.p.mat.product = t.value.trim();
    else if (k === 'manualZ') { const v = t.value.trim(); S.p.mat.manualZ = v === '' ? null : parseInt(v, 10); }
    else { const v = num(t.value); if (v != null && v >= 0) S.p.mat[k] = v; }
    if (!persist()) toast('Speichern fehlgeschlagen'); render();
  }
  function init() {
    const root = $('#messBody'); if (!root) return;
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    /* auch Hardware-/Bluetooth-Tastaturen tippen in die eigene Tastatur */
    document.addEventListener('keydown', e => {
      if (!S.p || !usePad() || S.tab !== 'mess' || typeof view === 'undefined' || view !== 'mess') return;
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName) && e.target.id !== 'mIn') return;
      if (!$('#sheet').hidden) return;
      if (/^\d$/.test(e.key)) { padKey(e.key); e.preventDefault(); }
      else if (e.key === 'Backspace') { padKey('del'); e.preventDefault(); }
      else if (e.key === 'Enter') { padKey('ok'); e.preventDefault(); }
    });
    new MutationObserver(() => padLayout()).observe(document.getElementById('v-mess'), {attributes: true, attributeFilter: ['class']});
  }
  /* Laser-Meldungen live in den Messmodus durchreichen */
  let lt = 0;
  function onLaser() { if (typeof view === 'undefined' || view !== 'mess' || S.tab !== 'mess') return; if (Date.now() - lt < 900) return; lt = Date.now(); const el = $('#mLas'); if (el) { const h = laserWarn(); if (el.innerHTML !== h) el.innerHTML = h; } }
  return {init, render, onLaser, report, makeFile, makePdf, printSVG, state: S};
})();
