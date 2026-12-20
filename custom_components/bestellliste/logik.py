"""Reine Logik der Bestellliste (ohne Home Assistant, 1:1 aus der früheren Pyscript-Fassung).

- Token der Routine-Schnittstelle prüfen und aus der verschlüsselten Eingabe der Karte gewinnen
  (Base64 von Token XOR Einmalschlüssel).
- Bremsen: kein zweiter Start, solange ein Lauf läuft; höchstens n Starts pro Stunde und pro Tag.
- Zustand und Attribute des Sensors ``sensor.bestellliste_abgleich`` berechnen.
"""

from __future__ import annotations

import base64
import datetime as dt
import re
import secrets
from typing import Any

_STEUERZEICHEN = re.compile(r"[\x00-\x1f\x7f]")
_TOKEN = re.compile(r"^sk-ant-[A-Za-z0-9_\-]{20,400}$")
_SITZUNG = re.compile(r"^https://claude\.ai/[A-Za-z0-9_\-./?=&%#:]{1,280}$")
_ROUTINE = re.compile(r"(trig_[A-Za-z0-9]{6,64})")
_ROUTINE_GANZ = re.compile(r"^trig_[A-Za-z0-9]{6,64}$")
_UHRZEIT = re.compile(r"^([01]?\d|2[0-3])[:.]([0-5]\d)$")


# ---------------------------------------------------------------- Zeit und Text

def parse(wert: Any, tz: dt.tzinfo | None = None) -> dt.datetime | None:
    """ISO-Zeitpunkt lesen; ohne Zeitzone gilt ``tz`` (sonst die des Systems). Ungültig → None."""
    try:
        zeit = dt.datetime.fromisoformat(str(wert))
    except (TypeError, ValueError):
        return None
    if zeit.tzinfo is None:
        return zeit.replace(tzinfo=tz) if tz is not None else zeit.astimezone()
    return zeit


def iso(zeit: dt.datetime) -> str:
    return zeit.isoformat(timespec="seconds")


def txt(wert: Any, laenge: int = 200) -> str:
    """Einzeiliger, gekürzter Text ohne Steuerzeichen (für Ergebnis und Fehler eines Laufs)."""
    if wert is None or isinstance(wert, (dict, list)):
        return ""
    return " ".join(_STEUERZEICHEN.sub(" ", str(wert)).split())[:laenge]


def anzahl(wert: Any) -> int | None:
    """Ganze Zahl 0 … 100 000 oder None."""
    if wert is None or wert == "" or isinstance(wert, bool):
        return None
    try:
        zahl = int(float(wert))
    except (TypeError, ValueError, OverflowError):
        return None
    return zahl if 0 <= zahl <= 100000 else None


def uhrzeit(wert: Any, tz: dt.tzinfo | None = None) -> str:
    zeit = parse(wert, tz)
    if zeit is None:
        return ""
    if tz is not None:
        zeit = zeit.astimezone(tz)
    return zeit.strftime("%H:%M")


# ---------------------------------------------------------------- Eingaben prüfen

def token_sauber(wert: Any) -> str | None:
    """Gültig aussehender Token der Routine-Schnittstelle (sk-ant-…) oder None."""
    text = str(wert or "").strip()
    return text if _TOKEN.match(text) else None


def sitzung_sauber(wert: Any) -> str:
    text = str(wert or "").strip()
    return text if _SITZUNG.match(text) else ""


def routine_id_sauber(wert: Any) -> str | None:
    """ID der geplanten Aufgabe (trig_…) – auch aus einer kopierten Adresse. Leer → "", ungültig → None."""
    text = str(wert or "").strip()
    if not text:
        return ""
    if _ROUTINE_GANZ.match(text):
        return text
    if "/" in text:
        treffer = _ROUTINE.search(text)
        if treffer:
            return treffer.group(1)
    return None


def plan_sauber(wert: Any) -> str:
    """Uhrzeit bzw. kurzer Text des planmäßigen Laufs (nur zur Anzeige), z. B. „02:47“."""
    text = txt(wert, 40)
    treffer = _UHRZEIT.match(text)
    if treffer:
        return f"{int(treffer.group(1)):02d}:{treffer.group(2)}"
    return text


