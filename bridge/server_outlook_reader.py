#!/usr/bin/env python3
"""Crawl and normalize Outlook Web inbox messages and full plain-text bodies for PolyFlow.

Supports these execution modes:
1. Stdin JSON normalization (`python3 -I bridge/server_outlook_reader.py`):
   Accepts raw OWA `FindItem` + `GetItem` payloads (or fallback DOM rows) from the
   authenticated browser session, cleans HTML/plain-text bodies, normalizes timestamps,
   senders and Outlook deep links, and emits PolyFlow Mail Reader records.
2. Direct Unix-socket CLI crawler (`python3 bridge/server_outlook_reader.py --socket PATH --limit 30`):
   Drives `/outlook/crawl` over the private browser control socket for scheduled or CLI crawls.
3. Single saved message (`--socket PATH --detail`):
   Takes its saved locator on stdin, requests the matched reading pane and normalizes its full text.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import http.client
import json
import re
import socket
import sys
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote, urlsplit

OWA_ORIGINS = frozenset({
    "https://outlook.office.com",
    "https://outlook.office365.com",
    "https://outlook.live.com",
    "https://outlook.cloud.microsoft",
})
ALLOWED_LIMITS = (30, 100, 200)
INPUT_LIMIT = 15 * 1024 * 1024
MAX_TITLE_CHARS = 2000
MAX_SENDER_CHARS = 500
MAX_PREVIEW_CHARS = 6000
MAX_BODY_CHARS = 38000
MAX_DETAIL_UNITS = 512 * 1024

BLOCK_TAG_RE = re.compile(r"</?(?:p|div|li|tr|h[1-6]|blockquote|section|article|header|footer|pre|hr|table|ul|ol)\b[^>]*>", re.I)
BR_TAG_RE = re.compile(r"<br\s*/?>", re.I)
STRIP_BLOCK_RE = re.compile(r"<(script|style|head|title|svg|noscript)[^>]*>.*?</\1>", re.I | re.S)
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
ANY_TAG_RE = re.compile(r"<[^>]+>")
HTML_HINT_RE = re.compile(r"</?(?:p|div|br|span|table|html|body|a|li|tr|td|h[1-6]|blockquote|img|font|meta)\b", re.I)


def clean_inline(value: Any, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    cleaned = value.replace("\u00a0", " ").replace("\u200b", "")
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()[:limit]


def clean_body_text(value: Any, limit: int = MAX_BODY_CHARS) -> str:
    """Convert raw plain-text or HTML email content into clean readable paragraphs."""
    if not isinstance(value, str) or not value:
        return ""
    text = value
    if "<" in text and HTML_HINT_RE.search(text):
        text = COMMENT_RE.sub(" ", text)
        text = STRIP_BLOCK_RE.sub(" ", text)
        text = BR_TAG_RE.sub("\n", text)
        text = BLOCK_TAG_RE.sub("\n", text)
        text = ANY_TAG_RE.sub(" ", text)
        text = html.unescape(text)
    else:
        text = html.unescape(text) if "&nbsp;" in text or "&#" in text else text
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\u00a0", " ").replace("\u200b", "")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()[:limit]


def normalize_iso_date(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        return ""
    raw = value.strip()
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    except ValueError:
        return clean_inline(raw, 160)


def validate_origin(origin: Any) -> str:
    if not isinstance(origin, str):
        raise ValueError("Invalid Outlook origin")
    parsed = urlsplit(origin)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or origin != f"https://{parsed.netloc}"
        or origin not in OWA_ORIGINS
    ):
        raise ValueError("Disallowed Outlook origin")
    return origin


def format_sender(item: dict[str, Any]) -> str:
    for field in ("From", "Sender"):
        holder = item.get(field)
        mailbox = holder.get("Mailbox") if isinstance(holder, dict) else None
        if isinstance(mailbox, dict):
            name = clean_inline(mailbox.get("Name"), 200)
            email = clean_inline(mailbox.get("EmailAddress"), 240)
            if name and email and name.lower() != email.lower() and "@" in email:
                return f"{name} <{email}>"[:MAX_SENDER_CHARS]
            if name or email:
                return (name or email)[:MAX_SENDER_CHARS]
    return ""


def is_flagged(item: dict[str, Any]) -> bool:
    flag = item.get("Flag")
    status = flag.get("FlagStatus") if isinstance(flag, dict) else item.get("FlagStatus")
    return status == "Flagged"


def safe_outlook_url(origin: str, raw_url: Any, item_id: str = "") -> str:
    if isinstance(raw_url, str) and raw_url:
        parsed = urlsplit(raw_url)
        if (
            f"{parsed.scheme}://{parsed.netloc}" == origin
            and not parsed.username
            and not parsed.password
            and re.fullmatch(r"/mail/(?:[^/?#]+/)*(?:id|deeplink/read)/[^/]+/?", parsed.path, re.I)
        ):
            return f"{origin}{parsed.path}"
    if item_id:
        encoded = quote(item_id, safe="")
        if encoded and "/" not in encoded:
            return f"{origin}/mail/inbox/id/{encoded}"
    return ""


def capture_hash(seed: str) -> str:
    return "capture:" + hashlib.sha256(seed.encode("utf-8")).hexdigest()


def normalize_owa_items(origin: str, items: list[Any], bodies: dict[str, Any], limit: int, now_iso: str) -> list[dict[str, Any]]:
    seen: set[str] = set()
    mails: list[dict[str, Any]] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        item_id_obj = raw.get("ItemId")
        item_id = item_id_obj.get("Id").strip() if isinstance(item_id_obj, dict) and isinstance(item_id_obj.get("Id"), str) else ""
        conv_obj = raw.get("ConversationId")
        conv_id = conv_obj.get("Id").strip() if isinstance(conv_obj, dict) and isinstance(conv_obj.get("Id"), str) else ""

        subject = clean_inline(raw.get("Subject"), MAX_TITLE_CHARS) or "（无主题）"
        sender = format_sender(raw)
        received = normalize_iso_date(raw.get("DateTimeReceived"))
        preview = clean_body_text(raw.get("Preview"), MAX_PREVIEW_CHARS)
        raw_body = bodies.get(item_id, "") if item_id and isinstance(bodies, dict) else ""
        if not raw_body and isinstance(raw.get("Body"), dict):
            raw_body = raw["Body"].get("Value", "")
        body = clean_body_text(raw_body, MAX_BODY_CHARS)

        source_key = f"outlook:{origin}:{item_id}" if item_id else capture_hash(f"{origin}\x1f{subject}\x1f{sender}\x1f{received}\x1f{preview}")
        if source_key in seen:
            continue
        seen.add(source_key)

        record: dict[str, Any] = {
            "sourceKey": source_key,
            "sourceOrigin": origin,
            "title": subject,
            "subject": subject,
            "sender": sender,
            "date": received,
            "preview": preview or (body[:400] if body else ""),
            "body": body,
            "coverage": "body" if body else "preview",
            "capturedAt": now_iso,
            "unread": raw.get("IsRead") is False,
            "flagged": is_flagged(raw),
            "important": raw.get("Importance") == "High",
        }
        source_url = safe_outlook_url(origin, "", item_id)
        if source_url:
            record["sourceURL"] = source_url
        if conv_id:
            record["conversationKey"] = f"outlook:{origin}:{conv_id}"
        mails.append(record)
        if len(mails) >= limit:
            break
    return mails


def normalize_dom_items(origin: str, rows: list[Any], limit: int, now_iso: str) -> list[dict[str, Any]]:
    seen: set[str] = set()
    mails: list[dict[str, Any]] = []
    for raw in rows:
        if not isinstance(raw, dict):
            continue
        title = clean_inline(raw.get("title") or raw.get("subject"), MAX_TITLE_CHARS)
        preview = clean_body_text(raw.get("preview"), MAX_PREVIEW_CHARS)
        body = clean_body_text(raw.get("body"), MAX_BODY_CHARS)
        if not title and not preview and not body:
            continue
        title = title or clean_inline((preview or body).split("\n")[0], 220) or "（无主题）"
        sender = clean_inline(raw.get("sender"), MAX_SENDER_CHARS)
        received = normalize_iso_date(raw.get("date"))
        raw_key = raw.get("sourceKey") if isinstance(raw.get("sourceKey"), str) else ""
        if raw_key.startswith(f"outlook:{origin}:") and len(raw_key) <= 4000:
            source_key = raw_key
        else:
            source_key = capture_hash(raw_key or f"{origin}\x1f{title}\x1f{sender}\x1f{received}\x1f{preview}")
        if source_key in seen:
            continue
        seen.add(source_key)

        record: dict[str, Any] = {
            "sourceKey": source_key,
            "sourceOrigin": origin,
            "title": title,
            "subject": clean_inline(raw.get("subject"), MAX_TITLE_CHARS) or title,
            "sender": sender,
            "date": received,
            "preview": preview,
            "body": body,
            "coverage": "body" if body else "preview",
            "capturedAt": now_iso,
        }
        for flag_name in ("unread", "flagged", "important"):
            if isinstance(raw.get(flag_name), bool):
                record[flag_name] = raw[flag_name]
        source_url = safe_outlook_url(origin, raw.get("sourceURL"))
        if source_url:
            record["sourceURL"] = source_url
        mails.append(record)
        if len(mails) >= limit:
            break
    return mails


class DetailFailure(ValueError):
    """Only a local error code is returned to the caller, never browser content."""


def normalize_detail(origin: str, mail: Any) -> dict[str, Any]:
    """Project only a verified reading-pane body. DOM innerText is already plain text."""
    if not isinstance(mail, dict) or mail.get("sourceOrigin") != origin:
        raise DetailFailure("OUTLOOK_DETAIL_MISMATCH")
    body = mail.get("body")
    if mail.get("coverage") != "body" or not isinstance(body, str) or not body.strip():
        raise DetailFailure("OUTLOOK_NO_BODY")
    if len(body.encode("utf-16-le")) // 2 > MAX_DETAIL_UNITS:
        raise DetailFailure("OUTLOOK_BODY_LIMIT")
    if mail.get("sourceURL") and not safe_outlook_url(origin, mail["sourceURL"]):
        raise DetailFailure("OUTLOOK_DETAIL_MISMATCH")
    record = {key: mail[key] for key in ("id", "title", "subject", "sender", "date", "preview", "sourceKey", "sourceURL")
              if isinstance(mail.get(key), str)}
    record.update(sourceOrigin=origin, coverage="body", bodyComplete=True,
                  body=body.replace("\r\n", "\n").replace("\r", "\n").strip())
    return {"mails": [record], "method": "python-detail", "note": "已从匹配的邮件阅读窗读取原文。"}


def normalize_payload(payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Expected payload object")
    origin = validate_origin(payload.get("origin"))
    if payload.get("mode") == "detail":
        return normalize_detail(origin, payload.get("mail"))
    limit = payload.get("limit", 30)
    if not isinstance(limit, int) or isinstance(limit, bool) or limit not in ALLOWED_LIMITS:
        raise ValueError("Invalid crawl limit")
    mode = payload.get("mode", "owa")
    now_iso = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")

    if mode == "owa":
        items = payload.get("items")
        bodies = payload.get("bodies") or {}
        if not isinstance(items, list) or not isinstance(bodies, dict):
            raise ValueError("Invalid OWA items or bodies")
        mails = normalize_owa_items(origin, items, bodies, limit, now_iso)
        method = "python-owa"
    elif mode == "dom":
        rows = payload.get("items")
        if not isinstance(rows, list):
            raise ValueError("Invalid DOM rows")
        mails = normalize_dom_items(origin, rows, limit, now_iso)
        method = "python-dom"
    else:
        raise ValueError("Unsupported crawl mode")

    body_count = sum(1 for m in mails if m.get("coverage") == "body" and m.get("body"))
    preview_only = len(mails) - body_count
    if not mails:
        note = "收件箱当前没有可采集的邮件。"
    elif preview_only == 0:
        note = f"Python 已从收件箱顶部爬取最新 {len(mails)} 封邮件及完整原文。"
    elif body_count > 0:
        note = f"Python 已从收件箱顶部爬取最新 {len(mails)} 封邮件（{body_count} 封完整原文，{preview_only} 封预览）。"
    else:
        note = f"已从收件箱顶部采集最新 {len(mails)} 封邮件列表预览。"

    return {
        "mails": mails,
        "method": method,
        "fetchedAt": now_iso,
        "stats": {
            "requested": limit,
            "total": len(mails),
            "withBody": body_count,
            "previewOnly": preview_only,
        },
        "note": note,
    }


# Only these two operations can reach the private browser from this CLI.
def browser_socket_request(socket_path: str, route: str, payload: dict[str, Any],
                           timeout: float, response_limit: int) -> tuple[int, dict[str, Any]]:
    if route not in ("/outlook/crawl", "/outlook/detail"):
        raise ValueError("Unsupported browser route")
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(body) > 512 * 1024:
        raise ValueError("Request size limit")
    head = (f"POST {route} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n"
            f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n").encode("ascii")
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(timeout)
        client.connect(socket_path)
        client.sendall(head + body)
        with http.client.HTTPResponse(client) as response:
            response.begin()
            raw = response.read(response_limit + 1)
            if len(raw) > response_limit:
                raise ValueError("Response size limit")
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise ValueError("Invalid browser response")
            return response.status, parsed


def crawl_via_unix_socket(socket_path: str, limit: int, timeout: float = 115.0) -> dict[str, Any]:
    if limit not in ALLOWED_LIMITS:
        raise ValueError("Limit must be 30, 100 or 200")
    status, parsed = browser_socket_request(socket_path, "/outlook/crawl", {"limit": limit}, timeout, INPUT_LIMIT)
    if status != 200:
        raise RuntimeError(f"{status}:{parsed.get('code', 'BROWSER_UNAVAILABLE')}:{parsed.get('message', '')}")
    return parsed


LOCATOR_LIMITS = {"id": 240, "sourceOrigin": 256, "sourceKey": 50000, "sourceURL": 8192,
                  "title": 4000, "subject": 4000, "sender": 2000, "date": 1000, "preview": 40000}
DETAIL_BROWSER_CODES = frozenset("""
BROWSER_BUSY OUTLOOK_ROUTE OUTLOOK_LOGIN_REQUIRED OUTLOOK_BODY_MISSING OUTLOOK_BODY_AMBIGUOUS
OUTLOOK_BODY_LIMIT OUTLOOK_DETAIL_MISSING OUTLOOK_DETAIL_INCOMPLETE OUTLOOK_LIST_MISSING OUTLOOK_ORIGINAL_ROUTE OUTLOOK_SOURCE_ORIGIN
OUTLOOK_SOURCE_URL OUTLOOK_SOURCE_KEY OUTLOOK_NO_IDENTITY OUTLOOK_RETURN_LIST OUTLOOK_NONUNIQUE
OUTLOOK_LOADING OUTLOOK_SUBJECT_MISSING OUTLOOK_SEARCH_MISSING OUTLOOK_SEARCH_EMPTY OUTLOOK_TAB_REQUIRED
OUTLOOK_CRAWL_FAILED OUTLOOK_CHANGED
""".split())


def detail_via_unix_socket(socket_path: str, locator: Any) -> dict[str, Any]:
    if not isinstance(locator, dict) or not locator.keys() <= LOCATOR_LIMITS.keys():
        raise DetailFailure("OUTLOOK_NO_IDENTITY")
    for key, value in locator.items():
        if not isinstance(value, str) or len(value.encode("utf-16-le")) // 2 > LOCATOR_LIMITS[key]:
            raise DetailFailure("OUTLOOK_NO_IDENTITY")
    if not locator.get("id", "").strip() or not locator.get("title", "").strip():
        raise DetailFailure("OUTLOOK_NO_IDENTITY")
    source_key = locator.get("sourceKey", "")
    link = locator.get("sourceURL", "")
    key_origin = next((origin for origin in OWA_ORIGINS if source_key.startswith("outlook:" + origin + ":")), "")
    link_parts = urlsplit(link)
    origin = locator.get("sourceOrigin") or key_origin or f"{link_parts.scheme}://{link_parts.netloc}"
    if origin not in OWA_ORIGINS or (source_key.startswith("outlook:") and key_origin != origin):
        raise DetailFailure("OUTLOOK_SOURCE_ORIGIN")
    if link and not safe_outlook_url(origin, link):
        raise DetailFailure("OUTLOOK_SOURCE_URL")

    status, data = browser_socket_request(socket_path, "/outlook/detail", {"mail": locator}, 90.0, 8 * 1024 * 1024)
    if status != 200:
        code = data.get("code")
        if status == 409 and isinstance(code, str) and code in DETAIL_BROWSER_CODES:
            raise DetailFailure(code)
        raise DetailFailure("BROWSER_UNAVAILABLE")
    record = data.get("mail")
    if not isinstance(record, dict) or any(
        locator.get(key) and locator[key] != record.get(key) for key in ("id", "sourceKey", "sourceURL")
    ):
        raise DetailFailure("OUTLOOK_DETAIL_MISMATCH")
    return {"mail": normalize_detail(origin, record)["mails"][0]}


def main() -> None:
    parser = argparse.ArgumentParser(description="PolyFlow server Outlook Python crawler and normalizer")
    parser.add_argument("--socket", help="Unix domain socket path for polyflow-browser control.sock")
    parser.add_argument("--limit", type=int, choices=ALLOWED_LIMITS, default=30, help="Number of latest inbox emails to crawl")
    parser.add_argument("--detail", action="store_true", help="Read the single saved locator supplied on stdin")
    args = parser.parse_args()

    if args.detail:
        if not args.socket:
            parser.error("--detail requires --socket")
        try:
            raw = sys.stdin.buffer.read(512 * 1024 + 1)
            if len(raw) > 512 * 1024:
                raise DetailFailure("OUTLOOK_NO_IDENTITY")
            result = detail_via_unix_socket(args.socket, json.loads(raw))
        except (DetailFailure, OSError, ValueError, http.client.HTTPException, RecursionError) as exc:
            code = exc.args[0] if isinstance(exc, DetailFailure) else "BROWSER_UNAVAILABLE"
            json.dump({"code": code}, sys.stdout)
            sys.exit(1)
        json.dump(result, sys.stdout, ensure_ascii=False, separators=(",", ":"))
        return

    if args.socket:
        try:
            result = crawl_via_unix_socket(args.socket, args.limit)
        except Exception as exc:
            json.dump({"error": str(exc)}, sys.stdout, ensure_ascii=False)
            sys.exit(1)
        json.dump(result, sys.stdout, ensure_ascii=False, separators=(",", ":"))
        return

    try:
        raw = sys.stdin.buffer.read(INPUT_LIMIT + 1)
        if len(raw) > INPUT_LIMIT:
            raise ValueError("Input limit exceeded")
        result = normalize_payload(json.loads(raw))
        json.dump(result, sys.stdout, ensure_ascii=False, separators=(",", ":"))
    except (ValueError, TypeError, KeyError, OverflowError):
        sys.exit(1)


if __name__ == "__main__":
    main()
