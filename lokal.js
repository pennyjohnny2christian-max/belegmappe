// Belegmappe: Speicher, Texterkennung und Sicherung. Alles läuft nur auf diesem Gerät.

/* ---------- Speicher (IndexedDB) ---------- */
const Lokal = (() => {
  const auf = new Promise((ok, no) => {
    const r = indexedDB.open('belegmappe', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('dok'); r.result.createObjectStore('datei'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(Error('Der Speicher auf diesem Handy ist nicht verfügbar. Im privaten Modus geht es nicht.'));
  });
  auf.catch(() => {});
  const tu = async (lager, art, f) => {
    const d = await auf;
    return new Promise((ok, no) => {
      const t = d.transaction(lager, art), r = f(t.objectStore(lager));
      t.oncomplete = () => ok(r.result);
      t.onabort = t.onerror = () => no(t.error?.name === 'QuotaExceededError' ? { code: 'quota_or_state' } : Error('Speichern fehlgeschlagen. Bitte noch einmal versuchen.'));
    });
  };
  const hoerer = new Set(), melden = () => hoerer.forEach(f => f());
  const doc = p => ({
    get: () => tu('dok', 'readonly', s => s.get(p)),
    set: async v => { await tu('dok', 'readwrite', s => s.put(v, p)); melden(); },
    update: async v => { const alt = await tu('dok', 'readonly', s => s.get(p)); await tu('dok', 'readwrite', s => s.put({ ...alt, ...v }, p)); melden(); },
    delete: async () => { await tu('dok', 'readwrite', s => s.delete(p)); melden(); },
    onSnapshot(f, weh) { const g = () => tu('dok', 'readonly', s => s.get(p)).then(v => f({ exists: v !== undefined, data: () => v }), weh); hoerer.add(g); g(); }
  });
  const alle = async () => {
    const [k, v] = await Promise.all([tu('dok', 'readonly', s => s.getAllKeys()), tu('dok', 'readonly', s => s.getAll())]);
    return k.map((p, i) => [p, v[i]]);
  };
  const urls = new Map();
  return {
    db: { doc, alle, collection: c => ({ onSnapshot(f, weh) { const g = () => alle().then(l => f({ docs: l.filter(x => x[0].startsWith(c + '/')).map(([p, v]) => ({ id: p.slice(c.length + 1), data: () => v })) }), weh); hoerer.add(g); g(); } }) },
    assets: {
      upload: async (b, id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)) => { await tu('datei', 'readwrite', s => s.put(b, id)); return { id, sizeBytes: b.size }; },
      get: async id => { const b = await tu('datei', 'readonly', s => s.get(id)); if (!b) throw Error('Diese Datei fehlt im Speicher.'); return b; },
      delete: async id => { await tu('datei', 'readwrite', s => s.delete(id)); if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } }
    },
    // Setzt gespeicherte Bilder in <img data-blob="id"> ein
    bilder(el) {
      el.querySelectorAll('img[data-blob]').forEach(async i => {
        const id = i.dataset.blob;
        try { if (!urls.has(id)) urls.set(id, URL.createObjectURL(await this.assets.get(id))); i.src = urls.get(id); } catch { i.alt = 'Bild fehlt'; }
      });
    }
  };
})();