def plan_hinweis(plan: str) -> str:
    """„ um 02:47“ bzw. „ (jede Nacht)“ – für Sätze wie „… kommt planmäßig<hinweis>.“"""
    if not plan:
        return ""
    return f" um {plan}" if _UHRZEIT.match(plan) else f" ({plan})"


# ---------------------------------------------------------------- Einmalschlüssel

def neuer_schluessel(anzahl_bytes: int) -> tuple[str, str]:
    """(Kennung, Base64-Schlüssel) für die verschlüsselte Token-Eingabe der Karte."""
    return secrets.token_hex(12), base64.b64encode(secrets.token_bytes(anzahl_bytes)).decode("ascii")


def entschluesseln(wert: Any, schluessel: Any) -> str:
    """Token aus Base64(Token XOR Einmalschlüssel); "" bei allem, was nicht passt."""
    try:
        geheim = base64.b64decode(str(wert or ""), validate=True)
        block = base64.b64decode(str(schluessel or ""), validate=True)
    except (ValueError, TypeError):
        return ""
    if not geheim or len(geheim) > len(block):
        return ""
    try:
        return bytes(a ^ b for a, b in zip(geheim, block)).decode("ascii")
    except UnicodeDecodeError:
        return ""


# ---------------------------------------------------------------- Läufe und Bremsen

def laeuft(status: dict[str, Any], jetzt: dt.datetime, laufzeit_min: int) -> bool:
    """True, solange ein gestarteter Lauf höchstens ``laufzeit_min`` alt ist und sich noch nicht gemeldet hat."""
    gestartet = parse(status.get("gestartet"), jetzt.tzinfo)
    if gestartet is None or (jetzt - gestartet).total_seconds() > laufzeit_min * 60:
        return False
    fertig = parse(status.get("letzter_lauf"), jetzt.tzinfo)
    return fertig is None or fertig < gestartet


def ohne_rueckmeldung(status: dict[str, Any], jetzt: dt.datetime, laufzeit_min: int) -> bool:
    """True, wenn der zuletzt gestartete Lauf nach ``laufzeit_min`` noch nicht fertig gemeldet wurde."""
    gestartet = parse(status.get("gestartet"), jetzt.tzinfo)
    if gestartet is None or (jetzt - gestartet).total_seconds() <= laufzeit_min * 60:
        return False
    fertig = parse(status.get("letzter_lauf"), jetzt.tzinfo)
    return fertig is None or fertig < gestartet


def starts_seit(starts: Any, jetzt: dt.datetime, sekunden: float) -> list[str]:
    """Die Startzeitpunkte der letzten ``sekunden`` (unlesbare fallen weg)."""
    grenze = jetzt - dt.timedelta(seconds=sekunden)
    aus: list[str] = []
    for start in starts if isinstance(starts, list) else []:
        zeit = parse(start, jetzt.tzinfo)
        if zeit is not None and zeit > grenze:
            aus.append(str(start))
    return aus


def bremse(starts_24h: list[str], jetzt: dt.datetime, max_stunde: int, max_tag: int, plan: str) -> str:
    """Fehlertext, wenn schon zu viele Starts waren – sonst ""."""
    if len(starts_seit(starts_24h, jetzt, 3600)) >= max_stunde:
        return f"Schon {max_stunde} Abgleiche in der letzten Stunde – bitte später noch einmal."
    if len(starts_24h) >= max_tag:
        return f"Schon {max_tag} Abgleiche in 24 Stunden – der nächste kommt planmäßig{plan_hinweis(plan)}."
    return ""


def fehlertext(antwort: dict[str, Any]) -> str:
    """Verständlicher Text zu einer fehlgeschlagenen Antwort der Routine-Schnittstelle."""
    status = antwort.get("status") or 0
    meldung = txt(antwort.get("meldung"), 160)
    if status == 401:
        return (
            "Der Start-Schlüssel wurde abgelehnt (ungültig oder inzwischen neu erzeugt) – bitte in den "
            "Einstellungen der Liste neu eintragen."
        )
    if status == 403:
        return "Kein Zugriff auf die geplante Aufgabe (Abo oder „Claude Code im Web“ prüfen)."
    if status == 404:
        return "Die geplante Aufgabe wurde nicht gefunden – stimmt die Aufgaben-ID (Integration → Konfigurieren)?"
    if status == 429:
        return "Zu viele Starts in kurzer Zeit – bitte später noch einmal."
    if status == 400:
        return "Start abgelehnt" + (f" ({meldung})" if meldung else "") + " – ist die geplante Aufgabe pausiert?"
    if status >= 500:
        return f"Claude ist gerade nicht erreichbar (HTTP {status}) – bitte später noch einmal."
    return "Start fehlgeschlagen" + (f": {meldung}" if meldung else "") + "."


