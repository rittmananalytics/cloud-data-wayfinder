"""Optional language-model features.

Off unless an administrator sets a provider. Wayfinder works fully without them.

Providers:
  anthropic  Claude API. Needs ANTHROPIC_API_KEY in the environment.
  vertex     Claude on Google Cloud Vertex AI, using the app's Google credentials
             and the GCP project in settings.

Every call asks for JSON that matches a schema, so the rest of Wayfinder can check
the answer before using it. Nothing a model returns runs without that check.
"""

from __future__ import annotations

import json
import logging
import os
import threading
from typing import Any, Callable, Protocol

from .config import Settings

log = logging.getLogger(__name__)

PROVIDERS = ("anthropic", "vertex")
DEFAULT_MODEL = "claude-opus-5-5"
MAX_TOKENS = 8000


class LLMError(RuntimeError):
    """A model call failed, or the feature is off. The message is safe to show to users."""


class Client(Protocol):
    def complete_json(self, system: str, prompt: str, schema: dict[str, Any],
                      effort: str = "medium") -> dict[str, Any]: ...


def enabled(settings: Settings) -> bool:
    return settings.llm_provider in PROVIDERS


def status(settings: Settings) -> dict[str, Any]:
    """What the Admin page shows about the language model."""
    provider = settings.llm_provider
    problem = ""
    if provider == "anthropic" and not os.getenv("ANTHROPIC_API_KEY"):
        problem = "ANTHROPIC_API_KEY is not set"
    elif provider == "vertex" and not settings.gcp_project:
        problem = "Set the GCP project"
    elif provider and provider not in PROVIDERS:
        problem = f"Unknown provider {provider}. Use anthropic or vertex."
    return {"provider": provider, "model": settings.llm_model or DEFAULT_MODEL,
            "enabled": enabled(settings) and not problem, "problem": problem}


class AnthropicClient:
    def __init__(self, settings: Settings):
        import anthropic

        self._anthropic = anthropic
        self.model = settings.llm_model or DEFAULT_MODEL
        self.provider = settings.llm_provider
        if self.provider == "vertex":
            self.client: Any = anthropic.AnthropicVertex(
                project_id=settings.gcp_project, region=settings.llm_vertex_region or "global")
        else:
            self.client = anthropic.Anthropic()

    def complete_json(self, system: str, prompt: str, schema: dict[str, Any],
                      effort: str = "medium") -> dict[str, Any]:
        a = self._anthropic
        kwargs: dict[str, Any] = {
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "system": system,
            "messages": [{"role": "user", "content": prompt}],
            "output_config": {"effort": effort,
                              "format": {"type": "json_schema", "schema": schema}},
        }
        try:
            if self.provider == "anthropic":
                # If a safety classifier declines, the API retries on another model.
                resp = self.client.beta.messages.create(
                    **kwargs, betas=["server-side-fallback-2026-07-01"], fallbacks="default")
            else:
                resp = self.client.messages.create(**kwargs)
        except a.AuthenticationError as exc:
            raise LLMError("The language model rejected Wayfinder's credentials. "
                           "Ask an administrator to check the API key.") from exc
        except a.RateLimitError as exc:
            raise LLMError("The language model is busy. Try again in a minute.") from exc
        except a.BadRequestError as exc:
            log.warning("LLM request rejected: %s", exc)
            raise LLMError("The language model rejected the request.") from exc
        except (a.APIStatusError, a.APIConnectionError) as exc:
            log.warning("LLM call failed: %s", exc)
            raise LLMError("Could not reach the language model. Try again.") from exc
        if resp.stop_reason == "refusal":
            raise LLMError("The language model declined this request.")
        if resp.stop_reason == "max_tokens":
            raise LLMError("The answer was too long. Try a narrower question.")
        text = "".join(b.text for b in resp.content if getattr(b, "type", "") == "text")
        try:
            out = json.loads(text)
        except json.JSONDecodeError as exc:
            raise LLMError("The language model returned an answer Wayfinder could not read.") from exc
        if not isinstance(out, dict):
            raise LLMError("The language model returned an answer Wayfinder could not read.")
        return out


_clients: dict[tuple[str, str, str, str], Client] = {}
_lock = threading.Lock()
_override: list[Callable[[Settings], Client]] = []


def use_client_factory(factory: Callable[[Settings], Client] | None) -> None:
    """Replace the real client (tests)."""
    _override.clear()
    _clients.clear()
    if factory:
        _override.append(factory)


def get_client(settings: Settings) -> Client:
    st = status(settings)
    if _override:
        if not settings.llm_provider:
            raise LLMError("Language-model features are off. An administrator can turn them on.")
        return _override[0](settings)
    if not st["enabled"]:
        raise LLMError(st["problem"] or
                       "Language-model features are off. An administrator can turn them on.")
    key = (settings.llm_provider, st["model"], settings.gcp_project, settings.llm_vertex_region)
    with _lock:
        if key not in _clients:
            _clients[key] = AnthropicClient(settings)
        return _clients[key]


def obj(properties: dict[str, Any]) -> dict[str, Any]:
    """JSON schema for an object where every property is required."""
    return {"type": "object", "properties": properties, "required": list(properties),
            "additionalProperties": False}
