"""All records and receipts in this test are synthetic."""
from pathlib import Path
import json
import socket
import sys
from unittest import TestCase, main
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from adapter import Destination
import relay


class Progress(TestCase):
    def setUp(self):
        self.target = Destination(3, "plan-uuid", "role", "codex:example")
        self.body = self.target.checkpoint("task-1", "a"*64, "progress", "Reviewing replies", 1700000000)
        self.report = dict(planId=3, planUuid="plan-uuid", type="role", project="Example",
                           sources=[dict(source="codex:example", allowStatus=0)])

    def test_source_and_identity(self):
        self.target.verify(self.report, "Example")
        for edit in (dict(planId=4), dict(planUuid="other"), dict(type="campaign"),
                     dict(project="Other"), dict(sources=[]), dict(sources=self.report["sources"]*2)):
            with self.assertRaises(ValueError):
                self.target.verify(dict(self.report, **edit), "Example")

    def test_private_fields_misdirection_and_status_denied(self):
        send = Mock()
        for edit in (dict(planId=4), dict(type="campaign"), dict(source="codex:other"),
                     dict(status="Done"), dict(revision="old"), dict(raw="input"), dict(kind="approve"),
                     dict(summary="a@example.org"), dict(summary="/path"), dict(summary="12345678"),
                     dict(summary="api key"), dict(summary="a"*42), dict(reportedAt=True)):
            with self.assertRaises(ValueError):
                self.target.send(send, dict(self.body, **edit))
        send.assert_not_called()

    def test_delivery_retries_use_same_event_and_check_receipt(self):
        accepted = dict(eventId=self.body["eventId"], duplicate=True)
        send = Mock(side_effect=[TimeoutError(), dict(accepted, eventId="b"*64), accepted])
        with self.assertRaises(TimeoutError):
            self.target.send(send, self.body)
        with self.assertRaises(ValueError):
            self.target.send(send, self.body)
        self.assertEqual(self.target.send(send, self.body), accepted)
        self.assertEqual(send.call_args_list, [send.call_args]*3)

    def test_socket_limits_and_no_report_leak(self):
        report = dict(self.report, tasks=["confidential"], revision="internal")
        send = Mock(return_value=report)
        def exchange(packet):
            client, server = socket.socketpair()
            with client, server:
                client.sendall(json.dumps(packet).encode())
                client.shutdown(socket.SHUT_WR)
                relay.exchange(server, self.target, "Example", send)
                return json.loads(client.recv(4096))
        for packet in (["task-manager/4", None], ["other", self.body], ["codex-progress", dict(self.body, status="Done")],
                       ["codex-progress", "a"*2049], ["task-manager/3", self.body]):
            self.assertEqual(exchange(packet), dict(accepted=False))
        send.assert_not_called()
        self.assertEqual(exchange(["task-manager/3", None]), dict(accepted=True, data=self.report))
        receipt = dict(eventId=self.body["eventId"], duplicate=False)
        send.return_value = dict(receipt, extra="private")
        self.assertEqual(exchange(["codex-progress", self.body]), dict(accepted=True, data=receipt))
        send.side_effect = TimeoutError("do not pass through")
        self.assertEqual(exchange(["codex-progress", self.body]), dict(accepted=False))

    def test_fixed_origin_and_no_redirect(self):
        context = Mock()
        send = relay.browser_transport(context)
        reply = context.request.post.return_value
        reply.status = 302
        with self.assertRaises(ValueError):
            self.target.send(send, self.body)
        reply.dispose.assert_called_once()
        url = relay.ORIGIN + "/workspace/codex-progress"
        reply.status, reply.url = 200, url
        reply.json.return_value = dict(eventId=self.body["eventId"], duplicate=False)
        self.target.send(send, self.body)
        options = context.request.post.call_args
        self.assertEqual(options.args, (url,))
        self.assertEqual(options.kwargs["max_redirects"], 0)
        self.assertEqual(options.kwargs["headers"]["Origin"], relay.ORIGIN)

    def test_manual_login_waits_for_dashboard_and_rechecks_origin(self):
        page = Mock(url="https://login.example.org/")
        def signed_in(expected, **options):
            self.assertEqual(options["wait_until"], "domcontentloaded")
            self.assertFalse(expected.fullmatch(page.url))
            self.assertFalse(expected.fullmatch(relay.ORIGIN + ".example.org/"))
            self.assertFalse(expected.fullmatch(relay.ORIGIN + "/workspace/import"))
            page.url = relay.ORIGIN + "/#overview"
            self.assertTrue(expected.fullmatch(page.url))
        page.wait_for_url.side_effect = signed_in
        relay.wait_for_dashboard(page)
        page.wait_for_url.assert_called_once()
        page.wait_for_url.side_effect = None
        page.url = "https://login.example.org/"
        with self.assertRaises(ValueError):
            relay.wait_for_dashboard(page)


if __name__ == "__main__":
    main()
