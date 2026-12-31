"""The television as a media player."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from homeassistant.components.media_player import (
    BrowseError,
    BrowseMedia,
    MediaClass,
    MediaPlayerDeviceClass,
    MediaPlayerEntity,
    MediaPlayerEntityFeature as Can,
    MediaPlayerState,
    MediaType,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import DOMAIN
from .coordinator import MojaTvCoordinator, MojaTvEntry
from .entity import MojaTvEntity

PARALLEL_UPDATES = 1
STATES = {
    "playing": MediaPlayerState.PLAYING,
    "paused": MediaPlayerState.PAUSED,
    "buffering": MediaPlayerState.BUFFERING,
}


async def async_setup_entry(hass: HomeAssistant, entry: MojaTvEntry, add: AddConfigEntryEntitiesCallback) -> None:
    """Add the player."""
    add([MojaTvPlayer(entry.runtime_data)])


class MojaTvPlayer(MojaTvEntity, MediaPlayerEntity):
    """Off while the app is closed."""

    _attr_name = None
    _attr_device_class = MediaPlayerDeviceClass.TV
    _attr_media_image_remotely_accessible = True
    _attr_supported_features = (
        Can.PLAY
        | Can.PAUSE
        | Can.SEEK
        | Can.NEXT_TRACK
        | Can.PREVIOUS_TRACK
        | Can.SELECT_SOURCE
        | Can.PLAY_MEDIA
        | Can.BROWSE_MEDIA
        | Can.TURN_ON
        | Can.TURN_OFF
    )

    def __init__(self, coordinator: MojaTvCoordinator) -> None:
        super().__init__(coordinator, "tv")
        self._attr_app_name = coordinator.config_entry.title

    @property
    def available(self) -> bool:
        """A closed app can be opened."""
        return True

    @property
    def state(self) -> MediaPlayerState:
        """What it does."""
        if not self.coordinator.is_open:
            return MediaPlayerState.OFF
        return STATES.get(self.state_now.get("state", ""), MediaPlayerState.IDLE)

    @property
    def _channel(self) -> dict[str, Any]:
        return self.coordinator.channels.by_id.get(self.state_now.get("channel", 0), {})

    @property
    def source_list(self) -> list[str]:
        """All channels in the order of their numbers."""
        return list(self.coordinator.channels.by_name)

    @property
    def source(self) -> str | None:
        """The channel that is on."""
        return self._channel.get("source")

    @property
    def media_channel(self) -> str | None:
        """The channel that is on."""
        return self._channel.get("name")

    @property
    def media_content_type(self) -> MediaType | None:
        """A channel, or a programme from its archive."""
        if not self._channel:
            return None
        return MediaType.CHANNEL if self.state_now.get("live") else MediaType.TVSHOW

    @property
    def media_content_id(self) -> str | None:
        """The number of the channel."""
        return str(self._channel["number"]) if self._channel else None

    @property
    def media_title(self) -> str | None:
        """The programme by the guide."""
        return self.state_now.get("title") or self.media_channel

    @property
    def media_image_url(self) -> str | None:
        """The logo of the channel."""
        return self._channel.get("logo")

    @property
    def media_duration(self) -> int | None:
        """How long the programme is."""
        s = self.state_now
        return (s["stop"] - s["start"]) // 1000 if s.get("start") else None

    @property
    def media_position(self) -> int | None:
        """How far in the programme it is."""
        s = self.state_now
        return max(0, self.coordinator.data.at - s["start"]) // 1000 if s.get("start") else None

    @property
    def media_position_updated_at(self) -> datetime | None:
        """When that was true."""
        return self.coordinator.data.seen if self.state_now.get("start") else None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Live or from the archive."""
        return {"live": self.state_now["live"]} if "live" in self.state_now else {}

    async def async_turn_on(self) -> None:
        """Open the app."""
        await self.coordinator.async_open()

    async def async_turn_off(self) -> None:
        """Close the app; the television stays on."""
        if self.coordinator.is_open:
            await self.coordinator.async_do("exit")

    async def async_media_play(self) -> None:
        """Play."""
        await self.coordinator.async_do("play")

    async def async_media_pause(self) -> None:
        """Pause."""
        await self.coordinator.async_do("pause")

    async def async_media_next_track(self) -> None:
        """The next channel."""
        await self.coordinator.async_do("up")

    async def async_media_previous_track(self) -> None:
        """The channel before."""
        await self.coordinator.async_do("down")

    async def async_media_seek(self, position: float) -> None:
        """Jump within the programme, as far as the provider allows."""
        if not (start := self.state_now.get("start")):
            raise ServiceValidationError(translation_domain=DOMAIN, translation_key="no_programme")
        await self.coordinator.async_do("seek", int(start + position * 1000))

    async def async_select_source(self, source: str) -> None:
        """Pick a channel; a closed app is opened first."""
        await self._pick(source)

    async def async_play_media(self, media_type: MediaType | str, media_id: str, **kwargs: Any) -> None:
        """Pick a channel by its number or name."""
        if media_type != MediaType.CHANNEL:
            raise ServiceValidationError(translation_domain=DOMAIN, translation_key="only_channels")
        await self._pick(media_id)

    async def _pick(self, name: str) -> None:
        if not self.coordinator.channels.by_id:
            await self.coordinator.async_open()
        name = str(name).strip()
        channels = self.coordinator.channels.by_name
        hit = channels.get(name) or next(
            (c for c in channels.values() if name in (str(c["number"]), c["name"]) or c["source"].casefold() == name.casefold()), None
        )
        if not hit:
            raise ServiceValidationError(translation_domain=DOMAIN, translation_key="no_channel", translation_placeholders={"channel": name})
        await self.coordinator.async_open()
        await self.coordinator.async_do("channel", hit["id"])

    async def async_browse_media(self, media_content_type: MediaType | str | None = None, media_content_id: str | None = None) -> BrowseMedia:
        """The channels with their logos."""
        if media_content_id:
            raise BrowseError(translation_domain=DOMAIN, translation_key="only_channels")
        return BrowseMedia(
            title=self.coordinator.config_entry.title,
            media_class=MediaClass.DIRECTORY,
            media_content_type=MediaType.CHANNELS,
            media_content_id="",
            can_play=False,
            can_expand=True,
            children_media_class=MediaClass.CHANNEL,
            children=[
                BrowseMedia(
                    title=f"{c['number']}  {c['name']}",
                    media_class=MediaClass.CHANNEL,
                    media_content_type=MediaType.CHANNEL,
                    media_content_id=str(c["number"]),
                    can_play=True,
                    can_expand=False,
                    thumbnail=c.get("logo"),
                )
                for c in self.coordinator.channels.by_name.values()
            ],
        )
