'use strict';
/* Campo terreni - verifica dei terreni in campo, offline.
   Il guscio (questo codice) non contiene dati di audit: il "pacchetto audit" (.vtpack) si importa
   dal telefono e finisce in IndexedDB. Esiti, note e foto restano sul telefono fino all'esportazione. */
var APP_VERSION = '1.0.4';
var QUOTA = 0.20;   // soglia fissa: 20% della superficie
var ESITI = [['ok', 'Coltura presente', '#15803d'], ['res', 'Residui colturali', '#4d7c0f'], ['alt', 'Altra coltura / riseminato', '#a16207'],
  ['nud', 'Terreno lavorato / nudo', '#92400e'], ['noacc', 'Non accessibile', '#6b7280'], ['dub', 'Dubbio / da approfondire', '#b91c1c']];
var USI = ['', 'Seminativo', 'Prato / pascolo', 'Bosco', 'Frutteto / vigneto / arboricoltura', 'Incolto', 'Edificato / altro', 'Non determinabile'];
function E(k) { for (var i = 0; i < ESITI.length; i++) if (ESITI[i][0] === k) return ESITI[i]; return null; }
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function tc(s) { return String(s).toLowerCase().replace(/(^|[\s'-])(\S)/g, function (m, a, b) { return a + b.toUpperCase(); }); }
function dec(x) { return x.toFixed(4).replace('.', ','); }

/* ======================= IndexedDB ======================= */
var DB = null;
function idbOpen() {
  return new Promise(function (res, rej) {
    var r = indexedDB.open('campo-terreni', 1);
    r.onupgradeneeded = function () {
      var d = r.result;
      d.createObjectStore('packs', { keyPath: 'key' });
      d.createObjectStore('assets');
      d.createObjectStore('state');
      d.createObjectStore('photos', { keyPath: 'id', autoIncrement: true }).createIndex('pk', 'pk');
      d.createObjectStore('kv');
    };
    r.onsuccess = function () { DB = r.result; res(); };
    r.onerror = function () { rej(r.error); };
  });
}
function rq(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
function st(store, mode) { return DB.transaction(store, mode || 'readonly').objectStore(store); }
function dbGet(s, k) { return rq(st(s).get(k)); }
function dbPut(s, v, k) { var o = st(s, 'readwrite'); return rq(k === undefined ? o.put(v) : o.put(v, k)); }
function dbDel(s, k) { return rq(st(s, 'readwrite').delete(k)); }
function prefixRange(p) { return IDBKeyRange.bound(p, p + '\uffff'); }
function dbDelPrefix(s, p) { return rq(st(s, 'readwrite').delete(prefixRange(p))); }
async function dbAllPrefix(s, p) {
  var o = st(s), keys = await rq(o.getAllKeys(prefixRange(p))), vals = await rq(st(s).getAll(prefixRange(p)));
  return keys.map(function (k, i) { return [k, vals[i]]; });
}
function pList(pk) { return rq(st('photos').index('pk').getAll(pk)); }
function pAllPack(key) { return rq(st('photos').index('pk').getAll(prefixRange(key + '|'))); }
function pAdd(rec) { return rq(st('photos', 'readwrite').add(rec)); }
function pDel(id) { return rq(st('photos', 'readwrite').delete(id)); }

/* ======================= stato in memoria ======================= */
var P = null;            // pacchetto attivo (meta)
var AZ = [];             // aziende [{id,nome,color,ps:[parcelle]}]
var F = [];              // tutte le particelle, indice globale i
var ST = {};             // esiti: i -> oggetto
var OPT = { cat: true, fill: true, online: true, lab: true };
var UI = { az: -1, i: -1, view: 'az', sheet: 1 };
var map, polys = [], OVL = [], urlCache = {}, selected = -1;

function S(i) { return ST[i] || (ST[i] = {}); }
function persist(i) { var s = ST[i]; if (!P) return; if (s && Object.keys(s).length) dbPut('state', s, P.key + '|' + F[i].pid); else dbDel('state', P.key + '|' + F[i].pid); }
function done(d) { var s = ST[d.i]; return !!(s && s.esito); }
function visited(d) { return done(d) && ST[d.i].esito !== 'noacc'; }
function sumHa(arr, fn) { return arr.reduce(function (t, d) { return t + (fn(d) ? d.ha : 0); }, 0); }
function totHa() { return sumHa(F, function () { return true; }); }
function visHa() { return sumHa(F, visited); }
function planHa() { return sumHa(F, function (d) { return ST[d.i] && ST[d.i].plan; }); }
function saveUI() { try { UI.pack = P && P.key; dbPut('kv', UI, 'ui'); } catch (e) { } }
function saveOpt() { try { dbPut('kv', OPT, 'opt'); } catch (e) { } }

/* ======================= geometria ======================= */
function pip(lat, lon, ring) { var x = lon, y = lat, c = false;
  for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) { var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > y) != (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) c = !c; } return c; }
function distRing(lat, lon, ring) { var ml = 111320, mo = 111320 * Math.cos(lat * Math.PI / 180), px = lon * mo, py = lat * ml, b = Infinity;
  for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) { var ax = ring[j][0] * mo, ay = ring[j][1] * ml, bx = ring[i][0] * mo, by = ring[i][1] * ml;
    var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
    var cx = ax + t * dx, cy = ay + t * dy, d = Math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy)); if (d < b) b = d; } return b; }
function areaHa(pts) { if (pts.length < 3) return 0; var ml = 111320, mo = 111320 * Math.cos(pts[0][1] * Math.PI / 180), s = 0;
  for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j][0] * mo) * (pts[i][1] * ml) - (pts[i][0] * mo) * (pts[j][1] * ml);
  return Math.abs(s / 2) / 10000; }
function meters(a, b) { var ml = 111320, mo = 111320 * Math.cos(a[1] * Math.PI / 180); var dx = (a[0] - b[0]) * mo, dy = (a[1] - b[1]) * ml; return Math.sqrt(dx * dx + dy * dy); }
function fmtD(m) { return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1) + ' km'; }
function label(d) { return tc(d.comune) + ' · Fg ' + d.foglio + ' · Mapp. ' + d.mappale; }

