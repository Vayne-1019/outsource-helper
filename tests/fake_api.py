"""測試用的假 Anthropic API：照 steps 依序回覆主對話，不花錢。"""

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Fake:
    def __init__(self):
        self.reqs, self.steps, self.tokens = [], [], 10000
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def plain(self, code, body=b"{}"):
                self.send_response(code)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_HEAD(self):
                self.plain(200, b"")

            def do_GET(self):
                self.plain(200 if "/v1/models" in self.path else 404)

            def do_POST(self):
                b = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                if "count_tokens" in self.path:
                    return self.plain(200, b'{"input_tokens":1000}')
                if "/v1/messages" not in self.path:
                    return self.plain(404)
                raw, names = json.dumps(b, ensure_ascii=False), [t.get("name") for t in b.get("tools", [])]
                first = json.dumps(b["messages"][0], ensure_ascii=False)
                sub = "SUBTASK" in first
                compact = "summary of the conversation" in raw[-6000:] or "detailed summary" in raw[-9000:]
                main = bool(names) and not sub and not compact
                fake.reqs.append({"main": main, "sub": sub, "compact": compact, "key": self.headers.get("x-api-key"), "model": b.get("model"),
                                  "auth": self.headers.get("authorization"), "names": names, "raw": raw})
                st = fake.steps.pop(0) if main and fake.steps else ("text", "子代理回覆" if sub else "摘要ZZ" if compact else "好")
                if callable(st):
                    st = st()
                n = len(fake.reqs)
                use = {"input_tokens": fake.tokens if main else 10000, "output_tokens": 1}
                ev = [("message_start", {"message": {"id": f"m{n}_{time.time_ns()}", "type": "message", "role": "assistant", "model": b.get("model"),
                                                     "content": [], "stop_reason": None, "stop_sequence": None, "usage": use}})]
                if st[0] == "text":
                    ev += [("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}),
                           ("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": st[1]}})]
                else:
                    ev += [("content_block_start", {"index": 0, "content_block": {"type": "tool_use", "id": f"tu{n}_{time.time_ns()}", "name": st[0], "input": {}}}),
                           ("content_block_delta", {"index": 0, "delta": {"type": "input_json_delta", "partial_json": json.dumps(st[1])}})]
                ev += [("content_block_stop", {"index": 0}),
                       ("message_delta", {"delta": {"stop_reason": "end_turn" if st[0] == "text" else "tool_use", "stop_sequence": None}, "usage": {"output_tokens": 100}}),
                       ("message_stop", {})]
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Connection", "close")
                self.end_headers()
                for name, d in ev:
                    self.wfile.write(f"event: {name}\ndata: {json.dumps({'type': name, **d})}\n\n".encode())

        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.srv.server_port}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
