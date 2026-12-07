import os

from .base import ProviderUnavailable, VisionProvider  # noqa: F401


def get_provider() -> VisionProvider:
    name = os.environ.get("PS03_VISION_PROVIDER", "fixture").lower()
    if name == "gemini":
        from .gemini import GeminiProvider
        return GeminiProvider()
    from .fixture import FixtureProvider
    return FixtureProvider()
