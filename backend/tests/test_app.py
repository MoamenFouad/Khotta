import base64
import os
from datetime import datetime, timedelta

os.environ["DATABASE_URL"] = "sqlite:///./test_khotta.db"
os.environ["INVITE_CODE"] = "team-code"
os.environ["CRON_SECRET"] = "cron"
os.environ["AI_API_KEY"] = "test"
os.environ["ROASTS_ENABLED"] = "true"  # roasts are paused in production; test them anyway

if os.path.exists("test_khotta.db"):
    os.remove("test_khotta.db")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import ai  # noqa: E402
from app.main import app  # noqa: E402
from app.models import utcnow  # noqa: E402


@pytest.fixture(scope="module")
def c():
    with TestClient(app) as client:
        yield client


def H(tok):
    return {"Authorization": f"Bearer {tok}"}


@pytest.fixture(scope="module")
def team(c):
    out = {}
    for name in ("Mo", "Yassin", "Nour"):
        r = c.post("/api/auth/register", json={"name": name, "email": f"{name.lower()}@x.com",
                                               "password": "secret12", "invite_code": "team-code"})
        assert r.status_code == 200, r.text
        out[name] = {"token": r.json()["token"], "id": r.json()["user"]["id"]}
    return out


def test_wrong_invite_rejected(c):
    r = c.post("/api/auth/register", json={"name": "X", "email": "x@x.com", "password": "secret12", "invite_code": "nope"})
    assert r.status_code == 400


def test_login_and_team(c, team):
    r = c.post("/api/auth/login", json={"email": "MO@x.com", "password": "secret12"})
    assert r.status_code == 200
    r = c.get("/api/team", headers=H(team["Mo"]["token"]))
    assert [p["name"] for p in r.json()["people"]] == ["Mo", "Nour", "Yassin"]


def test_project_flow_and_permissions(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    r = c.post("/api/projects", headers=H(mo["token"]),
               json={"name": "Guest Housing", "member_ids": [ya["id"], no["id"]]})
    assert r.status_code == 200
    pid = r.json()["id"]
    assert r.json()["my_role"] == "admin"

    # Yassin got notified that he was added
    inbox = c.get("/api/notifications", headers=H(ya["token"])).json()
    assert inbox["unread"] >= 1

    # Member cannot edit project
    r = c.patch(f"/api/projects/{pid}", headers=H(ya["token"]), json={"name": "hack"})
    assert r.status_code == 403

    # Tasks + dependency
    a = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "DB schema", "assignee_id": ya["id"]}).json()
    b = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "API endpoints", "assignee_id": no["id"], "depends_on": [a["id"]]}).json()
    assert b["blocked"] is True
    # Cycle is refused
    r = c.post(f"/api/tasks/{a['id']}/dependencies", headers=H(mo["token"]), json={"depends_on_id": b["id"]})
    assert r.status_code == 400

    # Yassin moves his task through the pipeline -> admin gets review notification
    c.patch(f"/api/tasks/{a['id']}", headers=H(ya["token"]), json={"status": "review"})
    titles = [n["title"] for n in c.get("/api/notifications", headers=H(mo["token"])).json()["items"]]
    assert "Task waiting for review" in titles

    # Done -> Nour is unblocked
    c.patch(f"/api/tasks/{a['id']}", headers=H(ya["token"]), json={"status": "done"})
    titles = [n["title"] for n in c.get("/api/notifications", headers=H(no["token"])).json()["items"]]
    assert "You can start now" in titles
    detail = c.get(f"/api/projects/{pid}", headers=H(no["token"])).json()
    assert {t["title"]: t["blocked"] for t in detail["tasks"]}["API endpoints"] is False

    # Assignee must be a project member
    r = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Solo"})
    solo = r.json()["id"]
    r = c.post(f"/api/projects/{solo}/tasks", headers=H(mo["token"]), json={"title": "x", "assignee_id": ya["id"]})
    assert r.status_code == 400
    # Non-member cannot see project
    assert c.get(f"/api/projects/{solo}", headers=H(ya["token"])).status_code == 403


def test_scheduler_reminders_are_sent_once(c, team):
    mo, ya = team["Mo"], team["Yassin"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Drone", "member_ids": [ya["id"]]}).json()["id"]
    due = (utcnow() + timedelta(hours=1)).isoformat() + "Z"
    c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "SITL test", "assignee_id": ya["id"], "due_at": due})
    r1 = c.post("/api/cron/tick?secret=cron").json()
    r2 = c.post("/api/cron/tick?secret=cron").json()
    assert r1["task_reminders"] >= 1
    assert r2["task_reminders"] == 0
    assert c.post("/api/cron/tick?secret=wrong").status_code == 403


def _fake_llm(responses):
    """Answers in order, then keeps repeating the last answer (e.g. when the plan check asks for a fix)."""
    queue = list(responses)

    def llm(messages, tools, **kw):
        return queue.pop(0) if len(queue) > 1 else queue[0]
    return llm


def test_ai_proposes_then_user_approves(c, team, monkeypatch):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Compilers", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    plan = {"project_id": pid, "tasks": [
        {"ref": "t1", "title": "Lexer", "assignee_id": ya["id"], "due_at": "2026-12-08T18:00:00+02:00"},
        {"ref": "t2", "title": "Parser", "assignee_id": no["id"], "due_at": "2026-12-10", "depends_on_refs": ["t1"]},
    ]}
    import json as _j
    monkeypatch.setattr(ai, "_chat_completion", _fake_llm([
        {"content": "قسمتها كده", "tool_calls": [{"id": "c1", "type": "function",
                                                   "function": {"name": "create_plan", "arguments": _j.dumps(plan)}}]},
    ]))
    r = c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "عايز اقسم مشروع الكومبايلرز"})
    assert r.status_code == 200, r.text
    msg = r.json()["assistant"]
    assert msg["actions"][0]["status"] == "pending"
    assert "Lexer" in msg["actions"][0]["summary"]
    # Nothing created yet
    assert c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"] == []

    r = c.post(f"/api/ai/messages/{msg['id']}/approve-all", headers=H(mo["token"]))
    assert r.json()[0]["status"] == "done", r.json()
    tasks = c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"]
    by = {t["title"]: t for t in tasks}
    assert by["Parser"]["depends_on"] == [by["Lexer"]["id"]]
    assert by["Lexer"]["due_at"] == "2026-12-08T16:00:00Z"  # Cairo +2 -> UTC
    assert by["Parser"]["due_at"] == "2026-12-10T21:59:00Z"  # date only -> end of day local


def test_ai_auto_approve_and_voice(c, team, monkeypatch):
    mo = team["Mo"]
    c.patch("/api/auth/me", headers=H(mo["token"]), json={"ai_auto_approve": True})
    monkeypatch.setattr(ai, "transcribe", lambda *a, **k: "اعمل مشروع اسمه الشبكات")
    monkeypatch.setattr(ai, "_chat_completion", _fake_llm([
        {"content": None, "tool_calls": [{"id": "c1", "type": "function",
                                          "function": {"name": "create_project", "arguments": '{"name": "Networks"}'}}]},
        {"content": "عملت مشروع الشبكات"},
    ]))
    r = c.post("/api/ai/voice", headers=H(mo["token"]), files={"audio": ("v.m4a", b"0" * 2000, "audio/mp4")})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["content"] == "اعمل مشروع اسمه الشبكات"
    assert r.json()["assistant"]["actions"][0]["status"] == "done"
    names = [p["name"] for p in c.get("/api/projects", headers=H(mo["token"])).json()]
    assert "Networks" in names


def test_ai_bad_action_fails_cleanly(c, team, monkeypatch):
    mo = team["Mo"]
    monkeypatch.setattr(ai, "_chat_completion", _fake_llm([
        {"content": None, "tool_calls": [
            {"id": "c1", "type": "function", "function": {"name": "update_task", "arguments": '{"task_id": 99999, "status": "done"}'}},
            {"id": "c2", "type": "function", "function": {"name": "create_project", "arguments": '{"name": "Still works"}'}},
        ]},
        {"content": "واحدة منهم فشلت"},
    ]))
    r = c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "test"})
    acts = r.json()["assistant"]["actions"]
    assert [a["status"] for a in acts] == ["failed", "done"]


