"""Exercise the same registered tool handler Hermes calls, without starting inference."""

import json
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
        plugin["register"](SimpleNamespace(register_tool=registered.update))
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


if __name__ == "__main__":
    unittest.main()
