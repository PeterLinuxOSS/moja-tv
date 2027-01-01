"""The integration in a real Home Assistant against the real service of the app (tv.js).

pip install pytest-homeassistant-custom-component, then: NODE=node pytest test/test_integration.py
"""

import asyncio
import json
import os
import pathlib

import pytest
import pytest_socket
from homeassistant.config_entries import SOURCE_USER, ConfigEntryState
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component

HERE = pathlib.Path(__file__).parent
PLAYER = "media_player.moja_tv"


class Tv:
    def __init__(self, process):
        self.process = process

    async def tell(self, **what):
        self.process.stdin.write((json.dumps(what) + "\n").encode())
        await self.process.stdin.drain()
        return json.loads(await asyncio.wait_for(self.process.stdout.readline(), 5))


@pytest.fixture(autouse=True)
def ours(hass, enable_custom_integrations, socket_enabled):
    import custom_components  # of the test package; ours are added to it

    ours = str(HERE.parent / "custom_components")
    if ours not in custom_components.__path__:
        custom_components.__path__.append(ours)
    pytest_socket.socket_allow_hosts(["127.0.0.1"])


@pytest.fixture
async def tv(hass):
    p = await asyncio.create_subprocess_exec(os.environ.get("NODE", "node"), str(HERE / "tv.js"), stdin=-1, stdout=-1)
    t = Tv(p)
    await t.tell(open=1)
    await asyncio.sleep(0.2)
    yield t
    for e in hass.config_entries.async_entries("moja_tv"):
        if e.state is ConfigEntryState.LOADED:
            await hass.config_entries.async_unload(e.entry_id)
    p.stdin.close()
    await p.wait()


async def until(f, seconds=12):
    for _ in range(int(seconds * 20)):
        if f():
            return
        await asyncio.sleep(0.05)
    raise AssertionError("it did not happen")


async def begin(hass):
    return await hass.config_entries.flow.async_init("moja_tv", context={"source": SOURCE_USER})


@pytest.fixture
async def entry(hass, tv):
    code = (await tv.tell(code=1))["code"]
    f = await begin(hass)
    f = await hass.config_entries.flow.async_configure(f["flow_id"], {"host": "http://127.0.0.1:8393/", "code": f"{code[:3]} {code[3:]}"})
    assert f["type"] == "create_entry", f
    await until(lambda: (s := hass.states.get(PLAYER)) and s.state == "playing")
    return f["result"]


async def call(hass, service, domain="media_player", entity=PLAYER, **data):
    await hass.services.async_call(domain, service, {"entity_id": entity, **data}, blocking=True)


async def test_pairing_errors(hass, tv):
    f = await begin(hass)
    go = lambda host, code: hass.config_entries.flow.async_configure(f["flow_id"], {"host": host, "code": code})
    assert (await go("127.0.0.1", "123456"))["errors"] == {"base": "no_code"}
    code = (await tv.tell(code=1))["code"]
    assert (await go("127.0.0.1", "000000" if code != "000000" else "000001"))["errors"] == {"code": "wrong_code"}
    assert (await go("a b", code))["errors"] == {"base": "cannot_connect"}
    assert (await go("127.0.0.1", code))["type"] == "create_entry"


async def test_player(hass, tv, entry):
    s = hass.states.get(PLAYER)
    a = s.attributes
    assert a["source"] == "Jednotka" and a["media_title"] == "Film „1“" and a["live"] is True
    assert a["source_list"] == ["Jednotka", "Markíza", "Dvojica (3)", "Dvojica (4)"]
    assert a["media_duration"] == 3600 and abs(a["media_position"] - 1780) < 5
    assert hass.states.get("sensor.moja_tv_picture").state == "1080p"
    assert hass.states.get("binary_sensor.moja_tv_commercial_break").state == "unknown"
    await call(hass, "media_pause")
    await until(lambda: hass.states.get(PLAYER).state == "paused", 2)
    await call(hass, "media_play")
    await call(hass, "select_source", source="Dvojica (4)")
    await until(lambda: hass.states.get(PLAYER).attributes["source"] == "Dvojica (4)", 2)
    await call(hass, "play_media", media_content_type="channel", media_content_id="2")
    await until(lambda: hass.states.get(PLAYER).attributes["media_channel"] == "Markíza", 2)
    await call(hass, "select_source", source="markíza")
    with pytest.raises(ServiceValidationError):
        await call(hass, "select_source", source="Nie je")
    await call(hass, "media_seek", seek_position=600)
    await until(lambda: hass.states.get("binary_sensor.moja_tv_commercial_break").state == "on", 2)
    assert abs(hass.states.get(PLAYER).attributes["media_position"] - 600) < 3
    await call(hass, "media_next_track")
    await call(hass, "press", "button", "button.moja_tv_live")
    with pytest.raises(HomeAssistantError, match="Teraz nejde reklama"):
        await call(hass, "press", "button", "button.moja_tv_skip_the_break")
    did = [x[0] for x in (await tv.tell())["did"]]
    assert did == ["pause", "play", "channel", "channel", "channel", "seek", "up", "live", "skip"]
    b = await hass.data["media_player"].get_entity(PLAYER).async_browse_media()
    assert [c.media_content_id for c in b.children] == ["1", "2", "3", "4"]