/* ---------- Angaben aus dem Text finden ---------- */
const Lesen = (() => {
  // [Zweck, Fach, Gewicht, Suchwörter]. Umlaute sind im Vergleich vereinfacht: ä wird a, ß wird ss.
  const WORTE = [
    ['Wohngebäudeversicherung', 'versich', 4, 'wohngebaudeversicherung|gebaudeversicherung|wohngebaude'],
    ['Hausratversicherung', 'versich', 4, 'hausratversicherung|hausrat'],
    ['Elementarversicherung', 'versich', 3, 'elementarversicherung|elementarschaden'],
    ['Schornsteinfeger', 'handwerk', 4, 'schornsteinfeger|kaminkehrer|feuerstattenschau|feuerstattenbescheid|kehrarbeiten'],
    ['Grundsteuer', 'haus', 4, 'grundsteuer'],
    ['Müllgebühren', 'haus', 4, 'abfallgebuhr|mullgebuhr|abfallentsorgung|abfallwirtschaft'],
    ['Wasser und Abwasser', 'haus', 3, 'abwasser|trinkwasser|wassergebuhr|niederschlagswasser|wasserverbrauch'],
    ['Stromrechnung', 'haus', 3, 'stromrechnung|stromlieferung|stromverbrauch|stromabrechnung|netzentgelt'],
    ['Gasrechnung', 'haus', 3, 'gasrechnung|erdgas|gasverbrauch'],
    ['Heizöl', 'haus', 4, 'heizol'],
    ['Heizungswartung', 'handwerk', 4, 'heizungswartung|wartung heizung|heizungsanlage|warmepumpe|brennerwartung'],
    ['Gartenarbeiten', 'haus', 3, 'gartenpflege|gartenarbeit|heckenschnitt|baumfallung|gartenbau'],
    ['Handwerker', 'handwerk', 2, 'handwerker|arbeitsstunden|monteurstunde|arbeitslohn|sanitar|dachdecker|malerarbeiten|elektroinstallation|installateur'],
    ['Baumarkt', 'haus', 2, 'baumarkt|obi |hornbach|bauhaus|toom|hagebau'],
    ['Hausverwaltung', 'haus', 3, 'hausgeld|hausverwaltung|wohngeldabrechnung|nebenkostenabrechnung|betriebskostenabrechnung'],
    ['Kfz-Steuer', 'fahrt', 5, 'kraftfahrzeugsteuer|kfz-steuer|kfz steuer|kraftfahrzeugsteuerbescheid'],
    ['Kfz-Versicherung', 'fahrt', 4, 'kfz-versicherung|kfz versicherung|kraftfahrtversicherung|autoversicherung|kfz-haftpflicht|kraftfahrzeugversicherung|teilkasko|vollkasko'],
    ['Tanken', 'fahrt', 2, 'tankstelle|super e10|super e5|benzin|dieselkraftstoff|diesel|zapfsaule|kraftstoff|zp '],
    ['Ladestrom Auto', 'fahrt', 3, 'ladesaule|ladevorgang|ladestation|ladekarte'],
    ['Autowerkstatt', 'fahrt', 3, 'inspektion|olwechsel|bremsbelage|reifenwechsel|kfz-werkstatt|autohaus|fahrgestellnummer|radwechsel'],
    ['Hauptuntersuchung', 'fahrt', 4, 'hauptuntersuchung|abgasuntersuchung|dekra|tuv '],
    ['Bahnticket', 'fahrt', 3, 'deutsche bahn|bahncard|db vertrieb|fahrkarte|online-ticket|deutschlandticket|jobticket|zugfahrt'],
    ['Nahverkehr', 'fahrt', 3, 'verkehrsverbund|monatskarte|einzelfahrt|verkehrsbetriebe'],
    ['Parken', 'fahrt', 3, 'parkhaus|parkschein|parkgebuhr|tiefgarage|parkticket'],
    ['Taxi', 'fahrt', 4, 'taxi'],
    ['Lehrerkalender', 'unterricht', 5, 'lehrerkalender'],
    ['Schulbuch', 'unterricht', 4, 'schulbuch|lehrbuch|lehrwerk|arbeitsheft|lehrerband|schulerband|cornelsen|westermann|klett'],
    ['Unterrichtsmaterial', 'unterricht', 4, 'unterrichtsmaterial|unterrichtsvorbereitung|kopiervorlage|arbeitsblatt|lehrermarktplatz|eduki|betzold|didaktik|lernspiel'],
    ['Fortbildung', 'unterricht', 4, 'fortbildung|teilnahmegebuhr|seminargebuhr|weiterbildung|tagungsgebuhr'],
    ['Druckerpapier', 'unterricht', 3, 'druckerpapier|kopierpapier|multifunktionspapier'],
    ['Druckerpatronen', 'unterricht', 3, 'druckerpatrone|tintenpatrone|toner|tinte '],
    ['Laminierfolien', 'unterricht', 4, 'laminier'],
    ['Bürobedarf', 'unterricht', 2, 'burobedarf|schreibwaren|bleistift|kugelschreiber|textmarker|ordner|schnellhefter|klebestift|folienstift'],
    ['Fachbuch', 'unterricht', 2, 'fachbuch|buchhandlung|taschenbuch|thalia|isbn'],
    ['Privathaftpflicht', 'versich', 3, 'privathaftpflicht|haftpflichtversicherung'],
    ['Rechtsschutzversicherung', 'sonst', 4, 'rechtsschutz'],
    ['Berufsunfähigkeitsversicherung', 'sonst', 4, 'berufsunfahigkeit'],
    ['Unfallversicherung', 'sonst', 3, 'unfallversicherung'],
    ['Lebensversicherung', 'sonst', 3, 'lebensversicherung'],
    ['Krankenversicherung', 'sonst', 2, 'krankenversicherung'],
    ['Zahnarzt', 'sonst', 3, 'zahnarzt|zahnersatz|zahnmedizin'],
    ['Arztrechnung', 'sonst', 3, 'arztrechnung|goa |privatliquidation|facharzt'],
    ['Apotheke', 'sonst', 3, 'apotheke'],
    ['Brille', 'sonst', 3, 'optiker|brillenglas|fielmann|apollo-optik'],
    ['Spende', 'spende', 4, 'zuwendungsbestatigung|spendenquittung|spende'],
    ['Gewerkschaftsbeitrag', 'sonst', 4, 'gewerkschaft|mitgliedsbeitrag'],
    ['Steuerberatung', 'sonst', 4, 'steuerberat|lohnsteuerhilfe'],
    ['Telefon und Internet', 'sonst', 3, 'telekom|vodafone|mobilfunk|dsl|internetanschluss|telefonrechnung'],
    ['Porto', 'sonst', 3, 'briefmarke|porto |deutsche post'],
    ['Computer', 'sonst', 2, 'notebook|laptop|monitor|software|tastatur']
  ];
  const norm = s => ' ' + s.toLowerCase().normalize('NFC').replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss').replace(/-\s*\n\s*/g, '').replace(/\s+/g, ' ') + ' ';
  const zweck = (text, eigene) => {
    const t = norm(text), oben = t.length * .4; let best = null;
    const pruefe = (name, fach, gew, liste) => {
      let n = 0, frueh = false;
      for (const w of liste) for (let i = t.indexOf(w); i >= 0; i = t.indexOf(w, i + w.length)) { n++; if (i < oben) frueh = true; }
      const p = n && gew * 2 + Math.min(n, 5) + (frueh ? 3 : 0);
      if (p && (!best || p > best.p)) best = { name, fach, p };
    };
    for (const e of eigene) { const w = norm(e.wort).trim(); if (w) pruefe(e.zweck || e.wort, e.fach, 100, [w]); }
    for (const [n, f, g, l] of WORTE) pruefe(n, f, g, l.split('|'));
    return best;
  };
  const ZAHL = /(?<![\d.,])(-?\s?\d{1,3}(?:[. ]\d{3})+|-?\s?\d{1,6})\s?[,.]\s?(\d{2})(?![\d.,]*\d)(?!\s?%)/g;
  const zahlen = z => [...z.matchAll(ZAHL)].map(m => Math.round(+(m[1].replace(/[.\s]/g, '') + '.' + m[2]) * 100));
  const betrag = text => {
    const zs = text.split('\n').map(z => z.trim()).filter(Boolean); let best = null;
    const R = [[/zu zahlen|zahlbetrag|zahlungsbetrag|zu uberweisen|gesamtbetrag|rechnungsbetrag|endbetrag|gesamtsumme|rechnungssumme/, 9], [/brutto|jahresbeitrag|gesamtbeitrag|jahressteuer|\bgesamt\b|\btotal\b/, 7], [/\bsumme\b|\bbetrag\b|\bbeitrag\b|festgesetzt/, 5], [/ec-?karte|girocard|kartenzahlung/, 4]];
    zs.forEach((z, i) => {
      const n = norm(z); if (/gegeben|ruckgeld|zwischensumme|versicherungssumme|deckungssumme|guthaben alt/.test(n)) return;
      let g = Math.max(0, ...R.filter(r => r[0].test(n)).map(r => r[1])); if (!g) return;
      if (/netto|mwst|ust\b|umsatzsteuer|mehrwertsteuer/.test(n) && !/brutto|inkl|einschl/.test(n)) g -= 4;
      let l = zahlen(z); if (!l.length) { l = zahlen(zs[i + 1] || ''); g -= 1; if (l.length > 1) return; }
      if (!l.length || g <= 0) return;
      const w = Math.max(...l) || l[0];
      if (!best || g > best.g || g === best.g && w >= best.w) best = { g, w };
    });
    return best ? best.w : null;
  };
  const MON = ['januar', 'februar', 'marz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
  const datum = text => {
    const zs = text.split('\n'), h = new Date(), grenze = new Date(h.getFullYear(), h.getMonth(), h.getDate() + 1); let best = null;
    zs.forEach((z, i) => {
      const n = norm(z), l = [];
      for (const m of n.matchAll(/(?<!\d)(\d{1,2})\s?[.,/]\s?(\d{1,2})\s?[.,/]\s?(20\d{2}|\d{2})(?!\d)/g)) l.push([m.index, +m[1], +m[2], +m[3]]);
      for (const m of n.matchAll(/(?<!\d)(\d{1,2})\.?\s?(januar|februar|marz|april|mai|juni|juli|august|september|oktober|november|dezember)\s?(20\d{2})/g)) l.push([m.index, +m[1], MON.indexOf(m[2]) + 1, +m[3]]);
      for (const m of n.matchAll(/(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g)) l.push([m.index, +m[3], +m[2], +m[1]]);
      for (const [ix, t, mo, j0] of l) {
        const j = j0 < 100 ? 2000 + j0 : j0, d = new Date(j, mo - 1, t);
        if (d.getDate() !== t || d.getMonth() !== mo - 1 || d >= grenze || j < h.getFullYear() - 12) continue;
        const vor = n.slice(0, ix), dav = norm(zs[i - 1] || '');
        let g = 3 - i / zs.length;
        if (/rechnungsdatum|belegdatum|ausstellungsdatum|bescheid vom|rechnung vom/.test(vor)) g += 9; else if (/datum/.test(vor)) g += 6; else if (/rechnungsdatum/.test(dav)) g += 5; else if (/, den|, $/.test(vor)) g += 3;
        if (/geburt|geb\.|fallig|zahlbar|bis |seit|beginn|ablauf|zeitraum|lieferdatum|leistungsdatum/.test(vor)) g -= 6;
        if (!best || g > best.g) best = { g, s: `${j}-${String(mo).padStart(2, '0')}-${String(t).padStart(2, '0')}` };
      }
    });
    return best && best.g > 0 ? best.s : '';
  };
  const firma = text => {
    const R = /(.*?)\s*(?<![\p{L}])(gGmbH|GmbH|mbH|AG|KG|OHG|UG|SE|GbR|e\.\s?K\.|e\.\s?V\.|VVaG|a\.\s?G\.)(?![\p{L}])/u;
    for (const z of text.split('\n').slice(0, 60)) for (const teil of z.split(/\s*[·•|*;]\s*|\s[-–—]\s|,\s/)) {
      const m = teil.match(R); if (!m) continue;
      const n = m[1].replace(/^(firma|an|rechnung von)\s+/i, '').replace(/[^\p{L}\d&.\- ]/gu, '').replace(/\s+/g, ' ').trim();
      if (n.length >= 3 && n.length <= 45 && /\p{L}{3}/u.test(n)) return n;
    }
    return '';
  };
  const finde = (text, eigene = []) => { const z = zweck(text, eigene); return { titel: z?.name || '', fach: z?.fach || '', firma: firma(text), betrag: betrag(text), datum: datum(text) }; };

  // Schatten ausgleichen: jeder Bildpunkt wird mit seiner hellen Umgebung verglichen
  const klaren = async blob => {
    const i = await createImageBitmap(blob), w = i.width, h = i.height, mach = (a, b) => { const c = document.createElement('canvas'); c.width = a; c.height = b; return [c, c.getContext('2d', { willReadFrequently: true })]; };
    const [c, x] = mach(w, h), [k, kx] = mach(Math.max(1, w >> 5), Math.max(1, h >> 5)), [g, gx] = mach(w, h);
    x.drawImage(i, 0, 0); kx.imageSmoothingQuality = 'high'; kx.drawImage(i, 0, 0, k.width, k.height); gx.imageSmoothingQuality = 'high'; gx.drawImage(k, 0, 0, w, h); i.close();
    const a = x.getImageData(0, 0, w, h), b = gx.getImageData(0, 0, w, h).data, d = a.data;
    for (let p = 0; p < d.length; p += 4) { const v = (d[p] * 3 + d[p + 1] * 6 + d[p + 2]) / 10, u = (b[p] * 3 + b[p + 1] * 6 + b[p + 2]) / 10 + 1; d[p] = d[p + 1] = d[p + 2] = Math.min(255, Math.max(0, (v / u - .35) * 420)); }
    x.putImageData(a, 0, 0); return c;
  };
  const CDN = 'https://cdn.jsdelivr.net/npm/', TV = '5.1.1';
  let arbeiter;
  const starte = () => arbeiter ??= (async () => {
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = `${CDN}tesseract.js@${TV}/dist/tesseract.min.js`; s.onload = ok; s.onerror = () => no({ code: 'offline' }); document.head.append(s); });
    return Tesseract.createWorker('deu', 1, { workerPath: `${CDN}tesseract.js@${TV}/dist/worker.min.js`, corePath: `${CDN}tesseract.js-core@${TV}`, langPath: new URL('.', location.href).href.replace(/\/$/, ''), gzip: false });
  })().catch(e => { arbeiter = null; throw e?.code ? e : { code: 'offline' }; });
  const text = async (bilder, signal) => { const w = await starte(); let t = ''; for (const b of bilder.slice(0, 4)) { if (signal?.aborted) break; t += (await w.recognize(await klaren(b))).data.text + '\n'; } return t; };
  return { finde, text };
})();