# ---------------------------------------------------------------- Sensor

def sensor_daten(
    *,
    token_da: bool,
    token_seit: str,
    routine_da: bool,
    status: dict[str, Any],
    jetzt: dt.datetime,
    laufzeit_min: int,
    max_stunde: int,
    max_tag: int,
    plan: str,
) -> tuple[str, dict[str, Any]]:
    """Zustand (laeuft | bereit | fehler | aus) und Attribute von ``sensor.bestellliste_abgleich``."""
    lauf = laeuft(status, jetzt, laufzeit_min)
    ohne = ohne_rueckmeldung(status, jetzt, laufzeit_min)
    fehler = status.get("fehler") or ""
    if not fehler and ohne:
        fehler = (
            f"Der Abgleich von {uhrzeit(status.get('gestartet'), jetzt.tzinfo)} Uhr hat sich nicht "
            "zurückgemeldet – Ergebnis in Claude ansehen."
        )
    if lauf:
        wert = "laeuft"
    elif not token_da or not routine_da:
        wert = "aus"
    elif fehler:
        wert = "fehler"
    else:
        wert = "bereit"
    attribute = {
        "schluessel": bool(token_da),
        "schluessel_seit": token_seit if token_da else "",
        "routine": bool(routine_da),
        "plan": plan,
        "gestartet": status.get("gestartet") or "",
        "sitzung": status.get("sitzung") or "",
        "letzter_lauf": status.get("letzter_lauf") or "",
        "ergebnis": status.get("ergebnis") or "",
        "lauf_fehler": status.get("lauf_fehler") or "",
        "neu": status.get("neu"),
        "geaendert": status.get("geaendert"),
        "fehler": fehler,
        "fehler_zeit": status.get("fehler_zeit") or "",
        "ohne_rueckmeldung": ohne and not lauf,
        "starts_24h": len(starts_seit(status.get("starts"), jetzt, 86400)),
        "max_stunde": max_stunde,
        "max_tag": max_tag,
        "laufzeit_min": laufzeit_min,
    }
    return wert, attribute


# ---------------------------------------------------------------- Zeilen für andere Integrationen

KARTE_TYP = "custom:bestellliste-card"
# Felder einer Zeile wie in der Karte (i Zeilen-ID, s Shop, o Bestellnummer, d Datum, a Artikel, q Menge, p Preis,
# g Warengruppe, w Person, v/l/k/r/e/x Datumsangaben zum Status, eb Erstattungsbetrag, n Notiz, src Quelle)
FELDER = ("i", "s", "o", "d", "a", "q", "p", "g", "w", "v", "l", "k", "r", "e", "eb", "x", "n", "src")
KORRIGIERBAR = ("w", "g", "v", "l", "k", "r", "e", "eb", "x", "n")  # wie EDITABLE in der Karte


def karten_finden(konfig: Any) -> list[dict[str, Any]]:
    """Alle Karten ``custom:bestellliste-card`` mit Zeilen in einer Dashboard-Konfiguration (auch verschachtelt)."""
    aus: list[dict[str, Any]] = []

    def gehe(x: Any, tiefe: int) -> None:
        if tiefe > 20:
            return
        if isinstance(x, dict):
            if x.get("type") == KARTE_TYP and isinstance(x.get("bestellungen"), list):
                aus.append(x)
                return
            for wert in x.values():
                if isinstance(wert, (dict, list)):
                    gehe(wert, tiefe + 1)
        elif isinstance(x, list):
            for wert in x:
                if isinstance(wert, (dict, list)):
                    gehe(wert, tiefe + 1)

    gehe(konfig, 0)
    return aus