async def test_linked_with_the_television(hass, tv):
    from homeassistant.helpers import device_registry as dr
    from pytest_homeassistant_custom_component.common import MockConfigEntry

    registry, mac = dr.async_get(hass), (dr.CONNECTION_NETWORK_MAC, "d4:9d:c0:00:00:01")
    other = MockConfigEntry(domain="samsungtv")
    other.add_to_hass(hass)
    theirs = registry.async_get_or_create(config_entry_id=other.entry_id, identifiers={("samsungtv", "x")}, connections={mac}, name="TV")
    code = (await tv.tell(code=1))["code"]
    f = await begin(hass)
    f = await hass.config_entries.flow.async_configure(f["flow_id"], {"host": "127.0.0.1", "code": code})
    e = f["result"]
    ours = lambda: next(iter(dr.async_entries_for_config_entry(registry, e.entry_id)), None)
    await until(lambda: hass.states.get(PLAYER))
    await tv.tell(set={"height": 720})
    await until(lambda: ours() and mac in ours().connections)
    assert e.data["mac"] == mac[1]
    assert registry.async_get(theirs.id).name == "TV" and hass.states.get(PLAYER)
    await hass.config_entries.async_reload(e.entry_id)
    await hass.async_block_till_done()
    assert mac in ours().connections and ours().name == "Moja TV" and ours().id != theirs.id


async def test_closed_and_opened(hass, tv, entry):
    await call(hass, "turn_off")
    await until(lambda: hass.states.get(PLAYER).state == "off", 3)
    assert hass.states.get("button.moja_tv_live").state == "unavailable"
    assert len(hass.states.get(PLAYER).attributes.get("source_list", [])) in (0, 4)
    with pytest.raises(HomeAssistantError):
        await call(hass, "media_pause")
    await call(hass, "select_source", source="Markíza")  # opens the app first
    await until(lambda: hass.states.get(PLAYER).attributes.get("source") == "Markíza", 3)
    did = (await tv.tell())["did"]
    assert ["opened", "/api/v2/applications/MojaTV0001.App"] in did and did[-1] == ["channel", 12]


async def test_restart_of_both(hass, tv, entry):
    assert await hass.config_entries.async_reload(entry.entry_id)
    await until(lambda: hass.states.get(PLAYER).state == "playing")
    await tv.tell(close=1)
    await until(lambda: hass.states.get(PLAYER).state == "off", 3)
    await tv.tell(open=1)
    await until(lambda: hass.states.get(PLAYER).state == "playing", 14)


async def test_forgotten_and_paired_again(hass, tv, entry):
    await tv.tell(forget=1)
    await until(lambda: hass.config_entries.flow.async_progress(), 15)
    f = hass.config_entries.flow.async_progress()[0]
    assert f["context"]["source"] == "reauth"
    code = (await tv.tell(code=1))["code"]
    r = await hass.config_entries.flow.async_configure(f["flow_id"], {"host": "127.0.0.1", "code": code})
    assert r["reason"] == "reauth_successful"
    await until(lambda: hass.states.get(PLAYER).state == "playing")
    assert len(er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)) == 7


async def test_new_address_and_second_pairing(hass, tv, entry):
    f = await hass.config_entries.flow.async_init("moja_tv", context={"source": "reconfigure", "entry_id": entry.entry_id})
    r = await hass.config_entries.flow.async_configure(f["flow_id"], {"host": "127.0.0.1"})
    assert r["reason"] == "reconfigure_successful"
    code = (await tv.tell(code=1))["code"]
    f = await begin(hass)
    r = await hass.config_entries.flow.async_configure(f["flow_id"], {"host": "127.0.0.1", "code": code})
    assert r["reason"] == "already_configured"
    await until(lambda: hass.states.get(PLAYER).state == "playing")
    await call(hass, "media_pause")


async def test_slovak_and_english_are_complete(hass):
    def keys(d, at=""):
        return {k for a, b in d.items() for k in (keys(b, f"{at}.{a}") if isinstance(b, dict) else {f"{at}.{a}"})}

    base = HERE.parent / "custom_components/moja_tv"
    sk, en, s = (json.loads((base / x).read_text(encoding="utf-8")) for x in ("translations/sk.json", "translations/en.json", "strings.json"))
    assert keys(sk) == keys(en) and en == s
    assert await async_setup_component(hass, "homeassistant", {})
