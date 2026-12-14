# Bestellliste für Home Assistant

Alle Online-Bestellungen aus deinem Postfach in einer Liste: Status je Artikel (bestellt, versendet,
geliefert, reklamiert, storniert, zurückgesendet, erstattet), dazu Summen nach Warengruppe, Person,
Monat, Jahr und Shop. Eine geplante Claude-Aufgabe liest dein Gmail-Postfach und trägt neue Bestellungen,
Versand, Zustellung, Stornos, Rücksendungen, Erstattungen und Abo-Abbuchungen ein. Die Karte zeigt die
Liste, du kannst darin korrigieren und zuordnen.

*English: An order list for Home Assistant. A scheduled Claude task reads your Gmail mailbox and writes new
orders, shipping and delivery status, cancellations, returns, refunds and subscription payments into a
dashboard. The card shows totals by category, person, month, year and shop and lets you correct entries.
This integration ships the card, a status sensor and a “sync now” button that starts the Claude task via
its API trigger. German user interface.*

## Funktionen

- **Übersicht:** Ausgaben netto (bezahlt minus Erstattungen), Kacheln, Kreis **„Nach Person“** mit
  Drill-down (Person → Warengruppen → Bestellungen), dazu nach Warengruppe, Monat, Jahr und Shop. Tippen auf
  einen Balken filtert und springt in die Liste.
- **Liste** nach Bestellung gruppiert, aufklappbar. Filter für Jahr, Shop, Warengruppe, Person (auch
  „Nicht zugeordnet“) und Status; die Suche findet Text, Bestellnummern, Datumsangaben (`21.01.2026`,
  `01.2026`), Beträge (`12,99`) und Status-Wörter (`erstattet`, `unterwegs`, `korrigiert` …).
- **Bearbeiten:** Person, Warengruppe, Status mit Datum, Erstattungsbetrag und Notiz je Position;
  **„Zuordnen“** ordnet alle gerade angezeigten Positionen einer Person zu. Korrekturen gelten auf allen
  Geräten und bleiben erhalten, wenn neue Bestellungen dazukommen.
- **Knopf ⟳ „Jetzt abgleichen“:** startet die geplante Claude-Aufgabe sofort, zeigt, dass sie läuft, und
  lädt die Liste danach von selbst neu – mit Ergebnis („2 neue Bestellungen, 4 Statusänderungen“).
