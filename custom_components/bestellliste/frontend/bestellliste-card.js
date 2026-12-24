/*
 * bestellliste-card – Bestellübersicht für Home Assistant (Dashboard „Bestellungen“)
 * Version 1.6.0
 *
 * Die Daten stehen NICHT in dieser Datei, sondern in der Kartenkonfiguration des
 * Dashboards (nur mit Anmeldung abrufbar). Eine Zeile je Artikel:
 *
 *   type: custom:bestellliste-card
 *   stand: "2026-11-22"          Datenstand (optional)
 *   daten: bestellungen-daten    Dashboard, in dem Korrekturen und Einstellungen gespeichert werden (optional)
 *   personen: [Anna, Ben, …]     Vorgabe, solange im Datenspeicher keine Personen eingestellt sind (optional)
 *   abgleich: sensor.bestellliste_abgleich   Status des Gmail-Abgleichs (Integration „Bestellliste“); false = kein Knopf
 *   quelle: dashboard-bestellungen           eigenes Dashboard (Standard: aus der Adresse); nach dessen Änderung
 *                                            lädt die Karte die Daten neu
 *   bestellungen:
 *     - i:   feste Zeilen-ID (eindeutig) – nötig zum Bearbeiten
 *       o:   Bestellnummer
 *       s:   Shop
 *       d:   Bestelldatum (JJJJ-MM-TT)
 *       a:   Artikel
 *       q:   Menge (Standard 1)
 *       p:   Preis der Zeile in EUR, brutto (Menge × Einzelpreis)
 *       g:   Warengruppe
 *       w:   für wen (Person)
 *       v:   versendet am            l:  geliefert am
 *       k:   reklamiert am           r:  zurückgesendet am
 *       e:   erstattet am            eb: Erstattungsbetrag in EUR (fehlt er, gilt bei e der volle Preis)
 *       x:   storniert am            n:  Notiz
 *       src: Quelle (z. B. automatisch, mail, amazon)
 *   Datumsfelder dürfen auch true sein (bekannt, aber ohne Datum).
 *
 * Datenspeicher (eigenes Dashboard, Schlüssel „bestellliste“), nur Admins können speichern:
 *   einstellungen: { zeitraum: "aktuell" | "JJJJ" | "", personen: [ … ] }
 *   korrekturen:   { "<i>": { Feld: Wert | null, _t: Zeitpunkt } }
 *   Korrekturen überschreiben die Felder der Zeile (null löscht ein Feld) und bleiben
 *   erhalten, wenn Zeilen nachgetragen werden.
 *
 * Knopf ⟳ (nur Admins, wenn der Sensor existiert): startet den Gmail-Abgleich sofort über
 * bestellliste.abgleich_starten (Integration „Bestellliste“; ohne sie die frühere Pyscript-Fassung
 * pyscript.bestellliste_abgleich_starten). Den API-Token der geplanten Aufgabe trägt man in den
 * Einstellungen ein; die Karte schickt ihn nur verschlüsselt (Token XOR Einmalschlüssel aus
 * bestellliste.schluessel_vorbereiten), damit er nicht im Ereignisverlauf von Home Assistant landet.
 *
 * Abgleich mit dem Konto (wenn „peBs Kontoauszüge“ installiert ist): Bei stornierten, zurückgesendeten und
 * reklamierten Positionen sucht die Karte über pebs_kontoauszuege.buchungen die passende Gutschrift des Shops
 * (gleicher Betrag, bis 90 Tage danach) und zeigt, ob das Geld zurück ist, noch fehlt oder gar nicht abgebucht wurde.
 */