def zeilen_wirksam(liste: Any, korrekturen: Any) -> list[dict[str, Any]]:
    """Zeilen so, wie die Karte sie zeigt: Korrekturen aus dem Datenspeicher überschreiben die Felder (None
    löscht ein Feld); nur die bekannten Felder."""
    kor = korrekturen if isinstance(korrekturen, dict) else {}
    aus: list[dict[str, Any]] = []
    for roh in liste if isinstance(liste, list) else []:
        if not isinstance(roh, dict):
            continue
        zeile = {k: roh[k] for k in FELDER if k in roh and roh[k] is not None and roh[k] != ""}
        kennung = roh.get("i")
        fix = kor.get(str(kennung)) if kennung not in (None, "") else None
        if isinstance(fix, dict):
            for k in KORRIGIERBAR:
                if k not in fix:
                    continue
                if fix[k] is None or fix[k] == "":
                    zeile.pop(k, None)
                else:
                    zeile[k] = fix[k]
            zeile["korrigiert"] = True
        aus.append(zeile)
    return aus


def zeilen_filtern(zeilen: list[dict[str, Any]], shop: Any = None, von: Any = None, bis: Any = None
                   ) -> list[dict[str, Any]]:
    """Optional nur Zeilen eines Shops (Teil des Namens, Groß-/Kleinschreibung egal) und eines Zeitraums."""
    teil = txt(shop, 60).lower()
    von_s, bis_s = txt(von, 10), txt(bis, 10)
    aus = []
    for z in zeilen:
        datum = str(z.get("d") or "")[:10]
        if teil and teil not in str(z.get("s") or "").lower():
            continue
        if von_s and datum and datum < von_s:
            continue
        if bis_s and datum and datum > bis_s:
            continue
        aus.append(z)
    return aus



# ---------------------------------------------------------------- peBs-Verbund (ab 1.14.0)

def _nr_norm(t: Any) -> str:
    return re.sub(r"\s+", "", str(t or "")).upper()


def verbund_suchen(zeilen: list[dict[str, Any]], bezuege: Any, karte: str) -> list[dict[str, Any]]:
    """Bestellungen zu Bezügen „bestellnr:<Nummer>“ anderer Integrationen – je Bestellung ein Treffer mit Artikeln,
    Shop, Datum, Summe und Stand (storniert, zurückgesendet, reklamiert, erstattet)."""
    gesucht: dict[str, str] = {}
    for b in bezuege if isinstance(bezuege, list) else []:
        art, _, wert = str(b or "").partition(":")
        if art.strip().lower() == "bestellnr" and len(_nr_norm(wert)) >= 5:
            gesucht[_nr_norm(wert)] = f"bestellnr:{wert.strip()}"
    if not gesucht:
        return []
    je_nr: dict[str, list[dict[str, Any]]] = {}
    for z in zeilen:
        nr = _nr_norm(z.get("o"))
        if nr in gesucht:
            je_nr.setdefault(nr, []).append(z)
    aus = []
    for nr, zs in je_nr.items():
        artikel = [txt(z.get("a"), 80) for z in zs if z.get("a")]
        summe = sum(float(z.get("p") or 0) for z in zs if not z.get("x"))
        stand = sorted({w for z in zs for k, w in (("x", "storniert"), ("r", "zurückgesendet"), ("k", "reklamiert"),
                                                     ("e", "erstattet")) if z.get(k)})
        datum = min((str(z.get("d") or "") for z in zs if z.get("d")), default="")
        teile = [txt(zs[0].get("s"), 40), f"bestellt am {datum[8:10]}.{datum[5:7]}.{datum[:4]}" if len(datum) >= 10 else "",
                 f"{summe:.2f} €".replace(".", ","), ", ".join(stand)]
        aus.append({"art": "bestellung", "id": nr,
                    "titel": f"Bestellung {nr}: {artikel[0] if artikel else ''}"
                             + (f" (+{len(artikel) - 1})" if len(artikel) > 1 else ""),
                    "text": " · ".join(t for t in teile if t) + (("\n" + "; ".join(artikel[1:6])) if len(artikel) > 1 else ""),
                    "datum": datum[:10] or None, "betrag": round(summe, 2), "bezug": gesucht[nr], "stark": True,
                    "link": {"karte": karte, "parameter": {"pebs_suche": nr}}})
    return aus[:25]