/* ---------- Sicherung als ZIP ---------- */
const Zip = (() => {
  const T = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n; });
  const crc = u => { let c = ~0; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ c >>> 8; return ~c >>> 0; };
  const kopf = (n, f) => { const v = new DataView(new ArrayBuffer(n)); f(v); return v.buffer; };
  return {
    async schreibe(dateien) { // [[name, Blob]]
      const teile = [], zentral = []; let pos = 0;
      for (const [name, blob] of dateien) {
        const n = new TextEncoder().encode(name), c = crc(new Uint8Array(await blob.arrayBuffer())), g = blob.size, start = pos;
        const rest = (v, o) => { v.setUint16(o, 0x800, true); v.setUint16(o + 2, 0, true); v.setUint16(o + 4, 0, true); v.setUint16(o + 6, 0x5821, true); v.setUint32(o + 8, c, true); v.setUint32(o + 12, g, true); v.setUint32(o + 16, g, true); v.setUint16(o + 20, n.length, true); };
        teile.push(kopf(30, v => { v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); rest(v, 6); }), n, blob); pos += 30 + n.length + g;
        zentral.push(kopf(46, v => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); rest(v, 8); v.setUint32(42, start, true); }), n);
      }
      const zg = zentral.reduce((s, x) => s + x.byteLength, 0);
      return new Blob([...teile, ...zentral, kopf(22, v => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, dateien.length, true); v.setUint16(10, dateien.length, true); v.setUint32(12, zg, true); v.setUint32(16, pos, true); })], { type: 'application/zip' });
    },
    async lies(blob) { // Map name -> Blob
      const E = Error('Das ist keine Sicherung der Belegmappe.'), ab = Math.max(0, blob.size - 65557), e = new DataView(await blob.slice(ab).arrayBuffer());
      let i = e.byteLength - 22; while (i >= 0 && e.getUint32(i, true) !== 0x06054b50) i--; if (i < 0) throw E;
      const n = e.getUint16(i + 10, true), zs = e.getUint32(i + 16, true), z = new DataView(await blob.slice(zs, zs + e.getUint32(i + 12, true)).arrayBuffer()), m = new Map(); let p = 0;
      for (let k = 0; k < n; k++) {
        if (z.getUint32(p, true) !== 0x02014b50 || z.getUint16(p + 10, true) !== 0) throw E;
        const g = z.getUint32(p + 24, true), nl = z.getUint16(p + 28, true), start = z.getUint32(p + 42, true), name = new TextDecoder().decode(new Uint8Array(z.buffer, p + 46, nl)), h = new DataView(await blob.slice(start, start + 30).arrayBuffer()), d = start + 30 + h.getUint16(26, true) + h.getUint16(28, true);
        m.set(name, blob.slice(d, d + g)); p += 46 + nl + z.getUint16(p + 30, true) + z.getUint16(p + 32, true);
      }
      return m;
    }
  };
})();
