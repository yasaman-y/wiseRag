"""LLM factory — Gemini (cloud) or Ollama (local, no API quota)."""
from __future__ import annotations

import logging
import os
import warnings
from typing import Union

from graphrag_sdk.models.model import GenerativeModel
from graphrag_sdk.models.ollama import OllamaGenerativeModel

logger = logging.getLogger(__name__)

# Default public Gemini API host (override with GEMINI_API_ENDPOINT)
DEFAULT_GEMINI_ENDPOINT = "generativelanguage.googleapis.com"
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash"
DEFAULT_OLLAMA_MODEL = "llama3.2:1b"
DEFAULT_OLLAMA_HOST = "http://localhost:11434"


def _api_key() -> str:
    key = (os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY") or "").strip()
    if not key:
        raise ValueError(
            "Missing Gemini API key. Set GEMINI_API_KEY or GOOGLE_API_KEY in .env"
        )
    # Common paste mistake: OpenAI-style "sk-" prefix on a Gemini key
    if key.startswith("sk-AQ.") or key.startswith("sk-AIza"):
        key = key[3:]
    # graphrag_sdk Gemini backend reads GOOGLE_API_KEY
    os.environ["GOOGLE_API_KEY"] = key
    return key


def _configure_gemini() -> None:
    with warnings.catch_warnings():
        warnings.filterwarnings(
            "ignore",
            message=r".*google\.generativeai.*",
            category=FutureWarning,
        )
        from google.generativeai import configure

    api_key = _api_key()
    endpoint = os.getenv("GEMINI_API_ENDPOINT", DEFAULT_GEMINI_ENDPOINT).strip()
    # Strip scheme if user pasted a full URL
    endpoint = endpoint.replace("https://", "").replace("http://", "").rstrip("/")
    kwargs = {"api_key": api_key}
    if endpoint:
        kwargs["client_options"] = {"api_endpoint": endpoint}
    configure(**kwargs)


def _gemini_model(model_name: str | None = None):
    from graphrag_sdk.models.gemini import GeminiGenerativeModel

    name = model_name or os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)
    _configure_gemini()
    model = GeminiGenerativeModel(model_name=name)
    # GeminiGenerativeModel.__init__ re-calls configure(api_key=...); restore endpoint
    _configure_gemini()
    return model


class _OllamaGenerativeModel(OllamaGenerativeModel):
    """Ollama wrapper compatible with newer ollama Python client list() shape."""

    def check_and_pull_model(self) -> None:
        response = self.client.list()
        models = getattr(response, "models", None)
        if models is None and isinstance(response, dict):
            models = response.get("models", [])
        available: list[str] = []
        for m in models or []:
            if isinstance(m, dict):
                name = m.get("model") or m.get("name")
            else:
                name = getattr(m, "model", None) or getattr(m, "name", None)
            if name:
                available.append(name)
                # Also accept bare name without tag if list returns :latest
                if ":" in name:
                    available.append(name.split(":", 1)[0])

        if self.model_name in available:
            logger.info("Ollama model '%s' is already available.", self.model_name)
            return

        logger.info("Pulling Ollama model '%s'...", self.model_name)
        try:
            self.client.pull(self.model_name)
            logger.info("Ollama model '%s' pulled successfully.", self.model_name)
        except Exception as e:
            logger.error("Failed to pull Ollama model '%s': %s", self.model_name, e)
            raise


def _ollama_model(model_name: str | None = None) -> OllamaGenerativeModel:
    name = model_name or os.getenv("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL)
    host = os.getenv("OLLAMA_HOST", DEFAULT_OLLAMA_HOST).strip() or None
    return _OllamaGenerativeModel(model_name=name, host=host)


def get_generative_model(
    model_name: str | None = None,
    provider: str | None = None,
) -> Union[GenerativeModel, OllamaGenerativeModel]:
    """Return a generative model.

    provider: 'ollama' | 'gemini' — overrides LLM_PROVIDER when set.
    """
    chosen = (
        provider
        or os.getenv("LLM_PROVIDER")
        or os.getenv("LLM_BACKEND")
        or "ollama"
    ).strip().lower()

    if chosen in ("gemini", "google"):
        return _gemini_model(model_name)
    if chosen in ("ollama", "local", "llama", "llama3"):
        return _ollama_model(model_name)

    raise ValueError(
        f"Unsupported LLM provider={chosen!r}. Use 'ollama' or 'gemini'."
    )


def list_chat_llms() -> list[dict]:
    """Catalog of chat LLMs the UI can pick from."""
    ollama_model = os.getenv("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL)
    gemini_model = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)
    default_provider = (
        os.getenv("LLM_PROVIDER") or os.getenv("LLM_BACKEND") or "ollama"
    ).strip().lower()
    if default_provider in ("google",):
        default_provider = "gemini"
    if default_provider in ("local", "llama", "llama3"):
        default_provider = "ollama"

    return [
        {
            "id": "ollama",
            "provider": "ollama",
            "label": "Llama (Ollama)",
            "model": ollama_model,
            "description": f"Local · {ollama_model}",
            "default": default_provider == "ollama",
        },
        {
            "id": "gemini",
            "provider": "gemini",
            "label": "Gemini",
            "model": gemini_model,
            "description": f"Cloud · {gemini_model}",
            "default": default_provider == "gemini",
        },
    ]
