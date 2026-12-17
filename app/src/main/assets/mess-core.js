/* KellerMess-Kern für LaserWerk – reine Logik ohne Oberfläche (in Node testbar).
   Einheiten: Koordinaten und Abstände in mm, Flächen in m². */
'use strict';
(function (root) {
  const FORMAT = 'laserwerk-kellermess', VERSION = 1;
  const uid = () => 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* ---------- Geometrie ---------- */
  function pip(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > p[1]) !== (yj > p[1])) && (p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function distSeg(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  const distPoly = (p, poly) => Math.min(...poly.map((a, i) => distSeg(p, a, poly[(i + 1) % poly.length])));
  function polyArea(poly) { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; }
  const bbox = polys => { const xs = [], ys = []; polys.forEach(p => p.forEach(q => { xs.push(q[0]); ys.push(q[1]); })); return {x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys)}; };
  const inRoom = (p, r) => r.zones.some(z => pip(p, z.poly)) && !(r.excl || []).some(e => pip(p, e.poly));
  const roomOf = (proj, p) => proj.rooms.find(r => inRoom(p, r));
  const zoneArea = r => r.zones.reduce((s, z) => s + polyArea(z.poly), 0) / 1e6 - (r.excl || []).reduce((s, e) => s + polyArea(e.poly), 0) / 1e6;

  /* ---------- Vorlage: Keller nach bestätigtem Grundriss ---------- */
  /* Bildkoordinaten (Pixel des bestätigten Grundrisses, 1319 × 817). Umrechnung über Kalibrierung. */
  const TEMPLATE = {
    calib: {px: [52, 24, 1228, 680], m: [16460, 9080]},
    rooms: [
      {code: 'FT', name: 'Flur/Treppe/Zwischenfläche', area: 41.68, zones: [
        {n: 'Treppenaufgang', px: [[414, 384], [722, 384], [722, 676], [414, 676]]},
        {n: 'Zwischenfläche unten', px: [[331, 384], [414, 384], [414, 676], [331, 676]]},
        {n: 'Zwischenfläche oben', px: [[346, 270], [414, 270], [414, 384], [346, 384]]},
        {n: 'Flur', px: [[414, 274], [1224, 274], [1224, 376], [414, 376]]}]},
      {code: 'WA', name: 'Waschküche', area: 15.53, zones: [{n: 'Waschküche', px: [[57, 384], [325, 384], [325, 676], [57, 676]]}]},
      {code: 'K1', name: 'Kinderzimmer 1', area: 19.28, zones: [{n: 'Kinderzimmer 1', px: [[57, 28], [338, 28], [338, 376], [57, 376]]}]},
      {code: 'KU', name: 'Küche', area: 3.03, zones: [{n: 'Küche', px: [[346, 28], [410, 28], [410, 266], [346, 266]]}]},
      {code: 'VO', name: 'Vorratsraum', area: 8.62, zones: [{n: 'Vorratsraum', px: [[418, 28], [603, 28], [603, 266], [418, 266]]}]},
      {code: 'K2', name: 'Kinderzimmer 2', area: 28.80, zones: [{n: 'Kinderzimmer 2', px: [[611, 28], [1224, 28], [1224, 266], [611, 266]]}]},
      {code: 'WC', name: 'Toilette', area: 4.69, zones: [{n: 'Toilette', px: [[1032, 384], [1224, 384], [1224, 508], [1032, 508]]}]},
      {code: 'HE', name: 'Heizraum', area: 16.77, zones: [{n: 'Heizraum', px: [[730, 384], [1024, 384], [1024, 676], [730, 676]]}]}
    ],
    walls: [{n: 'Bestehende Wand Flur/Treppe', px: [[414, 376], [726, 384]]}]
  };
  function pxToMm(c, q) { const [px0, py0, px1, py1] = c.px; return [Math.round((q[0] - px0) * c.m[0] / (px1 - px0)), Math.round((q[1] - py0) * c.m[1] / (py1 - py0))]; }
  function newProject(name, demo) {
    const c = TEMPLATE.calib;
    const p = {
      format: FORMAT, v: VERSION, id: uid(), name: name || 'Keller', demo: !!demo, created: Date.now(), updated: Date.now(),
      calib: {px: c.px.slice(), m: c.m.slice(), img: 'bestaetigt'},
      confirm: {calib: false, bounds: false, grid: false, ref: false},
      ref: {desc: '', heightMm: 1000},
      grid: {g: 500, ox: 250, oy: 250},
      plaus: {min: 100, max: 3000, warn: 30},
      mat: {product: '', minLayer: 3, maxLayer: 30, cons: 1.6, bag: 25, price: 0, reserve: 10, manualZ: null},
      settings: {keepAwake: true, vibrate: true},
      rooms: TEMPLATE.rooms.map(r => ({id: uid(), code: r.code, name: r.name, area: r.area, finish: 0, level: true,
        zones: r.zones.map(z => ({n: z.n, poly: z.px.map(q => pxToMm(c, q))})), excl: []})),
      walls: TEMPLATE.walls.map(w => ({n: w.n, line: w.px.map(q => pxToMm(c, q))})),
      roomOrder: [], points: [], sessions: [{id: uid(), name: 'Referenz', offset: 0, verified: true, ref: true, created: Date.now(), notes: ''}],
      meas: {}, hist: [], pos: {cur: null}
    };
    p.roomOrder = p.rooms.map(r => r.id);
    p.curSession = p.sessions[0].id;
    return p;
  }
  /* Kalibrierung ändern: Geometrie und Punkte proportional mitskalieren */
  function recalibrate(p, mx, my) {
    const fx = mx / p.calib.m[0], fy = my / p.calib.m[1];
    if (!(fx > 0 && fy > 0)) return false;
    const s = q => [Math.round(q[0] * fx), Math.round(q[1] * fy)];
    p.rooms.forEach(r => { r.zones.forEach(z => z.poly = z.poly.map(s)); (r.excl || []).forEach(e => e.poly = e.poly.map(s)); });
    p.walls.forEach(w => w.line = w.line.map(s));
    p.points.forEach(pt => { pt.x = Math.round(pt.x * fx); pt.y = Math.round(pt.y * fy); });
    p.calib.m = [mx, my];
    return true;
  }
  const mmPerPx = p => [p.calib.m[0] / (p.calib.px[2] - p.calib.px[0]), p.calib.m[1] / (p.calib.px[3] - p.calib.px[1])];

  /* ---------- Raster & Reihenfolge ---------- */
  const INSET = 60; // mm Mindestabstand zur Zonen-/Wandkante
  const MIN_CELL = 250;
  /* Rasterart: „raster“ = fester Abstand für alle Räume, „room“ = etwa N Punkte je Raum */
  const gridMode = p => (p.grid && p.grid.mode) || 'raster';
  function latticeIn(p, r, g, centred) {
    const out = [];
    r.zones.forEach((z, zi) => {
      const b = bbox([z.poly]);
      /* zentriert: Gitter je Teilfläche mittig ausrichten, sonst am Gebäude-Ursprung */
      const ox = centred ? b.x0 + (((b.x1 - b.x0) % g) + g) / 2 % g : p.grid.ox;
      const oy = centred ? b.y0 + (((b.y1 - b.y0) % g) + g) / 2 % g : p.grid.oy;
      const i0 = Math.ceil((b.x0 - ox) / g), i1 = Math.floor((b.x1 - ox) / g);
      const j0 = Math.ceil((b.y0 - oy) / g), j1 = Math.floor((b.y1 - oy) / g);
      let n = 0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const q = [Math.round(ox + i * g), Math.round(oy + j * g)];
        if (!pip(q, z.poly) || distPoly(q, z.poly) < INSET) continue;
        if ((r.excl || []).some(e => pip(q, e.poly) || distPoly(q, e.poly) < INSET / 2)) continue;
        if (r.zones.some((z2, k) => k < zi && pip(q, z2.poly))) continue;
        out.push({x: q[0], y: q[1], zone: zi}); n++;
      }
      /* jede Teilfläche bekommt mindestens einen Punkt */
      if (!n && centred) {
        const c = [Math.round((b.x0 + b.x1) / 2), Math.round((b.y0 + b.y1) / 2)];
        if (pip(c, z.poly) && !(r.excl || []).some(e => pip(c, e.poly))) out.push({x: c[0], y: c[1], zone: zi});
      }
    });
    return out;
  }
  /* Abstand für einen Raum: im Modus „room“ so gewählt, dass möglichst genau N Punkte entstehen */
  function roomSpacing(p, r) {
    if (gridMode(p) !== 'room') return p.grid.g;
    const N = Math.max(1, Math.round(p.grid.perRoom || 20));
    const area = Math.max(0.1, zoneArea(r)) * 1e6;
    let best = null;
    for (let g = Math.max(MIN_CELL, Math.sqrt(area / N) * 1.8); g >= MIN_CELL; g *= 0.985) {
      const n = latticeIn(p, r, Math.round(g), true).length;
      const d = n < N ? (N - n) * 1.6 : n - N;
      if (!best || d < best.d) best = {g: Math.round(g), d, n};
      if (n > N * 2.5) break;
    }
    return best ? best.g : p.grid.g;
  }
  function gridCandidates(p, r) {
    if (gridMode(p) === 'free') return [];
    const g = roomSpacing(p, r);
    return latticeIn(p, r, g, gridMode(p) === 'room').map(c => Object.assign(c, {cell: g}));
  }
  const cellOf = (p, pt) => pt.cell || p.grid.g;
  function nextLabel(p, r) {
    let n = 0; p.points.forEach(pt => { if (pt.room === r.id) { const m = /-(\d+)$/.exec(pt.label); if (m) n = Math.max(n, +m[1]); } });
    return r.code + '-' + String(n + 1).padStart(3, '0');
  }
  /* Raster (neu) erzeugen: gemessene, übersprungene, ausgeschlossene und manuelle Punkte bleiben erhalten */
  function generateGrid(p) {
    const keep = p.points.filter(pt => pt.kind !== 'grid' || p.meas[pt.id] || pt.status !== 'open' || pt.touched);
    const removed = p.points.length - keep.length;
    p.points = keep;
    let added = 0;
    const ordered = p.roomOrder.map(id => p.rooms.find(r => r.id === id)).filter(Boolean);
    ordered.forEach(r => {
      const cand = gridCandidates(p, r);
      cand.forEach(c => {
        if (p.points.some(pt => pt.room === r.id && Math.hypot(pt.x - c.x, pt.y - c.y) < Math.min(c.cell, cellOf(p, pt)) * 0.4)) return;
        p.points.push({id: uid(), label: '', room: r.id, x: c.x, y: c.y, seq: 0, status: 'open', kind: 'grid', cell: c.cell});
        added++;
      });
    });
    orderPoints(p, true);
    return {added, removed, kept: keep.length};
  }
  /* Schlangenlinie je Zone; Zonen in fester Reihenfolge, Startecke so, dass der Weg nicht springt */
  function serpentine(pts, g, from, toward) {
    if (!pts.length) return {list: [], end: from};
    const rows = {};
    pts.forEach(pt => { const k = Math.round(pt.y / (g / 2)); (rows[k] = rows[k] || []).push(pt); });
    const keys = Object.keys(rows).map(Number).sort((a, b) => a - b);
    const build = (topFirst, leftFirst) => {
      const ks = topFirst ? keys : keys.slice().reverse(); const list = [];
      ks.forEach((k, i) => { const row = rows[k].slice().sort((a, b) => a.x - b.x); if ((i % 2 === 0) !== leftFirst) row.reverse(); list.push(...row); });
      return list;
    };
    let best = null;
    for (const t of [true, false]) for (const l of [true, false]) {
      const list = build(t, l), s = list[0], e = list[list.length - 1];
      const cost = (from ? Math.hypot(s.x - from[0], s.y - from[1]) : 0) + (toward ? 0.6 * Math.hypot(e.x - toward[0], e.y - toward[1]) : 0);
      if (!best || cost < best.cost - 1) best = {cost, list};
    }
    const e = best.list[best.list.length - 1];
    return {list: best.list, end: [e.x, e.y]};
  }
  const zoneCenter = z => { const b = bbox([z.poly]); return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; };
  function orderPoints(p, relabel) {
    let seq = 0, from = null;
    p.roomOrder.forEach(id => {
      const r = p.rooms.find(x => x.id === id); if (!r) return;
      const pts = p.points.filter(pt => pt.room === r.id);
      const zoneOf = pt => { const i = r.zones.findIndex(z => pip([pt.x, pt.y], z.poly)); return i < 0 ? r.zones.length : i; };
      const groups = r.zones.map(() => []).concat([[]]);
      const rg = pts.length ? Math.min(...pts.map(pt => cellOf(p, pt))) : p.grid.g;
      pts.forEach(pt => groups[zoneOf(pt)].push(pt));
      let n = 0;
      groups.forEach((gp, zi) => {
        const nextZ = r.zones[zi + 1] ? zoneCenter(r.zones[zi + 1]) : null;
        const s = serpentine(gp, rg, from, nextZ);
        s.list.forEach(pt => { pt.seq = ++seq; n++; if (relabel && !pt.label) pt.label = ''; });
        if (s.list.length) from = s.end;
      });
    });
    /* fehlende Nummern vergeben – bestehende Nummern bleiben stabil */
    const bySeq = p.points.slice().sort((a, b) => a.seq - b.seq);
    bySeq.forEach(pt => { if (!pt.label) { const r = p.rooms.find(x => x.id === pt.room); pt.label = nextLabel(p, r); } });
    p.points.sort((a, b) => a.seq - b.seq);
  }
  function addPoint(p, x, y, kind, note) {
    const r = roomOf(p, [x, y]); if (!r) return null;
    const near = p.points.filter(q => q.room === r.id).map(q => cellOf(p, q));
    const pt = {id: uid(), label: nextLabel(p, r), room: r.id, x: Math.round(x), y: Math.round(y), seq: 0, status: 'open', kind: kind || 'extra', note: note || '', cell: near.length ? Math.min(...near) : p.grid.g};
    p.points.push(pt); orderPoints(p); return pt;
  }

  /* ---------- Türdurchgänge ---------- */
  /* Abstand Punkt → Raum (0, wenn innen) */
  function distRoom(r, q) {
    if (inRoom(q, r)) return 0;
    let best = Infinity;
    r.zones.forEach(z => z.poly.forEach((a, i) => { const b = z.poly[(i + 1) % z.poly.length], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy)); }));
    return best;
  }
  /* Tür = Messpunkt im Durchgang zwischen zwei Räumen (kind 'door', room + room2) */
  function doorRooms(p, x, y) {
    return p.rooms.map(r => ({r, d: distRoom(r, [x, y])})).filter(o => o.d <= 900).sort((a, b) => a.d - b.d).map(o => o.r);
  }
  function addDoor(p, x, y) {
    const rs = doorRooms(p, x, y); if (!rs.length) return null;
    let n = 0; p.points.forEach(pt => { const m = pt.kind === 'door' && /^T(\d+)$/.exec(pt.label); if (m) n = Math.max(n, +m[1]); });
    const pt = {id: uid(), label: 'T' + (n + 1), room: rs[0].id, room2: rs[1] ? rs[1].id : null, x: Math.round(x), y: Math.round(y), seq: 0, status: 'open', kind: 'door', note: '', cell: 400};
    p.points.push(pt); orderPoints(p); return pt;
  }
  const isDoor = pt => pt && pt.kind === 'door';

  /* ---------- Messen ---------- */
  function parseInput(v, plaus) {
    const s = String(v == null ? '' : v).trim();
    if (s === '') return {empty: true};
    if (!/^\d+$/.test(s)) return {err: 'Bitte ganze Millimeter eingeben (nur Ziffern, z. B. 1012).'};
    const n = parseInt(s, 10);
    if (!isFinite(n) || n <= 0) return {err: 'Der Wert muss größer als 0 sein.'};
    if (plaus && (n < plaus.min || n > plaus.max)) return {err: 'Außerhalb des Plausibilitätsbereichs ' + plaus.min + '–' + plaus.max + ' mm. Bitte prüfen.'};
    return {v: n};
  }
  const session = (p, id) => p.sessions.find(s => s.id === id);
  /* normalisierter Abstand: d_norm = d_roh + Offset der Session (nur bei geprüfter Session) */
  function norm(p, pid) {
    const m = p.meas[pid]; if (!m) return null;
    const s = session(p, m.ses); if (!s || !s.verified) return null;
    return m.raw + (s.offset || 0);
  }
  function neighborWarn(p, pt, v) {
    const near = p.points.filter(q => q !== pt && q.room === pt.room && Math.hypot(q.x - pt.x, q.y - pt.y) <= cellOf(p, pt) * 1.5).map(q => norm(p, q.id)).filter(x => x != null);
    if (!near.length) return null;
    const s = session(p, p.curSession), nv = v + (s && s.verified ? s.offset : 0);
    const avg = near.reduce((a, b) => a + b, 0) / near.length;
    if (Math.abs(nv - avg) > p.plaus.warn) return {avg: Math.round(avg), diff: Math.round(nv - avg)};
    return null;
  }
  function setMeasurement(p, pid, raw, act) {
    const pt = p.points.find(x => x.id === pid); if (!pt) return false;
    const old = p.meas[pid] ? p.meas[pid].raw : null, oldSt = pt.status;
    const now = Date.now();
    p.meas[pid] = {raw, ses: p.curSession, at: p.meas[pid] && old === raw ? p.meas[pid].at : (p.meas[pid] ? p.meas[pid].at : now), upd: now};
    if (old != null) p.meas[pid].prevSes = p.meas[pid].prevSes || null;
    pt.status = 'done';
    p.hist.push({id: uid(), pt: pid, label: pt.label, old, new: raw, oldSt, t: now, act: act || (old == null ? 'messen' : 'ändern')});
    return true;
  }
  function clearMeasurement(p, pid) {
    const pt = p.points.find(x => x.id === pid); if (!pt || !p.meas[pid]) return false;
    p.hist.push({id: uid(), pt: pid, label: pt.label, old: p.meas[pid].raw, oldSes: p.meas[pid].ses, new: null, oldSt: pt.status, t: Date.now(), act: 'löschen'});
    delete p.meas[pid]; pt.status = 'open'; return true;
  }
  function setStatus(p, pid, st) {
    const pt = p.points.find(x => x.id === pid); if (!pt) return false;
    p.hist.push({id: uid(), pt: pid, label: pt.label, old: p.meas[pid] ? p.meas[pid].raw : null, new: p.meas[pid] ? p.meas[pid].raw : null, oldSt: pt.status, newSt: st, t: Date.now(), act: 'status'});
    pt.status = st; pt.touched = true; if (st !== 'skip') delete pt.rest; return true;
  }
  function undo(p) {
    const h = p.hist.pop(); if (!h) return null;
    const pt = p.points.find(x => x.id === h.pt); if (!pt) return h;
    if (h.act === 'status') { pt.status = h.oldSt; if (h.oldSt !== 'skip') delete pt.rest; }
    else if (h.old == null) { delete p.meas[h.pt]; pt.status = h.oldSt === 'done' ? 'open' : (h.oldSt || 'open'); }
    else { p.meas[h.pt] = Object.assign({}, p.meas[h.pt] || {}, {raw: h.old, ses: h.oldSes || (p.meas[h.pt] && p.meas[h.pt].ses) || p.curSession, upd: Date.now()}); pt.status = 'done'; }
    return h;
  }
  /* Raum beenden: restliche offene Punkte des Raums überspringen */
  function finishRoom(p, roomId) {
    let n = 0;
    p.points.forEach(pt => { if (pt.room === roomId && pt.status === 'open') { setStatus(p, pt.id, 'skip'); pt.rest = true; n++; } });
    return n;
  }
  /* nächster offener Punkt nach der aktuellen Position (übersprungene erst am Ende) */
  /* Räume, die gemessen werden sollen (abwählbar) */
  const roomActive = (p, id) => { const r = p.rooms.find(x => x.id === id); return !r || r.measure !== false; };
  function nextOpen(p, afterId) {
    const all = p.points;
    const i = afterId ? all.findIndex(x => x.id === afterId) : -1;
    const rot = all.slice(i + 1).concat(all.slice(0, i + 1)).filter(x => x.status !== 'excl' && x.kind !== 'door' && roomActive(p, x.room));
    return rot.find(x => x.status === 'open') || rot.find(x => x.status === 'skip' && !x.rest) || null;
  }
  /* erster offener Punkt eines Raums (beim Raumwechsel) */
  function firstInRoom(p, roomId) {
    const pts = p.points.filter(x => x.room === roomId && x.status !== 'excl');
    return pts.find(x => x.status === 'open') || pts.find(x => x.status === 'skip') || pts[0] || null;
  }
  /* Reihenfolge der Räume ändern (dir −1 = nach oben, +1 = nach unten) */
  function moveRoom(p, idx, dir) {
    const j = idx + dir, o = p.roomOrder;
    if (j < 0 || j >= o.length) return false;
    [o[idx], o[j]] = [o[j], o[idx]]; orderPoints(p); return true;
  }
  /* neue Laser-Session mit Kontrollpunkt: Offset = d_ref_kontroll − d_session_kontroll */
  function newSession(p, name) {
    const s = {id: uid(), name: name || 'Session ' + (p.sessions.length + 1), offset: 0, verified: false, ref: false, created: Date.now(), notes: '', ctrl: null};
    p.sessions.push(s); p.curSession = s.id; return s;
  }
  function verifySession(p, sid, ctrlPid, sessionValue) {
    const s = session(p, sid); const ref = norm(p, ctrlPid);
    if (!s || ref == null || !(sessionValue > 0)) return null;
    if (p.meas[ctrlPid] && p.meas[ctrlPid].ses === sid) return null;
    s.offset = ref - sessionValue; s.verified = true; s.ctrl = {pt: ctrlPid, ref, ses: sessionValue, t: Date.now()};
    return s.offset;
  }

  /* ---------- Auswertung ---------- */
  function analyze(p) {
    const res = {rooms: [], all: [], locked: [], warn: []};
    const unver = p.sessions.filter(s => !s.verified && Object.values(p.meas).some(m => m.ses === s.id));
    if (unver.length) res.locked = unver.map(s => s.name);
    const lvRooms = new Set(p.rooms.filter(r => r.level).map(r => r.id));
    const vals = [];
    p.points.forEach(pt => {
      const r = p.rooms.find(x => x.id === pt.room); if (!r) return;
      const d = pt.status === 'excl' || r.exclude ? null : norm(p, pt.id);
      const item = {pt, room: r, d, adj: d == null ? null : d - (r.finish || 0)};
      res.all.push(item);
      if (d != null && lvRooms.has(r.id)) vals.push(item);
    });
    const allD = res.all.filter(i => i.d != null);
    if (allD.length) {
      res.minD = Math.min(...allD.map(i => i.d)); res.maxD = Math.max(...allD.map(i => i.d)); res.diff = res.maxD - res.minD;
      res.highest = allD.find(i => i.d === res.minD); res.lowest = allD.find(i => i.d === res.maxD);
    }
    /* Zielabstand: z = min(d_norm − Aufbau) − Mindestschicht, oder manuell.
       zMode 'room': jeder Raum bekommt seine eigene Höhe; Räume mit link (schwellenlos verbunden) teilen sich eine gemeinsame. */
    const manual = p.mat.manualZ != null && p.mat.manualZ !== '';
    res.zMode = p.mat.zMode === 'room' ? 'room' : 'common';
    res.zRooms = {};
    /* Türen: gemessene Durchgänge; Zielhöhe optional daran ausrichten */
    res.doors = res.all.filter(i => isDoor(i.pt) && i.pt.status !== 'excl').map(i => ({i, rooms: [i.room].concat(i.pt.room2 ? [p.rooms.find(r => r.id === i.pt.room2)].filter(Boolean) : [])}));
    const dm = res.doors.filter(o => o.i.d != null);
    if (dm.length) { res.doorMin = Math.min(...dm.map(o => o.i.d)); res.doorMax = Math.max(...dm.map(o => o.i.d)); res.doorAvg = dm.reduce((t, o) => t + o.i.d, 0) / dm.length; }
    let zDoor = null;
    if (p.mat.zRef === 'door' && dm.length) {
      const ref = p.mat.refDoor, one = dm.find(o => o.i.pt.id === ref);
      const rd = one ? one.i.d : ref === 'avg' ? res.doorAvg : ref === 'low' ? res.doorMax : res.doorMin;
      zDoor = rd - (p.mat.doorLayer != null && p.mat.doorLayer !== '' ? +p.mat.doorLayer : p.mat.minLayer);
      res.refD = rd; res.refName = one ? one.i.pt.label : ref === 'avg' ? 'Ø Türen' : ref === 'low' ? 'tiefste Tür' : 'höchste Tür';
    }
    res.zRef = zDoor != null ? 'door' : 'auto';
    const zOf = items => zDoor != null ? zDoor : items.length ? Math.min(...items.map(i => i.adj)) - p.mat.minLayer : null;
    if (vals.length) {
      if (res.zMode === 'common') {
        res.z = manual ? +p.mat.manualZ : zOf(vals);
        p.rooms.forEach(r => { if (r.level) res.zRooms[r.id] = res.z; });
      } else {
        const linked = vals.filter(i => i.room.link);
        res.z = linked.length ? (manual ? +p.mat.manualZ : zOf(linked)) : null;
        p.rooms.forEach(r => { if (!r.level) return;
          if (r.link) { if (res.z != null) res.zRooms[r.id] = res.z; }
          else { const its = vals.filter(i => i.room === r && !isDoor(i.pt)); const z = its.length ? Math.min(...its.map(i => i.adj)) - p.mat.minLayer : null; if (z != null) res.zRooms[r.id] = z; } });
      }
      res.zAuto = !manual;
    }
    res.all.forEach(i => {
      const z = res.zRooms[i.room.id];
      if (i.d != null && z != null && i.room.level) {
        i.z = z; i.layer = i.adj - z;
        i.cut = i.layer < 0; i.tooThin = i.layer >= 0 && i.layer < p.mat.minLayer; i.tooThick = i.layer > p.mat.maxLayer;
      }
    });
    p.rooms.forEach(r => {
      const its = res.all.filter(i => i.room === r && i.pt.status !== 'excl' && !isDoor(i.pt));
      const meas = its.filter(i => i.d != null);
      const exA = (r.excl || []).reduce((s, e) => s + polyArea(e.poly), 0) / 1e6;
      const area = r.area != null && r.area !== '' ? Math.max(0, +r.area - exA) : zoneArea(r);
      const o = {room: r, n: its.length, measured: meas.length, coverage: its.length ? meas.length / its.length : 0, area};
      if (meas.length) { o.minD = Math.min(...meas.map(i => i.d)); o.maxD = Math.max(...meas.map(i => i.d)); }
      o.z = res.zRooms[r.id] != null ? res.zRooms[r.id] : null;
      if (r.level && meas.length && o.z != null) {
        const pos = meas.map(i => Math.max(0, i.layer));
        o.meanLayer = pos.reduce((a, b) => a + b, 0) / pos.length;
        o.maxLayer = Math.max(...meas.map(i => i.layer));
        o.cutCount = meas.filter(i => i.cut).length; o.cutMax = Math.min(0, ...meas.map(i => i.layer));
        o.thickCount = meas.filter(i => i.tooThick).length;
        o.kg = o.meanLayer * area * p.mat.cons;
      }
      res.rooms.push(o);
    });
    res.rooms.forEach(o => { const ds = res.all.filter(i => i.room === o.room && i.d != null && !isDoor(i.pt)).map(i => i.d).sort((a, b) => a - b);
      if (ds.length) o.medD = ds.length % 2 ? ds[(ds.length - 1) / 2] : (ds[ds.length / 2 - 1] + ds[ds.length / 2]) / 2;
      if (ds.length && res.zRooms[o.room.id] != null) { const z = res.zRooms[o.room.id] + (o.room.finish || 0); o.layerMin = ds[0] - z; o.layerMed = o.medD - z; } });
    res.doors.forEach(o => { o.side = o.rooms.map(r => { const ro = res.rooms.find(x => x.room === r); return {r, med: ro && ro.medD, diff: ro && ro.medD != null && o.i.d != null ? o.i.d - ro.medD : null}; }); });
    const lv = res.rooms.filter(o => o.room.level && o.kg != null);
    res.kg = lv.reduce((s, o) => s + o.kg, 0);
    res.kgRes = res.kg * (1 + (p.mat.reserve || 0) / 100);
    res.bags = p.mat.bag > 0 ? Math.ceil(res.kgRes / p.mat.bag - 1e-9) : 0;
    res.cost = res.bags * (p.mat.price || 0);
    res.rooms.forEach(o => o.active = o.room.measure !== false);
    const tot = res.rooms.filter(o => o.room.level && o.active && !o.room.exclude).reduce((a, o) => [a[0] + o.n, a[1] + o.measured], [0, 0]);
    res.coverage = tot[0] ? tot[1] / tot[0] : 0;
    res.coarse = gridMode(p) === 'room';
    res.final = res.coverage >= 0.999 && !res.locked.length && !res.coarse;
    return res;
  }
  /* Schätzung für ungemessene Punkte: inverse Distanzgewichtung aus den bis zu 6 nächsten Messwerten im selben Raum */
  function estimate(p, pt, an) {
    const cand = an.all.filter(i => i.room.id === pt.room && i.d != null && i.pt !== pt).map(i => ({i, dist: Math.hypot(i.pt.x - pt.x, i.pt.y - pt.y)})).sort((x, y) => x.dist - y.dist).slice(0, 6);
    if (cand.length < 2) return null;
    let sw = 0, s = 0; cand.forEach(o => { const w = 1 / Math.pow(o.dist, 2); sw += w; s += w * o.i.d; });
    return s / sw;
  }

  /* ---------- Export / Import ---------- */
  function toCSV(p, an) {
    an = an || analyze(p);
    const rows = [['id', 'nummer', 'raum', 'x_mm', 'y_mm', 'raster_mm', 'status', 'art', 'roh_mm', 'session', 'offset_mm', 'normalisiert_mm', 'schicht_mm', 'gemessen_am', 'raum2']];
    an.all.forEach(i => {
      const m = p.meas[i.pt.id], s = m ? session(p, m.ses) : null;
      rows.push([i.pt.id, i.pt.label, i.room.code, i.pt.x, i.pt.y, cellOf(p, i.pt), i.pt.status, i.pt.kind, m ? m.raw : '', s ? s.name : '', s ? s.offset : '', i.d != null ? i.d : '', i.layer != null ? Math.round(i.layer * 10) / 10 : '', m ? new Date(m.upd).toISOString() : '', i.pt.room2 ? ((p.rooms.find(r => r.id === i.pt.room2) || {}).code || '') : '']);
    });
    return rows.map(r => r.map(c => /[;"\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c).join(';')).join('\n');
  }
  function parseCSV(text) {
    const lines = String(text).replace(/\r/g, '').split('\n').filter(l => l.trim());
    if (!lines.length) return [];
    const sep = lines[0].includes(';') ? ';' : ',';
    const split = l => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map(s => s.trim()); };
    const head = split(lines[0]).map(h => h.toLowerCase());
    return lines.slice(1).map(l => { const c = split(l), o = {}; head.forEach((h, i) => o[h] = c[i]); return o; });
  }
  /* CSV-Korrektur: nur Rohwerte über id oder nummer, mit Vorschau */
  function csvPlan(p, rows) {
    const plan = [], errors = [];
    rows.forEach((r, i) => {
      const pt = p.points.find(x => x.id === r.id) || p.points.find(x => x.label === r.nummer);
      if (!pt) { errors.push('Zeile ' + (i + 2) + ': Punkt ' + (r.nummer || r.id) + ' unbekannt'); return; }
      const v = (r.roh_mm || '').trim();
      if (v === '') return;
      const pv = parseInput(v, null);
      if (pv.err) { errors.push('Zeile ' + (i + 2) + ' (' + pt.label + '): ' + pv.err); return; }
      const old = p.meas[pt.id] ? p.meas[pt.id].raw : null;
      if (old !== pv.v) plan.push({pt, old, nu: pv.v});
    });
    return {plan, errors};
  }
  function validateBackup(o) {
    const e = [];
    if (!o || o.format !== FORMAT) e.push('Kein LaserWerk-Messprojekt');
    else {
      if (!(o.v >= 1)) e.push('Unbekannte Version');
      if (o.v > VERSION) e.push('Version ' + o.v + ' ist neuer als diese App (' + VERSION + ')');
      if (!Array.isArray(o.rooms) || !Array.isArray(o.points) || !Array.isArray(o.sessions) || typeof o.meas !== 'object') e.push('Daten unvollständig');
    }
    return e;
  }
  function migrate(o) { if (!o.v) o.v = 1; /* künftige Versionen hier */ return o; }

  const api = {FORMAT, VERSION, uid, pip, polyArea, bbox, inRoom, roomOf, zoneArea, distRoom, doorRooms, addDoor, isDoor, TEMPLATE, newProject, recalibrate, mmPerPx, pxToMm,
    gridCandidates, generateGrid, orderPoints, addPoint, parseInput, norm, neighborWarn, setMeasurement, clearMeasurement, setStatus, undo,
    nextOpen, firstInRoom, moveRoom, roomActive, finishRoom, roomSpacing, gridMode, cellOf, newSession, verifySession, analyze, estimate, toCSV, parseCSV, csvPlan, validateBackup, migrate, session};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KM = api;
})(this);