/* ======================= toast ======================= */
var tt = null;
function toast(m, ms) { var t = $('toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(tt); tt = setTimeout(function () { t.style.display = 'none'; }, ms || 3200); }

/* ======================= mappa ======================= */
function initMap() {
  map = L.map('map', { zoomControl: false, attributionControl: false, maxZoom: 21 });
  ['pOver', 'pPano', 'pSat', 'pCat'].forEach(function (n, k) { map.createPane(n).style.zIndex = 201 + k; });
  map.on('zoomend', function () { var m = $('map'); if (map.getZoom() < 16) m.classList.add('zlow'); else m.classList.remove('zlow'); });
  map.on('moveend zoomend', ensureOverlays);
  map.on('dragstart', function () { follow = false; });
  map.setView([45.3, 10.2], 10);
}
var online = null;
function applyOnline() {
  if (!online) online = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19, errorTileUrl: '' });
  if (OPT.online) { if (!map.hasLayer(online)) online.addTo(map); } else map.removeLayer(online);
}
async function assetUrl(name) {
  var k = P.key + '|' + name;
  if (urlCache[k]) return urlCache[k];
  var b = await dbGet('assets', k);
  if (!b) return null;
  return (urlCache[k] = URL.createObjectURL(b));
}
function buildOverlayList() {
  OVL.forEach(function (o) { if (o.layer) map.removeLayer(o.layer); });
  OVL = [];
  if (P.overview) OVL.push({ kind: 'over', asset: P.overview.asset, b: P.overview.b, pane: 'pOver', minZ: 0 });
  AZ.forEach(function (a) { if (a.pano) OVL.push({ kind: 'pano', asset: a.pano.asset, b: a.pano.b, pane: 'pPano', minZ: 12 }); });
  F.forEach(function (d) {
    if (d.sat) OVL.push({ kind: 'sat', asset: d.sat.asset, b: d.sat.b, pane: 'pSat', minZ: 15 });
    if (d.cat) OVL.push({ kind: 'cat', asset: d.cat.asset, b: d.cat.b, pane: 'pCat', minZ: 15, op: .85 });
  });
}
function ensureOverlays() {
  if (!P) return;
  var vb = map.getBounds(), z = map.getZoom();
  OVL.forEach(function (o) {
    var bb = L.latLngBounds([[o.b[0], o.b[1]], [o.b[2], o.b[3]]]);
    var want = z >= o.minZ && vb.intersects(bb) && (o.kind !== 'cat' || OPT.cat);
    if (want && !o.layer && !o.busy) {
      o.busy = true;
      assetUrl(o.asset).then(function (u) {
        o.busy = false; if (!u || o.layer) return;
        o.layer = L.imageOverlay(u, bb, { pane: o.pane, opacity: o.op || 1, interactive: false });
        if (o.want !== false) o.layer.addTo(map);
      });
    } else if (!want && o.layer) { map.removeLayer(o.layer); o.layer = null; }
  });
}
function styleOf(d) {
  var s = ST[d.i] || {}, e = s.esito ? E(s.esito) : null, a = AZ[d.az], act = (UI.az < 0 || UI.az === d.az), sel = d.i === selected;
  var c = e ? e[2] : a.color;
  return { color: c, weight: sel ? 5 : 3, opacity: act ? 1 : .45, fillColor: c, fillOpacity: OPT.fill ? (e ? .3 : .12) * (act ? 1 : .5) : 0, dashArray: (e && !sel) ? null : '7 5' };
}
function tipText(d) { return (ST[d.i] && ST[d.i].plan ? '★ ' : '') + d.mappale; }
function buildPolys() {
  polys.forEach(function (p) { map.removeLayer(p); }); polys = [];
  F.forEach(function (d) {
    var p = L.geoJSON(d.geometry, { style: styleOf(d) });
    p.bindTooltip(tipText(d), { permanent: true, direction: 'center', className: 'mlabel' });
    p.on('click', function () { openDetail(d.i); });
    p.addTo(map); polys.push(p);
  });
}
function restyle() { polys.forEach(function (p, i) { p.setStyle(styleOf(F[i])); p.setTooltipContent(tipText(F[i])); if (OPT.lab) p.openTooltip(); else p.closeTooltip(); }); }
function fitAll() { if (polys.length) map.fitBounds(L.featureGroup(polys).getBounds().pad(0.12), { paddingTopLeft: [0, 100], paddingBottomRight: [0, Math.round(innerHeight * (hi === 1 ? .5 : hi === 2 ? .88 : 0.2))] }); }
function fitAz(ai) { var ps = AZ[ai].ps.map(function (d) { return polys[d.i]; }); if (ps.length) map.fitBounds(L.featureGroup(ps).getBounds().pad(0.25), { maxZoom: 18, paddingBottomRight: [0, Math.round(innerHeight * .3)] }); }

/* ======================= sheet ======================= */
var H = [150, 0.5, 0.88], hi = 1;
function setSheet(k) { hi = k; UI.sheet = k; var h = H[k], px = h < 2 ? Math.round(innerHeight * h) : h;
  $('sheet').style.height = px + 'px'; $('fabs').style.bottom = (px + 12) + 'px'; $('fabs').style.display = k === 2 ? 'none' : 'flex'; $('toast').style.bottom = (px + 14) + 'px'; saveUI(); }
$('grab').onclick = function () { setSheet((hi + 1) % 3); };
window.addEventListener('resize', function () { setSheet(hi); });