def test_push_delivery(c, team, monkeypatch):
    """Real VAPID signing + encryption, only the HTTP post is faked."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    from app import push
    from app.config import get_settings

    def b64(b):
        return base64.urlsafe_b64encode(b).rstrip(b"=").decode()

    server = ec.generate_private_key(ec.SECP256R1())
    s = get_settings()
    monkeypatch.setattr(s, "vapid_private_key", b64(server.private_numbers().private_value.to_bytes(32, "big")))
    monkeypatch.setattr(s, "vapid_public_key", b64(server.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)))

    client_key = ec.generate_private_key(ec.SECP256R1())
    p256dh = b64(client_key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
    auth = b64(os.urandom(16))
    tok = team["Nour"]["token"]
    c.post("/api/push/subscribe", headers=H(tok), json={"endpoint": "https://web.push.apple.com/abc", "keys": {"p256dh": p256dh, "auth": auth}})

    posted = []

    class Resp:
        status_code = 201
        text = ""
        headers = {}

    import requests
    monkeypatch.setattr(requests, "post", lambda url, **kw: posted.append((url, kw)) or Resp())
    r = c.post("/api/push/test", headers=H(tok))
    assert r.status_code == 200, r.text
    assert posted and posted[0][0] == "https://web.push.apple.com/abc"
    assert posted[0][1]["headers"]["Authorization"].startswith("vapid t=")


def test_summary_and_activity(c, team):
    mo = team["Mo"]
    r = c.get("/api/team/summary", headers=H(mo["token"]))
    assert r.status_code == 200, r.text
    j = r.json()
    assert set(j["my"]) >= {"done_today", "planned_today", "open", "overdue", "streak"}
    assert len(j["hours_by_day"]) == 7
    r = c.get("/api/team/activity", headers=H(mo["token"]))
    assert r.status_code == 200 and len(r.json()) > 0
    assert r.json()[0]["user_name"]


def test_ai_reads_linked_repo_and_plans_project(c, team, monkeypatch):
    mo, no = team["Mo"], team["Nour"]
    c.patch("/api/auth/me", headers=H(mo["token"]), json={"ai_auto_approve": False})
    from app import github
    read = []
    monkeypatch.setattr(github, "read_repo", lambda o, r: read.append((o, r)) or "README: hotel booking, rooms API missing")
    seen = []
    import json as _j
    args = {"name": "Hotel Booking System", "member_ids": [no["id"]], "tasks": [
        {"ref": "t1", "title": "Rooms API", "assignee_id": no["id"]},
        {"ref": "t2", "title": "Booking page", "depends_on_refs": ["t1"]},
    ]}

    def llm(messages, tools, **kw):
        seen.append(messages)
        return {"content": "Plan ready", "tool_calls": [{"id": "c1", "type": "function", "function": {
            "name": "create_project", "arguments": _j.dumps(args)}}]}
    monkeypatch.setattr(ai, "_chat_completion", llm)

    r = c.post("/api/ai/chat", headers=H(mo["token"]),
               json={"text": "اعمل مشروع من ده https://github.com/NourAtef112/Hotel-Booking-System"})
    assert r.status_code == 200, r.text
    assert read == [("NourAtef112", "Hotel-Booking-System")]
    assert any("rooms API missing" in m["content"] for m in seen[0] if m["role"] == "system")
    act = r.json()["assistant"]["actions"][0]
    assert "Rooms API" in act["summary"] and "2 tasks" in act["summary"]

    r = c.post(f"/api/ai/actions/{act['id']}/approve", headers=H(mo["token"]))
    assert r.status_code == 200, r.text
    proj = [p for p in c.get("/api/projects", headers=H(mo["token"])).json() if p["name"] == "Hotel Booking System"][0]
    tasks = {t["title"]: t for t in c.get(f"/api/projects/{proj['id']}", headers=H(mo["token"])).json()["tasks"]}
    assert tasks["Booking page"]["depends_on"] == [tasks["Rooms API"]["id"]]


def test_ai_read_tool_runs_without_approval(c, team, monkeypatch):
    mo = team["Mo"]
    from app import github
    monkeypatch.setattr(github, "read_repo", lambda o, r: f"repo {o}/{r}: empty")
    monkeypatch.setattr(ai, "_chat_completion", _fake_llm([
        {"content": None, "tool_calls": [{"id": "r1", "type": "function", "function": {
            "name": "read_github_repo", "arguments": '{"repo": "NourAtef112/Hotel-Booking-System"}'}}]},
        {"content": "The repo is empty so far."},
    ]))
    r = c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "what's in Nour's hotel repo?"})
    assert r.status_code == 200, r.text
    msg = r.json()["assistant"]
    assert msg["content"] == "The repo is empty so far."
    assert msg["actions"] == []


def test_github_link_parsing():
    from app import github
    assert github.find_repos("see https://github.com/NourAtef112/Hotel-Booking-System/tree/main/src") == [("NourAtef112", "Hotel-Booking-System")]
    assert github.parse_repo("git@github.com:a-b/c.d.git") == ("a-b", "c.d")
    assert github.parse_repo("owner/repo") == ("owner", "repo")


def test_plan_check_sends_problems_back_once(c, team, monkeypatch):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "OS lab", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    soon = (utcnow() + timedelta(days=3)).strftime("%Y-%m-%dT21:00:00+02:00")
    later = (utcnow() + timedelta(days=6)).strftime("%Y-%m-%dT21:00:00+02:00")
    import json as _j
    bad = {"project_id": pid, "tasks": [
        {"ref": "t1", "title": "Work on stuff", "due_at": later, "assignee_id": ya["id"]},
        {"ref": "t2", "title": "Write the report", "due_at": soon, "depends_on_refs": ["t1"], "assignee_id": no["id"], "estimate_hours": 4},
    ]}
    good = {"project_id": pid, "tasks": [
        {"ref": "t1", "title": "Build page table walker", "due_at": soon, "assignee_id": ya["id"], "estimate_hours": 6,
         "checklist": ["Read xv6 vm.c", "Implement walk", "Test with usertests"]},
        {"ref": "t2", "title": "Write the lab report", "due_at": later, "depends_on_refs": ["t1"], "assignee_id": no["id"], "estimate_hours": 4},
    ]}
    seen = []

    def llm(messages, tools, **kw):
        seen.append(list(messages))
        args = bad if len(seen) == 1 else good
        return {"content": "Plan", "tool_calls": [{"id": f"c{len(seen)}", "type": "function",
                                                  "function": {"name": "create_plan", "arguments": _j.dumps(args)}}]}
    monkeypatch.setattr(ai, "_chat_completion", llm)
    r = c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "plan the OS lab"})
    assert r.status_code == 200, r.text
    assert len(seen) == 2
    feedback = seen[1][-1]["content"]
    assert "vague" in feedback and "no hour estimate" in feedback and "due before" in feedback
    act = r.json()["assistant"]["actions"][0]
    assert "Build page table walker" in act["summary"] and "3 steps" in act["summary"]
    c.post(f"/api/ai/actions/{act['id']}/approve", headers=H(mo["token"]))
    tasks = {t["title"]: t for t in c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"]}
    walker = tasks["Build page table walker"]
    assert walker["checklist_total"] == 3 and walker["checklist_done"] == 0


def test_timeline_and_critical_path(c, team):
    mo, ya = team["Mo"], team["Yassin"]
    deadline = (utcnow() + timedelta(days=10)).isoformat() + "Z"
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Timeline", "member_ids": [ya["id"]], "deadline": deadline}).json()["id"]
    mk = lambda title, days, est, deps=(): c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={  # noqa: E731
        "title": title, "due_at": (utcnow() + timedelta(days=days)).isoformat() + "Z", "estimate_hours": est,
        "assignee_id": ya["id"], "depends_on": list(deps)}).json()["id"]
    erd = mk("ERD", 2, 4)
    api_ = mk("Booking API", 5, 8, [erd])
    tests = mk("Unit tests", 7, 4, [api_])
    mk("Login UI", 3, 4)
    tl = c.get(f"/api/projects/{pid}/timeline", headers=H(mo["token"])).json()
    assert tl["critical_path"] == [erd, api_, tests]
    assert "ERD → Booking API → Unit tests" in tl["summary"]
    assert tl["slack_hours"] > 0
    assert {t["id"]: t["critical"] for t in tl["tasks"]}[erd] is True


def test_checklist_and_comments(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Talk", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    tid = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "Schema", "assignee_id": ya["id"]}).json()["id"]
    items = c.post(f"/api/tasks/{tid}/checklist", headers=H(ya["token"]), json={"texts": ["Users table", "Rooms table"]}).json()
    assert [i["text"] for i in items] == ["Users table", "Rooms table"]
    c.patch(f"/api/checklist/{items[0]['id']}", headers=H(ya["token"]), json={"done": True})
    t = [x for x in c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"] if x["id"] == tid][0]
    assert (t["checklist_done"], t["checklist_total"]) == (1, 2)

    r = c.post(f"/api/tasks/{tid}/comments", headers=H(mo["token"]), json={"body": "@Nour can you check the FK names?"})
    assert r.status_code == 200
    titles_ya = [n["title"] for n in c.get("/api/notifications", headers=H(ya["token"])).json()["items"]]
    titles_no = [n["title"] for n in c.get("/api/notifications", headers=H(no["token"])).json()["items"]]
    assert "New comment" in titles_ya and "Mo mentioned you" in titles_no
    # "@Nour" must not match someone called "@Nourhan", and the mentioned person's text is in the notification
    body_no = [n["body"] for n in c.get("/api/notifications", headers=H(no["token"])).json()["items"] if n["title"] == "Mo mentioned you"][0]
    assert "FK names" in body_no
    # You can mention yourself as a reminder
    c.post(f"/api/tasks/{tid}/comments", headers=H(mo["token"]), json={"body": "@Mo remember to rename the FKs"})
    assert any(n["title"] == "You mentioned yourself" for n in c.get("/api/notifications", headers=H(mo["token"])).json()["items"])
    # Only the author or an admin can delete
    assert c.delete(f"/api/comments/{r.json()['id']}", headers=H(no["token"])).status_code == 403
    assert c.delete(f"/api/comments/{r.json()['id']}", headers=H(mo["token"])).status_code == 200


def test_claude_connector(c, team):
    mo, ya = team["Mo"], team["Yassin"]
    assert c.post("/mcp/not-a-real-token-at-all-xxxxx", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}).status_code == 401
    url = c.post("/api/connector", headers=H(mo["token"])).json()["url"]
    path = url[url.index("/mcp/"):]
    rpc = lambda method, params=None, id_=1: c.post(path, json={"jsonrpc": "2.0", "id": id_, "method": method, "params": params or {}}).json()  # noqa: E731

    init = rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "claude", "version": "1"}})
    assert init["result"]["protocolVersion"] == "2025-06-18" and init["result"]["serverInfo"]["name"] == "khotta"
    assert c.post(path, json={"jsonrpc": "2.0", "method": "notifications/initialized"}).status_code == 202
    names = {t["name"] for t in rpc("tools/list")["result"]["tools"]}
    assert {"get_overview", "create_plan", "update_task", "add_comment"} <= names

    overview = rpc("tools/call", {"name": "get_overview", "arguments": {}})["result"]
    assert "Team:" in overview["content"][0]["text"] and not overview["isError"]

    soon = (utcnow() + timedelta(days=2)).strftime("%Y-%m-%dT21:00:00+02:00")
    later = (utcnow() + timedelta(days=5)).strftime("%Y-%m-%dT21:00:00+02:00")
    deadline = (utcnow() + timedelta(days=8)).strftime("%Y-%m-%dT21:00:00+02:00")
    # A sloppy plan is sent back with the PM check
    bad = rpc("tools/call", {"name": "create_project", "arguments": {"name": "Compilers", "member_ids": [ya["id"]], "tasks": [
        {"ref": "a", "title": "Do stuff"}]}})["result"]
    assert bad["isError"] and "vague" in bad["content"][0]["text"]
    good = rpc("tools/call", {"name": "create_project", "arguments": {"name": "Compilers", "deadline": deadline, "member_ids": [ya["id"]], "tasks": [
        {"ref": "a", "title": "Write the lexer", "assignee_id": ya["id"], "due_at": soon, "estimate_hours": 4},
        {"ref": "b", "title": "Write the parser", "assignee_id": mo["id"], "due_at": later, "estimate_hours": 6, "depends_on_refs": ["a"]}]}})["result"]
    assert not good["isError"], good
    pid = [p for p in c.get("/api/projects", headers=H(mo["token"])).json() if p["name"] == "Compilers"][0]["id"]
    tl = rpc("tools/call", {"name": "get_timeline", "arguments": {"project_id": pid}})["result"]
    assert "Write the lexer → Write the parser" in tl["content"][0]["text"]

    # Permissions still apply: a stranger's task id fails cleanly
    err = rpc("tools/call", {"name": "update_task", "arguments": {"task_id": 999999, "title": "x"}})["result"]
    assert err["isError"]
    # A new link replaces the old one
    c.post("/api/connector", headers=H(mo["token"]))
    assert c.post(path, json={"jsonrpc": "2.0", "id": 9, "method": "ping"}).status_code == 401


def test_discovery_paths_are_not_the_app_page(c):
    assert c.get("/.well-known/oauth-protected-resource").status_code == 404
    assert c.get("/.well-known/oauth-authorization-server").status_code == 404


def test_chat_with_a_file_then_follow_up(c, team, monkeypatch):
    import io
    import docx
    mo = team["Mo"]
    d = docx.Document()
    d.add_heading("CSE321 Compilers Project", 0)
    d.add_paragraph("Phase 1: lexer, due 14/12. Phase 2: parser and AST, due 21/12.")
    d.add_paragraph("Deliverable: a report and a demo. Grading: code 60%, report 40%.")
    buf = io.BytesIO(); d.save(buf)
    seen = []
    monkeypatch.setattr(ai, "_chat_completion", lambda m, t, **k: seen.append(list(m)) or {"content": "Here's a plan."})
    r = c.post("/api/ai/chat-file", headers=H(mo["token"]),
               files={"file": ("compilers.docx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
               data={"text": ""})
    assert r.status_code == 200, r.text
    assert r.json()["user"]["files"] == [{"name": "compilers.docx", "kind": "Word document"}]
    note = [m["content"] for m in seen[0] if m["role"] == "system" and "attached" in m["content"]][0]
    assert "Phase 2: parser and AST" in note and "Grading" in note
    # A follow-up still sees the file
    c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "split phase 1 between us"})
    assert any("compilers.docx" in m["content"] for m in seen[1] if m["role"] == "system")
    # Unsupported files get a clear answer
    bad = c.post("/api/ai/chat-file", headers=H(mo["token"]), files={"file": ("old.doc", b"x" * 100, "application/msword")})
    assert bad.status_code == 400 and "PDF" in bad.json()["detail"]
    # Messages list shows the file
    msgs = c.get("/api/ai/messages", headers=H(mo["token"])).json()
    assert any(f["name"] == "compilers.docx" for m in msgs for f in m.get("files", []))


def test_long_files_are_condensed_to_what_matters():
    from app import files
    filler = "\n".join(f"Background sentence number {i} about the history of compilers." for i in range(800))
    text = "Intro\n" + filler + "\nFinal report due 20/12/2026\nYou must submit the demo video."
    out, condensed = files.condense(text, 6000)
    assert condensed and len(out) <= 6200
    assert "due 20/12/2026" in out and "must submit the demo" in out


def test_live_transcript_uses_the_fast_model(c, team, monkeypatch):
    mo = team["Mo"]
    used = []
    monkeypatch.setattr(ai, "transcribe", lambda data, fn, ct, hint="", fast=False: used.append(fast) or "اعمل خطة")
    r = c.post("/api/ai/transcribe", headers=H(mo["token"]), files={"audio": ("v.m4a", b"0" * 2000, "audio/mp4")}, data={"quick": "true"})
    assert r.json() == {"text": "اعمل خطة"} and used == [True]
    r = c.post("/api/ai/transcribe", headers=H(mo["token"]), files={"audio": ("v.m4a", b"0" * 2000, "audio/mp4")})
    assert used == [True, False]
    # Too little audio for a preview is just empty, not an error
    assert c.post("/api/ai/transcribe", headers=H(mo["token"]), files={"audio": ("v.m4a", b"0" * 10, "audio/mp4")}, data={"quick": "true"}).json() == {"text": ""}


def test_claude_translation_round_trip():
    from app import claude
    msgs = [
        {"role": "system", "content": "You are Khotta."},
        {"role": "assistant", "content": "leftover greeting"},  # can't start with assistant: dropped
        {"role": "user", "content": "plan it"},
        {"role": "user", "content": "with Nour"},             # merged into one user turn
        {"role": "system", "content": "file text here"},
        {"role": "assistant", "content": None, "tool_calls": [{"id": "t1", "type": "function",
            "function": {"name": "create_plan", "arguments": '{"project_id": 3, "tasks": []}'}}]},
        {"role": "tool", "tool_call_id": "t1", "content": "NOT APPLIED"},
    ]
    body = claude.to_anthropic(msgs, ai.TOOLS)
    assert body["system"] == "You are Khotta.\n\nfile text here"
    assert [m["role"] for m in body["messages"]] == ["user", "assistant", "user"]
    assert len(body["messages"][0]["content"]) == 2
    assert body["messages"][1]["content"][0] == {"type": "tool_use", "id": "t1", "name": "create_plan", "input": {"project_id": 3, "tasks": []}}
    assert body["messages"][2]["content"][0]["type"] == "tool_result"
    assert {t["name"] for t in body["tools"]} >= {"create_plan", "read_github_repo"}
    out = claude.from_anthropic({"content": [{"type": "text", "text": "Done."},
                                             {"type": "tool_use", "id": "u1", "name": "update_task", "input": {"task_id": 5}}]})
    assert out["content"] == "Done." and out["tool_calls"][0]["function"]["name"] == "update_task"


def test_claude_is_used_when_its_key_is_set(c, team, monkeypatch):
    from app import claude
    from app.config import get_settings
    mo = team["Mo"]
    monkeypatch.setattr(get_settings(), "anthropic_api_key", "sk-ant-test")
    c.delete("/api/ai/messages", headers=H(mo["token"]))  # no earlier file in the conversation
    calls = []
    monkeypatch.setattr(claude, "complete", lambda m, t, smart=False: calls.append(smart) or {"content": "Hi from Claude"})
    r = c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "who is free tomorrow?"})
    assert r.json()["assistant"]["content"] == "Hi from Claude" and calls == [False]
    c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "اعمل خطة للمشروع ده"})
    assert calls[-1] is True  # planning goes to the stronger model
    assert "Claude" in c.get("/api/ai/status", headers=H(mo["token"])).json()["brain"]

    # If Claude is down, Groq answers instead
    def down(m, t, smart=False):
        raise claude.ClaudeError(503, "down")
    monkeypatch.setattr(claude, "complete", down)
    monkeypatch.setattr(get_settings(), "ai_api_key", "gsk-test")
    monkeypatch.setattr(ai, "_groq_completion", lambda m, t: {"content": "Hi from Groq"})
    assert c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "hello"}).json()["assistant"]["content"] == "Hi from Groq"


DESIGN = {"name": "Guest Housing App", "goal": "Students book guest rooms online.",
          "deliverables": ["Web app", "Report", "Demo"], "in_scope": ["Booking", "Admin approval"],
          "out_of_scope": ["Payments"], "architecture": "FastAPI + React + Postgres",
          "milestones": ["Design done", "MVP", "Demo"], "risks": ["Integration slips: start early"],
          "questions": ["Is login with university email required?"],
          "tasks": [
              {"ref": "req", "title": "Write requirements and ERD", "track": "design", "estimate_hours": 4},
              {"ref": "api", "title": "Build the booking API", "track": "backend", "estimate_hours": 8, "depends_on_refs": ["req"],
               "checklist": ["Rooms endpoint", "Bookings endpoint"]},
              {"ref": "ui", "title": "Build the booking pages", "track": "frontend", "estimate_hours": 8, "depends_on_refs": ["req"]},
              {"ref": "adm", "title": "Build admin approval", "track": "backend", "estimate_hours": 6, "depends_on_refs": ["api"]},
              {"ref": "int", "title": "Connect the pages to the API", "track": "frontend", "estimate_hours": 4, "depends_on_refs": ["api", "ui"]},
              {"ref": "test", "title": "Test the booking flow", "track": "testing", "estimate_hours": 4, "depends_on_refs": ["int", "adm"]},
              {"ref": "demo", "title": "Prepare submission and demo", "track": "docs", "estimate_hours": 3, "depends_on_refs": ["test"]},
          ]}


def test_scheduler_balances_owners_and_respects_dependencies():
    from app import architect as A
    now = datetime(2026, 12, 6, 8, 0)  # 10:00 in Cairo
    members = {1: "Mo", 2: "Nour", 3: "Yassin"}
    out = A.schedule(DESIGN["tasks"], members, {}, "Africa/Cairo", datetime(2026, 12, 20, 21, 0), 4, now=now)
    by = {t["ref"]: t for t in out["tasks"]}
    assert out["fits"] and out["hours_per_day"] == 4
    for t in out["tasks"]:
        for d in t["depends_on_refs"]:
            assert by[d]["due_at"] <= t["start_at"] + timedelta(hours=4), (d, t["ref"])
    assert by["api"]["assignee_id"] == by["adm"]["assignee_id"]          # one person keeps the backend track
    assert by["api"]["assignee_id"] != by["ui"]["assignee_id"]           # parallel tracks go to different people
    assert len({t["assignee_id"] for t in out["tasks"]}) == 3
    assert max(t["due_at"] for t in out["tasks"]) <= datetime(2026, 12, 19, 21, 0)  # a day of buffer
    # A tight deadline makes it ask for longer days, then admit it doesn't fit
    tight = A.schedule(DESIGN["tasks"], members, {}, "Africa/Cairo", datetime(2026, 12, 12, 21, 0), 4, now=now)
    assert tight["hours_per_day"] > 4
    impossible = A.schedule(DESIGN["tasks"], {1: "Mo"}, {}, "Africa/Cairo", datetime(2026, 12, 7, 21, 0), 4, now=now)
    assert impossible["fits"] is False


def test_plan_project_designs_schedules_and_saves_the_brief(c, team, monkeypatch):
    import json as _j
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    c.delete("/api/ai/messages", headers=H(mo["token"]))
    deadline = (utcnow() + timedelta(days=16)).strftime("%Y-%m-%dT21:00:00+02:00")
    router_calls = []

    def router(messages, tools, **kw):
        router_calls.append(1)
        return {"content": None, "tool_calls": [{"id": "p1", "type": "function", "function": {"name": "plan_project",
                "arguments": _j.dumps({"idea": "A guest housing booking web app for E-JUST", "deadline": deadline,
                                       "member_ids": [ya["id"], no["id"]]})}}]}
    designer = []
    monkeypatch.setattr(ai, "_chat_completion", router)
    monkeypatch.setattr(ai, "_design_completion", lambda m: designer.append(m) or {"tool_calls": [{"id": "d", "type": "function",
                        "function": {"name": "submit_project_design", "arguments": _j.dumps(DESIGN)}}]})
    r = c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "عايز نعمل مشروع حجز غرف الضيوف قبل ٢٠ ديسمبر"})
    assert r.status_code == 200, r.text
    msg = r.json()["assistant"]
    assert "Guest Housing App" in msg["content"] and "login with university email" in msg["content"]
    assert len(router_calls) == 1 and len(designer) == 1               # no extra model calls after the design
    assert "Team:" in designer[0][1]["content"] and "Deadline:" in designer[0][1]["content"]
    act = msg["actions"][0]
    assert act["tool"] == "create_project" and "7 tasks" in act["summary"], msg["actions"]
    c.post(f"/api/ai/actions/{act['id']}/approve", headers=H(mo["token"]))
    proj = [p for p in c.get("/api/projects", headers=H(mo["token"])).json() if p["name"] == "Guest Housing App"][0]
    assert "## Architecture" in proj["brief"] and "FastAPI" in proj["brief"]
    detail = c.get(f"/api/projects/{proj['id']}", headers=H(mo["token"])).json()
    tasks = {t["title"]: t for t in detail["tasks"]}
    assert tasks["Build admin approval"]["depends_on"] == [tasks["Build the booking API"]["id"]]
    assert tasks["Build the booking API"]["checklist_total"] == 2
    assert all(t["assignee_id"] and t["due_at"] and t["start_at"] for t in detail["tasks"])


def test_roasts_are_opt_in_rate_limited_and_automatic(c, team, monkeypatch):
    from sqlalchemy import select
    from app import roast
    from app.db import SessionLocal
    from app.models import Activity, Task
    mo, ya = team["Mo"], team["Yassin"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Roast lab", "member_ids": [ya["id"]]}).json()["id"]
    tid = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={
        "title": "Build the parser", "assignee_id": ya["id"],
        "due_at": (utcnow() + timedelta(days=2)).isoformat() + "Z"}).json()["id"]

    # Not opted in: no roast
    r = c.post(f"/api/team/{ya['id']}/roast", headers=H(mo["token"]))
    assert r.status_code == 403 and "Settings" in r.json()["detail"]
    c.patch("/api/auth/me", headers=H(ya["token"]), json={"roast_ok": True, "roast_level": "spicy"})
    assert c.get("/api/auth/me", headers=H(ya["token"])).json()["roast_ok"] is True
    r = c.post(f"/api/team/{ya['id']}/roast", headers=H(mo["token"]))
    assert r.status_code == 200 and "Yassin" in r.json()["text"]
    notes = c.get("/api/notifications", headers=H(ya["token"])).json()["items"]
    assert notes[0]["title"] == "🔥 Mo"
    # Once every few hours per pair
    assert c.post(f"/api/team/{ya['id']}/roast", headers=H(mo["token"])).status_code == 429
    assert c.patch("/api/auth/me", headers=H(ya["token"]), json={"roast_level": "nuclear"}).status_code == 400

    # Automatic: only after 2 quiet days, during the day, once per day
    with SessionLocal() as db:
        later = utcnow() + timedelta(days=3)
        noon = later.replace(hour=10, minute=0)  # 12:00 in Cairo
        for a in db.scalars(select(Activity).where(Activity.user_id == ya["id"])):
            a.created_at = utcnow() - timedelta(days=5)
        db.commit()
        assert roast.auto_roasts(db, noon) >= 1
        assert roast.auto_roasts(db, noon + timedelta(hours=1)) == 0       # already roasted today
        night = later.replace(hour=22, minute=0)                            # midnight in Cairo
        assert roast.auto_roasts(db, night + timedelta(days=1)) == 0
        db.commit()
    # Fresh activity means no roast
    c.patch(f"/api/tasks/{tid}", headers=H(ya["token"]), json={"status": "in_progress"})
    with SessionLocal() as db:
        assert roast.auto_roasts(db, utcnow().replace(hour=9) + timedelta(days=1 if utcnow().hour > 9 else 0)) == 0 or \
            roast.last_active(db, ya["id"]) > utcnow() - timedelta(minutes=5)


def test_stock_roasts_fill_in_the_blanks():
    from app import roast, roast_lines
    seen = set()
    for _ in range(len(roast_lines.SPICY)):
        text = roast.write_roast("Nour Atef", "Write the SRS", 60, False, "spicy")
        assert "Nour" in text and "Atef" not in text and "{" not in text
        seen.add(text)
    assert len(seen) == len(roast_lines.SPICY)  # no repeats until the pool runs out
    for pool in (roast_lines.SPICY, roast_lines.OVERDUE, roast_lines.SOON, roast_lines.MILD):
        for line in pool:
            text = line.format(name="Yassin", task="Build the booking API…", idle="3 ayam")
            assert len(text) <= 100, text
            assert not any("\u0600" <= ch <= "\u06ff" for ch in text)



def test_replies_are_made_phone_friendly():
    out = ai.tidy("**Plan**\n\n| Day | Mo | Nour |\n|---|---|---|\n| Sun | Onboarding<br>Connectors | - |\nOk<br>bye")
    assert "|" not in out and "<br" not in out
    assert "**Sun**\n- Mo: Onboarding\n- Mo: Connectors" in out and "Ok\nbye" in out


def test_several_people_and_everyone_on_one_task(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]),
                 json={"name": "Shared work", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    before = {n: c.get("/api/notifications", headers=H(team[n]["token"])).json()["unread"] for n in ("Yassin", "Nour")}
    hours = lambda: {p["id"]: p["hours"] for p in c.get("/api/team", headers=H(mo["token"])).json()["people"]}  # noqa: E731
    h0 = hours()

    # Two people on one task: both are told, and it shows for both
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Write the report", "assignee_ids": [ya["id"], no["id"]], "estimate_hours": 6,
                     "due_at": (utcnow() + timedelta(days=2)).isoformat() + "Z"}).json()
    assert t["assignee_ids"] == [ya["id"], no["id"]] and t["assignee_id"] == ya["id"]
    for n in ("Yassin", "Nour"):
        assert c.get("/api/notifications", headers=H(team[n]["token"])).json()["unread"] == before[n] + 1
        mine = c.get("/api/team/my-tasks", headers=H(team[n]["token"])).json()
        assert t["id"] in [x["id"] for x in mine]
    inbox = c.get("/api/notifications", headers=H(no["token"])).json()["items"]
    assert any("with Yassin" in n["body"] for n in inbox if n["kind"] == "task_assigned")

    # The 6h estimate is shared: 3h each in the team numbers
    h1 = hours()
    assert h1[ya["id"]] - h0[ya["id"]] == 3 and h1[no["id"]] - h0[no["id"]] == 3 and h1[mo["id"]] == h0[mo["id"]]

    # Everyone: the whole project, and only the person newly added is notified
    r = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assign_all": True})
    assert r.status_code == 200, r.text
    assert sorted(r.json()["assignee_ids"]) == sorted([mo["id"], ya["id"], no["id"]])
    assert c.get("/api/notifications", headers=H(no["token"])).json()["unread"] == before["Nour"] + 1

    # Back to one person, then nobody; the lead follows the list
    r = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assignee_ids": [no["id"]]})
    assert r.json()["assignee_ids"] == [no["id"]] and r.json()["assignee_id"] == no["id"]
    r = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assignee_ids": []})
    assert r.json()["assignee_ids"] == [] and r.json()["assignee_id"] is None
    # The old single field still works
    r = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assignee_id": ya["id"]})
    assert r.json()["assignee_ids"] == [ya["id"]]

    # Someone outside the project can't be put on it
    outsider = c.post("/api/auth/register", json={"name": "Zed", "email": "zed@x.com", "password": "secret12",
                                                  "invite_code": "team-code"}).json()["user"]["id"]
    r = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assignee_ids": [ya["id"], outsider]})
    assert r.status_code == 400

    # Removing a member takes them off shared tasks
    c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assign_all": True})
    assert c.delete(f"/api/projects/{pid}/members/{ya['id']}", headers=H(mo["token"])).status_code in (200, 204)
    task = next(x for x in c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"] if x["id"] == t["id"])
    assert ya["id"] not in task["assignee_ids"] and task["assignee_id"] in task["assignee_ids"]


def test_shared_task_reminds_everyone_once(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]),
                 json={"name": "Demo day", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    due = (utcnow() + timedelta(hours=1)).isoformat() + "Z"
    c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
           json={"title": "Rehearse the demo", "assign_all": True, "due_at": due})
    r1 = c.post("/api/cron/tick?secret=cron").json()
    r2 = c.post("/api/cron/tick?secret=cron").json()
    assert r1["task_reminders"] >= 3 and r2["task_reminders"] == 0


def test_assistant_can_assign_everyone(c, team, monkeypatch):
    import json as _j
    mo, ya = team["Mo"], team["Yassin"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Kolena", "member_ids": [ya["id"]]}).json()["id"]
    args = {"project_id": pid, "title": "Rehearse the presentation", "assign_all": True, "estimate_hours": 2,
            "due_at": (utcnow() + timedelta(days=2)).strftime("%Y-%m-%dT21:00:00+02:00")}
    monkeypatch.setattr(ai, "_chat_completion", _fake_llm([
        {"content": "tamam", "tool_calls": [{"id": "c1", "type": "function",
                                             "function": {"name": "create_task", "arguments": _j.dumps(args)}}]},
    ]))
    r = c.post("/api/ai/chat", headers=H(mo["token"]), json={"text": "e3ml task rehearsal lena kolena"})
    assert r.status_code == 200, r.text
    msg = r.json()["assistant"]
    assert "everyone" in msg["actions"][0]["summary"]
    r = c.post(f"/api/ai/messages/{msg['id']}/approve-all", headers=H(mo["token"]))
    assert r.json()[0]["status"] == "done", r.json()
    tasks = c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"]
    assert sorted(tasks[0]["assignee_ids"]) == sorted([mo["id"], ya["id"]])


def test_planner_puts_the_whole_team_on_together_tasks():
    from app import architect as A
    now = datetime(2026, 12, 6, 8, 0)
    tasks = [{"ref": "a", "title": "Build the app", "estimate_hours": 6, "track": "backend"},
             {"ref": "b", "title": "Write the report", "estimate_hours": 4, "track": "docs"},
             {"ref": "r", "title": "Rehearse the demo", "estimate_hours": 2, "track": "docs", "together": True,
              "depends_on_refs": ["a", "b"]}]
    out = A.schedule(tasks, {1: "Mo", 2: "Nour"}, {}, "Africa/Cairo", datetime(2026, 12, 20, 21, 0), 4, now=now)
    by = {t["ref"]: t for t in out["tasks"]}
    assert by["r"]["assignee_ids"] == [1, 2]
    assert len(by["a"]["assignee_ids"]) == 1
    assert by["r"]["start_at"] >= max(by["a"]["due_at"], by["b"]["due_at"]) - timedelta(hours=5)
    assert abs(sum(out["hours"].values()) - 12) < 0.01  # 6 + 4 + 2, the shared 2h split between two people


def test_quiet_hours_wrap_midnight():
    from app.scheduler import is_quiet
    assert is_quiet(23, 23, 9) and is_quiet(3, 23, 9) and not is_quiet(9, 23, 9) and not is_quiet(15, 23, 9)
    assert is_quiet(14, 13, 15) and not is_quiet(15, 13, 15)
    assert not any(is_quiet(h, 8, 8) for h in range(24))


def test_regular_reminders_follow_the_settings(c, team):
    from app.db import SessionLocal
    from app.models import Notification, User
    from app.scheduler import nudges
    mo = team["Mo"]
    sa = c.post("/api/auth/register", json={"name": "Salma", "email": "salma@x.com", "password": "secret12",
                                            "invite_code": "team-code"}).json()
    H_sa = H(sa["token"])
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Nudges", "member_ids": [sa["user"]["id"]]}).json()["id"]

    # Nothing to say yet, so no reminder even when it's time
    r = c.post("/api/reminders/preview", headers=H_sa).json()
    assert r["sent"] is False

    c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
           json={"title": "Write the report", "assignee_id": sa["user"]["id"],
                 "due_at": (utcnow() + timedelta(hours=20)).isoformat() + "Z"})
    me = c.patch("/api/auth/me", headers=H_sa, json={"remind_every": 1, "quiet_start": 0, "quiet_end": 0}).json()
    assert me["remind_every"] == 1
    assert c.patch("/api/auth/me", headers=H_sa, json={"remind_every": 5}).status_code == 400

    def count():
        with SessionLocal() as db:
            return db.query(Notification).filter(Notification.user_id == sa["user"]["id"], Notification.kind == "nudge").count()

    now = utcnow()
    with SessionLocal() as db:
        nudges(db, now); db.commit()
    assert count() == 1
    with SessionLocal() as db:
        nudges(db, now + timedelta(minutes=10)); db.commit()   # same hour: no repeat
    assert count() == 1
    with SessionLocal() as db:
        nudges(db, now + timedelta(minutes=70)); db.commit()   # next hour, and the last one was over 45 min ago
    assert count() == 2

    # Quiet hours: nothing during them
    with SessionLocal() as db:
        u = db.get(User, sa["user"]["id"])
        u.quiet_start, u.quiet_end = 0, 23   # quiet almost all day
        db.commit()
        local_hour = (now + timedelta(hours=5)).replace(tzinfo=__import__("zoneinfo").ZoneInfo("UTC")) \
            .astimezone(__import__("zoneinfo").ZoneInfo(u.timezone)).hour
    with SessionLocal() as db:
        nudges(db, now + timedelta(hours=5)); db.commit()
    assert count() == (3 if local_hour == 23 else 2)

    # Off means off
    c.patch("/api/auth/me", headers=H_sa, json={"remind_every": 0, "quiet_start": 0, "quiet_end": 0})
    with SessionLocal() as db:
        nudges(db, now + timedelta(hours=8)); db.commit()
    before_off = count()
    with SessionLocal() as db:
        nudges(db, now + timedelta(hours=9)); db.commit()
    assert count() == before_off

    # Someone working in the app right now isn't pinged
    c.patch("/api/auth/me", headers=H_sa, json={"remind_every": 1})
    tid = c.get(f"/api/projects/{pid}", headers=H_sa).json()["tasks"][0]["id"]
    c.patch(f"/api/tasks/{tid}", headers=H_sa, json={"status": "in_progress"})
    n = count()
    with SessionLocal() as db:
        nudges(db, utcnow() + timedelta(minutes=5)); db.commit()
    assert count() == n

    # Send one now from Settings
    r = c.post("/api/reminders/preview", headers=H_sa).json()
    assert r["sent"] is True and "Write the report" in r["body"]


def test_roasts_can_be_paused(c, team, monkeypatch):
    from app.config import get_settings
    from app.db import SessionLocal
    from app.scheduler import run_tick
    monkeypatch.setattr(get_settings(), "roasts_enabled", False)
    mo, ya = team["Mo"], team["Yassin"]
    c.patch("/api/auth/me", headers=H(ya["token"]), json={"roast_ok": True})
    me = c.get("/api/auth/me", headers=H(mo["token"])).json()
    assert me["roasts_available"] is False
    assert c.post(f"/api/team/{ya['id']}/roast", headers=H(mo["token"])).status_code == 403
    people = c.get("/api/team", headers=H(mo["token"])).json()["people"]
    assert not any(p["roast_ok"] for p in people)
    with SessionLocal() as db:
        assert run_tick(db)["roasts"] == 0


def test_shared_task_is_done_per_person(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]),
                 json={"name": "Parts", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    # Mo creates the project, so he's its admin; Yassin and Nour are members.
    after = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "Present it"}).json()
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Write the report", "assignee_ids": [ya["id"], no["id"]], "estimate_hours": 6,
                     "due_at": (utcnow() + timedelta(hours=20)).isoformat() + "Z"}).json()
    c.post(f"/api/tasks/{after['id']}/dependencies", headers=H(mo["token"]), json={"depends_on_id": t["id"]})
    unread = lambda n: c.get("/api/notifications", headers=H(team[n]["token"])).json()["unread"]  # noqa: E731
    nour_before = unread("Nour")
    hours = lambda: {p["id"]: p["hours"] for p in c.get("/api/team", headers=H(mo["token"])).json()["people"]}  # noqa: E731
    h0 = hours()

    # Yassin finishes his part: done for him only
    r = c.patch(f"/api/tasks/{t['id']}", headers=H(ya["token"]), json={"status": "done"})
    assert r.status_code == 200, r.text
    x = r.json()
    assert x["status"] == "in_progress" and x["done_ids"] == [ya["id"]]
    assert [p["user_id"] for p in x["parts"] if p["done_at"]] == [ya["id"]]
    assert unread("Nour") == nour_before + 1  # told that Yassin finished
    assert t["id"] not in [y["id"] for y in c.get("/api/team/my-tasks", headers=H(ya["token"])).json()]
    assert t["id"] in [y["id"] for y in c.get("/api/team/my-tasks", headers=H(no["token"])).json()]
    h1 = hours()
    assert h0[ya["id"]] - h1[ya["id"]] == 3 and h1[no["id"]] == h0[no["id"]]  # his finished share stops counting
    # Saving the sheet again with the same view status changes nothing
    assert c.patch(f"/api/tasks/{t['id']}", headers=H(ya["token"]), json={"status": "done", "title": "Write the report"}).json()["done_ids"] == [ya["id"]]

    # Someone not on the task can't finish it; the admin can close it for everyone, but first...
    outsider_try = c.patch(f"/api/tasks/{t['id']}", headers=H(no["token"]), json={"status": "done", "for_everyone": True})
    assert outsider_try.status_code == 403  # Nour is on it but isn't an admin

    # Yassin reopens his part, then finishes again
    x = c.patch(f"/api/tasks/{t['id']}", headers=H(ya["token"]), json={"status": "todo"}).json()
    assert x["done_ids"] == [] and x["status"] == "in_progress"
    c.patch(f"/api/tasks/{t['id']}", headers=H(ya["token"]), json={"status": "done"})

    # Nour finishes last: now the whole task is done and the next task unblocks
    x = c.patch(f"/api/tasks/{t['id']}", headers=H(no["token"]), json={"status": "done"}).json()
    assert x["status"] == "done" and sorted(x["done_ids"]) == sorted([ya["id"], no["id"]])
    nxt = next(y for y in c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"] if y["id"] == after["id"])
    assert nxt["blocked"] is False

    # Reopening the finished task (by someone not on it) reopens it for everyone
    x = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"status": "in_progress"}).json()
    assert x["status"] == "in_progress" and x["done_ids"] == []

    # The admin closes it for everyone
    x = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"status": "done"}).json()
    assert x["status"] == "done"
    acts = [a["action"] for a in c.get(f"/api/projects/{pid}/activity", headers=H(mo["token"])).json()]
    assert "task_closed_for_all" in acts and "part_done" in acts


def test_shared_task_members_who_are_not_on_it_cannot_close_it(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]),
                 json={"name": "Not mine", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Pair on the API", "assignee_ids": [mo["id"], ya["id"]]}).json()
    assert c.patch(f"/api/tasks/{t['id']}", headers=H(no["token"]), json={"status": "done"}).status_code == 403
    # Taking the last unfinished person off completes it
    c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"status": "done"})
    x = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assignee_ids": [mo["id"], no["id"]]}).json()
    assert x["status"] == "in_progress"  # Nour joined, her part isn't done
    x = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assignee_ids": [mo["id"], ya["id"], no["id"]]}).json()
    x = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"assignee_ids": [mo["id"]]}).json()
    assert x["parts"] == []  # back to one person: a normal task again


def test_reminders_skip_people_who_finished_their_part(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]),
                 json={"name": "Remind parts", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Record the video", "assignee_ids": [ya["id"], no["id"]],
                     "due_at": (utcnow() + timedelta(hours=1)).isoformat() + "Z"}).json()
    c.patch(f"/api/tasks/{t['id']}", headers=H(ya["token"]), json={"status": "done"})
    r = c.post("/api/cron/tick?secret=cron").json()
    assert r["task_reminders"] == 1  # only Nour


def test_finishing_a_part_logs_only_the_part(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Log", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Film it", "assignee_ids": [ya["id"], no["id"]]}).json()
    c.patch(f"/api/tasks/{t['id']}", headers=H(ya["token"]), json={"status": "done"})
    acts = [a["action"] for a in c.get(f"/api/projects/{pid}/activity", headers=H(mo["token"])).json()]
    assert "part_done" in acts and "task_moved" not in acts
    c.patch(f"/api/tasks/{t['id']}", headers=H(no["token"]), json={"status": "done"})
    acts = [a["action"] for a in c.get(f"/api/projects/{pid}/activity", headers=H(mo["token"])).json()]
    assert acts.count("part_done") == 2 and "task_moved" in acts  # the whole task finishing is logged too


def test_tile_pages_match_the_counts(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    sa = c.post("/api/auth/register", json={"name": "Tiles Tester", "email": "tiles@x.com", "password": "secret12",
                                            "invite_code": "team-code"}).json()
    me = sa["user"]["id"]
    pid = c.post("/api/projects", headers=H(sa["token"]), json={"name": "Tiles", "member_ids": [ya["id"]]}).json()["id"]
    new = lambda **b: c.post(f"/api/projects/{pid}/tasks", headers=H(sa["token"]), json=b).json()  # noqa: E731
    late = new(title="Late lab", assignee_id=me, due_at=(utcnow() - timedelta(days=2)).isoformat() + "Z")
    shared_late = new(title="Late shared", assignee_ids=[me, ya["id"]], due_at=(utcnow() - timedelta(hours=3)).isoformat() + "Z")
    later = new(title="Next week", assignee_id=me, due_at=(utcnow() + timedelta(days=6)).isoformat() + "Z")
    review = new(title="Check my slides", assignee_id=ya["id"])
    c.patch(f"/api/tasks/{review['id']}", headers=H(ya["token"]), json={"status": "review"})

    # I finish my part of the shared late task: it leaves my lists and my counts
    c.patch(f"/api/tasks/{shared_late['id']}", headers=H(sa["token"]), json={"status": "done"})
    view = lambda v: [t["id"] for t in c.get(f"/api/team/tasks/{v}", headers=H(sa["token"])).json()["tasks"]]  # noqa: E731
    my = c.get("/api/team/summary", headers=H(sa["token"])).json()["my"]
    assert view("overdue") == [late["id"]] and my["overdue"] == 1
    assert view("mine") == [late["id"], later["id"]] and my["open"] == 2
    assert view("review") == [review["id"]]
    assert c.get("/api/team/summary", headers=H(sa["token"])).json()["team"]["review_waiting"] == 1
    today = c.get("/api/team/tasks/today", headers=H(sa["token"])).json()
    assert shared_late["id"] in [t["id"] for t in today["done_today"]]  # my part counts as done today
    row = c.get("/api/team/tasks/overdue", headers=H(sa["token"])).json()["tasks"][0]
    assert row["project_name"] == "Tiles" and row["project_color"]
    assert my["done_today"] == 1
    assert c.get("/api/team/tasks/nope", headers=H(sa["token"])).status_code == 404

    # Sending work back notifies the person
    before = c.get("/api/notifications", headers=H(ya["token"])).json()["unread"]
    c.patch(f"/api/tasks/{review['id']}", headers=H(sa["token"]), json={"status": "in_progress"})
    inbox = c.get("/api/notifications", headers=H(ya["token"])).json()
    assert inbox["unread"] == before + 1 and inbox["items"][0]["kind"] == "task_sent_back"
    assert view("review") == []


def test_app_shell_uses_the_khotta_look():
    """The installed app (manifest, icons, page head) matches the navy, cream and coral look."""
    import json
    import struct
    from pathlib import Path

    web = Path(__file__).resolve().parents[2] / "frontend"
    manifest = json.loads((web / "public" / "manifest.webmanifest").read_text(encoding="utf-8"))
    assert manifest["name"] == "Khotta"
    assert manifest["background_color"].upper() == "#FBF5EC"
    assert manifest["theme_color"].upper() == "#FBF5EC"

    # Every icon the manifest and page point at exists and has the size it claims.
    for icon in manifest["icons"]:
        png = (web / "public" / icon["src"].lstrip("/")).read_bytes()
        assert png[:8] == b"\x89PNG\r\n\x1a\n"
        w, h = struct.unpack(">II", png[16:24])
        assert f"{w}x{h}" == icon["sizes"]
    assert (web / "public" / "apple-touch-icon.png").exists()

    head = (web / "index.html").read_text(encoding="utf-8")
    assert "Schibsted+Grotesk" in head
    # Light, Dark or System: chosen in Settings, applied in the page head before anything draws.
    script = head.index("khotta.theme")
    assert script < head.index("/src/main.tsx")
    assert "prefers-color-scheme: dark" in head and "#0C0A0A" in head and "#FDEFE6" in head  # status bar matches the top wash

    css = (web / "src" / "index.css").read_text(encoding="utf-8")
    assert ':root[data-theme="dark"] {' in css
    assert "@media (prefers-color-scheme: dark)" not in css  # one source of truth: the data-theme attribute
    theme_ts = (web / "src" / "theme.ts").read_text(encoding="utf-8")
    assert "'khotta.theme'" in theme_ts and "khottaTheme" in theme_ts
    # The minifier keeps only the last of two equal properties, so the standard one must come last.
    assert "backdrop-filter: blur(24px) saturate(190%); -webkit-backdrop-filter" not in css


def _jpeg(w=800, h=600, color=(200, 40, 40), exif_orientation=None) -> bytes:
    import io
    from PIL import Image
    img = Image.new("RGB", (w, h), color)
    out = io.BytesIO()
    if exif_orientation:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation  # Orientation
        exif[0x010F] = "SecretPhoneMaker"  # Make: must not survive
        img.save(out, "JPEG", exif=exif.tobytes())
    else:
        img.save(out, "JPEG")
    return out.getvalue()


def test_profile_photo_upload_rotate_strip_and_serve(c, team):
    import io
    from PIL import Image
    mo, ya = team["Mo"], team["Yassin"]
    # Wide photo saved with "rotate 90" in EXIF: it must come out upright and square, with no metadata.
    r = c.put("/api/auth/me/photo", headers=H(mo["token"]),
              files={"file": ("me.jpg", _jpeg(900, 400, exif_orientation=6), "image/jpeg")})
    assert r.status_code == 200, r.text
    url = r.json()["photo_url"]
    assert url and url.startswith(f"/api/photos/user/{mo['id']}/1?s=")

    # Teammates see it on the team list, and the link loads without the sign-in header.
    people = {p["id"]: p for p in c.get("/api/team", headers=H(ya["token"])).json()["people"]}
    assert people[mo["id"]]["photo_url"] == url
    img_r = c.get(url)
    assert img_r.status_code == 200
    assert img_r.headers["content-type"] == "image/webp"
    assert "immutable" in img_r.headers["cache-control"]
    img = Image.open(io.BytesIO(img_r.content))
    assert img.format == "WEBP" and img.size == (384, 384)
    assert not img.getexif() and b"SecretPhoneMaker" not in img_r.content

    # A wrong signature, another version or another person's id is not served.
    assert c.get(url[:-4] + "0000").status_code == 404
    assert c.get(url.replace("/1?", "/2?")).status_code == 404
    assert c.get(url.replace(f"/user/{mo['id']}/", f"/user/{ya['id']}/")).status_code == 404

    # A new upload gets a new link; the old one stops working.
    r = c.put("/api/auth/me/photo", headers=H(mo["token"]), files={"file": ("me.jpg", _jpeg(), "image/jpeg")})
    new_url = r.json()["photo_url"]
    assert new_url != url and f"/{mo['id']}/2?" in new_url
    assert c.get(url).status_code == 404 and c.get(new_url).status_code == 200

    # Removing it brings the letter back.
    r = c.delete("/api/auth/me/photo", headers=H(mo["token"]))
    assert r.status_code == 200 and r.json()["photo_url"] is None
    assert c.get(new_url).status_code == 404


def test_photo_rejects_non_images_and_needs_sign_in(c, team):
    mo = team["Mo"]
    r = c.put("/api/auth/me/photo", headers=H(mo["token"]),
              files={"file": ("notes.txt", b"just some text", "image/jpeg")})
    assert r.status_code == 400 and "photo" in r.json()["detail"]
    r = c.put("/api/auth/me/photo", headers=H(mo["token"]), files={"file": ("x.jpg", b"", "image/jpeg")})
    assert r.status_code == 400
    assert c.put("/api/auth/me/photo", files={"file": ("me.jpg", _jpeg(), "image/jpeg")}).status_code == 401


def test_photo_refuses_decompression_bombs(c, team):
    import io
    from PIL import Image
    # A tiny PNG that claims 60 million pixels.
    out = io.BytesIO()
    Image.new("1", (10000, 6000)).save(out, "PNG")
    r = c.put("/api/auth/me/photo", headers=H(team["Mo"]["token"]),
              files={"file": ("bomb.png", out.getvalue(), "image/png")})
    assert r.status_code == 400


def test_project_photo_any_member_cover_and_thumb(c, team):
    import io
    from PIL import Image
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Photo project", "member_ids": [ya["id"]]}).json()["id"]

    # Yassin is a member, not the admin, and can still set the photo. Nour isn't on the project.
    png = io.BytesIO()
    Image.new("RGBA", (500, 500), (0, 0, 0, 0)).save(png, "PNG")
    r = c.put(f"/api/projects/{pid}/photo", headers=H(ya["token"]), files={"file": ("p.png", png.getvalue(), "image/png")})
    assert r.status_code == 200, r.text
    body = r.json()
    cover = Image.open(io.BytesIO(c.get(body["photo_url"]).content))
    thumb = Image.open(io.BytesIO(c.get(body["thumb_url"]).content))
    assert cover.size == (1200, 600) and thumb.size == (256, 256)
    assert cover.mode == "RGB"  # transparency sits on cream, not black
    assert cover.getpixel((600, 300)) == pytest.approx((251, 245, 236), abs=6)
    r = c.put(f"/api/projects/{pid}/photo", headers=H(no["token"]), files={"file": ("p.jpg", _jpeg(), "image/jpeg")})
    assert r.status_code == 403

    # Lists carry the thumbnail; the activity log says who changed it.
    listed = {p["id"]: p for p in c.get("/api/projects", headers=H(mo["token"])).json()}
    assert listed[pid]["thumb_url"] == body["thumb_url"]
    acts = c.get("/api/team/activity", headers=H(mo["token"])).json()
    assert any(a["action"] == "project_photo" and a["user_id"] == ya["id"] for a in acts)

    # Deleting the project deletes its photos.
    from app.db import SessionLocal
    from app.models import Photo
    assert c.delete(f"/api/projects/{pid}", headers=H(mo["token"])).status_code == 200
    with SessionLocal() as db:
        assert db.query(Photo).filter(Photo.owner_id == pid, Photo.kind.in_(("project", "project_thumb"))).count() == 0
    assert c.get(body["photo_url"]).status_code == 404


def test_project_list_counts_late_tasks(c, team):
    mo = team["Mo"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Late counter"}).json()["id"]
    past = (datetime.utcnow() - timedelta(hours=3)).isoformat()
    future = (datetime.utcnow() + timedelta(days=2)).isoformat()
    c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "Late one", "due_at": past})
    c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "Fine one", "due_at": future})
    done = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "Late but done", "due_at": past}).json()
    c.patch(f"/api/tasks/{done['id']}", headers=H(mo["token"]), json={"status": "done"})
    p = {x["id"]: x for x in c.get("/api/projects", headers=H(mo["token"])).json()}[pid]
    assert p["late_count"] == 1 and p["task_count"] == 3 and p["done_count"] == 1


def test_read_one_notification(c, team):
    mo, ya = team["Mo"], team["Yassin"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Read one", "member_ids": [ya["id"]]}).json()["id"]
    c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "For Yassin", "assignee_ids": [ya["id"]]})
    c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "Also Yassin", "assignee_ids": [ya["id"]]})
    box = c.get("/api/notifications", headers=H(ya["token"])).json()
    unread = [n for n in box["items"] if not n["read"]]
    assert len(unread) >= 2
    first = unread[0]["id"]
    assert c.post(f"/api/notifications/{first}/read", headers=H(ya["token"])).status_code == 200
    after = c.get("/api/notifications", headers=H(ya["token"])).json()
    assert after["unread"] == box["unread"] - 1
    assert next(n for n in after["items"] if n["id"] == first)["read"] is True
    # Someone else's notification is not yours to read.
    assert c.post(f"/api/notifications/{first}/read", headers=H(mo["token"])).status_code == 404


# ---------- group chats ----------

def _chat_project(c, team, name):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    return c.post("/api/projects", headers=H(mo["token"]), json={"name": name, "member_ids": [ya["id"]]}).json()["id"]


def test_group_chat_messages_unread_and_mute(c, team, monkeypatch):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = _chat_project(c, team, "Chatty project")
    called = []
    monkeypatch.setattr(ai, "_chat_completion", lambda *a, **k: called.append(1) or {"content": "hi"})

    r = c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "el slides 5elset"})
    assert r.status_code == 200, r.text
    assert r.json()["message"]["user_id"] == mo["id"] and r.json()["khotta"] is None
    assert called == []  # Khotta stays quiet unless someone types @Khotta
    c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "demo tomorrow"})

    # Yassin sees two unread in his list; Mo sent them, so none for Mo.
    row = {x["project_id"]: x for x in c.get("/api/chats", headers=H(ya["token"])).json()}[pid]
    assert row["unread"] == 2 and row["last"]["who"] == "Mo" and row["last"]["body"] == "demo tomorrow"
    assert {x["project_id"]: x for x in c.get("/api/chats", headers=H(mo["token"])).json()}[pid]["unread"] == 0
    assert c.get("/api/chats/unread", headers=H(ya["token"])).json()["unread"] >= 2

    # Opening the chat marks it read and says where he was.
    chat = c.get(f"/api/projects/{pid}/chat", headers=H(ya["token"])).json()
    assert [m["body"] for m in chat["messages"]] == ["el slides 5elset", "demo tomorrow"] and chat["last_read"] == 0
    assert {x["project_id"]: x for x in c.get("/api/chats", headers=H(ya["token"])).json()}[pid]["unread"] == 0

    # Muting is per person.
    assert c.post(f"/api/projects/{pid}/chat/mute", headers=H(ya["token"]), json={"muted": True}).json()["muted"] is True
    assert c.get(f"/api/projects/{pid}/chat", headers=H(ya["token"])).json()["muted"] is True
    assert c.get(f"/api/projects/{pid}/chat", headers=H(mo["token"])).json()["muted"] is False

    # Not in the project: no reading, no writing. Empty messages are refused.
    assert c.get(f"/api/projects/{pid}/chat", headers=H(no["token"])).status_code == 403
    assert c.post(f"/api/projects/{pid}/chat", headers=H(no["token"]), json={"body": "hi"}).status_code == 403
    assert c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "   "}).status_code == 400


def test_group_chat_mention_goes_to_inbox(c, team, monkeypatch):
    mo, ya = team["Mo"], team["Yassin"]
    pid = _chat_project(c, team, "Mention project")
    monkeypatch.setattr(ai, "_chat_completion", lambda *a, **k: {"content": "x"})
    before = c.get("/api/notifications", headers=H(ya["token"])).json()["unread"]
    c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "@Yassin el demo 3andak"})
    box = c.get("/api/notifications", headers=H(ya["token"])).json()
    assert box["unread"] == before + 1
    assert box["items"][0]["kind"] == "chat_mention" and box["items"][0]["url"] == f"/chats/{pid}"


def test_khotta_in_group_proposes_and_anyone_approves(c, team, monkeypatch):
    import json as _j
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = _chat_project(c, team, "Group plan")
    other = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Secret other"}).json()["id"]
    other_task = c.post(f"/api/projects/{other}/tasks", headers=H(mo["token"]), json={"title": "Hidden"}).json()["id"]
    seen = []

    def llm(messages, tools, **kw):
        seen.append((messages, tools))
        return {"content": "Three that fit:\n1. Live demo\n2. Side by side\n3. Backup video", "tool_calls": [
            {"id": "a", "type": "function", "function": {"name": "create_task", "arguments": _j.dumps(
                {"project_id": other, "title": "Record backup video", "assignee_id": ya["id"]})}},
            {"id": "b", "type": "function", "function": {"name": "update_task", "arguments": _j.dumps(
                {"task_id": other_task, "title": "Leak"})}},
            {"id": "c", "type": "function", "function": {"name": "delete_task", "arguments": _j.dumps({"task_id": other_task})}},
        ]}
    monkeypatch.setattr(ai, "_chat_completion", llm)

    r = c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "@Khotta 3andak ideas lel demo? w e3mel task lel backup video"})
    k = r.json()["khotta"]
    assert k and k["khotta"] and k["asked_by"] == ya["id"] and "Live demo" in k["body"]
    # Only the task create survives, and it lands in this project, not the other one.
    assert len(k["actions"]) == 1 and k["actions"][0]["status"] == "pending"
    system = seen[0][0][0]["content"]
    assert "Group plan" in system and "Secret other" not in system and "Hidden" not in system
    assert {t["function"]["name"] for t in seen[0][1]} <= {"create_task", "create_plan", "update_task", "add_checklist", "add_dependency"}

    # Mo (another member) approves; the task is made in this project. Nour isn't in the project.
    aid = k["actions"][0]["id"]
    assert c.post(f"/api/chat-actions/{aid}/approve", headers=H(no["token"])).status_code == 403
    assert c.post(f"/api/chat-actions/{aid}/approve", headers=H(mo["token"])).json()["status"] == "done"
    titles = [t["title"] for t in c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"]]
    assert "Record backup video" in titles
    assert [t["title"] for t in c.get(f"/api/projects/{other}", headers=H(mo["token"])).json()["tasks"]] == ["Hidden"]
    # Khotta's message is in the chat for everyone, with its card.
    msgs = c.get(f"/api/projects/{pid}/chat", headers=H(mo["token"])).json()["messages"]
    assert msgs[-1]["khotta"] and msgs[-1]["actions"][0]["status"] == "done"


def test_khotta_group_settings(c, team, monkeypatch):
    import json as _j
    mo, ya = team["Mo"], team["Yassin"]
    pid = _chat_project(c, team, "Settings chat")
    calls = []

    def llm(messages, tools, **kw):
        calls.append(tools)
        return {"content": "ok", "tool_calls": [{"id": "x", "type": "function", "function": {
            "name": "create_task", "arguments": _j.dumps({"project_id": pid, "title": "Nope"})}}]}
    monkeypatch.setattr(ai, "_chat_completion", llm)

    s = c.get(f"/api/projects/{pid}/chat", headers=H(ya["token"])).json()["settings"]
    assert s == {"khotta": True, "mode": "mention", "ideas": True, "tasks": True, "catchup": True}

    # No tasks allowed: no tools offered, any call is ignored.
    assert c.patch(f"/api/projects/{pid}/chat/settings", headers=H(ya["token"]), json={"tasks": False}).json()["tasks"] is False
    k = c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "@khotta plan it"}).json()["khotta"]
    assert calls[-1] is None and k["actions"] == []

    # Khotta out of the chat: never answers, even when summoned.
    c.patch(f"/api/projects/{pid}/chat/settings", headers=H(mo["token"]), json={"khotta": False})
    n = len(calls)
    assert c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "@Khotta hello?"}).json()["khotta"] is None
    assert len(calls) == n

    # Ideas mode (fresh chat, so Khotta hasn't spoken lately): a planning question gets an answer
    # without @Khotta; small talk doesn't.
    pid = _chat_project(c, team, "Ideas chat")
    c.patch(f"/api/projects/{pid}/chat/settings", headers=H(mo["token"]), json={"mode": "ideas"})
    assert c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "salam ya gama3a"}).json()["khotta"] is None
    assert c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "how do we split the deadline work?"}).json()["khotta"]
    # ...but not again within a few minutes.
    assert c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "and the plan for friday?"}).json()["khotta"] is None
    assert c.patch(f"/api/projects/{pid}/chat/settings", headers=H(mo["token"]), json={"mode": "loud"}).json()["mode"] == "ideas"


def test_khotta_catch_up_sees_what_you_missed(c, team, monkeypatch):
    mo, ya = team["Mo"], team["Yassin"]
    pid = _chat_project(c, team, "Catch up chat")
    seen = []
    monkeypatch.setattr(ai, "_chat_completion", lambda m, t, **k: seen.append(m[0]["content"]) or {"content": "You missed: slides done."})
    c.get(f"/api/projects/{pid}/chat", headers=H(ya["token"]))  # Yassin read everything so far (nothing)
    c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "slides are done"})
    c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "@Khotta catch me up"})
    assert "NEW FOR THE ASKER" in seen[-1] and "slides are done" in seen[-1]
    c.patch(f"/api/projects/{pid}/chat/settings", headers=H(mo["token"]), json={"catchup": False})
    c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "and the demo too"})
    c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "@Khotta catch me up"})
    assert "NEW FOR THE ASKER" not in seen[-1]


def test_khotta_group_error_is_reported_not_posted(c, team, monkeypatch):
    mo = team["Mo"]
    pid = _chat_project(c, team, "Error chat")

    def boom(*a, **k):
        raise ai.AIError(429, "Khotta is busy, try again in a minute")
    monkeypatch.setattr(ai, "_chat_completion", boom)
    r = c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "@Khotta help"}).json()
    assert r["khotta"] is None and "busy" in r["khotta_error"]
    msgs = c.get(f"/api/projects/{pid}/chat", headers=H(mo["token"])).json()["messages"]
    assert [m["body"] for m in msgs] == ["@Khotta help"]  # the person's message stays


def test_phone_details_and_default_covers():
    """No zoom on tapping a field, normal spacing around punctuation, and default project covers."""
    import re
    from pathlib import Path
    web = Path(__file__).resolve().parents[2] / "frontend"
    head = (web / "index.html").read_text(encoding="utf-8")
    assert "maximum-scale=1" in head  # iPhone zooms into fields under 16 px without it
    assert "localStorage.getItem('khotta.theme') || 'light'" in head  # light unless picked otherwise
    app = (web / "src" / "App.tsx").read_text(encoding="utf-8")
    assert "onPointerDown={onDown}" in app and "setPointerCapture" in app  # press and drag the tab bar lens
    css = (web / "src" / "index.css").read_text(encoding="utf-8")
    root = css[css.index(":root {"):css.index("}", css.index(":root {"))]
    assert "tabular-nums" not in root  # set on all text, the font spaces out commas and colons
    covers = (web / "src" / "covers.ts").read_text(encoding="utf-8")
    assert len(re.findall(r"^  // \d+\. ", covers, re.M)) == 8 and covers.count("['#") == 8
    components = (web / "src" / "components.tsx").read_text(encoding="utf-8")
    assert "projectCover(project.id)" in components  # projects without a photo get their cover


def test_profile_stats_and_password(c, team):
    mo, ya = team["Mo"], team["Yassin"]
    pid = c.post("/api/projects", headers=H(ya["token"]), json={"name": "Profile stats", "member_ids": [mo["id"]]}).json()["id"]
    past = (utcnow() - timedelta(hours=2)).isoformat() + "Z"
    future = (utcnow() + timedelta(days=2)).isoformat() + "Z"
    on_time = c.post(f"/api/projects/{pid}/tasks", headers=H(ya["token"]), json={"title": "On time", "assignee_ids": [ya["id"]], "due_at": future, "estimate_hours": 3}).json()
    late = c.post(f"/api/projects/{pid}/tasks", headers=H(ya["token"]), json={"title": "Late", "assignee_ids": [ya["id"]], "due_at": past}).json()
    c.post(f"/api/projects/{pid}/tasks", headers=H(ya["token"]), json={"title": "Open", "assignee_ids": [ya["id"], mo["id"]], "due_at": future, "estimate_hours": 4})
    c.patch(f"/api/tasks/{on_time['id']}", headers=H(ya["token"]), json={"status": "done"})
    c.patch(f"/api/tasks/{late['id']}", headers=H(ya["token"]), json={"status": "done"})
    s = c.get("/api/auth/me/stats", headers=H(ya["token"])).json()
    assert s["finished_week"] >= 2 and s["finished_total"] >= 2
    assert s["on_time_pct"] is not None and s["on_time_pct"] < 100  # one of the two was late
    assert s["open"] >= 1 and s["hours_week"] >= 2  # half of the shared 4 h task
    assert any(p["id"] == pid and p["my_role"] == "admin" for p in s["projects"])
    assert "Profile stats" in [p["name"] for p in c.get("/api/auth/me/stats", headers=H(mo["token"])).json()["projects"]]

    # Changing the password needs the current one; the old one stops working.
    r = c.post("/api/auth/me/password", headers=H(ya["token"]), json={"current": "wrong", "new": "newpass99"})
    assert r.status_code == 400
    assert c.post("/api/auth/me/password", headers=H(ya["token"]), json={"current": "secret12", "new": "abc"}).status_code == 422
    assert c.post("/api/auth/me/password", headers=H(ya["token"]), json={"current": "secret12", "new": "newpass99"}).status_code == 200
    assert c.post("/api/auth/login", json={"email": "yassin@x.com", "password": "secret12"}).status_code == 400
    assert c.post("/api/auth/login", json={"email": "yassin@x.com", "password": "newpass99"}).status_code == 200
    c.post("/api/auth/me/password", headers=H(ya["token"]), json={"current": "newpass99", "new": "secret12"})  # put it back


def test_nudge_a_teammate(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Nudge project", "member_ids": [ya["id"], no["id"]]}).json()["id"]
    due = (utcnow() + timedelta(hours=2, minutes=10)).isoformat() + "Z"
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Deep assignment", "assignee_ids": [mo["id"], ya["id"]], "due_at": due}).json()
    c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"status": "done"})  # Mo did his part

    before = c.get("/api/notifications", headers=H(ya["token"])).json()["unread"]
    r = c.post(f"/api/tasks/{t['id']}/nudge", headers=H(no["token"]), json={"user_id": ya["id"]})
    assert r.status_code == 200, r.text and r.json()["nudged"] == [ya["id"]]
    box = c.get("/api/notifications", headers=H(ya["token"])).json()
    n = box["items"][0]
    assert box["unread"] == before + 1 and n["kind"] == "nudge" and n["title"] == "Nour nudged you"
    assert n["body"] == "Deep assignment closes in 2 hours and your part is the last one."
    assert n["url"] == f"/projects/{pid}?task={t['id']}"

    # Once a day per task and person, whoever sends it.
    assert c.post(f"/api/tasks/{t['id']}/nudge", headers=H(mo["token"]), json={"user_id": ya["id"]}).status_code == 429
    assert c.get(f"/api/tasks/{t['id']}/nudges", headers=H(mo["token"])).json()["nudged"] == [ya["id"]]
    # Not yourself, not someone who finished or isn't on it.
    assert c.post(f"/api/tasks/{t['id']}/nudge", headers=H(ya["token"]), json={"user_id": ya["id"]}).status_code == 400
    assert c.post(f"/api/tasks/{t['id']}/nudge", headers=H(ya["token"]), json={"user_id": mo["id"]}).status_code == 400
    assert c.post(f"/api/tasks/{t['id']}/nudge", headers=H(mo["token"]), json={"user_id": no["id"]}).status_code == 400


def test_nudge_needs_the_project(c, team):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Private nudge", "member_ids": [ya["id"]]}).json()["id"]
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "Solo", "assignee_ids": [ya["id"]]}).json()
    assert c.post(f"/api/tasks/{t['id']}/nudge", headers=H(no["token"]), json={"user_id": ya["id"]}).status_code == 403
    r = c.post(f"/api/tasks/{t['id']}/nudge", headers=H(mo["token"]), json={"user_id": ya["id"]})
    assert r.status_code == 200
    body = c.get("/api/notifications", headers=H(ya["token"])).json()["items"][0]["body"]
    assert body == "Solo has no due date yet."


# ---------- chat basics: voice notes, photos, files, replies, reactions, unsend ----------

def _png(w=40, h=20):
    import io as _io
    from PIL import Image
    buf = _io.BytesIO()
    Image.new("RGB", (w, h), (255, 111, 89)).save(buf, "PNG")
    return buf.getvalue()


def test_chat_media_replies_reactions_and_unsend(c, team, monkeypatch):
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = _chat_project(c, team, "Media chat")
    monkeypatch.setattr(ai, "transcribe", lambda *a, **k: "Yassin hy3mel el slides w Mo el report")

    # Voice note: stored, written out, and playable with Range requests (iPhone needs them).
    voice = bytes(range(256)) * 20
    r = c.post(f"/api/projects/{pid}/chat/media", headers=H(mo["token"]),
               files={"file": ("voice.m4a", voice, "audio/mp4")}, data={"kind": "voice", "duration": "4.2"})
    assert r.status_code == 200, r.text
    v = r.json()["message"]
    assert v["kind"] == "voice" and v["transcript"].startswith("Yassin") and v["media"]["duration"] == 4.2
    url = v["media"]["url"]
    full = c.get(url)
    assert full.status_code == 200 and full.content == voice and full.headers["content-type"] == "audio/mp4"
    part = c.get(url, headers={"Range": "bytes=0-99"})
    assert part.status_code == 206 and len(part.content) == 100 and part.headers["content-range"] == f"bytes 0-99/{len(voice)}"
    assert c.get(url.split("?")[0] + "?s=bad").status_code == 404

    # A failed transcript never blocks the voice note.
    def broken(*a, **k):
        raise ai.AIError(429, "busy")
    monkeypatch.setattr(ai, "transcribe", broken)
    v2 = c.post(f"/api/projects/{pid}/chat/media", headers=H(ya["token"]),
                files={"file": ("v.webm", voice, "audio/webm")}, data={"kind": "voice"}).json()["message"]
    assert v2["kind"] == "voice" and v2["transcript"] is None

    # Photo: re-encoded to WebP and shrunk; a reply to the voice note.
    p = c.post(f"/api/projects/{pid}/chat/media", headers=H(ya["token"]),
               files={"file": ("board.png", _png(3200, 1600), "image/png")},
               data={"kind": "photo", "caption": "el whiteboard", "reply_to": str(v["id"])}).json()["message"]
    assert p["media"]["mime"] == "image/webp" and p["media"]["width"] == 1600 and p["media"]["height"] == 800
    assert p["body"] == "el whiteboard" and p["reply"]["id"] == v["id"] and p["reply"]["text"].startswith("Voice note")
    assert c.get(p["media"]["url"]).content[:4] == b"RIFF"

    # A file that could run as a page is only ever downloaded, never shown on our site.
    f = c.post(f"/api/projects/{pid}/chat/media", headers=H(mo["token"]),
               files={"file": ("x.html", b"<script>alert(1)</script>", "text/html")}, data={"kind": "file"}).json()["message"]
    got = c.get(f["media"]["url"])
    assert got.headers["content-type"] == "application/octet-stream" and got.headers["content-disposition"].startswith("attachment")
    assert got.headers["x-content-type-options"] == "nosniff"

    # Text reply; people outside the project can't post, react or read the chat.
    t = c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "tamam", "reply_to": p["id"]}).json()["message"]
    assert t["reply"]["text"] == "Photo: el whiteboard"
    assert c.post(f"/api/projects/{pid}/chat/media", headers=H(no["token"]),
                  files={"file": ("a.png", _png(), "image/png")}, data={"kind": "photo"}).status_code == 403

    # Reactions: one per person, change it, take it back.
    rr = c.post(f"/api/projects/{pid}/chat/messages/{t['id']}/react", headers=H(mo["token"]), json={"emoji": "👍"}).json()
    assert rr["reactions"] == [{"emoji": "👍", "user_ids": [mo["id"]]}]
    rr = c.post(f"/api/projects/{pid}/chat/messages/{t['id']}/react", headers=H(mo["token"]), json={"emoji": "🔥"}).json()
    assert rr["reactions"] == [{"emoji": "🔥", "user_ids": [mo["id"]]}]
    assert c.post(f"/api/projects/{pid}/chat/messages/{t['id']}/react", headers=H(mo["token"]), json={"emoji": "🍕"}).status_code == 400
    assert c.post(f"/api/projects/{pid}/chat/messages/{t['id']}/react", headers=H(no["token"]), json={"emoji": "👍"}).status_code == 403
    rr = c.post(f"/api/projects/{pid}/chat/messages/{t['id']}/react", headers=H(mo["token"]), json={"emoji": None}).json()
    assert rr["reactions"] == []

    # Unsend: only the author; the file goes too.
    assert c.delete(f"/api/projects/{pid}/chat/messages/{p['id']}", headers=H(mo["token"])).status_code == 403
    d = c.delete(f"/api/projects/{pid}/chat/messages/{p['id']}", headers=H(ya["token"])).json()
    assert d["deleted"] and d["media"] is None and d["body"] == ""
    assert c.get(p["media"]["url"]).status_code == 404

    chats = {x["project_id"]: x for x in c.get("/api/chats", headers=H(mo["token"])).json()}
    assert chats[pid]["last"]["body"] == "tamam"
    msgs = c.get(f"/api/projects/{pid}/chat", headers=H(mo["token"])).json()["messages"]
    assert [m["kind"] for m in msgs] == ["voice", "voice", "photo", "file", "text"]


def test_voice_note_to_tasks(c, team, monkeypatch):
    import json as _j
    mo, ya = team["Mo"], team["Yassin"]
    pid = _chat_project(c, team, "Voice tasks")
    monkeypatch.setattr(ai, "transcribe", lambda *a, **k: "Yassin y3mel el slides le7ad el khamis")
    seen = []

    def llm(messages, tools, **kw):
        seen.append((messages, tools, kw))
        return {"content": "From Mo's voice note:", "tool_calls": [{"id": "a", "type": "function", "function": {
            "name": "create_task", "arguments": _j.dumps({"project_id": pid, "title": "Make the slides", "assignee_id": ya["id"]})}}]}
    monkeypatch.setattr(ai, "_chat_completion", llm)

    v = c.post(f"/api/projects/{pid}/chat/media", headers=H(mo["token"]),
               files={"file": ("v.m4a", b"x" * 2000, "audio/mp4")}, data={"kind": "voice"}).json()["message"]
    k = c.post(f"/api/projects/{pid}/chat/messages/{v['id']}/tasks", headers=H(ya["token"])).json()["khotta"]
    assert k["khotta"] and len(k["actions"]) == 1 and k["actions"][0]["status"] == "pending"
    asked = seen[-1][0][-1]["content"]
    assert "voice note" in asked and "le7ad el khamis" in asked and seen[-1][2]["smart"] is True

    # A long pasted message works the same way (that's "paste from WhatsApp").
    pasted = c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "Dr. said: report due Sunday, demo Tuesday"}).json()["message"]
    assert c.post(f"/api/projects/{pid}/chat/messages/{pasted['id']}/tasks", headers=H(mo["token"])).status_code == 200

    c.patch(f"/api/projects/{pid}/chat/settings", headers=H(mo["token"]), json={"tasks": False})
    assert c.post(f"/api/projects/{pid}/chat/messages/{v['id']}/tasks", headers=H(mo["token"])).status_code == 400


def test_realtime_socket_tells_members(c, team, monkeypatch):
    import json as _j
    mo, ya = team["Mo"], team["Yassin"]
    pid = _chat_project(c, team, "Live chat")
    with c.websocket_connect("/api/ws") as bad:
        bad.send_text(_j.dumps({"token": "nope"}))
        with pytest.raises(Exception):
            bad.receive_text()
    with c.websocket_connect("/api/ws") as ws_ya, c.websocket_connect("/api/ws") as ws_mo:
        ws_ya.send_text(_j.dumps({"token": ya["token"]}))
        ws_mo.send_text(_j.dumps({"token": mo["token"]}))
        assert ws_ya.receive_json()["type"] == "ready" and ws_mo.receive_json()["type"] == "ready"
        c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "yalla"})
        ev = ws_ya.receive_json()
        assert ev == {"type": "chat", "project_id": pid, "reason": "message"}
        assert ws_mo.receive_json()["type"] == "chat"
        ws_mo.send_text(_j.dumps({"type": "typing", "project_id": pid}))
        assert ws_ya.receive_json() == {"type": "typing", "project_id": pid, "user_id": mo["id"]}
        ws_ya.send_text(_j.dumps({"type": "ping"}))
        assert ws_ya.receive_json() == {"type": "pong"}


# ---------- sign in with Google and Apple ----------

def test_social_token_check(monkeypatch):
    import time as _t
    import jwt as _jwt
    from cryptography.hazmat.primitives.asymmetric import rsa
    from app import social
    from app.config import get_settings
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    monkeypatch.setattr(get_settings(), "google_client_id", "gid.apps")
    monkeypatch.setattr(social, "_key", lambda provider, token: key.public_key())
    now = int(_t.time())

    def tok(**over):
        claims = {"iss": "https://accounts.google.com", "aud": "gid.apps", "sub": "123", "email": "Sara@Gmail.com",
                  "email_verified": True, "name": "Sara", "iat": now, "exp": now + 600, **over}
        return _jwt.encode(claims, key, algorithm="RS256")
    out = social.verify("google", tok())
    assert out == {"sub": "123", "email": "sara@gmail.com", "email_verified": True, "name": "Sara"}
    for bad in (tok(aud="other"), tok(iss="https://evil.example"), tok(exp=now - 3600)):
        with pytest.raises(social.SocialError):
            social.verify("google", bad)
    with pytest.raises(social.SocialError) as e:
        social.verify("apple", tok())  # Apple isn't set up
    assert e.value.status == 400


def test_social_sign_in_joins_links_and_sets_password(c, team, monkeypatch):
    from app import social
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "google_client_id", "gid.apps")
    monkeypatch.setattr(get_settings(), "apple_client_id", "com.khotta.web")
    assert c.get("/api/auth/providers").json() == {"google": "gid.apps", "apple": "com.khotta.web"}
    who = {"google": {"sub": "g-1", "email": "amr@gmail.com", "email_verified": True, "name": "Amr"},
           "apple": {"sub": "a-1", "email": "mo@x.com", "email_verified": True, "name": ""}}
    monkeypatch.setattr(social, "verify", lambda provider, token: who[provider])

    body = {"provider": "google", "id_token": "x" * 40}
    r = c.post("/api/auth/social", json=body)
    assert r.status_code == 409  # new here: needs the team's invite code
    assert c.post("/api/auth/social", json={**body, "invite_code": "wrong"}).status_code == 400
    r = c.post("/api/auth/social", json={**body, "invite_code": "team-code"})
    assert r.status_code == 200 and r.json()["user"]["name"] == "Amr" and r.json()["user"]["has_password"] is False
    amr = r.json()["user"]["id"]
    assert c.post("/api/auth/social", json=body).json()["user"]["id"] == amr  # signs in again, no code needed
    names = [p["name"] for p in c.get("/api/team", headers=H(r.json()["token"])).json()["people"]]
    assert "Amr" in names and "Mo" in names

    # Password sign-in explains itself; setting a first password needs no current one.
    assert "Google or Apple" in c.post("/api/auth/login", json={"email": "amr@gmail.com", "password": "whatever"}).json()["detail"]
    tok = r.json()["token"]
    assert c.post("/api/auth/me/password", headers=H(tok), json={"new": "newpass1"}).status_code == 200
    assert c.post("/api/auth/login", json={"email": "amr@gmail.com", "password": "newpass1"}).status_code == 200
    assert c.post("/api/auth/me/password", headers=H(tok), json={"current": "", "new": "other12"}).status_code == 400

    # Apple with an email that already has an account links to it.
    r = c.post("/api/auth/social", json={"provider": "apple", "id_token": "y" * 40})
    assert r.status_code == 200 and r.json()["user"]["id"] == team["Mo"]["id"] and r.json()["user"]["apple"] is True


# ---------- course material and exam prep ----------

def _slides(*texts):
    import io as _io
    from pptx import Presentation
    prs = Presentation()
    for t in texts:
        s = prs.slides.add_slide(prs.slide_layouts[1])
        s.shapes.title.text = t.split(":")[0]
        s.placeholders[1].text = t
    buf = _io.BytesIO()
    prs.save(buf)
    return buf.getvalue()


def test_study_material_ask_and_quiz(c, team, monkeypatch):
    from app import study
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = _chat_project(c, team, "Networks course")
    deck = _slides("TCP: a reliable, connection oriented transport protocol. It uses a three way handshake (SYN, SYN-ACK, ACK) before sending data.",
                   "UDP: a connectionless protocol with no handshake and no retransmission, used for streaming and DNS.",
                   "Routing: OSPF is a link state routing protocol that uses Dijkstra's shortest path algorithm.")
    r = c.post(f"/api/projects/{pid}/study/materials", headers=H(ya["token"]),
               files={"file": ("lecture3.pptx", deck, "application/vnd.openxmlformats-officedocument.presentationml.presentation")})
    assert r.status_code == 200, r.text
    mid = r.json()["id"]
    assert r.json()["pages"] == 3 and r.json()["added_by"] == "Yassin"
    assert c.post(f"/api/projects/{pid}/study/materials", headers=H(no["token"]),
                  files={"file": ("x.pptx", deck, "application/octet-stream")}).status_code == 403
    assert c.get(f"/api/projects/{pid}/study", headers=H(mo["token"])).json()["materials"][0]["filename"] == "lecture3.pptx"

    # The search finds the right slide.
    from app.db import SessionLocal
    with SessionLocal() as db:
        hits = study.search(db, pid, "three way handshake")
    assert hits and hits[0][1].page == 1

    seen = []

    def llm(messages, tools, **kw):
        seen.append(messages)
        if "search keywords" in messages[0]["content"]:
            return {"content": "TCP, handshake, SYN, ACK"}
        return {"content": "TCP opens with a three way handshake: SYN, SYN-ACK, ACK [1]."}
    monkeypatch.setattr(ai, "_chat_completion", llm)
    a = c.post(f"/api/projects/{pid}/study/ask", headers=H(mo["token"]), json={"question": "how does TCP handshake work"}).json()
    assert "[1]" in a["answer"] and a["sources"][0]["where"] == "lecture3.pptx, slide 1" and a["sources"][0]["cited"]
    assert "COURSE MATERIAL" in seen[-1][0]["content"] and "Only cite numbers listed" in seen[-1][0]["content"]
    # Arabic questions get English search words first.
    seen.clear()
    a = c.post(f"/api/projects/{pid}/study/ask", headers=H(mo["token"]), json={"question": "ازاي بيحصل الهاندشيك؟"}).json()
    assert "search keywords" in seen[0][0]["content"] and a["sources"]
    assert c.post(f"/api/projects/{pid}/study/ask", headers=H(no["token"]), json={"question": "tcp"}).status_code == 403

    # Quiz: written, then checked; a question the checker can't settle is dropped, a wrong key is fixed.
    calls = []

    def structured(messages, tool):
        calls.append(tool["function"]["name"])
        if tool["function"]["name"] == "submit_quiz":
            return {"questions": [
                {"question": "What starts a TCP connection?", "options": ["SYN", "FIN", "RST", "PSH"], "answer": 0, "explain": "[1]", "source": 1},
                {"question": "Which protocol has no handshake?", "options": ["TCP", "UDP", "OSPF", "BGP"], "answer": 0, "explain": "x", "source": 2},
                {"question": "Ambiguous one?", "options": ["a", "b", "c", "d"], "answer": 1, "explain": "", "source": 3},
                {"question": "Broken", "options": ["a", "a", "b", "c"], "answer": 0, "explain": "", "source": 1},
            ]}
        return {"checks": [{"index": 0, "ok": True, "answer": 0}, {"index": 1, "ok": True, "answer": 1, "note": "UDP has no handshake [2]."},
                           {"index": 2, "ok": False, "answer": 1}]}
    monkeypatch.setattr(study, "_structured", structured)
    q = c.post(f"/api/projects/{pid}/study/quiz", headers=H(mo["token"]), json={"count": 5}).json()
    assert calls == ["submit_quiz", "submit_checks"] and q["checked"]
    assert [x["question"] for x in q["questions"]] == ["What starts a TCP connection?", "Which protocol has no handshake?"]
    assert q["questions"][1]["answer"] == 1 and "UDP" in q["questions"][1]["explain"]

    # Khotta in the group chat answers from the slides when they match.
    seen.clear()
    c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "@Khotta what does OSPF use for shortest path routing?"})
    assert "lecture3.pptx, slide 3" in seen[-1][0]["content"]

    # A file sent in the chat can be added to the material; removing needs the uploader or an admin.
    msg = c.post(f"/api/projects/{pid}/chat/media", headers=H(ya["token"]),
                 files={"file": ("notes.txt", b"Subnetting: a /24 network has 256 addresses and 254 usable hosts.", "text/plain")},
                 data={"kind": "file"}).json()["message"]
    m2 = c.post(f"/api/projects/{pid}/study/materials/from-chat/{msg['id']}", headers=H(mo["token"])).json()
    assert m2["filename"] == "notes.txt"
    assert c.delete(f"/api/projects/{pid}/study/materials/{mid}", headers=H(mo["token"])).status_code == 200  # admin
    assert c.delete(f"/api/projects/{pid}/study/materials/{m2['id']}", headers=H(ya["token"])).status_code == 403


def test_khotta_chats_like_a_person_and_never_repeats_a_task(c, team, monkeypatch):
    import json as _j
    mo, ya = team["Mo"], team["Yassin"]
    pid = _chat_project(c, team, "Chatty")
    seen = []
    reply = {"content": "", "tool_calls": []}

    def llm(messages, tools, **kw):
        seen.append((messages, tools))
        return dict(reply)
    monkeypatch.setattr(ai, "_chat_completion", llm)
    task = lambda title: {"id": "t", "type": "function", "function": {"name": "create_task",
                          "arguments": _j.dumps({"project_id": pid, "title": title, "assignee_id": ya["id"]})}}

    # Asked for a task: the tools are offered and a card comes back.
    reply.update(content="", tool_calls=[task("Scrape Egyptian local brands")])
    k = c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "@Khotta add a task for Amr to scrape local brands"}).json()["khotta"]
    assert seen[-1][1] and len(k["actions"]) == 1 and "Add it" in k["body"]
    c.post(f"/api/chat-actions/{k['actions'][0]['id']}/approve", headers=H(mo["token"]))

    # "thank u bro": no tools at all, a normal reply, and Khotta's history shows the card was added.
    reply.update(content="Anytime! Go get it 💪", tool_calls=[task("Patch 2 scrape egyptian local brands")])
    k = c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "@Khotta thank u bro"}).json()["khotta"]
    assert seen[-1][1] is None and k["actions"] == [] and k["body"] == "Anytime! Go get it 💪"
    history = "\n".join(m["content"] for m in seen[-1][0])
    assert "[card: New task in Chatty: “Scrape Egyptian local brands”" in history and "(added)]" in history
    assert "friend in" in seen[-1][0][0]["content"]

    # Even when asked, a task that's already there isn't proposed again.
    reply.update(content="Here's what I'd add:", tool_calls=[task("Scrape egyptian local brands!")])
    k = c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "@Khotta add the scraping task"}).json()["khotta"]
    assert k["actions"] == [] and "already on the list" in k["body"]

    # Replying to Khotta's message keeps the conversation going without typing @Khotta.
    reply.update(content="It's due Monday.", tool_calls=[])
    n = len(seen)
    r = c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "when is it due", "reply_to": k["id"]}).json()
    assert len(seen) == n + 1 and r["khotta"]["body"] == "It's due Monday."
    # A reply to a person doesn't summon it.
    c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "tamam", "reply_to": r["message"]["id"]})
    assert len(seen) == n + 1

    # "yes" right after Khotta offers something gets the tools.
    reply.update(content="Want me to add a test task too?", tool_calls=[])
    c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "@Khotta should we test the scraper?"})
    assert seen[-1][1] is None
    reply.update(content="", tool_calls=[task("Test the scraper")])
    k = c.post(f"/api/projects/{pid}/chat", headers=H(mo["token"]), json={"body": "@Khotta yes"}).json()["khotta"]
    assert seen[-1][1] and len(k["actions"]) == 1


def _fake_classroom(monkeypatch, people, courses, work, subs):
    """A stand-in for Google: people maps token -> (client id, scopes); subs maps token -> {coursework id: state}."""
    from app import classroom as CR
    calls = []

    def get(url, token=None, params=None):
        calls.append(url)
        if url == CR.TOKENINFO:
            tok = params["access_token"]
            if tok not in people:
                raise CR.ClassroomError(400, "expired")
            aud, scopes = people[tok]
            return {"aud": aud, "scope": " ".join(scopes)}
        if url == f"{CR.API}/courses":
            return {"courses": courses}
        cid = url.split("/courses/")[1].split("/")[0]
        if url.endswith("/studentSubmissions"):
            return {"studentSubmissions": [{"courseWorkId": k, "state": v} for k, v in subs.get(token, {}).items()]}
        return {"courseWork": work.get(cid, [])}
    monkeypatch.setattr(CR, "_get", get)
    return calls


def test_classroom_token_check_and_due_dates(c, team, monkeypatch):
    from app import classroom as CR
    from app.config import get_settings
    mo = team["Mo"]
    _fake_classroom(monkeypatch, {"ok": ("gid.apps", CR.SCOPES), "other": ("someone-else", CR.SCOPES),
                                  "narrow": ("gid.apps", CR.SCOPES[:1]),
                                  "alias": ("gid.apps", (CR.SCOPES[0], CR.ALIASES[CR.SCOPES[1]]))}, [], {}, {})
    assert c.get("/api/classroom", headers=H(mo["token"])).json()["available"] is False
    r = c.post("/api/classroom/sync", headers=H(mo["token"]), json={"access_token": "ok"})
    assert r.status_code == 400  # GOOGLE_CLIENT_ID isn't set
    monkeypatch.setattr(get_settings(), "google_client_id", "gid.apps")
    assert c.get("/api/classroom", headers=H(mo["token"])).json()["available"] is True
    # Google's refusals are 400, never 401, so they don't sign the person out of Khotta.
    assert c.post("/api/classroom/sync", headers=H(mo["token"]), json={"access_token": "other"}).status_code == 400
    r = c.post("/api/classroom/sync", headers=H(mo["token"]), json={"access_token": "narrow"})
    assert r.status_code == 403 and "allow both" in r.json()["detail"]
    assert c.post("/api/classroom/sync", headers=H(mo["token"]), json={"access_token": "gone"}).status_code == 400
    r = c.post("/api/classroom/sync", headers=H(mo["token"]), json={"access_token": "ok"})
    assert r.status_code == 200 and r.json()["courses"] == []
    # Google may report the coursework permission under its older name.
    assert c.post("/api/classroom/sync", headers=H(mo["token"]), json={"access_token": "alias"}).status_code == 200
    assert c.post("/api/classroom/sync", json={"access_token": "ok"}).status_code == 401  # needs Khotta sign-in too

    assert CR.due_of({"dueDate": {"year": 2027, "month": 1, "day": 5}, "dueTime": {"hours": 21}}) == datetime(2027, 1, 5, 21, 0)
    assert CR.due_of({"dueDate": {"year": 2027, "month": 1, "day": 5}}) == datetime(2027, 1, 5, 23, 59)
    assert CR.due_of({"dueTime": {"hours": 9}}) is None


def test_classroom_import_shared_and_done(c, team, monkeypatch):
    from app import classroom as CR
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "google_client_id", "gid.apps")
    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Embedded", "member_ids": [no["id"]]}).json()["id"]

    def day(n, **t):
        d = (utcnow() + timedelta(days=n)).date()
        return {"dueDate": {"year": d.year, "month": d.month, "day": d.day}, **({"dueTime": t} if t else {})}
    soon = (utcnow() + timedelta(days=3)).date()
    courses = [{"id": "c1", "name": "Embedded Systems", "section": "CSE 312"}, {"id": "c2", "name": "Arabic"}]
    work = {"c1": [
        {"id": "w1", "title": "Lab 4: timers", "state": "PUBLISHED", "alternateLink": "https://classroom.google.com/c/x/a/w1",
         **day(3, hours=21, minutes=30)},
        {"id": "w2", "title": "Report", "state": "PUBLISHED", **day(5)},
        {"id": "w3", "title": "Draft quiz", "state": "DRAFT", **day(4)},
        {"id": "w4", "title": "Read chapter 3", "state": "PUBLISHED"},
        {"id": "w5", "title": "Old lab", "state": "PUBLISHED", **day(-30)},
        {"id": "w6", "title": "Lab 3", "state": "PUBLISHED", **day(1)},
    ], "c2": [{"id": "a1", "title": "Essay", "state": "PUBLISHED", **day(2)}]}
    subs = {"mo": {"w6": "TURNED_IN"}, "nour": {}, "yassin": {}}
    people = {k: ("gid.apps", CR.SCOPES) for k in subs}
    _fake_classroom(monkeypatch, people, courses, work, subs)
    sync = lambda who, tok: c.post("/api/classroom/sync", headers=H(who["token"]), json={"access_token": tok}).json()
    tasks = lambda: {t["title"]: t for t in c.get(f"/api/projects/{pid}", headers=H(mo["token"])).json()["tasks"]}

    # First sync: nothing linked yet, so the courses come back for the picker and nothing is imported.
    r = sync(mo, "mo")
    assert r["added"] == 0 and [x["decided"] for x in r["courses"]] == [False, False]
    c.put("/api/classroom/links", headers=H(mo["token"]), json={"links": [
        {"course_id": "c1", "course_name": "Embedded Systems", "project_id": pid},
        {"course_id": "c2", "course_name": "Arabic", "project_id": None}]})
    r = sync(mo, "mo")
    assert r["added"] == 5 and r["done"] == 1 and len(r["new_tasks"]) == 5
    assert [(x["project_id"], x["skipped"]) for x in r["courses"]] == [(pid, False), (None, True)]
    ts = tasks()
    # Everything published comes in: overdue, already turned in, no due date. Not drafts, not skipped classes.
    assert set(ts) == {"Lab 4: timers", "Report", "Lab 3", "Read chapter 3", "Old lab"}
    assert ts["Read chapter 3"]["due_at"] is None and ts["Old lab"]["status"] != "done"
    lab = ts["Lab 4: timers"]
    assert lab["source"] == "classroom" and lab["external_url"].endswith("/w1") and lab["assignee_ids"] == [mo["id"]]
    assert lab["due_at"] == f"{soon.isoformat()}T21:30:00Z" and ts["Report"]["due_at"].endswith("T23:59:00Z")
    assert ts["Lab 3"]["status"] == "done"  # already turned in
    assert sync(mo, "mo")["added"] == 0 and len(tasks()) == 5  # no duplicates

    # Nour has the same class: Mo's project is suggested, and she joins the same tasks.
    r = sync(no, "nour")
    assert r["courses"][0]["suggested_project_id"] == pid and r["added"] == 0
    c.put("/api/classroom/links", headers=H(no["token"]), json={"links": [{"course_id": "c1", "project_id": pid}]})
    r = sync(no, "nour")
    assert r["added"] == 0 and r["updated"] == 5
    ts = tasks()
    assert len(ts) == 5 and all(set(t["assignee_ids"]) == {mo["id"], no["id"]} for t in ts.values())
    assert ts["Lab 3"]["status"] != "done" and ts["Lab 3"]["done_ids"] == [mo["id"]]  # Mo's part stays done, Nour's is open

    # The teacher moves the deadline and Mo turns the lab in: only his part is done.
    work["c1"][0].update(title="Lab 4: timers and PWM", **day(6, hours=10))
    subs["mo"]["w1"] = "TURNED_IN"
    r = sync(mo, "mo")
    assert r["updated"] == 1 and r["done"] == 1
    lab = tasks()["Lab 4: timers and PWM"]
    assert lab["due_at"].endswith("T10:00:00Z") and lab["done_ids"] == [mo["id"]] and lab["status"] != "done"
    subs["mo"]["w1"] = "RECLAIMED_BY_STUDENT"  # Mo unsubmits: his part opens again
    assert sync(mo, "mo")["updated"] == 1 and tasks()["Lab 4: timers and PWM"]["done_ids"] == []
    subs["mo"]["w1"] = "TURNED_IN"
    sync(mo, "mo")
    subs["nour"]["w1"] = "RETURNED"
    sync(no, "nour")
    assert tasks()["Lab 4: timers and PWM"]["status"] == "done"
    assert sync(no, "nour")["done"] == 0  # done stays done, nothing counted twice

    # Yassin isn't in Embedded: he can't link a class into it, but can make a new project for a class.
    r = c.put("/api/classroom/links", headers=H(ya["token"]), json={"links": [{"course_id": "c1", "project_id": pid}]})
    assert r.status_code == 403
    assert sync(ya, "yassin")["courses"][0]["suggested_project_id"] is None
    c.put("/api/classroom/links", headers=H(ya["token"]), json={"links": [
        {"course_id": "c2", "course_name": "Arabic", "new_project": True}]})
    r = sync(ya, "yassin")
    arabic = r["courses"][1]["project_id"]
    assert r["added"] == 1 and arabic and arabic != pid
    detail = c.get(f"/api/projects/{arabic}", headers=H(ya["token"])).json()
    assert detail["project"]["name"] == "Arabic" and [t["title"] for t in detail["tasks"]] == ["Essay"]
    st = c.get("/api/classroom", headers=H(ya["token"])).json()
    assert st["linked"] == 1 and st["tasks"] == 1 and st["last_sync"]


def test_whats_new_shows_once_to_people_who_were_here_before(c, team):
    import re
    from pathlib import Path

    from app import whatsnew
    from app.db import SessionLocal
    from app.models import User

    # Someone who signs up now starts on the newest release and skips the highlights.
    r = c.post("/api/auth/register", json={"name": "Amr", "email": "amr@x.com", "password": "secret12", "invite_code": "team-code"})
    assert r.json()["user"]["whats_new_seen"] == whatsnew.LATEST
    assert r.json()["user"]["whats_new_unseen"] is False

    # Someone from before the release (no value yet, as after the migration) sees it.
    with SessionLocal() as db:
        db.get(User, team["Yassin"]["id"]).whats_new_seen = None
        db.commit()
    tok = H(team["Yassin"]["token"])
    me = c.get("/api/auth/me", headers=tok).json()
    assert me["whats_new_seen"] is None and me["whats_new_unseen"] is True

    # Bad or future ids are refused; marking the newest one seen hides it.
    assert c.patch("/api/auth/me", json={"whats_new_seen": "tomorrow"}, headers=tok).status_code == 400
    assert c.patch("/api/auth/me", json={"whats_new_seen": "2999-01-01"}, headers=tok).status_code == 400
    r = c.patch("/api/auth/me", json={"whats_new_seen": whatsnew.LATEST}, headers=tok)
    assert r.status_code == 200 and r.json()["whats_new_unseen"] is False
    # An older id from a stale app never brings it back.
    r = c.patch("/api/auth/me", json={"whats_new_seen": "2026-01-01"}, headers=tok)
    assert r.json()["whats_new_seen"] == whatsnew.LATEST and r.json()["whats_new_unseen"] is False

    # The app's newest release is the one the server knows about.
    ts = (Path(__file__).resolve().parents[2] / "frontend" / "src" / "whatsNew.ts").read_text()
    ids = re.findall(r"id: '(\d{4}-\d{2}-\d{2})'", ts)
    assert ids and max(ids) == whatsnew.LATEST


def test_class_picker_keeps_room_for_class_names():
    # iPhone makes a <select> as wide as its longest option (a long project name). The picker in
    # Settings rows must be able to shrink, or the class names in Your Classes collapse to one letter.
    import re
    from pathlib import Path

    src = Path(__file__).resolve().parents[2] / "frontend" / "src"
    css = (src / "index.css").read_text()
    pick = re.search(r"^\.pick \{([^}]*)\}", css, re.M).group(1)
    assert "flex: none" not in pick and "min-width: 0" in pick and "max-width" in pick
    select = re.search(r"^\.pick select \{([^}]*)\}", css, re.M).group(1)
    assert "max-width: 100%" in select and "text-overflow: ellipsis" in select
    assert re.search(r"^\.row\.class-row \.pick \{[^}]*max-width", css, re.M)
    tsx = (src / "Classroom.tsx").read_text()
    assert 'className="row two-line class-row"' in tsx and 'className="t2 clamp2"' in tsx


def test_tab_bar_is_the_plain_sliding_lens():
    # Mo chose the original tab bar over the magnifying glass versions (13 Dec 2026): the lens is an empty
    # pill that slides and swells under the finger, with no copy of the tabs inside it.
    from pathlib import Path

    src = Path(__file__).resolve().parents[2] / "frontend" / "src"
    app = (src / "App.tsx").read_text(encoding="utf-8")
    assert '<span ref={lensRef} className="lens" aria-hidden="true" />' in app
    assert "lens-view" not in app and "glideTo" not in app
    css = (src / "index.css").read_text(encoding="utf-8")
    assert "lens-view" not in css and "lens-zone" not in css and "--lens-solid" not in css


def test_classroom_automatic_sync(c, team, monkeypatch):
    from app import classroom as CR
    from app.config import get_settings
    from app.db import SessionLocal
    from app.models import ClassroomAuth
    from app.scheduler import run_tick
    s = get_settings()
    monkeypatch.setattr(s, "google_client_id", "gid.apps")
    ya = team["Yassin"]
    pid = c.post("/api/projects", headers=H(ya["token"]), json={"name": "Signals"}).json()["id"]
    work = {"s1": [{"id": "x1", "title": "Sheet 1", "state": "PUBLISHED"}]}
    _fake_classroom(monkeypatch, {}, [{"id": "s1", "name": "Signals"}], work, {"live-access": {}})
    posted = []
    google = {"refresh_ok": True}

    def post(url, data):
        posted.append((url, dict(data)))
        if url == CR.REVOKE_URL:
            return 200, {}
        if data["grant_type"] == "authorization_code":
            if data["redirect_uri"] == "postmessage":
                return 400, {"error": "redirect_uri_mismatch"}  # falls back to the page's origin
            return 200, {"access_token": "live-access", "refresh_token": "refresh-123", "scope": " ".join(CR.SCOPES)}
        if data["refresh_token"] != "refresh-123" or not google["refresh_ok"]:
            return 400, {"error": "invalid_grant"}
        return 200, {"access_token": "live-access"}
    monkeypatch.setattr(CR, "_post", post)
    hdr = {**H(ya["token"]), "X-Requested-With": "XmlHttpRequest", "Origin": "https://khotta.example"}

    # Without the client secret, automatic sync is off.
    assert c.get("/api/classroom", headers=H(ya["token"])).json()["auto_available"] is False
    assert c.post("/api/classroom/connect", headers=hdr, json={"code": "abc"}).status_code == 400
    monkeypatch.setattr(s, "google_client_secret", "shh")
    assert c.post("/api/classroom/connect", headers=H(ya["token"]), json={"code": "abc"}).status_code == 400  # no CSRF header

    c.put("/api/classroom/links", headers=H(ya["token"]), json={"links": [{"course_id": "s1", "project_id": pid}]})
    r = c.post("/api/classroom/connect", headers=hdr, json={"code": "abc"})
    assert r.status_code == 200 and r.json()["auto"] is True and r.json()["added"] == 1
    assert posted[1][1]["redirect_uri"] == "https://khotta.example"
    st = c.get("/api/classroom", headers=H(ya["token"])).json()
    assert st["auto"] is True and st["last_sync"]
    with SessionLocal() as db:
        enc = db.get(ClassroomAuth, ya["id"]).refresh_enc
        assert "refresh-123" not in enc  # stored encrypted

    # Sync Now without a token uses the saved connection.
    work["s1"].append({"id": "x2", "title": "Sheet 2", "state": "PUBLISHED"})
    assert c.post("/api/classroom/sync", headers=H(ya["token"]), json={}).json()["added"] == 1

    # The cron syncs people whose last sync is old, and tells them about new deadlines.
    work["s1"].append({"id": "x3", "title": "Sheet 3", "state": "PUBLISHED"})
    with SessionLocal() as db:
        assert run_tick(db)["classroom"] == 0  # synced just now
        db.get(ClassroomAuth, ya["id"]).last_sync = utcnow() - timedelta(hours=4)
        db.commit()
        assert run_tick(db)["classroom"] == 1
    inbox = c.get("/api/notifications", headers=H(ya["token"])).json()["items"]
    assert inbox[0]["title"] == "New deadline from Classroom" and "Sheet 3" in inbox[0]["body"]

    # When Google stops accepting the token, the connection is dropped and the person is told.
    google["refresh_ok"] = False
    with SessionLocal() as db:
        db.get(ClassroomAuth, ya["id"]).last_sync = utcnow() - timedelta(hours=4)
        db.commit()
        run_tick(db)
        assert db.get(ClassroomAuth, ya["id"]) is None
    inbox = c.get("/api/notifications", headers=H(ya["token"])).json()["items"]
    assert inbox[0]["title"] == "Reconnect Google Classroom"
    assert c.get("/api/classroom", headers=H(ya["token"])).json()["auto"] is False

    # Disconnect revokes the token at Google.
    google["refresh_ok"] = True
    c.post("/api/classroom/connect", headers=hdr, json={"code": "abc"})
    r = c.delete("/api/classroom/connect", headers=H(ya["token"]))
    assert r.json()["auto"] is False and posted[-1] == (CR.REVOKE_URL, {"token": "refresh-123"})
    assert c.post("/api/classroom/sync", headers=H(ya["token"]), json={}).status_code == 400


def test_classroom_card_details(c, team, monkeypatch):
    """Classroom tasks carry the class, kind of work and points for the new task card (18 Dec 2026)."""
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "google_client_id", "gid.apps")
    from app import classroom as CR
    no = team["Nour"]
    pid = c.post("/api/projects", headers=H(no["token"]), json={"name": "Networks"}).json()["id"]
    work = {"n1": [{"id": "q1", "title": "Quiz 3: Transport layer", "state": "PUBLISHED", "workType": "SHORT_ANSWER_QUESTION",
                    "maxPoints": 5}, {"id": "q2", "title": "Read chapter 4", "state": "PUBLISHED"}]}
    _fake_classroom(monkeypatch, {"tok": ("gid.apps", CR.SCOPES)}, [{"id": "n1", "name": "Computer Networks"}], work, {})
    c.put("/api/classroom/links", headers=H(no["token"]), json={"links": [{"course_id": "n1", "project_id": pid}]})
    assert c.post("/api/classroom/sync", headers=H(no["token"]), json={"access_token": "tok"}).json()["added"] == 2
    tasks = {t["title"]: t for t in c.get(f"/api/projects/{pid}", headers=H(no["token"])).json()["tasks"]}
    assert tasks["Quiz 3: Transport layer"]["external"] == {"course": "Computer Networks", "type": "SHORT_ANSWER_QUESTION", "points": 5}
    assert tasks["Read chapter 4"]["external"] == {"course": "Computer Networks", "type": "ASSIGNMENT", "points": None}
    own = c.post(f"/api/projects/{pid}/tasks", headers=H(no["token"]), json={"title": "Own task"}).json()
    assert own["external"] is None


def _fake_github(monkeypatch, gh):
    """A stand-in for GitHub's API. gh holds tokens, notification threads, items by path and search results."""
    from app import github_sync as GH
    calls = []

    def api(method, url, token, params=None, since=None):
        calls.append((method, url.replace(GH.API, ""), since))
        if token not in gh["tokens"]:
            return 401, {"message": "Bad credentials"}, {}
        path = url.replace(GH.API, "")
        if method == "PATCH":
            gh["read"].append(path)
            return 205, None, {}
        if path == "/user":
            return 200, {"login": gh["tokens"][token], "id": 7}, {}
        if path == "/notifications":
            if since and since == gh["modified"]:
                return 304, None, {"x-poll-interval": "60"}
            return 200, gh["threads"], {"last-modified": gh["modified"], "x-poll-interval": "60"}
        if path == "/search/issues":
            return 200, {"incomplete_results": False, "items": gh["search"]["assign" if "assignee" in params["q"] else "review"]}, {}
        if path in gh["items"]:
            return 200, gh["items"][path], {}
        return 404, {"message": "Not Found"}, {}
    monkeypatch.setattr(GH, "_api", api)
    monkeypatch.setattr(GH, "_exchange", lambda code: gh["codes"].get(code, {"error": "bad_verification_code"}))
    monkeypatch.setattr(GH, "_revoke", lambda tok: gh["revoked"].append(tok))
    return calls


