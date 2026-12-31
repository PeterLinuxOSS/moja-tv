"""What the entities of Moja TV have in common."""

from __future__ import annotations

from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import MojaTvCoordinator


class MojaTvEntity(CoordinatorEntity[MojaTvCoordinator]):
    """Known only while the app is open."""

    _attr_has_entity_name = True

    def __init__(self, coordinator: MojaTvCoordinator, key: str) -> None:
        super().__init__(coordinator)
        tv = coordinator.config_entry.unique_id
        assert tv
        self._attr_unique_id = f"{tv}_{key}"
        self._attr_translation_key = key
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, tv)}, name=coordinator.config_entry.title, manufacturer="PeterLinuxOSS", model="Moja TV")

    @property
    def state_now(self) -> dict:
        """What the television plays, empty while the app is closed."""
        return self.coordinator.data.state or {}

    @property
    def available(self) -> bool:
        """An app that is closed knows nothing."""
        return self.coordinator.is_open