/* ======================= GPS ======================= */
var gpsOn = false, gpsW = null, me = null, follow = true, mk = null, accC = null, insideI = -1, sortNear = false, TR = null, pillTarget = -1, wl = null, lastList = 0;
function setPill(cls, html, target) { var p = $('pill'); p.className = 'show ' + cls; p.innerHTML = html; pillTarget = target == null ? -1 : target; }
function onPos(p) {
  var lat = p.coords.latitude, lon = p.coords.longitude, a = p.coords.accuracy || 0; me = { lat: lat, lon: lon, acc: a, t: Date.now() };
  var ll = [lat, lon];
  if (!mk) {
    mk = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="gpsdot" style="width:18px;height:18px"></div>', iconSize: [24, 24], iconAnchor: [12, 12] }), zIndexOffset: 1000, interactive: false }).addTo(map);
    accC = L.circle(ll, { radius: a, color: '#1d4ed8', weight: 1, fillOpacity: .12, interactive: false }).addTo(map);
    if (!UI.manual) map.setView(ll, Math.max(map.getZoom(), 17));
  } else { mk.setLatLng(ll); accC.setLatLng(ll).setRadius(a); if (follow) map.panTo(ll); }
  var hits = F.filter(function (d) { return pip(lat, lon, d.ring); }).sort(function (x, y) { return x.gha - y.gha; }), co = '±' + Math.round(a) + ' m';
  if (hits.length) {
    var h = hits[0];
    setPill('in', '<b>&#9989; Sei dentro: ' + esc(label(h)) + '</b><small>' + esc(AZ[h.az].nome) + ' · ' + h.ha.toFixed(2) + ' ha · ' + co + ' · tocca per aprire</small>', h.i);
    if (insideI !== h.i) { insideI = h.i; if (navigator.vibrate) navigator.vibrate(60); }
  } else {
    insideI = -1; var near = null, nd = 1e12;
    F.forEach(function (d) { var x = distRing(lat, lon, d.ring); if (x < nd) { nd = x; near = d; } });
    if (near) setPill('out', '<b>&#9888; Fuori dalle particelle</b><small>Più vicina: ' + esc(label(near)) + ' (' + esc(AZ[near.az].nome) + ') — ' + fmtD(nd) + ' · ' + co + '</small>', near.i);
  }
  if (TR && a <= 25) { var q = [lon, lat]; if (!TR.pts.length || meters(TR.pts[TR.pts.length - 1], q) >= 2.5) { TR.pts.push(q); TR.line.setLatLngs(TR.pts.map(function (z) { return [z[1], z[0]]; }));
    var el = $('trkinfo'); if (el) el.textContent = TR.pts.length + ' punti · ± ' + Math.round(a) + ' m'; } }
  if (UI.view === 'list' && Date.now() - lastList > 4000 && !(document.activeElement && document.activeElement.tagName === 'INPUT')) { var sc = $('body').scrollTop; renderList(); $('body').scrollTop = sc; }
}
function onErr(e) {
  if (e.code === 3) { setPill('out', '<b>&#8987; Ricerca del segnale GPS…</b><small>Senza rete il primo aggancio può richiedere qualche minuto: resta all\'aperto, l\'app continua a cercare.</small>'); restartWatch(); return; }
  var m = e.code === 1 ? 'Permesso negato: consenti la posizione a Chrome (e tieni attiva «Posizione» di Android).' : e.code === 2 ? 'Posizione non disponibile: attiva «Posizione» di Android.' : 'Errore GPS.';
  setPill('err', '<b>&#10060; GPS non attivo</b><small>' + m + '</small>');
}
function startWatch() { gpsW = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 1500, timeout: 90000 }); }
function restartWatch() { if (!gpsOn) return; try { navigator.geolocation.clearWatch(gpsW); } catch (e) { } setTimeout(function () { if (gpsOn) startWatch(); }, 800); }
async function keepAwake() { try { if (navigator.wakeLock && gpsOn && document.visibilityState === 'visible') wl = await navigator.wakeLock.request('screen'); } catch (e) { } }
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') keepAwake(); });
function gpsToggle() {
  if (gpsOn) { navigator.geolocation.clearWatch(gpsW); gpsOn = false; $('fgps').classList.remove('on'); $('pill').className = '';
    if (mk) { map.removeLayer(mk); map.removeLayer(accC); mk = accC = null; } me = null; if (wl) { try { wl.release(); } catch (e) { } wl = null; } if (TR) trkStop(); return; }
  if (!navigator.geolocation) { setPill('err', '<b>GPS non disponibile</b>'); return; }
  gpsOn = true; follow = true; $('fgps').classList.add('on'); setPill('out', '<b>&#8987; Ricerca posizione…</b><small>Senza rete il primo aggancio può richiedere qualche minuto.</small>');
  startWatch(); keepAwake();
}
$('fgps').onclick = function () { if (gpsOn && me) { follow = true; map.setView([me.lat, me.lon], Math.max(map.getZoom(), 18)); } else gpsToggle(); };
var lp = null;
$('fgps').addEventListener('touchstart', function () { lp = setTimeout(function () { lp = null; if (gpsOn) { gpsToggle(); toast('GPS spento'); } }, 800); });
$('fgps').addEventListener('touchend', function () { if (lp) { clearTimeout(lp); lp = null; } });
$('pill').onclick = function () { if (pillTarget >= 0) openDetail(pillTarget); };
$('fall').onclick = function () { follow = false; UI.az = -1; UI.view = 'az'; restyle(); fitAll(); renderAll(); };
$('fnear').onclick = function () {
  if (!me) { toast('Attiva prima il GPS (tasto in basso)'); return; }
  var best = null, bd = 1e12;
  F.forEach(function (d) { if (done(d)) return; var x = pip(me.lat, me.lon, d.ring) ? 0 : distRing(me.lat, me.lon, d.ring); if (x < bd) { bd = x; best = d; } });
  if (!best) { toast('Tutte le particelle sono state verificate'); return; }
  toast('Più vicina da verificare: ' + label(best) + ' (' + fmtD(bd) + ')'); openDetail(best.i);
};

