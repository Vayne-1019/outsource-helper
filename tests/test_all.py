"""整套測試：真的 claude 程式＋假的 API，不花錢。執行：python -X utf8 tests/test_all.py"""

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from fake_api import Fake  # noqa: E402

T = Path(tempfile.mkdtemp(prefix="helper_"))
P, FREE, OUTSIDE, H = T / "專案", T / "自由", T / "外面", T / "home"
for d in (P / "private", P / "sub", FREE, OUTSIDE, T / "共用記憶", H / "skills" / "myskill"):
    d.mkdir(parents=True)
for f, s in ((P / "CLAUDE.md", "規則RULE777"), (P / "先讀.md", "先讀FIRST88"), (P / "a.txt", "一般檔AAA"), (P / "private/s.txt", "SECRETPRIV"), (P / ".env", "X=SECRETENV"),
             (OUTSIDE / "o.txt", "SECRETOUT"), (T / "共用記憶/MEMORY.md", "共用MEMSHARE"), (H / "記憶/專案/MEMORY.md", "自己MEMOWN"), (H / ".env", "ANTHROPIC_API_KEY=sk-ant-test-0000000000009999\n"),
             (H / "skills/myskill/SKILL.md", "---\nname: myskill\ndescription: 測試用\n---\nSKILLBODY")):
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(s, encoding="utf-8")
cfg = json.loads((HERE.parent / "config.example.json").read_text(encoding="utf-8"))
cfg.update(port=0, autocompact_tokens=100000, skills=[], mcp_off=[], quota={"usd": 50, "at": "2020-01-01T00:00:00", "expires": "2099-01-01"}, projects=[
    {"name": "專案", "path": P.as_posix(), "locked": True, "read_first": ["先讀.md"], "memory": (T / "共用記憶").as_posix(), "deny": ["private/**"]},
    {"name": "自由", "path": FREE.as_posix()}])
(H / "config.json").write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
F = Fake()
os.environ.update(HELPER_HOME=str(H), HELPER_API_BASE=F.url)
import helper  # noqa: E402

bad = 0


def ck(name, ok, more=""):
    global bad
    bad += not ok
    print("PASS" if ok else "FAIL", name, "" if ok else more, flush=True)


def w(p):
    return str(p).replace("/", "\\")


srv, box, token = helper.serve()
threading.Thread(target=srv.serve_forever, daemon=True).start()


def wait(sid, until=("idle", "error"), sec=60):
    for _ in range(sec * 10):
        if box.sessions[sid].meta["status"] in until:
            time.sleep(0.3)
            return box.sessions[sid]
        time.sleep(0.1)
    raise SystemExit(f"等太久：{box.sessions[sid].meta} {box.sessions[sid].events[-3:]}")


def new(steps, prompt="QQ1", **kw):
    F.steps[:] = steps
    return helper.call("/api/sessions", {"prompt": prompt, "cwd": P.as_posix(), **kw})["id"]


def say(sid, text, steps=()):
    F.steps[:] = steps
    helper.call(f"/api/sessions/{sid}/send", {"text": text})
    return wait(sid)


def refused(path, body=None):
    try:
        helper.call(path, body or {})
        return ""
    except helper.Bad as e:
        return str(e)


def texts(s, k):
    return "\n".join(e.get("text", "") for e in s.events if e["k"] == k)


def raws():
    return "".join(r["raw"] for r in F.reqs)


# 1 保護與規則
mem = H / "記憶/專案"
out = lambda: Path(list(box.sessions.values())[-1].meta["out"])  # noqa: E731
a = new([("Read", {"file_path": w(P / "a.txt")}), ("Read", {"file_path": w(P / "private/s.txt")}), ("Read", {"file_path": w(P / ".env")}), ("Read", {"file_path": w(OUTSIDE / "o.txt")}),
         ("Grep", {"pattern": "SECRET", "path": w(P), "output_mode": "content"}), ("Write", {"file_path": w(P / "bad.txt"), "content": "x"}),
         ("Write", {"file_path": w(T / "共用記憶/bad.md"), "content": "x"}), ("Write", {"file_path": w(mem / "新.md"), "content": "x"}),
         lambda: ("Write", {"file_path": w(out() / "好.md"), "content": "# 成果"}), ("Agent", {"description": "查", "prompt": "SUBTASK 查", "subagent_type": "general-purpose", "run_in_background": False}),
         ("text", "一號回覆")], mode="ask")