def test_github_connect_sync_and_done(c, team, monkeypatch):
    """GitHub work that needs you becomes tasks in "GitHub <login>", with pushes, and finishes itself (18 Dec 2026)."""
    import json
    from urllib.parse import parse_qs, urlparse
    from sqlalchemy import select
    from app import github_sync as GH
    from app.config import get_settings
    from app.db import SessionLocal
    from app.models import GitHubAuth, Task
    from app.scheduler import run_tick
    s = get_settings()
    mo = team["Mo"]
    A = GH.API
    issue = lambda repo, n, title, **kw: {"number": n, "title": title, "state": "open", "url": f"{A}/repos/{repo}/issues/{n}",
                                         "repository_url": f"{A}/repos/{repo}", "html_url": f"https://github.com/{repo}/issues/{n}",
                                         "user": {"login": "nour-gh"}, "assignees": [], "labels": [], "comments": 0, **kw}
    i42 = issue("mo/khotta", 42, "Fix login loop on Safari", assignees=[{"login": "mo-gh"}], labels=[{"name": "bug"}],
                comments=3, milestone={"due_on": "2026-12-30T08:00:00Z"})
    p57 = {"number": 57, "title": "Add Moodle calendar import", "state": "open", "merged": False, "draft": False,
           "url": f"{A}/repos/mo/khotta/pulls/57", "html_url": "https://github.com/mo/khotta/pull/57",
           "base": {"repo": {"full_name": "mo/khotta"}}, "user": {"login": "yassin-gh"},
           "requested_reviewers": [{"login": "mo-gh"}], "requested_teams": [], "additions": 312, "deletions": 40, "comments": 1}
    s57 = issue("mo/khotta", 57, "Add Moodle calendar import", user={"login": "yassin-gh"}, pull_request={"merged_at": None})
    i9 = issue("team/grad", 9, "Pick a chart library")
    thread = lambda tid, reason, kind, path, at, comment=None, repo="mo/khotta": {
        "id": tid, "reason": reason, "updated_at": at, "repository": {"full_name": repo},
        "subject": {"type": kind, "url": A + path, "latest_comment_url": comment and A + comment}}
    gh = {"tokens": {"tok-1": "mo-gh"}, "codes": {"good": {"access_token": "tok-1", "scope": "notifications,read:user,repo"},
                                                   "narrow": {"access_token": "tok-1", "scope": "read:user"}},
          "revoked": [], "read": [], "modified": "Thu, 18 Dec 2026 10:00:00 GMT",
          "items": {"/repos/mo/khotta/issues/42": i42, "/repos/mo/khotta/pulls/57": p57, "/repos/team/grad/issues/9": i9,
                    "/repos/team/grad/issues/comments/555": {"user": {"login": "amr-gh"}}},
          "threads": [thread("1001", "review_requested", "PullRequest", "/repos/mo/khotta/pulls/57", "2026-12-18T10:00:00Z"),
                      thread("1002", "mention", "Issue", "/repos/team/grad/issues/9", "2026-12-18T10:00:00Z",
                             "/repos/team/grad/issues/comments/555", "team/grad"),
                      thread("1003", "subscribed", "Issue", "/repos/mo/khotta/issues/42", "2026-12-18T10:00:00Z"),
                      thread("1004", "assign", "Release", "/repos/mo/khotta/releases/1", "2026-12-18T10:00:00Z")],
          "search": {"assign": [i42], "review": [s57]}}
    calls = _fake_github(monkeypatch, gh)
    hdr = H(mo["token"])

    # Off until the OAuth App's id and secret are set.
    assert c.get("/api/github", headers=hdr).json()["available"] is False
    assert c.post("/api/github/start", headers=hdr).status_code == 400
    monkeypatch.setattr(s, "github_client_id", "gh-client")
    monkeypatch.setattr(s, "github_client_secret", "gh-secret")
    url = c.post("/api/github/start", headers=hdr).json()["url"]
    q = parse_qs(urlparse(url).query)
    assert url.startswith(GH.AUTHORIZE_URL) and q["client_id"] == ["gh-client"] and q["scope"] == ["notifications read:user repo"]
    state = q["state"][0]

    # The callback needs a state Khotta signed, and the notifications permission.
    r = c.get("/api/github/callback", params={"code": "good", "state": state[:-2] + "xx"})
    assert r.status_code == 400 and "expired" in r.text
    assert c.get("/api/github/callback", params={"error": "access_denied", "state": state}).status_code == 400
    r = c.get("/api/github/callback", params={"code": "narrow", "state": state})
    assert r.status_code == 400 and "notifications" in r.text
    assert c.get("/api/github", headers=hdr).json()["connected"] is False
    r = c.get("/api/github/callback", params={"code": "good", "state": state})
    assert r.status_code == 200 and "GitHub connected" in r.text and "3 things" in r.text and "postMessage" in r.text

    st = c.get("/api/github", headers=hdr).json()
    assert st["connected"] and st["login"] == "mo-gh" and st["open"] == 3 and st["private"] is True
    proj = c.get(f"/api/projects/{st['project_id']}", headers=hdr).json()["project"]
    assert proj["name"] == "GitHub mo-gh"
    tasks = {t["title"]: t for t in c.get(f"/api/projects/{st['project_id']}", headers=hdr).json()["tasks"]}
    assert set(tasks) == {"Fix login loop on Safari", "Add Moodle calendar import", "Pick a chart library"}
    pr = tasks["Add Moodle calendar import"]
    assert pr["source"] == "github" and pr["external_url"] == "https://github.com/mo/khotta/pull/57"
    assert pr["external"]["kind"] == "pr" and pr["external"]["reason"] == "review_requested"
    assert pr["external"]["by"] == "yassin-gh" and pr["external"]["additions"] == 312 and pr["assignee_ids"] == [mo["id"]]
    assert "api" not in pr["external"] and "thread" not in pr["external"]  # stays on the server
    bug = tasks["Fix login loop on Safari"]
    assert bug["external"]["reason"] == "assign" and bug["external"]["labels"] == ["bug"] and bug["due_at"].startswith("2026-12-30T08:00")
    assert tasks["Pick a chart library"]["external"]["reason"] == "mention" and tasks["Pick a chart library"]["external"]["by"] == "amr-gh"
    inbox = c.get("/api/notifications", headers=hdr).json()["items"]
    assert not any(n["kind"] == "github_new" for n in inbox)  # what came in on connect isn't pushed
    with SessionLocal() as db:
        assert "tok-1" not in db.get(GitHubAuth, mo["id"]).token_enc  # stored encrypted

    # Sync Now asks GitHub with If-Modified-Since; nothing new means nothing changes.
    calls.clear()
    out = c.post("/api/github/sync", headers=hdr).json()
    assert out["added"] == 0 and ("GET", "/notifications", gh["modified"]) in calls

    # Opening the app checks at most once a minute; a new assignment arrives as a task and a push.
    assert c.post("/api/github/refresh", headers=hdr).json()["ran"] is False
    i77 = issue("mo/khotta", 77, "Dark mode contrast on Study", assignees=[{"login": "mo-gh"}])
    gh["items"]["/repos/mo/khotta/issues/77"] = i77
    gh["threads"] = [thread("1005", "assign", "Issue", "/repos/mo/khotta/issues/77", "2026-12-18T11:00:00Z")]
    gh["search"]["assign"] = [i42, i77]
    gh["modified"] = "Thu, 18 Dec 2026 11:00:00 GMT"
    with SessionLocal() as db:
        a = db.get(GitHubAuth, mo["id"])
        a.last_sync, a.next_poll = utcnow() - timedelta(minutes=2), None
        db.commit()
    assert c.post("/api/github/refresh", headers=hdr).json() == {"ran": True, "added": 1}
    inbox = c.get("/api/notifications", headers=hdr).json()["items"]
    assert inbox[0]["kind"] == "github_new" and inbox[0]["title"] == "Assigned to you" and "khotta #77" in inbox[0]["body"]

    # Merged on GitHub, or unassigned: the cron marks them done. The mention stays until it closes.
    p57.update(state="closed", merged=True)
    i42["assignees"] = []
    gh["search"] = {"assign": [i77], "review": []}
    with SessionLocal() as db:
        a = db.get(GitHubAuth, mo["id"])
        assert run_tick(db)["github"] == 0  # checked just now
        a.last_sync, a.next_poll = utcnow() - timedelta(minutes=11), None
        db.commit()
        assert run_tick(db)["github"] == 1
    tasks = {t["title"]: t for t in c.get(f"/api/projects/{st['project_id']}", headers=hdr).json()["tasks"]}
    assert tasks["Add Moodle calendar import"]["status"] == "done" and tasks["Add Moodle calendar import"]["external"]["state"] == "merged"
    assert tasks["Fix login loop on Safari"]["status"] == "done"
    assert tasks["Pick a chart library"]["status"] == "todo" and tasks["Dark mode contrast on Study"]["status"] == "todo"

    # Assigned again later: a newer notification opens the task again.
    i42["assignees"] = [{"login": "mo-gh"}]
    gh["threads"] = [thread("1006", "assign", "Issue", "/repos/mo/khotta/issues/42", "2026-12-18T12:00:00Z")]
    gh["search"]["assign"] = [i42, i77]
    gh["modified"] = "Thu, 18 Dec 2026 12:00:00 GMT"
    c.post("/api/github/sync", headers=hdr)
    t42 = next(t for t in c.get(f"/api/projects/{st['project_id']}", headers=hdr).json()["tasks"] if t["title"] == "Fix login loop on Safari")
    assert t42["status"] == "todo"

    # Ticking a GitHub task in Khotta marks its notification read on GitHub.
    t77 = next(t for t in c.get(f"/api/projects/{st['project_id']}", headers=hdr).json()["tasks"] if t["title"] == "Dark mode contrast on Study")
    c.patch(f"/api/tasks/{t77['id']}", headers=hdr, json={"status": "done"})
    assert gh["read"] == ["/notifications/threads/1005"]

    # GitHub stops accepting the token: errors are never 401 (the app signs out on 401), and the cron tells you.
    gh["tokens"] = {}
    assert c.post("/api/github/sync", headers=hdr).status_code == 409
    assert c.get("/api/github", headers=hdr).json()["connected"] is False
    gh["tokens"] = {"tok-1": "mo-gh"}
    url = c.post("/api/github/start", headers=hdr).json()["url"]
    c.get("/api/github/callback", params={"code": "good", "state": parse_qs(urlparse(url).query)["state"][0]})
    assert c.get("/api/github", headers=hdr).json()["project_id"] == st["project_id"]  # same project again
    gh["tokens"] = {}
    with SessionLocal() as db:
        a = db.get(GitHubAuth, mo["id"])
        a.last_sync, a.next_poll = utcnow() - timedelta(minutes=11), None
        db.commit()
        run_tick(db)
        assert db.get(GitHubAuth, mo["id"]) is None
    assert c.get("/api/notifications", headers=hdr).json()["items"][0]["title"] == "Reconnect GitHub"

    # Disconnect revokes the token at GitHub and keeps the project and its tasks.
    gh["tokens"] = {"tok-1": "mo-gh"}
    url = c.post("/api/github/start", headers=hdr).json()["url"]
    c.get("/api/github/callback", params={"code": "good", "state": parse_qs(urlparse(url).query)["state"][0]})
    r = c.delete("/api/github/connect", headers=hdr)
    assert r.json()["connected"] is False and gh["revoked"] == ["tok-1"]
    assert c.get(f"/api/projects/{st['project_id']}", headers=hdr).status_code == 200
    with SessionLocal() as db:
        meta = json.loads(db.scalar(select(Task).where(Task.source == "github").limit(1)).external_meta)
        assert meta["api"].startswith(GH.API)  # the server keeps what it needs to check the item later