/* ======================= navigazione e viste ======================= */
function azStats(a) { var n = a.ps.length, dn = 0, ha = 0, vis = 0; a.ps.forEach(function (d) { ha += d.ha; if (done(d)) dn++; if (visited(d)) vis += d.ha; }); return { n: n, done: dn, ha: ha, vis: vis }; }
function progress() {
  var n = F.filter(done).length, t = totHa(), v = visHa(), goal = t * QUOTA, ok = v >= goal - 1e-9;
  $('prog').innerHTML = n + '/' + F.length + ' · <b>' + v.toFixed(2) + ' ha visitati</b> su ' + goal.toFixed(2) + ' (20%) ' + (ok ? '&#9989;' : Math.round(v / goal * 100) + '%');
}
function renderChips() {
  var h = '<button class="chipaz' + (UI.az < 0 ? ' act' : '') + '" data-a="az" data-v="-1" style="' + (UI.az < 0 ? 'background:#2e5339;border-color:#2e5339' : 'border-color:#2e5339') + '">Tutte</button>';
  AZ.forEach(function (a, k) { var s = azStats(a), act = UI.az === k, all = s.done === s.n;
    h += '<button class="chipaz' + (act ? ' act' : '') + (all ? ' ok' : '') + '" data-a="az" data-v="' + k + '" style="border-color:' + a.color + ';' + (act ? 'background:' + a.color : '') + '">' + esc(a.nome) + '<small>' + s.done + '/' + s.n + '</small></button>'; });
  var c = $('chips'), sl = c.scrollLeft; c.innerHTML = h; c.scrollLeft = sl;
  var ac = c.querySelector('.act'); if (ac && !c._k) { ac.scrollIntoView({ inline: 'center', block: 'nearest' }); }
}
function selectAz(k, fit) { follow = false; UI.az = k; UI.view = k < 0 ? 'az' : 'list'; selected = -1; restyle(); if (fit !== false) { if (k < 0) fitAll(); else fitAz(k); } if (hi === 0) setSheet(1); renderAll(); }
function renderAll() { renderChips(); progress(); if (UI.view === 'az') renderAzList(); else if (UI.view === 'list') renderList(); else renderDetail(); saveUI(); }
function proposeSample() {
  var goal = totHa() * QUOTA * 1.10, pool = F.filter(function (d) { return !visited(d); }), sel = [], ha = visHa();
  F.forEach(function (d) { if (ST[d.i] && ST[d.i].plan) { delete ST[d.i].plan; persist(d.i); } });
  if (ha >= goal) { toast('Hai già raggiunto il 20%'); restyle(); renderAll(); return; }
  var start = pool.slice().sort(function (a, b) { return b.ha - a.ha; })[0]; if (!start) return;
  if (me) { start = pool.slice().sort(function (a, b) { return b.ha / (1 + meters([me.lon, me.lat], [b.lon, b.lat]) / 600) - a.ha / (1 + meters([me.lon, me.lat], [a.lon, a.lat]) / 600); })[0]; }
  var last = start; sel.push(start); ha += start.ha; pool = pool.filter(function (d) { return d !== start; });
  while (ha < goal && pool.length) { var best = null, bs = -1;
    pool.forEach(function (d) { var s = d.ha / (1 + meters([last.lon, last.lat], [d.lon, d.lat]) / 400); if (s > bs) { bs = s; best = d; } });
    sel.push(best); ha += best.ha; last = best; pool = pool.filter(function (d) { return d !== best; }); }
  sel.forEach(function (d) { S(d.i).plan = true; persist(d.i); }); restyle();
  toast('Campione proposto: ' + sel.length + ' particelle, ' + sumHa(sel, function () { return true; }).toFixed(2) + ' ha'); renderAll();
}
function renderAzList() {
  var np = F.filter(function (d) { return ST[d.i] && ST[d.i].plan; }).length;
  var h = '<div class="lh"><b style="flex:1">Aziende (' + AZ.length + ')</b><button class="btn sec" data-a="sample">&#9733; Campione 20%</button></div>';
  if (np) h += '<div class="box">&#9733; Campione: <b>' + np + ' particelle, ' + planHa().toFixed(2) + ' ha</b> (' + (planHa() / totHa() * 100).toFixed(0) + '% del totale).</div>';
  AZ.forEach(function (a, k) { var s = azStats(a), pc = s.ha ? Math.round(s.vis / s.ha * 100) : 0;
    var dd = me ? Math.min.apply(null, a.ps.map(function (d) { return pip(me.lat, me.lon, d.ring) ? 0 : distRing(me.lat, me.lon, d.ring); })) : null;
    h += '<div class="row" data-a="az" data-v="' + k + '" style="border-left-color:' + a.color + '"><div class="col"><b style="display:block">' + esc(a.nome) + '</b>'
      + '<small>' + s.done + '/' + s.n + ' particelle · ' + s.vis.toFixed(2) + ' di ' + s.ha.toFixed(2) + ' ha visitati (' + pc + '%)' + (dd != null ? ' · ' + fmtD(dd) : '') + '</small>'
      + '<div class="bar"><i style="width:' + pc + '%;background:' + a.color + '"></i></div></div></div>'; });
  $('body').innerHTML = h;
}
/* quadratura con CH4: ha a contratto e tonnellate consegnate, per azienda (dati inseriti in campo) */
var AZV = {};   // aid -> {hc: ha a contratto, t: tonnellate consegnate}
function resaOf(v) { return (v && v.hc > 0 && v.t > 0) ? (v.t / v.hc) : null; }
function azForm(a) {
  var v = AZV[a.id] || {}, inCon = a.ps.filter(function (d) { return d.gruppo === 'In contratto'; });
  var haIn = inCon.reduce(function (t, d) { return t + d.ha; }, 0), r = resaOf(v);
  return '<div class="box"><b>Quadratura con CH4</b>'
    + '<div class="sub" style="margin:2px 0 0">Nel pacchetto, in contratto: ' + haIn.toFixed(2) + ' ha</div>'
    + '<label class="f">Ha a contratto (da autocontrollo)</label><input type="number" inputmode="decimal" step="0.01" min="0" data-a="azhc" data-k="' + esc(a.id) + '" value="' + (v.hc != null ? v.hc : '') + '">'
    + '<label class="f">Tonnellate consegnate a CH4</label><input type="number" inputmode="decimal" step="0.01" min="0" data-a="azt" data-k="' + esc(a.id) + '" value="' + (v.t != null ? v.t : '') + '">'
    + '<div style="margin-top:8px">Resa implicita: <b id="resa-' + esc(a.id) + '">' + (r != null ? r.toFixed(2).replace('.', ',') + ' t/ha' : '—') + '</b>'
    + (v.hc && haIn && Math.abs(v.hc - haIn) > 0.05 * haIn ? ' <small style="color:#b91c1c">ha a contratto diversi dal pacchetto (' + haIn.toFixed(2) + ')</small>' : '') + '</div></div>';
}
function saveAzV(aid) { dbPut('state', AZV[aid], P.key + '|az|' + aid); }
document.addEventListener('input', function (ev) {
  var t = ev.target, k = t.getAttribute && t.getAttribute('data-k'), which = t.getAttribute && t.getAttribute('data-a');
  if (!k || (which !== 'azhc' && which !== 'azt') || !P) return;
  var v = AZV[k] || (AZV[k] = {}), n = t.value === '' ? null : parseFloat(String(t.value).replace(',', '.'));
  if (which === 'azhc') v.hc = (n == null || isNaN(n)) ? null : n; else v.t = (n == null || isNaN(n)) ? null : n;
  saveAzV(k);
  var r = resaOf(v), el = document.getElementById('resa-' + k);
  if (el) el.textContent = r != null ? r.toFixed(2).replace('.', ',') + ' t/ha' : '—';
});

