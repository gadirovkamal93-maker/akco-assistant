from urllib.parse import quote
import httpx
from app.core.security import wrap_untrusted_data

HTTP_TIMEOUT = 10.0


async def get_weather(city: str) -> dict:
    """SAFE: Fetch current weather for a city using wttr.in (no API key required)."""
    clean_city = city.strip()
    if not clean_city:
        return {"ok": False, "error": "City name is required."}
    url = f"https://wttr.in/{quote(clean_city)}?format=j1"
    try:
        async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
            resp = await client.get(url, headers={"User-Agent": "AKCO-Assistant/0.1"})
            resp.raise_for_status()
            data = resp.json()
        current = data["current_condition"][0]
        summary = (
            f"City: {clean_city}\n"
            f"Temp: {current.get('temp_C')}°C (feels like {current.get('FeelsLikeC')}°C)\n"
            f"Condition: {current.get('weatherDesc', [{}])[0].get('value', '')}\n"
            f"Humidity: {current.get('humidity')}%, Wind: {current.get('windspeedKmph')} km/h"
        )
        return {"ok": True, "weather": wrap_untrusted_data("wttr.in", summary)}
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
        return {"ok": False, "error": f"Weather lookup failed: {exc}"}


async def search_knowledge(query: str, lang: str = "ru") -> dict:
    """SAFE: Fetch factual summary from Wikipedia for people, characters, or topics."""
    clean_q = query.strip()
    if not clean_q:
        return {"ok": False, "error": "Query is required."}
    safe_lang = "en" if lang.lower().startswith("en") else "ru"
    search_url = f"https://{safe_lang}.wikipedia.org/w/api.php"
    try:
        async with httpx.AsyncClient(timeout=HTTP_TIMEOUT, follow_redirects=True) as client:
            search_resp = await client.get(
                search_url,
                params={
                    "action": "query",
                    "list": "search",
                    "srsearch": clean_q,
                    "srlimit": 1,
                    "format": "json",
                },
                headers={"User-Agent": "AKCO-Assistant/0.1"},
            )
            search_resp.raise_for_status()
            hits = search_resp.json().get("query", {}).get("search", [])
            if not hits:
                return {"ok": False, "error": f"No encyclopedia entry found for '{clean_q}'."}
            title = hits[0]["title"]
            sum_url = f"https://{safe_lang}.wikipedia.org/api/rest_v1/page/summary/{quote(title.replace(' ', '_'))}"
            sum_resp = await client.get(sum_url, headers={"User-Agent": "AKCO-Assistant/0.1"})
            sum_resp.raise_for_status()
            page = sum_resp.json()
            extract = page.get("extract") or ""
            return {
                "ok": True,
                "title": title,
                "summary": wrap_untrusted_data(f"{safe_lang}.wikipedia.org", extract[:2500]),
            }
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        return {"ok": False, "error": f"Knowledge lookup failed: {exc}"}
