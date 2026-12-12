# Fills a local Khotta server (port 8077, INVITE_CODE=khotta) with 4 people, a project, chat messages and slides.
# Run: python3 -I tools/seed_demo.py   Then: python3 tools/pageshot.py out.png light /chats/1 /projects/1/study
import io, json, sys, math, struct, wave
import httpx
from PIL import Image, ImageDraw
B = "http://127.0.0.1:8077"
c = httpx.Client(base_url=B, timeout=30)
tok = {}
for n in ("Mo", "Nour", "Yassin", "Amr"):
    r = c.post("/api/auth/register", json={"name": n, "email": f"{n.lower()}@x.com", "password": "secret123", "invite_code": "khotta"})
    tok[n] = r.json()["token"]
H = lambda n: {"Authorization": f"Bearer {tok[n]}"}
ids = {p["name"]: p["id"] for p in c.get("/api/team", headers=H("Mo")).json()["people"]}
pid = c.post("/api/projects", headers=H("Mo"), json={"name": "Networks project", "member_ids": [ids["Nour"], ids["Yassin"], ids["Amr"]], "deadline": "2026-12-20T10:00:00"}).json()["id"]
# a wav voice note (2.4 s tone)
buf = io.BytesIO(); w = wave.open(buf, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
w.writeframes(b"".join(struct.pack("<h", int(3000 * math.sin(i / 8))) for i in range(8000 * 3))); w.close()
c.post(f"/api/projects/{pid}/chat", headers=H("Nour"), json={"body": "Ana 5alast el topology. Hab3at el slides abl 9"})
v = c.post(f"/api/projects/{pid}/chat/media", headers=H("Yassin"), files={"file": ("v.wav", buf.getvalue(), "audio/wav")}, data={"kind": "voice", "duration": "14"}).json()["message"]
img = Image.new("RGB", (1200, 800), (245, 238, 226)); d = ImageDraw.Draw(img)
for i in range(6): d.rectangle([100 + i * 170, 300, 220 + i * 170, 420], outline=(20, 33, 61), width=6)
d.line([160, 360, 1010, 360], fill=(255, 111, 89), width=6)
b2 = io.BytesIO(); img.save(b2, "PNG")
p = c.post(f"/api/projects/{pid}/chat/media", headers=H("Amr"), files={"file": ("board.png", b2.getvalue(), "image/png")}, data={"kind": "photo", "caption": "el topology 3al board"}).json()["message"]
c.post(f"/api/projects/{pid}/chat/messages/{p['id']}/react", headers=H("Nour"), json={"emoji": "🔥"})
c.post(f"/api/projects/{pid}/chat/messages/{p['id']}/react", headers=H("Mo"), json={"emoji": "🔥"})
c.post(f"/api/projects/{pid}/chat", headers=H("Mo"), json={"body": "7elw. Yassin hat el report abl el sabt", "reply_to": v["id"]})
c.post(f"/api/projects/{pid}/chat/media", headers=H("Nour"), files={"file": ("Lecture 7 - Routing.pdf", b"%PDF-1.4 fake", "application/pdf")}, data={"kind": "file"})
# study material
from pptx import Presentation
prs = Presentation()
for t in ["TCP: reliable, connection oriented, three way handshake SYN SYN-ACK ACK before data.",
          "UDP: connectionless, no handshake, no retransmission. Used for DNS and streaming.",
          "OSPF: link state routing; each router runs Dijkstra on the full map of the area."]:
    s = prs.slides.add_slide(prs.slide_layouts[1]); s.shapes.title.text = t.split(":")[0]; s.placeholders[1].text = t
b3 = io.BytesIO(); prs.save(b3)
print(c.post(f"/api/projects/{pid}/study/materials", headers=H("Yassin"), files={"file": ("Lecture 6 - Transport.pptx", b3.getvalue(), "application/octet-stream")}).status_code)
open("/tmp/tok", "w").write(tok["Mo"]); open("/tmp/pid", "w").write(str(pid))
print(pid)