(() => {
  const VERSION = '1.15.1';
  const HERKUNFT = 'peBs Bestellliste';
  const inHA = () => !!document.querySelector('home-assistant');
  const TAG = 'bestellliste-card';
  if (customElements.get(TAG)) return;

  const HELP = '<b>So funktioniert die Suche</b><ul>'
    + '<li>Durchsucht Artikel, Shop, Bestellnummer, Warengruppe, Person, Notiz und Status.</li>'
    + '<li><b>Datum</b>: <code>21.01.2026</code> oder <code>2026-01-21</code> – gilt für Bestell-, Liefer-, Rücksende-, Erstattungs- und Stornodatum. Teile gehen auch: <code>01.2026</code> findet den ganzen Januar.</li>'
    + '<li><b>Betrag</b>: <code>12,99</code> oder <code>12.99</code> findet Positionen mit genau diesem Preis.</li>'
    + '<li><b>Mehrere Wörter</b> müssen alle vorkommen, z.&nbsp;B. <code>skechers erstattet</code>.</li>'
    + '<li>Groß-/Kleinschreibung ist egal, Wortteile reichen: <code>matra</code> findet „Matratze“.</li>'
    + '<li>Status-Wörter: bestellt, unterwegs, geliefert, reklamiert, zurück, erstattet, storniert; <code>korrigiert</code> findet von Hand geänderte Positionen.</li>'
    + '<li>Die Suche wirkt zusammen mit den Filtern; ✕ leert das Suchfeld.</li>'
    + '</ul><b>Übersicht</b><ul>'
    + '<li>Im Kreis „Nach Person“ eine Person antippen (im Kreis oder in der Liste daneben): darunter stehen dann ihre Warengruppen. Eine Warengruppe antippen öffnet die passenden Bestellungen.</li>'
    + '<li>Nochmal antippen oder „Alle Personen“ hebt die Auswahl auf.</li>'
    + '</ul><b>Bearbeiten</b><ul>'
    + '<li>Bestellung in der Liste aufklappen: unter „Für“ eine Person antippen (gilt für die ganze Bestellung) oder bei einer Position <b>Bearbeiten</b> wählen – für Status und Daten, Warengruppe, Person, Erstattung und Notiz.</li>'
    + '<li><b>Zuordnen</b> über der Liste ordnet alle gerade angezeigten Positionen einer Person zu, z.&nbsp;B. nach Filter auf eine Warengruppe.</li>'
    + '<li>Korrekturen gelten auf allen Geräten und bleiben erhalten, wenn neue Bestellungen nachgetragen werden. „Original wiederherstellen“ nimmt sie zurück.</li>'
    + '<li>Mit „peBs Kontoauszüge“ prüft die Liste bei Stornos und Rücksendungen, ob das Geld auf dem Konto zurück ist (Filter „Erstattung fehlt laut Konto“).</li>'
    + '</ul><b>Aktualisieren</b><ul>'
    + '<li>Neue Mails holt der geplante Abgleich automatisch (z.&nbsp;B. jede Nacht). Der Knopf ⟳ oben startet ihn sofort (einmalig Start-Schlüssel in den Einstellungen eintragen); nach ein paar Minuten lädt die Liste von selbst neu.</li>'
    + '</ul>';

  const STATUS = {
    bestellt: { label: 'Bestellt', icon: 'mdi:clock-outline', color: 'var(--info-color, #039be5)' },
    unterwegs: { label: 'Unterwegs', icon: 'mdi:truck-delivery-outline', color: 'var(--info-color, #039be5)' },
    geliefert: { label: 'Geliefert', icon: 'mdi:check-circle-outline', color: 'var(--success-color, #43a047)' },
    reklamiert: { label: 'Reklamiert', icon: 'mdi:alert-circle-outline', color: 'var(--warning-color, #ffa600)' },
    zurueck: { label: 'Zurück, Erstattung offen', icon: 'mdi:keyboard-return', color: 'var(--warning-color, #ffa600)' },
    teilerstattet: { label: 'Teilweise erstattet', icon: 'mdi:cash-refund', color: 'var(--secondary-text-color, #727272)' },
    erstattet: { label: 'Erstattet', icon: 'mdi:cash-refund', color: 'var(--secondary-text-color, #727272)' },
    storniert: { label: 'Storniert', icon: 'mdi:cancel', color: 'var(--secondary-text-color, #727272)' },
  };
  const STATUS_ORDER = ['zurueck', 'reklamiert', 'unterwegs', 'bestellt', 'teilerstattet', 'erstattet', 'geliefert', 'storniert'];
  const STATUS_FILTERS = [
    ['', 'Alle Status'],
    ['offen', 'Bestellt / unterwegs'],
    ['geliefert', 'Geliefert'],
    ['reklamiert', 'Reklamiert'],
    ['zurueckgesendet', 'Zurückgesendet'],
    ['erstattung_offen', 'Erstattung offen'],
    ['erstattet', 'Erstattet'],
    ['storniert', 'Storniert'],
    ['konto_fehlt', 'Erstattung fehlt laut Konto'],
    ['konto_da', 'Erstattung auf dem Konto, nicht eingetragen'],
  ];
  const SORTS = [['neu', 'Neueste zuerst'], ['alt', 'Älteste zuerst'], ['betrag', 'Höchster Betrag']];
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const STEPS = [['d', 'Bestellt'], ['v', 'Versendet'], ['l', 'Geliefert'], ['k', 'Reklamiert'], ['r', 'Zurückgesendet'], ['e', 'Erstattet'], ['x', 'Storniert']];
  const EDIT_DATES = [['v', 'Versendet'], ['l', 'Geliefert'], ['k', 'Reklamiert'], ['r', 'Zurückgesendet'], ['e', 'Erstattet'], ['x', 'Storniert']];
  const EDITABLE = ['w', 'g', 'v', 'l', 'k', 'r', 'e', 'eb', 'x', 'n'];
  const DEFAULT_PERSONS = ['Familie'];
  const WARENGRUPPEN = ['Smart Home', 'Elektronik & Computer', 'Haushalt & Wohnen', 'Werkzeug & Baumarkt', 'Garten', 'Pool',
    'Auto & Mobilität', 'Kleidung & Schuhe', 'Drogerie & Gesundheit', 'Lebensmittel & Getränke', 'Medien & Software',
    'Freizeit, Sport & Spiel', 'Büro & Schreibwaren', 'Aquaristik & Tierbedarf', 'Abos & Verträge', 'Versand & Gebühren', 'Sonstiges'];
  const NO_CAT = 'Ohne Warengruppe';
  const NONE = '__none';
  const NO_PERSON = 'Nicht zugeordnet';
  const NO_DATE = 'ohne Datum';
  const PAGE = 30;
  const RECENT_DAYS = 14;
  const LS_KEY = 'bestellliste-card-state';
  const LS_SET = 'bestellliste-card-einstellungen';
  const LS_SYNC = 'bestellliste-card-abgleich';    // Startzeit des auf diesem Gerät gestarteten Abgleichs
  const SYNC_ENTITY = 'sensor.bestellliste_abgleich';
  const TOKEN_RE = /^sk-ant-[A-Za-z0-9_-]{20,400}$/;
  const ROUTINES_URL = 'https://claude.ai/code/routines';
  // „ um <Uhrzeit>“ bzw. „ (<Text>)“ aus dem Attribut plan des Sensors (Integration → Konfigurieren)
  const planText = (p) => { const s = String(p || '').trim(); return !s ? '' : /^\d{1,2}[:.]\d{2}$/.test(s) ? ` um ${s}` : ` (${s})`; };
  // gemeinsam für alle Karten-Instanzen der Seite: wann das eigene Dashboard geändert bzw. neu geladen wurde
  const SYNC = (typeof window !== 'undefined' && (window.__bestelllisteSync = window.__bestelllisteSync || { updAt: 0, cfgAt: 0, toasted: 0, inplaceAt: 0 })) || { updAt: 0, cfgAt: 0, toasted: 0, inplaceAt: 0 };

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isSet = (v) => v !== undefined && v !== null && v !== '' && v !== false;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const num = (v) => {
    if (!isSet(v)) return 0;
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const n = parseFloat(String(v).replace(/[\s€]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  };
  const parseAmount = (v) => {
    const s = String(v ?? '').trim();
    if (!s) return null;
    const n = Number(s.replace(/[\s€]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
  };
  const sameVal = (a, b) => {
    if (!isSet(a) || !isSet(b)) return !isSet(a) && !isSet(b);
    if (typeof a === 'number' || typeof b === 'number') {
      const x = Number(a); const y = Number(b);
      return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < 0.005;
    }
    return a === b;
  };
  const isoToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const daysAgo = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return Infinity;
    return (Date.now() - new Date(+m[1], +m[2] - 1, +m[3]).getTime()) / 86400000;
  };
  const errText = (e) => (e && (e.message || e.code) ? String(e.message || e.code) : String(e));
  const two = (n) => String(n).padStart(2, '0');
  const hhmm = (iso) => {
    const d = new Date(iso || '');
    return Number.isNaN(d.getTime()) ? '' : `${two(d.getHours())}:${two(d.getMinutes())}`;
  };
  const whenFull = (iso) => {
    const d = new Date(iso || '');
    return Number.isNaN(d.getTime()) ? '' : `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}, ${hhmm(iso)}`;
  };
  const isClaudeUrl = (u) => /^https:\/\/claude\.ai\/[^\s"'<>]+$/.test(String(u || ''));
  const lsGet = (k) => { try { return window.localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const lsSet = (k, v) => { try { window.localStorage.setItem(k, v); } catch (e) { /* egal */ } };
  const lsDel = (k) => { try { window.localStorage.removeItem(k); } catch (e) { /* egal */ } };
  const b64enc = (bytes) => { let t = ''; bytes.forEach((b) => { t += String.fromCharCode(b); }); return btoa(t); };
  const b64dec = (str) => Uint8Array.from(atob(String(str || '')), (c) => c.charCodeAt(0));
  // Karte in einer Dashboard-Konfiguration suchen (Ansichten, Abschnitte, verschachtelte Karten)
  const findCard = (node, pred, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 8) return null;
    if (pred(node)) return node;
    for (const k of ['views', 'sections', 'cards']) {
      if (Array.isArray(node[k])) {
        for (const c of node[k]) { const f = findCard(c, pred, depth + 1); if (f) return f; }
      }
    }
    return node.card ? findCard(node.card, pred, depth + 1) : null;
  };
  // HA-Meldung unten; direkt am Hauptelement, damit sie auch aus einer gerade neu angelegten Karte ankommt
  const notify = (el, message, ms) => {
    const root = document.querySelector('home-assistant');
    (root || el).dispatchEvent(new CustomEvent('hass-notification', { detail: { message, duration: ms || 4000 }, bubbles: true, composed: true }));
  };
  const F_EUR = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  const F_EUR0 = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const F_INT = new Intl.NumberFormat('de-DE');
  const eur = (v) => F_EUR.format(v || 0);
  const eurCompact = (v) => (Math.abs(v) >= 10000 ? F_EUR0 : F_EUR).format(v || 0);
  const pct = (f) => new Intl.NumberFormat('de-DE', { maximumFractionDigits: Math.abs(f) < 0.1 ? 1 : 0 }).format(f * 100) + ' %';
  const date = (v) => {
    if (v === true) return '✓';
    if (!isSet(v)) return '';
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(v);
  };

  // Zeilen aufbereiten; Korrekturen (ov) überschreiben die bearbeitbaren Felder
  function normalize(list, ov) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach((raw) => {
      if (!raw || typeof raw !== 'object') return;
      const id = isSet(raw.i) ? String(raw.i) : '';
      const fix = id && ov && ov[id] && typeof ov[id] === 'object' ? ov[id] : null;
      const r = { ...raw };
      let corr = false;
      if (fix) {
        for (const k of EDITABLE) {
          if (!has(fix, k)) continue;
          corr = true;
          if (fix[k] === null) delete r[k]; else r[k] = fix[k];
        }
      }
      r._id = id;
      r._corr = corr;
      const d = isSet(r.d) ? String(r.d) : '';
      r.q = isSet(r.q) ? num(r.q) : 1;
      r._hasPrice = isSet(r.p);
      r._p = num(r.p);
      r._year = /^\d{4}/.test(d) ? d.slice(0, 4) : NO_DATE;
      r._month = /^\d{4}-\d{2}/.test(d) ? parseInt(d.slice(5, 7), 10) : 0;
      r._g = isSet(r.g) ? String(r.g) : NO_CAT;
      r._s = isSet(r.s) ? String(r.s) : 'Unbekannter Shop';
      r._w = isSet(r.w) ? String(r.w) : '';
      r._key = isSet(r.o) ? `${r._s}|${r.o}` : `${r._s}|${d}|ohne-nr`;
      const cancelled = isSet(r.x);
      const refundKnown = isSet(r.eb);
      r._refund = cancelled ? 0 : refundKnown ? num(r.eb) : isSet(r.e) ? r._p : 0;
      r._st = cancelled ? 'storniert'
        : (isSet(r.e) || refundKnown) ? (r._refund < r._p - 0.005 ? 'teilerstattet' : 'erstattet')
          : isSet(r.r) ? 'zurueck'
            : isSet(r.k) ? 'reklamiert'
              : isSet(r.l) ? 'geliefert'
                : isSet(r.v) ? 'unterwegs' : 'bestellt';
      r._gross = cancelled ? 0 : r._p;
      r._net = r._gross - r._refund;
      r._open = r._st === 'zurueck' ? r._p : 0;
      r._isItem = r._p >= 0 && r._g !== 'Versand & Gebühren' && r._g !== 'Abos & Verträge';
      const dts = ['d', 'v', 'l', 'r', 'e', 'x'].map((k) => r[k]).filter((v) => typeof v === 'string' && v);
      const pr = r._hasPrice ? [r._p.toFixed(2), r._p.toFixed(2).replace('.', ','), eur(r._p)] : [];
      r._hay = [r.a, r._s, r.o, r._g, r._w, r.n, STATUS[r._st] ? STATUS[r._st].label : '', corr ? 'korrigiert' : '', ...dts, ...dts.map(date), ...pr]
        .filter(isSet).join(' ').toLowerCase();
      out.push(r);
    });
    return out;
  }

  function matches(r, f) {
    if (f.year && r._year !== f.year) return false;
    if (f.shop && r._s !== f.shop) return false;
    if (f.cat && r._g !== f.cat) return false;
    if (f.who && (f.who === NONE ? r._w : r._w !== f.who)) return false;
    switch (f.status) {
      case 'offen': if (r._st !== 'bestellt' && r._st !== 'unterwegs') return false; break;
      case 'geliefert': if (r._st !== 'geliefert') return false; break;
      case 'reklamiert': if (!isSet(r.k)) return false; break;
      case 'zurueckgesendet': if (!isSet(r.r)) return false; break;
      case 'erstattung_offen': if (r._st !== 'zurueck') return false; break;
      case 'erstattet': if (r._st !== 'erstattet' && r._st !== 'teilerstattet') return false; break;
      case 'storniert': if (!isSet(r.x)) return false; break;
      case 'konto_fehlt': if (!r._konto || r._konto.art !== 'fehlt') return false; break;
      case 'konto_da': if (!kontoNeu(r)) return false; break;
      default: break;
    }
    if (f.q && !f.q.split(/\s+/).every((t) => r._hay.includes(t))) return false;
    return true;
  }

  function aggregate(rows) {
    const a = { orders: new Set(), items: 0, gross: 0, refund: 0, open: 0, openCount: 0, noPrice: 0, byG: new Map(), byY: new Map(), byS: new Map(), byM: new Map(), byW: new Map() };
    const add = (map, k, r) => {
      const e = map.get(k) || { net: 0, n: 0 };
      e.net += r._net;
      if (!isSet(r.x) && r._isItem) e.n += r.q;
      map.set(k, e);
    };
    for (const r of rows) {
      a.orders.add(r._key);
      if (!isSet(r.x)) {
        if (r._isItem) a.items += r.q;
        if (!r._hasPrice) a.noPrice += 1;
      }
      a.gross += r._gross;
      a.refund += r._refund;
      a.open += r._open;
      if (r._open) a.openCount += 1;
      add(a.byG, r._g, r);
      add(a.byY, r._year, r);
      add(a.byS, r._s, r);
      add(a.byW, r._w || NONE, r);
      if (r._month) add(a.byM, r._month, r);
    }
    a.net = a.gross - a.refund;
    a.orders = a.orders.size;
    return a;
  }

  const chip = (st) => {
    const s = STATUS[st] || STATUS.bestellt;
    return `<span class="chip" style="--c:${s.color}"><ha-icon icon="${s.icon}"></ha-icon>${esc(s.label)}</span>`;
  };
  const whoChip = (w) => `<span class="chip who" style="--c:var(--primary-color)"><ha-icon icon="${w === 'Familie' ? 'mdi:account-group-outline' : 'mdi:account-outline'}"></ha-icon>${esc(w)}</span>`;
  const section = (title, body) => `<section><h3>${esc(title)}</h3>${body}</section>`;
  // ---------------------------------------------------------------- Abgleich mit dem Konto (peBs Kontoauszüge)
  const KONTO = 'pebs_kontoauszuege';
  const KONTO_IMPORT = 'sensor.pebs_kontoauszuege_letzter_import';
  const KONTO_ALIAS = { amazon: ['amazon', 'amzn'] };
  const KONTO_FUELL = ['gmbh', 'shop', 'online', 'store', 'the', 'und', 'der', 'die', 'das', 'www', 'com', 'net', 'org',
    'ag', 'se', 'co', 'kg', 'mbh', 'ltd', 'inc', 'sarl', 'versand', 'deutschland', 'germany', 'europe', 'eu'];
  const kontoText = (v) => String(v || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '');
  // Suchwort für den Shop: erstes aussagekräftiges Wort („Zalando SE“ → zalando, „Musikhaus Thomann“ → musikhaus)
  const shopWorte = (s) => {
    const w = kontoText(s).split(/[^a-z0-9]+/).filter((x) => x.length >= 3 && !KONTO_FUELL.includes(x) && !/^\d+$/.test(x));
    return w.length ? (KONTO_ALIAS[w[0]] || [w[0]]) : [];
  };
  const isoTag = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');
  const isoPlus = (iso, n) => {
    const d = new Date(`${iso}T12:00:00`);
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const tageZwischen = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 864e5);
  // Positionen, bei denen Geld zurückkommen sollte (oder schon als erstattet eingetragen ist)
  const kontoRelevant = (r) => r._hasPrice && r._p > 0 && !!isoTag(r.d) && (isSet(r.x) || isSet(r.r) || isSet(r.k) || isSet(r.e) || isSet(r.eb));
  const kontoAb = (r) => isoTag(r.x) || isoTag(r.r) || isoTag(r.k) || isoTag(r.e) || isoTag(r.d);
  const kontoErwartet = (r) => Math.round((isSet(r.eb) ? num(r.eb) : r._p) * 100) / 100;
  const kontoNeu = (r) => r._konto && r._konto.art === 'gefunden' && !isSet(r.e) && !isSet(r.eb);
  const kontoChip = (art) => art === 'fehlt'
    ? '<span class="chip" style="--c:var(--warning-color, #ffa600)"><ha-icon icon="mdi:bank-remove"></ha-icon>Erstattung fehlt laut Konto</span>'
    : '<span class="chip" style="--c:var(--success-color, #43a047)"><ha-icon icon="mdi:bank-check"></ha-icon>Geld auf dem Konto zurück</span>';
  const tile = (label, value, sub) => `<div class="tile"><div class="label">${esc(label)}</div><div class="tile-value">${esc(value)}</div>${sub ? `<div class="tile-sub">${esc(sub)}</div>` : ''}</div>`;

  function bars(entries, total, filterKey, labelFn) {
    const max = entries.reduce((m, [, e]) => Math.max(m, e.net), 0);
    return `<div class="bars">${entries.map(([k, e]) => {
      const label = labelFn ? labelFn(k) : String(k);
      const w = max > 0 && e.net > 0 ? Math.max(0.8, (e.net / max) * 100) : 0;
      const share = total > 0 ? e.net / total : 0;
      const tip = `${label}: ${eur(e.net)} netto · ${pct(share)}${e.n ? ` · ${F_INT.format(e.n)} Artikel` : ''}`;
      const inner = `<span class="b-label">${esc(label)}</span>`
        + `<span class="b-track"><span class="b-bar" style="width:${w.toFixed(2)}%"></span></span>`
        + `<span class="b-val">${e.net ? esc(eurCompact(e.net)) : '–'}</span>`
        + `<span class="b-share">${e.net && total > 0 ? esc(pct(share)) : ''}</span>`;
      return filterKey
        ? `<button type="button" class="b-row" data-filter="${filterKey}" data-value="${esc(k)}" title="${esc(tip)}" aria-label="${esc(tip)}">${inner}</button>`
        : `<div class="b-row" title="${esc(tip)}">${inner}</div>`;
    }).join('')}</div>`;
  }

  // Kreisring-Segment von Winkel a0 bis a1 (Bogenmaß, 0 = oben, im Uhrzeigersinn)
  const pt = (c, r, a) => `${(c + r * Math.sin(a)).toFixed(2)} ${(c - r * Math.cos(a)).toFixed(2)}`;
  function arcPath(c, r0, r1, a0, a1) {
    if (a1 - a0 >= 2 * Math.PI - 1e-6) {
      return `M${pt(c, r1, 0)} A${r1} ${r1} 0 1 1 ${pt(c, r1, Math.PI)} A${r1} ${r1} 0 1 1 ${pt(c, r1, 0)} Z M${pt(c, r0, 0)} A${r0} ${r0} 0 1 0 ${pt(c, r0, Math.PI)} A${r0} ${r0} 0 1 0 ${pt(c, r0, 0)} Z`;
    }
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M${pt(c, r1, a0)} A${r1} ${r1} 0 ${large} 1 ${pt(c, r1, a1)} L${pt(c, r0, a1)} A${r0} ${r0} 0 ${large} 0 ${pt(c, r0, a0)} Z`;
  }

  let HL_TERMS = [];
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function hl(text) {
    const s = String(text);
    if (!HL_TERMS.length) return esc(s);
    const re = new RegExp(`(${HL_TERMS.map(reEsc).join('|')})`, 'gi');
    return s.split(re).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
  }

  const CSS = `
    :host { display: block; }
    ha-card { overflow: hidden; }
    .wrap { container-type: inline-size; box-sizing: border-box; max-width: 1100px; margin: 0 auto; padding: 16px; color: var(--primary-text-color);
      --pc-1: #2a78d6; --pc-2: #eb6834; --pc-3: #1baf7a; --pc-4: #eda100; --pc-5: #e87ba4; --pc-6: #008300; --pc-7: #6250d6; --pc-8: #e34948; --pc-none: #d3d1c9; }
    .wrap.dark { --pc-1: #3987e5; --pc-2: #d95926; --pc-3: #199e70; --pc-4: #c98500; --pc-5: #d55181; --pc-6: #0ca30c; --pc-7: #9085e9; --pc-8: #e66767; --pc-none: #44443f; }
    .sec-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 6px; }
    .sec-head h3 { margin: 0; }
    .pie { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 10px; }
    .pie svg { display: block; width: 176px; height: 176px; }
    .pie path[data-pick] { cursor: pointer; stroke: var(--card-background-color, var(--ha-card-background, #fff)); stroke-width: 2; stroke-linejoin: round; transition: opacity .15s, filter .15s; }
    .pie.sel path[data-pick]:not(.on) { opacity: .3; }
    .pie path[data-pick].hov, .pie.sel path[data-pick].hov { opacity: 1; filter: brightness(1.1); }
    .pie-c-v { font-size: 20px; font-weight: 600; fill: var(--primary-text-color); }
    .pie-c-l { font-size: 12px; fill: var(--secondary-text-color); }
    .pie-legend { width: 100%; display: flex; flex-direction: column; gap: 2px; }
    .pie-row { all: unset; cursor: pointer; box-sizing: border-box; width: 100%; display: grid; grid-template-columns: 12px minmax(0, 1fr) auto 46px; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; }
    .pie-row:hover, .pie-row.hov { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
    .pie-row.on { background: rgba(3,169,244,.12); background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
    .pie-row.on .pie-name { font-weight: 600; }
    .pie-row:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
    .sw { width: 12px; height: 12px; border-radius: 3px; }
    .pie-name { min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .pie-val { font-size: 14px; font-weight: 500; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    .pie-share { font-size: 12px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    .top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; margin-bottom: 12px; }
    .top-r { display: flex; align-items: center; gap: 4px; }
    .title { font-size: 22px; font-weight: 600; letter-spacing: -0.01em; }
    .meta, .label, .sub, .tile-sub, .count, .i-cat, .i-dates, .i-src, .o-nr, .o-ref, .b-share, .muted, .note, .f-label, .hint, .o-tl, .i-wh, .corr { color: var(--secondary-text-color); }
    .meta { font-size: 13px; }
    .icon-btn { all: unset; cursor: pointer; display: flex; padding: 7px; border-radius: 50%; color: var(--secondary-text-color); }
    .icon-btn:hover { background: var(--secondary-background-color, rgba(127,127,127,.12)); }
    .icon-btn:focus-visible { outline: 2px solid var(--primary-color); }
    .icon-btn[aria-expanded="true"] { color: var(--primary-color); }
    .icon-btn ha-icon { --mdc-icon-size: 20px; }
    .icon-btn[disabled] { cursor: default; opacity: .5; }
    .icon-btn.spin { color: var(--primary-color); }
    .icon-btn.spin ha-icon { animation: bl-spin 1.1s linear infinite; }
    @keyframes bl-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .icon-btn.spin ha-icon { animation: none; } }
    .sync-slot { display: flex; }
    .sync-line { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 12px; padding: 7px 10px; border-radius: 8px; font-size: 13px; line-height: 1.45; border-left: 3px solid var(--c); background: rgba(127,127,127,.1); background: color-mix(in srgb, var(--c) 11%, transparent); }
    .sync-line.info { --c: var(--info-color, #039be5); }
    .sync-line.ok { --c: var(--success-color, #43a047); }
    .sync-line.warn { --c: var(--warning-color, #ffa600); }
    .sync-line.error { --c: var(--error-color, #db4437); }
    .sync-line ha-icon { --mdc-icon-size: 18px; flex: none; margin-top: 1px; color: var(--c); }
    .sync-line a, .howto a { color: var(--primary-color); }
    .sync-line a { white-space: nowrap; }
    .p-sub { margin: 16px 0 8px; padding-top: 12px; border-top: 1px solid var(--divider-color, rgba(127,127,127,.25)); font-size: 13px; font-weight: 600; }
    .sync-status { margin: 0 0 12px; font-size: 13px; line-height: 1.45; }
    .sync-status .btn.link { margin: 4px 0 0 -6px; height: 30px; }
    .sync-status .btn.link.armed { color: var(--error-color, #db4437); }
    .howto { margin: -4px 0 12px; font-size: 12px; line-height: 1.5; color: var(--secondary-text-color); }
    .howto summary { cursor: pointer; color: var(--primary-color); font-size: 13px; padding: 2px 0; }
    .howto ol { margin: 6px 0 6px; padding-left: 20px; }
    .howto li { margin-bottom: 3px; }
    input.secret { -webkit-text-security: disc; font-family: monospace; letter-spacing: .02em; }
    .msg { margin: 0 0 12px; padding: 8px 12px; border-radius: 8px; font-size: 13px; border-left: 3px solid var(--c); background: rgba(127,127,127,.1); background: color-mix(in srgb, var(--c) 12%, transparent); }
    .msg.ok { --c: var(--success-color, #43a047); }
    .msg.info { --c: var(--info-color, #039be5); }
    .msg.error { --c: var(--error-color, #db4437); }
    .panel { margin: 0 0 14px; padding: 12px 14px; border-radius: 10px; background: var(--secondary-background-color, rgba(127,127,127,.08)); }
    .p-title { margin-bottom: 10px; font-size: 14px; font-weight: 600; }
    .field, .ed-row { display: flex; flex-direction: column; gap: 5px; margin-bottom: 12px; }
    .f-label { font-size: 12px; }
    .hint { margin: -4px 0 12px; font-size: 12px; line-height: 1.4; }
    .ed-row .hint { margin: 2px 0 0; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .btn { all: unset; cursor: pointer; box-sizing: border-box; display: inline-flex; align-items: center; height: 36px; padding: 0 16px; border-radius: 8px; font-size: 14px; font-weight: 500; color: var(--primary-text-color); border: 1px solid var(--divider-color, rgba(127,127,127,.3)); }
    .btn:hover { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
    .btn.primary { color: var(--text-primary-color, #fff); background: var(--primary-color); border-color: var(--primary-color); }
    .btn.primary:hover { filter: brightness(1.08); }
    .btn.link { padding: 0 6px; border-color: transparent; color: var(--primary-color); }
    .btn[disabled] { opacity: .45; cursor: default; filter: none; }
    .btn:focus-visible, .pchip:focus-visible, .tbtn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .pchip { all: unset; cursor: pointer; box-sizing: border-box; display: inline-flex; align-items: center; min-height: 32px; padding: 4px 12px; border-radius: 999px; font-size: 13px; color: var(--primary-text-color); border: 1px solid var(--divider-color, rgba(127,127,127,.35)); }
    .pchip:hover { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
    .pchip.on { font-weight: 600; border-color: var(--primary-color); background: rgba(3,169,244,.16); background: color-mix(in srgb, var(--primary-color) 16%, transparent); }
    .pchip.ghost { color: var(--secondary-text-color); }
    .pchip.ghost.on { color: var(--primary-text-color); }
    .tbtn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 8px; font-size: 13px; font-weight: 500; color: var(--primary-color); }
    .tbtn:hover { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
    .tbtn ha-icon { --mdc-icon-size: 18px; }
    .tbtn.small { margin-left: -8px; padding: 4px 8px; }
    .tbtn[aria-expanded="true"] { background: var(--secondary-background-color, rgba(127,127,127,.12)); }
    .check { display: inline-flex; align-items: center; gap: 8px; min-height: 34px; font-size: 14px; cursor: pointer; }
    .check input { width: 18px; height: 18px; margin: 0; accent-color: var(--primary-color); }
    .tabs { display: inline-flex; gap: 2px; padding: 3px; margin-bottom: 12px; border-radius: 10px; background: var(--secondary-background-color, rgba(127,127,127,.12)); }
    .tabs button { all: unset; cursor: pointer; padding: 6px 16px; border-radius: 8px; font-size: 14px; font-weight: 500; color: var(--secondary-text-color); }
    .tabs button.active { background: var(--card-background-color, var(--ha-card-background, #fff)); color: var(--primary-text-color); box-shadow: 0 1px 2px rgba(0,0,0,.18); }
    .tabs button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 1px; }
    .filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 16px; }
    .filters .reset { grid-column: 1 / -1; }
    select, input[type=search], input[type=date], input[type=text] { box-sizing: border-box; width: 100%; min-width: 0; height: 38px; padding: 0 10px; font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--card-background-color, transparent); border: 1px solid var(--divider-color, rgba(127,127,127,.3)); border-radius: 8px; }
    input[type=date], .editor input[type=text], .panel input[type=text], .editor select, .panel select { height: 36px; }
    input:disabled { opacity: .45; }
    select:focus-visible, input:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -1px; }
    .reset { all: unset; cursor: pointer; justify-self: start; padding: 2px; font-size: 13px; color: var(--primary-color); }
    .reset[hidden] { display: none; }
    .search { position: relative; margin-bottom: 12px; }
    .search > ha-icon { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); --mdc-icon-size: 20px; color: var(--secondary-text-color); pointer-events: none; }
    .search input[type=search] { height: 44px; padding: 0 80px 0 40px; font-size: 16px; border-radius: 10px; -webkit-appearance: none; appearance: none; }
    .search input[type=search]::-webkit-search-cancel-button { display: none; }
    .search .clear, .search .help-btn { all: unset; cursor: pointer; position: absolute; top: 50%; transform: translateY(-50%); display: flex; padding: 7px; border-radius: 50%; color: var(--secondary-text-color); }
    .search .clear { right: 42px; }
    .search .help-btn { right: 6px; }
    .search .clear:hover, .search .help-btn:hover { background: var(--secondary-background-color, rgba(127,127,127,.12)); }
    .search .clear:focus-visible, .search .help-btn:focus-visible { outline: 2px solid var(--primary-color); }
    .search .clear[hidden] { display: none; }
    .search .clear ha-icon { --mdc-icon-size: 18px; }
    .search .help-btn[aria-expanded="true"] { color: var(--primary-color); }
    .search .help-btn ha-icon { --mdc-icon-size: 20px; }
    .search-help { margin: -4px 0 12px; padding: 10px 14px; border-radius: 10px; background: var(--secondary-background-color, rgba(127,127,127,.08)); font-size: 13px; line-height: 1.5; }
    .search-help[hidden] { display: none; }
    .search-help ul { margin: 6px 0 8px; padding-left: 18px; }
    .search-help ul:last-child { margin-bottom: 0; }
    .search-help li { margin: 3px 0; }
    .search-help b { font-weight: 600; }
    .search-help code { font-family: var(--code-font-family, monospace); font-size: 12px; padding: 0 4px; border-radius: 4px; background: var(--card-background-color, rgba(127,127,127,.15)); }
    mark { color: inherit; background: rgba(255, 193, 7, .35); background: color-mix(in srgb, var(--primary-color) 24%, transparent); border-radius: 3px; padding: 0 1px; }
    .hits { font-weight: 600; color: var(--primary-text-color); }
    .hero { margin: 4px 0 12px; }
    .label { font-size: 13px; }
    .hero-value { margin: 2px 0; font-size: 40px; font-weight: 600; line-height: 1.15; letter-spacing: -0.02em; }
    .sub { font-size: 13px; }
    .tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .tile { min-width: 0; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--divider-color, rgba(127,127,127,.25)); }
    .tile-value { margin-top: 2px; font-size: 18px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .tile-sub { font-size: 12px; }
    .note { display: flex; align-items: center; gap: 6px; margin-top: 10px; font-size: 13px; }
    .note ha-icon { --mdc-icon-size: 16px; }
    section { margin-top: 22px; }
    h3 { margin: 0 0 6px; font-size: 15px; font-weight: 600; }
    .bars { display: flex; flex-direction: column; gap: 2px; }
    .b-row { all: unset; box-sizing: border-box; width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto 46px; grid-template-areas: "label val share" "track track track"; align-items: center; gap: 5px 8px; padding: 7px 8px; border-radius: 8px; }
    button.b-row { cursor: pointer; }
    button.b-row:hover { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
    button.b-row:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
    .b-label { grid-area: label; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .b-val { grid-area: val; font-size: 14px; font-weight: 500; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    .b-share { grid-area: share; font-size: 12px; font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    .b-track { grid-area: track; position: relative; height: 8px; border-left: 1px solid var(--divider-color, rgba(127,127,127,.3)); }
    .b-bar { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 0 4px 4px 0; background: var(--primary-color); }
    button.b-row:hover .b-bar { filter: brightness(1.12); }
    .list-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "count sort" "tools tools"; align-items: center; gap: 4px 8px; margin-bottom: 8px; }
    .list-head .count { grid-area: count; }
    .lh-tools { grid-area: tools; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; margin-left: -10px; }
    .count { font-size: 13px; }
    .list-head select { grid-area: sort; width: auto; }
    .order > .o-wg { margin: 0 12px 10px; }
    .order > .o-verbund { margin: 0 12px 10px; }
    .order { margin-bottom: 8px; border: 1px solid var(--divider-color, rgba(127,127,127,.25)); border-radius: 12px; overflow: hidden; }
    .o-head { all: unset; cursor: pointer; box-sizing: border-box; width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto 20px; align-items: center; gap: 8px; padding: 10px 12px 4px; }
    .o-head:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
    .o-main, .o-sum { display: flex; flex-direction: column; min-width: 0; }
    .o-sum { align-items: flex-end; }
    .o-title { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .o-nr, .o-ref { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .o-net { font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .o-chev { --mdc-icon-size: 20px; color: var(--secondary-text-color); transition: transform .15s; }
    .order.open .o-chev { transform: rotate(180deg); }
    .o-chips { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px 12px 6px; }
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px 2px 6px; border-radius: 999px; font-size: 12px; line-height: 18px; color: var(--primary-text-color); background: var(--secondary-background-color, rgba(127,127,127,.12)); background: color-mix(in srgb, var(--c) 14%, transparent); }
    .chip ha-icon { --mdc-icon-size: 14px; color: var(--c); }
    .items { list-style: none; margin: 0; padding: 0 12px 6px; }
    .item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding: 8px 0; border-top: 1px solid var(--divider-color, rgba(127,127,127,.2)); }
    .i-name { font-size: 14px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .order.open .i-name { display: block; }
    .i-qty { color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
    .i-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 4px; }
    .i-cat, .i-dates, .i-note, .i-src, .i-wh { font-size: 12px; }
    .i-dates, .i-note, .i-src { margin-top: 4px; }
    .i-konto { margin-top: 4px; font-size: 12px; display: flex; gap: 4px; align-items: flex-start; color: var(--secondary-text-color); line-height: 1.35; }
    .i-konto ha-icon { --mdc-icon-size: 15px; flex: none; }
    .i-konto.ok { color: var(--success-color, #43a047); }
    .i-konto.warn { color: var(--warning-color, #ffa600); }
    .corr { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; }
    .corr ha-icon { --mdc-icon-size: 13px; }
    .i-actions { margin-top: 4px; }
    .i-price { font-size: 14px; font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
    .item.cancelled .i-name, .item.cancelled .i-price { text-decoration: line-through; color: var(--secondary-text-color); }
    .editor { grid-column: 1 / -1; box-sizing: border-box; max-width: 720px; margin: 2px 0; padding: 12px; border-radius: 10px; background: var(--secondary-background-color, rgba(127,127,127,.08)); }
    .ed-dates { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: 4px 10px; align-items: center; }
    .o-tools { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; padding: 10px 12px; border-top: 1px solid var(--divider-color, rgba(127,127,127,.2)); }
    .o-who { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .o-tl { margin-right: 2px; font-size: 13px; }
    .more { all: unset; cursor: pointer; box-sizing: border-box; display: block; width: 100%; padding: 10px; border-radius: 10px; text-align: center; font-size: 14px; font-weight: 500; color: var(--primary-color); }
    .more:hover { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
    details.pebs-hilfe { border: 1px dashed var(--divider-color, rgba(127,127,127,.35)); border-radius: 10px; padding: 6px 10px; margin: 0 0 12px; }
    details.pebs-hilfe > summary { cursor: pointer; list-style: none; display: flex; gap: 6px; align-items: center; color: var(--primary-color); font-size: 13px; font-weight: 500; }
    details.pebs-hilfe > summary::-webkit-details-marker { display: none; }
    details.pebs-hilfe > summary ha-icon { --mdc-icon-size: 18px; flex: none; }
    details.pebs-hilfe .pebs-hilfe-pfeil { margin-left: auto; transition: transform .2s; }
    details.pebs-hilfe[open] .pebs-hilfe-pfeil { transform: rotate(180deg); }
    .pebs-hilfe-text { font-size: 13px; line-height: 1.45; padding-top: 6px; color: var(--primary-text-color); }
    .pebs-hilfe-text ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
    .pebs-hilfe-text p { margin: 6px 0 0; } .pebs-hilfe-text b { font-weight: 600; }
    .none, .empty { padding: 32px 16px; text-align: center; color: var(--secondary-text-color); }
    .empty ha-icon { --mdc-icon-size: 40px; }
    .empty-title { margin: 8px 0 4px; font-size: 16px; font-weight: 600; color: var(--primary-text-color); }
    .empty-text { max-width: 440px; margin: 0 auto; font-size: 14px; line-height: 1.4; }
    @container (min-width: 600px) {
      .hero-value { font-size: 48px; }
      .b-row { grid-template-columns: minmax(120px, 30%) minmax(0, 1fr) 112px 48px; grid-template-areas: "label track val share"; row-gap: 0; }
      .b-track { height: 10px; }
      .ed-dates { grid-template-columns: repeat(2, minmax(0, .9fr) minmax(0, 1.1fr)); column-gap: 14px; }
      .panel.settings { max-width: 560px; }
      .pie { grid-template-columns: 176px minmax(0, 1fr); align-items: center; justify-items: stretch; gap: 24px; }
      .pie-legend { max-width: 520px; }
      .list-head { grid-template-columns: minmax(0, 1fr) auto auto; grid-template-areas: "count tools sort"; }
      .lh-tools { margin-left: 0; }
    }
    @container (min-width: 760px) {
      .filters { grid-template-columns: repeat(5, minmax(0, 1fr)) auto; align-items: center; }
      .filters .reset { grid-column: auto; }
    }
  `;

  // ------------------------------------------------------------------ Position halten (gleich in allen peBs-Karten)
  // Was man antippt, bleibt beim Neuzeichnen der Karte genau an seiner Stelle auf dem Bildschirm – auch wenn sie kurz
  // nachlädt (solange hält die Karte ihre Höhe). Verschwindet es (z. B. ein erledigter Eintrag), rückt das Nächste an
  // seine Stelle. Zeichnet die Karte ohne Tippen neu (neue Daten), bleibt stehen, was oben im Bild ist. Rollt man selbst
  // (Wischen, Mausrad, Tasten), tippt man außerhalb der Karte oder ändert sich die Größe des Bildes (Tastatur auf dem
  // Handy), hält der Baustein nichts mehr fest; Elemente in einem Fenster über der Seite hält er nie. Von selbst rollt
  // eine Karte nie mehr ganz nach oben: PebsPosition.zeigen(el) bringt Aufgeklapptes nur so weit ins Bild, dass sein
  // Anfang zu sehen ist ({ ganz: true }: das ganze Element, wenn es passt); nur Sprünge aus einer anderen Karte dürfen
  // mit { oben: true } an den oberen Rand. Erkannt werden Elemente am Merkmal (data-…, id, name, for, href; sonst Tag und
  // Klassen) und ihrer Nummer darunter – so übersteht der Halt das Neuzeichnen (innerHTML).
  // Einbinden: PebsPosition.anbinden(this.shadowRoot) direkt nach attachShadow; mehrfaches Anbinden schadet nicht.
  class PebsPosition {
    static anbinden(wurzel) {
      if (!wurzel || typeof MutationObserver === "undefined" || typeof wurzel.addEventListener !== "function") return null;
      let p = PebsPosition.gebunden.get(wurzel);
      if (!p) {
        try {
          p = new PebsPosition(wurzel);
        } catch (_e) {
          return null; // Tests ohne echtes DOM: ohne Halt
        }
        PebsPosition.gebunden.set(wurzel, p);
      }
      return p;
    }

    // Element ins Bild bringen, ohne zu springen: nur wenn sein Anfang nicht zu sehen ist, und nur so weit wie nötig.
    static zeigen(el, { oben = false, ganz = false, glatt = true } = {}) {
      if (!el?.isConnected || typeof el.getBoundingClientRect !== "function") return;
      for (const w of [el.shadowRoot, el.getRootNode?.()]) {
        const p = w && PebsPosition.gebunden.get(w);
        if (!p) continue;
        p.loslassen(); // die Karte will selbst dorthin – nichts mehr festhalten …
        p.frei = Date.now() + 1200; // … auch nicht beim gleich folgenden Neuzeichnen
      }
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return;
      const kopf = PebsPosition.kopf(el);
      const hoehe = window.innerHeight || document.documentElement.clientHeight || 0;
      let dy = 0;
      if (oben || r.top < kopf) dy = r.top - kopf - 8;
      else {
        // so viel vom Anfang soll zu sehen sein: ein Drittel des Bildes – mit ganz das ganze Element, wenn es passt
        const passt = ganz && r.height <= hoehe - kopf - 16;
        const anfang = passt ? r.height : Math.min(r.height, Math.max(80, (hoehe - kopf) * 0.33));
        if (r.top + anfang > hoehe) dy = Math.min(r.top + anfang - hoehe + 8, r.top - kopf - 8);
      }
      if (Math.abs(dy) >= 1) PebsPosition.rollen(el, dy, glatt);
    }

    // Unterkante der Kopfleiste von Home Assistant (Titel und Tabs) – darunter beginnt das Sichtbare
    static kopf(start) {
      let n = start;
      for (let i = 0; i < 40 && n; i += 1) {
        const host = n.getRootNode?.()?.host;
        if (!host) break;
        if (host.localName === "hui-root") {
          const r = host.shadowRoot?.querySelector(".header")?.getBoundingClientRect();
          if (r) return r.height > 0 ? Math.max(0, r.bottom) : 0;
          break;
        }
        n = host;
      }
      try {
        const h = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height"));
        return Number.isFinite(h) && h > 0 ? h : 56;
      } catch (_e) {
        return 56;
      }
    }

    // Der Bereich, in dem die Karte rollt (in Home Assistant meist die ganze Seite)
    static rollbar(start) {
      for (let n = start; n;) {
        n = n.assignedSlot || n.parentElement || n.parentNode?.host || null;
        if (!n || n === document.body || n === document.documentElement) break;
        let oy = "";
        try {
          oy = getComputedStyle(n).overflowY;
        } catch (_e) {
          oy = "";
        }
        if (["auto", "scroll", "overlay"].includes(oy) && n.scrollHeight > n.clientHeight + 1) return n;
      }
      return document.scrollingElement || document.documentElement;
    }

    // Rollen; gibt den Bereich zurück und wie weit er sich (sofort) bewegt hat
    static rollen(start, dy, glatt = false) {
      const s = PebsPosition.rollbar(start);
      const vorher = s.scrollTop;
      let ruhig = false;
      try {
        ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch (_e) {
        ruhig = false;
      }
      try {
        s.scrollBy({ top: dy, behavior: glatt && !ruhig ? "smooth" : "instant" });
      } catch (_e) {
        s.scrollTop += dy;
      }
      return { s, bewegt: s.scrollTop - vorher };
    }

    // Merkmal eines Elements, das das Neuzeichnen übersteht (leer: keins)
    static merkmal(el) {
      if (!el || el.nodeType !== 1 || !el.attributes) return "";
      const teile = [];
      for (const a of el.attributes) {
        const stark = (a.name.startsWith("data-") && !a.name.startsWith("data-pebs")) ||
          ["id", "name", "for", "href"].includes(a.name);
        if (stark && a.value.length <= 300) teile.push(`[${a.name}="${window.CSS.escape(a.value)}"]`);
      }
      if (teile.length) return el.localName + teile.join("");
      const klassen = [...(el.classList || [])].filter((k) => !/^(auf|zu|offen|aktiv|an|aus|busy|laeuft|neu|gewaehlt|markiert)$/.test(k));
      return klassen.length ? el.localName + klassen.map((k) => `.${window.CSS.escape(k)}`).join("") : "";
    }

    static global() {
      if (PebsPosition.angemeldet) return;
      PebsPosition.angemeldet = true;
      const nutzer = () => {
        const t = Date.now();
        for (const p of PebsPosition.alle) {
          if (!p.wurzel.host?.isConnected) PebsPosition.alle.delete(p); // kommt beim nächsten Tippen wieder dazu
          p.bewegt = t;
          p.loslassen();
        }
      };
      let startY = null;
      window.addEventListener("wheel", nutzer, { passive: true, capture: true });
      window.addEventListener("touchstart", (ev) => { startY = ev.touches?.[0]?.clientY ?? null; }, { passive: true, capture: true });
      window.addEventListener("touchmove", (ev) => {
        const y = ev.touches?.[0]?.clientY;
        if (startY === null || y === undefined || Math.abs(y - startY) > 10) nutzer(); // kleines Zittern beim Tippen zählt nicht
      }, { passive: true, capture: true });
      window.addEventListener("keydown", (ev) => {
        const t = ev.composedPath?.()[0];
        if (t && (t.isContentEditable || ["input", "textarea", "select"].includes(t.localName))) return;
        if (["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "].includes(ev.key)) nutzer();
      }, true);
      // Ein Tipp außerhalb einer Karte (auch auf die Bildlaufleiste) beendet ihren Halt
      window.addEventListener("pointerdown", (ev) => {
        const pfad = ev.composedPath?.() || [];
        for (const p of PebsPosition.alle) if (!pfad.includes(p.wurzel)) p.loslassen();
      }, { passive: true, capture: true });
      // Tastatur auf dem Handy, Drehen, anderes Fenster: das Bild ändert sich – der Browser rollt dann selbst
      window.addEventListener("resize", nutzer, { passive: true });
      window.visualViewport?.addEventListener("resize", nutzer, { passive: true });
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.halt = null; // nach dem Tippen: { kette, seit, ende, max, hoehe }
      this.oben = null; // ohne Tippen: was oben im Bild ist
      this.bewegt = 0;
      this.gerollt = 0;
      this.min = null;
      this.box = null;
      this.uhr = null;
      this.bild = 0;
      this.frei = 0; // bis dahin hält der Baustein nichts fest (die Karte rollt selbst, zeigen)
      const merken = (ev) => this.tippen(ev);
      wurzel.addEventListener("pointerdown", merken, true);
      wurzel.addEventListener("click", merken, true);
      wurzel.addEventListener("change", merken, true);
      wurzel.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") merken(ev); }, true);
      PebsPosition.global();
      this.zeichnenAbfangen();
      this.beob = new MutationObserver(() => this.neu());
      this.beob.observe(wurzel, { childList: true, subtree: true });
    }

    // Zeichnet die Karte alles neu (wurzel.innerHTML = …), ist die neue ha-card einen Moment lang leer. Der Browser
    // rollte dann ganz nach oben. Deshalb vorher die Höhe festhalten; neu() gibt sie wieder frei.
    zeichnenAbfangen() {
      const art = typeof ShadowRoot === "undefined" ? null : Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "innerHTML")
        || Object.getOwnPropertyDescriptor(window.Element?.prototype || {}, "innerHTML");
      if (!art?.set || !(this.wurzel instanceof ShadowRoot)) return;
      const p = this;
      Object.defineProperty(this.wurzel, "innerHTML", {
        configurable: true,
        get() { return art.get.call(this); },
        set(html) {
          const host = this.host;
          if (!p.min && host?.isConnected && host.style) {
            const h = host.getBoundingClientRect().height;
            if (h && PebsPosition.rollbar(host).scrollTop >= 1) {
              p.min = { alt: host.style.minHeight };
              host.style.minHeight = `${Math.round(h)}px`;
            }
          }
          art.set.call(this, html);
        },
      });
    }

    // Die neue ha-card, solange sie ihren Inhalt noch nicht zeigt (Lit zeichnet erst im nächsten Schritt)
    unfertig() {
      const k = this.wurzel.querySelector("ha-card");
      return k?.shadowRoot && !k.shadowRoot.querySelector("slot") ? k : null;
    }

    tippen(ev) {
      const jetzt = Date.now();
      if (ev.type !== "pointerdown" && this.halt && jetzt - this.halt.seit < 800) return; // schon gemerkt
      const host = this.wurzel.host;
      if (!host?.isConnected) return;
      const pfad = ev.composedPath?.() || [];
      const ziel = pfad.find((n) => n?.nodeType === 1 && n.getRootNode?.() === this.wurzel);
      const kette = [];
      for (let el = ziel; el && kette.length < 8; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) kette.push(k);
      }
      // Eindeutige Merkmale (data-…, id) zuerst: Klassen allein treffen nach dem Aufklappen leicht die nächste Zeile
      kette.sort((a, b) => b.sel.includes("[") - a.sel.includes("["));
      const oben = this.obenFinden();
      if (oben) kette.push(oben); // zur Not: was oben im Bild ist
      if (!kette.length) return;
      PebsPosition.alle.add(this);
      this.anschliessen();
      this.mindestEnde();
      this.halt = { kette, seit: jetzt, ende: jetzt + PebsPosition.FENSTER, max: jetzt + PebsPosition.MAX,
        hoehe: host.getBoundingClientRect().height || 0 };
      this.wecker();
    }

    eintrag(el) {
      const sel = PebsPosition.merkmal(el);
      if (!sel) return null;
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return null;
      return { sel, nr: this.nummer(el, sel), top: r.top, danach: this.nachbar(el, "nextElementSibling"),
        davor: this.nachbar(el, "previousElementSibling") };
    }

    nachbar(el, richtung) {
      let n = el[richtung];
      for (let i = 0; n && i < 6; i += 1, n = n[richtung]) {
        const sel = PebsPosition.merkmal(n);
        const r = n.getBoundingClientRect();
        if (sel && (r.height || r.width)) return { sel, nr: this.nummer(n, sel), top: r.top };
      }
      return null;
    }

    nummer(el, sel) {
      try {
        return Math.max(0, [...this.wurzel.querySelectorAll(sel)].indexOf(el));
      } catch (_e) {
        return 0;
      }
    }

    finden(sel, nr) {
      try {
        return this.wurzel.querySelectorAll(sel)[nr] || null;
      } catch (_e) {
        return null;
      }
    }

    // Nach dem Neuzeichnen (MutationObserver – noch vor dem nächsten Bild)
    neu(versuch = 0) {
      const jetzt = Date.now();
      if (this.halt && jetzt > this.halt.ende) this.loslassen(false);
      const host = this.wurzel.host;
      if (!host?.isConnected) {
        this.mindestEnde();
        return;
      }
      const karte = versuch < 5 ? this.unfertig() : null;
      if (karte) { // erst messen, wenn die ha-card fertig ist – noch vor dem nächsten Bild, notfalls im nächsten
        const weiter = () => this.neu(versuch + 1);
        if (versuch < 4) Promise.resolve(karte.updateComplete).then(weiter, weiter);
        else requestAnimationFrame(weiter);
        return;
      }
      PebsPosition.alle.add(this);
      this.anschliessen(); // ab jetzt merkt sich der Baustein beim Rollen, was oben im Bild ist
      if (jetzt < this.frei) {
        // die Karte rollt gerade selbst (zeigen) – nichts festhalten
      } else if (this.halt) {
        this.halt.ende = Math.min(this.halt.max, Math.max(this.halt.ende, jetzt + PebsPosition.NACHLAUF));
        this.mindestHalten(); // erst die Höhe halten, dann messen – sonst rollt der Browser schon nach oben
        if (this.halten(this.halt.kette, true)) this.mindestEnde();
        this.wecker();
      } else if (this.oben && jetzt - this.bewegt > 400 && jetzt - this.gerollt > 200) {
        this.halten([this.oben], false); // nicht, während die Seite noch rollt (Schwung nach dem Wischen)
      }
      if (!this.halt) this.mindestEnde();
      this.oben = this.obenFinden();
    }

    halten(kette, tipp) {
      for (const k of kette) {
        let el = this.finden(k.sel, k.nr);
        let soll = k.top;
        if (!el && k.danach) el = this.finden(k.danach.sel, k.danach.nr); // das Nächste rückt an die Stelle
        if (!el && k.davor) {
          el = this.finden(k.davor.sel, k.davor.nr);
          soll = k.davor.top;
        }
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!r.height && !r.width) continue;
        const dy = r.top - soll;
        if (Math.abs(dy) < 1) return true;
        const { s, bewegt } = PebsPosition.rollen(this.wurzel.host, dy, false);
        if (Math.abs(bewegt) >= 1 && Math.abs(el.getBoundingClientRect().top - r.top) < 0.5) {
          // bleibt beim Rollen stehen (z. B. in einem Fenster über der Seite): zurück, das Nächste versuchen
          try {
            s.scrollBy({ top: -bewegt, behavior: "instant" });
          } catch (_e) {
            s.scrollTop -= bewegt;
          }
          continue;
        }
        return true;
      }
      return !tipp;
    }

    // Was oben im Bild ist (nur wenn die Karte oben aus dem Bild ragt)
    obenFinden() {
      const host = this.wurzel.host;
      if (!host?.isConnected || typeof this.wurzel.elementFromPoint !== "function") return null;
      const kopf = PebsPosition.kopf(host);
      const h = host.getBoundingClientRect();
      if (h.top >= kopf || h.bottom <= kopf + 20) return null;
      const x = Math.min(Math.max(h.left + h.width / 2, 1), (window.innerWidth || 1) - 1);
      let el = this.wurzel.elementFromPoint(x, kopf + 12);
      for (; el && el.getRootNode?.() === this.wurzel; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) return k;
      }
      return null;
    }

    anschliessen() {
      const s = PebsPosition.rollbar(this.wurzel.host);
      if (s === this.box) return;
      const auf = s === document.scrollingElement || s === document.documentElement ? window : s;
      if (this.box) (this.box === document.scrollingElement || this.box === document.documentElement ? window : this.box)
        .removeEventListener("scroll", this.beimRollen);
      this.beimRollen = this.beimRollen || (() => {
        this.gerollt = Date.now();
        if (this.bild) return;
        this.bild = requestAnimationFrame(() => {
          this.bild = 0;
          if (!this.halt) this.oben = this.obenFinden();
        });
      });
      auf.addEventListener("scroll", this.beimRollen, { passive: true });
      this.box = s;
    }

    mindestHalten() {
      const host = this.wurzel.host;
      if (this.min || !host?.style || !this.halt?.hoehe) return;
      this.min = { alt: host.style.minHeight };
      host.style.minHeight = `${Math.round(this.halt.hoehe)}px`;
    }

    mindestEnde() {
      const host = this.wurzel.host;
      if (!this.min) return;
      if (host?.style) host.style.minHeight = this.min.alt;
      this.min = null;
    }

    wecker() {
      clearTimeout(this.uhr);
      const h = this.halt;
      if (!h) return;
      this.uhr = setTimeout(() => {
        if (this.halt === h && Date.now() >= h.ende) this.loslassen();
        else if (this.halt === h) this.wecker();
      }, Math.max(50, h.ende - Date.now() + 20));
    }

    loslassen(freigeben = true) {
      this.halt = null;
      clearTimeout(this.uhr);
      if (freigeben) this.mindestEnde();
    }
  }
  PebsPosition.gebunden = new WeakMap();
  PebsPosition.alle = new Set();
  PebsPosition.angemeldet = false;
  PebsPosition.FENSTER = 2500; // so lange nach dem Tippen hält der Baustein fest …
  PebsPosition.NACHLAUF = 1500; // … und nach jedem Neuzeichnen noch so lange (die Antwort des Diensts kommt später) …
  PebsPosition.MAX = 10000; // … höchstens aber so lange

  // ------------------------------------------------------------------ Rückmeldung beim Speichern (gleich in allen peBs-Karten)
  // Der gedrückte Knopf blinkt „Wird gespeichert …“, danach steht dort „✓ Gespeichert“ oder „✗ Nicht gespeichert“ mit dem
  // Grund darunter. Der Zustand hängt am Merkmal des Knopfs (Aktion, Formular, Kennung, Beschriftung) und übersteht so
  // das Neuzeichnen der Karte. arbeit() meldet: false = nicht gespeichert, Text = nicht gespeichert mit Grund,
  // Fehler werfen = nicht gespeichert mit Fehlertext, null = abgebrochen bzw. Rückfrage (keine Anzeige),
  // alles andere = gespeichert.
  class PebsSpeichern {
    constructor(wurzel) {
      this.wurzel = wurzel;
      this.stand = null;
      this.geaendert = new Set();
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsSpeichern.STIL);
        wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
      } catch (e) {
        /* ohne eigenen Stil: nur der Text am Knopf wechselt */
      }
      this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
    }

    static merkmal(knopf) {
      const attr = (el) => [...el.attributes]
        .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name))
        .map((a) => `${a.name}=${a.value}`).join(",");
      const teile = [`${knopf.tagName}[${attr(knopf)}]`];
      const form = knopf.closest("form");
      if (form) {
        teile.push(`form[${attr(form)}]`);
        form.querySelectorAll('input[type="hidden"]').forEach((i) => teile.push(`${i.name}=${i.value}`));
      }
      for (let el = knopf.parentElement; el; el = el.parentElement) {
        const d = el.dataset || {};
        if (el !== form && (d.id || d.key || d.uid)) {
          teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
          break;
        }
      }
      teile.push(knopf._pebsSp ? knopf._pebsSp.text : (knopf.textContent || "").trim());
      return teile.join("|");
    }

    // arbeit ausführen und den Stand am Knopf zeigen; texte: {laeuft, ok, fehler} ersetzt die Standardtexte
    async speichern(knopf, arbeit, texte = {}) {
      if (!knopf || !knopf.isConnected) return arbeit();
      const merkmal = PebsSpeichern.merkmal(knopf);
      if (this.stand && this.stand.merkmal === merkmal && this.stand.phase === "laeuft") return undefined; // läuft schon
      this.beenden();
      const s = {
        merkmal, phase: "laeuft", grund: "",
        texte: { laeuft: "Wird gespeichert …", ok: "✓ Gespeichert", fehler: "✗ Nicht gespeichert", ...texte },
      };
      this.stand = s;
      this.anwenden();
      const beginn = Date.now();
      let ergebnis;
      let grund = "";
      try {
        ergebnis = await arbeit();
      } catch (e) {
        ergebnis = false;
        grund = String(e?.message || e || "");
      }
      if (ergebnis === null && !grund) {
        if (this.stand === s) this.beenden();
        return null;
      }
      if (typeof ergebnis === "string") grund = ergebnis;
      const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
      const rest = 450 - (Date.now() - beginn); // „Wird gespeichert …“ kurz sichtbar lassen
      if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
      if (this.stand !== s) return ergebnis;
      s.phase = ok ? "ok" : "fehler";
      s.grund = ok ? "" : grund;
      this.anwenden();
      clearTimeout(this.uhr);
      this.uhr = setTimeout(() => {
        if (this.stand === s) this.beenden();
      }, ok ? 2500 : 6000);
      return ergebnis;
    }

    anwenden() {
      const s = this.stand;
      if (!s || !this.wurzel) return;
      this.beobachter?.disconnect();
      try {
        for (const k of this.wurzel.querySelectorAll("button")) {
          const merk = k._pebsSp ? k._pebsSp.merkmal : PebsSpeichern.merkmal(k);
          if (merk === s.merkmal) this.zeigen(k, s);
        }
      } finally {
        this.beobachter?.observe(this.wurzel, { childList: true, subtree: true });
      }
    }

    zeigen(k, s) {
      if (!k._pebsSp) {
        k._pebsSp = { merkmal: s.merkmal, html: k.innerHTML, text: (k.textContent || "").trim(), phase: "" };
        this.geaendert.add(k);
      }
      if (k._pebsSp.phase === s.phase) return;
      k._pebsSp.phase = s.phase;
      k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
      k.classList.add(`pebs-sp-${s.phase}`);
      k.textContent = s.texte[s.phase];
      if (s.phase === "laeuft") k.setAttribute("aria-busy", "true");
      else k.removeAttribute("aria-busy");
      // Liegt der Knopf nach dem Neuzeichnen in einem zugeklappten Bereich, steht der Stand an dessen Überschrift
      let zu = null;
      for (let el = k.parentElement; el && el !== this.wurzel; el = el.parentElement) {
        if (el.tagName === "DETAILS" && !el.open) zu = el;
      }
      const ueberschrift = zu && zu.querySelector(":scope > summary");
      k._pebsSpMarke?.remove();
      k._pebsSpMarke = null;
      if (ueberschrift) {
        const m = document.createElement("span");
        m.className = `pebs-sp-marke pebs-sp-${s.phase}`;
        m.textContent = s.texte[s.phase];
        ueberschrift.appendChild(m);
        k._pebsSpMarke = m;
      }
      k._pebsSpGrund?.remove();
      if (s.phase === "fehler" && s.grund) {
        const g = document.createElement("span");
        g.className = "pebs-sp-grund";
        g.setAttribute("role", "alert");
        g.textContent = s.grund;
        if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
        else k.insertAdjacentElement("afterend", g);
        k._pebsSpGrund = g;
      }
    }

    beenden() {
      clearTimeout(this.uhr);
      this.stand = null;
      this.beobachter?.disconnect();
      for (const k of this.geaendert) {
        k._pebsSpGrund?.remove();
        k._pebsSpMarke?.remove();
        if (k.isConnected && k._pebsSp) {
          k.innerHTML = k._pebsSp.html;
          k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
          k.removeAttribute("aria-busy");
        }
        delete k._pebsSp;
        delete k._pebsSpGrund;
        delete k._pebsSpMarke;
      }
      this.geaendert.clear();
    }
  }
  PebsSpeichern.STIL = `
    .pebs-sp-laeuft { pointer-events:none; cursor:progress; animation:pebs-sp-blinken .9s ease-in-out infinite; }
    .pebs-sp-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
    .pebs-sp-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important; }
    .pebs-sp-marke { display:inline-block; margin-left:8px; padding:1px 8px; border-radius:10px; font-size:.78rem; font-weight:600; vertical-align:middle; }
    .pebs-sp-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
    @keyframes pebs-sp-blinken { 50% { opacity:.35; } }
    @media (prefers-reduced-motion: reduce) { .pebs-sp-laeuft { animation:none; opacity:.6; } }
  `;

  // ------------------------------------------------------------------ Animierter Aktualisieren-Knopf (gleich in allen peBs-Karten)
  // Knöpfe, die Daten neu holen, tragen data-pebs-ak. Gedrückt dreht sich das ⟳, ein Lichtstreifen läuft über den Knopf und
  // dort steht „Wird aktualisiert …“; danach steht kurz „Aktualisiert“ mit ✓ (grün) oder „Nicht aktualisiert“ (rot, Grund
  // darunter). Läuft eine Aktualisierung im Hintergrund (Zeitplan, anderes Gerät), setzt die Karte data-pebs-ak="laeuft" –
  // dann dreht sich der Knopf ebenso (ohne ✓ am Ende). Der Zustand hängt am Merkmal des Knopfs (Aktion,
  // Kennung, Beschriftung) und übersteht das Neuzeichnen der Karte; die Drehung läuft dabei ohne Sprung weiter. Eigene
  // Texte: data-pebs-ak-text="Wird eingelesen …|Eingelesen|Nicht eingelesen" am Knopf oder optionen beim Drücken.
  // Einbinden: PebsAktualisieren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  // Drücken: PebsAktualisieren.anbinden(wurzel).aktualisieren(knopf, arbeit, optionen). arbeit() meldet: false = nicht
  // aktualisiert, Text = nicht aktualisiert mit Grund, Fehler werfen = nicht aktualisiert mit Fehlertext, null = abgebrochen
  // (keine Anzeige), alles andere = aktualisiert. optionen: { laeuft, ok, fehler } ersetzt die Texte; warten (ms, Standard
  // 15 s): so lange weiterdrehen, wie die Karte den Knopf danach noch als laufend zeigt.
  class PebsAktualisieren {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let a = PebsAktualisieren.gebunden.get(wurzel);
      if (!a) {
        a = new PebsAktualisieren(wurzel);
        PebsAktualisieren.gebunden.set(wurzel, a);
      }
      return a;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.staende = new Map(); // Merkmal → { phase, beginn, texte, grund }
      this.extern = new Map(); // Merkmal → Beginn einer Aktualisierung, die die Karte als laufend zeigt
      this.geaendert = new Set();
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsAktualisieren.STIL);
        wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
      } catch (e) {
        /* ohne eigenen Stil: nur Symbol und Text wechseln */
      }
      this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
      this.anwenden();
    }

    static merkmal(knopf) {
      if (knopf._pebsAk) return knopf._pebsAk.merkmal;
      const attr = (el) => [...el.attributes]
        .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name) && !a.name.startsWith("data-pebs-"))
        .map((a) => `${a.name}=${a.value}`).join(",");
      const teile = [`${knopf.tagName}[${attr(knopf)}]`];
      for (let el = knopf.parentElement; el; el = el.parentElement) {
        const d = el.dataset || {};
        if (d.id || d.key || d.uid) {
          teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
          break;
        }
      }
      teile.push((knopf.textContent || "").trim());
      return teile.join("|");
    }

    static texte(knopf, s) {
      const [laeuft, ok, fehler] = String(knopf.getAttribute("data-pebs-ak-text") || "").split("|");
      const eigen = Object.fromEntries(Object.entries({ laeuft, ok, fehler }).filter(([, t]) => t));
      return { ...PebsAktualisieren.TEXTE, ...eigen, ...(s ? s.texte : {}) };
    }

    // Zeigt die Karte den Knopf (nach dem Neuzeichnen) als laufend?
    laeuftExtern(merkmal) {
      if (typeof this.wurzel.querySelectorAll !== "function") return false;
      return [...this.wurzel.querySelectorAll('[data-pebs-ak="laeuft"]')].some((k) => PebsAktualisieren.merkmal(k) === merkmal);
    }

    // arbeit ausführen und den Stand am Knopf zeigen
    async aktualisieren(knopf, arbeit, optionen = {}) {
      if (!knopf || !knopf.isConnected) return arbeit();
      if (!knopf.hasAttribute("data-pebs-ak")) knopf.setAttribute("data-pebs-ak", "");
      const merkmal = PebsAktualisieren.merkmal(knopf);
      const alt = this.staende.get(merkmal);
      if (alt && alt.phase === "laeuft") return undefined; // läuft schon
      clearTimeout(alt?.uhr);
      const { warten = 15000, ...texte } = optionen || {};
      const s = { merkmal, phase: "laeuft", beginn: this.extern.get(merkmal) ?? Date.now(), grund: "", texte };
      this.staende.set(merkmal, s);
      this.anwenden();
      const start = Date.now();
      let ergebnis;
      let grund = "";
      try {
        ergebnis = await arbeit();
      } catch (e) {
        ergebnis = false;
        grund = String(e?.message || e || "");
      }
      if (ergebnis === null && !grund) {
        if (this.staende.get(merkmal) === s) this.loesen(merkmal);
        return null;
      }
      if (typeof ergebnis === "string") grund = ergebnis;
      const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
      const rest = 1000 - (Date.now() - start); // mindestens eine Umdrehung – man sieht, dass der Druck ankam
      if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
      // Zeigt die Karte noch „läuft“ (Arbeit im Hintergrund), weiterdrehen, bis sie fertig meldet
      const bis = Date.now() + warten;
      while (ok && this.staende.get(merkmal) === s && Date.now() < bis && this.laeuftExtern(merkmal)) {
        await new Promise((fertig) => setTimeout(fertig, 250));
      }
      if (this.staende.get(merkmal) !== s) return ergebnis;
      this.extern.delete(merkmal); // das ✓ kommt von hier, nicht noch einmal vom Ende im Hintergrund
      s.phase = ok ? "ok" : "fehler";
      s.grund = ok ? "" : grund;
      this.anwenden();
      s.uhr = setTimeout(() => {
        if (this.staende.get(merkmal) === s) this.loesen(merkmal);
      }, ok ? 2200 : 6000);
      return ergebnis;
    }

    loesen(merkmal) {
      clearTimeout(this.staende.get(merkmal)?.uhr);
      this.staende.delete(merkmal);
      this.anwenden();
    }

    anwenden() {
      if (!this.wurzel || typeof this.wurzel.querySelectorAll !== "function") return;
      this.beobachter?.disconnect();
      try {
        const jetzt = Date.now();
        const knoepfe = [...this.wurzel.querySelectorAll("[data-pebs-ak]")];
        const gesehen = new Map(); // Merkmal → läuft laut Karte
        for (const k of knoepfe) {
          const m = PebsAktualisieren.merkmal(k);
          gesehen.set(m, gesehen.get(m) || k.getAttribute("data-pebs-ak") === "laeuft");
        }
        // Lauf im Hintergrund zu Ende (oder Knopf nicht mehr zu sehen): einfach wieder normal – das ✓ gibt es nur nach dem Drücken
        for (const m of this.extern.keys()) {
          if (!gesehen.get(m)) this.extern.delete(m);
        }
        for (const [m, laeuft] of gesehen) {
          if (laeuft && !this.extern.has(m)) this.extern.set(m, this.staende.get(m)?.beginn ?? jetzt);
        }
        for (const k of this.geaendert) {
          if (!k.isConnected) {
            k._pebsAkGrund?.remove();
            this.geaendert.delete(k);
          }
        }
        for (const k of knoepfe) {
          const m = PebsAktualisieren.merkmal(k);
          const s = this.staende.get(m);
          const phase = s ? s.phase : this.extern.has(m) ? "laeuft" : "";
          this.zeigen(k, phase, s, s?.beginn ?? this.extern.get(m) ?? jetzt);
        }
      } finally {
        this.beobachter?.observe(this.wurzel, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pebs-ak"] });
      }
    }

    zeigen(k, phase, s, beginn) {
      if (!phase) {
        if (k._pebsAk) this.zuruecksetzen(k);
        return;
      }
      const grund = phase === "fehler" && s ? s.grund : "";
      if (!k._pebsAk) {
        k._pebsAk = {
          merkmal: PebsAktualisieren.merkmal(k), html: k.innerHTML, phase: "", grund: "",
          titel: k.getAttribute("title"), aria: k.getAttribute("aria-label"),
        };
        this.geaendert.add(k);
      }
      if (k._pebsAk.phase === phase && k._pebsAk.grund === grund) return;
      if (phase === "laeuft" && k._pebsAk.phase !== "laeuft") {
        k.style.setProperty("--pebs-ak-phase", `-${(Date.now() - beginn) % 1000}ms`); // Drehung ohne Sprung fortsetzen
      }
      k._pebsAk.phase = phase;
      k._pebsAk.grund = grund;
      const texte = PebsAktualisieren.texte(k, s);
      const vorlage = document.createElement("template");
      vorlage.innerHTML = k._pebsAk.html;
      const inhalt = vorlage.content;
      const symbol = { laeuft: "mdi:refresh", ok: "mdi:check", fehler: "mdi:alert-circle-outline" }[phase];
      let ikon = inhalt.querySelector("ha-icon");
      if (!ikon) {
        ikon = document.createElement("ha-icon");
        const anderes = inhalt.querySelector("ha-svg-icon, svg");
        if (anderes) anderes.replaceWith(ikon);
        else inhalt.prepend(ikon);
      }
      ikon.setAttribute("icon", symbol);
      ikon.classList.add("pebs-ak-ikon");
      // Beschriftung: der erste Text außerhalb des Symbols bekommt den neuen Text (Leerzeichen davor und danach bleiben),
      // weitere Texte werden leer
      let beschriftet = false;
      const gang = document.createTreeWalker(inhalt, NodeFilter.SHOW_TEXT);
      for (let t = gang.nextNode(); t; t = gang.nextNode()) {
        if (ikon.contains(t) || !t.nodeValue.trim()) continue;
        const [, vor, , nach] = t.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
        t.nodeValue = beschriftet ? "" : vor + texte[phase] + nach;
        beschriftet = true;
      }
      k.replaceChildren(inhalt);
      k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler");
      k.classList.add(`pebs-ak-${phase}`);
      k.classList.toggle("pebs-ak-rund", !beschriftet);
      if (phase === "laeuft") k.setAttribute("aria-busy", "true");
      else k.removeAttribute("aria-busy");
      const titel = grund ? `${texte[phase]}: ${grund}` : texte[phase];
      k.setAttribute("title", titel);
      if (!beschriftet) k.setAttribute("aria-label", titel);
      k._pebsAkGrund?.remove();
      k._pebsAkGrund = null;
      if (grund && beschriftet) {
        const g = document.createElement("span");
        g.className = "pebs-ak-grund";
        g.setAttribute("role", "alert");
        g.textContent = grund;
        if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
        else k.insertAdjacentElement("afterend", g);
        k._pebsAkGrund = g;
      }
    }

    zuruecksetzen(k) {
      const a = k._pebsAk;
      k._pebsAkGrund?.remove();
      k.innerHTML = a.html;
      k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler", "pebs-ak-rund");
      k.removeAttribute("aria-busy");
      k.style.removeProperty("--pebs-ak-phase");
      if (a.titel === null) k.removeAttribute("title");
      else k.setAttribute("title", a.titel);
      if (a.aria === null) k.removeAttribute("aria-label");
      else k.setAttribute("aria-label", a.aria);
      delete k._pebsAk;
      delete k._pebsAkGrund;
      this.geaendert.delete(k);
    }
  }
  PebsAktualisieren.gebunden = new WeakMap();
  PebsAktualisieren.TEXTE = { laeuft: "Wird aktualisiert …", ok: "Aktualisiert", fehler: "Nicht aktualisiert" };
  PebsAktualisieren.STIL = `
    [data-pebs-ak] { transition:transform .12s ease, background-color .25s ease, border-color .25s ease, color .25s ease; }
    [data-pebs-ak]:active { transform:scale(.94); }
    [data-pebs-ak] ha-icon { display:inline-flex; transition:transform .45s ease; }
    @media (hover: hover) {
      [data-pebs-ak]:not(.pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler, :disabled):hover ha-icon { transform:rotate(180deg); }
    }
    .pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler { position:relative; overflow:hidden; opacity:1 !important; }
    .pebs-ak-laeuft { pointer-events:none; cursor:progress; }
    .pebs-ak-laeuft .pebs-ak-ikon { animation:pebs-ak-drehen 1s linear infinite; animation-delay:var(--pebs-ak-phase, 0ms); }
    .pebs-ak-laeuft:not(.pebs-ak-rund)::after {
      content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none;
      background:linear-gradient(105deg, transparent 30%, rgba(255,255,255,.5) 50%, transparent 70%) no-repeat;
      background:linear-gradient(105deg, transparent 30%, color-mix(in srgb, currentColor 40%, transparent) 50%, transparent 70%) no-repeat;
      background-size:250% 100%; animation:pebs-ak-streifen 1.4s ease-in-out infinite;
    }
    .pebs-ak-laeuft.pebs-ak-rund { color:var(--primary-color, #03a9f4) !important; animation:pebs-ak-puls 1.2s ease-out infinite; }
    .pebs-ak-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
    .pebs-ak-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important;
      animation:pebs-ak-wackeln .45s ease-in-out; }
    .pebs-ak-ok .pebs-ak-ikon { animation:pebs-ak-hupf .5s cubic-bezier(.3, 1.6, .5, 1) both; }
    .pebs-ak-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
    @keyframes pebs-ak-drehen { to { transform:rotate(360deg); } }
    @keyframes pebs-ak-streifen { from { background-position:130% 0; } to { background-position:-30% 0; } }
    @keyframes pebs-ak-puls {
      from { box-shadow:0 0 0 0 rgba(3, 169, 244, .45); box-shadow:0 0 0 0 color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent); }
      to { box-shadow:0 0 0 10px rgba(3, 169, 244, 0); box-shadow:0 0 0 10px color-mix(in srgb, var(--primary-color, #03a9f4) 0%, transparent); }
    }
    @keyframes pebs-ak-hupf { from { transform:scale(.2) rotate(-120deg); opacity:0; } to { transform:none; opacity:1; } }
    @keyframes pebs-ak-wackeln { 20%, 60% { transform:translateX(-3px); } 40%, 80% { transform:translateX(3px); } }
    @media (prefers-reduced-motion: reduce) {
      .pebs-ak-laeuft .pebs-ak-ikon { animation-duration:2.5s; }
      .pebs-ak-laeuft::after, .pebs-ak-laeuft.pebs-ak-rund, .pebs-ak-ok .pebs-ak-ikon, .pebs-ak-fehler { animation:none; }
    }
  `;
  // ------------------------------------------------------------------ Ende „Animierter Aktualisieren-Knopf“

  // ------------------------------------------------------------------ ✕ zum Leeren (gleich in allen peBs-Karten)
  // Jedes Eingabe- und Suchfeld (Text, Zahl, Suche, E-Mail, Telefon, Passwort, mehrzeilig) zeigt rechts ein ✕, sobald etwas
  // drinsteht: in Suchfeldern immer, in den anderen Feldern, solange man darin schreibt (am Rechner auch beim Darüberfahren).
  // Ein Tipp aufs ✕ leert das Feld und meldet das der Karte wie getippt: „input“ sofort, „change“ beim Verlassen des Felds –
  // oder sofort, wenn das Feld nicht ausgewählt war. Ein Suchfeld, das nicht ausgewählt war, wird dabei nicht ausgewählt
  // (am Handy geht keine Tastatur auf). Strg+Z direkt danach holt den Text zurück. Am Aufbau der Karte ändert sich nichts:
  // Das ✕ ist ein Hintergrundbild im Feld, ein Tipp in seinen Bereich wird abgefangen. Ohne ✕ bleiben Datum und Uhrzeit,
  // schreibgeschützte Felder und Felder mit data-pebs-x="aus" (z. B. mit eigenem Knopf zum Leeren).
  // Einbinden: PebsLeeren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsLeeren {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let l = PebsLeeren.gebunden.get(wurzel);
      if (!l) {
        l = new PebsLeeren(wurzel);
        PebsLeeren.gebunden.set(wurzel, l);
      }
      return l;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.treffer = null;
      this.ueber = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsLeeren.stil());
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
      } catch (e) {
        return; // ältere Browser oder Tests ohne echtes DOM: ohne ✕
      }
      if (typeof wurzel.addEventListener !== "function") return;
      this.markieren(wurzel);
      if (typeof MutationObserver !== "undefined") {
        new MutationObserver((liste) => {
          for (const m of liste) for (const n of m.addedNodes) if (n.nodeType === 1) this.markieren(n);
        }).observe(wurzel, { childList: true, subtree: true });
      }
      const an = (art, f) => wurzel.addEventListener(art, f, true);
      an("pointerdown", (e) => this.runter(e));
      an("mousedown", (e) => {
        if (this.treffer && this.treffer.el === e.target) e.preventDefault(); // Fokus und Einfügemarke bleiben, wo sie sind
      });
      an("click", (e) => this.klick(e));
      an("pointerover", (e) => {
        if (e.pointerType === "mouse") this.breite(e.target);
      });
      an("pointermove", (e) => this.zeiger(e));
      an("pointerout", (e) => {
        if (e.target === this.ueber) this.zeiger(null);
      });
      an("focusin", (e) => this.breite(e.target));
      an("focusout", (e) => this.verlassen(e.target));
      an("input", (e) => {
        if (e.isTrusted && e.target) delete e.target._pebsLeerAlt; // danach selbst getippt: Strg+Z wie gewohnt
        if (e.target && e.target.localName === "textarea") this.breite(e.target); // Rollbalken kann dazukommen
      });
      an("change", (e) => {
        if (e.target) delete e.target._pebsLeerOffen;
      });
      an("keydown", (e) => this.taste(e));
    }

    static feld(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.localName === "textarea") return true;
      return el.localName === "input" && PebsLeeren.TYPEN.includes(el.type);
    }

    static suche(el) {
      if (el.type === "search" || el.getAttribute("role") === "searchbox") return true;
      const d = el.dataset ? Object.values(el.dataset) : [];
      const text = [el.name, el.getAttribute("class"), el.getAttribute("aria-label"), el.getAttribute("placeholder"), ...d].join(" ");
      return /such|search|filter/i.test(text);
    }

    // Felder kennzeichnen; ohne Platzhalter bekommen sie einen leeren, damit :placeholder-shown „leer“ anzeigt
    markieren(knoten) {
      const liste = PebsLeeren.feld(knoten) ? [knoten] : knoten.querySelectorAll ? knoten.querySelectorAll("input, textarea") : [];
      for (const el of liste) {
        if (!PebsLeeren.feld(el) || el.hasAttribute("data-pebs-x")) continue;
        const suche = PebsLeeren.suche(el);
        el.setAttribute("data-pebs-x", suche ? "suche" : "");
        if (!(el.getAttribute("placeholder") || "").trim()) el.setAttribute("placeholder", " ");
        if (suche && el.isConnected) this.breite(el);
      }
    }

    aktiv(el) {
      const a = el && el.getAttribute("data-pebs-x");
      return a !== null && a !== undefined && a !== "aus";
    }

    // Schmale Felder bekommen ein kleineres ✕; in mehrzeiligen Feldern rückt es links neben den Rollbalken
    breite(el) {
      if (!PebsLeeren.feld(el) || !this.aktiv(el)) return;
      if (el.localName === "textarea") {
        const st = getComputedStyle(el);
        const rb = el.offsetWidth - el.clientWidth - (parseFloat(st.borderLeftWidth) || 0) - (parseFloat(st.borderRightWidth) || 0);
        const neu = rb > 0 ? `${rb}px` : "";
        if (el.style.getPropertyValue("--pebs-x-rb") !== neu) {
          if (neu) el.style.setProperty("--pebs-x-rb", neu);
          else el.style.removeProperty("--pebs-x-rb");
        }
        return;
      }
      const w = el.offsetWidth;
      if (w) el.toggleAttribute("data-pebs-x-eng", w < 110);
    }

    leer(el) {
      try {
        return el.matches(":placeholder-shown");
      } catch (e) {
        return !el.value;
      }
    }

    // Ist das ✕ gerade zu sehen?
    sichtbar(el, e) {
      if (!this.aktiv(el) || el.readOnly || el.disabled || this.leer(el)) return false;
      if (el.getAttribute("data-pebs-x") === "suche" || this.wurzel.activeElement === el) return true;
      if (!e || e.pointerType !== "mouse") return false;
      try {
        return matchMedia("(any-hover: hover)").matches;
      } catch (x) {
        return true;
      }
    }

    // Liegt der Zeiger auf dem ✕? Rechts im Feld, bei mehrzeiligen Feldern oben rechts
    imX(el, e) {
      const r = el.getBoundingClientRect();
      if (!r.width) return false;
      const st = getComputedStyle(el);
      const rechts = el.localName === "textarea" // mehrzeilig: links vom Rollbalken
        ? r.left + (parseFloat(st.borderLeftWidth) || 0) + el.clientWidth
        : r.right - (parseFloat(st.borderRightWidth) || 0);
      const breite = el.hasAttribute("data-pebs-x-eng") ? 26 : 34;
      if (e.clientX < rechts - breite || e.clientX > rechts + 1) return false;
      if (el.localName === "textarea") return e.clientY <= r.top + (parseFloat(st.borderTopWidth) || 0) + 34;
      return true;
    }

    runter(e) {
      this.treffer = null;
      const el = e.target;
      if (e.button || !PebsLeeren.feld(el) || !this.sichtbar(el, e) || !this.imX(el, e)) return;
      this.treffer = { el, fokus: this.wurzel.activeElement === el, zeit: Date.now() };
    }

    klick(e) {
      const t = this.treffer;
      this.treffer = null;
      if (!t || t.el !== e.target || e.button || Date.now() - t.zeit > 2500 || !this.imX(t.el, e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.leeren(t.el, t.fokus);
    }

    leeren(el, fokus) {
      el._pebsLeerAlt = el.value;
      el.value = "";
      this.melden(el, fokus);
      if (fokus && !el.isConnected) this.wiederfinden(el); // die Karte hat das Feld neu gezeichnet: dort weiterschreiben
    }

    // input sofort; change beim Verlassen des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt ist
    melden(el, fokus) {
      let ereignis;
      try {
        ereignis = new InputEvent("input", { bubbles: true, composed: true, inputType: "deleteContentBackward" });
      } catch (x) {
        ereignis = new Event("input", { bubbles: true, composed: true });
      }
      el.dispatchEvent(ereignis);
      if (fokus && el.isConnected && this.wurzel.activeElement === el) el._pebsLeerOffen = true;
      else el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    verlassen(el) {
      if (!el || !el._pebsLeerOffen) return;
      delete el._pebsLeerOffen;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    wiederfinden(alt) {
      const merkmal = (el) => [el.localName, el.type, el.name, el.getAttribute("class"),
        ...[...el.attributes].filter((a) => a.name.startsWith("data-") && !a.name.startsWith("data-pebs-x")).map((a) => `${a.name}=${a.value}`)].join("|");
      const m = merkmal(alt);
      const gleich = [...this.wurzel.querySelectorAll("input, textarea")].filter((el) => merkmal(el) === m);
      if (gleich.length === 1) {
        try {
          gleich[0].focus({ preventScroll: true });
        } catch (x) {
          /* nichts */
        }
      }
    }

    // Strg+Z gleich nach dem Leeren holt den Text zurück
    taste(e) {
      const el = e.target;
      if (!el || el._pebsLeerAlt === undefined || el.value !== "") return;
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== "z") return;
      e.preventDefault();
      const alt = el._pebsLeerAlt;
      delete el._pebsLeerAlt;
      el.value = alt;
      const offen = el._pebsLeerOffen;
      delete el._pebsLeerOffen;
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      if (!offen) el.dispatchEvent(new Event("change", { bubbles: true })); // war das Leeren schon gemeldet, auch das Zurückholen
    }

    // Maus über dem ✕: Hand als Zeiger, ✕ dunkler
    zeiger(e) {
      const el = e && e.pointerType === "mouse" && PebsLeeren.feld(e.target) && this.sichtbar(e.target, e) && this.imX(e.target, e)
        ? e.target : null;
      if (el === this.ueber) return;
      if (this.ueber) this.ueber.removeAttribute("data-pebs-x-ueber");
      this.ueber = el;
      if (el) el.setAttribute("data-pebs-x-ueber", "");
    }

    static stil() {
      const bild = (deckung) => `url("data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='10' fill='#7a7a7a' fill-opacity='${deckung}'/>`
        + "<path d='M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6' stroke='#fff' stroke-width='2.2' stroke-linecap='round'/></svg>")}")`;
      const v = '[data-pebs-x]:not([data-pebs-x="aus"]):not(:placeholder-shown):read-write';
      const zu = (z) => [`${v}:is(:focus, [data-pebs-x="suche"])${z}`];
      const ueber = (z) => [`${v}:hover${z}`];
      const regel = (sel, inhalt) => `${sel.join(", ")} { ${inhalt} }`;
      const an = `padding-right:30px !important; background-image:${bild(0.6)} !important; background-repeat:no-repeat !important;
        background-size:18px 18px !important; background-position:right 7px center !important; background-origin:padding-box !important;`;
      const eng = "padding-right:24px !important; background-size:15px 15px !important; background-position:right 5px center !important;";
      const oben = "background-position:right calc(7px + var(--pebs-x-rb, 0px)) top 7px !important;";
      const ohneDreher = "-webkit-appearance:none; appearance:none; margin:0;";
      return `
        ${regel(zu(""), an)}
        ${regel(zu("[data-pebs-x-eng]"), eng)}
        ${regel(zu("").map((s) => `textarea${s}`), oben)}
        ${regel(zu("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
        @media (any-hover: hover) {
          ${regel(ueber(""), an)}
          ${regel(ueber("[data-pebs-x-eng]"), eng)}
          ${regel(ueber("").map((s) => `textarea${s}`), oben)}
          ${regel(ueber("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
          ${v}[data-pebs-x-ueber] { cursor:pointer !important; background-image:${bild(0.9)} !important; }
        }
        textarea[data-pebs-x]:not([data-pebs-x="aus"]):read-write { padding-right:30px !important; }
        input[type="search"][data-pebs-x]:not([data-pebs-x="aus"])::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; display:none; }
      `;
    }
  }
  PebsLeeren.TYPEN = ["text", "search", "number", "email", "url", "tel", "password"];
  PebsLeeren.gebunden = new WeakMap();
  // ------------------------------------------------------------------ Ende „✕ zum Leeren“

  // ------------------------------------------------------------------ Markieren und kopieren (gleich in allen peBs-Karten)
  // Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none). Der Baustein macht Texte und Zahlen der
  // Karte wieder markierbar (am Handy lange drücken, am Rechner ziehen oder doppelklicken); Knöpfe, Reiter und Schalter
  // bleiben ausgenommen. Solange etwas markiert oder ein Zettel offen ist, hält halten() das Neuzeichnen an und holt es
  // danach nach. Der Klick am Ende einer Markierung löst nichts aus. In Diagrammen öffnet ein Tipp auf einen Teil mit
  // data-tip (HTML) oder SVG-<title> einen Zettel mit den Werten: Er bleibt stehen, bis woanders getippt wird, lässt sich
  // markieren und kopiert mit „Kopieren“ alles. zeigen(html|{text}, ereignis, element[, behaelter]) öffnet ihn auch für eigene Tooltips.
  // Optionen: nurIn = nur diese Teile markierbar, tips = eigene Tooltips der Karte (bei offenem Zettel ausgeblendet),
  // aktionen = weitere Teile, die selbst etwas tun (dort kein Zettel), titel = auch der Hinweistext (title) von HTML-Teilen.
  class PebsMarkieren {
    constructor(wurzel, optionen = {}) {
      this.wurzel = wurzel;
      this.opt = optionen;
      this.wartet = new Map(); // aufgeschobenes Neuzeichnen, je Aufruf nur das letzte
      this.zettelEl = null;
      this.tippsBlatt = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsMarkieren.stil(optionen));
        const neu = [blatt];
        if (optionen.tips) {
          this.tippsBlatt = new CSSStyleSheet();
          this.tippsBlatt.replaceSync(`${optionen.tips} { visibility:hidden !important; }`);
          this.tippsBlatt.disabled = true;
          neu.push(this.tippsBlatt);
        }
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), ...neu];
      } catch (e) {
        /* ältere Browser: ohne eigenen Stil */
      }
      if (!wurzel || typeof wurzel.addEventListener !== "function") return; // ohne echtes DOM (Tests)
      wurzel.addEventListener("pointerdown", (e) => this._runter(e), true);
      wurzel.addEventListener("click", (e) => this._klickVorher(e), true);
      wurzel.addEventListener("click", (e) => this._klickNachher(e));
      PebsMarkieren.global();
    }

    static stil(o) {
      return `${o.nurIn || ":host"} { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
      ${PebsMarkieren.NICHT_MARKIERBAR} { -webkit-user-select:none; user-select:none; }
      input, textarea, [contenteditable]:not([contenteditable="false"]) { -webkit-user-select:text; user-select:text; }
      .pebs-mk-zettel { position:absolute; z-index:30; box-sizing:border-box; min-width:130px; max-width:min(300px, calc(100% - 8px));
        padding:8px 10px 6px; border-radius:10px; border:1px solid var(--divider-color, #ddd); text-align:left; white-space:normal;
        background:var(--card-background-color, var(--ha-card-background, #fff)); color:var(--primary-text-color, #212121);
        box-shadow:0 4px 14px rgba(0,0,0,.22); font-size:.82rem; line-height:1.4; font-weight:normal; letter-spacing:normal;
        -webkit-user-select:text; user-select:text; pointer-events:auto; cursor:auto; }
      .pebs-mk-inhalt { overflow-wrap:anywhere; }
      .pebs-mk-inhalt.pebs-mk-text { white-space:pre-line; }
      .pebs-mk-leiste { display:flex; justify-content:flex-end; gap:6px; margin-top:6px; }
      .pebs-mk-zettel button { all:unset; display:inline-flex; align-items:center; box-sizing:border-box; padding:3px 10px; min-height:26px;
        border-radius:13px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.78rem; line-height:1.2;
        color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
      .pebs-mk-zettel button:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
      .pebs-mk-zettel button.pebs-mk-zu { color:var(--secondary-text-color, #727272); }`;
    }

    // Markierter Text in dieser Karte?
    markiert() {
      let s = null;
      try {
        s = this.wurzel.getSelection ? this.wurzel.getSelection() : document.getSelection();
      } catch (e) {
        s = null;
      }
      if (!s || s.isCollapsed || !s.rangeCount || !String(s).trim()) return false;
      const drin = (n) => !!n && (n === this.wurzel.host || this.wurzel.contains(n));
      if (drin(s.anchorNode) || drin(s.focusNode)) return true;
      try {
        const r = s.getComposedRanges ? s.getComposedRanges({ shadowRoots: [this.wurzel] })[0] : null;
        return !!r && (drin(r.startContainer) || drin(r.endContainer));
      } catch (e) {
        return false;
      }
    }

    belegt() {
      if (this.zettelEl && !this.zettelEl.isConnected) this.zettelZu(false);
      return !!this.zettelEl || this.markiert();
    }

    // Am Anfang des Neuzeichnens: if (this._mk.halten(() => this._render())) return; – später kommt jeder Aufruf einmal dran
    halten(weiter) {
      if (!this.belegt()) return false;
      const k = String(weiter);
      this.wartet.delete(k);
      this.wartet.set(k, weiter);
      PebsMarkieren.wartende.add(this);
      return true;
    }

    nachholen() {
      if (PebsMarkieren.unten || this.belegt()) return;
      PebsMarkieren.wartende.delete(this);
      const alle = [...this.wartet.values()];
      this.wartet.clear();
      alle.forEach((f) => {
        try {
          f();
        } catch (e) {
          console.error(e);
        }
      });
    }

    // Knopf antippen beendet die Markierung, damit er wirkt; in Text tippen erledigt der Browser selbst
    _runter(e) {
      if (e.button || !this.markiert()) return;
      let weg = !!this.opt.nurIn;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) {
          weg = true;
          break;
        }
        const st = getComputedStyle(el);
        const us = st.userSelect || st.webkitUserSelect;
        if (us && us !== "auto") {
          weg = us === "none";
          break;
        }
      }
      if (weg) {
        try {
          document.getSelection().removeAllRanges();
        } catch (e2) {
          /* nichts */
        }
      }
    }

    // Ende einer Markierung (ziehen, doppelt oder dreifach klicken): nicht auf- und zuklappen oder auswählen
    _klickVorher(e) {
      if (e.button || !this.markiert()) return;
      let zusammenfassung = false;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) return;
        if (el.localName === "summary") zusammenfassung = true;
      }
      e.stopImmediatePropagation();
      e.stopPropagation();
      if (zusammenfassung) e.preventDefault();
    }

    _klickNachher(e) {
      if (e.button || this.markiert()) return;
      let quelle = null;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.classList.contains("pebs-mk-zettel") || el.matches(PebsMarkieren.AKTION)) return;
        if (this.opt.aktionen && el.matches(this.opt.aktionen)) return;
        if (!quelle) quelle = PebsMarkieren.quelle(el, this.opt.titel);
      }
      if (!quelle) return;
      // erst nach den Klick-Handlern der Karte: zeichnet sie dabei neu, war es eine Aktion – dann kein Zettel
      const pfad = e.composedPath();
      const ort = { clientX: e.clientX, clientY: e.clientY, composedPath: () => pfad };
      setTimeout(() => {
        if (quelle.el.isConnected && !this.markiert()) {
          this.zeigen(quelle.html != null ? quelle.html : { text: quelle.text }, ort, quelle.el);
        }
      }, 0);
    }

    static quelle(el, mitTitel) {
      const tip = el.getAttribute("data-tip");
      if (tip && tip.trim()) return { el, html: tip };
      if (typeof SVGElement !== "undefined" && el instanceof SVGElement) {
        const t = [...el.children].find((k) => k.localName === "title");
        const text = t ? t.textContent.trim() : "";
        if (text) return { el, text };
      }
      const titel = mitTitel ? (el.getAttribute("title") || "").trim() : "";
      return titel ? { el, text: titel } : null;
    }

    // Zettel mit den Werten (html: Text mit HTML der Karte, sonst { text }); behaelter: wohin (auch die Wurzel selbst)
    zeigen(inhaltWert, ereignis, el, behaelter) {
      this.zettelZu(false);
      const pfad = ereignis && ereignis.composedPath ? ereignis.composedPath() : [];
      // Kind ohne eigenes Schatten-DOM (dort würde der Zettel nicht gezeigt), sonst die Wurzel selbst
      const ohne = (x) => x && x.nodeType === 1 && !x.shadowRoot && !/^(style|link|script|template)$/.test(x.localName);
      behaelter = behaelter
        || pfad.find((x) => x && x.localName === "ha-card" && this.wurzel.contains(x))
        || (el && el.closest && el.closest("ha-card"))
        || this.wurzel.querySelector("ha-card")
        || [...this.wurzel.children].find(ohne)
        || this.wurzel;
      const mass = behaelter.host || behaelter; // an der Wurzel selbst: an der Karte messen
      const z = document.createElement("div");
      z.className = "pebs-mk-zettel";
      z.setAttribute("role", "dialog");
      z.setAttribute("aria-label", "Werte");
      z.innerHTML = '<div class="pebs-mk-inhalt"></div><div class="pebs-mk-leiste">'
        + '<button type="button" class="pebs-mk-kopieren">Kopieren</button>'
        + '<button type="button" class="pebs-mk-zu" title="Schließen" aria-label="Schließen">✕</button></div>';
      const inhalt = z.firstElementChild;
      if (typeof inhaltWert === "string") inhalt.innerHTML = inhaltWert;
      else {
        inhalt.textContent = (inhaltWert && inhaltWert.text) || "";
        inhalt.classList.add("pebs-mk-text");
      }
      z.querySelector(".pebs-mk-kopieren").addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const k = ev.currentTarget;
        const ok = await PebsMarkieren.kopieren(inhalt.innerText.trim());
        k.textContent = ok ? "✓ Kopiert" : "✗ Nicht kopiert";
        clearTimeout(k._uhr);
        k._uhr = setTimeout(() => { k.textContent = "Kopieren"; }, 1800);
      });
      z.querySelector(".pebs-mk-zu").addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.zettelZu();
      });
      if (getComputedStyle(mass).position === "static") mass.style.position = "relative";
      behaelter.appendChild(z);
      this.zettelEl = z;
      PebsMarkieren.offen.add(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = false;
      this._legen(z, mass, ereignis, el);
    }

    _legen(z, b, e, el) {
      const er = el && el.getBoundingClientRect ? el.getBoundingClientRect() : b.getBoundingClientRect();
      const x = e && e.clientX ? e.clientX : er.left + er.width / 2;
      const y = e && e.clientY ? e.clientY : er.top + er.height / 2;
      const br = b.getBoundingClientRect();
      const ox = br.left + b.clientLeft;
      const oy = br.top + b.clientTop;
      const zb = z.offsetWidth;
      const zh = z.offsetHeight;
      const bb = b.clientWidth;
      const bh = b.clientHeight;
      const links = Math.max(4, Math.min(x - ox - zb / 2, bb - zb - 4));
      let oben = y - oy + 16;
      if (oben + zh > bh - 4 && y - oy - zh - 16 >= 4) oben = y - oy - zh - 16;
      const st = getComputedStyle(b);
      const schneidet = st.overflowX !== "visible" || st.overflowY !== "visible";
      if (schneidet && (oben + zh > bh - 2 || oben < 2 || zb > bb - 8)) {
        // Karte zu klein und schneidet ab: über allem am Bildschirm festmachen
        z.style.position = "fixed";
        const fl = Math.max(4, Math.min(x - zb / 2, window.innerWidth - zb - 4));
        const fo = y + 16 + zh > window.innerHeight - 4 ? Math.max(4, y - zh - 16) : y + 16;
        z.style.left = `${fl}px`;
        z.style.top = `${fo}px`;
        const ist = z.getBoundingClientRect(); // ein Vorfahr mit transform verschiebt „fixed“ – ausgleichen
        z.style.left = `${2 * fl - ist.left}px`;
        z.style.top = `${2 * fo - ist.top}px`;
        return;
      }
      z.style.left = `${links}px`;
      z.style.top = `${oben}px`;
    }

    zettelZu(nachholen = true) {
      if (this.zettelEl) this.zettelEl.remove();
      this.zettelEl = null;
      PebsMarkieren.offen.delete(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = true;
      if (nachholen) PebsMarkieren.spaeter();
    }

    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (e) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    static spaeter(ms = 150) {
      clearTimeout(PebsMarkieren.uhr);
      PebsMarkieren.uhr = setTimeout(() => [...PebsMarkieren.wartende].forEach((m) => m.nachholen()), ms);
    }

    static global() {
      if (PebsMarkieren.bereit || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
      PebsMarkieren.bereit = true;
      document.addEventListener("selectionchange", () => PebsMarkieren.spaeter());
      window.addEventListener("pointerdown", (e) => {
        PebsMarkieren.unten = true;
        const pfad = e.composedPath();
        [...PebsMarkieren.offen].forEach((m) => {
          if (!pfad.includes(m.zettelEl)) m.zettelZu();
        });
        // Tipp außerhalb einer wartenden Karte beendet deren Markierung – wo nichts markierbar ist, hebt der Browser
        // sie sonst nicht auf und die Karte bliebe angehalten
        if (!e.button) {
          [...PebsMarkieren.wartende].forEach((m) => {
            if (!pfad.includes(m.wurzel.host) && m.markiert()) {
              try {
                document.getSelection().removeAllRanges();
              } catch (e2) {
                /* nichts */
              }
            }
          });
        }
      }, true);
      const hoch = () => {
        PebsMarkieren.unten = false;
        PebsMarkieren.spaeter(300);
      };
      window.addEventListener("pointerup", hoch, true);
      window.addEventListener("pointercancel", hoch, true);
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") [...PebsMarkieren.offen].forEach((m) => m.zettelZu());
      }, true);
    }
  }
  PebsMarkieren.wartende = new Set();
  PebsMarkieren.offen = new Set();
  PebsMarkieren.unten = false;
  PebsMarkieren.LEER = { halten: () => false, zeigen() {}, zettelZu() {}, markiert: () => false };
  PebsMarkieren.STEUERUNG = "button, a[href], input, select, textarea, label, option, [role=tab], [role=link], [role=menuitem], "
    + "[role=option], [role=checkbox], [role=switch], [role=slider], [contenteditable]:not([contenteditable=false]), ha-icon-button, "
    + "ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-select, ha-textfield, ha-slider, ha-formfield";
  PebsMarkieren.AKTION = `${PebsMarkieren.STEUERUNG}, summary, [role=button], [data-aktion], [data-action], [data-a], [data-tab], [data-pick], [onclick]`;
  PebsMarkieren.NICHT_MARKIERBAR = "button, label, select, option, [role=tab], [role=switch], [role=checkbox], [draggable=true], "
    + "ha-icon, ha-svg-icon, ha-state-icon, ha-icon-button, ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-slider, ha-select";
  // ------------------------------------------------------------------ Ende „Markieren und kopieren“

  // ------------------------------------------------------------------ Weitergeben (gleich in allen peBs-Karten)
  // Unter jeder Einschätzung und jedem Eintrag – Befunden, Hinweisen, Empfehlungen, Fristen, Buchungen, Antworten von
  // Claude … – stehen vier Knöpfe: „Kopieren“ legt Titel und Text in die Zwischenablage (auch ohne HTTPS). „Teilen“ schickt
  // sie an eine App: in der Android-App von Home Assistant über die Android-Auswahl „Teilen mit …“ (ein intent:-Link, den
  // die App an Android weiterreicht), im Browser mit HTTPS über die Teilen-Funktion des Systems, sonst wird kopiert.
  // „Als Aufgabe“ öffnet das Formular „Neue Aufgabe“ von peBs Familienaufgaben vorausgefüllt über der Seite (ohne
  // Familienaufgaben fehlt der Knopf). „Claude fragen“ schickt eine Frage samt Text des Eintrags an den peBs Assistenten
  // (Dienst frage); dieselbe Claude-Aufgabe, die dort die Dokumente auswertet, beantwortet sie. Frage, Stand und Antwort
  // stehen danach unter dem Eintrag (Websocket pebs_assistent/fragen) – die Antwort wieder mit Kopieren, Teilen, Als
  // Aufgabe. Unter der letzten Antwort steht „Antworten“: Das Feld öffnet sich genau dort, die Antwort geht mit
  // antwort_auf als weitere Frage zum selben Eintrag (Assistent ab 1.68.0). Mit erledigen = { domain, ziel, was } – nur
  // bei Einträgen, die sich abhaken lassen, z. B. offenen Hinweisen – darf Claude den Eintrag abhaken, wenn die Frage
  // sagt, dass er erledigt ist: Der Assistent ruft dann <domain>.eintrag_erledigt auf (ziel, auftrag, grund, antwort →
  // ok, text, ziele); das Ergebnis steht unter der Antwort, mit „Rückgängig“ (Dienst auftrag, aktion erledigt_zurueck).
  // Angelegte Aufgaben merkt sich peBs Familienaufgaben (ab 1.13.0, Feld „verweis“ = Schlüssel des Eintrags,
  // Dienst verweise): Unter dem Eintrag steht dann auf jedem Gerät „Als Aufgabe angelegt: …“ mit Link, erledigte mit
  // „erledigt“, gelöschte nicht mehr (bei älteren Fassungen nur auf dem Gerät, das sie angelegt hat).
  // Karte: PebsWeitergeben.knoepfe(this, { id, titel, text, quelle, tags, aufgabe, notiz, kopieren, betreff, frist,
  // geplant, fragen, dom }[, { klasse, kompakt }]) gibt die Leiste als HTML zurück – id = fester Schlüssel des Eintrags
  // (sonst der Titel), quelle = Name der Integration, aufgabe = Titel der Aufgabe (sonst titel), notiz = Notiz der Aufgabe
  // (sonst Titel, Text und Herkunft), kopieren = nur dieser Text beim Kopieren, frist bzw. geplant = Frist bzw. Termin der
  // Aufgabe (JJJJ-MM-TT; vergangene Daten bleiben leer), fragen: false = ohne „Claude fragen“ (z. B. wo die Karte eigene
  // Rückfragen hat), dom: true bzw. ein CSS-Selektor = den Text erst beim Tippen aus dem umgebenden Bereich lesen (was
  // dort zu sehen ist, ohne Knöpfe und Eingabefelder) – für Abschnitte, deren Text sich schwer zusammensetzen lässt.
  // Klicks und Eingaben fängt der Baustein selbst an this.shadowRoot ab, in der Erfassungsphase – so klappt ein
  // umgebender Klick-Bereich nichts auf oder zu. PebsWeitergeben.text(...teile) setzt Zeilen ohne leere Teile zusammen.
  class PebsWeitergeben {
    static knoepfe(karte, e, opt = {}) {
      if (!karte || !e || !(e.titel || e.text)) return "";
      const k = PebsWeitergeben.schluessel(e);
      PebsWeitergeben.ablegen(karte, k, e);
      PebsWeitergeben.binden(karte);
      if (!PebsWeitergeben.karten) PebsWeitergeben.karten = new Set();
      PebsWeitergeben.karten.add(karte);
      PebsWeitergeben.verweiseLaden(karte);
      const esc = PebsWeitergeben.esc;
      const knopf = (art, icon, text, hinweis) => `<button type="button" class="pebs-wg-knopf" data-pebs-wg="${art}" data-pebs-wg-k="${k}" title="${esc(hinweis)}"><ha-icon icon="${icon}"></ha-icon><span>${text}</span></button>`;
      const fragen = PebsWeitergeben.fragenDa(karte, e);
      if (fragen) PebsWeitergeben.fragenLaden(karte, e.quelle);
      const klassen = ["pebs-wg", opt.klasse || "", opt.kompakt ? "pebs-wg-kompakt" : ""].filter(Boolean).join(" ");
      return `<div class="${esc(klassen)}" data-pebs-wg-leiste="${k}">`
        + knopf("kopieren", "mdi:content-copy", "Kopieren", "Text in die Zwischenablage kopieren")
        + knopf("teilen", "mdi:share-variant", "Teilen", "An eine App senden, z. B. WhatsApp oder E-Mail")
        + (PebsWeitergeben.aufgabenDa(karte) ? knopf("aufgabe", "mdi:clipboard-plus-outline", "Als Aufgabe", "Als Aufgabe in peBs Familienaufgaben anlegen – das Formular öffnet sich vorausgefüllt") : "")
        + (fragen ? knopf("fragen", "mdi:chat-question-outline", "Claude fragen", "Frage zu diesem Eintrag an Claude – die Antwort erscheint hier") : "")
        + `<div class="pebs-wg-unten" data-pebs-wg-unten="${k}">${PebsWeitergeben.untenHtml(karte, k, e)}</div></div>`;
    }

    // Zeilen zusammensetzen: leere Teile fallen weg, Listen werden aufgelöst
    static text(...teile) {
      return teile.flat(3).map((t) => (t === null || t === undefined || t === false ? "" : String(t).trim())).filter(Boolean).join("\n");
    }

    static schluessel(e) {
      const s = `${e.quelle || ""}|${e.id || e.titel || e.text || ""}`;
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return `w${h.toString(36)}`;
    }

    static ablegen(karte, k, e) {
      if (!karte.__pebsWg) karte.__pebsWg = new Map();
      const m = karte.__pebsWg;
      m.delete(k);
      m.set(k, e);
      if (m.size > 800) [...m.keys()].slice(0, 400).forEach((alt) => m.delete(alt));
    }

    static binden(karte) {
      const w = karte.shadowRoot;
      if (!w || typeof w.addEventListener !== "function") return;
      if (!w.__pebsWgBlatt) {
        try {
          w.__pebsWgBlatt = new CSSStyleSheet();
          w.__pebsWgBlatt.replaceSync(PebsWeitergeben.STIL);
        } catch (x) {
          w.__pebsWgBlatt = "ohne"; // ältere Browser: ohne eigenen Stil
        }
      }
      // Setzt eine Karte ihre Stile später neu, den eigenen wieder dazunehmen
      if (w.__pebsWgBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsWgBlatt)) {
        try {
          w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsWgBlatt];
        } catch (x) {
          /* ohne eigenen Stil */
        }
      }
      if (w.__pebsWgAn) return;
      w.__pebsWgAn = true;
      w.addEventListener("click", (ev) => {
        const el = ev.target && ev.target.closest ? ev.target.closest("[data-pebs-wg]") : null;
        if (el) {
          ev.preventDefault();
          ev.stopPropagation();
          PebsWeitergeben.klick(karte, el);
        } else if (ev.target && ev.target.closest && ev.target.closest(".pebs-wg-form")) {
          ev.stopPropagation(); // Tipp ins Frage-Feld: nichts auf- oder zuklappen
        }
      }, true);
      // Eingaben im Frage-Feld merken (übersteht das Neuzeichnen der Karte) und nicht an die Karte weitergeben
      const eingabe = (ev) => {
        const el = ev.target;
        if (!el || !el.dataset || !el.dataset.pebsWgFeld) return;
        ev.stopPropagation();
        const f = karte.__pebsWgFrage;
        if (f) f[el.dataset.pebsWgFeld] = el.value;
        PebsWeitergeben.schreibmarke(karte, el);
      };
      w.addEventListener("input", eingabe, true);
      w.addEventListener("change", eingabe, true);
      w.addEventListener("keydown", (ev) => {
        if (ev.target && ev.target.dataset && ev.target.dataset.pebsWgFeld) ev.stopPropagation();
      }, true);
      ["focusin", "keyup", "pointerup"].forEach((art) => w.addEventListener(art, (ev) => PebsWeitergeben.schreibmarke(karte, ev.target), true));
      // Verlässt man das Frage-Feld selbst (es ist danach noch da), bleibt es beim Neuzeichnen unausgewählt
      w.addEventListener("focusout", (ev) => {
        const el = ev.target;
        if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
        setTimeout(() => {
          const f = karte.__pebsWgFrage;
          if (f && el.isConnected && w.activeElement !== el) f.tippt = 0;
        }, 0);
      }, true);
      // Zeichnet die Karte neu, während im Frage-Feld getippt wird: Feld wieder auswählen, Schreibmarke an dieselbe Stelle
      if (!w.__pebsWgBeobachter && typeof MutationObserver === "function") {
        w.__pebsWgBeobachter = new MutationObserver(() => {
          const f = karte.__pebsWgFrage;
          if (!f || !f.tippt || Date.now() - f.tippt > 300000) return;
          const feld = w.querySelector(`[data-pebs-wg-unten="${f.k}"] textarea`);
          if (!feld || w.activeElement === feld || (w.activeElement && w.activeElement !== feld)) return;
          const pos = Math.min(typeof f.pos === "number" ? f.pos : feld.value.length, feld.value.length);
          try {
            feld.focus({ preventScroll: true }); // löst „focusin“ aus und würde die Stelle überschreiben – daher vorher gemerkt
            feld.setSelectionRange(pos, pos);
            f.pos = pos;
          } catch (x) {
            /* Feld nicht auswählbar */
          }
        });
        w.__pebsWgBeobachter.observe(w, { childList: true, subtree: true });
      }
    }

    // Merkt, dass im Frage-Feld getippt wird, und wo die Schreibmarke steht
    static schreibmarke(karte, el) {
      if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
      const f = karte.__pebsWgFrage;
      if (!f) return;
      f.tippt = Date.now();
      if (typeof el.selectionStart === "number") f.pos = el.selectionStart;
    }

    static async klick(karte, el) {
      const art = el.dataset.pebsWg;
      if (art === "oeffnen") {
        PebsWeitergeben.navigieren(el.getAttribute("href"));
        return;
      }
      if (el.disabled) return;
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      if (art === "frage-weg") {
        await PebsWeitergeben.frageWeg(karte, el);
        return;
      }
      if (art === "erledigt-zurueck") {
        await PebsWeitergeben.erledigtZurueck(karte, el);
        return;
      }
      if (!e) return;
      if (e.dom) {
        e.text = PebsWeitergeben.bereichText(el, e);
        if (e.text.startsWith(`${e.titel}\n`)) e.text = e.text.slice(e.titel.length + 1);
      }
      if (art === "kopieren") {
        const ok = await PebsWeitergeben.kopieren(PebsWeitergeben.kopierText(e));
        PebsWeitergeben.meldung(karte, el, ok ? "Kopiert" : "Kopieren ging nicht", ok);
      } else if (art === "teilen") {
        await PebsWeitergeben.teilen(karte, el, e);
      } else if (art === "aufgabe") {
        await PebsWeitergeben.alsAufgabe(karte, el, e, k);
      } else if (art === "fragen") {
        PebsWeitergeben.fragenFormular(karte, k);
      } else if (art === "antworten") {
        PebsWeitergeben.fragenFormular(karte, k, el.dataset.pebsWgQ || "");
      } else if (art === "fragen-zu") {
        karte.__pebsWgFrage = null;
        PebsWeitergeben.aktualisieren(karte, k);
      } else if (art === "senden") {
        await PebsWeitergeben.fragenSenden(karte, el, e, k);
      }
    }

    // Sichtbarer Text des Bereichs um die Leiste (ohne Knöpfe, Felder, Symbole und Erklärungen)
    static bereichText(el, e) {
      const leiste = el && el.closest ? el.closest("[data-pebs-wg-leiste]") : null;
      if (!leiste) return e.text || "";
      const wurzel = (typeof e.dom === "string" && leiste.closest(e.dom)) || leiste.parentElement;
      return PebsWeitergeben.domText(wurzel);
    }

    static domText(wurzel) {
      if (!wurzel) return "";
      const BLOCK = /^(DIV|P|LI|TR|H[1-6]|SECTION|TABLE|THEAD|TBODY|UL|OL|DL|DT|DD|DETAILS|SUMMARY|FIGURE|ARTICLE|HEADER|FOOTER|BLOCKQUOTE|PRE|HA-CARD)$/;
      const WEG = /^(BUTTON|SELECT|OPTION|INPUT|TEXTAREA|SCRIPT|STYLE|SVG|HA-ICON|DATALIST|TEMPLATE|CANVAS|IMG)$/;
      // Anzeigeart laut Stil: Ausgeblendetes fällt weg; Kästchen in der Zeile (Chips, Marken) bekommen Abstand
      const anzeige = (n) => {
        try {
          return typeof getComputedStyle === "function" && n.isConnected ? getComputedStyle(n).display || "" : "";
        } catch (_) {
          return "";
        }
      };
      let aus = "";
      const gehe = (n) => {
        if (n.nodeType === 3) {
          aus += n.nodeValue.replace(/\s+/g, " ");
          return;
        }
        if (n.nodeType !== 1) return;
        const t = String(n.tagName).toUpperCase();
        const kl = n.classList;
        if (WEG.test(t) || (kl && (kl.contains("pebs-wg") || kl.contains("pebs-hilfe") || kl.contains("pebs-mk-zettel")))) return;
        if (t === "BR") {
          aus += "\n";
          return;
        }
        const d = n === wurzel ? "" : anzeige(n);
        if (d === "none") return;
        const block = BLOCK.test(t);
        const kaestchen = !block && d !== "" && d !== "inline" && d !== "contents" && !/^table-/.test(d);
        if (block) aus += "\n";
        else if (kaestchen) aus += " ";
        if (t === "DETAILS" && !n.open) {
          const kopf = [...n.children].find((c) => String(c.tagName).toUpperCase() === "SUMMARY");
          if (kopf) gehe(kopf);
          aus += "\n";
          return;
        }
        n.childNodes.forEach(gehe);
        if (t === "TH") aus += ": ";
        else if (t === "TD") aus += "  ";
        if (block) aus += "\n";
        else if (kaestchen) aus += " ";
      };
      gehe(wurzel);
      return aus.split("\n").map((z) => z.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
    }

    static kopierText(e) {
      if (e.kopieren !== undefined && e.kopieren !== null) return String(e.kopieren);
      return [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean).join("\n\n");
    }

    static teilText(e) {
      const teile = [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean);
      if (e.quelle) teile.push(`– aus ${e.quelle} (Home Assistant)`);
      return teile.join("\n\n");
    }

    static kuerzen(t, n) {
      const x = String(t || "").trim();
      return x.length <= n ? x : `${x.slice(0, n - 1).trimEnd()}…`;
    }

    // Zwischenablage – ohne HTTPS (lokale Adresse, VPN) gibt es navigator.clipboard nicht, dann über ein Textfeld
    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (x) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      try {
        feld.setSelectionRange(0, text.length);
      } catch (x) {
        /* nicht überall nötig */
      }
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (x) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    // Android-App von Home Assistant (WebView mit der Schnittstelle „externalApp“)
    static androidApp() {
      const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
      return !!window.externalApp || (/Android/i.test(ua) && /Home ?Assistant\//i.test(ua));
    }

    // Die WebView der Android-App kennt navigator.share nicht – dort öffnet ein intent:-Link die Auswahl „Teilen mit …“
    static async teilen(karte, el, e) {
      const titel = e.betreff || e.titel || "";
      const text = PebsWeitergeben.teilText(e);
      if (PebsWeitergeben.androidApp()) {
        const k = encodeURIComponent;
        window.location.href = `intent:#Intent;action=android.intent.action.SEND;type=text/plain;S.android.intent.extra.SUBJECT=${k(titel)};S.android.intent.extra.TEXT=${k(text)};end`;
        return;
      }
      if (navigator.share) {
        try {
          await navigator.share({ title: titel, text });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return; // Auswahl geschlossen
        }
      }
      const ok = await PebsWeitergeben.kopieren(text);
      PebsWeitergeben.meldung(karte, el, ok ? "Kopiert – in der App einfügen" : "Teilen geht hier nicht", ok);
    }

    static aufgabenDa(karte) {
      const h = karte && karte._hass;
      return !!((h && h.services && h.services.familienaufgaben)
        || (typeof customElements !== "undefined" && customElements.get(PebsWeitergeben.FA_KARTE)));
    }

    // Sprunglink zur Aufgabe auf der Seite mit der Karte von peBs Familienaufgaben (Option „Link“ der Integration)
    static faLink(hass, id) {
      const st = (hass && hass.states) || {};
      let s = st["sensor.familienaufgaben"];
      if (!s) {
        const n = Object.keys(st).find((x) => x.startsWith("sensor.familienaufgaben") && "in_planung" in ((st[x] && st[x].attributes) || {}));
        s = n ? st[n] : null;
      }
      const basis = (s && s.attributes && s.attributes.link) || "/familienaufgaben";
      return `${basis}${basis.includes("?") ? "&" : "?"}aufgabe=${encodeURIComponent(id)}`;
    }

    // Formular von peBs Familienaufgaben vorausgefüllt über dieser Seite (ab Familienaufgaben 1.10.0); ältere Fassungen
    // legen nach Rückfrage direkt an. Abbrechen, Schließen oder die Zurück-Taste legen nichts an.
    static async alsAufgabe(karte, el, e, k) {
      const hass = karte._hass;
      const vorlage = {
        titel: PebsWeitergeben.kuerzen(String(e.aufgabe || e.titel || e.text || "").replace(/\s+/g, " "), 120),
        notiz: PebsWeitergeben.kuerzen(e.notiz || PebsWeitergeben.teilText(e), 5000),
        tags: Array.isArray(e.tags) ? e.tags : e.tags ? [e.tags] : [],
        quelle: e.quelle || "",
        verweis: k,
      };
      const tag = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) ? String(x) : "");
      if (tag(e.frist)) vorlage.frist = tag(e.frist);
      if (tag(e.geplant)) vorlage.geplant = tag(e.geplant);
      const K = typeof customElements !== "undefined" ? customElements.get(PebsWeitergeben.FA_KARTE) : null;
      let r = null;
      el.disabled = true;
      try {
        if (K && typeof K.neueAufgabe === "function") {
          r = await K.neueAufgabe(hass, vorlage); // null = abgebrochen
        } else if (hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.speichern) {
          // eslint-disable-next-line no-alert
          if (!confirm(`Aufgabe „${vorlage.titel}“ in peBs Familienaufgaben anlegen?`)) return;
          const aufgabe = { titel: vorlage.titel, notiz: vorlage.notiz, tags: vorlage.tags, verweis: k };
          if (vorlage.frist && vorlage.frist >= PebsWeitergeben.heute()) aufgabe.frist = vorlage.frist;
          if (vorlage.geplant && vorlage.geplant >= PebsWeitergeben.heute()) aufgabe.geplant = vorlage.geplant;
          const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "speichern", service_data: { aufgabe }, return_response: true });
          const a = (w && w.response) || {};
          if (!a.ok || !a.aufgabe) throw new Error(a.fehler || "Speichern ging nicht.");
          r = { id: a.aufgabe.id, titel: a.aufgabe.titel };
          PebsWeitergeben.meldung(karte, el, "Aufgabe angelegt", true);
        } else {
          PebsWeitergeben.meldung(karte, el, "peBs Familienaufgaben fehlt", false);
        }
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
      if (r && r.id) {
        const mitVerweis = !!(hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.verweise);
        PebsWeitergeben.merken(k, { id: r.id, titel: r.titel || vorlage.titel, link: r.link || PebsWeitergeben.faLink(hass, r.id), verweis: mitVerweis });
        PebsWeitergeben.aktualisieren(karte, k);
        PebsWeitergeben.verweiseLaden(karte, true);
      }
    }

    static heute() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }

    // Angelegte Aufgaben aus peBs Familienaufgaben (ab 1.13.0): Verweis → { id, titel, status, link } – für alle Karten
    // der Seite zusammen, höchstens einmal je Minute (sofort = nach dem Anlegen); ohne den Dienst bleibt es beim Gerät
    static async verweiseLaden(karte, sofort = false) {
      const hass = karte && karte._hass;
      if (!hass || !hass.services || !hass.services.familienaufgaben || !hass.services.familienaufgaben.verweise) return;
      if (typeof hass.callWS !== "function") return;
      const s = PebsWeitergeben.server || (PebsWeitergeben.server = { zeit: 0, laeuft: null, liste: null });
      if (s.laeuft) {
        if (!sofort) return;
        await s.laeuft;
      }
      if (!sofort && Date.now() - s.zeit < 60000) return;
      const start = Date.now();
      s.zeit = start;
      s.laeuft = (async () => {
        try {
          const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "verweise", service_data: {}, return_response: true });
          const v = w && w.response && w.response.verweise;
          if (v && typeof v === "object") {
            s.liste = v;
            s.stand = start;
          }
        } catch (x) {
          /* ohne Liste: nur, was dieses Gerät sich gemerkt hat */
        }
      })();
      await s.laeuft;
      s.laeuft = null;
      for (const kk of [...(PebsWeitergeben.karten || [])]) {
        if (!kk.isConnected) PebsWeitergeben.karten.delete(kk);
        else if (kk.shadowRoot && typeof kk.shadowRoot.querySelectorAll === "function") {
          kk.shadowRoot.querySelectorAll("[data-pebs-wg-unten]").forEach((u) => PebsWeitergeben.angelegtZeigen(kk, u.dataset.pebsWgUnten));
        }
      }
    }

    // Aufgabe zu einem Eintrag: aus peBs Familienaufgaben (jedes Gerät), sonst was sich dieses Gerät gemerkt hat
    static angelegt(k) {
      const liste = PebsWeitergeben.server && PebsWeitergeben.server.liste;
      const a = liste && liste[k];
      if (a && a.id) return { id: a.id, titel: a.titel, link: a.link, erledigt: a.status === "erledigt" };
      const g = PebsWeitergeben.gemerkt()[k] || null;
      // mit Verweis angelegt, laut der Liste (geholt nach dem Anlegen) aber nicht mehr da: inzwischen gelöscht
      if (g && (g.verweis || g.server) && liste && (PebsWeitergeben.server.stand || 0) > (g.zeit || 0)) return null;
      return g;
    }

    static angelegtHtml(k) {
      const a = PebsWeitergeben.angelegt(k);
      if (!a || !a.link) return "";
      const esc = PebsWeitergeben.esc;
      return `<span class="pebs-wg-angelegt"><ha-icon icon="mdi:clipboard-check-outline"></ha-icon><span>Als Aufgabe angelegt: <a href="${esc(a.link)}" data-pebs-wg="oeffnen" title="In peBs Familienaufgaben öffnen">${esc(a.titel || "öffnen")}</a>${a.erledigt ? " · erledigt" : ""}</span></span>`;
    }

    // Nur den Hinweis „Als Aufgabe angelegt“ unter einer Leiste erneuern (das Frage-Feld bleibt, wie es ist)
    static angelegtZeigen(karte, k) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") return;
      const neu = PebsWeitergeben.angelegtHtml(k);
      w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
        const alt = u.querySelector(".pebs-wg-angelegt");
        if ((alt ? alt.outerHTML : "") === neu) return;
        if (alt) alt.remove();
        if (neu) u.insertAdjacentHTML("afterbegin", neu);
      });
    }

    // Angelegte Aufgaben je Eintrag auf diesem Gerät (Browser bzw. App) – peBs Familienaufgaben gleicht den Speicher ab,
    // daher nach 20 Sekunden neu lesen
    static gemerkt() {
      if (!PebsWeitergeben.liste || Date.now() - (PebsWeitergeben.listeZeit || 0) > 20000) {
        PebsWeitergeben.listeZeit = Date.now();
        let d = {};
        try {
          d = JSON.parse(window.localStorage.getItem(PebsWeitergeben.SPEICHER) || "{}") || {};
        } catch (x) {
          d = {};
        }
        PebsWeitergeben.liste = d && typeof d === "object" ? d : {};
      }
      return PebsWeitergeben.liste;
    }

    static merken(k, a) {
      PebsWeitergeben.liste = null; // andere Karten haben vielleicht inzwischen etwas gemerkt
      const d = PebsWeitergeben.gemerkt();
      d[k] = { ...a, zeit: Date.now() };
      const alle = Object.entries(d);
      if (alle.length > 300) alle.sort((x, y) => (x[1].zeit || 0) - (y[1].zeit || 0)).slice(0, alle.length - 300).forEach(([n]) => delete d[n]);
      try {
        window.localStorage.setItem(PebsWeitergeben.SPEICHER, JSON.stringify(d));
      } catch (x) {
        /* ohne Speicher nur bis zum Neuladen */
      }
    }

    // Unter den Knöpfen: angelegte Aufgabe, Hinweis nach dem Senden, Frage-Feld, Fragen mit Antworten
    static untenHtml(karte, k, e) {
      const esc = PebsWeitergeben.esc;
      let html = PebsWeitergeben.angelegtHtml(k);
      if (!e || e.fragen === false) return html;
      const h = PebsWeitergeben.hinweise.get(k);
      if (h && Date.now() - h.zeit < 120000) html += `<div class="pebs-wg-klein">${esc(h.text)}</div>`;
      const f = karte.__pebsWgFrage;
      if (f && f.k === k && !f.auf) html += PebsWeitergeben.formularHtml(f, k, e); // „Antworten“: unter der Antwort
      return html + PebsWeitergeben.fragenHtml(karte, k, e);
    }

    // Nach einer Änderung nur die Teile unter den Knöpfen neu zeichnen (die Karte selbst bleibt, wie sie ist)
    static aktualisieren(karte, k) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") return;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
        u.innerHTML = PebsWeitergeben.untenHtml(karte, k, e);
      });
    }

    // ---- Claude fragen (über den peBs Assistenten)

    static fragenDa(karte, e) {
      if (!e || e.fragen === false || !e.quelle) return false;
      const h = karte && karte._hass;
      if (!(h && h.services && h.services.pebs_assistent && h.services.pebs_assistent.frage)) return false;
      const c = PebsWeitergeben.fragenCache.get(e.quelle);
      return !(c && c.darf === false);
    }

    static fragenLaden(karte, herkunft, jetzt = false) {
      const hass = karte && karte._hass;
      if (!hass || typeof hass.callWS !== "function") return Promise.resolve();
      let c = PebsWeitergeben.fragenCache.get(herkunft);
      if (!c) {
        c = { zeit: 0, liste: [], darf: true, laedt: null, karten: new Set() };
        PebsWeitergeben.fragenCache.set(herkunft, c);
      }
      c.karten.add(karte);
      if (c.laedt) return c.laedt;
      if (!jetzt && Date.now() - c.zeit < 120000) return Promise.resolve();
      c.laedt = hass.callWS({ type: "pebs_assistent/fragen", herkunft }).then((r) => {
        c.liste = (r && r.fragen) || [];
        c.sofort = !!(r && r.sofort);
        c.naechster = (r && r.naechster_lauf) || "";
        c.darf = true;
      }).catch((err) => {
        if (err && (err.code === "unauthorized" || /unauthori/i.test(String(err.message || err.code || "")))) c.darf = false;
      }).finally(() => {
        c.zeit = Date.now();
        c.laedt = null;
        [...c.karten].forEach((kt) => {
          if (kt.isConnected === false) {
            c.karten.delete(kt);
            return;
          }
          (kt.__pebsWg ? [...kt.__pebsWg.entries()] : []).forEach(([k, e]) => {
            if (e.quelle === herkunft) PebsWeitergeben.aktualisieren(kt, k);
          });
        });
        // Offene Fragen: in einer Minute wieder nachsehen
        clearTimeout(c.uhr);
        if (c.karten.size && c.liste.some((f) => (f.auftraege || []).some((x) => PebsWeitergeben.OFFEN.includes(x.status)))) {
          c.uhr = setTimeout(() => {
            const kt = [...c.karten].find((x) => x.isConnected !== false);
            if (kt) PebsWeitergeben.fragenLaden(kt, herkunft, true);
          }, 60000);
        }
      });
      return c.laedt;
    }

    // auf = Kennung der Antwort von Claude, auf die man antwortet („Antworten“) – das Feld steht dann unter ihr
    static fragenFormular(karte, k, auf = "") {
      const alt = karte.__pebsWgFrage;
      karte.__pebsWgFrage = alt && alt.k === k && (alt.auf || "") === auf ? null : { k, text: "", wann: "sofort", auf };
      if (alt && alt.k !== k) PebsWeitergeben.aktualisieren(karte, alt.k);
      PebsWeitergeben.aktualisieren(karte, k);
      if (karte.__pebsWgFrage) {
        const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
        if (feld) feld.focus();
      }
    }

    static formularHtml(f, k, e) {
      const esc = PebsWeitergeben.esc;
      const c = PebsWeitergeben.fragenCache.get(e.quelle) || {};
      const optionen = [["sofort", c.sofort === false ? "Sofort (ohne Token: beim nächsten Lauf)" : "Sofort"], ["stunden:1", "In 1 Stunde"],
        ["stunden:3", "In 3 Stunden"], ["morgen", "Morgen früh"], ["lauf", "Mit dem nächsten Lauf"]];
      const platz = f.auf ? "Deine Antwort – z. B. „Passt so, ist für mich in Ordnung“"
        : "Frage an Claude zu diesem Eintrag – z. B. „Was ist das?“ oder „Was soll ich tun?“";
      const abhaken = e.erledigen ? " Schreibst du, dass die Sache für dich erledigt oder in Ordnung ist, hakt Claude den Eintrag selbst ab – mit „Rückgängig“ darunter." : "";
      return `<div class="pebs-wg-form${f.auf ? " pebs-wg-antwort" : ""}"><textarea data-pebs-wg-feld="text" rows="2" placeholder="${esc(platz)}">${esc(f.text || "")}</textarea>`
        + `<div class="pebs-wg-zeile"><select data-pebs-wg-feld="wann">${optionen.map(([w, t]) => `<option value="${w}"${w === f.wann ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`
        + `<button type="button" class="pebs-wg-knopf" data-pebs-wg="senden" data-pebs-wg-k="${k}"><ha-icon icon="mdi:send"></ha-icon><span>Senden</span></button>`
        + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="fragen-zu" data-pebs-wg-k="${k}"><span>Abbrechen</span></button></div>`
        + `<div class="pebs-wg-klein">${f.auf ? "Claude sieht dazu seine Antwort darüber und den Text dieses Eintrags." : "Claude bekommt dazu den Text dieses Eintrags (wie bei „Kopieren“) und kann in peBs Kontoauszüge und Paperless nachsehen – nur lesend."}${abhaken} Beantwortet wird über die Claude-Aufgabe des peBs Assistenten.</div></div>`;
    }

    static async fragenSenden(karte, el, e, k) {
      const f = karte.__pebsWgFrage || {};
      const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
      const text = String((feld && feld.value) || f.text || "").trim();
      if (!text) {
        PebsWeitergeben.meldung(karte, el, "Bitte eine Frage eingeben", false);
        return;
      }
      const [wann, stunden] = String(f.wann || "sofort").split(":");
      if (e.dom) e.text = PebsWeitergeben.bereichText(el, e);
      el.disabled = true;
      try {
        const r = await karte._hass.callWS({
          type: "call_service", domain: "pebs_assistent", service: "frage", return_response: true,
          service_data: {
            herkunft: e.quelle, schluessel: k, titel: PebsWeitergeben.kuerzen(e.titel || "", 160),
            kontext: PebsWeitergeben.kuerzen([e.titel, e.text].filter(Boolean).join("\n\n"), 4000), text, wann,
            ...(stunden ? { stunden: Number(stunden) } : {}), pfad: `${window.location.pathname}${window.location.search}`.slice(0, 300),
            ...(f.auf ? { antwort_auf: f.auf } : {}), ...(e.erledigen ? { erledigen: e.erledigen } : {}),
          },
        });
        const a = (r && r.response) || {};
        if (!a.ok) throw new Error(a.fehler || "Senden ging nicht.");
        karte.__pebsWgFrage = null;
        PebsWeitergeben.hinweise.set(k, { text: a.hinweis || "Gesendet.", zeit: Date.now() });
        PebsWeitergeben.aktualisieren(karte, k);
        await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
    }

    static zeitText(iso) {
      if (!iso) return "";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      const heute = new Date();
      const uhr = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      if (d.toDateString() === heute.toDateString()) return `heute ${uhr}`;
      const morgen = new Date(heute.getTime() + 86400000);
      if (d.toDateString() === morgen.toDateString()) return `morgen ${uhr}`;
      return `${d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })} ${uhr}`;
    }

    static fragenHtml(karte, k, e) {
      const c = PebsWeitergeben.fragenCache.get(e.quelle);
      const f = c && (c.liste || []).find((x) => x.schluessel === k);
      if (!f || !(f.auftraege || []).length) return "";
      const esc = PebsWeitergeben.esc;
      const zt = PebsWeitergeben.zeitText;
      const lauf = `beim nächsten Lauf${c.naechster ? ` (${zt(c.naechster)})` : ""}`;
      const liste = f.auftraege.slice(-5);
      const offenesFeld = karte.__pebsWgFrage && karte.__pebsWgFrage.k === k ? karte.__pebsWgFrage : null;
      return liste.map((x, i) => {
        const stand = {
          geplant: `geplant für ${zt(x.faellig)}`,
          faellig: x.wann === "lauf" || !c.sofort ? `kommt ${lauf} dran` : "Claude wird gestartet …",
          laeuft: `Claude arbeitet daran${x.gestartet ? ` (seit ${zt(x.gestartet)})` : ""}`,
          beantwortet: `beantwortet ${zt(x.beantwortet)}`,
          abgebrochen: "abgebrochen",
          fehler: x.fehler || "nicht beantwortet",
        }[x.status] || x.status;
        const neu = x.status === "beantwortet" && (!x.gelesen || PebsWeitergeben.neuGezeigt.has(x.id));
        if (x.status === "beantwortet" && !x.gelesen && !PebsWeitergeben.neuGezeigt.has(x.id)) {
          PebsWeitergeben.neuGezeigt.add(x.id);
          karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", service_data: { aktion: "gelesen", auftrag: x.id } }).catch(() => {});
        }
        const offen = PebsWeitergeben.OFFEN.includes(x.status);
        let html = `<div class="pebs-wg-auftrag${neu ? " pebs-wg-neu" : ""}"><div class="pebs-wg-q"><ha-icon icon="mdi:account-question-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.text)}</div><div class="pebs-wg-klein">${esc(stand)}${neu ? " · <b>neu</b>" : ""}</div></div></div>`;
        if (x.antwort) {
          const quellen = (x.quellen || []).map((q) => q.titel || (q.paperless_id ? `Paperless #${q.paperless_id}` : "")).filter(Boolean);
          const wg = PebsWeitergeben.knoepfe(karte, {
            id: `antwort:${x.id}`, titel: `Antwort von Claude: ${e.titel || ""}`, fragen: false, quelle: e.quelle, tags: e.tags,
            aufgabe: `${e.titel || ""}: ${String(x.text || "").split("\n")[0]}`, kopieren: x.antwort,
            text: [`Frage (${zt(x.erstellt)}):\n${x.text}`, `Antwort von Claude (${zt(x.beantwortet)}):\n${x.antwort}`, x.erledigt && x.erledigt.ok && !x.erledigt.zurueck ? `Von Claude abgehakt: ${x.erledigt.text}` : "", quellen.length ? `Quellen:\n${quellen.map((q) => `• ${q}`).join("\n")}` : "", `Zum Eintrag:\n${e.text || ""}`].filter(Boolean).join("\n\n"),
          }, { kompakt: true });
          html += `<div class="pebs-wg-a"><ha-icon icon="mdi:robot-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.antwort)}</div>${quellen.length ? `<div class="pebs-wg-klein">Quellen: ${esc(quellen.join(" · "))}</div>` : ""}${PebsWeitergeben.erledigtHtml(k, x)}${wg}</div></div>`;
        }
        // „Antworten“ nur unter der letzten Antwort – das Feld öffnet sich direkt darunter
        const antworten = i === liste.length - 1 && x.status === "beantwortet" ? `<button type="button" class="pebs-wg-knopf" data-pebs-wg="antworten" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Claude auf diese Antwort antworten – direkt hier"><ha-icon icon="mdi:reply-outline"></ha-icon><span>Antworten</span></button>` : "";
        html += `<div class="pebs-wg-zeile">${antworten}<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="frage-weg" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" data-pebs-wg-aktion="${offen ? "abbrechen" : "entfernen"}"><span>${offen ? "Abbrechen" : "Entfernen"}</span></button></div>`;
        if (offenesFeld && offenesFeld.auf === x.id) html += PebsWeitergeben.formularHtml(offenesFeld, k, e);
        return `${html}</div>`;
      }).join("");
    }

    static async frageWeg(karte, el) {
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      el.disabled = true;
      try {
        await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: el.dataset.pebsWgAktion, auftrag: el.dataset.pebsWgQ } });
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      }
      if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    }

    // Ab Assistent 1.68.0: Claude hat den Eintrag abgehakt (bzw. es ging nicht, bzw. es ist zurückgenommen)
    static erledigtHtml(k, x) {
      const r = x && x.erledigt;
      if (!r || !r.text) return "";
      const esc = PebsWeitergeben.esc;
      const zt = PebsWeitergeben.zeitText;
      if (r.zurueck) return `<div class="pebs-wg-erl pebs-wg-erl-zurueck"><ha-icon icon="mdi:undo-variant"></ha-icon><span>${esc(r.zurueck_text || "Abhaken zurückgenommen")} · ${esc(zt(r.zurueck))}</span></div>`;
      if (!r.ok) return `<div class="pebs-wg-erl pebs-wg-erl-fehler"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>Nicht abgehakt: ${esc(r.text)}</span></div>`;
      return `<div class="pebs-wg-erl"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(String(r.text).replace(/\.\s*$/, ""))} – von Claude${r.zeit ? `, ${esc(zt(r.zeit))}` : ""}</span>`
        + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="erledigt-zurueck" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Den Eintrag wieder öffnen"><ha-icon icon="mdi:undo-variant"></ha-icon><span>Rückgängig</span></button></div>`;
    }

    static async erledigtZurueck(karte, el) {
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      el.disabled = true;
      try {
        const r = await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: "erledigt_zurueck", auftrag: el.dataset.pebsWgQ } });
        const a = (r && r.response) || {};
        if (!a.ok) throw new Error(a.fehler || "Zurücknehmen ging nicht.");
        PebsWeitergeben.hinweise.set(k, { text: a.text || "Zurückgenommen.", zeit: Date.now() });
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
      if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    }

    // Kurze Rückmeldung am Knopf (ist er inzwischen neu gezeichnet, am neuen)
    static meldung(karte, el, text, ok = true) {
      const w = karte.shadowRoot;
      if (el && !el.isConnected && w && typeof w.querySelector === "function") {
        el = w.querySelector(`[data-pebs-wg="${el.dataset.pebsWg}"][data-pebs-wg-k="${el.dataset.pebsWgK}"]`) || el;
      }
      if (!el || !el.isConnected) return;
      if (el.__pebsWgVorher === undefined) el.__pebsWgVorher = el.innerHTML;
      el.innerHTML = `<ha-icon icon="${ok ? "mdi:check" : "mdi:alert-circle-outline"}"></ha-icon><span>${PebsWeitergeben.esc(text)}</span>`;
      el.classList.toggle("pebs-wg-ok", !!ok);
      el.classList.toggle("pebs-wg-fehler", !ok);
      clearTimeout(el.__pebsWgUhr);
      el.__pebsWgUhr = setTimeout(() => {
        el.innerHTML = el.__pebsWgVorher;
        el.__pebsWgVorher = undefined;
        el.classList.remove("pebs-wg-ok", "pebs-wg-fehler");
      }, 2500);
    }

    static navigieren(pfad) {
      if (!pfad) return;
      if (/^https?:/i.test(pfad)) {
        window.open(pfad, "_blank", "noopener");
        return;
      }
      window.history.pushState(null, "", pfad);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    }

    static esc(s) {
      return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
  }
  PebsWeitergeben.FA_KARTE = "familienaufgaben-karte";
  PebsWeitergeben.SPEICHER = "pebs-weitergeben-aufgaben";
  PebsWeitergeben.OFFEN = ["geplant", "faellig", "laeuft"];
  PebsWeitergeben.liste = null;
  PebsWeitergeben.fragenCache = new Map(); // Herkunft → { zeit, liste, darf, sofort, naechster, laedt, karten, uhr }
  PebsWeitergeben.hinweise = new Map(); // Schlüssel → Hinweis nach dem Senden
  PebsWeitergeben.neuGezeigt = new Set(); // Antworten, die beim Zeigen neu waren (bleiben bis zum Neuladen markiert)
  PebsWeitergeben.STIL = `.pebs-wg { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:8px 0 2px; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf { all:unset; box-sizing:border-box; display:inline-flex; align-items:center; gap:5px; min-height:30px;
      padding:4px 12px; margin:0; border-radius:16px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.85rem; line-height:1.2;
      white-space:nowrap; color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:inherit; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .08); }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf[disabled] { opacity:.55; cursor:progress; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-ok { color:var(--success-color, #43a047); border-color:currentColor; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-fehler { color:var(--error-color, #db4437); border-color:currentColor; white-space:normal; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-leise { color:var(--secondary-text-color, #727272); }
    .pebs-wg.pebs-wg-kompakt { margin:6px 0 0; gap:4px; }
    .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf { min-height:26px; padding:2px 9px; font-size:.78rem; }
    .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:16px; width:16px; height:16px; }
    .pebs-wg .pebs-wg-unten { flex-basis:100%; min-width:0; display:flex; flex-direction:column; gap:6px; }
    .pebs-wg .pebs-wg-unten:empty { display:none; }
    .pebs-wg .pebs-wg-angelegt { display:flex; align-items:center; gap:6px; font-size:.82rem; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-angelegt ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-angelegt a { color:var(--primary-color, #03a9f4); cursor:pointer; text-decoration:none; }
    .pebs-wg .pebs-wg-klein { font-size:.78rem; line-height:1.35; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-form { display:flex; flex-direction:column; gap:6px; padding:8px; border:1px solid var(--divider-color, #ddd); border-radius:10px; }
    .pebs-wg .pebs-wg-form textarea { box-sizing:border-box; width:100%; min-height:54px; resize:vertical; margin:0; font:inherit; font-size:.9rem;
      padding:6px 8px; border-radius:8px; border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-wg .pebs-wg-form select { box-sizing:border-box; max-width:100%; margin:0; font:inherit; font-size:.85rem; padding:4px 6px; border-radius:8px;
      border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-wg .pebs-wg-zeile { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
    .pebs-wg .pebs-wg-auftrag { border:1px solid var(--divider-color, #ddd); border-radius:10px; padding:6px 10px; font-size:.88rem; line-height:1.4; }
    .pebs-wg .pebs-wg-auftrag.pebs-wg-neu { border-color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-q, .pebs-wg .pebs-wg-a { display:flex; align-items:flex-start; gap:8px; }
    .pebs-wg .pebs-wg-q > div, .pebs-wg .pebs-wg-a > div { min-width:0; flex:1; }
    .pebs-wg .pebs-wg-a { margin-top:6px; padding-top:6px; border-top:1px dashed var(--divider-color, #ddd); }
    .pebs-wg .pebs-wg-q > ha-icon, .pebs-wg .pebs-wg-a > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:1px 0 0; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-a > ha-icon { color:var(--primary-color, #03a9f4); }
    .pebs-wg .pebs-wg-text { white-space:pre-line; overflow-wrap:anywhere; }
    .pebs-wg .pebs-wg-auftrag .pebs-wg-zeile { margin-top:4px; }
    .pebs-wg .pebs-wg-auftrag .pebs-wg-form.pebs-wg-antwort { margin-top:6px; }
    .pebs-wg .pebs-wg-erl { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:6px; padding:4px 8px; border-radius:8px;
      font-size:.85rem; line-height:1.35; background:rgba(67, 160, 71, .1); }
    .pebs-wg .pebs-wg-erl > span { flex:1; min-width:160px; overflow-wrap:anywhere; }
    .pebs-wg .pebs-wg-erl > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler { background:rgba(219, 68, 55, .08); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler > ha-icon { color:var(--error-color, #db4437); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck { background:transparent; padding-left:0; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck > ha-icon { color:inherit; }
    @media print { .pebs-wg { display:none !important; } }`;
  // ------------------------------------------------------------------ Ende „Weitergeben“

  // ------------------------------------------------------------------ Verbund (gleich in allen peBs-Karten)
  // peBs-Verbund: Unter jedem Eintrag (Meldung, Hinweis, Aufgabe, Frage …) steht eingeklappt eine Kurzzeile „Dazu in
  // anderen Integrationen: …“ – was die Zentrale im peBs Assistenten (Dienst zusammenhang, ab Assistent 1.69.0) zu
  // diesem Eintrag in den anderen peBs-Integrationen findet: dieselbe Sache dort (mit Stand), Buchungen, Bestellungen,
  // Dokumente, Mails, Claude-Fragen und Aufgaben. Antippen klappt alles auf, „Öffnen“ springt zum Eintrag. Wurde
  // dieselbe Sache woanders erledigt, steht darunter „Erledigt in … am …“. Ohne die Zentrale fehlt die Zeile; findet
  // sie nichts, auch.
  // Karte: PebsVerbund.html(karte, { herkunft, id, schluessel, bezuege }) gibt die Zeile als HTML zurück – herkunft =
  // Domain der Integration, id = Kennung des Eintrags dort, schluessel = Schlüssel aus „Weitergeben“
  // (PebsWeitergeben.schluessel, daran hängen Claude-Fragen und Aufgaben), bezuege = Liste „art:wert“ (buchung:…,
  // vertrag:…, bestellnr:…, vertragsnr:…, paperless:…, mail:…; Beschreibung in docs/verbund.md im Repo
  // peBs-Assistent). Die Kurzzeilen aller gezeigten Einträge holt der Baustein gesammelt mit einem Aufruf kurz nach
  // dem Zeichnen (gemerkt PebsVerbund.MERKEN_MS), das Aufgeklappte beim Antippen. Er zeichnet nur seine eigene Zeile
  // neu – die Karte muss dafür nichts tun. Klicks fängt er an this.shadowRoot ab (Erfassungsphase).
  class PebsVerbund {
    static html(karte, e) {
      if (!karte || !e || !e.herkunft || !e.id || !PebsVerbund.da(karte)) return "";
      const k = PebsVerbund.schluessel(e);
      PebsVerbund.eintraege.set(k, {
        herkunft: String(e.herkunft), id: String(e.id), schluessel: e.schluessel ? String(e.schluessel) : "",
        bezuege: (Array.isArray(e.bezuege) ? e.bezuege : []).map(String).slice(0, 80),
      });
      PebsVerbund.binden(karte);
      PebsVerbund.planen(karte, k);
      return `<div class="pebs-vb" data-pebs-vb="${k}">${PebsVerbund.zeile(k)}</div>`;
    }

    static da(karte) {
      const s = karte && karte._hass && karte._hass.services;
      return !!(s && s.pebs_assistent && s.pebs_assistent.zusammenhang);
    }

    static schluessel(e) {
      const s = `${e.herkunft}|${e.id}`;
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return `v${h.toString(36)}`;
    }

    // Kurzzeile (zugeklappt) bzw. alles (aufgeklappt)
    static zeile(k) {
      const esc = PebsVerbund.esc;
      const r = PebsVerbund.cache.get(k);
      if (!r || !r.daten) return "";
      const d = r.daten;
      const erledigt = d.erledigt && d.erledigt.text
        ? `<div class="pebs-vb-erledigt"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(d.erledigt.text)}</span></div>` : "";
      if (!d.anzahl) return erledigt;
      const auf = PebsVerbund.offen.has(k);
      const kopf = `<div class="pebs-vb-kopf" data-pebs-vb-auf="${k}" role="button" tabindex="0" title="${auf ? "Zuklappen" : "Alles zeigen, was die anderen peBs-Integrationen dazu wissen"}">`
        + `<ha-icon icon="mdi:link-variant"></ha-icon><span><b>Dazu in anderen Integrationen:</b> ${esc(d.kurz || `${d.anzahl} Treffer`)}</span>`
        + `<ha-icon class="pebs-vb-pfeil" icon="mdi:chevron-${auf ? "up" : "down"}"></ha-icon></div>`;
      return kopf + erledigt + (auf ? `<div class="pebs-vb-inhalt">${PebsVerbund.voll(k)}</div>` : "");
    }

    static voll(k) {
      const esc = PebsVerbund.esc;
      const r = PebsVerbund.cache.get(k);
      const v = r && r.voll;
      if (!v) return `<div class="pebs-vb-klein">${r && r.vollFehler ? esc(r.vollFehler) : "Wird geladen …"}</div>`;
      const gruppen = v.gruppen || [];
      if (!gruppen.length) return `<div class="pebs-vb-klein">Nichts mehr gefunden.</div>`;
      return gruppen.map((g) => `<div class="pebs-vb-gruppe"><div class="pebs-vb-gname">${g.icon ? `<ha-icon icon="${esc(g.icon)}"></ha-icon>` : ""}${esc(g.name || g.domain || "")}</div>`
        + (g.treffer || []).map((t) => {
          const stand = t.status_text ? `<span class="pebs-vb-stand${t.status && t.status !== "offen" ? " zu" : ""}">${esc(t.status_text)}</span>` : "";
          const link = t.link && t.link.pfad ? `<a href="#" data-pebs-vb-link="${esc(t.link.pfad)}" title="Dort öffnen">Öffnen</a>` : "";
          return `<div class="pebs-vb-treffer"><div class="pebs-vb-titel">${esc(t.titel || "")}${stand}${link}</div>${t.text ? `<div class="pebs-vb-text">${esc(t.text)}</div>` : ""}</div>`;
        }).join("") + "</div>").join("");
    }

    // Kurzzeilen gesammelt holen: alle Einträge der Karte ohne frische Antwort mit einem Aufruf
    static planen(karte, k) {
      const r = PebsVerbund.cache.get(k);
      if (r && (r.laedt || Date.now() - r.zeit < PebsVerbund.MERKEN_MS)) return;
      PebsVerbund.wartend.add(k);
      PebsVerbund.karteZuletzt = karte;
      clearTimeout(PebsVerbund.uhr);
      PebsVerbund.uhr = setTimeout(() => PebsVerbund.laden(), 80);
    }

    static async laden() {
      const karte = PebsVerbund.karteZuletzt;
      const hass = karte && karte._hass;
      const keys = [...PebsVerbund.wartend].slice(0, 120);
      PebsVerbund.wartend.clear();
      if (!hass || typeof hass.callWS !== "function" || !keys.length) return;
      const liste = keys.map((k) => ({ ref: k, ...PebsVerbund.eintraege.get(k) })).filter((e) => e.herkunft);
      keys.forEach((k) => PebsVerbund.cache.set(k, { ...(PebsVerbund.cache.get(k) || {}), laedt: true, zeit: Date.now() }));
      let antwort = null;
      try {
        const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: liste }, return_response: true });
        antwort = (w && w.response && w.response.eintraege) || {};
      } catch (x) {
        antwort = {};
      }
      keys.forEach((k) => {
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, laedt: false, zeit: Date.now(), daten: antwort[k] || { anzahl: 0 }, voll: alt.voll && antwort[k] ? alt.voll : null });
        PebsVerbund.zeichnen(k);
      });
    }

    static async vollLaden(karte, k) {
      const hass = karte && karte._hass;
      const e = PebsVerbund.eintraege.get(k);
      if (!hass || !e) return;
      try {
        const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: [{ ref: k, ...e }], voll: true }, return_response: true });
        const d = w && w.response && w.response.eintraege && w.response.eintraege[k];
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, daten: d || alt.daten, voll: d || { gruppen: [] }, vollFehler: "", zeit: Date.now() });
      } catch (x) {
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, vollFehler: `Nicht geladen: ${x.message || x}` });
      }
      PebsVerbund.zeichnen(k);
    }

    // nur die eigene Zeile neu zeichnen – in allen Karten, die sie zeigen
    static zeichnen(k) {
      for (const karte of PebsVerbund.karten) {
        const w = karte.shadowRoot;
        if (!w || typeof w.querySelectorAll !== "function") continue;
        w.querySelectorAll(`[data-pebs-vb="${k}"]`).forEach((el) => { el.innerHTML = PebsVerbund.zeile(k); });
      }
    }

    static binden(karte) {
      PebsVerbund.karten.add(karte);
      const w = karte.shadowRoot;
      if (!w || typeof w.addEventListener !== "function") return;
      if (!w.__pebsVbBlatt) {
        try {
          w.__pebsVbBlatt = new CSSStyleSheet();
          w.__pebsVbBlatt.replaceSync(PebsVerbund.STIL);
        } catch (x) {
          w.__pebsVbBlatt = "ohne";
        }
      }
      if (w.__pebsVbBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsVbBlatt)) {
        try {
          w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsVbBlatt];
        } catch (x) {
          /* ohne eigenen Stil */
        }
      }
      if (w.__pebsVbAn) return;
      w.__pebsVbAn = true;
      const handeln = (ev) => {
        const t = ev.target && ev.target.closest ? ev.target : null;
        if (!t) return;
        const link = t.closest("[data-pebs-vb-link]");
        const auf = link ? null : t.closest("[data-pebs-vb-auf]");
        if (!link && !auf) return;
        if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        ev.stopPropagation();
        if (link) {
          PebsVerbund.navigieren(link.dataset.pebsVbLink);
          return;
        }
        const k = auf.dataset.pebsVbAuf;
        if (PebsVerbund.offen.has(k)) PebsVerbund.offen.delete(k);
        else {
          PebsVerbund.offen.add(k);
          const r = PebsVerbund.cache.get(k);
          if (!r || !r.voll) PebsVerbund.vollLaden(karte, k);
        }
        PebsVerbund.zeichnen(k);
      };
      w.addEventListener("click", handeln, true);
      w.addEventListener("keydown", handeln, true);
    }

    static navigieren(pfad) {
      if (!pfad) return;
      window.history.pushState(null, "", pfad);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    }

    // nach einer eigenen Antwort (Erledigt, Ignorieren …): Kurzzeilen neu holen
    static vergessen() {
      PebsVerbund.cache.clear();
    }

    static esc(s) {
      return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
  }
  PebsVerbund.MERKEN_MS = 120000;
  PebsVerbund.eintraege = new Map(); // Schlüssel → { herkunft, id, schluessel, bezuege }
  PebsVerbund.cache = new Map(); // Schlüssel → { zeit, laedt, daten, voll, vollFehler }
  PebsVerbund.offen = new Set();
  PebsVerbund.wartend = new Set();
  PebsVerbund.karten = new Set();
  PebsVerbund.karteZuletzt = null;
  PebsVerbund.uhr = null;
  PebsVerbund.STIL = `.pebs-vb { margin:6px 0 0; font-size:.85rem; line-height:1.35; }
    .pebs-vb:empty { display:none; }
    .pebs-vb .pebs-vb-kopf { display:flex; align-items:flex-start; gap:6px; padding:5px 8px; border-radius:8px; cursor:pointer;
      border:1px dashed var(--divider-color, #ddd); color:var(--secondary-text-color, #727272); -webkit-user-select:none; user-select:none; }
    .pebs-vb .pebs-vb-kopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .06); }
    .pebs-vb .pebs-vb-kopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-vb .pebs-vb-kopf b { color:var(--primary-text-color, #212121); font-weight:600; }
    .pebs-vb .pebs-vb-kopf > span { flex:1; min-width:0; overflow-wrap:anywhere; }
    .pebs-vb ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:1px 0 0; }
    .pebs-vb .pebs-vb-kopf > ha-icon:first-child { color:var(--primary-color, #03a9f4); }
    .pebs-vb .pebs-vb-erledigt { display:flex; align-items:center; gap:6px; margin:4px 2px 0; color:var(--success-color, #43a047); font-size:.82rem; }
    .pebs-vb .pebs-vb-inhalt { margin:4px 0 0 10px; padding-left:10px; border-left:2px solid var(--divider-color, #ddd); display:flex; flex-direction:column; gap:8px; }
    .pebs-vb .pebs-vb-gname { display:flex; align-items:center; gap:5px; font-weight:600; font-size:.8rem; color:var(--secondary-text-color, #727272);
      text-transform:none; margin-bottom:2px; }
    .pebs-vb .pebs-vb-treffer { padding:3px 0; }
    .pebs-vb .pebs-vb-titel { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px; color:var(--primary-text-color, #212121); overflow-wrap:anywhere; }
    .pebs-vb .pebs-vb-titel a { color:var(--primary-color, #03a9f4); text-decoration:none; font-size:.8rem; cursor:pointer; }
    .pebs-vb .pebs-vb-text { font-size:.8rem; color:var(--secondary-text-color, #727272); white-space:pre-line; overflow-wrap:anywhere; }
    .pebs-vb .pebs-vb-stand { font-size:.72rem; padding:0 6px; border-radius:8px; border:1px solid var(--warning-color, #ffa600); color:var(--warning-color, #ffa600); }
    .pebs-vb .pebs-vb-stand.zu { border-color:var(--success-color, #43a047); color:var(--success-color, #43a047); }
    .pebs-vb .pebs-vb-klein { font-size:.8rem; color:var(--secondary-text-color, #727272); }
    @media print { .pebs-vb { display:none !important; } }`;
  // ------------------------------------------------------------------ Ende „Verbund“

  class BestelllisteCard extends HTMLElement {
    // Rückmeldung beim Speichern (Knopf blinkt, dann ✓ oder ✗)
    get _sp() {
      if (!this.__sp) this.__sp = new PebsSpeichern(this.shadowRoot);
      return this.__sp;
    }

    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      PebsPosition.anbinden(this.shadowRoot);
      this._mk = new PebsMarkieren(this.shadowRoot);
      PebsLeeren.anbinden(this.shadowRoot); // ✕ zum Leeren in allen Eingabe- und Suchfeldern
      PebsAktualisieren.anbinden(this.shadowRoot); // animierte Aktualisieren-Knöpfe
      this._f = { year: '', shop: '', cat: '', who: '', status: '', q: '' };
      this._view = 'overview';
      this._sort = 'neu';
      this._shown = PAGE;
      this._open = new Set();
      this._help = false;
      this._timer = null;
      this._touched = false;      // Filter vom Nutzer geändert → Standardzeitraum nicht mehr überschreiben
      this._store = null;         // { einstellungen, korrekturen } aus dem Datenspeicher
      this._storeState = 'off';   // off | loading | ok | error
      this._loading = false;
      this._waiting = false;      // erste Anzeige wartet kurz auf die Korrekturen
      this._edit = null;          // { id, draft } – geöffneter Bearbeiten-Bereich
      this._bulk = null;          // { who, all } – Mehrfachzuordnung
      this._settings = null;      // Entwurf der Einstellungen, wenn geöffnet
      this._msg = null;
      this._busy = false;
      this._groups = new Map();
      this._lastRows = [];
      this._unsub = null;
      this._syncBusy = false;     // Start des Abgleichs läuft gerade
      this._syncNote = null;      // Hinweis nach dem Abgleich, wenn die Liste noch nicht neu geladen ist
      this._syncSigLast = undefined;
      this._delArmed = 0;         // „Schlüssel entfernen“ einmal angetippt (Bestätigung)
      this._loadState();
      this.shadowRoot.addEventListener('click', (e) => this._onClick(e));
      this.shadowRoot.addEventListener('change', (e) => this._onChange(e));
      this.shadowRoot.addEventListener('input', (e) => this._onInput(e));
      this.shadowRoot.addEventListener('pointerover', (e) => this._pieHover(e, true));
      this.shadowRoot.addEventListener('pointerout', (e) => this._pieHover(e, false));
      this.shadowRoot.addEventListener('focusin', (e) => this._pieHover(e, true));
      this.shadowRoot.addEventListener('focusout', (e) => this._pieHover(e, false));
    }

    static getStubConfig() { return { bestellungen: [] }; }

    getCardSize() { return 12; }

    getGridOptions() { return { columns: 'full' }; }

    set hass(hass) {
      const first = !this._hass;
      this._hass = hass;
      const dark = !!(hass && hass.themes && hass.themes.darkMode);
      if (dark !== this._dark) {
        this._dark = dark;
        const w = this.shadowRoot.querySelector('.wrap');
        if (w) w.classList.toggle('dark', dark);
      }
      if (this._config && this._config.daten && this._storeState !== 'ok' && !this._loading && !this._loadTried) this._loadStore();
      this._subscribe();
      if (first && this._config && this.shadowRoot.querySelector('.wrap')) { this._renderTop(); this._render(); }
      if (this._rows && this._kontoDa()) {
        const imp = hass.states && hass.states[KONTO_IMPORT] ? hass.states[KONTO_IMPORT].state : '';
        const neu = imp !== this._kontoImport;
        this._kontoImport = imp;
        if (neu || Date.now() - (this._kontoZeit || 0) > 15 * 60000) this._kontoLaden(neu);
      }
      // Stand des Abgleichs: nur bei echter Änderung neu zeichnen (set hass kommt bei jeder Zustandsänderung in HA)
      const sig = this._config ? this._syncSig() : '';
      if (sig !== this._syncSigLast) {
        this._syncSigLast = sig;
        if (!first) this._renderSync();
        this._syncCheckDone();
      }
    }

    connectedCallback() {
      this._subscribe();
      // ab 1.14.0 (peBs-Verbund): ?pebs_suche=<Bestellnummer> aus einer anderen peBs-Karte – Liste mit dieser Suche
      if (!this._ortHoerer) this._ortHoerer = () => setTimeout(() => this._sprungLesen(), 0);
      window.addEventListener('location-changed', this._ortHoerer);
      window.addEventListener('popstate', this._ortHoerer);
      this._sprungLesen();
    }

    _sprungLesen() {
      const q = new URLSearchParams(location.search);
      const suche = String(q.get('pebs_suche') || '').trim().slice(0, 80);
      const schluessel = suche ? location.pathname + location.search : '';
      if (!suche || schluessel === this._sprungZuletzt) return;
      this._sprungZuletzt = schluessel;
      this._f = { ...this._f, year: '', shop: '', cat: '', who: '', status: '', q: suche.toLowerCase() };
      this._touched = true;
      this._view = 'list';
      this._shown = PAGE;
      const inp = this.shadowRoot.querySelector('input[data-f="q"]');
      if (inp) inp.value = suche;
      if (this._config && this.shadowRoot.querySelector('.wrap')) {
        this._renderTop();
        this._render();
        requestAnimationFrame(() => PebsPosition.zeigen(this.shadowRoot.querySelector('.order'), { oben: true }));
      }
    }

    disconnectedCallback() {
      if (this._ortHoerer) {
        window.removeEventListener('location-changed', this._ortHoerer);
        window.removeEventListener('popstate', this._ortHoerer);
      }
      const u = this._unsub;
      this._unsub = null;
      if (u) Promise.resolve(u).then((f) => { if (typeof f === 'function') f(); }).catch(() => {});
    }

    // Änderungen am Datenspeicher von anderen Geräten übernehmen
    _subscribe() {
      if (this._unsub || !this.isConnected) return;
      const conn = this._hass && this._hass.connection;
      const url = this._config && this._config.daten;
      if (!conn || !url || typeof conn.subscribeEvents !== 'function') return;
      try {
        const p = conn.subscribeEvents((ev) => {
          const u = ev && ev.data ? ev.data.url_path : undefined;
          if (u === url) {
            if (Date.now() - (this._ownSave || 0) < 4000) return;
            this._loadStore();
            return;
          }
          const own = this._ownUrl();
          if (own && u === own) this._ownUpdated();
        }, 'lovelace_updated');
        this._unsub = p;
        Promise.resolve(p).catch(() => { if (this._unsub === p) this._unsub = null; });
      } catch (e) { this._unsub = null; }
    }

    setConfig(config) {
      if (!config || typeof config !== 'object') throw new Error('Ungültige Konfiguration');
      if (config.bestellungen !== undefined && config.bestellungen !== null && !Array.isArray(config.bestellungen)) {
        throw new Error('„bestellungen“ muss eine Liste sein');
      }
      const first = !this._config;
      const dataChanged = !first && config.daten !== this._config.daten;
      this._config = config;
      SYNC.cfgAt = Date.now();
      this._syncNote = null;
      // Nach einer Änderung des eigenen Dashboards (z. B. nächtlicher Abgleich) frisch geladen: die HA-Meldung
      // „Dashboard geändert – Aktualisieren“ durch eine kurze eigene ersetzen (außer ein hier gestarteter Abgleich
      // meldet sich gleich ohnehin mit seinem Ergebnis)
      if (SYNC.updAt && SYNC.cfgAt > SYNC.updAt && SYNC.toasted < SYNC.updAt && inHA() && !lsGet(LS_SYNC)) {
        SYNC.toasted = Date.now();
        notify(this, 'Bestellliste aktualisiert', 3000);
      }
      if (!config.daten) {
        this._storeState = 'off';
        this._store = null;
      } else if (first || dataChanged) {
        this._store = { einstellungen: this._cachedSettings() || {}, korrekturen: {} };
        this._storeState = 'off';
        this._loadTried = false;
        this._waiting = true;
        setTimeout(() => { if (this._waiting) { this._waiting = false; this._render(); } }, 2500);
        if (this._hass) this._loadStore();
      }
      this._shown = PAGE;
      this._applyData(true);
    }

    _loadState() {
      let s = null;
      try { s = JSON.parse(window.localStorage.getItem(LS_KEY) || 'null'); } catch (e) { s = null; }
      if (!s || typeof s !== 'object') return;
      if (s.view === 'overview' || s.view === 'list') this._view = s.view;
      if (SORTS.some(([k]) => k === s.sort)) this._sort = s.sort;
    }

    _saveState() {
      try { window.localStorage.setItem(LS_KEY, JSON.stringify({ view: this._view, sort: this._sort })); } catch (e) { /* Speicher nicht verfügbar */ }
    }

    _cachedSettings() {
      try {
        const s = JSON.parse(window.localStorage.getItem(LS_SET) || 'null');
        return s && typeof s === 'object' ? s : null;
      } catch (e) { return null; }
    }

    _cacheSettings() {
      try { window.localStorage.setItem(LS_SET, JSON.stringify((this._store && this._store.einstellungen) || {})); } catch (e) { /* egal */ }
    }

    _persons() {
      const s = this._store && this._store.einstellungen;
      const list = s && Array.isArray(s.personen) && s.personen.length ? s.personen
        : Array.isArray(this._config.personen) && this._config.personen.length ? this._config.personen : DEFAULT_PERSONS;
      return [...new Set(list.map((p) => String(p).trim()).filter(Boolean))];
    }

    _zeitraum() {
      const s = this._store && this._store.einstellungen;
      if (s && has(s, 'zeitraum')) return String(s.zeitraum ?? '');
      return isSet(this._config.zeitraum) ? String(this._config.zeitraum) : '';
    }

    _defaultYear() {
      const z = this._zeitraum();
      const years = this._opts.year.filter((y) => y !== NO_DATE);
      if (z === 'aktuell') {
        const y = String(new Date().getFullYear());
        return years.includes(y) ? y : (years[0] || '');
      }
      return z && this._opts.year.includes(z) ? z : '';
    }

    _defaults() { return { year: this._defaultYear(), shop: '', cat: '', who: '', status: '', q: '' }; }

    _isDefault() {
      const d = this._defaults();
      return Object.keys(d).every((k) => (this._f[k] || '') === d[k]);
    }

    _canEdit() {
      const u = this._hass && this._hass.user;
      return !!(this._config && this._config.daten && this._storeState === 'ok' && this._hass
        && typeof this._hass.callWS === 'function' && (!u || u.is_admin !== false));
    }

    async _loadStore() {
      const url = this._config && this._config.daten;
      if (this._loading || !url || !this._hass || typeof this._hass.callWS !== 'function') return;
      this._loading = true;
      this._loadTried = true;
      if (this._storeState !== 'ok') this._storeState = 'loading';
      let failed = '';
      try {
        let cfg = null;
        try {
          cfg = await this._hass.callWS({ type: 'lovelace/config', url_path: url, force: true });
        } catch (e) {
          if (!(e && e.code === 'config_not_found')) throw e;
        }
        const data = cfg && typeof cfg === 'object' && cfg.bestellliste && typeof cfg.bestellliste === 'object' ? cfg.bestellliste : {};
        this._store = {
          einstellungen: data.einstellungen && typeof data.einstellungen === 'object' ? data.einstellungen : {},
          korrekturen: data.korrekturen && typeof data.korrekturen === 'object' ? data.korrekturen : {},
        };
        this._storeState = 'ok';
        this._cacheSettings();
      } catch (e) {
        this._storeState = 'error';
        failed = errText(e);
      } finally {
        this._loading = false;
      }
      this._waiting = false;
      if (failed) this._msg = { text: `Korrekturen und Einstellungen konnten nicht geladen werden (${failed}). Angezeigt werden die Originaldaten; Bearbeiten ist gerade nicht möglich.`, kind: 'error', banner: true };
      else if (this._msg && this._msg.banner) this._msg = null;
      if (this._config) this._applyData(false);
    }

    // Daten neu aufbereiten; UI-Zustand (Filter, aufgeklappte Bestellungen) bleibt erhalten
    _applyData(rebuild) {
      const list = Array.isArray(this._config.bestellungen) ? this._config.bestellungen : [];
      this._rows = normalize(list, this._store && this._store.korrekturen);
      this._kontoAbgleich();
      this._kontoLaden();
      this._base = new Map();
      list.forEach((r) => { if (r && typeof r === 'object' && isSet(r.i)) this._base.set(String(r.i), r); });
      const uniq = (fn, cmp) => [...new Set(this._rows.map(fn).filter(Boolean))].sort(cmp);
      this._opts = {
        year: uniq((r) => r._year, (a, b) => b.localeCompare(a)),
        shop: uniq((r) => r._s, (a, b) => a.localeCompare(b, 'de')),
        cat: uniq((r) => r._g, (a, b) => a.localeCompare(b, 'de')),
      };
      const persons = this._persons();
      this._opts.who = [...persons, ...uniq((r) => r._w, (a, b) => a.localeCompare(b, 'de')).filter((p) => !persons.includes(p))];
      if (!this._touched) this._f.year = this._defaultYear();
      ['year', 'shop', 'cat'].forEach((k) => { if (this._f[k] && !this._opts[k].includes(this._f[k])) this._f[k] = ''; });
      if (this._f.who && this._f.who !== NONE && !this._opts.who.includes(this._f.who)) this._f.who = '';
      if (this._edit && !this._rows.some((r) => r._id === this._edit.id)) this._edit = null;
      if (rebuild || !this.shadowRoot.querySelector('.wrap')) {
        this._build();
      } else {
        this._renderTop();
        this._renderFilters();
        this._render();
      }
    }

    _build() {
      const body = this._rows.length
        ? `<div class="search"><ha-icon icon="mdi:magnify"></ha-icon><input type="search" data-pebs-x="aus" data-f="q" placeholder="Suchen: Artikel, Shop, Nr., Datum, Betrag …" aria-label="Suchen" enterkeyhint="search" value="${esc(this._f.q)}"><button type="button" class="clear" aria-label="Suche leeren"${this._f.q ? '' : ' hidden'}><ha-icon icon="mdi:close"></ha-icon></button><button type="button" class="help-btn" aria-label="Hilfe zu Suche und Bearbeiten" title="Hilfe" aria-controls="search-help" aria-expanded="${this._help ? 'true' : 'false'}"><ha-icon icon="mdi:help-circle-outline"></ha-icon></button></div>
          <div class="search-help" id="search-help"${this._help ? '' : ' hidden'}>${HELP}</div>
          <div class="tabs" role="tablist">
            <button type="button" role="tab" data-view="overview">Übersicht</button>
            <button type="button" role="tab" data-view="list">Liste</button>
          </div>
          <div class="filters"></div>
          <div class="content"></div>`
        : `<div class="empty">
            <ha-icon icon="mdi:package-variant-closed"></ha-icon>
            <div class="empty-title">Noch keine Bestellungen eingetragen</div>
            <div class="empty-text">Sobald Mails und Amazon-Bestellungen ausgewertet sind, erscheinen sie hier, mit Summen nach Warengruppe, Jahr und Shop.</div>
          </div>`;
      this.shadowRoot.innerHTML = `<style>${CSS}</style><ha-card><div class="wrap${this._dark ? ' dark' : ''}"><div class="head"></div>${body}</div></ha-card>`;
      this._renderTop();
      this._renderFilters();
      this._render();
    }

    _renderTop() {
      if (this._mk.halten(() => this._renderTop())) return;
      const head = this.shadowRoot.querySelector('.head');
      if (!head) return;
      const c = this._config;
      const title = c.titel || c.title || 'Bestellungen';
      const canEdit = this._canEdit();
      if (!canEdit) this._settings = null;
      const m = this._msg;
      head.innerHTML = `<div class="top"><div class="title">${esc(title)}</div><div class="top-r"><span class="meta">${esc(this._standText())}</span><span class="sync-slot">${this._syncBtnHtml(canEdit)}</span>${canEdit ? `<button type="button" class="icon-btn" data-act="settings" aria-label="Einstellungen" title="Einstellungen" aria-expanded="${this._settings ? 'true' : 'false'}"><ha-icon icon="mdi:cog-outline"></ha-icon></button>` : ''}</div></div>
        <div class="sync-line-slot">${canEdit ? this._syncLineHtml() : ''}</div>
        ${m ? `<div class="msg ${m.kind}" role="status">${esc(m.text)}</div>` : ''}
        ${this._settings ? this._settingsHtml() : ''}
        ${this._hilfeAllgemein()}`;
    }

    // ---- Abgleich mit Gmail (Knopf ⟳, Sensor der Integration „Bestellliste“ bzw. aus pyscript/bestellliste.py)

    _syncState() {
      const c = this._config;
      if (!c || !c.daten || c.abgleich === false) return null;
      const id = typeof c.abgleich === 'string' && c.abgleich ? c.abgleich : SYNC_ENTITY;
      const s = this._hass && this._hass.states && this._hass.states[id];
      return s ? { state: String(s.state), a: s.attributes || {} } : null;
    }

    _syncSig() {
      const st = this._syncState();
      if (!st) return '';
      const a = st.a;
      return [st.state, a.schluessel, a.schluessel_seit, a.gestartet, a.sitzung, a.letzter_lauf, a.ergebnis, a.lauf_fehler, a.fehler, a.ohne_rueckmeldung]
        .map((v) => String(v ?? '')).join('|');
    }

    _standText() {
      const c = this._config;
      if (!isSet(c.stand)) return '';
      const st = this._syncState();
      const l = st && st.a.letzter_lauf;
      // Uhrzeit des letzten Abgleichs, wenn er die Daten von diesem Tag geschrieben hat
      return `Stand ${date(c.stand)}${l && String(l).slice(0, 10) === String(c.stand).slice(0, 10) && hhmm(l) ? `, ${hhmm(l)}` : ''}`;
    }

    _syncBtnHtml(canEdit) {
      const st = canEdit ? this._syncState() : null;
      if (!st) return '';
      const run = st.state === 'laeuft';
      const label = run ? `Abgleich mit Gmail läuft seit ${hhmm(st.a.gestartet)} Uhr`
        : st.a.schluessel ? 'Jetzt mit Gmail abgleichen' : 'Jetzt abgleichen – dafür einmalig den Start-Schlüssel eintragen';
      return `<button type="button" class="icon-btn" data-act="sync" data-pebs-ak${run ? '="laeuft"' : ''} aria-label="${esc(label)}" title="${esc(label)}"${this._syncBusy ? ' disabled' : ''}><ha-icon icon="mdi:refresh"></ha-icon></button>`;
    }

    _syncLineHtml() {
      const st = this._syncState();
      if (!st) return '';
      const a = st.a;
      const link = (u) => (isClaudeUrl(u) ? ` <a href="${esc(u)}" target="_blank" rel="noopener noreferrer">Lauf ansehen</a>` : '');
      const line = (kind, icon, html) => `<div class="sync-line ${kind}" role="status"><ha-icon icon="${icon}"></ha-icon><span>${html}</span></div>`;
      if (st.state === 'laeuft') return line('info', 'mdi:cloud-sync-outline', `Abgleich mit Gmail läuft seit ${esc(hhmm(a.gestartet))} Uhr – die Liste lädt danach von selbst neu.${link(a.sitzung)}`);
      if (this._syncNote) {
        const n = this._syncNote;
        const hint = n.hint && !(SYNC.inplaceAt > SYNC.updAt) ? ' Zum Anzeigen unten auf „Aktualisieren“ tippen.' : '';
        return line(n.kind, n.kind === 'warn' ? 'mdi:alert-outline' : 'mdi:check-circle-outline', esc(n.text + hint));
      }
      if (st.state === 'fehler' && a.fehler) return line('error', 'mdi:alert-circle-outline', `${esc(a.fehler)}${a.ohne_rueckmeldung ? link(a.sitzung) : ''}`);
      if (a.lauf_fehler) return line('warn', 'mdi:alert-outline', `Letzter Abgleich (${esc(whenFull(a.letzter_lauf))}) mit Fehler: ${esc(a.lauf_fehler)}`);
      return '';
    }

    _syncStatusHtml() {
      const st = this._syncState();
      if (!st) return '';
      const a = st.a;
      const parts = [a.schluessel
        ? `Start-Schlüssel ist hinterlegt${a.schluessel_seit ? ` (seit ${date(a.schluessel_seit)})` : ''} – der Knopf ⟳ oben startet den Abgleich sofort.`
        : `Noch kein Start-Schlüssel hinterlegt – bis dahin holt der Abgleich neue Mails nur planmäßig${planText(a.plan)}.`];
      if (a.routine === false) parts.push('In der Integration ist noch keine geplante Aufgabe eingetragen (Einstellungen → Geräte & Dienste → Bestellliste → Konfigurieren).');
      if (a.letzter_lauf) parts.push(`Letzter Abgleich: ${whenFull(a.letzter_lauf)}${a.ergebnis ? ` – ${String(a.ergebnis).replace(/\.$/, '')}` : ''}${a.lauf_fehler ? ` (Fehler: ${a.lauf_fehler})` : ''}.`);
      const armed = Date.now() - this._delArmed < 6000;
      return `<div>${parts.map(esc).join('<br>')}</div>${a.schluessel ? `<button type="button" class="btn link${armed ? ' armed' : ''}" data-act="sync-del">${armed ? 'Wirklich entfernen? Nochmal antippen' : 'Schlüssel entfernen'}</button>` : ''}`;
    }

    // nur die Teile zum Abgleich neu zeichnen – ein offenes Eingabefeld bleibt unangetastet
    _renderSync() {
      const head = this.shadowRoot.querySelector('.head');
      if (!head || !this._config) return;
      const canEdit = this._canEdit();
      const meta = head.querySelector('.meta');
      if (meta) meta.textContent = this._standText();
      const slot = head.querySelector('.sync-slot');
      if (slot) slot.innerHTML = this._syncBtnHtml(canEdit);
      const line = head.querySelector('.sync-line-slot');
      if (line) line.innerHTML = canEdit ? this._syncLineHtml() : '';
      const box = head.querySelector('.sync-status');
      if (box) box.innerHTML = this._syncStatusHtml();
    }

    _toast(text, kind, ms) {
      if (inHA()) { notify(this, text, ms || (kind === 'error' ? 8000 : 4000)); return; }
      this._setMsg(text, kind);
    }

    // Dienste der Integration „Bestellliste“ – fehlt sie, die der früheren Pyscript-Fassung (pyscript.bestellliste_…)
    _svcZiel(service) {
      const s = this._hass && this._hass.services;
      if (s && s.bestellliste && s.bestellliste[service]) return ['bestellliste', service];
      return ['pyscript', `bestellliste_${service}`];
    }

    async _svc(service, data) {
      const [domain, name] = this._svcZiel(service);
      const r = await this._hass.callWS({ type: 'call_service', domain, service: name, service_data: data || {}, return_response: true });
      return (r && r.response) || {};
    }

    _openSettings() {
      this._settings = { zeitraum: this._zeitraum(), personen: this._persons().join(', '), token: '' };
      this._renderTop();
    }

    async _startSync() {
      if (this._syncBusy || !this._canEdit()) return null;
      const st = this._syncState();
      if (!st) return null;
      if (!st.a.schluessel) {
        if (!this._settings) this._openSettings();
        const sub = this.shadowRoot.querySelector('.p-sub.sync');
        if (sub) PebsPosition.zeigen(sub);
        this._toast('Für den Knopf ⟳ brauchst du einmalig einen Start-Schlüssel – Anleitung in den Einstellungen.', 'info', 6000);
        return null;
      }
      if (st.state === 'laeuft') { this._toast(`Der Abgleich läuft schon seit ${hhmm(st.a.gestartet)} Uhr.`, 'info'); return null; }
      this._syncBusy = true;
      this._renderSync();
      let ergebnis = null;
      try {
        const r = await this._svc('abgleich_starten');
        if (r.ok) {
          lsSet(LS_SYNC, r.gestartet || new Date().toISOString());
          this._syncNote = null;
          this._toast('Abgleich gestartet – dauert meist ein paar Minuten. Danach lädt die Liste von selbst neu.', 'ok', 6000);
          ergebnis = true;
        } else if (r.status === 'laeuft') {
          this._toast(`Der Abgleich läuft schon${r.gestartet ? ` seit ${hhmm(r.gestartet)} Uhr` : ''}.`, 'info');
        } else {
          this._toast(r.fehler || 'Der Abgleich wurde nicht gestartet.', 'error');
          ergebnis = r.fehler || 'Der Abgleich wurde nicht gestartet.';
        }
      } catch (e) {
        this._toast(`Abgleich nicht gestartet: ${errText(e)}`, 'error');
        ergebnis = errText(e);
      } finally {
        this._syncBusy = false;
        this._renderSync();
      }
      return ergebnis;
    }

    // Für den animierten Knopf: warten, bis der hier gestartete Abgleich fertig ist (höchstens 2 Stunden).
    // true = fertig, Text = mit Fehler beendet, null = nicht absehbar (dann ohne ✓)
    async _syncAbwarten(t0) {
      const bis = Date.now() + 2 * 3600e3;
      while (Date.now() < bis && this.isConnected) {
        await new Promise((r) => setTimeout(r, 2000));
        const st = this._syncState();
        if (!st) return null;
        const a = st.a;
        const fertig = Date.parse(a.letzter_lauf || '');
        if (st.state !== 'laeuft' && Number.isFinite(fertig) && fertig >= t0 - 1000) return a.lauf_fehler ? String(a.lauf_fehler) : true;
        if (st.state === 'fehler' && a.ohne_rueckmeldung) return String(a.fehler || 'Abgleich ohne Rückmeldung');
      }
      return null;
    }

    // Ergebnis eines auf diesem Gerät gestarteten Abgleichs einmal melden
    _syncCheckDone() {
      const start = lsGet(LS_SYNC);
      if (!start) return;
      const st = this._syncState();
      if (!st) return;
      const a = st.a;
      const t0 = Date.parse(start);
      if (!Number.isFinite(t0) || Date.now() - t0 > 3 * 3600e3) { lsDel(LS_SYNC); return; }
      const done = Date.parse(a.letzter_lauf || '');
      if (st.state !== 'laeuft' && Number.isFinite(done) && done >= t0 - 1000) {
        lsDel(LS_SYNC);
        const kind = a.lauf_fehler ? 'error' : 'ok';
        const text = a.lauf_fehler ? `Abgleich beendet, mit Fehler: ${a.lauf_fehler}` : `Abgleich fertig: ${String(a.ergebnis || 'nichts Neues').replace(/\.$/, '')}.`;
        // Hat HA die Liste selbst neu geladen? Nur dann als HA-Meldung (sie ersetzt dessen Hinweis „Aktualisieren“);
        // sonst als Zeile in der Karte – mit Tipp-Hinweis, solange die Karte die Daten auch nicht selbst nachladen konnte
        const panelFresh = !SYNC.updAt || SYNC.updAt < t0 || SYNC.cfgAt > SYNC.updAt;
        if (panelFresh) { this._toast(text, kind, 7000); return; }
        this._syncNote = { text, kind: kind === 'error' ? 'warn' : 'ok', hint: true };
        clearTimeout(this._noteTimer);
        this._noteTimer = setTimeout(() => { this._syncNote = null; this._renderSync(); }, 180000);
        this._renderSync();
        return;
      }
      if (st.state === 'fehler' && a.ohne_rueckmeldung) lsDel(LS_SYNC);
    }

    _ownUrl() {
      const c = this._config || {};
      if (typeof c.quelle === 'string' && c.quelle) return c.quelle;
      const m = /^\/([^/?#]+)/.exec((typeof location !== 'undefined' && location.pathname) || '');
      try { return m ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; }
    }

    // eigenes Dashboard wurde geändert (Abgleich hat Zeilen geschrieben) → Home Assistant die Daten neu laden lassen
    _ownUpdated() {
      SYNC.updAt = Date.now();
      if (this.preview || this.editMode) return;
      clearTimeout(this._refreshTimer);
      this._refreshTimer = setTimeout(() => {
        const asked = Date.now();
        this.dispatchEvent(new CustomEvent('config-refresh', { bubbles: true, composed: true }));
        // lädt HA nicht innerhalb von 2,5 s neu, holt die Karte ihre Daten selbst
        setTimeout(() => { if (SYNC.cfgAt < asked) this._reloadOwn(); }, 2500);
      }, 600);
    }

    async _reloadOwn() {
      const own = this._ownUrl();
      if (!own || !this.isConnected || !this._hass || typeof this._hass.callWS !== 'function') return;
      try {
        const cfg = await this._hass.callWS({ type: 'lovelace/config', url_path: own, force: true });
        const daten = (this._config && this._config.daten) || '';
        const card = findCard(cfg, (c) => c.type === `custom:${TAG}` && Array.isArray(c.bestellungen) && (c.daten || '') === daten);
        if (!card || !this._config) return;
        SYNC.inplaceAt = Date.now();
        this._config = { ...this._config, bestellungen: card.bestellungen, stand: card.stand };
        this._applyData(false);
        this._renderSync();
      } catch (e) { /* dann bleibt der HA-Hinweis „Aktualisieren“ */ }
    }

    async _setToken(tok) {
      if (!TOKEN_RE.test(tok)) {
        this._setMsg('Der Start-Schlüssel sieht nicht richtig aus: Er beginnt mit „sk-ant-“ und enthält nur Buchstaben, Ziffern, - und _. Bitte den ganzen Token einfügen.', 'error');
        return false;
      }
      this._busy = true;
      this._setMsg('Speichere den Start-Schlüssel …', 'info', true);
      try {
        // Einmalschlüssel holen (kommt nur als Antwort, wird nicht aufgezeichnet) und den Token damit verschlüsseln
        const prep = await this._svc('schluessel_vorbereiten');
        const pad = b64dec(prep.schluessel);
        const raw = new TextEncoder().encode(tok);
        if (!prep.id || pad.length < raw.length) throw new Error('Vorbereitung fehlgeschlagen');
        const res = await this._svc('schluessel_setzen', { id: prep.id, wert: b64enc(raw.map((b, i) => b ^ pad[i])) });
        if (!res.ok) throw new Error(res.fehler || 'nicht gespeichert');
        return true;
      } catch (e) {
        this._busy = false;
        this._setMsg(`Start-Schlüssel nicht gespeichert: ${errText(e)}`, 'error');
        return false;
      } finally {
        this._busy = false;
      }
    }

    // Ergebnis für die Rückmeldung am Knopf: true = gespeichert, false = nicht (Grund steht oben)
    async _saveSettings() {
      const s = this._settings;
      if (!s || this._busy) return null;
      const tok = String(s.token || '').trim();
      if (tok) {
        if (!(await this._setToken(tok))) return false;
        s.token = '';
        const inp = this.shadowRoot.querySelector('input[data-set="token"]');
        if (inp) inp.value = '';
      }
      const personen = [...new Set(String(s.personen || '').split(',').map((p) => p.trim()).filter(Boolean))];
      const pers = personen.length ? personen : DEFAULT_PERSONS;
      if (tok && s.zeitraum === this._zeitraum() && pers.join('|') === this._persons().join('|')) {
        this._settings = null;
        this._renderTop();
        this._toast('Start-Schlüssel gespeichert – der Knopf ⟳ startet den Abgleich jetzt sofort.', 'ok', 6000);
        return true;
      }
      const ok = await this._mutateStore((data) => {
        data.einstellungen = { ...(data.einstellungen && typeof data.einstellungen === 'object' ? data.einstellungen : {}), zeitraum: s.zeitraum, personen: pers };
      });
      if (!ok) return false;
      this._settings = null;
      this._touched = false;
      this._applyData(false);
      this._setMsg(tok ? 'Einstellungen und Start-Schlüssel gespeichert' : 'Einstellungen gespeichert', 'ok');
      return true;
    }

    async _delToken() {
      if (this._busy) return;
      if (Date.now() - this._delArmed > 6000) {
        this._delArmed = Date.now();
        this._renderSync();
        setTimeout(() => this._renderSync(), 6100);
        return;
      }
      this._delArmed = 0;
      this._busy = true;
      try {
        await this._svc('schluessel_entfernen');
        this._toast('Start-Schlüssel entfernt – neue Mails kommen wieder nur planmäßig dazu.', 'ok');
      } catch (e) {
        this._toast(`Entfernen fehlgeschlagen: ${errText(e)}`, 'error');
      } finally {
        this._busy = false;
        this._renderSync();
      }
    }

    _settingsHtml() {
      const s = this._settings;
      const years = this._opts.year.filter((y) => y !== NO_DATE);
      const now = String(new Date().getFullYear());
      const opt = (v, l) => `<option value="${esc(v)}"${s.zeitraum === v ? ' selected' : ''}>${esc(l)}</option>`;
      const yearOpts = [...years];
      if (s.zeitraum && s.zeitraum !== 'aktuell' && !yearOpts.includes(s.zeitraum)) yearOpts.push(s.zeitraum);
      return `<div class="panel settings">
        <div class="p-title">Einstellungen</div>
        <label class="field"><span class="f-label">Standardzeitraum beim Öffnen</span>
          <select data-set="zeitraum">${opt('aktuell', `Aktuelles Jahr (automatisch, jetzt ${now})`)}${yearOpts.map((y) => opt(y, y)).join('')}${opt('', 'Alle Jahre')}</select></label>
        <label class="field"><span class="f-label">Personen, durch Komma getrennt</span>
          <input type="text" data-set="personen" value="${esc(s.personen)}" autocomplete="off" spellcheck="false"></label>
        <div class="hint">Gilt auf allen Geräten. „Filter zurücksetzen“ springt zum Standardzeitraum zurück.</div>
        ${this._syncSettingsHtml()}
        <div class="actions"><button type="button" class="btn primary" data-act="set-save"${this._busy ? ' disabled' : ''}>Speichern</button><button type="button" class="btn" data-act="set-cancel">Abbrechen</button></div>
      </div>`;
    }

    _syncSettingsHtml() {
      const st = this._syncState();
      if (!st) return '';
      const key = !!st.a.schluessel;
      return `<div class="p-sub sync">Knopf ⟳ „Jetzt abgleichen“</div>
        <div class="sync-status">${this._syncStatusHtml()}</div>
        <label class="field"><span class="f-label">${key ? 'Neuen Start-Schlüssel eintragen (ersetzt den bisherigen)' : 'Start-Schlüssel (API-Token der geplanten Aufgabe)'}</span>
          <input type="text" class="secret" data-set="token" value="${esc(this._settings.token || '')}" placeholder="sk-ant-oat01-…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true"></label>
        <details class="howto"${key ? '' : ' open'}><summary>So bekommst du den Schlüssel</summary><ol>
          <li><a href="${ROUTINES_URL}" target="_blank" rel="noopener noreferrer">claude.ai/code/routines</a> öffnen (am einfachsten am Computer) und deine geplante Aufgabe für den Abgleich anklicken.</li>
          <li>Stift-Symbol (Bearbeiten) → bei den Auslösern „Add another trigger“ → <b>API</b>.</li>
          <li>„Generate token“ → den Token (beginnt mit sk-ant-) kopieren, hier einfügen und <b>Speichern</b>. Er wird nur einmal angezeigt; ein neu erzeugter macht den alten ungültig.</li>
        </ol>Der Schlüssel geht verschlüsselt an Home Assistant und liegt nur dort in einer geschützten Datei – nicht im Verlauf, nicht im Sensor, nicht in dieser Liste.${this._svcZiel('abgleich_starten')[0] === 'bestellliste' ? ' Eintragen geht auch unter Einstellungen → Geräte &amp; Dienste → Bestellliste → Konfigurieren.' : ''}</details>`;
    }

    _renderFilters() {
      const box = this.shadowRoot.querySelector('.filters');
      if (!box) return;
      const sel = (key, allLabel, opts, extra = '') => `<select data-f="${key}" aria-label="${esc(allLabel)}"><option value="">${esc(allLabel)}</option>${opts.map((o) => `<option value="${esc(o)}"${this._f[key] === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}${extra}</select>`;
      const statusSel = `<select data-f="status" aria-label="Status">${STATUS_FILTERS.map(([k, l]) => `<option value="${k}"${this._f.status === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
      const whoSel = sel('who', 'Alle Personen', this._opts.who, `<option value="${NONE}"${this._f.who === NONE ? ' selected' : ''}>${esc(NO_PERSON)}</option>`);
      box.innerHTML = `${sel('year', 'Alle Jahre', this._opts.year)}${sel('shop', 'Alle Shops', this._opts.shop)}${sel('cat', 'Alle Warengruppen', this._opts.cat)}${whoSel}${statusSel}<button type="button" class="reset" hidden>Filter zurücksetzen</button>`;
    }

    _render() {
      if (this._mk.halten(() => this._render())) return;
      const root = this.shadowRoot;
      const content = root.querySelector('.content');
      if (!content) return;
      root.querySelectorAll('.tabs [data-view]').forEach((b) => {
        const on = b.dataset.view === this._view;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      const reset = root.querySelector('.reset');
      if (reset) reset.hidden = this._isDefault();
      if (this._waiting) {
        content.innerHTML = '<div class="none">Lade Korrekturen …</div>';
        return;
      }
      const rows = this._rows.filter((r) => matches(r, this._f));
      this._lastRows = rows;
      if (!rows.length) {
        content.innerHTML = `${this._hilfeAnsicht()}<div class="none">${this._f.q ? `Keine Treffer für „${esc(this._f.q)}“.` : 'Keine Bestellungen für diese Filter.'}</div>`;
        return;
      }
      content.innerHTML = this._hilfeAnsicht() + (this._view === 'list' ? this._listHtml(rows) : this._overviewHtml(rows));
    }

    // ---- Zugeklappte Erklärungen; ob offen oder zu, bleibt beim Neuzeichnen erhalten. Leere Punkte fallen weg.

    _hilfe(key, titel, punkte, nachsatz = '') {
      if (!this._hilfeOffen) {
        this._hilfeOffen = new Set();
        const wurzel = this.shadowRoot || this;
        // Der Klick merkt den neuen Zustand sofort (falls gleich neu gezeichnet wird), „toggle“ gleicht danach ab.
        wurzel.addEventListener('click', (ev) => {
          const d = ev.target.closest && ev.target.closest('summary') ? ev.target.closest('summary').parentElement : null;
          if (d && d.dataset && d.dataset.hilfe) { if (d.open) this._hilfeOffen.delete(d.dataset.hilfe); else this._hilfeOffen.add(d.dataset.hilfe); }
        }, true);
        wurzel.addEventListener('toggle', (ev) => {
          const d = ev.target;
          if (d && d.dataset && d.dataset.hilfe) { if (d.open) this._hilfeOffen.add(d.dataset.hilfe); else this._hilfeOffen.delete(d.dataset.hilfe); }
        }, true);
      }
      return `<details class="pebs-hilfe" data-hilfe="${key}"${this._hilfeOffen.has(key) ? ' open' : ''}><summary><ha-icon icon="mdi:help-circle-outline"></ha-icon><span>${titel}</span><ha-icon class="pebs-hilfe-pfeil" icon="mdi:chevron-down"></ha-icon></summary><div class="pebs-hilfe-text"><ul>${punkte.filter(Boolean).map((p) => `<li>${p}</li>`).join('')}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ''}</div></details>`;
    }

    _hilfeAllgemein() {
      const st = this._syncState();
      const a = (st && st.a) || {};
      return this._hilfe('allgemein', 'Wichtig zu wissen', [
        'Die Liste füllt eine geplante Claude-Aufgabe: Sie liest dein Gmail-Postfach und trägt neue Bestellungen, Versand, Zustellung, Stornos, Rücksendungen, Erstattungen und Abo-Abbuchungen ein – eine Zeile je Artikel.',
        st && `Der Knopf ⟳ oben startet den Abgleich sofort (einmalig den Start-Schlüssel in den Einstellungen eintragen), danach lädt die Liste von selbst neu. Gebremst wird er so: kein zweiter Start während eines Laufs, höchstens ${esc(a.max_stunde || 4)} Starts pro Stunde und ${esc(a.max_tag || 12)} in 24 Stunden.`,
        'Deine Korrekturen – Person, Warengruppe, Status, Erstattung, Notiz – gelten auf allen Geräten und bleiben erhalten, wenn neue Bestellungen dazukommen.',
        '„Ausgaben netto“ ist bezahlt minus erstattet. Versandkosten stehen als eigene Zeile in der Warengruppe „Versand &amp; Gebühren“.',
        this._kontoDa() && 'Mit peBs Kontoauszüge prüft die Karte bei Stornos, Rücksendungen und Reklamationen, ob das Geld wieder auf dem Konto ist. Sie fragt dafür nur Buchungen der betroffenen Shops ab und speichert davon nichts – eingetragen wird nur, was du mit „Als erstattet eintragen“ bestätigst.',
        'Bestellungen und Korrekturen liegen nur in deinen Dashboards in Home Assistant (und damit im Backup). Die Mails liest allein die Claude-Aufgabe.',
        '<b>Kategorien im Konto (neu in 1.12):</b> peBs Kontoauszüge holt sich die Zeilen dieser Liste (Dienst <code>bestellliste.bestellungen</code>, nur lesen) und ordnet Amazon-Abbuchungen und -Erstattungen über die Bestellnummer bzw. Betrag und Datum der passenden Bestellung zu. Die Buchung bekommt dann die Kategorie ihrer Warengruppe – Finanzguru kennt bei Amazon nur den Händler. Änderst du hier eine Warengruppe, übernehmen die Kontoauszüge das nach etwa zwei Minuten.',
        '<b>Zweites Amazon-Konto:</b> Bestellungen aus einem weiteren Amazon-Konto (z. B. dem der Partnerin) als eigener Shop mit „Amazon“ im Namen eintragen, etwa „Amazon (2. Konto)“. In der Übersicht steht es als eigener Shop; die Kontoauszüge behandeln jeden Shop mit „Amazon“ im Namen wie Amazon.',
        '<b>Dazu in anderen Integrationen (neu in 1.14):</b> In einer aufgeklappten Bestellung mit Nummer steht zugeklappt „Dazu in anderen Integrationen: …“ – was deine anderen peBs-Integrationen zu dieser Bestellnummer wissen (über die Zentrale im peBs Assistenten ab 1.69): die Abbuchung in peBs Kontoauszüge, Hinweise dazu, Mails und Dokumente. Antippen zeigt alles, „Öffnen“ springt hin. Umgekehrt zeigen Hinweise in anderen Integrationen die passende Bestellung von hier; ein Link von dort öffnet diese Liste mit der Bestellnummer in der Suche.',
        '<b>Speichern</b> (Bearbeiten, Einstellungen): Der Knopf blinkt „Wird gespeichert …“. Danach schließt sich das Feld und oben steht „Gespeichert“ – klappt es nicht, bleibt es offen, der Knopf zeigt rot „✗ Nicht gespeichert“ und der Grund steht darunter bzw. oben.',
        '<b>Markieren und kopieren:</b> Texte und Zahlen lange antippen (Handy, Tablet) oder mit der Maus ziehen bzw. doppelt klicken – dann wie gewohnt kopieren. Solange etwas markiert ist, aktualisiert sich die Karte nicht, damit die Markierung bleibt; danach holt sie es nach.',
        '<b>Weitergeben und fragen:</b> Unter jeder aufgeklappten Bestellung und unter der Übersicht stehen <b>Kopieren</b>, <b>Teilen</b>, <b>Als Aufgabe</b> und <b>Claude fragen</b>. Kopiert und geteilt wird, was dort zu sehen ist; Teilen schickt es an eine App (in der Android-App von Home Assistant „Teilen mit …“, dort „Nur einmal“ wählen), Als Aufgabe öffnet das Formular von peBs Familienaufgaben vorausgefüllt (Tag #Einkaufen, z. B. „Beim Shop nach der Erstattung fragen“), Claude fragen schickt die Frage samt Text an den peBs Assistenten – die Antwort steht darunter. Unter der letzten Antwort von Claude steht <b>Antworten</b> (neu in 1.15): Das Feld öffnet sich genau dort, und Claude sieht beim Antworten seine Antwort davor.',
        '<b>✕ zum Leeren:</b> Steht in einem Such- oder Eingabefeld etwas, zeigt es rechts ein ✕ – in Suchfeldern immer, in den anderen Feldern, während du darin schreibst (am Rechner auch beim Darüberfahren). Ein Tipp darauf leert das Feld; ein Suchfeld leert sich, ohne dass die Tastatur aufgeht. Strg+Z holt den Text gleich danach zurück. Datum und Uhrzeit haben kein ✕.',
        '<b>Abgleich ⟳:</b> Drückst du das ⟳ oben, dreht es sich mit pulsierendem Ring, solange der Abgleich mit Gmail läuft (meist ein paar Minuten) – auch, wenn er auf einem anderen Gerät gestartet wurde. Ist der hier gestartete Abgleich fertig, kurz ein grünes ✓, bei einem Fehler ein rotes ⚠ (Grund im Tooltip und in der Meldung).',
        '<b>Ansicht bleibt stehen (neu in 1.13):</b> Was du antippst, bleibt an seiner Stelle auf dem Bildschirm – auch wenn die Karte neu zeichnet oder kurz lädt. Verschwindet es (etwa weil es erledigt ist), rückt das Nächste an seinen Platz. Aufgeklapptes rollt nur so weit ins Bild, dass sein Anfang zu sehen ist – nie mehr von selbst ganz nach oben. Sobald du selbst rollst, hält die Karte nichts mehr fest.',
      ]);
    }

    _hilfeAnsicht() {
      const konto = this._kontoDa();
      if (this._view === 'list') return this._hilfe('liste', "So funktioniert's", [
        'Die Liste ist nach Bestellung gruppiert; antippen klappt eine Bestellung auf. Sortieren nach neueste, älteste oder höchster Betrag.',
        'Unter „Für“ eine Person antippen gilt für die ganze Bestellung. „Bearbeiten“ bei einer Position ändert Status mit Datum, Warengruppe, Person, Erstattung und Notiz; „Original wiederherstellen“ nimmt die Korrektur zurück.',
        '<b>Zuordnen</b> gibt alle gerade angezeigten Positionen einer Person – praktisch nach einem Filter auf Warengruppe oder Shop.',
        konto && 'Bei Stornos und Rücksendungen steht, was das Konto sagt: „Konto: … zurück am …“ mit „Als erstattet eintragen“, nach 14 Tagen ohne Gutschrift „Erstattung fehlt laut Konto“, bei Stornos ohne Abbuchung „keine Erstattung nötig“.',
        'Die Suche findet Text, Bestellnummern, Datumsangaben (21.01.2026 oder 01.2026), Beträge (12,99) und Status-Wörter wie „erstattet“ oder „unterwegs“ – mehr unter ? neben dem Suchfeld.',
        'Unter jeder aufgeklappten Bestellung: <b>Kopieren</b>, <b>Teilen</b>, <b>Als Aufgabe</b> und <b>Claude fragen</b> – z. B. als Aufgabe „Rücksendung bis … abschicken“.',
      ]);
      return this._hilfe('uebersicht', "So funktioniert's", [
        'Oben stehen die Ausgaben für die gewählten Filter, darunter Bestellungen, Artikel und offene Erstattungen' + (konto ? ' sowie was laut Konto noch fehlt.' : '.'),
        'Im Kreis „Nach Person“ eine Person antippen: Darunter stehen dann ihre Warengruppen. Nochmal antippen oder „Alle Personen“ hebt die Auswahl auf.',
        'Einen Balken bei Warengruppe, Jahr oder Shop antippen filtert danach und springt in die Liste.',
        'Mit den Filtern wählst du Jahr, Shop, Warengruppe, Person (auch „Nicht zugeordnet“) und Status. Welches Jahr beim Öffnen gezeigt wird, legst du im Zahnrad unter „Standardzeitraum“ fest; „Filter zurücksetzen“ springt dorthin zurück.',
        'Ganz unten: <b>Kopieren</b>, <b>Teilen</b>, <b>Als Aufgabe</b> und <b>Claude fragen</b> für die Übersicht, wie sie gerade gefiltert ist.',
      ]);
    }

    _overviewHtml(rows) {
      const a = aggregate(rows);
      const byNet = (m) => [...m.entries()].sort((x, y) => y[1].net - x[1].net);
      const years = [...a.byY.entries()].sort((x, y) => String(x[0]).localeCompare(String(y[0])));
      const months = this._f.year && this._f.year !== NO_DATE
        ? MONTHS.map((_, i) => [i + 1, a.byM.get(i + 1) || { net: 0, n: 0 }]) : null;
      const rowsAll = this._f.who ? this._rows.filter((r) => matches(r, { ...this._f, who: '' })) : rows;
      const hasWho = rowsAll.some((r) => r._w);
      const whoName = this._f.who ? (this._f.who === NONE ? NO_PERSON : this._f.who) : '';
      const zeilen = (titel, liste, name = (k) => k) => (liste.length ? [`${titel}:`, ...liste.filter(([, v]) => v.net || v.n).map(([k, v]) => `– ${name(k)}: ${eur(v.net)}`)] : []);
      const wg = PebsWeitergeben.knoepfe(this, {
        id: `uebersicht:${this._f.year || ''}:${whoName}`, titel: `Bestellungen – Ausgaben${this._f.year ? ` ${this._f.year}` : ''}${whoName ? ` · ${whoName}` : ''}`,
        text: PebsWeitergeben.text(`Ausgaben netto ${eur(a.net)} (${eur(a.gross)} bezahlt, ${eur(a.refund)} erstattet)`,
          `${F_INT.format(a.orders)} Bestellungen, ${F_INT.format(a.items)} Artikel${a.openCount ? `, Erstattung offen ${eur(a.open)} (${F_INT.format(a.openCount)} Artikel)` : ''}`,
          [this._f.shop && `Shop: ${this._f.shop}`, this._f.cat && `Warengruppe: ${this._f.cat}`, this._f.status && `Status: ${this._f.status}`].filter(Boolean).join(' · '),
          zeilen('Nach Warengruppe', byNet(a.byG)), months ? zeilen(`Nach Monat ${this._f.year}`, months, (k) => MONTHS[k - 1]) : [],
          years.length > 1 ? zeilen('Nach Jahr', years) : [], a.byS.size > 1 ? zeilen('Nach Shop', byNet(a.byS)) : []),
        quelle: HERKUNFT, tags: ['Einkaufen'] });
      return `<div class="ueberblick">
        <div class="hero">
          <div class="label">Ausgaben netto${this._f.year ? ` ${esc(this._f.year)}` : ''}${whoName ? ` · ${esc(whoName)}` : ''}</div>
          <div class="hero-value">${esc(eur(a.net))}</div>
          <div class="sub">${esc(eur(a.gross))} bezahlt · ${esc(eur(a.refund))} erstattet</div>
        </div>
        <div class="tiles">
          ${tile('Bestellungen', F_INT.format(a.orders))}
          ${tile('Artikel', F_INT.format(a.items))}
          ${tile('Erstattung offen', a.openCount ? eur(a.open) : '–', a.openCount ? `${F_INT.format(a.openCount)} Artikel` : 'nichts offen')}
          ${this._konto ? (() => {
            const f = rows.filter((r) => r._konto && r._konto.art === 'fehlt');
            const da = rows.filter(kontoNeu);
            return tile('Fehlt laut Konto', f.length ? eur(f.reduce((s2, r) => s2 + kontoErwartet(r), 0)) : '–',
              f.length ? `${F_INT.format(f.length)} Artikel ohne Gutschrift` : da.length ? `${F_INT.format(da.length)} Gutschriften noch eintragen` : 'alles zurück');
          })() : ''}
        </div>
        ${a.noPrice ? `<div class="note"><ha-icon icon="mdi:information-outline"></ha-icon>Bei ${F_INT.format(a.noPrice)} Artikel${a.noPrice === 1 ? '' : 'n'} fehlt noch der Preis.</div>` : ''}
        ${hasWho ? this._pieHtml(rowsAll) : ''}
        ${section(whoName ? `Nach Warengruppe · ${whoName}` : 'Nach Warengruppe', bars(byNet(a.byG), a.net, 'cat'))}
        ${months ? section(`Nach Monat ${this._f.year}`, bars(months, a.net, null, (k) => MONTHS[k - 1])) : ''}
        ${years.length > 1 ? section('Nach Jahr', bars(years, a.net, 'year')) : ''}
        ${a.byS.size > 1 ? section('Nach Shop', bars(byNet(a.byS), a.net, 'shop')) : ''}
        ${wg}</div>`;
    }

    _pieColor(k) {
      if (k === NONE) return 'var(--pc-none)';
      const i = this._opts.who.indexOf(k);
      return i >= 0 && i < 8 ? `var(--pc-${i + 1})` : 'var(--pc-none)';
    }

    // Kreis „Nach Person“: Summen ohne Personenfilter, gewählte Person hervorgehoben
    _pieHtml(rowsAll) {
      const by = new Map();
      for (const r of rowsAll) { const k = r._w || NONE; by.set(k, (by.get(k) || 0) + r._net); }
      const order = [...this._opts.who, ...[...by.keys()].filter((k) => k !== NONE && !this._opts.who.includes(k)), NONE];
      const entries = order.filter((k) => by.has(k) && Math.abs(by.get(k)) >= 0.005).map((k) => [k, by.get(k)]);
      const total = entries.reduce((s, [, v]) => s + Math.max(0, v), 0);
      const sum = entries.reduce((s, [, v]) => s + v, 0);
      const sel = this._f.who || '';
      const name = (k) => (k === NONE ? NO_PERSON : k);
      this._pie = { by, sum, sel };
      let a = 0;
      const paths = entries.map(([k, v]) => {
        const frac = total > 0 ? Math.max(0, v) / total : 0;
        if (frac <= 0) return '';
        const a0 = a; a += frac * 2 * Math.PI;
        return `<path d="${arcPath(100, 60, 94, a0, a)}" fill-rule="evenodd" data-pick="${esc(k)}" class="${sel === k ? 'on' : ''}" style="fill:${this._pieColor(k)}"><title>${esc(name(k))}: ${esc(eur(v))} · ${esc(pct(frac))}</title></path>`;
      }).join('');
      const cv = sel ? (by.get(sel) || 0) : sum;
      const label = `Ausgaben nach Person: ${entries.map(([k, v]) => `${name(k)} ${eur(v)}`).join(', ')}`;
      return `<section>
        <div class="sec-head"><h3>Nach Person</h3>${sel ? '<button type="button" class="tbtn small" data-pick="">Alle Personen</button>' : ''}</div>
        <div class="pie${sel ? ' sel' : ''}">
          <svg viewBox="0 0 200 200" role="img" aria-label="${esc(label)}">${paths}
            <text x="100" y="101" text-anchor="middle" class="pie-c-v">${esc(eurCompact(cv))}</text>
            <text x="100" y="121" text-anchor="middle" class="pie-c-l">${esc(sel ? name(sel) : 'gesamt')}</text>
          </svg>
          <div class="pie-legend">${entries.map(([k, v]) => `<button type="button" class="pie-row${sel === k ? ' on' : ''}" data-pick="${esc(k)}" aria-pressed="${sel === k ? 'true' : 'false'}"><span class="sw" style="background:${this._pieColor(k)}"></span><span class="pie-name">${esc(name(k))}</span><span class="pie-val">${esc(eur(v))}</span><span class="pie-share">${total > 0 && v > 0 ? esc(pct(v / total)) : ''}</span></button>`).join('')}</div>
        </div>
      </section>`;
    }

    // Zeigen/Fokus auf Kreisteil oder Zeile: Teil hervorheben, Wert in der Mitte zeigen
    _pieHover(e, on) {
      const el = e.target && e.target.closest ? e.target.closest('.pie [data-pick]') : null;
      if (!el || !this._pie) return;
      if (!on && e.relatedTarget && el.contains(e.relatedTarget)) return;
      const root = el.closest('.pie');
      const key = on ? el.dataset.pick : '';
      root.querySelectorAll('[data-pick]').forEach((n) => n.classList.toggle('hov', !!key && n.dataset.pick === key));
      const k = key || this._pie.sel;
      const v = k ? (this._pie.by.get(k) || 0) : this._pie.sum;
      const cv = root.querySelector('.pie-c-v');
      const cl = root.querySelector('.pie-c-l');
      if (cv) cv.textContent = eurCompact(v);
      if (cl) cl.textContent = k ? (k === NONE ? NO_PERSON : k) : 'gesamt';
    }

    _listHtml(rows) {
      const groups = new Map();
      for (const r of rows) {
        let g = groups.get(r._key);
        if (!g) {
          g = { key: r._key, s: r._s, o: isSet(r.o) ? String(r.o) : '', d: isSet(r.d) ? String(r.d) : '', rows: [], net: 0, refund: 0, noPrice: 0 };
          groups.set(r._key, g);
        }
        g.rows.push(r);
        g.net += r._net;
        g.refund += r._refund;
        if (!r._hasPrice && !isSet(r.x)) g.noPrice += 1;
        if (isSet(r.d) && (!g.d || String(r.d) < g.d)) g.d = String(r.d);
      }
      this._groups = groups;
      const list = [...groups.values()];
      const byDate = (x, y) => x.d.localeCompare(y.d);
      if (this._sort === 'alt') list.sort(byDate);
      else if (this._sort === 'betrag') list.sort((x, y) => (y.net - x.net) || byDate(y, x));
      else list.sort((x, y) => byDate(y, x));
      const shown = list.slice(0, this._shown);
      const rest = list.length - shown.length;
      const net = list.reduce((s, g) => s + g.net, 0);
      const canEdit = this._canEdit();
      HL_TERMS = this._f.q ? this._f.q.split(/\s+/).filter(Boolean) : [];
      this._listKeys = list.map((g) => g.key);
      const allOpen = shown.length > 0 && shown.every((g) => this._open.has(g.key));
      const expBtn = `<button type="button" class="tbtn" data-act="${allOpen ? 'all-close' : 'all-open'}"><ha-icon icon="${allOpen ? 'mdi:unfold-less-horizontal' : 'mdi:unfold-more-horizontal'}"></ha-icon><span>${allOpen ? 'Alle zuklappen' : 'Alle aufklappen'}</span></button>`;
      return `<div class="list-head">
          <div class="count">${this._f.q ? `<span class="hits">${F_INT.format(list.length)} Treffer</span>` : `${F_INT.format(list.length)} Bestellung${list.length === 1 ? '' : 'en'}`} · ${esc(eur(net))}</div>
          <div class="lh-tools">${expBtn}${canEdit ? `<button type="button" class="tbtn" data-act="bulk" aria-expanded="${this._bulk ? 'true' : 'false'}" title="Angezeigte Positionen einer Person zuordnen"><ha-icon icon="mdi:account-multiple-plus-outline"></ha-icon><span>Zuordnen</span></button>` : ''}</div>
          <select data-sort aria-label="Sortierung">${SORTS.map(([k, l]) => `<option value="${k}"${this._sort === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
        </div>
        ${this._bulk && canEdit ? this._bulkHtml(rows) : ''}
        ${shown.map((g) => this._orderHtml(g, canEdit)).join('')}
        ${rest > 0 ? `<button type="button" class="more" data-more>${F_INT.format(Math.min(PAGE, rest))} weitere anzeigen (noch ${F_INT.format(rest)})</button>` : ''}`;
    }

    _personChips(act, current, withNone, attrs = '') {
      const ps = this._opts.who && this._opts.who.length ? this._opts.who : this._persons();
      const b = (v, label, cls) => `<button type="button" class="pchip${cls}${current === v ? ' on' : ''}" data-act="${act}" data-who="${esc(v)}"${attrs} aria-pressed="${current === v ? 'true' : 'false'}">${esc(label)}</button>`;
      return ps.map((p) => b(p, p, '')).join('') + (withNone ? b('', 'Keine', ' ghost') : '');
    }

    _bulkHtml(rows) {
      const bk = this._bulk;
      const n = rows.filter((r) => r._id && (bk.all || !r._w) && (bk.who === null || r._w !== bk.who)).length;
      return `<div class="panel bulk">
        <div class="p-title">Angezeigte Positionen zuordnen</div>
        <div class="hint">Gilt für alle ${F_INT.format(rows.length)} Positionen, die die Filter und die Suche gerade zeigen.</div>
        <div class="ed-row"><span class="f-label">Für</span><div class="chips">${this._personChips('b-who', bk.who, true)}</div></div>
        <label class="check"><input type="checkbox" data-bulk-all${bk.all ? ' checked' : ''}> auch schon zugeordnete Positionen ändern</label>
        <div class="actions" style="margin-top:8px"><button type="button" class="btn primary" data-act="b-apply"${bk.who === null || !n || this._busy ? ' disabled' : ''}>${n === 1 ? '1 Position' : `${F_INT.format(n)} Positionen`} zuordnen</button><button type="button" class="btn" data-act="b-cancel">Abbrechen</button></div>
      </div>`;
    }

    _orderHtml(g, canEdit) {
      const open = this._open.has(g.key);
      const sts = [...new Set(g.rows.map((r) => r._st))].sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
      const mixed = sts.length > 1;
      const whos = [...new Set(g.rows.map((r) => r._w).filter(Boolean))];
      const mixedWho = whos.length > 1 || (whos.length === 1 && g.rows.some((r) => !r._w));
      const common = !mixedWho && whos.length === 1 ? whos[0] : null;
      let tools = '';
      const editingHere = !!(this._edit && g.rows.some((r) => r._id === this._edit.id));
      if (open && canEdit && !editingHere && g.rows.some((r) => r._id)) {
        const pending = g.rows.some((r) => r._id && (r._st === 'bestellt' || r._st === 'unterwegs'));
        tools = `<div class="o-tools">
          <div class="o-who"><span class="o-tl">Für</span>${this._personChips('o-who', common, true, ` data-key="${esc(g.key)}"`)}</div>
          ${pending ? `<button type="button" class="tbtn" data-act="o-deliv" data-key="${esc(g.key)}"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>Als geliefert markieren</span></button>` : ''}
        </div>`;
      }
      return `<article class="order${open ? ' open' : ''}">
        <button type="button" class="o-head" data-toggle="${esc(g.key)}" aria-expanded="${open ? 'true' : 'false'}">
          <span class="o-main">
            <span class="o-title">${esc(date(g.d) || NO_DATE)} · ${hl(g.s)}</span>
            ${g.o ? `<span class="o-nr">Nr. ${hl(g.o)}</span>` : ''}
          </span>
          <span class="o-sum">
            <span class="o-net">${g.noPrice === g.rows.length ? '–' : esc(eur(g.net))}</span>
            ${g.refund ? `<span class="o-ref">${esc(eur(g.refund))} erstattet</span>` : ''}
            ${g.noPrice ? '<span class="o-ref">Preis fehlt</span>' : ''}
          </span>
          <ha-icon class="o-chev" icon="mdi:chevron-down"></ha-icon>
        </button>
        <div class="o-chips">${sts.map(chip).join('')}${g.rows.some((r) => r._konto && r._konto.art === 'fehlt') ? kontoChip('fehlt') : g.rows.some(kontoNeu) ? kontoChip('gefunden') : ''}${whos.slice(0, 3).map(whoChip).join('')}${whos.length > 3 ? `<span class="chip" style="--c:var(--primary-color)">+${whos.length - 3}</span>` : ''}</div>
        <ul class="items">${g.rows.map((r) => this._itemHtml(r, mixed, open, canEdit, mixedWho)).join('')}</ul>
        ${tools}
        ${open && !editingHere ? PebsWeitergeben.knoepfe(this, { id: `bestellung:${g.key}`, titel: `Bestellung vom ${date(g.d) || NO_DATE} bei ${g.s}${g.o ? ` (Nr. ${g.o})` : ''}: ${g.noPrice === g.rows.length ? 'Preis fehlt' : eur(g.net)}`, dom: '.order', quelle: HERKUNFT, tags: ['Einkaufen'] }, { klasse: 'o-wg', kompakt: true }) : ''}
        ${open && !editingHere && g.o ? `<div class="o-verbund">${PebsVerbund.html(this, { herkunft: 'bestellliste', id: g.key, bezuege: [`bestellnr:${g.o}`] })}</div>` : ''}
      </article>`;
    }

    _itemHtml(r, mixed, open, canEdit, mixedWho) {
      const editing = !!(open && canEdit && r._id && this._edit && this._edit.id === r._id);
      let details = '';
      if (open && !editing) {
        const dates = STEPS.filter(([k]) => isSet(r[k])).map(([k, l]) => `${l} ${date(r[k])}${k === 'e' && r._refund ? ` (${eur(r._refund)})` : ''}`);
        if (!isSet(r.e) && isSet(r.eb)) dates.push(`Erstattet (${eur(r._refund)})`);
        if (r.q > 1 && r._hasPrice) dates.push(`Einzelpreis ${eur(r._p / r.q)}`);
        details = `${dates.length ? `<div class="i-dates">${esc(dates.join(' · '))}</div>` : ''}`
          + this._kontoZeile(r, canEdit)
          + `${isSet(r.n) ? `<div class="i-note">${esc(r.n)}</div>` : ''}`
          + `${isSet(r.src) ? `<div class="i-src">Quelle: ${esc(r.src)}</div>` : ''}`
          + `${canEdit && r._id ? `<div class="i-actions"><button type="button" class="tbtn small" data-act="edit" data-id="${esc(r._id)}"><ha-icon icon="mdi:pencil-outline"></ha-icon><span>Bearbeiten</span></button></div>` : ''}`;
      }
      return `<li class="item${isSet(r.x) ? ' cancelled' : ''}">
        <div class="i-main">
          <div class="i-name"><span class="i-qty">${esc(F_INT.format(r.q))}×</span> ${hl(isSet(r.a) ? r.a : 'Artikel ohne Namen')}</div>
          <div class="i-meta"><span class="i-cat">${esc(r._g)}</span>${mixed ? chip(r._st) : ''}${mixedWho ? `<span class="i-wh">· ${esc(r._w || NO_PERSON)}</span>` : ''}${r._corr ? '<span class="corr" title="Von Hand korrigiert"><ha-icon icon="mdi:pencil-outline"></ha-icon>korrigiert</span>' : ''}</div>
          ${details}
        </div>
        <div class="i-price">${r._hasPrice ? esc(eur(r._p)) : '<span class="muted" title="Preis fehlt noch">–</span>'}</div>
        ${editing ? this._editorHtml(r) : ''}
      </li>`;
    }

    _catOptions(cur) {
      const list = Array.isArray(this._config.warengruppen) && this._config.warengruppen.length ? this._config.warengruppen.map(String) : WARENGRUPPEN;
      const all = [...list, ...this._opts.cat.filter((c) => c !== NO_CAT && !list.includes(c))];
      if (cur && !all.includes(cur)) all.push(cur);
      return `${cur ? '' : '<option value="" selected>– keine –</option>'}${all.map((c) => `<option value="${esc(c)}"${c === cur ? ' selected' : ''}>${esc(c)}</option>`).join('')}`;
    }

    _editorHtml(r) {
      const d = this._edit.draft;
      const dateRow = ([k, l]) => {
        const v = d[k];
        const on = isSet(v);
        const val = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
        return `<label class="check"><input type="checkbox" data-edc="${k}"${on ? ' checked' : ''}> ${esc(l)}</label>`
          + `<input type="date" data-edd="${k}" value="${val}"${on ? '' : ' disabled'} aria-label="${esc(l)} am">`;
      };
      return `<div class="editor" data-editor="${esc(r._id)}">
        <div class="ed-row"><span class="f-label">Für</span><div class="chips">${this._personChips('ed-who', d.w, true)}</div></div>
        <label class="ed-row"><span class="f-label">Warengruppe</span><select data-ed="g">${this._catOptions(d.g)}</select></label>
        <div class="ed-row"><span class="f-label">Status</span><div class="ed-dates">${EDIT_DATES.map(dateRow).join('')}</div><div class="hint">Haken ohne Datum heißt: erledigt, Datum unbekannt.</div></div>
        <label class="ed-row"><span class="f-label">Erstattungsbetrag in €</span><input type="text" inputmode="decimal" data-ed="eb" value="${esc(d.eb)}" placeholder="leer = voller Preis" autocomplete="off"></label>
        <label class="ed-row"><span class="f-label">Notiz</span><input type="text" data-ed="n" value="${esc(d.n)}" autocomplete="off"></label>
        <div class="actions"><button type="button" class="btn primary" data-act="ed-save"${this._busy ? ' disabled' : ''}>Speichern</button><button type="button" class="btn" data-act="ed-cancel">Abbrechen</button>${r._corr ? '<button type="button" class="btn link" data-act="ed-reset">Original wiederherstellen</button>' : ''}</div>
      </div>`;
    }

    _setMsg(text, kind, sticky) {
      clearTimeout(this._msgTimer);
      if (inHA()) {
        // in Home Assistant: kurze Hinweise als HA-Meldung unten, ohne die Karte zu verschieben
        if (this._msg && !this._msg.banner) { this._msg = null; this._renderTop(); }
        if (text && !sticky) this.dispatchEvent(new CustomEvent('hass-notification', { detail: { message: text, duration: kind === 'error' ? 8000 : 3000 }, bubbles: true, composed: true }));
        return;
      }
      this._msg = text ? { text, kind } : null;
      this._renderTop();
      if (text && !sticky) this._msgTimer = setTimeout(() => { this._msg = null; this._renderTop(); }, kind === 'error' ? 9000 : 2500);
    }

    // Datenspeicher frisch lesen, ändern und speichern (nur Admins)
    async _mutateStore(fn) {
      if (!this._canEdit() || this._busy) return false;
      const url = this._config.daten;
      this._busy = true;
      this._setMsg('Speichere …', 'info', true);
      try {
        let cfg = null;
        try {
          cfg = await this._hass.callWS({ type: 'lovelace/config', url_path: url, force: true });
        } catch (e) {
          if (!(e && e.code === 'config_not_found')) throw e;
        }
        cfg = cfg && typeof cfg === 'object' ? { ...cfg } : {};
        if (!Array.isArray(cfg.views)) cfg.views = [];
        const data = cfg.bestellliste && typeof cfg.bestellliste === 'object' ? { ...cfg.bestellliste } : {};
        fn(data);
        data.version = 1;
        cfg.bestellliste = data;
        this._ownSave = Date.now();
        await this._hass.callWS({ type: 'lovelace/config/save', url_path: url, config: cfg });
        this._ownSave = Date.now();
        this._store = {
          einstellungen: data.einstellungen && typeof data.einstellungen === 'object' ? data.einstellungen : {},
          korrekturen: data.korrekturen && typeof data.korrekturen === 'object' ? data.korrekturen : {},
        };
        this._cacheSettings();
        this._busy = false;
        this._msg = null;
        return true;
      } catch (e) {
        this._busy = false;
        this._setMsg(`Speichern fehlgeschlagen: ${errText(e)}`, 'error');
        this._renderTop();
        this._render();
        return false;
      }
    }

    // changes: { id: { Feld: Wert | null } } oder { id: null } (= Korrektur entfernen)
    async _saveChanges(changes, label, before) {
      const ok = await this._mutateStore((data) => {
        const kor = data.korrekturen && typeof data.korrekturen === 'object' ? { ...data.korrekturen } : {};
        const now = new Date().toISOString().slice(0, 19);
        for (const [id, delta] of Object.entries(changes)) {
          if (delta === null) { delete kor[id]; continue; }
          const base = this._base.get(id) || {};
          const cur = kor[id] && typeof kor[id] === 'object' ? { ...kor[id] } : {};
          for (const k of EDITABLE) {
            if (!has(delta, k)) continue;
            const v = delta[k] === undefined ? null : delta[k];
            if (sameVal(v, base[k])) delete cur[k]; else cur[k] = v;
          }
          if (Object.keys(cur).some((k) => !k.startsWith('_'))) { cur._t = now; kor[id] = cur; } else delete kor[id];
        }
        data.korrekturen = kor;
      });
      if (!ok) return false;
      if (before) before();
      this._applyData(false);
      this._setMsg(label || 'Gespeichert', 'ok');
      return true;
    }

    _startEdit(id) {
      const r = this._rows.find((x) => x._id === id);
      if (!r) return;
      const draft = { w: r._w, g: r._g === NO_CAT ? '' : r._g, n: isSet(r.n) ? String(r.n) : '', eb: isSet(r.eb) ? num(r.eb).toFixed(2).replace('.', ',') : '' };
      EDIT_DATES.forEach(([k]) => { draft[k] = isSet(r[k]) ? r[k] : null; });
      this._edit = { id, draft };
      this._render();
      const ed = this.shadowRoot.querySelector('.editor');
      if (ed) PebsPosition.zeigen(ed, { ganz: true });
    }

    async _saveEdit() {
      const ed = this._edit;
      if (!ed) return null;
      const d = ed.draft;
      const eb = parseAmount(d.eb);
      if (Number.isNaN(eb)) { this._setMsg('Der Erstattungsbetrag ist keine gültige Zahl.', 'error'); return 'Der Erstattungsbetrag ist keine gültige Zahl.'; }
      const delta = { w: d.w || null, g: d.g || null, n: String(d.n || '').trim() || null, eb };
      EDIT_DATES.forEach(([k]) => { delta[k] = isSet(d[k]) ? d[k] : null; });
      return this._saveChanges({ [ed.id]: delta }, 'Gespeichert', () => { this._edit = null; });
    }

    _action(act, el) {
      const key = el.dataset.key;
      const g = key !== undefined ? this._groups.get(key) : null;
      switch (act) {
        case 'settings':
          if (this._settings) { this._settings = null; this._renderTop(); } else this._openSettings();
          break;
        case 'sync':
          // Animierter Knopf: ⟳ dreht sich, solange der Abgleich läuft (meist ein paar Minuten), danach ✓ bzw. ⚠
          PebsAktualisieren.anbinden(this.shadowRoot).aktualisieren(el, async () => {
            const r = await this._startSync();
            return r === true ? this._syncAbwarten(Date.parse(lsGet(LS_SYNC) || '') || Date.now()) : r;
          }, { laeuft: 'Abgleich läuft …', ok: 'Abgleich fertig', fehler: 'Abgleich mit Fehler' });
          break;
        case 'sync-del':
          this._delToken();
          break;
        case 'set-cancel':
          this._settings = null;
          this._renderTop();
          break;
        case 'set-save':
          this._sp.speichern(el, () => this._saveSettings());
          break;
        case 'edit':
          this._startEdit(el.dataset.id);
          break;
        case 'ed-who':
          if (!this._edit) break;
          this._edit.draft.w = el.dataset.who;
          el.parentElement.querySelectorAll('.pchip').forEach((b) => { const on = b === el; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
          break;
        case 'ed-save':
          this._sp.speichern(el, () => this._saveEdit());
          break;
        case 'ed-cancel':
          this._edit = null;
          this._render();
          break;
        case 'ed-reset':
          if (this._edit) this._saveChanges({ [this._edit.id]: null }, 'Original wiederhergestellt', () => { this._edit = null; });
          break;
        case 'o-who': {
          if (!g) break;
          const who = el.dataset.who || '';
          const rows = g.rows.filter((r) => r._id && r._w !== who);
          if (!rows.length) break;
          const changes = {};
          rows.forEach((r) => { changes[r._id] = { w: who || null }; });
          this._saveChanges(changes, who ? `Für ${who} gespeichert` : 'Zuordnung entfernt');
          break;
        }
        case 'o-deliv': {
          if (!g) break;
          const rows = g.rows.filter((r) => r._id && (r._st === 'bestellt' || r._st === 'unterwegs'));
          if (!rows.length) break;
          const val = daysAgo(g.d) <= RECENT_DAYS ? isoToday() : true;
          const changes = {};
          rows.forEach((r) => { changes[r._id] = { l: val }; });
          this._saveChanges(changes, val === true ? 'Als geliefert markiert (Datum unbekannt)' : `Als geliefert markiert (${date(val)})`);
          break;
        }
        case 'all-open':
          (this._listKeys || []).forEach((k) => this._open.add(k));
          this._render();
          break;
        case 'all-close':
          this._open.clear();
          this._edit = null;
          this._render();
          break;
        case 'bulk':
          this._bulk = this._bulk ? null : { who: null, all: false };
          this._render();
          break;
        case 'b-who':
          if (!this._bulk) break;
          this._bulk.who = el.dataset.who || '';
          this._render();
          break;
        case 'b-cancel':
          this._bulk = null;
          this._render();
          break;
        case 'b-apply': {
          const bk = this._bulk;
          if (!bk || bk.who === null) break;
          const rows = this._lastRows.filter((r) => r._id && (bk.all || !r._w) && r._w !== bk.who);
          if (!rows.length) { this._bulk = null; this._render(); break; }
          const changes = {};
          rows.forEach((r) => { changes[r._id] = { w: bk.who || null }; });
          const n = rows.length;
          this._saveChanges(changes, `${n === 1 ? '1 Position' : `${F_INT.format(n)} Positionen`} ${bk.who ? `${bk.who} zugeordnet` : 'ohne Zuordnung'}`, () => { this._bulk = null; });
          break;
        }
        case 'konto-ok': {
          const r = this._rows.find((x) => x._id === el.dataset.id);
          const info = r && r._konto;
          if (!r || !info || !info.b) break;
          const zeilen = info.gemeinsam ? this._rows.filter((x) => x._id && x._konto && x._konto.b && x._konto.b.id === info.b.id) : [r];
          const changes = {};
          zeilen.forEach((x) => { changes[x._id] = { e: info.b.datum, eb: kontoErwartet(x) }; });
          this._saveChanges(changes, `Erstattung vom ${date(info.b.datum)} eingetragen`);
          break;
        }
        default:
          break;
      }
    }

    // ---------- Abgleich mit dem Konto

    _kontoDa() {
      const h = this._hass;
      return !!(h && h.services && h.services[KONTO] && h.services[KONTO].buchungen && typeof h.callWS === 'function');
    }

    // Buchungen der Shops mit Stornos/Rücksendungen holen (höchstens alle 15 Minuten oder nach einem neuen Import)
    async _kontoLaden(erzwingen) {
      if (!this._kontoDa() || !this._rows || this._kontoLaeuft) return;
      const h = this._hass;
      const grenze = isoPlus(isoToday(), -540);
      const relevant = this._rows.filter((r) => kontoRelevant(r) && kontoAb(r) >= grenze);
      const sig = relevant.map((r) => `${r._id}:${r._st}:${r._p}`).join('|');
      if (!erzwingen && this._kontoSig === sig && Date.now() - (this._kontoZeit || 0) < 15 * 60000) return;
      this._kontoSig = sig;
      this._kontoZeit = Date.now();
      const suchen = new Map();
      for (const r of relevant) {
        const von = isoPlus(isoTag(r.d), -5);
        for (const w of shopWorte(r._s)) if (!suchen.has(w) || von < suchen.get(w)) suchen.set(w, von);
      }
      this._kontoLaeuft = true;
      const gesehen = new Map();
      let stand = null;
      try {
        const k = await h.callWS({ type: 'call_service', domain: KONTO, service: 'daten', service_data: { teile: ['kennzahlen'] }, return_response: true });
        const kz = k && k.response && k.response.kennzahlen;
        stand = kz ? { von: kz.von, bis: kz.stand || kz.bis } : null;
        for (const [wort, von] of suchen) {
          for (let seite = 1; seite <= 4; seite++) {
            const antwort = await h.callWS({ type: 'call_service', domain: KONTO, service: 'buchungen', service_data: { suche: wort, von, pro_seite: 500, seite, umbuchungen: false }, return_response: true });
            const res = antwort && antwort.response;
            if (!res) break;
            for (const bu of res.buchungen || []) gesehen.set(bu.id, { ...bu, _text: kontoText(`${bu.gegenpartei} ${bu.zweck}`) });
            if (seite >= (res.seiten || 1)) break;
          }
        }
        this._konto = { buchungen: [...gesehen.values()], stand };
      } catch (err) {
        this._konto = null;
      } finally {
        this._kontoLaeuft = false;
      }
      this._kontoAbgleich();
      if (this.shadowRoot.querySelector('.wrap')) this._render();
    }

    // Gutschrift je Position (gleicher Betrag) oder für mehrere Positionen einer Bestellung (Summe); bei Stornos
    // zusätzlich prüfen, ob überhaupt abgebucht wurde
    _kontoAbgleich() {
      const k = this._konto;
      if (!this._rows) return;
      if (!k) { for (const r of this._rows) r._konto = null; return; }
      const heute = isoToday();
      const bis = (k.stand && k.stand.bis) || heute;
      const ab = k.stand && k.stand.von;
      const ein = k.buchungen.filter((x) => x.betrag > 0).sort((x, y) => x.datum.localeCompare(y.datum));
      const aus = k.buchungen.filter((x) => x.betrag < 0);
      // ein Wort der Buchung beginnt mit dem Shop-Namen; zusammengeschrieben („mediamarkt“ in „Media Markt“) nur bei
      // langen Namen – sonst passt z. B. „arval“ auch in „Tar Vala“
      const shopPasst = (bu, r) => shopWorte(r._s).some((w) => bu._text.split(/[^a-z0-9]+/).some((t) => t.startsWith(w))
        || (w.length >= 7 && bu._text.replace(/[^a-z0-9]+/g, '').includes(w)));
      // Bestellnummer im Buchungstext (Amazon-Lastschriften): gleiche Nummer = sicher, andere Nummer = andere Bestellung
      const nummern = (bu) => bu._nr || (bu._nr = String(bu.zweck || '').match(/\b\d{3}-\d{7}-\d{7}\b/g) || []);
      const nrPasst = (bu, r) => (isSet(r.o) && nummern(bu).length ? nummern(bu).includes(String(r.o)) : null);
      const passt = (bu, r) => shopPasst(bu, r) && nrPasst(bu, r) !== false;
      const besser = (a, b, r) => (nrPasst(b, r) === true) - (nrPasst(a, r) === true);
      const benutzt = new Set();
      const ergebnis = new Map();
      const bestellung = new Map();
      for (const r of this._rows) {
        if (!bestellung.has(r._key)) bestellung.set(r._key, []);
        bestellung.get(r._key).push(r);
      }
      const relevant = this._rows.filter((r) => kontoRelevant(r) && (!ab || kontoAb(r) >= isoPlus(ab, 7)))
        .sort((x, y) => kontoAb(x).localeCompare(kontoAb(y)));
      const fenster = (r) => {
        const t = kontoAb(r);
        const d = isoTag(r.d);
        const von = isoPlus(t, -7);
        return [von < d ? d : von, isoPlus(t, 90)];
      };
      // 1. genau der Betrag der Position
      for (const r of relevant) {
        const [von, bisF] = fenster(r);
        const t = ein.filter((x) => !benutzt.has(x.id) && x.datum >= von && x.datum <= bisF && Math.abs(x.betrag - kontoErwartet(r)) <= 0.02 && passt(x, r))
          .sort((a, b) => besser(a, b, r))[0];
        if (t) { benutzt.add(t.id); ergebnis.set(r._id, { art: 'gefunden', b: t }); }
      }
      // 2. eine Gutschrift für mehrere offene Positionen derselben Bestellung
      const offen = new Map();
      for (const r of relevant) {
        if (ergebnis.has(r._id)) continue;
        if (!offen.has(r._key)) offen.set(r._key, []);
        offen.get(r._key).push(r);
      }
      for (const rows of offen.values()) {
        if (rows.length < 2) continue;
        const summe = rows.reduce((s2, r) => s2 + kontoErwartet(r), 0);
        const von = fenster(rows[0])[0];
        const bisF = fenster(rows[rows.length - 1])[1];
        const t = ein.filter((x) => !benutzt.has(x.id) && x.datum >= von && x.datum <= bisF && Math.abs(x.betrag - summe) <= 0.05 && passt(x, rows[0]))
          .sort((a, b) => besser(a, b, rows[0]))[0];
        if (t) {
          benutzt.add(t.id);
          rows.forEach((r) => ergebnis.set(r._id, { art: 'gefunden', b: t, gemeinsam: rows.length }));
        }
      }
      // 3. ohne Gutschrift: storniert und nie abgebucht? sonst offen
      for (const r of relevant) {
        if (ergebnis.has(r._id)) continue;
        const tage = tageZwischen(kontoAb(r), heute);
        const abgedeckt = tageZwischen(kontoAb(r), bis);
        const d = isoTag(r.d);
        const alle = bestellung.get(r._key) || [r];
        const gesamt = Math.round(alle.reduce((s2, x) => s2 + (x._hasPrice ? x._p : 0), 0) * 100) / 100;
        const imFenster = aus.filter((x) => x.datum >= isoPlus(d, -3) && x.datum <= isoPlus(d, 30) && passt(x, r));
        const andereGleich = alle.filter((x) => x !== r && !isSet(x.x) && Math.abs(x._p - r._p) <= 0.02).length;
        const einzeln = imFenster.filter((x) => Math.abs(-x.betrag - r._p) <= 0.02);
        // bezahlt: Abbuchung mit dieser Bestellnummer, mit dem Betrag der Position (mehr als gleich teure andere
        // Positionen derselben Bestellung) oder mit der Summe der ganzen Bestellung
        const bezahlt = imFenster.some((x) => nrPasst(x, r) === true && (Math.abs(-x.betrag - r._p) <= 0.02 || Math.abs(-x.betrag - gesamt) <= 0.05))
          || einzeln.length > (isSet(r.x) ? andereGleich : 0) || (alle.length > 1 && imFenster.some((x) => Math.abs(-x.betrag - gesamt) <= 0.05));
        if (isSet(r.x) && !bezahlt) { ergebnis.set(r._id, { art: 'unbezahlt' }); continue; }
        if (isSet(r.e) || isSet(r.eb)) { ergebnis.set(r._id, { art: 'nicht_gesehen', tage }); continue; }
        if (!isSet(r.x) && !isSet(r.r)) { ergebnis.set(r._id, { art: 'reklamation', tage }); continue; }
        if (!bezahlt) { ergebnis.set(r._id, { art: 'unsichtbar', tage }); continue; }
        ergebnis.set(r._id, { art: abgedeckt > 14 ? 'fehlt' : 'wartet', tage, bis });
      }
      for (const r of this._rows) r._konto = ergebnis.get(r._id) || null;
    }

    _kontoZeile(r, canEdit) {
      const k = r._konto;
      if (!k) return '';
      const was = isSet(r.x) ? 'storniert' : isSet(r.r) ? 'zurückgeschickt' : 'reklamiert';
      const zeile = (cls, icon, text) => `<div class="i-konto${cls}"><ha-icon icon="${icon}"></ha-icon><span>${text}</span></div>`;
      if (k.art === 'gefunden') {
        const knopf = kontoNeu(r) && canEdit && r._id
          ? `<div class="i-actions"><button type="button" class="tbtn small" data-act="konto-ok" data-id="${esc(r._id)}"><ha-icon icon="mdi:cash-refund"></ha-icon><span>Als erstattet eintragen</span></button></div>` : '';
        return zeile(' ok', 'mdi:bank-check', `Konto: ${esc(eur(k.b.betrag))} zurück am ${esc(date(k.b.datum))} · ${esc(k.b.konto)}${k.gemeinsam ? ` · eine Gutschrift für ${k.gemeinsam} Positionen` : ''}`) + knopf;
      }
      if (k.art === 'fehlt') return zeile(' warn', 'mdi:bank-remove', `Konto: keine Gutschrift über ${esc(eur(kontoErwartet(r)))} gefunden – ${was} vor ${k.tage} Tagen. Beim Shop nachfragen?`);
      if (k.art === 'wartet') return zeile('', 'mdi:bank-outline', `Konto: Erstattung noch nicht da (${was} vor ${k.tage} Tagen${k.bis && k.bis < isoToday() ? `, Kontoauszüge bis ${esc(date(k.bis))}` : ''}).`);
      if (k.art === 'unbezahlt') return zeile('', 'mdi:bank-outline', 'Konto: keine Abbuchung gefunden – wohl nie berechnet, also keine Erstattung nötig (oder mit einer anderen Karte bezahlt).');
      if (k.art === 'unsichtbar') return zeile('', 'mdi:bank-outline', 'Konto: Bezahlung nicht auf den erfassten Konten gefunden (andere Karte oder Gutschein?) – die Erstattung lässt sich hier nicht prüfen.');
      if (k.art === 'reklamation') return zeile('', 'mdi:bank-outline', 'Konto: keine Gutschrift – bei Ersatz statt Erstattung ist das in Ordnung.');
      return zeile('', 'mdi:bank-outline', 'Konto: Erstattung nicht gefunden – evtl. als Gutschein, auf ein anderes Konto oder mit anderem Betrag.');
    }

    _onClick(e) {
      const t = e.target && e.target.closest ? e.target : null;
      if (!t) return;
      const act = t.closest('[data-act]');
      if (act) {
        if (!act.disabled) this._action(act.dataset.act, act);
        return;
      }
      const pick = t.closest('[data-pick]');
      if (pick) {
        const k = pick.dataset.pick || '';
        this._f.who = k && this._f.who !== k ? k : '';
        this._touched = true;
        const s = this.shadowRoot.querySelector('select[data-f="who"]');
        if (s) s.value = this._f.who;
        this._shown = PAGE;
        this._render();
        return;
      }
      const el = t.closest('[data-view],[data-filter],[data-toggle],[data-more],.reset,.clear,.help-btn');
      if (!el) return;
      if (el.dataset.view) {
        this._view = el.dataset.view;
        this._saveState();
        this._render();
      } else if (el.dataset.filter) {
        const key = el.dataset.filter;
        this._f[key] = el.dataset.value;
        this._touched = true;
        const s = this.shadowRoot.querySelector(`select[data-f="${key}"]`);
        if (s) s.value = el.dataset.value;
        this._view = 'list';
        this._shown = PAGE;
        this._saveState();
        this._render();
        PebsPosition.zeigen(this);
      } else if (el.dataset.toggle !== undefined) {
        const k = el.dataset.toggle;
        if (this._open.has(k)) {
          this._open.delete(k);
          const g = this._groups.get(k);
          if (this._edit && g && g.rows.some((r) => r._id === this._edit.id)) this._edit = null;
        } else this._open.add(k);
        this._render();
      } else if (el.dataset.more !== undefined) {
        this._shown += PAGE;
        this._render();
      } else if (el.classList.contains('help-btn')) {
        this._help = !this._help;
        el.setAttribute('aria-expanded', this._help ? 'true' : 'false');
        const h = this.shadowRoot.querySelector('.search-help');
        if (h) h.hidden = !this._help;
      } else if (el.classList.contains('clear')) {
        this._f.q = '';
        const inp = this.shadowRoot.querySelector('input[data-f="q"]');
        if (inp) { inp.value = ''; inp.focus(); }
        el.hidden = true;
        this._shown = PAGE;
        this._render();
      } else if (el.classList.contains('reset')) {
        this._f = this._defaults();
        this._touched = false;
        const inp = this.shadowRoot.querySelector('input[data-f="q"]');
        if (inp) inp.value = '';
        const cl = this.shadowRoot.querySelector('.clear');
        if (cl) cl.hidden = true;
        this._shown = PAGE;
        this._renderFilters();
        this._render();
      }
    }

    _onChange(e) {
      const t = e.target;
      if (!t || !t.dataset) return;
      const ds = t.dataset;
      if (ds.edc && this._edit) {
        const k = ds.edc;
        const inp = t.closest('.editor') && t.closest('.editor').querySelector(`input[data-edd="${k}"]`);
        if (t.checked) { if (inp) inp.disabled = false; this._edit.draft[k] = (inp && inp.value) || true; }
        else { if (inp) { inp.value = ''; inp.disabled = true; } this._edit.draft[k] = null; }
        return;
      }
      if (ds.edd && this._edit) {
        const k = ds.edd;
        const cb = t.closest('.editor') && t.closest('.editor').querySelector(`input[data-edc="${k}"]`);
        if (t.value) { this._edit.draft[k] = t.value; if (cb) cb.checked = true; }
        else this._edit.draft[k] = cb && cb.checked ? true : null;
        return;
      }
      if (ds.ed) { if (this._edit) this._edit.draft[ds.ed] = t.value; return; }
      if (ds.set) { if (this._settings) this._settings[ds.set] = t.value; return; }
      if (ds.bulkAll !== undefined) {
        if (this._bulk) { this._bulk.all = t.checked; this._render(); }
        return;
      }
      if (t.tagName === 'SELECT' && ds.f) {
        this._f[ds.f] = t.value;
        this._touched = true;
      } else if (ds.sort !== undefined) {
        this._sort = t.value;
      } else {
        return;
      }
      this._shown = PAGE;
      this._saveState();
      this._render();
    }

    _onInput(e) {
      const t = e.target;
      if (!t || !t.dataset) return;
      if (t.dataset.ed && t.tagName === 'INPUT' && this._edit) { this._edit.draft[t.dataset.ed] = t.value; return; }
      if (t.dataset.set && t.tagName === 'INPUT' && this._settings) { this._settings[t.dataset.set] = t.value; return; }
      if (t.dataset.f !== 'q') return;
      clearTimeout(this._timer);
      const cl = this.shadowRoot.querySelector('.clear');
      if (cl) cl.hidden = !t.value;
      this._timer = setTimeout(() => {
        this._f.q = t.value.trim().toLowerCase();
        this._touched = true;
        if (this._f.q && this._view !== 'list') { this._view = 'list'; this._saveState(); }
        this._shown = PAGE;
        this._render();
      }, 200);
    }
  }

  customElements.define(TAG, BestelllisteCard);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: TAG, name: 'Bestellliste', description: 'Bestellungen mit Summen nach Warengruppe, Person, Jahr und Shop' });
  // Für Tests außerhalb von Home Assistant
  if (typeof window !== 'undefined') window.__bestellliste = { normalize, aggregate, matches, VERSION };
  console.info(`%c BESTELLLISTE-CARD %c ${VERSION} `, 'color:#fff;background:#455a64;border-radius:3px 0 0 3px', 'background:#cfd8dc;border-radius:0 3px 3px 0');
})();