function renderList() {
  lastList = Date.now(); var a = AZ[UI.az]; if (!a) { UI.view = 'az'; return renderAzList(); }
  var s = azStats(a);
  var h = '<div class="lh"><button class="btn sec" data-a="az" data-v="-1">&#8592; Aziende</button><span class="sp"></span><button class="btn sec" data-a="sort">' + (sortNear ? 'Vicinanza' : 'Foglio') + '</button></div>'
    + '<h2>' + esc(a.nome) + '</h2><div class="sub">' + s.done + '/' + s.n + ' verificate · ' + s.vis.toFixed(2) + ' di ' + s.ha.toFixed(2) + ' ha visitati</div>'
    + azForm(a);
  function dist(d) { return me ? (pip(me.lat, me.lon, d.ring) ? 0 : distRing(me.lat, me.lon, d.ring)) : null; }
  function row(d) { var q = ST[d.i] || {}, e = q.esito ? E(q.esito) : null, dd = dist(d);
    return '<div class="row' + (d.i === insideI ? ' here' : '') + '" data-a="open" data-i="' + d.i + '" style="border-left-color:' + (e ? e[2] : a.color) + '"><b>' + (q.plan ? '&#9733; ' : '') + 'Mapp. ' + esc(d.mappale) + (d.i === insideI ? ' &#128205;' : '') + '</b>'
      + '<small>' + d.ha.toFixed(2) + ' ha' + (dd != null ? ' · ' + fmtD(dd) : '') + (/^DA VERIFICARE/i.test(d.gruppo || '') ? ' · <b style="color:#b91c1c">fuori contratto</b>' : '') + '</small>' + (e ? '<span class="badge" style="background:' + e[2] + '">' + e[1] + '</span>' : '<span class="badge" style="background:#9a9a94">da visitare</span>') + '</div>'; }
  if (sortNear && me) { a.ps.slice().sort(function (x, y) { return dist(x) - dist(y); }).forEach(function (d) { h += row(d); }); }
  else { var gk = {}; a.ps.forEach(function (d) { var k = d.comune + '|' + d.foglio; (gk[k] = gk[k] || []).push(d); });
    Object.keys(gk).forEach(function (k) { var d0 = gk[k][0]; h += '<div class="fg">' + esc(tc(d0.comune)) + ' · Fg ' + d0.foglio + '</div>';
      gk[k].sort(function (x, y) { return (parseInt(x.mappale) || 0) - (parseInt(y.mappale) || 0); }).forEach(function (d) { h += row(d); }); }); }
  $('body').innerHTML = h;
}
async function renderDetail() {
  var d = F[UI.i], s = S(UI.i), a = AZ[d.az];
  var h = '<div class="lh"><button class="btn sec" data-a="back">&#8592; ' + esc(a.nome) + '</button><span class="sp"></span><button class="btn sec" data-a="prev">&#9664;</button><button class="btn sec" data-a="next">&#9654;</button></div>'
    + '<h2>' + esc(label(d)) + '</h2><div class="sub">' + d.ha.toFixed(2) + ' ha dichiarati' + (d.label ? ' · ' + esc(d.label) : '') + '</div>'
    + '<button class="btn ' + (s.plan ? '' : 'sec') + '" style="width:100%;margin-bottom:8px;' + (s.plan ? 'background:#b45309' : '') + '" data-a="plan">' + (s.plan ? '&#9733; Nel campione (tocca per togliere)' : '&#9734; Aggiungi al campione') + '</button>'
    + '<div class="acts"><a class="btn blue" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=' + d.lat + ',' + d.lon + '&travelmode=driving">&#10148; Naviga</a>'
    + '<button class="btn" data-a="photo">&#128247; Foto</button></div>'
    + '<label class="f">Esito della verifica</label><div class="chips">'
    + ESITI.map(function (e) { return '<button class="chip' + (s.esito === e[0] ? ' sel' : '') + '" data-a="esito" data-v="' + e[0] + '"' + (s.esito === e[0] ? ' style="background:' + e[2] + '"' : '') + '>' + e[1] + '</button>'; }).join('') + '</div>'
    + '<label class="f">Riconoscimento del terreno</label><div class="chips">'
    + [['gps', 'Posizione GPS dentro il mappale'], ['conf', 'Confini / elementi fissi coincidenti'], ['forma', 'Forma e superficie coerenti']].map(function (c) { var on = s['r_' + c[0]]; return '<button class="chip' + (on ? ' sel' : '') + '" data-a="rec" data-v="' + c[0] + '"' + (on ? ' style="background:#2e5339"' : '') + '>' + (on ? '&#10003; ' : '') + c[1] + '</button>'; }).join('') + '</div>'
    + '<label class="f">Uso del suolo al 2008 (da ortofoto)</label><select data-a="uso">' + USI.map(function (u) { return '<option' + (s.uso === u ? ' selected' : '') + ' value="' + esc(u) + '">' + (u || '— non valutato —') + '</option>'; }).join('') + '</select>'
    + '<label class="f">Misura del perimetro</label>';
  if (TR && TR.i === UI.i) h += '<div class="box"><b>Registrazione in corso…</b><br><span id="trkinfo">' + TR.pts.length + ' punti</span></div><button class="btn red" style="width:100%" data-a="trkstop">&#9632; Chiudi e calcola area</button>';
  else { h += '<button class="btn sec" style="width:100%" data-a="trkstart">&#128099; Cammina il perimetro e misura l\'area</button>';
    if (s.trk) h += '<div class="box">Area misurata <b>' + s.trk.ha.toFixed(2) + ' ha</b> vs catastale ' + d.gha.toFixed(2) + ' ha (' + (s.trk.ha >= d.gha ? '+' : '') + ((s.trk.ha / d.gha - 1) * 100).toFixed(1) + ' %) — dichiarata ' + d.ha.toFixed(2) + ' ha<br><small>' + s.trk.n + ' punti; il GPS del telefono ha circa ±3-5 m: sotto il 10 % è coerente.</small></div>'; }
  h += '<label class="f">Note</label><textarea data-a="note" placeholder="Es. stoppie di sorgo, riseminato a erba medica, fosso lato nord…">' + esc(s.note || '') + '</textarea>'
    + '<label class="f">Foto</label><div class="ph" id="phs"></div>'
    + (s.ts ? '<div class="sub" style="margin-top:8px">Ultimo aggiornamento: ' + new Date(s.ts).toLocaleString('it-IT') + '</div>' : '')
    + '<button class="btn sec" style="width:100%;margin-top:10px" data-a="clear">Azzera questa particella</button>';
  $('body').innerHTML = h;
  var ph = await pList(P.key + '|' + d.pid), el = $('phs'); if (!el || UI.view !== 'detail') return;
  ph.forEach(function (p) { var u = URL.createObjectURL(p.blob), dv = document.createElement('div'); dv.innerHTML = '<img src="' + u + '"><button data-a="pdel" data-id="' + p.id + '">×</button>'; el.appendChild(dv); });
  if (!ph.length) el.innerHTML = '<span class="sub">Nessuna foto</span>';
}
function openDetail(i) {
  var d = F[i]; UI.az = d.az; UI.i = i; UI.view = 'detail'; selected = i; UI.manual = true; follow = false; restyle();
  if (hi !== 1) setSheet(1);
  map.fitBounds(polys[i].getBounds(), { maxZoom: 19, paddingTopLeft: [30, 110], paddingBottomRight: [70, Math.round(innerHeight * H[1]) + 20] });
  renderAll();
}

/* ======================= foto ======================= */
$('cam').onchange = function () {
  var f = this.files[0]; this.value = ''; if (!f || UI.i < 0) return;
  var i = UI.i, d = F[i], snap = me ? { lat: me.lat, lon: me.lon, acc: me.acc } : null;
  createImageBitmap(f).then(function (bm) {
    var sc = Math.min(1, 1600 / Math.max(bm.width, bm.height)), w = Math.round(bm.width * sc), h = Math.round(bm.height * sc);
    var c = document.createElement('canvas'); c.width = w; c.height = h; var x = c.getContext('2d'); x.drawImage(bm, 0, 0, w, h);
    var fs = Math.max(14, Math.round(w / 38)), lines = [AZ[d.az].nome + ' · ' + label(d), new Date().toLocaleString('it-IT') + (snap ? '  ·  ' + snap.lat.toFixed(6) + ', ' + snap.lon.toFixed(6) + ' ±' + Math.round(snap.acc) + ' m' : '  ·  GPS non attivo')];
    x.fillStyle = 'rgba(0,0,0,.55)'; x.fillRect(0, h - fs * 2.7, w, fs * 2.7); x.fillStyle = '#fff'; x.font = 'bold ' + fs + 'px sans-serif';
    lines.forEach(function (t, k) { x.fillText(t, fs * .5, h - fs * 1.55 + k * fs * 1.2); });
    c.toBlob(function (b) { pAdd({ pk: P.key + '|' + d.pid, f: i, blob: b, ts: Date.now(), lat: snap && snap.lat, lon: snap && snap.lon, acc: snap && snap.acc }).then(function () {
      var s = S(i); s.ts = Date.now(); persist(i); toast('Foto salvata'); if (UI.view === 'detail' && UI.i === i) renderDetail(); }, function () { toast('Impossibile salvare la foto (spazio?)'); }); }, 'image/jpeg', .82);
  }, function () { toast('Foto non leggibile'); });
};