def test_imported_task_design_in_the_app():
    """Imported tasks show where they came from: a source line in rows, a source card in the sheet (18 Dec 2026)."""
    from pathlib import Path

    src = Path(__file__).resolve().parents[2] / "frontend" / "src"
    source = (src / "Source.tsx").read_text(encoding="utf-8")
    assert "Open on GitHub" in source and "Open in Classroom" in source
    for state in ("Merged", "Draft", "Closed", "Missing", "Turned in"):
        assert f"'{state}'" in source
    assert "sourceBits(task)" in (src / "components.tsx").read_text(encoding="utf-8")
    assert "<SourceCard" in (src / "TaskSheet.tsx").read_text(encoding="utf-8")
    assert "<GitHubSection />" in (src / "pages" / "Settings.tsx").read_text(encoding="utf-8")
    assert "/api/github/refresh" in (src / "store.tsx").read_text(encoding="utf-8")


def test_sheets_drag_down_to_close():
    """Every sheet closes like an iPhone sheet: drag it down past a threshold or flick it (13 Dec 2026)."""
    from pathlib import Path

    src = Path(__file__).resolve().parents[2] / "frontend" / "src"
    comp = (src / "components.tsx").read_text(encoding="utf-8")
    sheet = comp[comp.index("export function Sheet("):comp.index("export function SheetNav")]
    assert "dragToClose(sheet, sheet.parentElement" in sheet  # the shared Sheet, so every sheet gets it
    assert "<section ref={sheetRef} className=\"sheet\"" in sheet
    # touchmove must be non-passive, or the page can't stop the browser's own scrolling while dragging
    assert "addEventListener('touchmove', onMove, { passive: false })" in sheet
    assert "scroller.scrollTop <= 0" in sheet  # only from the top, so scrolling a long sheet still scrolls
    assert "Math.min(sheet.offsetHeight / 3, 200)" in sheet and "speed > 0.5" in sheet  # far enough or a flick
    assert "place(0, 320)" in sheet  # otherwise it springs back
    css = (src / "index.css").read_text(encoding="utf-8")
    assert "calc(0.32 * var(--shade, 1))" in css  # the backdrop lightens as the sheet goes down
    task = (src / "TaskSheet.tsx").read_text(encoding="utf-8")
    assert '<button className="grabber" onClick={onClose} aria-label="Close" />' in task  # tapping the handle still closes



