"""Keyless web image search and safe image download for the modal browser."""

from __future__ import annotations

import html
import json
import re
import ssl
import threading
import urllib.parse
import urllib.request
from typing import Any

from app.image_ops import ITEM_MASTER_SIZE, load_image_for_editor, process_quick_add_bytes

MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024
DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)


def _ssl_context() -> ssl.SSLContext:
    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def _is_http_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
        return parsed.scheme in ("http", "https") and bool(parsed.netloc)
    except Exception:
        return False


def parse_bing_images_html(body: str) -> list[dict[str, Any]]:
    """Extract image results from Bing Images async HTML response."""
    matches = re.findall(r'm="(\{.*?\})"', body)
    results: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for raw in matches:
        try:
            obj = json.loads(html.unescape(raw))
        except Exception:
            continue
        murl = str(obj.get("murl") or "").strip()
        turl = str(obj.get("turl") or "").strip()
        title = str(obj.get("t") or "").strip()
        purl = str(obj.get("purl") or "").strip()
        if not (_is_http_url(murl) and _is_http_url(turl)):
            continue
        if murl in seen_urls:
            continue
        seen_urls.add(murl)
        results.append({
            "imageUrl": murl,
            "thumbUrl": turl,
            "title": title or "Изображение",
            "pageUrl": purl if _is_http_url(purl) else "",
        })
    return results


def _search_bing_images(query: str, offset: int = 1, count: int = 30) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({
        "q": query,
        "first": max(1, int(offset)),
        "count": max(1, min(50, int(count))),
        "adlt": "moderate",
    })
    url = f"https://www.bing.com/images/async?{params}"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": DEFAULT_USER_AGENT,
            "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
        },
    )
    ctx = _ssl_context()
    with urllib.request.urlopen(req, timeout=12.0, context=ctx) as resp:
        body = resp.read().decode("utf-8", errors="replace")
    return parse_bing_images_html(body)


def _search_wikimedia_images(query: str, limit: int = 24) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({
        "action": "query",
        "format": "json",
        "generator": "search",
        "gsrnamespace": 6,
        "gsrsearch": query,
        "gsrlimit": limit,
        "prop": "imageinfo",
        "iiprop": "url|mime",
        "iiurlwidth": 400,
    })
    url = f"https://commons.wikimedia.org/w/api.php?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": "TierlistMaker/1.1"})
    ctx = _ssl_context()
    with urllib.request.urlopen(req, timeout=12.0, context=ctx) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    pages = (data.get("query") or {}).get("pages") or {}
    results: list[dict[str, Any]] = []
    for page in pages.values():
        infos = page.get("imageinfo") or []
        if not infos:
            continue
        info = infos[0]
        mime = str(info.get("mime") or "")
        if not mime.startswith("image/") or "svg" in mime:
            continue
        full_url = str(info.get("url") or "")
        thumb_url = str(info.get("thumburl") or full_url)
        if _is_http_url(full_url) and _is_http_url(thumb_url):
            title = str(page.get("title") or "").replace("File:", "")
            results.append({
                "imageUrl": full_url,
                "thumbUrl": thumb_url,
                "title": title or "Изображение",
                "pageUrl": "",
            })
    return results


def search_images(query: str, offset: int = 1, count: int = 30) -> dict[str, Any]:
    """Search images by query (or return direct URL if user pasted an image link)."""
    clean_query = str(query or "").strip()
    if not clean_query:
        return {"ok": False, "error": "Введите поисковый запрос", "results": []}

    if _is_http_url(clean_query):
        return {
            "ok": True,
            "query": clean_query,
            "results": [
                {
                    "imageUrl": clean_query,
                    "thumbUrl": clean_query,
                    "title": "Прямая ссылка на изображение",
                    "pageUrl": clean_query,
                }
            ],
            "nextOffset": None,
            "hasMore": False,
        }

    try:
        items = _search_bing_images(clean_query, offset=offset, count=count)
        if not items and offset == 1:
            items = _search_wikimedia_images(clean_query, limit=min(count, 24))
        next_offset = offset + len(items) if items else None
        return {
            "ok": True,
            "query": clean_query,
            "results": items,
            "nextOffset": next_offset,
            "hasMore": len(items) >= 12,
        }
    except Exception as exc:
        try:
            items = _search_wikimedia_images(clean_query, limit=min(count, 24))
            if items:
                return {
                    "ok": True,
                    "query": clean_query,
                    "results": items,
                    "nextOffset": None,
                    "hasMore": False,
                }
        except Exception:
            pass
        return {
            "ok": False,
            "error": f"Не удалось выполнить поиск: {exc}",
            "results": [],
        }


