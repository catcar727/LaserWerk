/* Tests für den KellerMess-Kern:  node tests/mess-core.test.js */
const KM = require('../app/src/main/assets/mess-core.js');
const assert = require('assert');
let n = 0; const t = (name, f) => { f(); n++; console.log('✓ ' + name); };
const fresh = () => { const p = KM.newProject('Test'); KM.generateGrid(p); return p; };

t('Raster erzeugt Punkte in allen Räumen, keine in Wand/außerhalb', () => {
  const p = fresh();
  assert(p.points.length > 400 && p.points.length < 700, 'Punktzahl ' + p.points.length);
  p.points.forEach(pt => { const r = p.rooms.find(x => x.id === pt.room); assert(KM.inRoom([pt.x, pt.y], r), pt.label + ' außerhalb'); });
  const ft = p.rooms.find(r => r.code === 'FT'), w = p.walls[0].line;
  const y0 = Math.min(w[0][1], w[1][1]) - 60, y1 = Math.max(w[0][1], w[1][1]) + 60;
  p.points.filter(pt => pt.room === ft.id).forEach(pt => assert(!(pt.x > w[0][0] && pt.x < w[1][0] && pt.y > y0 && pt.y < y1), pt.label + ' in Wand'));
  console.log('   Punkte:', p.points.length, p.rooms.map(r => r.code + ' ' + p.points.filter(x => x.room === r.id).length).join(', '));
});
t('Ausschlussfläche enthält keine Punkte', () => {
  const p = KM.newProject('T'); const wa = p.rooms.find(r => r.code === 'WA');
  wa.excl.push({id: 'e', poly: [[200, 5300], [1500, 5300], [1500, 6500], [200, 6500]]});
  KM.generateGrid(p);
  p.points.filter(x => x.room === wa.id).forEach(pt => assert(!KM.pip([pt.x, pt.y], wa.excl[0].poly)));
});
t('FT-Reihenfolge führt um das Wandende herum (kein Sprung durch die Wand)', () => {
  const p = fresh(), ft = p.rooms.find(r => r.code === 'FT'), w = p.walls[0].line;
  const pts = p.points.filter(x => x.room === ft.id);
  const wy = (w[0][1] + w[1][1]) / 2;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if ((a.y - wy) * (b.y - wy) < 0) { /* Wechsel über die Wandlinie nur links vom Wandende */
      const xc = a.x + (b.x - a.x) * (wy - a.y) / (b.y - a.y);
      assert(xc < w[0][0] + 10, 'Sprung durch Wand zwischen ' + a.label + ' und ' + b.label);
    }
  }
  assert.strictEqual(p.points[0].room, ft.id, 'Start im offenen Bereich FT');
});
t('Eingabe 1012 + Bestätigen speichert exakt 1012 und springt genau einen Punkt weiter', () => {
  const p = fresh(); const a = KM.nextOpen(p, null);
  const v = KM.parseInput('1012', p.plaus); assert.strictEqual(v.v, 1012);
  KM.setMeasurement(p, a.id, v.v);
  assert.strictEqual(p.meas[a.id].raw, 1012);
  const b = KM.nextOpen(p, a.id); assert.strictEqual(b.seq, a.seq + 1);
});
t('Ungültige Eingaben werden abgelehnt, leere bleibt ungemessen', () => {
  const pl = {min: 100, max: 3000};
  ['10,1', '101cm', '-5', '0', 'abc', '99', '3001'].forEach(s => assert(KM.parseInput(s, pl).err, s));
  assert(KM.parseInput('', pl).empty);
});
t('Bearbeiten ändert Werte, nicht die ID; Undo stellt alten Wert her', () => {
  const p = fresh(); const a = p.points[0], id = a.id, lab = a.label;
  KM.setMeasurement(p, id, 1000); KM.setMeasurement(p, id, 1050);
  assert.strictEqual(p.meas[id].raw, 1050); assert.strictEqual(a.label, lab); assert.strictEqual(a.id, id);
  assert.strictEqual(KM.analyze(p).maxD, 1050);
  KM.undo(p); assert.strictEqual(p.meas[id].raw, 1000); assert.strictEqual(KM.analyze(p).maxD, 1000);
  KM.undo(p); assert(!p.meas[id]); assert.strictEqual(a.status, 'open');
});
t('Überspringen ohne Nullwert, übersprungene Punkte kommen am Ende wieder', () => {
  const p = fresh(); const a = p.points[0];
  KM.setStatus(p, a.id, 'skip'); assert(!p.meas[a.id]);
  const nx = KM.nextOpen(p, a.id); assert.notStrictEqual(nx.id, a.id);
  p.points.forEach(x => { if (x !== a) x.status = 'done'; });
  assert.strictEqual(KM.nextOpen(p, null).id, a.id);
});
t('Beispielrechnung: min 990, max 1020, Mindestschicht 3 → z 987, max Schicht 33, Punkt 1005 → 18', () => {
  const p = fresh(); p.mat.minLayer = 3;
  const [a, b, c] = p.points;
  KM.setMeasurement(p, a.id, 990); KM.setMeasurement(p, b.id, 1020); KM.setMeasurement(p, c.id, 1005);
  const an = KM.analyze(p);
  assert.strictEqual(an.z, 987); assert.strictEqual(an.diff, 30);
  const L = id => an.all.find(i => i.pt.id === id).layer;
  assert.strictEqual(L(b.id), 33); assert.strictEqual(L(c.id), 18); assert.strictEqual(L(a.id), 3);
});
t('Fehlende Werte zählen nicht als 0', () => {
  const p = fresh(); KM.setMeasurement(p, p.points[0].id, 1000);
  const an = KM.analyze(p); assert.strictEqual(an.minD, 1000); assert.strictEqual(an.maxD, 1000);
  assert(an.coverage < 0.01); assert(!an.final);
});
t('Session-Beispiel: Kontrollpunkt 1000 → später 1020 ergibt Offset −20, 1030 wird 1010', () => {
  const p = fresh(); const ctrl = p.points[0], other = p.points[5];
  KM.setMeasurement(p, ctrl.id, 1000);
  const s = KM.newSession(p, 'Laser 2');
  KM.setMeasurement(p, other.id, 1030);
  assert.strictEqual(KM.norm(p, other.id), null, 'ungeprüfte Session gesperrt');
  assert(KM.analyze(p).locked.length === 1);
  assert.strictEqual(KM.verifySession(p, s.id, ctrl.id, 1020), -20);
  assert.strictEqual(KM.norm(p, other.id), 1010);
  assert.strictEqual(p.meas[other.id].raw, 1030, 'Rohwert bleibt erhalten');
  assert.strictEqual(KM.analyze(p).locked.length, 0);
});
t('Materialrechnung mit Reserve und Aufrunden der Säcke, negative Schichten nicht verrechnet', () => {
  const p = fresh(); const wc = p.rooms.find(r => r.code === 'WC'); p.rooms.forEach(r => r.level = r === wc);
  const pts = p.points.filter(x => x.room === wc.id);
  pts.forEach((pt, i) => KM.setMeasurement(p, pt.id, 1000 + (i % 2) * 10));
  p.mat.minLayer = 5; p.mat.cons = 1.5; p.mat.bag = 25; p.mat.reserve = 10; p.mat.price = 20;
  const an = KM.analyze(p), o = an.rooms.find(x => x.room === wc);
  const mean = pts.reduce((s, pt, i) => s + (5 + (i % 2) * 10), 0) / pts.length;
  assert(Math.abs(o.meanLayer - mean) < 1e-9);
  assert(Math.abs(an.kg - mean * wc.area * 1.5) < 1e-6);
  assert.strictEqual(an.bags, Math.ceil(an.kg * 1.1 / 25)); assert.strictEqual(an.cost, an.bags * 20);
  p.mat.manualZ = 1003; const an2 = KM.analyze(p), o2 = an2.rooms.find(x => x.room === wc);
  assert(o2.cutCount > 0 && o2.meanLayer >= 0);
});
t('Raster neu erzeugen löscht keine Messwerte und hängt sie nicht um', () => {
  const p = fresh(); const a = p.points[3]; KM.setMeasurement(p, a.id, 1111);
  const pos = [a.x, a.y, a.label];
  p.grid.g = 250; KM.generateGrid(p);
  const a2 = p.points.find(x => x.id === a.id); assert(a2); assert.deepStrictEqual([a2.x, a2.y, a2.label], pos);
  assert.strictEqual(p.meas[a.id].raw, 1111);
  assert.strictEqual(new Set(p.points.map(x => x.label)).size, p.points.length, 'Nummern eindeutig');
});
t('JSON-Backup und CSV-Korrektur über ID', () => {
  const p = fresh(); KM.setMeasurement(p, p.points[0].id, 1000); KM.newSession(p, 'S2');
  const o = JSON.parse(JSON.stringify(p)); assert.deepStrictEqual(KM.validateBackup(o), []);
  assert.deepStrictEqual(o.meas, p.meas); assert.strictEqual(o.sessions.length, 2); assert.strictEqual(o.hist.length, 1);
  assert(KM.validateBackup({format: 'x'}).length);
  const csv = KM.toCSV(p); const rows = KM.parseCSV(csv);
  rows[0].roh_mm = '1004'; rows[1].roh_mm = '12,5';
  const pl = KM.csvPlan(p, rows); assert.strictEqual(pl.plan.length, 1); assert.strictEqual(pl.plan[0].nu, 1004); assert.strictEqual(pl.errors.length, 1);
});
t('Kalibrierung skaliert Geometrie mit', () => {
  const p = KM.newProject('K'); const x0 = p.rooms[0].zones[0].poly[1][0];
  KM.recalibrate(p, 16460 * 1.01, 9080); assert.strictEqual(p.rooms[0].zones[0].poly[1][0], Math.round(x0 * 1.01));
});
t('Grobe Übersicht: etwa 20 Punkte je Raum, jede Teilfläche abgedeckt', () => {
  const p = KM.newProject('G'); p.grid.mode = 'room'; p.grid.perRoom = 20; KM.generateGrid(p);
  const counts = p.rooms.map(r => [r.code, p.points.filter(x => x.room === r.id).length]);
  console.log('   ' + counts.map(c => c.join(' ')).join(', ') + ' · gesamt ' + p.points.length);
  counts.forEach(([c, n]) => assert(n >= 14 && n <= 28, c + ': ' + n));
  const ft = p.rooms.find(r => r.code === 'FT');
  ft.zones.forEach(z => assert(p.points.some(pt => pt.room === ft.id && KM.pip([pt.x, pt.y], z.poly)), 'Zone ohne Punkt: ' + z.n));
  p.points.forEach(pt => assert(KM.inRoom([pt.x, pt.y], p.rooms.find(r => r.id === pt.room))));
  assert.strictEqual(new Set(p.points.map(x => x.label)).size, p.points.length);
});
t('Umstellen grob → fein behält gemessene Punkte', () => {
  const p = KM.newProject('G'); p.grid.mode = 'room'; p.grid.perRoom = 10; KM.generateGrid(p);
  const a = p.points[2]; KM.setMeasurement(p, a.id, 1004);
  p.grid.mode = 'raster'; p.grid.g = 500; KM.generateGrid(p);
  const a2 = p.points.find(x => x.id === a.id); assert(a2 && a2.x === a.x && p.meas[a.id].raw === 1004);
  assert(p.points.length > 400);
});
t('Raum fertig: offene Punkte werden ausgelassen und nicht mehr angeboten', () => {
  const p = KM.newProject('G'); p.grid.mode = 'room'; p.grid.perRoom = 20; KM.generateGrid(p);
  const ft = p.rooms.find(r => r.code === 'FT'); const first = p.points[0];
  KM.setMeasurement(p, first.id, 1000);
  const n = KM.finishRoom(p, ft.id); assert(n > 5);
  const nx = KM.nextOpen(p, first.id); assert(nx.room !== ft.id);
  assert(!KM.analyze(p).final, 'grobe Übersicht ist nie endgültig');
  KM.undo(p); assert.strictEqual(p.points.filter(x => x.room === ft.id && x.status === 'open').length, 1);
});

