"""LLM factory — Gemini via graphrag_sdk."""
import os
import warnings

# graphrag_sdk still imports deprecated google.generativeai; hide noisy FutureWarning
with warnings.catch_warnings():
    warnings.filterwarnings(
        "ignore",
        message=r".*google\.generativeai.*",
        category=FutureWarning,
    )
    from google.generativeai import configure
    from graphrag_sdk.models.gemini import GeminiGenerativeModel

# Default public Gemini API host (override with GEMINI_API_ENDPOINT)
DEFAULT_GEMINI_ENDPOINT = "generativelanguage.googleapis.com"
DEFAULT_GEMINI_MODEL = "gemini-2.0-flash"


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
    api_key = _api_key()
    endpoint = os.getenv("GEMINI_API_ENDPOINT", DEFAULT_GEMINI_ENDPOINT).strip()
    # Strip scheme if user pasted a full URL
    endpoint = endpoint.replace("https://", "").replace("http://", "").rstrip("/")
    kwargs = {"api_key": api_key}
    if endpoint:
        kwargs["client_options"] = {"api_endpoint": endpoint}
    configure(**kwargs)


def get_generative_model(model_name: str | None = None) -> GeminiGenerativeModel:
    """Return a Gemini model for ontology / KG / chat."""
    name = model_name or os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)
    _configure_gemini()
    model = GeminiGenerativeModel(model_name=name)
    # GeminiGenerativeModel.__init__ re-calls configure(api_key=...); restore endpoint
    _configure_gemini()
    return model