class DownloadCancelledError(Exception):
    """Raised when an in-flight web image download is cancelled by the user."""


def _read_url_bytes(
    url: str,
    timeout: float = 15.0,
    cancel_event: threading.Event | None = None,
) -> bytes:
    if not _is_http_url(url):
        raise ValueError("Разрешены только http/https ссылки")
    if cancel_event and cancel_event.is_set():
        raise DownloadCancelledError("Загрузка отменена")
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": DEFAULT_USER_AGENT,
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        },
    )
    ctx = _ssl_context()
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        chunks: list[bytes] = []
        total = 0
        while True:
            if cancel_event and cancel_event.is_set():
                raise DownloadCancelledError("Загрузка отменена")
            chunk = resp.read(64 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_DOWNLOAD_BYTES:
                raise ValueError("Размер изображения превышает допустимый лимит (15 МБ)")
            chunks.append(chunk)
        return b"".join(chunks)


def _download_and_transform(
    image_url: str,
    fallback_url: str,
    transform_fn,
    cancel_event: threading.Event | None = None,
) -> tuple[Any, bool]:
    last_err: Exception | None = None
    candidates = [u for u in (image_url, fallback_url) if u and _is_http_url(u)]
    unique_candidates = list(dict.fromkeys(candidates))
    if not unique_candidates:
        raise ValueError("Некорректная ссылка на изображение")

    for idx, url in enumerate(unique_candidates):
        if cancel_event and cancel_event.is_set():
            raise DownloadCancelledError("Загрузка отменена")
        try:
            has_more_candidates = idx < len(unique_candidates) - 1
            raw_bytes = _read_url_bytes(
                url,
                timeout=6.0 if has_more_candidates else 10.0,
                cancel_event=cancel_event,
            )
            if cancel_event and cancel_event.is_set():
                raise DownloadCancelledError("Загрузка отменена")
            return transform_fn(raw_bytes), idx > 0
        except DownloadCancelledError:
            raise
        except Exception as exc:
            last_err = exc

    raise RuntimeError(f"Не удалось загрузить выбранное изображение: {last_err}")


def download_image_for_editor(
    image_url: str,
    fallback_url: str = "",
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Download an image URL (with fallback to thumbnail) and prepare for the item editor."""
    try:
        image_info, used_fallback = _download_and_transform(
            image_url, fallback_url, load_image_for_editor, cancel_event=cancel_event
        )
        return {
            "ok": True,
            "image": image_info,
            "usedFallback": used_fallback,
        }
    except DownloadCancelledError:
        return {"ok": False, "cancelled": True, "error": "Загрузка отменена"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def download_image_for_quick_add(
    image_url: str,
    fallback_url: str = "",
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Download an image URL (with fallback) and center-crop to uniform square size."""
    try:
        data_url, used_fallback = _download_and_transform(
            image_url,
            fallback_url,
            lambda raw: process_quick_add_bytes(raw, target_size=ITEM_MASTER_SIZE),
            cancel_event=cancel_event,
        )
        return {
            "ok": True,
            "dataUrl": data_url,
            "usedFallback": used_fallback,
        }
    except DownloadCancelledError:
        return {"ok": False, "cancelled": True, "error": "Загрузка отменена"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
