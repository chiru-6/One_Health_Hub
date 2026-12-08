"""Thin, fast client for Groq's OpenAI-compatible chat API.

- One pooled HTTPS session (keep-alive) instead of a new connection per call.
- Streaming support so the first words show up in the UI almost immediately.
- No LangChain: fewer dependencies, faster startup, nothing to break on upgrades.
"""
import json
import os

import requests
from requests.adapters import HTTPAdapter

GROQ_URL = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1") + "/chat/completions"
# gpt-oss-20b is Groq's fastest production model (replaces llama-3.1-8b-instant).
# Set GROQ_MODEL=openai/gpt-oss-120b for higher quality at somewhat lower speed.
MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
MAX_TOKENS = int(os.getenv("MAX_TOKENS", "900"))

_session = requests.Session()
_session.mount("https://", HTTPAdapter(pool_connections=4, pool_maxsize=16))


class LLMError(RuntimeError):
    pass


def _payload(messages, stream, json_mode=False, max_tokens=None):
    body = {
        "model": MODEL,
        "messages": messages,
        "temperature": 0.3,
        "max_completion_tokens": max_tokens or MAX_TOKENS,
        "stream": stream,
    }
    if MODEL.startswith("openai/gpt-oss"):
        # Reasoning models: keep thinking short and don't send it back to us.
        body["reasoning_effort"] = os.getenv("REASONING_EFFORT", "low")
        body["include_reasoning"] = False
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    return body


def _headers():
    key = os.getenv("GROQ_API_KEY")
    if not key:
        raise LLMError("GROQ_API_KEY is not set on the AI service.")
    return {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}


def complete(messages, json_mode=False, max_tokens=None, timeout=30):
    r = _session.post(GROQ_URL, headers=_headers(),
                      json=_payload(messages, False, json_mode, max_tokens), timeout=timeout)
    if r.status_code != 200:
        raise LLMError(f"Groq API error {r.status_code}: {r.text[:300]}")
    return r.json()["choices"][0]["message"]["content"] or ""


def stream(messages, max_tokens=None, timeout=30):
    """Yield answer text chunks as Groq produces them."""
    with _session.post(GROQ_URL, headers=_headers(),
                       json=_payload(messages, True, max_tokens=max_tokens),
                       stream=True, timeout=timeout) as r:
        if r.status_code != 200:
            raise LLMError(f"Groq API error {r.status_code}: {r.text[:300]}")
        for line in r.iter_lines(decode_unicode=True):
            if not line or not line.startswith("data: "):
                continue
            data = line[6:]
            if data.strip() == "[DONE]":
                break
            try:
                delta = json.loads(data)["choices"][0].get("delta", {})
            except (ValueError, KeyError, IndexError):
                continue
            text = delta.get("content")
            if text:
                yield text