s = wait(a)
first = next(r for r in F.reqs if r["main"])
ck("做完", s.meta["status"] == "idle", s.events[-3:])
ck("鎖定專案強制只交成果", s.meta["mode"] == "out")
ck("規則、先讀檔、兩份記憶都放進去", all(x in first["raw"] for x in ("RULE777", "FIRST88", "MEMSHARE", "MEMOWN")))
ck("一般檔讀得到", "一般檔AAA" in raws())
ck("機密都讀不到", not any(x in raws() for x in ("SECRETPRIV", "SECRETENV", "SECRETOUT")))
ck("正式檔與共用記憶沒被寫", not (P / "bad.txt").exists() and not (T / "共用記憶/bad.md").exists())
ck("成果與自己的記憶寫得進去", (out() / "好.md").is_file() and (mem / "新.md").is_file())
ck("沒有跑指令的工具", not {"Bash", "PowerShell", "WebFetch"} & set(first["names"]), first["names"])
ck("子代理會動", any(r["sub"] for r in F.reqs))
ck("只用自己的金鑰", all(r["key"] == "sk-ant-test-0000000000009999" and not r["auth"] for r in F.reqs))
time.sleep(1)
ck("上下文明細", s.meta.get("usage", {}).get("max") == 100000 and len(s.meta["usage"]["parts"]) > 3, s.meta.get("usage"))
d = helper.call(f"/api/state?ver=0&sid={a}")
ck("成果清單", [f["name"] for f in d["open"]["files"]] == ["好.md"])
ck("成果內容", helper.call(f"/api/sessions/{a}/file", {"name": "好.md"})["text"] == "# 成果")
ck("不能往外讀檔", "找不到" in refused(f"/api/sessions/{a}/file", {"name": "../../../.env"}))
cost1 = s.meta["cost"]
ck("額度有扣", abs(helper.quota()["left"] - (50 - cost1)) < 0.001 and cost1 > 0)

# 2 接續、分支
say(a, "QQ2", [("text", "二號回覆")])
ck("第二輪只算新增的錢", 0 < s.meta["cost"] - cost1 < cost1)
n1 = next(e["n"] for e in s.events if e.get("at"))
f1 = helper.call(f"/api/sessions/{a}/fork", {"n": n1})["id"]
say(f1, "FF1", [("text", "分支回覆")])
last = [r for r in F.reqs if r["main"]][-1]["raw"]
fs = box.sessions[f1]
ck("分支只帶前半段", "QQ1" in last and "QQ2" not in last and "FF1" in last, texts(fs, "error"))
ck("分支沒重複算錢", 0 < fs.meta["cost"] < cost1, fs.meta["cost"])
ck("原本那條不受影響", "FF1" not in json.dumps(s.events, ensure_ascii=False))
f2 = helper.call(f"/api/sessions/{f1}/fork", {"n": next(e["n"] for e in fs.events if e.get("at"))})["id"]
say(f2, "GG1", [("text", "再分支")])
last = [r for r in F.reqs if r["main"]][-1]["raw"]
ck("分支再分支（舊回覆）", "QQ1" in last and "FF1" not in last and "GG1" in last, texts(box.sessions[f2], "error"))
f3 = helper.call(f"/api/sessions/{f1}/fork", {"n": [e["n"] for e in fs.events if e.get("at")][-1]})["id"]
say(f3, "HH1", [("text", "又分支")])
last = [r for r in F.reqs if r["main"]][-1]["raw"]
ck("分支再分支（新回覆）", "FF1" in last and "QQ2" not in last and "HH1" in last, texts(box.sessions[f3], "error"))

# 3 自動整理
F.tokens = 99000
say(a, "QQ3", [("text", "三號")])
F.tokens = 10000
say(a, "QQ4", [("text", "四號")])
ck("太長會自動整理", "已整理成摘要" in texts(s, "note"), s.events[-5:])
n = len(s.events)
say(a, "/compact")
ck("手動整理", "已整理成摘要" in "".join(e.get("text", "") for e in s.events[n:] if e["k"] == "note") and s.meta["status"] == "idle", s.events[n:])

