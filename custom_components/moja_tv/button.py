"""Buttons of Moja TV."""

from homeassistant.components.button import ButtonEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coordinator import MojaTvEntry
from .entity import MojaTvEntity

PARALLEL_UPDATES = 1
BUTTONS = {"skip_ad": "skip", "live": "live", "from_start": "start", "next_programme": "next"}


async def async_setup_entry(hass: HomeAssistant, entry: MojaTvEntry, add: AddConfigEntryEntitiesCallback) -> None:
    """Add the buttons."""
    add(MojaTvButton(entry.runtime_data, key) for key in BUTTONS)


class MojaTvButton(MojaTvEntity, ButtonEntity):
    """Does the same as the button on the screen."""

    async def async_press(self) -> None:
        """Press it."""
        assert self.translation_key
        await self.coordinator.async_do(BUTTONS[self.translation_key])