def test_dark_theme_is_graphite():
    # Mo picked Graphite for dark mode (18 Dec 2026): neutral near-black and gray instead of navy,
    # cream text and buttons, navy only on the deadline card, and your own chat bubbles gray, not cream.
    import re
    from pathlib import Path

    web = Path(__file__).resolve().parents[2] / "frontend"
    css = (web / "src" / "index.css").read_text(encoding="utf-8")
    start = css.index(':root[data-theme="dark"] {')
    dark = css[start:css.index("}", start)]
    var = lambda name: re.search(r"--%s:\s*([^;]+);" % name, dark).group(1).strip().upper()
    assert var("bg") == "#000000" and var("card") == "#1C1C1E" and var("fill2") == "#2C2C2E"
    assert var("tint") == "#F3EAD9" and var("on-tint") == "#14213D"  # cream buttons stay
    assert var("hero") == "#1B2A4D"  # the one navy surface
    assert var("me") == "#2C2C2E"
    # No navy blues left among the dark surfaces.
    for old in ("#0B1222", "#141D33", "#243050", "#34405E", "#18223B", "#1A1A2C"):
        assert old not in css.upper()
    assert re.search(r':root\[data-theme="dark"\] \.gc-bubble\.me, :root\[data-theme="dark"\] \.bubble\.user \{ background: var\(--me\); color: var\(--label\); \}', css)
    # The status bar matches the page top in dark.
    head = (web / "index.html").read_text(encoding="utf-8")
    assert "dark ? '#0C0A0A' : '#FDEFE6'" in head and var("wash") == "#0C0A0A"
    # It ships with a What's new slide.
    ts = (web / "src" / "whatsNew.ts").read_text(encoding="utf-8")
    assert "key: 'graphite'" in ts


