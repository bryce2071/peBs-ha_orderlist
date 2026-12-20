"""Konstanten der Integration Bestellliste."""

from __future__ import annotations

DOMAIN = "bestellliste"
NAME = "Bestellliste"
GERAET = "Bestellliste"
VERSION = "1.15.0"

# Daten: <config>/bestellliste/ (wie in der früheren Pyscript-Fassung)
ORDNER = "bestellliste"
TOKEN_DATEI = "sofort.json"  # API-Token der geplanten Aufgabe, Rechte 600
STATUS_DATEI = "status.json"  # Status ohne Token

# Anzeige
SENSOR_ABGLEICH = "sensor.bestellliste_abgleich"
SIGNAL_AKTUALISIERT = f"{DOMAIN}_aktualisiert"

# Karte (wird auf allen Dashboards automatisch geladen)
STATIC_URL = "/bestellliste_dateien"
KARTE_DATEI = "bestellliste-card.js"
KARTE_URL = f"{STATIC_URL}/{KARTE_DATEI}?v={VERSION}"

# Routine-Schnittstelle von Claude (geplante Aufgabe sofort starten)
ROUTINE_URL = "https://api.anthropic.com/v1/claude_code/routines/{id}/fire"
ROUTINE_BETA = "experimental-cc-routine-2026-04-01"
ANTHROPIC_VERSION = "2023-06-01"
ROUTINEN_SEITE = "https://claude.ai/code/routines"
START_TEXT = "bestellliste-sofort: gestartet über den Knopf „Aktualisieren“ in Home Assistant"

# Optionen (Einrichtungsdialog und „Konfigurieren“)
OPT_ROUTINE = "routine_id"
OPT_PLAN = "plan"
OPT_MAX_STUNDE = "max_stunde"
OPT_MAX_TAG = "max_tag"
OPT_LAUFZEIT = "laufzeit_min"

STANDARD_MAX_STUNDE = 4  # eigene Bremse (die Schnittstelle erlaubt 30 Starts pro Stunde und Aufgabe)
STANDARD_MAX_TAG = 12
STANDARD_LAUFZEIT = 40  # so lange gilt ein gestarteter Lauf als „läuft“, wenn er sich nicht zurückmeldet

# Felder nur im Dialog – der Token landet nie in den Optionen des Eintrags
FELD_TOKEN = "token"
FELD_TOKEN_ENTFERNEN = "token_entfernen"

# Einmalschlüssel für die Token-Eingabe in der Karte: 5 Minuten gültig, einmal verwendbar
SCHLUESSEL_S = 300
SCHLUESSEL_BYTES = 512

# Dienste
DIENSTE = (
    "abgleich_starten",
    "lauf_fertig",
    "schluessel_vorbereiten",
    "schluessel_setzen",
    "schluessel_entfernen",
    "bestellungen",
    "verbund_suchen",
)
# peBs-Verbund (ab 1.14.0): Zentrale im peBs Assistenten (docs/verbund.md im Repo peBs-Assistent) – Bestellungen zu
# Bezügen anderer Integrationen (bestellnr:…), z. B. unter einem Hinweis in peBs Kontoauszüge
VERBUND_NAME = "peBs Bestellliste"
VERBUND_KARTE = "custom:bestellliste-card"
# bestellungen: Zeilen der Liste (mit Korrekturen) für andere Integrationen, z. B. peBs Kontoauszüge (Kategorie von
# Amazon-Abbuchungen aus der Warengruppe) – nur lesen
NUR_ANTWORT = ("schluessel_vorbereiten", "bestellungen", "verbund_suchen")

# Frühere Pyscript-Fassung (pyscript/bestellliste.py): solange sie läuft, wartet die Integration
PYSCRIPT_DIENST = ("pyscript", "bestellliste_abgleich_starten")

# Takt, in dem der Sensor neu bewertet wird (läuft → ohne Rückmeldung)
TAKT_MIN = 5
