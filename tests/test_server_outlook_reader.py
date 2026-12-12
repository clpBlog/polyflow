import json
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "bridge"))

import server_outlook_reader as reader  # noqa: E402


class TestServerOutlookReader(unittest.TestCase):
    def test_clean_body_text_strips_html_and_preserves_paragraphs(self):
        raw_html = (
            "<html><head><style>.x{color:red}</style></head><body>"
            "<p>Dear Students,</p>"
            "<div>Essential Rules &amp; Support Information<br>Room PQ304</div>"
            "<script>alert('ignore')</script>"
            "<p>Best regards,<br/>Academic Registry</p>"
            "</body></html>"
        )
        cleaned = reader.clean_body_text(raw_html)
        self.assertIn("Dear Students,", cleaned)
        self.assertIn("Essential Rules & Support Information\nRoom PQ304", cleaned)
        self.assertIn("Best regards,\nAcademic Registry", cleaned)
        self.assertNotIn("alert", cleaned)
        self.assertNotIn("<p>", cleaned)

    def test_normalize_owa_payload_encodes_item_ids_and_extracts_full_bodies(self):
        item_id = "AAMkAD123+abc/def=="
        conv_id = "AAQkAD999/conv=="
        payload = {
            "origin": "https://outlook.office.com",
            "limit": 30,
            "mode": "owa",
            "items": [
                {
                    "ItemId": {"Id": item_id},
                    "ConversationId": {"Id": conv_id},
                    "Subject": "  AR Notice: Semester One Examinations  ",
                    "DateTimeReceived": "2026-12-09T10:30:00+08:00",
                    "Preview": "Short preview line",
                    "IsRead": False,
                    "Importance": "High",
                    "Flag": {"FlagStatus": "Flagged"},
                    "From": {
                        "Mailbox": {
                            "Name": "Academic Registry",
                            "EmailAddress": "ar.notice@polyu.edu.hk",
                        }
                    },
                }
            ],
            "bodies": {
                item_id: "<div>Full examination schedule and venue rules.</div><p>Bring student ID card.</p>"
            },
        }
        out = reader.normalize_payload(payload)
        self.assertEqual(out["method"], "python-owa")
        self.assertEqual(out["stats"]["total"], 1)
        self.assertEqual(out["stats"]["withBody"], 1)
        mail = out["mails"][0]
        self.assertEqual(mail["title"], "AR Notice: Semester One Examinations")
        self.assertEqual(mail["sender"], "Academic Registry <ar.notice@polyu.edu.hk>")
        self.assertEqual(mail["date"], "2026-12-09T02:30:00Z")
        self.assertEqual(mail["coverage"], "body")
        self.assertIn("Full examination schedule and venue rules.", mail["body"])
        self.assertIn("Bring student ID card.", mail["body"])
        self.assertEqual(mail["sourceKey"], f"outlook:https://outlook.office.com:{item_id}")
        self.assertEqual(mail["conversationKey"], f"outlook:https://outlook.office.com:{conv_id}")
        self.assertEqual(
            mail["sourceURL"],
            "https://outlook.office.com/mail/inbox/id/AAMkAD123%2Babc%2Fdef%3D%3D",
        )

    def test_rejects_disallowed_origins_and_invalid_limits(self):
        with self.assertRaises(ValueError):
            reader.normalize_payload({"origin": "https://evil.example.com", "limit": 30, "items": []})
        with self.assertRaises(ValueError):
            reader.normalize_payload({"origin": "https://outlook.office.com", "limit": 15, "items": []})

    def test_one_verified_detail_preserves_literal_text_and_uses_utf16_limit(self):
        origin = "https://outlook.office.com"
        # The rendered reading pane is already plain text, including quoted HTML lessons.
        text = "题目：<div> &amp; <br>\n" + "🙂" * 260000 + "\n最后一段"
        mail = {"id": "list_17", "title": "邮件", "coverage": "body", "sourceOrigin": origin,
                "sourceKey": "dom_older", "body": text, "preview": "卡片预览"}
        result = reader.normalize_payload({"origin": origin, "mode": "detail", "mail": mail})["mails"][0]
        self.assertEqual(result["body"], text)
        self.assertTrue(result["bodyComplete"])
        self.assertEqual(result["sourceKey"], "dom_older")
        for overrides in ({"body": ""}, {"coverage": "preview"}, {"body": "🙂" * 262145},
                          {"sourceOrigin": "https://outlook.live.com"},
                          {"sourceURL": "https://wrong.invalid/mail/id/test"}):
            with self.subTest(fields=overrides.keys()), self.assertRaises(ValueError):
                reader.normalize_payload({"origin": origin, "mode": "detail", "mail": {**mail, **overrides}})

    def test_cli_stdin_and_unix_socket_modes(self):
        script = ROOT / "bridge" / "server_outlook_reader.py"
        sample = {
            "origin": "https://outlook.cloud.microsoft",
            "limit": 30,
            "mode": "owa",
            "items": [{"ItemId": {"Id": "msg-1"}, "Subject": "Hello", "Preview": "World"}],
            "bodies": {"msg-1": "Full body text from Python"},
        }
        proc = subprocess.run(
            [sys.executable, "-I", str(script)],
            input=json.dumps(sample).encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=True,
        )
        parsed = json.loads(proc.stdout.decode("utf-8"))
        self.assertEqual(parsed["mails"][0]["body"], "Full body text from Python")

        # Use /tmp directly so macOS's 104-byte AF_UNIX path limit is never exceeded.
        with tempfile.TemporaryDirectory(dir="/tmp", prefix="pf-sock-") as tmp:
            sock_path = str(Path(tmp) / "c.sock")
            server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            server.bind(sock_path)
            server.listen(1)

            def serve_once():
                conn, _ = server.accept()
                with conn:
                    req = conn.recv(4096).decode("utf-8", errors="replace")
                    self.assertIn("POST /outlook/crawl HTTP/1.1", req)
                    body_bytes = json.dumps({"mails": parsed["mails"], "note": "ok"}).encode("utf-8")
                    resp = (
                        b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
                        + f"Content-Length: {len(body_bytes)}\r\n\r\n".encode("ascii")
                        + body_bytes
                    )
                    conn.sendall(resp)
                server.close()

            thread = threading.Thread(target=serve_once, daemon=True)
            thread.start()
            sock_result = reader.crawl_via_unix_socket(sock_path, 30, timeout=5.0)
            thread.join(timeout=5.0)
            self.assertEqual(sock_result["mails"][0]["body"], "Full body text from Python")


if __name__ == "__main__":
    unittest.main()