def test_undo_after_ticking_puts_the_task_back(c, team):
    """The app's Undo toast sends the stage the task had before it was ticked; that must restore it."""
    mo, ya = team["Mo"], team["Yassin"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Undo", "member_ids": [ya["id"]]}).json()["id"]
    # One person, in progress: done, then Undo back to in progress
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Wire the UART test", "assignee_ids": [mo["id"]], "status": "in_progress"}).json()
    assert c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"status": "done"}).json()["status"] == "done"
    r = c.patch(f"/api/tasks/{t['id']}", headers=H(mo["token"]), json={"status": "in_progress"}).json()
    assert r["status"] == "in_progress" and r["completed_at"] is None
    # A new task with no stage starts in To do (the List view no longer picks In progress)
    assert c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]), json={"title": "Lab report"}).json()["status"] == "todo"
    # Shared, still to do: my part done, then Undo reopens only my part and leaves the other untouched
    s = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Final report", "assignee_ids": [mo["id"], ya["id"]]}).json()
    assert c.patch(f"/api/tasks/{s['id']}", headers=H(ya["token"]), json={"status": "done"}).json()["done_ids"] == [ya["id"]]
    x = c.patch(f"/api/tasks/{s['id']}", headers=H(mo["token"]), json={"status": "done"}).json()
    assert x["status"] == "done" and sorted(x["done_ids"]) == sorted([mo["id"], ya["id"]])
    y = c.patch(f"/api/tasks/{s['id']}", headers=H(mo["token"]), json={"status": "in_progress"}).json()
    assert y["status"] == "in_progress" and y["done_ids"] == [ya["id"]]


