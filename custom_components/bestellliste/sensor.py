"""Sensor der Bestellliste (gleiche Entitäts-ID wie die frühere Pyscript-Fassung).

``sensor.bestellliste_abgleich``: laeuft | bereit | fehler | aus (kein Start-Schlüssel oder keine Aufgabe).
Attribute: schluessel, schluessel_seit, routine, plan, gestartet, sitzung (Link zum Lauf in Claude),
letzter_lauf, ergebnis, lauf_fehler, neu, geaendert, fehler, fehler_zeit, ohne_rueckmeldung, starts_24h,
max_stunde, max_tag, laufzeit_min. Die Karte liest daraus den Knopf ⟳ und die Meldungen.
"""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN, GERAET, NAME, SENSOR_ABGLEICH, SIGNAL_AKTUALISIERT, VERSION
from .kern import BestelllisteKern


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    kern: BestelllisteKern = entry.runtime_data
    # Der Zustand der früheren Pyscript-Fassung hat keinen Registry-Eintrag. Ohne Aufräumen
    # bekäme die neue Entität sonst eine andere ID (…_2).
    if er.async_get(hass).async_get(SENSOR_ABGLEICH) is None and hass.states.get(SENSOR_ABGLEICH) is not None:
        hass.states.async_remove(SENSOR_ABGLEICH)
    async_add_entities([AbgleichSensor(kern, entry)])


class AbgleichSensor(SensorEntity):
    """Stand des Gmail-Abgleichs und des Knopfs ⟳."""

    _attr_should_poll = False
    # Name = Gerät („Bestellliste“) + Entität („Abgleich“) → „Bestellliste Abgleich“
    _attr_has_entity_name = True
    _attr_name = "Abgleich"
    _attr_icon = "mdi:cloud-sync-outline"
    _unrecorded_attributes = frozenset({"max_stunde", "max_tag", "laufzeit_min", "plan", "routine"})

    def __init__(self, kern: BestelllisteKern, entry: ConfigEntry) -> None:
        self._kern = kern
        self.entity_id = SENSOR_ABGLEICH
        self._attr_unique_id = f"{entry.entry_id}_abgleich"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=GERAET,
            manufacturer=NAME,
            model="Abgleich mit Claude",
            entry_type=DeviceEntryType.SERVICE,
            sw_version=VERSION,
        )

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_AKTUALISIERT, self._aktualisiert))

    @callback
    def _aktualisiert(self) -> None:
        self.async_write_ha_state()

    @property
    def native_value(self) -> str | None:
        return self._kern.anzeige.get("wert")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return dict(self._kern.anzeige.get("attribute") or {})
