from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Khotta"
    # Postgres in production (Neon / Supabase), SQLite locally.
    database_url: str = "sqlite:///./khotta.db"

    # Auth
    jwt_secret: str = "change-me-in-production-to-a-long-random-string"
    jwt_days: int = 30
    # People need this code to sign up. Keeps strangers out while it is just the team.
    invite_code: str = "khotta"
    # Sign in with Google (an OAuth web client id) and Apple (a Services ID). Empty hides the button.
    google_client_id: str = ""
    # The same Google web client's secret. Set it to let Google Classroom sync by itself every few hours.
    google_client_secret: str = ""
    apple_client_id: str = ""

    # AI (any OpenAI-compatible provider; defaults to Groq free tier)
    ai_api_key: str = ""
    ai_base_url: str = "https://api.groq.com/openai/v1"
    ai_chat_model: str = "openai/gpt-oss-120b"
    ai_stt_model: str = "whisper-large-v3"
    # The project designer: same strong model with more thinking, and a backup with its own rate limit
    ai_plan_model: str = "openai/gpt-oss-120b"
    ai_plan_fallback_model: str = "qwen/qwen3.8-27b"
    # Faster model for the live transcript while you talk (its own rate limit bucket)
    ai_stt_fast_model: str = "whisper-large-v3-turbo"
    # Claude as the brain (optional). When the key is set, Claude answers and Groq is the backup.
    anthropic_api_key: str = ""
    anthropic_fast_model: str = "claude-haiku-5-5"     # quick questions and edits
    anthropic_smart_model: str = "claude-sonnet-5-5"   # planning: files, repos, whole projects
    # Reads text from attached images
    ai_vision_model: str = "meta-llama/llama-4-scout-17b-16e-instruct"
    # Optional: lets the assistant read GitHub repos past the 60-an-hour anonymous limit
    github_token: str = ""
    # A GitHub OAuth App (callback /api/github/callback). Both set: people can connect their GitHub and get
    # issues assigned to them, review requests and mentions as tasks.
    github_client_id: str = ""
    github_client_secret: str = ""

    # Web push (generate with: python -m app.gen_vapid)
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = "mailto:admin@example.com"

    # Scheduler
    cron_secret: str = "change-me-too"
    run_scheduler: bool = False  # in-process loop, useful locally or on an always-on host
    roasts_enabled: bool = False  # roasts are paused ("coming soon"); set ROASTS_ENABLED=true to bring them back
    default_timezone: str = "Africa/Cairo"

    # Where the built frontend lives
    frontend_dist: str = "../frontend/dist"


@lru_cache
def get_settings() -> Settings:
    return Settings()
