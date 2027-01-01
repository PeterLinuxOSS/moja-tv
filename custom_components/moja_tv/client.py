"""Talks to the Moja TV app on the television, see app/service/remote.js."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import re
import secrets
import time
from typing import Any

import aiohttp

PORT = 8393
TV_PORT = 8001  # of the television itself; opens apps
WAIT = aiohttp.ClientTimeout(total=30, connect=5)
QUICK = aiohttp.ClientTimeout(total=12, connect=5)
MOST = 2_000_000

# RFC 3526, group 14
PRIME = int(
    "ffffffffffffffffc90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74"
    "020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f1437"
    "4fe1356d6d51c245e485b576625e7ec6f44c42e9a637ed6b0bff5cb6f406b7ed"
    "ee386bfb5a899fa5ae9f24117c4b1fe649286651ece45b3dc2007cb8a163bf05"
    "98da48361c55d39a69163fa8fd24cf5f83655d23dca3ad961c62f356208552bb"
    "9ed529077096966d670c354e4abc9804f1746c08ca18217c32905e462e36ce3b"
    "e39e772c180e86039b2783a2ec07a28fb5c55df06f4c52c9de2bcbf695581718"
    "3995497cea956ae515d2261898fa051015728e5a8aacaa68ffffffffffffffff"
    , 16,
)


class MojaTvError(Exception):
    """The app is closed or does not answer as it should."""


class MojaTvAuthError(MojaTvError):
    """The pairing is no longer valid."""


class MojaTvClosedError(MojaTvError):
    """No code is on the screen."""


class MojaTvCodeError(MojaTvError):
    """The code is wrong."""


class MojaTvRefused(Exception):
    """The app says why it cannot do it."""


def _mac(key: bytes, text: str) -> str:
    return hmac.new(key, text.encode(), hashlib.sha256).hexdigest()


def _agree(theirs: int) -> tuple[str, bytes]:
    """Return our public number and the secret both sides share."""
    private = secrets.randbits(512) | 1 << 511
    shared = pow(theirs, private, PRIME)
    return f"{pow(2, private, PRIME):0512x}", hashlib.sha256(shared.to_bytes(256)).digest()


class MojaTvClient:
    """One television."""

    def __init__(self, session: aiohttp.ClientSession, host: str, client: str = "", key: str = "") -> None:
        self.host = host
        self._session = session
        self._client = client
        self._key = key.encode()
        self._boot = ""
        self._n = 0

    async def _ask(self, method: str, path: str, text: str | None = None, headers: dict[str, str] | None = None, timeout=QUICK) -> tuple[int, str, str]:
        try:
            async with self._session.request(
                method,
                f"http://{self.host}:{PORT}{path}",
                data=text.encode() if text is not None else None,
                headers=headers,
                timeout=timeout,
                allow_redirects=False,
            ) as r:
                body = bytearray()
                async for part in r.content.iter_chunked(65536):
                    body += part
                    if len(body) > MOST:
                        raise MojaTvError("the answer is too long")
                return r.status, body.decode(), r.headers.get("X-Mac", "")
        except (aiohttp.ClientError, TimeoutError, UnicodeDecodeError, ValueError) as e:
            raise MojaTvError(str(e) or type(e).__name__) from e

    async def hello(self) -> dict[str, Any]:
        """Who is there; needs no pairing."""
        status, text, _ = await self._ask("GET", "/hello")
        body = _read(text)
        if status != 200 or body.get("app") != "moja-tv" or not re.fullmatch(r"[0-9a-f]{16}", str(body.get("id"))):
            raise MojaTvError("this is not Moja TV")
        self._boot = str(body.get("boot"))
        return body

    async def pair(self, code: str) -> dict[str, str]:
        """Agree on a key with the TV that shows this code. The code itself is never sent."""
        code = re.sub(r"\D", "", code)
        hello = await self.hello()
        public = str(hello.get("public", ""))
        if not hello.get("pairing"):
            raise MojaTvClosedError
        if not re.fullmatch(r"[0-9a-f]{512}", public) or not 1 < int(public, 16) < PRIME - 1:
            raise MojaTvError("a bad public number")
        ours, secret = await asyncio.get_running_loop().run_in_executor(None, _agree, int(public, 16))
        talk = f"{code}|{ours}|{public}"
        status, text, _ = await self._ask("POST", "/pair", json.dumps({"public": ours, "proof": _mac(secret, f"ha|{talk}")}))
        if status == 409:
            raise MojaTvClosedError
        if status == 403:
            raise MojaTvCodeError
        body = _read(text)
        client = str(body.get("client"))
        if status != 200 or not hmac.compare_digest(str(body.get("proof")).encode(), _mac(secret, f"tv|{talk}|{client}").encode()):
            raise MojaTvError("the TV did not prove that it knows the code")
        self._client, self._key = client, _mac(secret, "key").encode()
        return {"client": client, "key": self._key.decode()}

    async def _signed(self, path: str, body: dict[str, Any], timeout=QUICK) -> dict[str, Any]:
        text = json.dumps(body)
        if not self._boot:
            await self.hello()
        for _ in range(3):
            boot = self._boot
            self._n = n = max(self._n + 1, int(time.time() * 1000))
            headers = {
                "Content-Type": "application/json",
                "X-Id": self._client,
                "X-N": str(n),
                "X-Mac": _mac(self._key, f"{boot}|{n}|{path}|{text}"),
            }
            status, answer, mac = await self._ask("POST", path, text, headers, timeout)
            if status != 401:
                break
            why = _read(answer)
            top = why.get("top")
            if why.get("error") == "OLD" and isinstance(top, int) and self._n <= top < 2**52:
                self._n = top
            elif why.get("boot") != boot:
                self._boot = str(why.get("boot"))  # the app was opened anew
            else:
                raise MojaTvAuthError
        if status == 401:
            raise MojaTvError("the TV refuses every request")
        if not hmac.compare_digest(mac.encode(), _mac(self._key, f"tv|{n}|{answer}").encode()):
            raise MojaTvError("the answer is not signed by the TV")
        if status != 200:
            raise MojaTvError(f"error {status}")
        return _read(answer)

    async def wait(self, rev: int) -> dict[str, Any]:
        """What is on, once it differs from what we know."""
        return await self._signed("/wait", {"rev": rev}, WAIT)

    async def channels(self) -> dict[str, Any]:
        """All channels of the account."""
        return await self._signed("/channels", {})

    async def do(self, name: str, value: int | None = None) -> None:
        """Do what a button of the remote would do."""
        body: dict[str, Any] = {"do": name}
        if value is not None:
            body["value"] = value
        r = await self._signed("/do", body)
        if not r.get("ok"):
            raise MojaTvRefused(str(r.get("message", "")))

    async def mac(self) -> str | None:
        """The network address of the television, as it says itself; other integrations know it by the same one."""
        try:
            async with self._session.get(f"http://{self.host}:{TV_PORT}/api/v2/", timeout=QUICK, allow_redirects=False) as r:
                mac = _read((await r.content.read(20000)).decode()).get("device", {}).get("wifiMac")
        except (aiohttp.ClientError, TimeoutError, UnicodeDecodeError, AttributeError, MojaTvError):
            return None
        mac = str(mac).lower()
        return mac if re.fullmatch(r"([0-9a-f]{2}:){5}[0-9a-f]{2}", mac) and mac != "00:00:00:00:00:00" else None

    async def open_app(self, app_id: str) -> None:
        """Ask the television to open the app."""
        try:
            async with self._session.post(
                f"http://{self.host}:{TV_PORT}/api/v2/applications/{app_id}", timeout=QUICK, allow_redirects=False
            ) as r:
                if r.status != 200:
                    raise MojaTvError(f"the television answered {r.status}")
        except (aiohttp.ClientError, TimeoutError) as e:
            raise MojaTvError(str(e) or type(e).__name__) from e


def _read(text: str) -> dict[str, Any]:
    try:
        body = json.loads(text)
    except ValueError as e:
        raise MojaTvError("not an answer of Moja TV") from e
    if not isinstance(body, dict):
        raise MojaTvError("not an answer of Moja TV")
    return body
