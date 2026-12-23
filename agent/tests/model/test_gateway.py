import hashlib
import hmac
import json
from pathlib import Path
import sys
import unittest

AGENT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AGENT / "model"))
import gateway_client as gw


class ProtocolTests(unittest.TestCase):
    def test_shared_vectors(self):
        fixture = json.loads((AGENT / "tests/fixtures/model-protocol.json").read_text())
        token, cn, sn = (bytes.fromhex(fixture[key]) for key in ("token", "cn", "sn"))
        self.assertEqual(hmac.new(token, b"qw-srv"+cn+sn, hashlib.sha256).hexdigest(), fixture["proof"])
        tx, rx = gw.keys(token, cn, sn)
        self.assertEqual((tx.hex(), rx.hex()), (fixture["c2s"], fixture["s2c"]))
        for item in fixture["examples"]:
            key = rx if item["kind"] else tx
            raw = gw.encode(gw.C[item["name"]], item["rid"], item["body"], key, 0, item["kind"])
            self.assertEqual(raw.hex(), item["hex"])
            self.assertEqual(json.loads(gw.aead(key, 0, raw[:16], raw[16:], False)), item["body"])
            with self.assertRaises(ValueError):
                gw.aead(key, 1, raw[:16], raw[16:], False)

    @unittest.skipUnless(sys.platform == "darwin", "Darwin peer credentials")
    def test_python_register_and_exec_node_session(self):
        import subprocess
        import os
        import tempfile
        with tempfile.TemporaryDirectory(dir="/private/tmp") as root:
            env = dict(os.environ, QWEN_HUB_HOME=root, HOME=root)
            # Keep the server in a separate process. Python registers its own
            # kernel identity and then execs Node, with no server-side mock.
            result = subprocess.run([sys.executable, "-IB", "-c", """
import os, socket, subprocess, sys
sys.path.insert(0,"model")
from gateway_client import Client
a,b=socket.socketpair()
c,d=socket.socketpair()
server=subprocess.Popen(["node","--input-type=module","-e",'''
import {Gateway} from "./model/gateway/server.mjs"
import {Socket} from "node:net"
const g=new Gateway({start:()=>{throw Error("unexpected engine")}})
for(const fd of process.argv.slice(1))g.accept(new Socket({fd:+fd,readable:true,writable:true}))
console.log("ready")
''',str(a.fileno()),str(c.fileno())],pass_fds=[a.fileno(),c.fileno()],stdout=subprocess.PIPE)
a.close()
c.close()
assert server.stdout.readline()==b"ready\\n"
client=Client(sock=b)
assert client.request("model.status")["clients"]==["admin"]
pid=os.getpid()
assert client.request("model.control",{"action":"register","pid":pid})["pid"]==pid
client.close()
d.set_inheritable(True)
os.execvp("node",["node","--input-type=module","-e",'''
import {Client} from "./model/gateway/client.mjs"
import {Socket} from "node:net"
import assert from "node:assert/strict"
assert.equal(process.pid,+process.argv[2])
const client=new Client({dial:()=>new Socket({fd:+process.argv[1],readable:true,writable:true})})
const result=await client.request("model.status")
assert.ok(result.clients.includes("session"))
console.log("Python exec Node",process.pid)
client.close()
''',str(d.fileno()),str(pid)])
"""], cwd=AGENT, env=env, text=True, stdout=subprocess.PIPE, timeout=12, check=True)
            self.assertIn("Python exec Node", result.stdout)