t('Räume abwählen und Reihenfolge ändern', () => {
  const p = KM.newProject('R'); p.grid.mode = 'room'; p.grid.perRoom = 10; KM.generateGrid(p);
  const he = p.rooms.find(r => r.code === 'HE'), ft = p.rooms.find(r => r.code === 'FT');
  const labels = p.points.map(x => x.id + x.label);
  const iHE = p.roomOrder.indexOf(he.id); for (let i = iHE; i > 0; i--) KM.moveRoom(p, i, -1);
  assert.strictEqual(p.points[0].room, he.id, 'HE zuerst');
  assert.deepStrictEqual(p.points.map(x => x.id + x.label).sort(), labels.sort(), 'Nummern stabil');
  ft.measure = false;
  let cur = null, seen = new Set();
  for (let k = 0; k < 200; k++) { const n = KM.nextOpen(p, cur); if (!n) break; seen.add(n.room); KM.setMeasurement(p, n.id, 1000); cur = n.id; }
  assert(!seen.has(ft.id), 'FT wird nicht angeboten');
  const an = KM.analyze(p); assert(an.coverage > 0.99, 'Abdeckung nur über ausgewählte Räume');
  assert.strictEqual(KM.firstInRoom(p, ft.id).room, ft.id);
});

t('Ausgeschlossener Raum zählt nicht für Höhenunterschied, Ziel und Abdeckung', () => {
  const p = KM.newProject('X'); p.grid.mode = 'room'; p.grid.perRoom = 10; KM.generateGrid(p);
  const wa = p.rooms.find(r => r.code === 'WA'), k1 = p.rooms.find(r => r.code === 'K1');
  const a = p.points.filter(x => x.room === wa.id), b = p.points.filter(x => x.room === k1.id);
  KM.setMeasurement(p, a[0].id, 1000); KM.setMeasurement(p, a[1].id, 1010); KM.setMeasurement(p, b[0].id, 900);
  assert.strictEqual(KM.analyze(p).diff, 110);
  k1.exclude = true; const an = KM.analyze(p);
  assert.strictEqual(an.diff, 10); assert.strictEqual(an.z, 1000 - p.mat.minLayer); assert.strictEqual(p.meas[b[0].id].raw, 900);
  KM.setStatus(p, a[1].id, 'excl'); assert.strictEqual(KM.analyze(p).diff, 0);
});
t('Ziel je Raum: eigene Höhe, verbundene Räume teilen sich eine', () => {
  const p = KM.newProject('Z'); p.grid.mode = 'room'; p.grid.perRoom = 10; KM.generateGrid(p);
  const R = c => p.rooms.find(r => r.code === c), P = c => p.points.filter(x => x.room === R(c).id);
  KM.setMeasurement(p, P('WA')[0].id, 1000); KM.setMeasurement(p, P('WA')[1].id, 1020);
  KM.setMeasurement(p, P('K1')[0].id, 1040); KM.setMeasurement(p, P('K1')[1].id, 1050);
  KM.setMeasurement(p, P('KU')[0].id, 1060); KM.setMeasurement(p, P('KU')[1].id, 1070);
  const ml = p.mat.minLayer;
  let an = KM.analyze(p); assert.strictEqual(an.z, 1000 - ml);
  const kgCommon = an.kg;
  p.mat.zMode = 'room'; an = KM.analyze(p);
  const o = c => an.rooms.find(x => x.room.code === c);
  assert.strictEqual(o('K1').z, 1040 - ml); assert.strictEqual(o('K1').maxLayer, 10 + ml);
  assert.strictEqual(o('KU').z, 1060 - ml); assert(an.kg < kgCommon, 'weniger Material');
  R('K1').link = true; R('KU').link = true; an = KM.analyze(p);
  assert.strictEqual(an.z, 1040 - ml);
  assert.strictEqual(an.rooms.find(x => x.room.code === 'KU').z, 1040 - ml);
  assert.strictEqual(an.rooms.find(x => x.room.code === 'WA').z, 1000 - ml);
});
t('Türen: zwei Räume, nicht im Material, Zielhöhe an Tür', () => {
  const p = KM.newProject('T'); p.grid.mode = 'room'; p.grid.perRoom = 10; KM.generateGrid(p);
  const R = c => p.rooms.find(r => r.code === c), P = c => p.points.filter(x => x.room === R(c).id && x.kind === 'grid');
  // Tür zwischen K1 (x 70..4003, y 55..4872) und WA (y ab 4983): Lücke bei y≈4925
  const d = KM.addDoor(p, 2000, 4928); assert(d && d.kind === 'door' && d.label === 'T1');
  const codes = [d.room, d.room2].map(id => p.rooms.find(r => r.id === id).code).sort();
  assert.deepStrictEqual(codes, ['K1', 'WA']);
  P('K1').slice(0, 3).forEach((x, i) => KM.setMeasurement(p, x.id, 1310 + i));
  P('WA').slice(0, 3).forEach((x, i) => KM.setMeasurement(p, x.id, 1320 + i));
  let an = KM.analyze(p); const kg0 = an.kg;
  KM.setMeasurement(p, d.id, 1300);
  an = KM.analyze(p);
  assert.strictEqual(an.doors.length, 1); assert.strictEqual(an.doorMin, 1300);
  assert.strictEqual(an.z, 1300 - p.mat.minLayer, 'Tür zählt als höchster Punkt');
  assert.strictEqual(an.rooms.find(o => o.room.code === 'K1').n, P('K1').filter(x => x.status !== 'excl').length, 'Tür nicht in Raumzählung');
  p.mat.zRef = 'door'; p.mat.doorLayer = 0; an = KM.analyze(p);
  assert.strictEqual(an.z, 1300); assert.strictEqual(an.zRef, 'door');
  const k1 = an.rooms.find(o => o.room.code === 'K1'); assert.strictEqual(k1.layerMin, 10);
  assert(an.doors[0].side.find(x => x.r.code === 'WA').diff < 0, 'Tür höher als WA');
  assert.strictEqual(KM.nextOpen(p, null) && KM.nextOpen(p, null).kind !== 'door', true);
});
console.log(n + ' Tests bestanden');
