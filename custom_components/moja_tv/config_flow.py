"""Pairing with the code that the television shows."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import SOURCE_REAUTH, ConfigFlow, ConfigFlowResult
from homeassistant.const import CONF_CODE, CONF_HOST
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .client import MojaTvClient, MojaTvClosedError, MojaTvCodeError, MojaTvError
from .const import CONF_APP_ID, CONF_CLIENT, CONF_KEY, DOMAIN


def _host(text: str) -> str:
    """Take the address also when somebody writes it as a link."""
    return re.sub(r"^\w+://|[:/].*$", "", text.strip())


class MojaTvConfigFlow(ConfigFlow, domain=DOMAIN):
    """Address and code, both on the screen of the television."""

    VERSION = 1

    def _guess(self) -> str:
        """The address of a Samsung television that Home Assistant already knows."""
        for domain in ("samsungtv", "samstream", "samsungtv_smart"):
            for entry in self.hass.config_entries.async_entries(domain):
                if host := entry.data.get(CONF_HOST):
                    return str(host)
        return ""

    async def _form(self, step: str, host: str, user_input: dict[str, Any] | None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        again = self._get_reauth_entry() if self.source == SOURCE_REAUTH else None
        if user_input is not None:
            host = _host(user_input[CONF_HOST])
            client = MojaTvClient(async_get_clientsession(self.hass), host)
            try:
                if not re.fullmatch(r"[\w.-]+", host):
                    raise MojaTvError("not an address")
                hello = await client.hello()
                await self.async_set_unique_id(hello["id"])
                if again:
                    self._abort_if_unique_id_mismatch(reason="another_tv")
                pairing = await client.pair(user_input[CONF_CODE])
            except MojaTvClosedError:
                errors["base"] = "no_code"
            except MojaTvCodeError:
                errors[CONF_CODE] = "wrong_code"
            except MojaTvError:
                errors["base"] = "cannot_connect"
            else:
                data = {
                    CONF_HOST: host,
                    CONF_CLIENT: pairing["client"],
                    CONF_KEY: pairing["key"],
                    CONF_APP_ID: hello["appId"] if re.fullmatch(r"[\w.]+", str(hello.get("appId"))) else "MojaTV0001.App",
                }
                if again:
                    return self.async_update_reload_and_abort(again, data=data)
                self._abort_if_unique_id_configured(updates=data)
                return self.async_create_entry(title=str(hello.get("name") or "Moja TV")[:40], data=data)
        schema = vol.Schema({vol.Required(CONF_HOST, default=host): str, vol.Required(CONF_CODE): str})
        return self.async_show_form(step_id=step, data_schema=schema, errors=errors)

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Pair a television."""
        return await self._form("user", self._guess(), user_input)

    async def async_step_reauth(self, entry_data: Mapping[str, Any]) -> ConfigFlowResult:
        """The television no longer knows us."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Pair it again."""
        return await self._form("reauth_confirm", self._get_reauth_entry().data[CONF_HOST], user_input)

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """The television has another address."""
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        host = entry.data[CONF_HOST]
        if user_input is not None:
            host = _host(user_input[CONF_HOST])
            try:
                if not re.fullmatch(r"[\w.-]+", host):
                    raise MojaTvError("not an address")
                hello = await MojaTvClient(async_get_clientsession(self.hass), host).hello()
            except MojaTvError:
                errors["base"] = "cannot_connect"
            else:
                await self.async_set_unique_id(hello["id"])
                self._abort_if_unique_id_mismatch(reason="another_tv")
                return self.async_update_reload_and_abort(entry, data_updates={CONF_HOST: host})
        return self.async_show_form(
            step_id="reconfigure", data_schema=vol.Schema({vol.Required(CONF_HOST, default=host): str}), errors=errors
        )
