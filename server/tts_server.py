"""FastAPI microservice for multilingual (Kannada & Indian English) Edge Neural TTS."""

from __future__ import annotations

from collections import OrderedDict
import inspect
import io
import re
import time
import uuid
from pathlib import Path

import edge_tts
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

KANNADA_RE = re.compile(r"[\u0C80-\u0CFF]")
CODE_BLOCK_RE = re.compile(r"```[\s\S]*?```")
INLINE_CODE_RE = re.compile(r"`([^`]*)`")
MD_LINK_RE = re.compile(r"\[([^\]]+)\]\((?:https?://|mailto:|tel:)[^)]+\)")
URL_RE = re.compile(r"https?://\S+")
HEADING_RE = re.compile(r"(?m)^\s{0,3}#{1,6}\s*")
BLOCKQUOTE_RE = re.compile(r"(?m)^\s*>\s*")
BULLET_LINE_RE = re.compile(r"(?m)^\s*[•\-]\s+")
UNDERSCORE_DECOR_RE = re.compile(r"(?<!\w)_+|_+(?!\w)")
EMOJI_RE = re.compile(
    "["
    "\U0001F1E0-\U0001F1FF"
    "\U0001F300-\U0001F5FF"
    "\U0001F600-\U0001F64F"
    "\U0001F680-\U0001F6FF"
    "\U0001F700-\U0001F77F"
    "\U0001F780-\U0001F7FF"
    "\U0001F800-\U0001F8FF"
    "\U0001F900-\U0001F9FF"
    "\U0001FA00-\U0001FAFF"
    "\u2600-\u26FF"
    "\u2700-\u27BF"
    "\uFE0F"
    "]+",
    flags=re.UNICODE,
)

VOICE_MAP = {
    ("kn", "female"): "kn-IN-SapnaNeural",
    ("kn", "male"): "kn-IN-GaganNeural",
    ("en", "female"): "en-IN-NeerjaNeural",
    ("en", "male"): "en-IN-PrabhatNeural",
}

MAX_CACHE_ENTRIES = 256
_TTS_CACHE: OrderedDict[tuple[str, str], bytes] = OrderedDict()
MAX_TICKETS = 256
TICKET_TTL_SEC = 120.0
_STREAM_TICKETS: OrderedDict[str, tuple[str, str, float]] = OrderedDict()


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=5000)
    gender: str = Field(default="female")


