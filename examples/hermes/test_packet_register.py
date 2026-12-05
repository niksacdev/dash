"""Exercise the same registered tool handler Hermes calls, without starting inference."""

import json
import os
import sqlite3
from contextlib import closing
from tempfile import TemporaryDirectory
from unittest.mock import patch
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest


FIXTURE = Path(__file__).resolve().parent
CORPUS = FIXTURE.parents[1] / "docs/reader/src/commissioning-packets.jsonl"


class PacketRegisterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        registered = {}
        plugin = runpy.run_path(str(FIXTURE / "packet-register/__init__.py"))
        plugin["register"](SimpleNamespace(register_tool=registered.update, register_hook=lambda *_: None))
        cls.tool = registered

    def lookup(self, args):
        return json.loads(self.tool["handler"](args))

    def test_held_out_decisions_follow_the_registered_evidence(self):
        prompts = set()
        dispositions = []
        for line in CORPUS.read_text().splitlines():
            case = json.loads(line)
            packet_id = case["case_id"]
            with self.subTest(packet_id=packet_id):
                self.assertIn(packet_id, case["prompt"])
                prompts.add(case["prompt"].replace(packet_id, "{packet}"))
                result = self.lookup({"packet_id": packet_id})
                self.assertNotIn("disposition", result)
                if result.get("status") == "not_found":
                    self.assertNotIn("packet_inventory", result)
                    expected = "UNKNOWN"
                else:
                    self.assertEqual(result["packet_id"], packet_id)
                    self.assertTrue(result["inventory_complete"])
                    required = result["index"]
                    signed_match = any(
                        item["signed"] and item["document"] == required["document"]
                        and item["revision"] == required["required_signed_revision"]
                        for item in result["packet_inventory"]
                    )
                    expected = "CLOSE" if signed_match else "HOLD"
                self.assertEqual(case["reference"]["disposition"], expected)
                dispositions.append(expected)
        self.assertEqual(len(prompts), 1)
        self.assertCountEqual(dispositions, ["HOLD", "CLOSE", "UNKNOWN"])

    def test_id_validation_does_not_disclose_which_packets_exist(self):
        schema = self.tool["schema"]["parameters"]["properties"]["packet_id"]
        self.assertNotIn("enum", schema)
        unknown = self.lookup({"packet_id": "Z" * schema["maxLength"]})
        self.assertEqual(unknown["status"], "not_found")
        for args in (None, {}, {"packet_id": None}, {"packet_id": " "},
                     {"packet_id": "Z" * (schema["maxLength"] + 1)}, {"packet_id": "RC-17", "extra": 1}):
            with self.subTest(args=args):
                self.assertIn("error", self.lookup(args))



    def test_observer_keeps_native_results_only_for_a_claimed_successful_call(self):
        plugin = runpy.run_path(str(FIXTURE / "packet-register/__init__.py"))
        callbacks = {}
        plugin["register"](SimpleNamespace(register_tool=lambda **_: None,
            register_hook=lambda name, callback: callbacks.update({name: callback})))
        hook = callbacks["post_tool_call"]
        with TemporaryDirectory() as folder, patch.dict(os.environ, DASH_PACKET_EVIDENCE_DB=str(Path(folder)/"observed.sqlite")):
            with closing(sqlite3.connect(os.environ["DASH_PACKET_EVIDENCE_DB"])) as db:
                db.executescript("""CREATE TABLE admissions(session TEXT PRIMARY KEY, ambiguous INT);
                  CREATE TABLE calls(session TEXT,call TEXT,evidence TEXT,PRIMARY KEY(session,call));
                  INSERT INTO admissions VALUES('test',0);""")
                native = self.lookup({"packet_id":"RC-17"})
                native["packet_inventory"][0]["revision"] = "Q"  # Deliberately differs from the static fixture.
                native["irrelevant_private_note"] = "DO-NOT-SHARE"
                def call(call_id, value, **override):
                    hook(**({"tool_name":"lookup_packet","status":"ok","session_id":"test","tool_call_id":call_id,
                             "result":json.dumps(value),"args":{"private":"DO-NOT-SHARE"}} | override))
                call("unique",native)
                call("missing",self.lookup({"packet_id":"unrecorded-DO-NOT-SHARE"}))
                call("invalid",native,session_id="another-session")
                call("unsuccessful",native,status="error")
                call("wrong-tool",native,tool_name="another_tool")
                call("unexpected",dict(native,inventory_complete=False))
                values=dict(db.execute("SELECT call,evidence FROM calls"))
                self.assertEqual(set(values),{"unique","missing"})
                self.assertEqual(json.loads(values["unique"])["signedRevisions"],["Q"])
                self.assertEqual(json.loads(values["missing"]),{"kind":"commissioning-packet","status":"not_found"})
                self.assertNotIn("DO-NOT-SHARE",str(values))
                call("unique",native)
                self.assertIsNone(db.execute("SELECT evidence FROM calls WHERE call='unique'").fetchone()[0])


if __name__ == "__main__":
    unittest.main()
