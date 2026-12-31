"""Is a commercial break on?"""

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coordinator import MojaTvEntry
from .entity import MojaTvEntity

PARALLEL_UPDATES = 0


async def async_setup_entry(hass: HomeAssistant, entry: MojaTvEntry, add: AddConfigEntryEntitiesCallback) -> None:
    """Add the sensor."""
    add([MojaTvAd(entry.runtime_data, "ad")])


class MojaTvAd(MojaTvEntity, BinarySensorEntity):
    """Known in recordings only; unknown live."""

    @property
    def is_on(self) -> bool | None:
        """None: nobody knows."""
        return self.state_now.get("ad")