/* ======================= perimetro a piedi ======================= */
function trkStart() { if (!gpsOn) gpsToggle(); TR = { i: UI.i, pts: [], line: L.polyline([], { color: '#facc15', weight: 4 }).addTo(map) }; toast('Cammina lungo il confine: i punti si registrano da soli'); renderDetail(); }
function trkStop() { if (!TR) return; var t = TR; TR = null;
  if (t.pts.length < 4) { map.removeLayer(t.line); toast('Troppo pochi punti per calcolare un\'area'); if (UI.view === 'detail') renderDetail(); return; }
  var ha = areaHa(t.pts); S(t.i).trk = { ha: ha, n: t.pts.length }; S(t.i).ts = Date.now(); persist(t.i);
  t.line.setLatLngs(t.pts.concat([t.pts[0]]).map(function (z) { return [z[1], z[0]]; })); if (UI.view === 'detail' && UI.i === t.i) renderDetail(); }

/* ======================= eventi ======================= */
document.addEventListener('click', function (ev) {
  var t = ev.target.closest('[data-a]'); if (!t) return; var a = t.getAttribute('data-a'), s, i = UI.i;
  if (a === 'az') { selectAz(+t.getAttribute('data-v')); }
  else if (a === 'open') openDetail(+t.getAttribute('data-i'));
  else if (a === 'back') { UI.view = 'list'; selected = -1; restyle(); if (UI.az >= 0) fitAz(UI.az); renderAll(); }
  else if (a === 'sort') { if (!me && !sortNear) { toast('Attiva il GPS per ordinare per vicinanza'); return; } sortNear = !sortNear; renderList(); }
  else if (a === 'prev' || a === 'next') { var ps = AZ[F[i].az].ps, k = ps.indexOf(F[i]); openDetail(ps[(k + (a === 'next' ? 1 : -1) + ps.length) % ps.length].i); }
  else if (a === 'esito') { s = S(i); var v = t.getAttribute('data-v'); s.esito = (s.esito === v) ? '' : v; s.ts = Date.now(); if (!s.esito) delete s.esito; persist(i); restyle(); renderAll(); }
  else if (a === 'rec') { s = S(i); var k2 = 'r_' + t.getAttribute('data-v'); s[k2] = !s[k2]; s.ts = Date.now(); persist(i); renderDetail(); }
  else if (a === 'sample') proposeSample();
  else if (a === 'plan') { s = S(i); s.plan = !s.plan; persist(i); restyle(); renderDetail(); }
  else if (a === 'photo') $('cam').click();
  else if (a === 'pdel') { if (confirm('Eliminare la foto?')) pDel(+t.getAttribute('data-id')).then(renderDetail); }
  else if (a === 'trkstart') trkStart();
  else if (a === 'trkstop') trkStop();
  else if (a === 'clear') { if (!confirm('Azzerare esito, note e misure di questa particella? Le foto restano.')) return; delete ST[i]; persist(i); restyle(); renderAll(); }
});
document.addEventListener('change', function (ev) { var t = ev.target; if (t.getAttribute && t.getAttribute('data-a') === 'uso') { var s = S(UI.i); s.uso = t.value; s.ts = Date.now(); persist(UI.i); } });
document.addEventListener('input', function (ev) { var t = ev.target; if (t.getAttribute && t.getAttribute('data-a') === 'note') { var s = S(UI.i); s.note = t.value; s.ts = Date.now(); persist(UI.i); } });