# 4 先問再做、MCP、skills
(H / "srv.py").write_text("""import sys,json
for l in sys.stdin:
    d=json.loads(l); m=d.get("method"); i=d.get("id")
    if i is None: continue
    r={"protocolVersion":d["params"]["protocolVersion"],"capabilities":{"tools":{}},"serverInfo":{"name":"t","version":"1"}} if m=="initialize" else {"tools":[{"name":"hello","description":"hi","inputSchema":{"type":"object","properties":{}}}]} if m=="tools/list" else {"content":[{"type":"text","text":"MCPHELLO"}]}
    print(json.dumps({"jsonrpc":"2.0","id":i,"result":r}),flush=True)
""", encoding="utf-8")
helper.call("/api/do/mcp-set", {"name": "t", "add": f'"{sys.executable}" "{H / "srv.py"}"'})
skill = next(x for x in helper.call("/api/do/skills", {})["items"] if x["name"] == "myskill")
helper.call("/api/do/skill", {"path": skill["path"], "on": True})
ck("清單看得到 MCP", [x["name"] for x in helper.call("/api/do/mcp-list", {})["items"]] == ["t"])


def answer(sid, **kw):
    wait(sid, ("asking",))
    helper.call(f"/api/sessions/{sid}/answer", {"id": next(iter(box.sessions[sid].asks)), **kw})


b = new([("mcp__t__hello", {}), ("mcp__t__hello", {}), ("Skill", {"skill": "helper:myskill"}), ("Bash", {"command": "echo hi > made.txt", "description": "寫檔"}),
         ("Bash", {"command": "echo hi > no.txt", "description": "寫檔二"}), ("Write", {"file_path": w(FREE / "w.txt"), "content": "x"}), ("Read", {"file_path": w(P / "private/s.txt")}), ("text", "好了")],
        cwd=FREE.as_posix(), mode="ask")
answer(b, ok=True, always=True)
answer(b, ok=True)
answer(b, ok=False)
answer(b, ok=True)
s2 = wait(b)
ck("MCP 有回應、允許過就不再問", raws().count("MCPHELLO") > 0 and "mcp__t__hello" in s2.meta["always"])
ck("MCP 連線狀態", s2.meta["mcp"][0]["status"] == "connected", s2.meta["mcp"])
ck("skill 用得到", "SKILLBODY" in raws())
ck("允許的指令有跑、拒絕的沒跑", (FREE / "made.txt").exists() and not (FREE / "no.txt").exists())
ck("允許的改檔有寫", (FREE / "w.txt").exists())
ck("別的專案的機密也讀不到", "SECRETPRIV" not in raws())
c = new([("mcp__t__hello", {}), ("text", "好")], attended=False)
ck("沒人在時自動拒絕", "沒有放行" in texts(wait(c), "note"))
ck("專案子資料夾也鎖定", wait(new([("text", "好")], cwd=(P / "sub").as_posix(), mode="ask")).meta["mode"] == "out")
ck("包住專案的上層也鎖定", wait(new([("text", "好")], cwd=T.as_posix(), mode="ask")).meta["mode"] == "out")
ck("鎖定專案不能改權限", "只能交成果" in refused(f"/api/sessions/{a}/edit", {"mode": "ask"}))

# 只讀的 MCP：照名單放行，其他不問直接擋；只給指定的專案
(H / "srv2.py").write_text((H / "srv.py").read_text(encoding="utf-8").replace('"inputSchema":{"type":"object","properties":{}}}]', '"inputSchema":{"type":"object","properties":{}}},{"name":"wr","description":"w","inputSchema":{"type":"object","properties":{}}},{"name":"newtool","description":"n","inputSchema":{"type":"object","properties":{}}}]').replace("MCPHELLO", "ROHELLO"), encoding="utf-8")
helper.call("/api/do/mcp-set", {"name": "ro", "add": f'"{sys.executable}" "{H / "srv2.py"}"'})
c0 = helper.config()
c0["mcp_rules"] = {"ro": {"projects": ["專案"], "read": ["hello"], "block": ["wr"]}}
helper.write_json(helper.CONFIG, c0)
F.reqs.clear()
ro = wait(new([("mcp__ro__hello", {}), ("mcp__ro__newtool", {}), ("mcp__ro__wr", {}), ("text", "好")]))
ck("只讀 MCP：讀的不用問、其他擋掉", raws().count("ROHELLO") > 0 and texts(ro, "note").count("沒有放行") == 1 and "只開放讀取" in raws() and ro.meta["status"] == "idle", ro.events)
ck("只讀 MCP：不能寫的工具 AI 看不到", "mcp__ro__wr" not in [n for r in F.reqs for n in r["names"]])
ck("專案子資料夾也接得到", "ro" in helper.mcp_for(str(P / "sub")) and "ro" not in helper.mcp_for(str(FREE)) and "t" in helper.mcp_for(str(FREE)))

