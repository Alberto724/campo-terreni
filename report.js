'use strict';
/* Generatori di Excel (.xlsx) e Word (.docx) per l'esportazione degli esiti, interamente nel telefono.
   L'Excel e' scritto a mano (OOXML minimo); il Word usa la libreria docx (vendor/docx.js, licenza MIT),
   caricata solo al momento dell'esportazione. Autore dei file: «Alberto Perlo». */
var REP_AUTORE = 'Alberto Perlo';

function xesc(s) { return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function colL(n) { var s = ''; n++; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
function r4(x) { return Math.round(x * 10000) / 10000; }
function fmtDt(iso) { try { return iso ? new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) : ''; } catch (e) { return ''; } }
function enc(s) { return new TextEncoder().encode(s); }

function repCalc(out) {
  var tot = 0, vis = 0;
  var righe = out.aziende.map(function (a) {
    var ha = 0, v = 0, fatte = 0, foto = 0;
    a.particelle.forEach(function (p) { ha += p.ha; if (p.visitata) v += p.ha; if (p.esito) fatte++; foto += p.foto.length; });
    tot += ha; vis += v;
    return { nome: a.nome, n: a.particelle.length, fatte: fatte, ha: ha, vis: v, pct: ha ? v / ha * 100 : 0, foto: foto, hc: a.ha_contratto, t: a.t_consegnate, resa: a.resa_t_ha };
  });
  return { tot: tot, vis: vis, righe: righe };
}
function riconosc(p) { var a = []; if (p.gps_dentro) a.push('GPS dentro il mappale'); if (p.confini) a.push('confini coincidenti'); if (p.forma) a.push('forma e superficie coerenti'); return a.join(', '); }

/* ---------------- Excel ---------------- */
var X_HEAD = 1, X_TITLE = 2, X_PCT = 3, X_BOLD = 4, X_WRAP = 5, X_NUM = 6;
function cellXml(c, r, ci) {
  var v = c, s = null;
  if (c != null && typeof c === 'object') { v = c.v; s = c.s; }
  if (v == null || v === '') return '';
  var ref = colL(ci) + r, sa = s != null ? ' s="' + s + '"' : '';
  if (typeof v === 'number') return isFinite(v) ? '<c r="' + ref + '"' + sa + '><v>' + v + '</v></c>' : '';
  return '<c r="' + ref + '"' + sa + ' t="inlineStr"><is><t xml:space="preserve">' + xesc(v) + '</t></is></c>';
}
function sheetXml(rows, widths, opt) {
  opt = opt || {};
  var x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
  if (opt.freeze) x += '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>';
  x += '<cols>' + widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols><sheetData>';
  rows.forEach(function (row, ri) { x += '<row r="' + (ri + 1) + '">' + row.map(function (c, ci) { return cellXml(c, ri + 1, ci); }).join('') + '</row>'; });
  x += '</sheetData>';
  if (opt.filter) x += '<autoFilter ref="A1:' + colL(widths.length - 1) + rows.length + '"/>';
  return x + '</worksheet>';
}
function hd(arr) { return arr.map(function (t) { return { v: t, s: X_HEAD }; }); }
var STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts>'
  + '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
  + '<font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FF2E5339"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="7">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>'
  + '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function buildXlsx(out) {
  var c = repCalc(out), goal = c.tot * (out.quota || 0.2), now = new Date().toISOString();
  var hcTot = 0, tTot = 0; c.righe.forEach(function (r) { hcTot += r.hc || 0; tTot += r.t || 0; });
  var riep = [[{ v: 'Verifica terreni in campo', s: X_TITLE }], [out.titolo], ['Esportato il', fmtDt(out.esportato)], [],
    ['Superficie totale dichiarata (ha)', r4(c.tot)], ['Superficie visitata (ha)', r4(c.vis)], ['Percentuale visitata', { v: c.tot ? c.vis / c.tot : 0, s: X_PCT }],
    ['Obiettivo 20% (ha)', r4(goal)], ['Obiettivo raggiunto', c.vis >= goal - 1e-9 ? 'sì' : 'no'], [],
    hd(['Azienda', 'Particelle', 'Verificate', 'Ha dichiarati', 'Ha visitati', '% visitata', 'Foto', 'Ha a contratto', 'Tonnellate consegnate a CH4', 'Resa implicita t/ha'])];
  var nP = 0, nF = 0, nFo = 0;
  c.righe.forEach(function (r) { nP += r.n; nF += r.fatte; nFo += r.foto;
    riep.push([r.nome, r.n, r.fatte, r4(r.ha), r4(r.vis), { v: r.pct / 100, s: X_PCT }, r.foto, r.hc, r.t, r.resa]); });
  riep.push([{ v: 'Totale', s: X_BOLD }, nP, nF, r4(c.tot), r4(c.vis), { v: c.tot ? c.vis / c.tot : 0, s: X_PCT }, nFo, hcTot || null, tTot || null, (hcTot && tTot) ? Math.round(tTot / hcTot * 100) / 100 : null]);
  riep.push([], ['«Visitata» = esito registrato diverso da «Non accessibile».'],
    ['Resa implicita = tonnellate consegnate a CH4 / ha a contratto: se è molto diversa dalla resa attesa, approfondire (altre superfici, altri fornitori, dati errati).']);

  var part = [hd(['Azienda', 'Comune', 'Foglio', 'Mappale', 'Ha dichiarati', 'Ha catastali', 'Esito in campo', 'Visitata', 'In campione', 'Riconoscimento',
    'Uso suolo 2008 (ortofoto)', 'Area misurata ha', 'Note', 'N. foto', 'Aggiornato', 'Gruppo'])];
  var foto = [hd(['Azienda', 'Comune', 'Foglio', 'Mappale', 'File', 'Data e ora', 'Latitudine', 'Longitudine', 'Precisione GPS (m)'])];
  out.aziende.forEach(function (a) { a.particelle.forEach(function (p) {
    part.push([a.nome, tc(p.comune), p.foglio, p.mappale, r4(p.ha), r4(p.ha_catasto), p.esito_testo || 'non verificata', p.visitata ? 'sì' : 'no', p.campione ? 'sì' : '',
      riconosc(p), p.uso_2008, p.area_misurata_ha ? r4(p.area_misurata_ha) : null, { v: p.note, s: X_WRAP }, p.foto.length, fmtDt(p.aggiornato), p.gruppo || '']);
    p.foto.forEach(function (f) { foto.push([a.nome, tc(p.comune), p.foglio, p.mappale, f.file, new Date(f.ts).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }),
      f.lat, f.lon, f.acc ? Math.round(f.acc) : null]); }); }); });

  var sheets = [['Riepilogo', sheetXml(riep, [36, 12, 12, 14, 14, 12, 8, 14, 22, 18])],
    ['Particelle', sheetXml(part, [26, 16, 8, 9, 12, 12, 26, 9, 11, 40, 26, 12, 50, 8, 17, 30], { freeze: true, filter: true })],
    ['Foto', sheetXml(foto, [26, 16, 8, 9, 46, 17, 12, 12, 12], { freeze: true })]];
  var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('')
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>';
  var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>';
  var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
    + sheets.map(function (s, i) { return '<sheet name="' + s[0] + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets></workbook>';
  var wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('')
    + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
  var core = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + '<dc:title>' + xesc('Esiti verifica terreni - ' + out.titolo) + '</dc:title><dc:creator>' + REP_AUTORE + '</dc:creator><cp:lastModifiedBy>' + REP_AUTORE + '</cp:lastModifiedBy>'
    + '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified></cp:coreProperties>';
  var entries = [{ name: '[Content_Types].xml', data: enc(ct) }, { name: '_rels/.rels', data: enc(rels) }, { name: 'docProps/core.xml', data: enc(core) },
    { name: 'xl/workbook.xml', data: enc(wb) }, { name: 'xl/_rels/workbook.xml.rels', data: enc(wbRels) }, { name: 'xl/styles.xml', data: enc(STYLES_XML) }]
    .concat(sheets.map(function (s, i) { return { name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: enc(s[1]) }; }));
  return makeZip(entries);   // blob (zip senza compressione, valido per Office)
}

/* ---------------- Word ---------------- */
function loadScript(src) { return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error('impossibile caricare ' + src)); }; document.head.appendChild(s); }); }
async function thumbOf(blob, max) {
  var bm = await createImageBitmap(blob), sc = Math.min(1, max / Math.max(bm.width, bm.height)), w = Math.round(bm.width * sc), h = Math.round(bm.height * sc);
  var cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(bm, 0, 0, w, h);
  var b = await new Promise(function (r) { cv.toBlob(r, 'image/jpeg', .8); });
  return { data: new Uint8Array(await b.arrayBuffer()), w: w, h: h };
}
async function buildDocx(out, blobByFile) {
  if (typeof docx === 'undefined') await loadScript('vendor/docx.js');
  var d = docx, c = repCalc(out), goal = c.tot * (out.quota || 0.2);
  function P(t, o) { o = o || {}; return new d.Paragraph({ heading: o.heading, spacing: { after: 100 }, children: [new d.TextRun({ text: String(t == null ? '' : t).replace(/\s*\n\s*/g, ' '), bold: o.bold, size: o.size })] }); }
  function cell(t, head) { return new d.TableCell({ shading: head ? { type: d.ShadingType.CLEAR, fill: 'D9E7DC', color: 'auto' } : undefined,
    children: [new d.Paragraph({ children: [new d.TextRun({ text: String(t == null ? '' : t).replace(/\s*\n\s*/g, ' '), bold: !!head, size: 18 })] })] }); }
  function table(head, rows, widths) {
    return new d.Table({ width: { size: 100, type: d.WidthType.PERCENTAGE }, columnWidths: widths,
      rows: [new d.TableRow({ tableHeader: true, children: head.map(function (h) { return cell(h, true); }) })]
        .concat(rows.map(function (r) { return new d.TableRow({ children: r.map(function (x) { return cell(x, false); }) }); })) });
  }
  var ch = [P('Verifica dei terreni in campo', { heading: d.HeadingLevel.TITLE }),
    P(out.titolo + ' · rilevazione esportata il ' + fmtDt(out.esportato)),
    P('Superficie dichiarata ' + c.tot.toFixed(2) + ' ha; superficie visitata ' + c.vis.toFixed(2) + ' ha, pari al ' + (c.tot ? c.vis / c.tot * 100 : 0).toFixed(1) + '% (obiettivo 20%: ' + goal.toFixed(2) + ' ha, '
      + (c.vis >= goal - 1e-9 ? 'raggiunto' : 'non raggiunto') + '). Si considera visitata la particella con un esito registrato diverso da «Non accessibile».')];
  var rows = c.righe.map(function (r) { return [r.nome, r.n, r.fatte, r.ha.toFixed(2), r.vis.toFixed(2), r.pct.toFixed(1) + '%']; });
  var nP = 0, nF = 0; c.righe.forEach(function (r) { nP += r.n; nF += r.fatte; });
  rows.push(['Totale', nP, nF, c.tot.toFixed(2), c.vis.toFixed(2), (c.tot ? c.vis / c.tot * 100 : 0).toFixed(1) + '%']);
  ch.push(table(['Azienda', 'Particelle', 'Verificate', 'Ha dichiarati', 'Ha visitati', '% visitata'], rows));

  for (var k = 0; k < out.aziende.length; k++) {
    var a = out.aziende[k], r = c.righe[k];
    ch.push(new d.Paragraph({ children: [new d.PageBreak()] }));
    ch.push(P(a.nome, { heading: d.HeadingLevel.HEADING_1 }));
    ch.push(P(r.n + ' particelle, ' + r.fatte + ' verificate; ' + r.vis.toFixed(2) + ' ha visitati su ' + r.ha.toFixed(2) + ' ha (' + r.pct.toFixed(1) + '%).'));
    if (r.hc != null || r.t != null) ch.push(P('Quadratura con CH4: ha a contratto ' + (r.hc != null ? r.hc.toFixed(2) : 'non indicati') + '; tonnellate consegnate '
      + (r.t != null ? r.t.toFixed(2) : 'non indicate') + '; resa implicita ' + (r.resa != null ? r.resa.toFixed(2) : 'non calcolabile') + ' t/ha.'));
    ch.push(table(['Comune', 'Fg.', 'Mapp.', 'Ha', 'Esito', 'Note'], a.particelle.map(function (p) {
      var extra = [riconosc(p), p.uso_2008 ? 'uso 2008: ' + p.uso_2008 : '', p.area_misurata_ha ? 'area misurata ' + p.area_misurata_ha.toFixed(2) + ' ha' : ''];
      return [tc(p.comune), p.foglio, p.mappale, p.ha.toFixed(2), p.esito_testo || 'non verificata', [p.note].concat(extra).filter(Boolean).join('; ')];
    }), [16, 7, 9, 8, 22, 38]));
    for (var i = 0; i < a.particelle.length; i++) {
      var p = a.particelle[i]; if (!p.foto.length) continue;
      ch.push(P(tc(p.comune) + ' · Fg ' + p.foglio + ' · Mapp. ' + p.mappale, { heading: d.HeadingLevel.HEADING_3 }));
      for (var j = 0; j < p.foto.length; j += 2) {
        var kids = [];
        for (var q = j; q < Math.min(j + 2, p.foto.length); q++) {
          var bl = blobByFile[p.foto[q].file]; if (!bl) continue;
          var t = await thumbOf(bl, 1000), w = 300, h = Math.min(400, Math.round(w * t.h / t.w));
          if (kids.length) kids.push(new d.TextRun({ text: '   ' }));
          kids.push(new d.ImageRun({ type: 'jpg', data: t.data, transformation: { width: w, height: h }, altText: { title: 'Foto', description: 'Foto del mappale', name: 'foto' } }));
        }
        if (kids.length) ch.push(new d.Paragraph({ spacing: { after: 120 }, children: kids }));
      }
    }
  }
  var doc = new d.Document({ creator: REP_AUTORE, lastModifiedBy: REP_AUTORE, title: 'Esiti verifica terreni - ' + out.titolo,
    sections: [{ properties: { page: { margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 } } }, children: ch }] });
  var blob = await d.Packer.toBlob(doc);
  return blob;
}