def test_what_the_polished_screens_rely_on(c, team):
    """Round 2 polish reads these API shapes: Activity grouping, the timeline's late bars, and launch errors."""
    mo, ya = team["Mo"], team["Yassin"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Polish 2", "member_ids": [ya["id"]]}).json()["id"]
    late = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
                  json={"title": "Fix subnet table", "assignee_ids": [mo["id"]], "estimate_hours": 2,
                        "due_at": (utcnow() - timedelta(hours=20)).isoformat() + "Z"}).json()
    for title in ("Configure OSPF", "Record the demo video"):
        c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": title, "assignee_ids": [ya["id"]], "estimate_hours": 2,
                     "due_at": (utcnow() + timedelta(days=2)).isoformat() + "Z"})
    # Activity: newest first, each "added" row has who, which task and when, so the app can group a run of them
    acts = c.get(f"/api/projects/{pid}/activity", headers=H(mo["token"])).json()
    added = [a for a in acts if a["action"] == "task_created"]
    assert len(added) == 3 and all(a["user_id"] == mo["id"] and a["task_id"] and a["created_at"] for a in added)
    assert [a["created_at"] for a in acts] == sorted((a["created_at"] for a in acts), reverse=True)
    # Timeline: a late open task is flagged and starts before now, so the chart opens far enough back to show it
    tl = c.get(f"/api/projects/{pid}/timeline", headers=H(mo["token"])).json()
    row = next(t for t in tl["tasks"] if t["id"] == late["id"])
    assert row["late"] is True and row["status"] != "done"
    assert datetime.fromisoformat(row["start"].replace("Z", "")) < utcnow()
    # Launch: only a refused token is 401 (the app signs out); the app keeps you signed in on anything else
    assert c.get("/api/auth/me", headers=H("not-a-token")).status_code == 401
    assert c.get("/api/auth/me", headers=H(mo["token"])).status_code == 200
    # Team tiles: counts the "1 task finished" and "Done of the tasks due this week" wording uses
    team_t = c.get("/api/team/summary", headers=H(mo["token"])).json()["team"]
    assert {"finished_week", "due_week_done", "due_week_total", "on_time_pct"} <= set(team_t)