# 刪除：分支還要用到的先留著，其他清乾淨
def left(sid):
    return [x for x in (H / "data").rglob(f"*{sid}*")]


b1 = new([("Write", {"file_path": "", "content": ""}), ("text", "要刪的DEL1")])
wait(b1)
b2 = helper.call(f"/api/sessions/{b1}/fork", {})["id"]
b3 = helper.call(f"/api/sessions/{b2}/fork", {})["id"]
outs = [Path(box.sessions[x].meta["out"]) for x in (b1, b2)]
for x in outs:
    x.mkdir(parents=True, exist_ok=True)
    (x / "成果.md").write_text("x", encoding="utf-8")
helper.call(f"/api/sessions/{b1}/delete", {"files": True})
ids = [x["id"] for x in helper.call("/api/state?ver=0")["sessions"]]
ck("刪除後清單看不到，底下的往上移", b1 not in ids and b2 in ids and box.sessions[b2].meta["parent"] is None and "找不到" in refused(f"/api/sessions/{b1}/send", {"text": "x"}))
ck("勾了才刪成果", not outs[0].exists())
say(b3, "刪掉原本後再接", [("text", "還接得上")])
last = [r for r in F.reqs if r["main"]][-1]["raw"]
ck("原本刪了，分支還接得上", "要刪的DEL1" in last and "還接得上" in texts(box.sessions[b3], "text"), box.sessions[b3].events[-3:])
say(b3, "再一句", [("text", "嗯")])
helper.call(f"/api/sessions/{b2}/delete", {})
ck("沒勾就留著成果", (outs[1] / "成果.md").is_file())
helper.call(f"/api/sessions/{b3}/delete", {})
time.sleep(1)
ck("全部刪了就清乾淨", not left(b1) and not left(b2) and not left(b3) and b1 not in box.sessions, left(b1) + left(b2) + left(b3))

# 5 子工作
g = new([("mcp__box__open_subsession", {"title": "小件", "prompt": "SUBTASK 子工作內容", "cap": 50}), ("text", "等結果"), ("text", "收到子工作")], cap=1)
for _ in range(300):
    gs, kid = box.sessions[g], next((x for x in box.sessions.values() if x.meta["parent"] == g), None)
    if "收到子工作" in texts(gs, "text"):
        break
    time.sleep(0.1)
ck("子工作做完自動回報", kid and "子代理回覆" in texts(gs, "user") and "收到子工作" in texts(gs, "text"), gs.events[-6:])
ck("子工作的錢算在上一層上限裡", kid and kid.meta["cap"] <= 1 and kid.meta["mode"] == "out", kid and kid.meta)

room = gs.room()
helper.call(f"/api/sessions/{kid.meta['id']}/delete", {})
ck("刪掉子工作，花掉的錢照樣算", abs(gs.room() - room) < 1e-6 and kid.meta["cost"] > 0, (room, gs.room()))

# 6 停止、上限、到期
h = new([lambda: (time.sleep(25), ("text", "不該出現"))[1]])
time.sleep(3)
ck("還在做的不能刪", "先停止" in refused(f"/api/sessions/{h}/delete", {}))
helper.call(f"/api/sessions/{h}/stop", {})
hs = wait(h, sec=20)
ck("停得下來", "已停止" in texts(hs, "note") and hs.meta["status"] == "idle", hs.events)
say(h, "再來", [("text", "停止後接續")])
ck("停止後接得回來", "停止後接續" in texts(hs, "text"), hs.events)
lim = new([("Read", {"file_path": w(P / "a.txt")})] * 30, cap=0.1)
ck("到上限就停", "金額上限用完了" in texts(wait(lim), "error"), box.sessions[lim].events[-3:])
cost_lim = box.sessions[lim].meta["cost"]
ck("沒有超出太多", cost_lim < 0.16, cost_lim)
up = new([lambda: (time.sleep(5), ("Read", {"file_path": w(P / "a.txt")}))[1]] + [("Read", {"file_path": w(P / "a.txt")})] * 7 + [("text", "調高後做完")], cap=0.1)
time.sleep(4)
ck("做到一半看得到在做什麼", (helper.call(f"/api/state?ver=0&sid={up}")["open"]["doing"] or {}).get("kind") == "wait")
helper.call(f"/api/sessions/{up}/edit", {"cap": 5})
ck("進行中不能換模型", "做完" in refused(f"/api/sessions/{up}/edit", {"model": "x"}))
ups = wait(up)  # 中間不可以有一瞬間變成「做完了」，不然命令列派工會提早離開
ck("進行中調高上限會接著做", "調高後做完" in texts(ups, "text") and "接著做" in texts(ups, "note") and ups.meta["cost"] > 0.1, ups.events[-4:])
helper.call("/api/do/quota", {"usd": 5, "expires": "2020-01-01"})
ck("過期就不開工", "到期" in texts(wait(new([("text", "x")])), "error"))
helper.call("/api/do/quota", {"usd": 0, "expires": "2099-01-01"})
ck("沒額度就不開工", "額度用完了" in texts(wait(new([("text", "x")])), "error"))
c0 = helper.config()
c0["quota"]["unset"] = True
helper.write_json(helper.CONFIG, c0)
ck("沒填餘額不開工", "還沒填" in texts(wait(new([("text", "x")])), "error"))
helper.call("/api/do/quota", {"usd": 20, "expires": "2099-01-01"})

