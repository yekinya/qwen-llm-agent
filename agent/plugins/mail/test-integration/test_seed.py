import collections
from datetime import datetime, timedelta, timezone
from email.parser import BytesParser
from email.policy import SMTP
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import greenmail as gm

END = datetime(2026, 12, 19, tzinfo=timezone.utc)


class SeedTests(unittest.TestCase):
    def test_only_loopback_and_four_ports(self):
        command = gm.server_command()
        self.assertEqual(command[-2:], ["-jar", str(gm.JAR)])
        self.assertIn("-Dgreenmail.users.login=email", command)
        self.assertIn("-Dgreenmail.users=owner:test-pass@example.org,"
                      "colleague:test-pass@example.org,news:test-pass@example.com", command)
        self.assertEqual([opt for opt in command if ".port=" in opt], [
            "-Dgreenmail.smtp.port=3025", "-Dgreenmail.smtps.port=3465",
            "-Dgreenmail.imap.port=3143", "-Dgreenmail.imaps.port=3993"])
        self.assertTrue(all(opt.endswith("=127.0.0.1") for opt in command if ".hostname=" in opt))
        self.assertFalse(any(".setup." in opt for opt in command))

    @patch.object(gm, "PID")
    @patch.object(gm.os, "kill")
    @patch.object(gm.subprocess, "run")
    def test_stop_never_signals_reused_pid(self, ps, kill, pid_file):
        pid_file.read_text.return_value = "1234"
        ps.return_value.returncode = 0
        ps.return_value.stdout = "java -jar unrelated.jar"
        with self.assertRaises(RuntimeError):
            gm.stop()
        kill.assert_called_once_with(1234, 0)
        pid_file.unlink.assert_not_called()

    @patch.object(gm, "status")
    @patch.object(gm.smtplib, "SMTP")
    @patch.object(gm.time, "sleep", side_effect=KeyboardInterrupt)
    def test_live_sends_one_then_waits(self, sleep, smtp, _status):
        with self.assertRaises(KeyboardInterrupt):
            gm.live()
        smtp.assert_called_once_with("127.0.0.1", 3025, local_hostname="localhost", timeout=10)
        send = smtp.return_value.__enter__.return_value.send_message
        send.assert_called_once()
        self.assertEqual(send.call_args.args[0]["To"], "owner@example.org")
        sleep.assert_called_once_with(30)

    def test_repeatable_including_mime_boundaries(self):
        def snapshot():
            return [(folder, date, flags, msg.as_bytes())
                    for folder, date, flags, msg in gm.fixtures(25, END)]
        self.assertEqual(snapshot(), snapshot())

    def test_distribution(self):
        rows = list(gm.fixtures(300, END))
        counts = collections.Counter(row[0] for row in rows)
        self.assertEqual(set(counts), {"INBOX", *gm.FOLDERS})
        self.assertEqual(counts["INBOX"], 240)
        self.assertGreaterEqual(counts["Junk"], 3)
        self.assertEqual(rows[0][1], END - timedelta(days=729))
        self.assertEqual(rows[-1][1], END)
        self.assertEqual(len({m["Message-ID"] for _, _, _, m in rows}), 300)
        for (_, date, _, msg), (_, following, _, _) in zip(rows, rows[1:]):
            self.assertEqual(date, msg["Date"].datetime)
            self.assertAlmostEqual((following-date).total_seconds(), 729*86400/299, delta=1)

    def test_modified_utf7(self):
        self.assertEqual(gm.imap_name("업무/2026"), "&xcW7NA-/2026")
        self.assertEqual(gm.imap_name("A&B"), "A&-B")
        self.assertEqual(gm.imap_name("업무.회의").count("."), 1)
        for name in gm.FOLDERS:
            self.assertTrue(gm.imap_name(name).isascii())

    def test_thread_and_encoded_headers(self):
        wire = [m.as_bytes() for _, _, _, m in gm.fixtures(4, END)]
        self.assertTrue(all(raw.isascii() for raw in wire))
        self.assertIn(b"from: =?utf-8?", wire[0].lower())
        messages = [BytesParser(policy=SMTP).parsebytes(raw) for raw in wire]
        head = messages[0]
        self.assertEqual(head["From"].addresses[0].display_name, "김동료")
        self.assertEqual(len(head["Cc"].addresses), 2)
        self.assertIsNone(head["References"])
        self.assertIsNone(head["In-Reply-To"])
        for pos, reply in enumerate(messages[1:], 1):
            self.assertEqual(reply["Subject"], "Re: " + head["Subject"])
            self.assertEqual(reply["In-Reply-To"], messages[pos-1]["Message-ID"])
            self.assertEqual(reply["References"].split(), [m["Message-ID"] for m in messages[:pos]])

    def test_html_cid_plain_and_attachments(self):
        messages = [BytesParser(policy=SMTP).parsebytes(m.as_bytes())
                    for _, _, _, m in gm.fixtures(21, END)]
        self.assertEqual(messages[1].get_content_type(), "text/plain")
        html = messages[0].get_body(("html",)).get_content()
        self.assertIn("<table>", html)
        self.assertIn("https://example.com/pixel.png", html)
        image, = [p for p in messages[0].walk() if p.get_content_disposition() == "inline"]
        self.assertIn('src="cid:' + image["Content-ID"].strip("<>") + '"', html)
        self.assertTrue(image.get_payload(decode=True).startswith(b"\x89PNG"))
        files = [p for m in messages for p in m.walk() if p.is_attachment()]
        self.assertEqual({Path(p.get_filename()).suffix for p in files},
                         {".hwp", ".docx", ".pdf", ".png", ".xlsx", ".zip"})
        self.assertTrue(all(0 < len(p.get_payload(decode=True)) < 1024 for p in files))

    @patch.object(gm, "status")
    @patch.object(gm.imaplib, "IMAP4")
    def test_create_and_append(self, imap, _status):
        client = imap.return_value.__enter__.return_value
        client.create.return_value = ("OK", [])
        client.append.return_value = ("OK", [])
        gm.seed(25)
        imap.assert_called_once_with("127.0.0.1", 3143, timeout=15)
        client.create.assert_any_call("&xcW7NA-/2026")
        self.assertEqual(client.create.call_count, len(gm.FOLDERS))
        self.assertEqual(client.append.call_count, 25)
        for call in client.append.call_args_list:
            _, _, date, raw = call.args
            self.assertEqual(BytesParser(policy=SMTP).parsebytes(raw)["Date"].datetime, date)


if __name__ == "__main__":
    unittest.main()
