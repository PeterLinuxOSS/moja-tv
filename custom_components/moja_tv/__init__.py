"""Moja TV: the TeatrO and flexiTV app of a Samsung television."""

from __future__ import annotations

from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN
from .coordinator import MojaTvCoordinator, MojaTvEntry

PLATFORMS = [Platform.BINARY_SENSOR, Platform.BUTTON, Platform.MEDIA_PLAYER, Platform.SENSOR]


async def async_setup_entry(hass: HomeAssistant, entry: MojaTvEntry) -> bool:
    """Set up one television."""
    entry.runtime_data = MojaTvCoordinator(hass, entry)
    await entry.runtime_data.async_start()
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: MojaTvEntry) -> bool:
    """Listening ends with the entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: MojaTvEntry) -> None:
    """Forget the channels."""
    await Store(hass, 1, f"{DOMAIN}.{entry.entry_id}").async_remove()
