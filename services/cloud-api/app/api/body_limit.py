"""A ceiling on request bodies, before anything reads them.

FastAPI parses the body before a route checks the session, so without this anyone
could make the API hold or spool a body of any size. The routes keep their own,
tighter file limits; this only stops what no route would accept.
"""

from __future__ import annotations

from fastapi import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

MIB = 1024 * 1024
# The largest real request is five 10 MB accreditation evidence files.
MAX_BODY = 56 * MIB
MAX_AUTH_BODY = 1 * MIB
AUTH_PREFIX = "/api/v1/auth/"


class BodyLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit = MAX_AUTH_BODY if scope["path"].startswith(AUTH_PREFIX) else MAX_BODY
        detail = f"That request is over {limit // MIB} MB."
        declared = dict(scope["headers"]).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > limit:
            await JSONResponse({"detail": detail}, status_code=413)(scope, receive, send)
            return
        received = 0

        async def limited() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    # Raised while the route reads its body; FastAPI answers 413.
                    raise HTTPException(status_code=413, detail=detail)
            return message

        await self.app(scope, limited, send)