/* ======================= esportazione (zip senza compressione) ======================= */
var CRCT = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = CRCT[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function makeZip(entries) {
  var enc = new TextEncoder(), parts = [], cen = [], off = 0, now = new Date(), cs = 0;
  var dt = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), dd = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  entries.forEach(function (e) {
    var nm = enc.encode(e.name), crc = crc32(e.data), sz = e.data.length;
    var lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(10, dt, true); lh.setUint16(12, dd, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, sz, true); lh.setUint32(22, sz, true); lh.setUint16(26, nm.length, true);
    parts.push(lh.buffer, nm, e.data);
    var ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(12, dt, true); ch.setUint16(14, dd, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, sz, true); ch.setUint32(24, sz, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    cen.push(ch.buffer, nm); cs += 46 + nm.length; off += 30 + nm.length + sz;
  });
  var end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, cs, true); end.setUint32(16, off, true);
  return new Blob(parts.concat(cen, [end.buffer]), { type: 'application/zip' });
}
function slug(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
async function buildExport() {
  var photos = (await pAllPack(P.key)).sort(function (a, b) { return a.ts - b.ts; }), byI = {}, entries = [], cnt = {}, blobByFile = {};
  for (var k = 0; k < photos.length; k++) { var p = photos[k], d = F[p.f]; if (!d) continue;
    cnt[p.f] = (cnt[p.f] || 0) + 1;
    var fn = 'foto/' + slug(AZ[d.az].nome) + '/Fg' + d.foglio + '_Mapp' + slug(d.mappale) + '_' + cnt[p.f] + '.jpg';
    blobByFile[fn] = p.blob;
    entries.push({ name: fn, data: new Uint8Array(await p.blob.arrayBuffer()) });
    (byI[p.f] = byI[p.f] || []).push({ file: fn, ts: p.ts, lat: p.lat || null, lon: p.lon || null, acc: p.acc || null }); }
  var out = { formato: 1, app: APP_VERSION, pacchetto: P.key, titolo: P.title, esportato: new Date().toISOString(), quota: QUOTA,
    totale_ha: totHa(), visitati_ha: visHa(), aziende: AZ.map(function (a) { var v0 = AZV[a.id] || {}; return { nome: a.nome, ha_contratto: v0.hc != null ? v0.hc : null, t_consegnate: v0.t != null ? v0.t : null, resa_t_ha: resaOf(v0) != null ? +resaOf(v0).toFixed(2) : null, particelle: a.ps.map(function (d) { var s = ST[d.i] || {};
      return { comune: d.comune, foglio: d.foglio, mappale: d.mappale, gruppo: d.gruppo, label: d.label, ha: d.ha, ha_catasto: d.gha, lat: d.lat, lon: d.lon,
        esito: s.esito || '', esito_testo: s.esito ? E(s.esito)[1] : '', visitata: visited(d), campione: !!s.plan, gps_dentro: !!s.r_gps, confini: !!s.r_conf, forma: !!s.r_forma,
        uso_2008: s.uso || '', area_misurata_ha: s.trk ? s.trk.ha : null, note: s.note || '', aggiornato: s.ts ? new Date(s.ts).toISOString() : '', foto: byI[d.i] || [] }; }) }; }) };
  entries.unshift({ name: 'esiti.json', data: new TextEncoder().encode(JSON.stringify(out, null, 1)) });
  /* Excel e Word pronti da allegare al pack, dentro lo stesso zip */
  var base = String(P.title).replace(/[\\\/:*?"<>|]+/g, '-') + ' - esiti verifica terreni', rep = '';
  try { entries.unshift({ name: base + '.xlsx', data: new Uint8Array(await buildXlsx(out).arrayBuffer()) }); } catch (e) { rep += ' Excel non generato: ' + (e && e.message || e) + '.'; }
  try { entries.unshift({ name: base + '.docx', data: new Uint8Array(await (await buildDocx(out, blobByFile)).arrayBuffer()) }); } catch (e) { rep += ' Word non generato: ' + (e && e.message || e) + '.'; }
  return { blob: makeZip(entries), warn: rep };
}
var READY = null;
async function deliver(r) {
  var f = new File([r.blob], r.name, { type: 'application/zip' });
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    try { await navigator.share({ files: [f], title: P.title }); READY = null; return true; }
    catch (e) { if (e && e.name === 'AbortError') return true; if (e && e.name === 'NotAllowedError') return false; }
  }
  var a = document.createElement('a'); a.href = URL.createObjectURL(r.blob); a.download = r.name; document.body.appendChild(a); a.click(); a.remove();
  toast('File salvato in Download: ' + r.name, 6000); READY = null; return true;
}
async function exportAll() {
  toast('Preparo Excel, Word e foto… può richiedere un minuto', 60000);
  try {
    var r = await buildExport(); r.name = 'Esiti_' + slug(P.title) + '_' + new Date().toISOString().slice(0, 10) + '.zip';
    if (r.warn) alert('Attenzione:' + r.warn + ' Gli esiti (esiti.json) e le foto sono comunque nello zip.');
    READY = r;
    if (!(await deliver(r))) { toast('Esportazione pronta: tocca «Condividi»', 6000); openMenu(); }
    else $('toast').style.display = 'none';
  } catch (e) { toast('Esportazione non riuscita: ' + (e && e.message || e), 8000); }
}
function summary() {
  var n = 0, out = P.title + '\n'; F.forEach(function (d) { var s = ST[d.i] || {}; if (!s.esito) return; n++; out += AZ[d.az].nome + ' — ' + label(d) + ' — ' + E(s.esito)[1] + (s.uso ? ' — uso 2008: ' + s.uso : '') + (s.note ? ' — ' + s.note : '') + '\n'; });
  return out + '\nVerificate ' + n + ' su ' + F.length + '. Superficie visitata ' + visHa().toFixed(2) + ' ha su ' + totHa().toFixed(2) + ' (' + (visHa() / totHa() * 100).toFixed(1) + '%, obiettivo 20%).';
}

/* ======================= importazione pacchetto ======================= */
function b64blob(b64, mime) { var bin = atob(b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: mime }); }
async function readPack(file) {
  var head = new Uint8Array(await file.slice(0, 2).arrayBuffer()), text;
  if (head[0] === 0x1f && head[1] === 0x8b) text = await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  else text = await file.text();
  return JSON.parse(text);
}
async function importPack(file) {
  toast('Importazione in corso… non chiudere l\'app', 60000);
  try {
    var j = await readPack(file); if (!j.key || !j.aziende) throw new Error('file non valido');
    var old = await dbGet('packs', j.key), assets = j.assets || {}; delete j.assets;
    var names = Object.keys(assets), tx = DB.transaction(['assets', 'packs'], 'readwrite'), as = tx.objectStore('assets');
    names.forEach(function (n) { as.put(b64blob(assets[n], /\.png$/.test(n) ? 'image/png' : 'image/jpeg'), j.key + '|' + n); });
    tx.objectStore('packs').put(j);
    await new Promise(function (res, rej) { tx.oncomplete = res; tx.onerror = function () { rej(tx.error); }; tx.onabort = function () { rej(tx.error); }; });
    Object.keys(urlCache).forEach(function (k) { if (k.indexOf(j.key + '|') === 0) { URL.revokeObjectURL(urlCache[k]); delete urlCache[k]; } });
    await loadPack(j.key); toast(old ? 'Pacchetto aggiornato (esiti e foto mantenuti)' : 'Pacchetto importato: ' + j.aziende.length + ' aziende', 5000);
  } catch (e) { toast('Importazione non riuscita: ' + (e && e.message || e), 7000); }
}
$('imp').onchange = function () { var f = this.files[0]; this.value = ''; if (f) importPack(f); };

/* ======================= caricamento pacchetto ======================= */
var PALETTE = ['#e6194B', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#0891b2', '#d946ef', '#65a30d', '#0f766e', '#9A6324'];
async function loadPack(key) {
  var meta = await dbGet('packs', key); if (!meta) return showEmpty();
  P = meta; AZ = []; F = []; ST = {}; AZV = {};
  (await dbAllPrefix('state', key + '|az|')).forEach(function (kv) { AZV[kv[0].slice(key.length + 4)] = kv[1]; });
  meta.aziende.forEach(function (a, k) {
    var az = { id: a.id, nome: a.nome, color: PALETTE[k % PALETTE.length], pano: a.pano || null, ps: [] };
    (a.particelle || []).forEach(function (p) {
      var d = Object.assign({}, p); d.i = F.length; d.az = k; d.pid = a.id + '/' + p.comune + '/' + p.foglio + '/' + p.mappale;
      d.ring = d.geometry.coordinates[0]; d.gha = areaHa(d.ring); az.ps.push(d); F.push(d); });
    AZ.push(az);
  });
  (await dbAllPrefix('state', key + '|')).forEach(function (kv) { var pid = kv[0].slice(key.length + 1); for (var i = 0; i < F.length; i++) if (F[i].pid === pid) { ST[i] = kv[1]; break; } });
  var ui = await dbGet('kv', 'ui');
  UI = (ui && ui.pack === key) ? Object.assign({ az: -1, i: -1, view: 'az', sheet: 1 }, ui) : { az: -1, i: -1, view: 'az', sheet: 1 };
  UI.manual = false;
  if (UI.view === 'detail' && !F[UI.i]) UI.view = 'az';
  if (UI.view === 'list' && !AZ[UI.az]) UI.view = 'az';
  await dbPut('kv', key, 'cur');
  $('ttl').textContent = P.title;
  buildPolys(); buildOverlayList();
  if (UI.view === 'detail') { selected = UI.i; openDetail(UI.i); }
  else if (UI.view === 'list') { selectAz(UI.az); }
  else { fitAll(); }
  restyle(); setSheet(UI.sheet == null ? 1 : UI.sheet); renderAll(); setTimeout(ensureOverlays, 150);
  try { if (navigator.geolocation && !gpsOn) gpsToggle(); } catch (e) { }   // il GPS parte anche subito dopo la prima importazione
}
function showEmpty() {
  P = null; AZ = []; F = []; $('chips').innerHTML = ''; $('prog').textContent = 'Nessun pacchetto audit caricato'; $('ttl').textContent = 'Campo terreni';
  $('body').innerHTML = '<div class="empty"><b>Nessun pacchetto audit.</b><br>Prepara il pacchetto in ufficio, mandalo al telefono con Quick Share e tocca il pulsante: l\'app lo salva e poi funziona senza rete.</div>'
    + '<button class="btn" style="width:100%" data-m="import">&#128230; Importa pacchetto audit (.vtpack)</button>';
  setSheet(1);
}

/* ======================= menu ======================= */
var OFF = 'verifica in corso…', installEv = null;
window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEv = e; });
async function openMenu() {
  var packs = await rq(st('packs').getAll()), est = '';
  try { if (navigator.storage && navigator.storage.estimate) { var q = await navigator.storage.estimate(); est = ' · spazio usato ' + Math.round(q.usage / 1048576) + ' MB'; } } catch (e) { }
  var pers = false; try { pers = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) { }
  var h = '<b style="font-size:17px">Menu</b>'
    + '<label class="tg"><input type="checkbox" data-o="fill"' + (OPT.fill ? ' checked' : '') + '> Colora le particelle</label>'
    + '<label class="tg"><input type="checkbox" data-o="cat"' + (OPT.cat ? ' checked' : '') + '> Linee e numeri del catasto</label>'
    + '<label class="tg"><input type="checkbox" data-o="lab"' + (OPT.lab ? ' checked' : '') + '> Numeri di mappale sulla mappa</label>'
    + '<label class="tg"><input type="checkbox" data-o="online"' + (OPT.online ? ' checked' : '') + '> Sfondo satellite online (solo se c\'è rete)</label>';
  if (READY) h += '<button class="btn blue" data-m="shareready">&#128228; Condividi l\'esportazione pronta (' + Math.round(READY.blob.size / 1048576) + ' MB)</button>';
  if (P) h += '<button class="btn" data-m="exp">&#128228; Esporta esiti e foto (zip)</button><button class="btn sec" data-m="copy">Copia riepilogo testuale</button>';
  h += '<button class="btn sec" data-m="import">&#128230; Importa pacchetto audit</button><button class="btn sec" data-m="importall">Non vedi il file? Mostra tutti i file</button>';
  if (installEv) h += '<button class="btn sec" data-m="install">Installa l\'app sul telefono</button>';
  if (packs.length) { h += '<p><b>Pacchetti nel telefono</b></p>';
    packs.forEach(function (p) { h += '<div class="lh"><button class="btn sec" style="flex:1;text-align:left;margin:0" data-m="open" data-k="' + esc(p.key) + '">' + (P && P.key === p.key ? '&#10003; ' : '') + esc(p.title) + '</button><button class="btn red" style="width:56px;margin:0" data-m="del" data-k="' + esc(p.key) + '">&#128465;</button></div>'; }); }
  h += '<button class="btn sec" data-m="close">Chiudi</button>'
    + '<p><b>Offline:</b> ' + esc(OFF) + '<br><b>Contesto sicuro (GPS):</b> ' + (window.isSecureContext ? 'sì' : 'NO — il GPS non funzionerà') + '<br><b>Memoria protetta da pulizia:</b> ' + (pers ? 'sì' : 'no') + esc(est) + '<br><b>Versione:</b> ' + APP_VERSION + '</p>'
    + '<p>Esiti, note e foto restano su questo telefono. Esportali a fine giornata e prima di eliminare un pacchetto.</p>';
  $('menuin').innerHTML = h; $('menu').classList.add('show');
}
$('bmenu').onclick = openMenu;
$('menu').addEventListener('click', async function (ev) {
  var t = ev.target;
  if (t.id === 'menu') { $('menu').classList.remove('show'); return; }
  var o = t.getAttribute && t.getAttribute('data-o'); if (o) { OPT[o] = t.checked; saveOpt(); if (o === 'online') applyOnline(); if (o === 'cat') ensureOverlays(); restyle(); return; }
  var m = t.closest && t.closest('[data-m]'); if (!m) return; var k = m.getAttribute('data-k'); m = m.getAttribute('data-m');
  if (m === 'close') $('menu').classList.remove('show');
  else if (m === 'exp') { $('menu').classList.remove('show'); exportAll(); }
  else if (m === 'shareready' && READY) { var ok = await deliver(READY); if (ok) $('menu').classList.remove('show'); else toast('Condivisione non riuscita: riprova', 4000); }
  else if (m === 'import') { $('menu').classList.remove('show'); pickPack(false); }
  else if (m === 'importall') { $('menu').classList.remove('show'); pickPack(true); }
  else if (m === 'install' && installEv) { installEv.prompt(); }
  else if (m === 'copy') { var tx = summary(); if (navigator.clipboard) navigator.clipboard.writeText(tx).then(function () { toast('Riepilogo copiato'); }, function () { alert(tx); }); else alert(tx); }
  else if (m === 'open') { $('menu').classList.remove('show'); await loadPack(k); }
  else if (m === 'del') {
    if (!confirm('Eliminare questo pacchetto con TUTTI gli esiti e le foto registrati? Hai già esportato?')) return;
    await dbDel('packs', k); await dbDelPrefix('assets', k + '|'); await dbDelPrefix('state', k + '|');
    var ph = await pAllPack(k); for (var i = 0; i < ph.length; i++) await pDel(ph[i].id);
    $('menu').classList.remove('show'); toast('Pacchetto eliminato');
    if (P && P.key === k) { var rest = await rq(st('packs').getAll()); if (rest.length) await loadPack(rest[0].key); else { await dbDel('kv', 'cur'); showEmpty(); } }
  }
});
document.addEventListener('click', function (ev) { var t = ev.target.closest('[data-m="import"]'); if (t && !$('menu').contains(t)) pickPack(false); });
var IMP_ACCEPT = $('imp').getAttribute('accept');
/* selettore file: con "accept" mirato Chrome apre direttamente i documenti, senza le scorciatoie fotocamera/registratore */
function pickPack(all) { var i = $('imp'); if (all) i.removeAttribute('accept'); else i.setAttribute('accept', IMP_ACCEPT); i.click(); }

/* ======================= avvio ======================= */
async function boot() {
  initMap();
  try { await idbOpen(); } catch (e) { $('body').innerHTML = '<div class="empty">Memoria del browser non disponibile: ' + esc(e && e.message) + '</div>'; return; }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { }
  var o = await dbGet('kv', 'opt'); if (o) OPT = Object.assign(OPT, o);
  applyOnline();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; })
      .then(function () { OFF = 'pronta: l\'app è salvata nel telefono e si apre senza rete'; })
      .catch(function (e) { OFF = 'ERRORE service worker: ' + (e && e.message ? e.message : e); });
  } else OFF = 'NON disponibile (indirizzo non sicuro)';
  var cur = await dbGet('kv', 'cur');
  if (cur && await dbGet('packs', cur)) await loadPack(cur);
  else { var all = await rq(st('packs').getAll()); if (all.length) await loadPack(all[0].key); else showEmpty(); }
  /* il GPS parte da solo, come nella versione precedente */
  try { if (P && navigator.geolocation && !gpsOn) gpsToggle(); } catch (e) { }
}
boot();
