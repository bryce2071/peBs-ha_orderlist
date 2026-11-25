"""Dateizugriffe der Bestellliste (blockierend, laufen über ``hass.async_add_executor_job``).

Gleiche Dateien und gleiches Format wie die frühere Pyscript-Fassung:
- ``<config>/bestellliste/sofort.json`` – API-Token der geplanten Aufgabe, Rechte 600
- ``<config>/bestellliste/status.json`` – Status ohne Token (gestartet, Sitzung, Starts, letzter Lauf …)
"""

from __future__ import annotations

import json
import os
from typing import Any


def json_lesen(pfad: str) -> dict[str, Any]:
    """Liest eine JSON-Datei; fehlt sie oder ist sie unlesbar: {}."""
    if not os.path.exists(pfad):
        return {}
    try:
        with open(pfad, encoding="utf-8") as datei:
            daten = json.load(datei)
    except (OSError, ValueError):
        return {}
    return daten if isinstance(daten, dict) else {}


def json_schreiben(pfad: str, daten: dict[str, Any] | None, geheim: bool) -> bool:
    """Schreibt atomar; ``geheim`` legt die Datei gleich mit Rechten 600 an. ``daten=None`` löscht die Datei."""
    if daten is None:
        if os.path.exists(pfad):
            os.remove(pfad)
        return True
    os.makedirs(os.path.dirname(pfad), exist_ok=True)
    tmp = pfad + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600 if geheim else 0o644)
    with os.fdopen(fd, "w", encoding="utf-8") as datei:
        json.dump(daten, datei, ensure_ascii=False)
        datei.flush()
        os.fsync(datei.fileno())
    if geheim:
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
    os.replace(tmp, pfad)
    return True