def sanitize_tts_text(raw: str) -> str:
    """Strip markdown, code blocks, URLs, and emojis while keeping clean sentences."""
    text = str(raw or "")
    text = CODE_BLOCK_RE.sub(" ", text)
    text = INLINE_CODE_RE.sub(r"\1", text)
    text = MD_LINK_RE.sub(r"\1", text)
    text = URL_RE.sub(" ", text)
    text = HEADING_RE.sub("", text)
    text = BLOCKQUOTE_RE.sub("", text)
    text = BULLET_LINE_RE.sub(". ", text)
    text = text.replace("•", ", ")
    text = re.sub(r"\*\*|__|~~", "", text)
    text = UNDERSCORE_DECOR_RE.sub("", text)
    text = re.sub(r"[*#`~]+", "", text)
    text = EMOJI_RE.sub("", text)
    text = re.sub(r"\s*\n+\s*", ". ", text)
    text = re.sub(r"\.{2,}", ".", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = text.lstrip(".,; ")
    return text


def pick_voice(text: str, gender: str = "female") -> str:
    """Select Kannada or Indian English neural voice from Unicode range and gender."""
    lang = "kn" if KANNADA_RE.search(text) else "en"
    norm_gender = "male" if (gender or "").strip().lower() == "male" else "female"
    return VOICE_MAP[(lang, norm_gender)]


def _cache_get(key: tuple[str, str]) -> bytes | None:
    audio = _TTS_CACHE.get(key)
    if audio is not None:
        _TTS_CACHE.move_to_end(key)
    return audio


def _cache_put(key: tuple[str, str], audio: bytes) -> None:
    if not audio or len(audio) > 1_000_000:
        return
    _TTS_CACHE[key] = audio
    _TTS_CACHE.move_to_end(key)
    while len(_TTS_CACHE) > MAX_CACHE_ENTRIES:
        _TTS_CACHE.popitem(last=False)


async def _synthesize_response(text: str, gender: str):
    clean_text = sanitize_tts_text(text)
    if not clean_text:
        return JSONResponse(
            status_code=400,
            content={"error": "Text contains no speakable content after sanitization."},
        )

    voice = pick_voice(clean_text, gender)
    cache_key = (voice, clean_text)
    cached = _cache_get(cache_key)
    if cached is not None:
        return Response(
            content=cached,
            media_type="audio/mpeg",
            headers={"Cache-Control": "public, max-age=3600", "X-TTS-Cache": "HIT"},
        )

    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            communicate = edge_tts.Communicate(clean_text, voice)
            stream_iter = communicate.stream()
            first_chunk: bytes | None = None
            async for chunk in stream_iter:
                if chunk.get("type") == "audio" and chunk.get("data"):
                    first_chunk = chunk["data"]
                    break
            if not first_chunk:
                raise RuntimeError("Upstream TTS returned empty audio.")

            async def audio_stream():
                buf = io.BytesIO()
                buf.write(first_chunk)
                yield first_chunk
                completed = False
                try:
                    async for chunk in stream_iter:
                        if chunk.get("type") == "audio" and chunk.get("data"):
                            data = chunk["data"]
                            buf.write(data)
                            yield data
                    completed = True
                finally:
                    if completed:
                        _cache_put(cache_key, buf.getvalue())

            return StreamingResponse(
                audio_stream(),
                media_type="audio/mpeg",
                headers={"Cache-Control": "public, max-age=3600", "X-TTS-Cache": "MISS"},
            )
        except Exception as exc:
            last_exc = exc

    return JSONResponse(
        status_code=500,
        content={"error": f"TTS synthesis failed: {last_exc}"},
    )


_fastapi_kwargs: dict = {"title": "Campco Multilingual Neural TTS Service"}
if "telemetry" in inspect.signature(FastAPI.__init__).parameters:
    _fastapi_kwargs["telemetry"] = {
        "tracing": False,
        "metrics": False,
        "logs": False,
        "operation_spans": False,
    }
app = FastAPI(**_fastapi_kwargs)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def block_sensitive_paths(request, call_next):
    path = request.url.path
    if path.startswith("/.") or path == "/server" or path.startswith("/server/"):
        return JSONResponse(status_code=404, content={"error": "Not found"})
    return await call_next(request)


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.get("/api/tts")
async def synthesize_tts_get(
    text: str = Query(..., min_length=1, max_length=5000),
    gender: str = Query(default="female"),
):
    return await _synthesize_response(text, gender)


@app.post("/api/tts")
async def synthesize_tts_post(req: TTSRequest):
    return await _synthesize_response(req.text, req.gender)


@app.post("/api/tts/stream")
async def create_tts_stream_ticket(req: TTSRequest):
    clean_text = sanitize_tts_text(req.text)
    if not clean_text:
        return JSONResponse(
            status_code=400,
            content={"error": "Text contains no speakable content after sanitization."},
        )
    now = time.monotonic()
    while _STREAM_TICKETS:
        oldest_key, (_, _, exp) = next(iter(_STREAM_TICKETS.items()))
        if exp < now or len(_STREAM_TICKETS) >= MAX_TICKETS:
            _STREAM_TICKETS.popitem(last=False)
        else:
            break
    ticket_id = uuid.uuid4().hex
    _STREAM_TICKETS[ticket_id] = (clean_text, req.gender, now + TICKET_TTL_SEC)
    return {"id": ticket_id}


@app.get("/api/tts/stream/{ticket_id}")
async def stream_tts_by_ticket(ticket_id: str):
    item = _STREAM_TICKETS.pop(ticket_id, None)
    if not item or item[2] < time.monotonic():
        return JSONResponse(status_code=404, content={"error": "TTS stream ticket expired or not found."})
    return await _synthesize_response(item[0], item[1])


ROOT_DIR = Path(__file__).resolve().parent.parent
if (ROOT_DIR / "index.html").is_file():
    app.mount("/", StaticFiles(directory=str(ROOT_DIR), html=True), name="static")
else:
    @app.api_route("/", methods=["GET", "HEAD"])
    async def root_status():
        return {"status": "ok", "service": "campco-tts"}
