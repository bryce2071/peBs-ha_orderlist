"""Einrichtung und Optionen der Bestellliste."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigEntryState,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.selector import (
    BooleanSelector,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from . import logik, speicher
from .const import (
    DOMAIN,
    FELD_TOKEN,
    FELD_TOKEN_ENTFERNEN,
    NAME,
    OPT_LAUFZEIT,
    OPT_MAX_STUNDE,
    OPT_MAX_TAG,
    OPT_PLAN,
    OPT_ROUTINE,
    PYSCRIPT_DIENST,
    ROUTINEN_SEITE,
    STANDARD_LAUFZEIT,
    STANDARD_MAX_STUNDE,
    STANDARD_MAX_TAG,
)
from .kern import async_token_schreiben, token_pfad

_TEXT = TextSelector()
_GEHEIM = TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD))


def _zahlfeld(kleinste: int, groesste: int, einheit: str) -> NumberSelector:
    return NumberSelector(
        NumberSelectorConfig(
            min=kleinste, max=groesste, step=1, mode=NumberSelectorMode.BOX, unit_of_measurement=einheit
        )
    )


def _pyscript_aktiv(hass: HomeAssistant) -> bool:
    return hass.services.has_service(*PYSCRIPT_DIENST)


def _ganzzahl(wert: Any, standard: int, kleinste: int, groesste: int) -> int:
    try:
        zahl = int(float(wert))
    except (TypeError, ValueError):
        return standard
    return min(max(zahl, kleinste), groesste)


def _pruefen(eingabe: dict[str, Any]) -> tuple[dict[str, Any], str, dict[str, str]]:
    """Optionen ohne Token, den neuen Token ("" = keiner) und Fehler je Feld."""
    fehler: dict[str, str] = {}
    routine = logik.routine_id_sauber(eingabe.get(OPT_ROUTINE))
    if routine is None:
        fehler[OPT_ROUTINE] = "routine_ungueltig"
    token_roh = str(eingabe.get(FELD_TOKEN) or "").strip()
    token = logik.token_sauber(token_roh) or ""
    if token_roh and not token:
        fehler[FELD_TOKEN] = "token_ungueltig"
    optionen = {
        OPT_ROUTINE: routine or "",
        OPT_PLAN: logik.plan_sauber(eingabe.get(OPT_PLAN)),
        OPT_MAX_STUNDE: _ganzzahl(eingabe.get(OPT_MAX_STUNDE), STANDARD_MAX_STUNDE, 1, 30),
        OPT_MAX_TAG: _ganzzahl(eingabe.get(OPT_MAX_TAG), STANDARD_MAX_TAG, 1, 200),
        OPT_LAUFZEIT: _ganzzahl(eingabe.get(OPT_LAUFZEIT), STANDARD_LAUFZEIT, 5, 240),
    }
    return optionen, token, fehler


class BestelllisteConfigFlow(ConfigFlow, domain=DOMAIN):
    """Einrichtung: Aufgaben-ID, optional Start-Schlüssel und Uhrzeit – vorhandene Daten werden übernommen."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        errors: dict[str, str] = {}
        werte = user_input or {}
        if _pyscript_aktiv(self.hass):
            errors["base"] = "pyscript_aktiv"
        elif user_input is not None:
            optionen, token, errors = _pruefen(user_input)
            if not errors:
                if token:
                    await async_token_schreiben(self.hass, token)
                return self.async_create_entry(title=NAME, data={}, options=optionen)
        schema = vol.Schema(
            {
                vol.Optional(OPT_ROUTINE, description={"suggested_value": werte.get(OPT_ROUTINE, "")}): _TEXT,
                vol.Optional(FELD_TOKEN): _GEHEIM,
                vol.Optional(OPT_PLAN, description={"suggested_value": werte.get(OPT_PLAN, "")}): _TEXT,
            }
        )
        return self.async_show_form(
            step_id="user",
            data_schema=schema,
            errors=errors,
            description_placeholders={"routinen": ROUTINEN_SEITE},
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return BestelllisteOptionsFlow()


class BestelllisteOptionsFlow(OptionsFlow):
    """Aufgaben-ID, Start-Schlüssel, Uhrzeit und Bremsen ändern."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        aktuell = {**self.config_entry.options, **(user_input or {})}
        if _pyscript_aktiv(self.hass):
            errors["base"] = "pyscript_aktiv"
        elif user_input is not None:
            optionen, token, errors = _pruefen(user_input)
            if not errors:
                entfernen = bool(user_input.get(FELD_TOKEN_ENTFERNEN))
                if entfernen or token:
                    await self._token_setzen(None if entfernen else token)
                return self.async_create_entry(data=optionen)
        schema = vol.Schema(
            {
                vol.Optional(OPT_ROUTINE, description={"suggested_value": aktuell.get(OPT_ROUTINE, "")}): _TEXT,
                vol.Optional(FELD_TOKEN): _GEHEIM,
                vol.Optional(FELD_TOKEN_ENTFERNEN, default=False): BooleanSelector(),
                vol.Optional(OPT_PLAN, description={"suggested_value": aktuell.get(OPT_PLAN, "")}): _TEXT,
                vol.Required(
                    OPT_MAX_STUNDE, default=aktuell.get(OPT_MAX_STUNDE, STANDARD_MAX_STUNDE)
                ): _zahlfeld(1, 30, "Starts"),
                vol.Required(OPT_MAX_TAG, default=aktuell.get(OPT_MAX_TAG, STANDARD_MAX_TAG)): _zahlfeld(
                    1, 200, "Starts"
                ),
                vol.Required(OPT_LAUFZEIT, default=aktuell.get(OPT_LAUFZEIT, STANDARD_LAUFZEIT)): _zahlfeld(
                    5, 240, "min"
                ),
            }
        )
        return self.async_show_form(
            step_id="init",
            data_schema=schema,
            errors=errors,
            description_placeholders={
                "routinen": ROUTINEN_SEITE,
                "schluessel": await self._schluessel_stand(),
            },
        )

    async def _token_setzen(self, token: str | None) -> None:
        """Über den geladenen Kern (Speicher, Datei und Sensor) – sonst nur die Datei."""
        if self.config_entry.state is ConfigEntryState.LOADED:
            await self.config_entry.runtime_data.async_token_setzen(token)
        else:
            await async_token_schreiben(self.hass, token)

    async def _schluessel_stand(self) -> str:
        daten = await self.hass.async_add_executor_job(speicher.json_lesen, token_pfad(self.hass))
        if not logik.token_sauber(daten.get("token")):
            return "noch keiner hinterlegt"
        seit = str(daten.get("gesetzt") or "")[:10]
        return f"hinterlegt seit {seit[8:10]}.{seit[5:7]}.{seit[:4]}" if len(seit) == 10 else "hinterlegt"
