"""How good the picture is."""

from homeassistant.components.sensor import SensorEntity
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coordinator import MojaTvEntry
from .entity import MojaTvEntity

PARALLEL_UPDATES = 0


async def async_setup_entry(hass: HomeAssistant, entry: MojaTvEntry, add: AddConfigEntryEntitiesCallback) -> None:
    """Add the sensor."""
    add([MojaTvQuality(entry.runtime_data, "quality")])


class MojaTvQuality(MojaTvEntity, SensorEntity):
    """The height of the picture."""

    _attr_entity_category = EntityCategory.DIAGNOSTIC

    @property
    def native_value(self) -> str | None:
        """For example 1080p."""
        height = self.state_now.get("height")
        return f"{height}p" if height else None
