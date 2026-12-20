"""Kern der Bestellliste: Start-Schlüssel, Status des Gmail-Abgleichs, Knopf „Aktualisieren“, Dienste.

- Die Liste selbst (Zeilen je Artikel) steht in der Kartenkonfiguration eines Dashboards; die füllt die
  geplante Claude-Aufgabe („Abgleich“) aus dem Postfach. Diese Integration kümmert sich um alles drumherum.
- Der Knopf ⟳ in der Karte startet die geplante Aufgabe sofort über die Routine-Schnittstelle von Claude
  (POST https://api.anthropic.com/v1/claude_code/routines/<id>/fire). Dafür braucht es den API-Token der
  Aufgabe; den erzeugt nur der Nutzer in claude.ai/code/routines.
- Token: nur im Speicher und in <config>/bestellliste/sofort.json (Rechte 600) – nie in Dienst-Antworten,
  im Sensor, in den Optionen des Eintrags oder im Log. Die Karte schickt ihn nicht im Klartext: Sie holt mit
  ``schluessel_vorbereiten`` einen Einmalschlüssel (kommt nur als Dienst-Antwort zurück, die Home Assistant
  nicht aufzeichnet) und sendet Token XOR Einmalschlüssel. So steht der Token auch nicht in den
  call_service-Ereignissen der Datenbank.
- Am Ende jedes Laufs (planmäßig oder sofort) meldet sich die Aufgabe über ``lauf_fertig`` zurück.
- Bremsen: kein zweiter Start, solange ein Lauf läuft (gilt höchstens ``laufzeit_min`` Minuten),
  höchstens ``max_stunde`` Starts pro Stunde und ``max_tag`` in 24 Stunden.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timedelta
import json
import logging
import time
from typing import Any

import aiohttp

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.util import dt as dt_util

from . import logik, speicher
from .const import (
    ANTHROPIC_VERSION,
    OPT_LAUFZEIT,
    OPT_MAX_STUNDE,
    OPT_MAX_TAG,
    OPT_PLAN,
    OPT_ROUTINE,
    ORDNER,
    ROUTINE_BETA,
    ROUTINE_URL,
    SCHLUESSEL_BYTES,
    SCHLUESSEL_S,
    SIGNAL_AKTUALISIERT,
    STANDARD_LAUFZEIT,
    STANDARD_MAX_STUNDE,
    STANDARD_MAX_TAG,
    START_TEXT,
    STATUS_DATEI,
    TAKT_MIN,
    TOKEN_DATEI,
    VERBUND_KARTE,
    VERBUND_NAME,
    VERSION,
)

_LOGGER = logging.getLogger(__name__)

TEXT_KEIN_TOKEN = "Noch kein Start-Schlüssel eingetragen (Einstellungen der Liste)."
TEXT_KEINE_AUFGABE = (
    "Noch keine geplante Aufgabe eingetragen (Einstellungen → Geräte & Dienste → Bestellliste → Konfigurieren)."
)
TEXT_ABGELAUFEN = "Die Eingabe ist abgelaufen – bitte noch einmal speichern."
TEXT_TOKEN_FALSCH = (
    "Der Schlüssel sieht nicht richtig aus – er beginnt mit „sk-ant-“ und wird in claude.ai nur einmal angezeigt."
)


def _zahl(wert: Any, standard: int, kleinste: int, groesste: int) -> int:
    try:
        zahl = int(wert)
    except (TypeError, ValueError):
        return standard
    return min(max(zahl, kleinste), groesste)


def token_pfad(hass: HomeAssistant) -> str:
    return hass.config.path(ORDNER, TOKEN_DATEI)


async def async_token_schreiben(hass: HomeAssistant, token: str | None) -> str:
    """Token speichern (Rechte 600) oder mit ``None`` löschen. Liefert den Zeitpunkt des Speicherns."""
    gesetzt = logik.iso(dt_util.now()) if token else ""
    daten = {"token": token, "gesetzt": gesetzt} if token else None
    await hass.async_add_executor_job(speicher.json_schreiben, token_pfad(hass), daten, True)
    return gesetzt


class BestelllisteKern:
    """Hält Token und Status, startet die geplante Aufgabe und bedient die Dienste."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self._token = ""
        self._token_seit = ""
        self._status: dict[str, Any] = {}
        self._startet = False
        # offene Einmalschlüssel: Kennung -> {"schluessel": Base64, "bis": Unix-Zeit}
        self._schluessel: dict[str, dict[str, Any]] = {}
        self._abmelden: list[Callable[[], None]] = []
        self._nachlauf: Callable[[], None] | None = None
        self.anzeige: dict[str, Any] = {"wert": "aus", "attribute": {}}

    # ------------------------------------------------------------ Optionen

    @property
    def routine_id(self) -> str:
        return logik.routine_id_sauber(self.entry.options.get(OPT_ROUTINE)) or ""

    @property
    def plan(self) -> str:
        return logik.plan_sauber(self.entry.options.get(OPT_PLAN))

    @property
    def max_stunde(self) -> int:
        return _zahl(self.entry.options.get(OPT_MAX_STUNDE), STANDARD_MAX_STUNDE, 1, 30)

    @property
    def max_tag(self) -> int:
        return _zahl(self.entry.options.get(OPT_MAX_TAG), STANDARD_MAX_TAG, 1, 200)

    @property
    def laufzeit(self) -> int:
        return _zahl(self.entry.options.get(OPT_LAUFZEIT), STANDARD_LAUFZEIT, 5, 240)

    # ------------------------------------------------------------ Start und Ende

    def _pfad(self, name: str) -> str:
        return self.hass.config.path(ORDNER, name)

    async def async_start(self) -> None:
        """Token und Status laden (gleiche Dateien wie die Pyscript-Fassung), Takt starten."""
        token_daten = await self.hass.async_add_executor_job(speicher.json_lesen, self._pfad(TOKEN_DATEI))
        self._token = logik.token_sauber(token_daten.get("token")) or ""
        self._token_seit = str(token_daten.get("gesetzt") or "") if self._token else ""
        self._status = await self.hass.async_add_executor_job(speicher.json_lesen, self._pfad(STATUS_DATEI))
        self._neu_berechnen(senden=False)
        self._abmelden.append(
            async_track_time_interval(self.hass, self._takt, timedelta(minutes=TAKT_MIN))
        )
        self._nachlauf_planen()

    @callback
    def async_stop(self) -> None:
        while self._abmelden:
            self._abmelden.pop()()
        if self._nachlauf is not None:
            self._nachlauf()
            self._nachlauf = None

    # ------------------------------------------------------------ Anzeige

    @callback
    def _neu_berechnen(self, senden: bool = True) -> None:
        wert, attribute = logik.sensor_daten(
            token_da=bool(self._token),
            token_seit=self._token_seit,
            routine_da=bool(self.routine_id),
            status=self._status,
            jetzt=dt_util.now(),
            laufzeit_min=self.laufzeit,
            max_stunde=self.max_stunde,
            max_tag=self.max_tag,
            plan=self.plan,
        )
        self.anzeige = {"wert": wert, "attribute": attribute}
        if senden:
            async_dispatcher_send(self.hass, SIGNAL_AKTUALISIERT)

    @callback
    def _takt(self, _jetzt: datetime | None = None) -> None:
        self._neu_berechnen()

    @callback
    def _nachlauf_planen(self) -> None:
        """Sensor genau dann neu bewerten, wenn ein gestarteter Lauf als „ohne Rückmeldung“ gilt."""
        if self._nachlauf is not None:
            self._nachlauf()
            self._nachlauf = None
        gestartet = logik.parse(self._status.get("gestartet"), dt_util.get_default_time_zone())
        if gestartet is None:
            return
        rest = (gestartet + timedelta(minutes=self.laufzeit, seconds=2) - dt_util.now()).total_seconds()
        if rest > 0:
            self._nachlauf = async_call_later(self.hass, rest, self._nachlauf_faellig)

    @callback
    def _nachlauf_faellig(self, _jetzt: datetime) -> None:
        self._nachlauf = None
        self._neu_berechnen()

    async def _status_speichern(self) -> None:
        await self.hass.async_add_executor_job(
            speicher.json_schreiben, self._pfad(STATUS_DATEI), dict(self._status), False
        )

    # ------------------------------------------------------------ Dienste

    async def async_dienst(self, name: str, daten: dict[str, Any]) -> dict[str, Any]:
        if name == "abgleich_starten":
            return await self._abgleich_starten()
        if name == "lauf_fertig":
            return await self._lauf_fertig(daten)
        if name == "schluessel_vorbereiten":
            return self._schluessel_vorbereiten()
        if name == "schluessel_setzen":
            return await self._schluessel_setzen(daten)
        if name == "schluessel_entfernen":
            return await self._schluessel_entfernen()
        if name == "bestellungen":
            return await self._bestellungen(daten)
        if name == "verbund_suchen":
            return await self._verbund_suchen(daten)
        raise ServiceValidationError(f"Unbekannter Dienst: {name}")

    # ------------------------------------------------------------ Zeilen für andere Integrationen

    async def _liste_finden(self) -> tuple[str | None, dict[str, Any], dict[str, Any], str | None] | None:
        """Dashboard mit der Karte (die mit den meisten Zeilen) und die Korrekturen aus ihrem Datenspeicher."""
        lovelace = self.hass.data.get("lovelace")
        dashboards = getattr(lovelace, "dashboards", None)
        if dashboards is None and isinstance(lovelace, dict):
            dashboards = lovelace.get("dashboards")
        if not dashboards:
            return None
        beste: tuple[str | None, dict[str, Any], int] | None = None
        for url, dashboard in list(dashboards.items()):
            try:
                konfig = await dashboard.async_load(False)
            except Exception:  # noqa: BLE001 – leere oder fehlerhafte Dashboards überspringen
                continue
            for karte in logik.karten_finden(konfig):
                anzahl = len(karte.get("bestellungen") or [])
                if beste is None or anzahl > beste[2]:
                    beste = (url, karte, anzahl)
        if beste is None:
            return None
        url, karte, _ = beste
        daten_url = karte.get("daten") or None
        korrekturen: dict[str, Any] = {}
        if daten_url and daten_url in dashboards:
            try:
                speicher_konfig = await dashboards[daten_url].async_load(False)
            except Exception:  # noqa: BLE001
                speicher_konfig = {}
            ablage = (speicher_konfig or {}).get("bestellliste") or {}
            if isinstance(ablage.get("korrekturen"), dict):
                korrekturen = ablage["korrekturen"]
        return url, karte, korrekturen, daten_url

    async def _bestellungen(self, daten: dict[str, Any]) -> dict[str, Any]:
        """Alle Zeilen der Liste so, wie die Karte sie zeigt (mit Korrekturen) – optional nur ein Shop bzw. ein
        Zeitraum. Liest nur; die Antwort enthält keine Mails und keinen Start-Schlüssel."""
        gefunden = await self._liste_finden()
        if gefunden is None:
            return {"ok": False, "fehler": "Keine Karte custom:bestellliste-card mit Bestellungen gefunden.",
                    "bestellungen": []}
        url, karte, korrekturen, daten_url = gefunden
        zeilen = logik.zeilen_wirksam(karte.get("bestellungen"), korrekturen)
        zeilen = logik.zeilen_filtern(zeilen, daten.get("shop"), daten.get("von"), daten.get("bis"))
        return {"ok": True, "quelle": url, "daten": daten_url, "stand": logik.txt(karte.get("stand"), 30),
                "anzahl": len(zeilen), "bestellungen": zeilen}

    async def _verbund_suchen(self, daten: dict[str, Any]) -> dict[str, Any]:
        """peBs-Verbund (ab 1.14.0): Bestellungen zu Bezügen anderer Integrationen (bestellnr:…) für die Zentrale im
        peBs Assistenten – liest nur."""
        gefunden = await self._liste_finden()
        if gefunden is None:
            return {"ok": True, "name": VERBUND_NAME, "karte": VERBUND_KARTE, "treffer": []}
        _url, karte, korrekturen, _daten_url = gefunden
        zeilen = logik.zeilen_wirksam(karte.get("bestellungen"), korrekturen)
        return {"ok": True, "name": VERBUND_NAME, "karte": VERBUND_KARTE,
                "treffer": logik.verbund_suchen(zeilen, daten.get("bezuege"), VERBUND_KARTE)}

    async def _abgleich_starten(self) -> dict[str, Any]:
        if not self._token:
            return {"ok": False, "status": "aus", "fehler": TEXT_KEIN_TOKEN}
        if not self.routine_id:
            return {"ok": False, "status": "aus", "fehler": TEXT_KEINE_AUFGABE}
        if self._startet or logik.laeuft(self._status, dt_util.now(), self.laufzeit):
            return {
                "ok": False,
                "status": "laeuft",
                "gestartet": self._status.get("gestartet") or "",
                "sitzung": self._status.get("sitzung") or "",
            }
        self._startet = True
        try:
            return await self._starten()
        finally:
            self._startet = False

    async def _starten(self) -> dict[str, Any]:
        jetzt = dt_util.now()
        starts = logik.starts_seit(self._status.get("starts"), jetzt, 86400)
        grund = logik.bremse(starts, jetzt, self.max_stunde, self.max_tag, self.plan)
        if grund:
            return {"ok": False, "status": "bremse", "fehler": grund}
        antwort = await self._routine_feuern()
        zeit = logik.iso(dt_util.now())
        if antwort.get("ok"):
            starts.append(zeit)
            self._status.update(
                gestartet=zeit,
                sitzung=logik.sitzung_sauber(antwort.get("session_url")),
                fehler="",
                fehler_zeit="",
                starts=starts,
            )
            await self._status_speichern()
            self._neu_berechnen()
            self._nachlauf_planen()
            _LOGGER.info("Bestellliste: Abgleich gestartet")
            return {"ok": True, "status": "gestartet", "gestartet": zeit, "sitzung": self._status["sitzung"]}
        fehler = logik.fehlertext(antwort)
        self._status.update(fehler=fehler, fehler_zeit=zeit, starts=starts)
        await self._status_speichern()
        self._neu_berechnen()
        _LOGGER.warning("Bestellliste: Abgleich nicht gestartet (HTTP %s)", antwort.get("status"))
        return {"ok": False, "status": "fehler", "fehler": fehler}

    async def _routine_feuern(self) -> dict[str, Any]:
        """Startet die geplante Claude-Aufgabe (POST …/fire). Antwort ohne Token."""
        sitzung = async_get_clientsession(self.hass)
        kopf = {
            "Authorization": f"Bearer {self._token}",
            "anthropic-version": ANTHROPIC_VERSION,
            "anthropic-beta": ROUTINE_BETA,
            "Content-Type": "application/json",
            "User-Agent": f"HomeAssistant-Bestellliste/{VERSION}",
        }
        try:
            async with sitzung.post(
                ROUTINE_URL.format(id=self.routine_id),
                data=json.dumps({"text": START_TEXT}).encode("utf-8"),
                headers=kopf,
                timeout=aiohttp.ClientTimeout(total=30),
            ) as antwort:
                roh = await antwort.text(errors="replace")
                status = int(antwort.status or 0)
        except TimeoutError:
            return {"ok": False, "status": 0, "meldung": "keine Antwort innerhalb von 30 Sekunden"}
        except aiohttp.ClientError as err:
            text = str(err).strip()
            return {"ok": False, "status": 0, "meldung": (f"{type(err).__name__}: {text}" if text else type(err).__name__)[:200]}
        try:
            daten = json.loads(roh or "{}")
        except ValueError:
            daten = {}
        if not isinstance(daten, dict):
            daten = {}
        if status >= 400 or status == 0:
            fehler = daten.get("error")
            meldung = str(fehler.get("message") or "")[:200] if isinstance(fehler, dict) else ""
            return {"ok": False, "status": status, "meldung": meldung}
        return {
            "ok": True,
            "status": status,
            "session_id": str(daten.get("claude_code_session_id") or "")[:120],
            "session_url": str(daten.get("claude_code_session_url") or "")[:300],
        }

    async def _lauf_fertig(self, daten: dict[str, Any]) -> dict[str, Any]:
        self._status.update(
            letzter_lauf=logik.iso(dt_util.now()),
            ergebnis=logik.txt(daten.get("ergebnis"), 200),
            lauf_fehler=logik.txt(daten.get("fehler"), 300),
            neu=logik.anzahl(daten.get("neu")),
            geaendert=logik.anzahl(daten.get("geaendert")),
            fehler="",
            fehler_zeit="",
        )
        await self._status_speichern()
        self._neu_berechnen()
        return {"ok": True, "letzter_lauf": self._status["letzter_lauf"]}

    def _schluessel_vorbereiten(self) -> dict[str, Any]:
        jetzt = time.time()
        for kennung in [k for k, v in self._schluessel.items() if v["bis"] < jetzt]:
            self._schluessel.pop(kennung, None)
        if len(self._schluessel) > 20:
            self._schluessel.clear()
        kennung, block = logik.neuer_schluessel(SCHLUESSEL_BYTES)
        self._schluessel[kennung] = {"schluessel": block, "bis": jetzt + SCHLUESSEL_S}
        return {"id": kennung, "schluessel": block, "gueltig_s": SCHLUESSEL_S}

    async def _schluessel_setzen(self, daten: dict[str, Any]) -> dict[str, Any]:
        eintrag = self._schluessel.pop(str(daten.get("id") or ""), None)
        if eintrag is None or eintrag["bis"] < time.time():
            return {"ok": False, "fehler": TEXT_ABGELAUFEN}
        token = logik.token_sauber(logik.entschluesseln(daten.get("wert"), eintrag["schluessel"]))
        if not token:
            return {"ok": False, "fehler": TEXT_TOKEN_FALSCH}
        await self.async_token_setzen(token)
        _LOGGER.info("Bestellliste: Start-Schlüssel gespeichert")
        return {"ok": True, "gesetzt": self._token_seit}

    async def _schluessel_entfernen(self) -> dict[str, Any]:
        await self.async_token_setzen(None)
        _LOGGER.info("Bestellliste: Start-Schlüssel entfernt")
        return {"ok": True}

    async def async_token_setzen(self, token: str | None) -> None:
        """Token speichern bzw. mit ``None`` entfernen und den Sensor neu bewerten."""
        self._token_seit = await async_token_schreiben(self.hass, token)
        self._token = token or ""
        self._status.update(fehler="", fehler_zeit="")
        await self._status_speichern()
        self._neu_berechnen()