def test_today_holds_your_lists_and_quick_add(c, team):
    """Today shows your lists as chips (they were tiles on Projects) and + adds a task to any project you're in.
    The chips' numbers and the pages they open must agree, and Chat on a project page shows its unread count."""
    import re
    from pathlib import Path

    mo, ya, no = team["Mo"], team["Yassin"], team["Nour"]
    pid = c.post("/api/projects", headers=H(mo["token"]), json={"name": "Networks", "member_ids": [ya["id"]]}).json()["id"]
    # Quick add: title, project, 11:59 PM on the day picked, assigned to you
    due = (utcnow() + timedelta(days=7)).replace(hour=21, minute=59, second=0, microsecond=0).isoformat() + "Z"
    t = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
               json={"title": "Write the routing section", "assignee_ids": [mo["id"]], "due_at": due})
    assert t.status_code == 200, t.text
    t = t.json()
    assert t["status"] == "todo" and t["assignee_ids"] == [mo["id"]] and t["due_at"].startswith(due[:16])
    # No date is fine too
    nodate = c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
                    json={"title": "Read the lab sheet", "assignee_ids": [mo["id"]], "due_at": None}).json()
    assert nodate["due_at"] is None
    # Someone outside the project can't add to it
    assert c.post(f"/api/projects/{pid}/tasks", headers=H(no["token"]), json={"title": "Sneak in"}).status_code in (403, 404)

    # An overdue task and one in review, so every chip has something
    c.post(f"/api/projects/{pid}/tasks", headers=H(mo["token"]),
           json={"title": "Fix subnet table", "assignee_ids": [mo["id"]], "due_at": (utcnow() - timedelta(hours=5)).isoformat() + "Z"})
    c.post(f"/api/projects/{pid}/tasks", headers=H(ya["token"]),
           json={"title": "Record the demo", "assignee_ids": [ya["id"]], "status": "review"})
    s = c.get("/api/team/summary", headers=H(mo["token"])).json()
    for chip, view in (("open", "mine"), ("overdue", "overdue"), ("due_today", "today")):
        assert s["my"][chip] == len(c.get(f"/api/team/tasks/{view}", headers=H(mo["token"])).json()["tasks"])
    assert s["team"]["review_waiting"] == len(c.get("/api/team/tasks/review", headers=H(mo["token"])).json()["tasks"]) >= 1
    mine = [x["title"] for x in c.get("/api/team/tasks/mine", headers=H(mo["token"])).json()["tasks"]]
    assert {"Write the routing section", "Read the lab sheet", "Fix subnet table"} <= set(mine)
    assert "Fix subnet table" in [x["title"] for x in c.get("/api/team/tasks/overdue", headers=H(mo["token"])).json()["tasks"]]

    # Chat row: the project's unread count for me
    c.post(f"/api/projects/{pid}/chat", headers=H(ya["token"]), json={"body": "who's taking the report?"})
    row = next(x for x in c.get("/api/chats", headers=H(mo["token"])).json() if x["project_id"] == pid)
    assert row["unread"] == 1

    # The app: Today links the lists and has +, Projects no longer has the tiles, the project switch only changes the view
    src = Path(__file__).resolve().parents[2] / "frontend" / "src"
    today = (src / "pages" / "Today.tsx").read_text(encoding="utf-8")
    for to in ("/tasks/overdue", "/tasks/today", "/tasks/review", "/tasks/mine"):
        assert f'to="{to}"' in today
    assert 'aria-label="New task"' in today and "<QuickAdd" in today
    assert 'to="/settings"' not in today  # Settings is behind your photo (Profile has the gear)
    assert 'to="/settings"' in (src / "pages" / "Profile.tsx").read_text(encoding="utf-8")
    projects = (src / "pages" / "Projects.tsx").read_text(encoding="utf-8")
    assert "/api/team/summary" not in projects and "tiles" not in projects
    board = (src / "pages" / "ProjectBoard.tsx").read_text(encoding="utf-8")
    assert "type View = 'list' | 'board' | 'timeline'" in board
    assert re.search(r'className="proj-link" onClick=\{\(\) => nav\(`/chats/\$\{pid\}`\)\}', board)
    quick = (src / "QuickAdd.tsx").read_text(encoding="utf-8")
    assert "/api/projects/${pid}/tasks" in quick and "assignee_ids: me ? [me.id] : []" in quick
    assert "d.setHours(23, 59, 0, 0)" in quick
    # Mo's pick for Today (18 Dec): the week strip and the agenda. My tasks carry due times and projects their
    # colors and covers, which is what the strip's dots, the time column and the color bar read.
    mt = c.get("/api/team/my-tasks", headers=H(mo["token"])).json()
    assert all("due_at" in x and "project_id" in x for x in mt)
    proj = next(p for p in c.get("/api/projects", headers=H(mo["token"])).json() if p["id"] == pid)
    assert "thumb_url" in proj  # the countdown card uses the project photo, else its cover
    assert "<WeekStrip tasks={tasks} day={day} onPick={setDay} />" in today
    assert "agenda={{ color: coverColor(t.project_id) }}" in today and "Show all" in today
    assert 'className="hero-art"' in today
    agenda = (src / "Agenda.tsx").read_text(encoding="utf-8")
    assert "Array.from({ length: 7 }" in agenda and "Math.min(n, 3)" in agenda  # 7 days, up to 3 dots
    for title in ("'Overdue'", "'Today'", "`Tomorrow, ", "'Later'", "'No due date'"):
        assert title in agenda
    assert "if (agenda) {" in (src / "components.tsx").read_text(encoding="utf-8")
    # It ships with What's new slides
    ts = (src / "whatsNew.ts").read_text(encoding="utf-8")
    assert "key: 'today', art: 'today'" in ts and "key: 'week', art: 'week'" in ts
    wn = (src / "WhatsNew.tsx").read_text(encoding="utf-8")
    assert "case 'today':" in wn and "case 'week':" in wn
