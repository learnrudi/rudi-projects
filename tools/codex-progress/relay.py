"""An explicit, foreground owner session for one progress-only destination."""
import argparse
import json
import os
from pathlib import Path
import re
import socket
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from adapter import Destination, require

ORIGIN = "https://workspace.learnrudi.com"


def wait_for_dashboard(page):
    # Keep the browser event loop running during the owner's interactive
    # sign-in. A terminal input pause leaves the previous URL cached.
    dashboard = re.compile(r"^" + re.escape(ORIGIN) + r"/(?:#.*)?$")
    page.wait_for_url(dashboard, wait_until="domcontentloaded", timeout=900_000)
    require(dashboard.fullmatch(page.url))


def handle(target, title, transport, packet):
    # The caller cannot choose the upstream host, a query or an arbitrary path.
    query, body = packet
    read = "task-manager/" + str(target.plan_id)
    if query == read and body is None:
        report = transport(read, None)
        target.verify(report, title)
        # Only send an acknowledgment of the selected pairing back. Never echo
        # the task report, unrelated sources, browser data, status rights or headers.
        return dict(planId=target.plan_id, planUuid=target.uuid, type=target.kind, project=title,
                    sources=[dict(source=target.source, allowStatus=0)])
    require(query == "codex-progress" and isinstance(body, dict))
    result = target.send(transport, body)
    return dict(eventId=result["eventId"], duplicate=result["duplicate"])


def browser_transport(context):
    def request(path, body):
        options = dict(timeout=4000, max_redirects=0, fail_on_status_code=False,
                       headers={"Origin": ORIGIN, "Content-Type": "application/json"})
        url = ORIGIN + "/workspace/" + path
        api = context.request
        response = api.get(url, **options) if body is None else api.post(url, data=body, **options)
        try:
            require(response.status == 200 and response.url == url)
            return response.json()
        finally:
            response.dispose()
    return request


def exchange(client, target, title, transport):
    client.settimeout(5)
    try:
        with client.makefile("rb") as stream:
            data = stream.read(2049)
        require(len(data) <= 2048)
        reply = handle(target, title, transport, json.loads(data))
        result = dict(accepted=True, data=reply)
    except Exception:
        # Keep the original queued event retryable. No remote error details or
        # browser response data should appear in the caller or terminal.
        result = dict(accepted=False)
    client.sendall(json.dumps(result).encode())


def serve(directory, target, title, transport, page):
    endpoint = directory / "progress.sock"
    require(not endpoint.exists() and not endpoint.is_symlink())
    handle(target, title, transport, ["task-manager/" + str(target.plan_id), None])
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(str(endpoint))
        identity = endpoint.lstat()
        try:
            server.listen(4)
            server.settimeout(1)
            print("Progress relay ready. Close the window or press Control-C to stop.", flush=True)
            while not page.is_closed():
                # Pump browser close events even when no checkpoints arrive.
                page.wait_for_timeout(25)
                try:
                    client, _ = server.accept()
                    with client:
                        exchange(client, target, title, transport)
                except OSError:
                    continue
        finally:
            if endpoint.is_socket() and os.path.samestat(identity, endpoint.lstat()):
                endpoint.unlink()


def main():
    from playwright.sync_api import sync_playwright
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--connection", type=Path, required=True)
    parser.add_argument("--plan-id", type=int, required=True)
    parser.add_argument("--plan-uuid", required=True)
    parser.add_argument("--type", choices=["project", "campaign", "role"], required=True)
    parser.add_argument("--source", required=True)
    args = parser.parse_args()
    os.umask(0o077)
    directory = args.connection
    require(directory.is_dir() and directory.resolve() == directory and
            directory.stat().st_uid == os.getuid() and not directory.stat().st_mode & 0o077)
    target = Destination(args.plan_id, args.plan_uuid, args.type, args.source)
    title = input("Exact name of the verified online initiative: ").strip()
    require(bool(title))
    with sync_playwright() as client:
        # A separate temporary context. Never attach to an existing browser,
        # inspect cookies, export session state or automate the owner's login.
        browser = client.chromium.launch(headless=False)
        try:
            context = browser.new_context(service_workers="block")
            page = context.new_page()
            page.goto(ORIGIN + "/", wait_until="domcontentloaded")
            print("Sign in as the owner in this window. Verification starts on return to Workspace.", flush=True)
            wait_for_dashboard(page)
            serve(directory, target, title, browser_transport(context), page)
        finally:
            browser.close()


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        pass
    except Exception:
        sys.exit("No active relay. Check the approved destination, source, sign-in and private directory.")