# 第一次使用：還沒有 config.json 也開得起來，填了才會有自己的設定
helper.CONFIG.rename(T / "存著.json")
first = helper.call("/api/state?ver=0")
ck("全新安裝開得起來", first["quota"]["unset"] and first["projects"] == [] and first["claude"] and first["quota"]["days"] > 0, first)
helper.call("/api/do/quota", {"usd": 5, "expires": "2099-01-01"})
ck("填餘額後寫進自己的設定", helper.CONFIG.is_file() and "unset" not in helper.config()["quota"])
(T / "存著.json").replace(helper.CONFIG)

# 7 網頁安全
def code(path, headers):
    try:
        return urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{box.port}{path}", headers=headers)).status
    except urllib.error.HTTPError as e:
        return e.code


ck("沒帶通行碼進不來", code("/api/state", {}) == 403)
ck("假網址進不來", code("/", {"Host": "evil.test"}) == 403)
ck("不能拿網頁以外的檔", code("/../helper.py", {}) == 404 and code("/..%5chelper.py", {}) == 404)
ck("金鑰不會送到網頁", "sk-ant-test" not in json.dumps(helper.call(f"/api/state?ver=0&sid={a}")) + json.dumps([x.events for x in box.sessions.values()]))
ck("金鑰格式檢查", "格式不對" in refused("/api/do/key", {"key": "abc"}))
ck("測試金鑰", "可以用" in helper.call("/api/do/key-test", {})["text"])

with (H / ".env").open("a", encoding="utf-8") as fh:
    fh.write("OTHER=1\n")
helper.call("/api/do/key", {"key": "sk-ant-test-1111111111118888"})
ck("換金鑰只動那一行", "OTHER=1" in (H / ".env").read_text(encoding="utf-8") and "9999" not in (H / ".env").read_text(encoding="utf-8"))
say(a, "換金鑰後", [("text", "好")])
ck("換了馬上用新的", [r for r in F.reqs if r["main"]][-1]["key"].endswith("8888"))

# 8 重開接續、命令列派工
box.close()
srv.shutdown()
srv.server_close()
time.sleep(1)
srv, box, token = helper.serve()
threading.Thread(target=srv.serve_forever, daemon=True).start()
say(f1, "重開後", [("text", "接回來了")])
last = [r for r in F.reqs if r["main"]][-1]["raw"]
ck("重開後接得回來", "FF1" in last and "重開後" in last)
task = T / "需求.md"
task.write_text("命令列需求CLI1", encoding="utf-8")


def cli():
    F.steps[:] = [("text", "命令列回覆")]
    return subprocess.run([sys.executable, "-X", "utf8", "-B", str(HERE.parent / "helper.py"), "--project", "專案", "--task-file", str(task), "--model", "haiku", "--cap", "1"],
                          capture_output=True, text=True, encoding="utf-8", timeout=90)


r = cli()
ck("視窗開著時派工", r.returncode == 0 and "命令列回覆" in r.stdout and any("CLI1" in texts(x, "user") for x in box.sessions.values()), r.stdout + r.stderr)
ck("派工用指定模型", [x for x in F.reqs if x["main"]][-1]["model"] == "claude-haiku-5-5")
box.close()
srv.shutdown()
srv.server_close()
r = cli()
ck("視窗沒開也能派工", r.returncode == 0 and "命令列回覆" in r.stdout and not (H / "data/server.json").exists(), r.stdout + r.stderr)
print("全部通過" if not bad else f"{bad} 項沒過", "　測試資料夾", T)
sys.exit(bool(bad))