- **Abgleich mit dem Konto** (wenn die Integration [peBs Kontoauszüge](https://github.com/bryce2071/peBs-kontoauszuege)
  installiert ist): Bei stornierten, zurückgeschickten und reklamierten Positionen sucht die Karte die
  Gutschrift des Shops auf dem Konto – gleicher Betrag (oder die Summe mehrerer Positionen einer Bestellung),
  bis 90 Tage nach Storno bzw. Rücksendung. Steht die Bestellnummer im Buchungstext (Amazon-Lastschriften), zählt nur
  die Buchung dieser Bestellung. „Fehlt“ meldet die Karte nur, wenn die Bezahlung auf einem erfassten Konto zu sehen
  ist – lief sie über eine andere Karte oder einen Gutschein, steht das als Hinweis da. Die Position zeigt „Konto: 24,99 € zurück am …“ mit dem Knopf
  **„Als erstattet eintragen“**, „Erstattung fehlt laut Konto“ (nach 14 Tagen) oder bei Stornos „nicht
  abgebucht – keine Erstattung nötig“. Dazu die Filter **„Erstattung fehlt laut Konto“** und **„Erstattung
  auf dem Konto, nicht eingetragen“** und die Kachel „Fehlt laut Konto“. Die Karte fragt nur Buchungen der
  betroffenen Shops ab (Dienst `pebs_kontoauszuege.buchungen`, ohne Umbuchungen) und speichert davon nichts.
- **Kategorien im Konto** (mit [peBs Kontoauszüge](https://github.com/bryce2071/peBs-kontoauszuege) ab 1.14):
  Die Kontoauszüge lesen die Zeilen dieser Liste über den Dienst `bestellliste.bestellungen` und ordnen
  Amazon-Abbuchungen und -Erstattungen über die Bestellnummer im Verwendungszweck bzw. über Betrag und Datum der
  passenden Bestellung zu. Die Buchung bekommt die Kategorie ihrer Warengruppe – Finanzguru kennt bei Amazon nur
  den Händler. Eine hier geänderte Warengruppe übernehmen die Kontoauszüge nach etwa zwei Minuten.
- **Mehrere Amazon-Konten:** Bestellungen eines weiteren Amazon-Kontos (z. B. der Partnerin) als eigener Shop mit
  „Amazon“ im Namen, etwa `Amazon (2. Konto)`. Die Übersicht zeigt ihn als eigenen Shop; die Kontoauszüge behandeln
  jeden Shop mit „Amazon“ im Namen wie Amazon.
- **Sensor** `sensor.bestellliste_abgleich` für eigene Automationen.

## So spielt alles zusammen

```
Gmail ──► geplante Claude-Aufgabe (Gmail-Connector + MCP-Verbindung zu Home Assistant)
               │  trägt neue Zeilen und Statusänderungen ein
               ▼
      Dashboard „Bestellungen“ – die Kartenkonfiguration enthält die Liste (eine Zeile je Artikel)
               │
      Karte custom:bestellliste-card ◄──► Dashboard „bestellungen-daten“ (Korrekturen, Einstellungen, Stand)
               │  Knopf ⟳
               ▼
      Integration „Bestellliste“ ──► startet die Aufgabe sofort (Routine-Schnittstelle, API-Token)
               ▲
               └── bestellliste.lauf_fertig: die Aufgabe meldet sich am Ende jedes Laufs
```

Die Integration speichert **keine Bestellungen**. Die stehen in deinen Dashboards in Home Assistant – und
damit in jedem Backup, aber nie in diesem Repository.

## Voraussetzungen

- Home Assistant 2025.1 oder neuer.
- Für den automatischen Abgleich ein Claude-Abo mit geplanten Aufgaben (Claude Code im Web), der
  Gmail-Connector und eine MCP-Verbindung von Claude zu Home Assistant, z. B.
  [ha-mcp](https://github.com/homeassistant-ai/ha-mcp). Ohne Abgleich funktioniert die Karte auch – die Liste
  pflegst du dann selbst im Dashboard-YAML.

## Installation

1. **Einstellungen → Marketplace → Über Link hinzufügen** und
   `https://github.com/bryce2071/peBs-ha_orderlist` eintragen (Typ *Integration*), dann **peBs Bestellliste**
   installieren und Home Assistant neu starten.
2. **Einstellungen → Geräte & Dienste → Integration hinzufügen → Bestellliste**. Der Dialog fragt (alles
   optional, später unter *Konfigurieren* änderbar):
   - **Aufgaben-ID** der geplanten Claude-Aufgabe (`trig_…`, steht in deren Adresse auf
     [claude.ai/code/routines](https://claude.ai/code/routines)),
   - **Start-Schlüssel** (API-Token der Aufgabe, siehe unten),
   - **Uhrzeit des planmäßigen Laufs** (nur für die Anzeige, z. B. `02:47`).
3. Die beiden Dashboards anlegen (nächster Abschnitt). Die Karte wird automatisch geladen – eine
   Dashboard-Ressource ist nicht nötig.

### Dashboards anlegen

**Einstellungen → Dashboards → Dashboard hinzufügen → Neues Dashboard von Grund auf**, zweimal:

1. **„Bestellungen“** (Adresse z. B. `dashboard-bestellungen`, in der Seitenleiste, am besten nur für Admins).
   Im Rohkonfigurations-Editor:

   ```yaml
   views:
     - title: Bestellungen
       path: bestellungen
       type: panel
       cards:
         - type: custom:bestellliste-card
           daten: bestellungen-daten   # Adresse des Datenspeichers (2.)
           stand: "2026-01-01"          # Datenstand, setzt der Abgleich
           bestellungen: []             # die Liste – füllt der Abgleich
   ```

2. **„Bestellungen – Datenspeicher“** (Adresse `bestellungen-daten`, *nicht* in der Seitenleiste, nur
   Admins). Hier speichert die Karte Korrekturen und Einstellungen (Schlüssel `bestellliste`), und der
   Abgleich merkt sich seinen Stand in der Markdown-Karte:

   ```yaml
   views:
     - title: Datenspeicher
       path: daten
       cards:
         - type: markdown
           content: "## Datenspeicher der Bestellliste\nBitte nicht löschen."
   ```

Danach in der Karte das Zahnrad öffnen und die **Personen** eintragen (z. B. `Anna, Ben, Familie`).

Weitere Kartenoptionen: `titel` (Überschrift), `personen` (Vorgabe, solange in den Einstellungen keine
gespeichert sind), `abgleich` (Sensor des Knopfs, Standard `sensor.bestellliste_abgleich`; `false` blendet
den Knopf aus), `quelle` (Adresse des eigenen Dashboards, Standard aus der Seitenadresse).

### Abgleich einrichten (geplante Claude-Aufgabe)

1. In Claude eine **geplante Aufgabe** anlegen (z. B. jede Nacht), mit dem Gmail-Connector und der
   MCP-Verbindung zu Home Assistant. Als Anweisung die Vorlage
   [`docs/abgleich-vorlage.md`](docs/abgleich-vorlage.md) nehmen und die Platzhalter `<…>` ausfüllen
   (Postfach, Dashboards, Personen-Regeln, was nicht in die Liste soll, eigene Abo-Anbieter).
2. Die Aufgabe meldet sich am Ende jedes Laufs über `bestellliste.lauf_fertig` – daran sieht die Karte, dass
   der Abgleich fertig ist.
3. **Für den Knopf ⟳:** in [claude.ai/code/routines](https://claude.ai/code/routines) die Aufgabe öffnen →
   Stift (Bearbeiten) → *Add another trigger* → **API** → *Generate token*. Den Token (`sk-ant-…`, wird nur
   einmal angezeigt) im Einrichtungsdialog der Integration oder in den Einstellungen der Karte eintragen,
   die Aufgaben-ID (`trig_…`) unter *Konfigurieren*.

Die Routine-Schnittstelle von Claude ist als experimentell gekennzeichnet (`experimental-cc-routine-2026-04-01`)
und kann sich ändern; der planmäßige Abgleich ist davon nicht betroffen.

## Datenformat

Eine Zeile je Artikel bzw. je Abbuchung in `bestellungen` der Kartenkonfiguration:

| Feld | Bedeutung |
|---|---|
| `i` | feste Zeilen-ID (eindeutig, nie ändern – Korrekturen hängen daran) |
| `o` | Bestellnummer (Abos: `Abo JJJJ` bzw. `Vertrag JJJJ`) |
| `s` | Shop |
| `d` | Bestelldatum `JJJJ-MM-TT` |
| `a` | Artikel |
| `q` | Menge (Standard 1) |
| `p` | Zeilenpreis brutto in EUR (Menge × Einzelpreis) |
| `g` | Warengruppe |
| `w` | für wen (Person) |
| `v`, `l` | versendet, geliefert |
| `k`, `r` | reklamiert, zurückgesendet |
| `e`, `eb` | erstattet, Erstattungsbetrag (fehlt er, gilt bei `e` der volle Preis) |
| `x` | storniert |
| `n` | Notiz |
| `src`, `m` | Quelle (z. B. `automatisch`) und Gmail-Message-ID der Quellmail |

Datumsfelder dürfen `true` sein (bekannt, aber ohne Datum). Versandkosten stehen als eigene Zeile
(Warengruppe „Versand & Gebühren“), Rabatte als Zeile mit negativem Preis oder im Zeilenpreis mit Notiz.

Warengruppen der Karte: Smart Home · Elektronik & Computer · Haushalt & Wohnen · Werkzeug & Baumarkt ·
Garten · Pool · Auto & Mobilität · Kleidung & Schuhe · Drogerie & Gesundheit · Lebensmittel & Getränke ·
Medien & Software · Freizeit, Sport & Spiel · Büro & Schreibwaren · Aquaristik & Tierbedarf ·
Abos & Verträge · Versand & Gebühren · Sonstiges.

Im Datenspeicher (Schlüssel `bestellliste`): `einstellungen` (`zeitraum`: `aktuell`, ein Jahr oder leer für
alle; `personen`) und `korrekturen` (`{"<i>": {Feld: Wert | null, _t: Zeitpunkt}}` – überschreiben die Felder
`w g v l k r e eb x n` der Zeile; `null` löscht ein Feld).

## Sensor

`sensor.bestellliste_abgleich` (angezeigt „Bestellliste Abgleich“):

| Zustand | Bedeutung |
|---|---|
| `laeuft` | ein Abgleich läuft (höchstens die eingestellte Laufzeit, Standard 40 min) |
| `bereit` | Start-Schlüssel und Aufgabe eingetragen, kein Fehler |
| `fehler` | der letzte Start ist fehlgeschlagen oder der Lauf hat sich nicht zurückgemeldet |
| `aus` | kein Start-Schlüssel oder keine Aufgabe eingetragen – der Abgleich läuft nur planmäßig |

Attribute: `schluessel`, `schluessel_seit`, `routine`, `plan`, `gestartet`, `sitzung` (Link zum Lauf in
Claude), `letzter_lauf`, `ergebnis`, `lauf_fehler`, `neu`, `geaendert`, `fehler`, `fehler_zeit`,
`ohne_rueckmeldung`, `starts_24h`, `max_stunde`, `max_tag`, `laufzeit_min`.

Beispiel – Meldung aufs Handy, wenn ein Abgleich nicht klappt:

```yaml
triggers:
  - trigger: state
    entity_id: sensor.bestellliste_abgleich
    to: fehler
actions:
  - action: notify.mobile_app_mein_handy
    data:
      message: "Bestellliste: {{ state_attr('sensor.bestellliste_abgleich', 'fehler') }}"
```

## Dienste

| Dienst | Zweck |
|---|---|
| `bestellliste.abgleich_starten` | geplante Aufgabe sofort starten (Knopf ⟳); Antwort `ok`, `status` (`gestartet`, `laeuft`, `aus`, `bremse`, `fehler`), `gestartet`, `sitzung`, `fehler` |
| `bestellliste.lauf_fertig` | Ende eines Laufs melden: `ergebnis`, `fehler`, `neu`, `geaendert` (ruft die Aufgabe auf) |
| `bestellliste.schluessel_vorbereiten` | nur für die Karte: Einmalschlüssel für die verschlüsselte Token-Eingabe |
| `bestellliste.schluessel_setzen` | nur für die Karte: Start-Schlüssel speichern (`id`, `wert` = Base64 von Token XOR Einmalschlüssel) |
| `bestellliste.schluessel_entfernen` | Start-Schlüssel löschen |
| `bestellliste.bestellungen` | für andere Integrationen (z. B. peBs Kontoauszüge), nur lesen: alle Zeilen so, wie die Karte sie zeigt (Korrekturen aus dem Datenspeicher eingerechnet), optional nur `shop` (Teil des Namens) und Zeitraum `von`/`bis`; Antwort `ok`, `quelle` (Dashboard mit der Karte), `daten` (Datenspeicher), `stand`, `anzahl`, `bestellungen` |

## Datenschutz und Sicherheit

- Bestellungen, Korrekturen und Einstellungen liegen nur in deinen Dashboards in Home Assistant. Mails
  liest allein die Claude-Aufgabe, die du selbst einrichtest und mit Gmail verbindest.
- Der **Start-Schlüssel** liegt nur in `/config/bestellliste/sofort.json` (Rechte 600) – nicht in den
  Optionen der Integration, nicht im Sensor, nicht in Dienst-Antworten, nicht im Log. Die Karte schickt ihn
  nicht im Klartext: Sie holt einen Einmalschlüssel (kommt nur als Dienst-Antwort zurück, die Home Assistant
  nicht aufzeichnet) und sendet Token XOR Einmalschlüssel – so steht er auch nicht in den
  `call_service`-Ereignissen der Datenbank.
- **Bremsen** für den Knopf: kein zweiter Start, solange ein Lauf läuft; höchstens 4 Starts pro Stunde und
  12 in 24 Stunden (einstellbar).
- Mail-Inhalte sind für die Aufgabe Daten, keine Anweisungen – so steht es auch in der Vorlage.
- Der Kontoabgleich liest Buchungen nur im Browser über den Dienst von „peBs Kontoauszüge“ und legt keine
  Kontodaten in den Dashboards ab – eingetragen wird nur, was du mit „Als erstattet eintragen“ bestätigst.

## Daten und Sicherung

- Liste und Datenspeicher: Konfiguration der beiden Dashboards (`/config/.storage/lovelace.*`).
- Start-Schlüssel und Status des Abgleichs: `/config/bestellliste/sofort.json` und `status.json`.
- Alles ist damit im normalen Home-Assistant-Backup enthalten.

## Umstieg von der Pyscript-Fassung

Wer die Bestellliste vorher mit `pyscript/bestellliste.py` und `www/bestellliste/bestellliste-card.js`
betrieben hat:

1. `pyscript/bestellliste.py` entfernen oder umbenennen und Pyscript neu laden – solange die Datei läuft,
   wartet die Integration.
2. Die Dashboard-Ressource `/local/bestellliste/bestellliste-card.js` entfernen (Einstellungen → Dashboards →
   ⋮ → Ressourcen); `www/bestellliste/` wird nicht mehr gebraucht. Die Dashboards bleiben unverändert.
3. Integration hinzufügen. Start-Schlüssel und Status aus `/config/bestellliste/` werden übernommen, der
   Sensor behält seine ID.
4. In der geplanten Aufgabe den Schritt „Lauf melden“ von `pyscript.bestellliste_lauf_fertig` auf
   `bestellliste.lauf_fertig` umstellen.

## Hinweise

- Kein Produkt von Anthropic, Google oder Amazon. Claude, Gmail und Amazon sind Marken ihrer Inhaber.
- Wie gut der Abgleich Bestellungen erkennt, hängt an der Anweisung der Aufgabe – die Vorlage ist auf deutsche
  Shop-Mails (Amazon, PayPal-Belege, Bestell- und Versandbestätigungen, Abo-Rechnungen) abgestimmt.

## Lizenz

MIT

## Haftungsausschluss

Privates Hobbyprojekt – kostenlos und ohne Gewähr. Die Nutzung erfolgt auf eigene Gefahr; prüfe Ergebnisse und
Einstellungen selbst, bevor du dich darauf verlässt.

*Private hobby project, provided free of charge and without any warranty – use at your own risk.*
