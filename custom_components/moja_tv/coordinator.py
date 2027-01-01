"""Keeps what the television plays, told by the television itself."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_HOST, CONF_MAC
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from .client import MojaTvAuthError, MojaTvClient, MojaTvError, MojaTvRefused
from .const import CONF_APP_ID, CONF_CLIENT, CONF_KEY, DOMAIN

_LOGGER = logging.getLogger(__name__)
RETRY = 8  # seconds between looks whether the app was opened
OPENING = 35  # seconds for the app to open and play

type MojaTvEntry = ConfigEntry[MojaTvCoordinator]


@dataclass
class MojaTvData:
    """What is on. state is None while the app is closed."""

    state: dict[str, Any] | None = None
    at: int = 0
    seen: datetime | None = None


@dataclass
class Channels:
    """The channels, kept for the time when the app is closed."""

    version: str = ""
    by_id: dict[int, dict[str, Any]] = field(default_factory=dict)
    by_name: dict[str, dict[str, Any]] = field(default_factory=dict)

    @classmethod
    def read(cls, version: str, items: list[Any]) -> Channels:
        """Two channels of one name get their numbers."""
        c = cls(version)
        good = [
            x
            for x in items
            if isinstance(x, dict) and isinstance(x.get("id"), int) and isinstance(x.get("name"), str) and isinstance(x.get("number"), int)
        ]
        names = [x["name"] for x in good]
        for x in good:
            c.by_id[x["id"]] = x
            x["source"] = x["name"] if names.count(x["name"]) == 1 else f"{x['name']} ({x['number']})"
            c.by_name[x["source"]] = x
        return c


class MojaTvCoordinator(DataUpdateCoordinator[MojaTvData]):
    """The television tells every change at once, nothing is polled while it is open."""

    config_entry: MojaTvEntry

    def __init__(self, hass: HomeAssistant, entry: MojaTvEntry) -> None:
        super().__init__(hass, _LOGGER, config_entry=entry, name=DOMAIN)
        self.client = MojaTvClient(async_get_clientsession(hass), entry.data[CONF_HOST], entry.data[CONF_CLIENT], entry.data[CONF_KEY])
        self.data = MojaTvData()
        self.channels = Channels()
        self._store: Store[dict[str, Any]] = Store(hass, 1, f"{DOMAIN}.{entry.entry_id}")
        self._look = asyncio.Event()
        self._ask_mac = 0.0

    async def async_start(self) -> None:
        """Begin listening; the app does not have to be open."""
        if kept := await self._store.async_load():
            self.channels = Channels.read(kept["version"], kept["channels"])
        self.config_entry.async_create_background_task(self.hass, self._listen(), "moja_tv")

    async def _link(self) -> None:
        """Learn the network address once, so that Home Assistant links us with the television's other integrations."""
        entry = self.config_entry
        registry = dr.async_get(self.hass)
        devices = dr.async_entries_for_config_entry(registry, entry.entry_id)
        if CONF_MAC in entry.data or not devices or self.hass.loop.time() < self._ask_mac:
            return
        self._ask_mac = self.hass.loop.time() + 600
        if mac := await self.client.mac():
            registry.async_update_device(devices[0].id, merge_connections={(dr.CONNECTION_NETWORK_MAC, mac)})
            self.hass.config_entries.async_update_entry(entry, data={**entry.data, CONF_MAC: mac})

    async def _listen(self) -> None:
        rev = -1
        while True:
            try:
                r = await self.client.wait(rev)
                rev = r["rev"]
                if r.get("list") and r["list"] != self.channels.version:
                    got = await self.client.channels()
                    self.channels = Channels.read(got["list"], got["channels"])
                    await self._store.async_save({"version": got["list"], "channels": got["channels"]})
                s = r.get("state")
                at = 0
                if s and s.get("at"):
                    at = int(s["at"]) + (int(r.get("age", 0)) if s.get("state") == "playing" else 0)
                self.async_set_updated_data(MojaTvData(s, at, dt_util.utcnow()))
                await self._link()
            except MojaTvAuthError:
                self._gone()
                self.config_entry.async_start_reauth(self.hass)
                return
            except (MojaTvError, KeyError, TypeError, ValueError) as e:
                _LOGGER.debug("Moja TV is not there: %s", e)
                rev = -1
                self._gone()
                self._look.clear()
                try:
                    await asyncio.wait_for(self._look.wait(), RETRY)
                except TimeoutError:
                    pass

    def _gone(self) -> None:
        if self.data.state is not None:
            self.async_set_updated_data(MojaTvData())

    @property
    def is_open(self) -> bool:
        """The app is on the screen."""
        return self.data.state is not None

    async def async_open(self) -> None:
        """Open the app and wait until it can be told something."""
        if self.is_open:
            return
        ready = asyncio.Event()

        def changed() -> None:
            if (self.data.state or {}).get("channel"):
                ready.set()

        remove = self.async_add_listener(changed)
        try:
            await self.client.open_app(self.config_entry.data[CONF_APP_ID])
            async with asyncio.timeout(OPENING):
                while not ready.is_set():
                    self._look.set()
                    try:
                        await asyncio.wait_for(ready.wait(), 1)
                    except TimeoutError:
                        continue
        except (MojaTvError, TimeoutError) as e:
            raise HomeAssistantError(translation_domain=DOMAIN, translation_key="not_opened") from e
        finally:
            remove()

    async def async_do(self, name: str, value: int | None = None) -> None:
        """Do it, or tell the user why not."""
        if not self.is_open:
            raise HomeAssistantError(translation_domain=DOMAIN, translation_key="closed")
        try:
            await self.client.do(name, value)
        except MojaTvRefused as e:
            raise HomeAssistantError(str(e)) from e
        except MojaTvError as e:
            raise HomeAssistantError(translation_domain=DOMAIN, translation_key="closed") from e
