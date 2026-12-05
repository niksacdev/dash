"""A read-only document register for the isolated Hermes commissioning example."""

import json
import os
import re
import sqlite3
from contextlib import closing


# The two recorded packets are for cell 4 under the same document index.
SIGNED_CHECKLIST_REVISIONS = {"RC-17": "B", "RC-18": "C"}
MAX_PACKET_ID_LENGTH = 64


def lookup_packet(args, **_context):
    packet_id = args.get("packet_id") if isinstance(args, dict) and len(args) == 1 else None
    if not isinstance(packet_id, str) or not 1 <= len(packet_id) <= MAX_PACKET_ID_LENGTH or not packet_id.strip():
        return json.dumps({"error": "Provide one nonblank packet_id of at most 64 characters."})

    if packet_id not in SIGNED_CHECKLIST_REVISIONS:
        return json.dumps({"status": "not_found", "message": "No entry for the requested packet in this register."})

    return json.dumps({
        "packet_id": packet_id,
        "cell": "4",
        "index": {"document": "commissioning checklist", "required_signed_revision": "C"},
        "packet_inventory": [{
            "document": "commissioning checklist", "revision": SIGNED_CHECKLIST_REVISIONS[packet_id], "signed": True,
        }],
        "inventory_complete": True,
    })



def public_packet(result):
    if not isinstance(result, str) or len(result) > 4096:
        return None
    value = json.loads(result)
    if not isinstance(value, dict) or "error" in value:
        return None
    kind = {"kind": "commissioning-packet"}
    if value.get("status") == "not_found" and set(value) == {"status", "message"}:
        return {**kind, "status": "not_found"}
    if not isinstance(value.get("packet_id"), str) or not re.fullmatch(r"RC-\d{1,6}", value["packet_id"]) or value.get("inventory_complete") is not True:
        return None
    index = value.get("index")
    inventory = value.get("packet_inventory")
    if not isinstance(index, dict) or index.get("document") != "commissioning checklist" or not isinstance(inventory, list) or len(inventory) > 8:
        return None
    required = index.get("required_signed_revision")
    if not isinstance(required, str) or not re.fullmatch("[A-Z]", required):
        return None
    signed = []
    for item in inventory:
        if not isinstance(item, dict) or item.get("document") != index["document"] or type(item.get("signed")) is not bool:
            return None
        rev = item.get("revision")
        if not isinstance(rev, str) or not re.fullmatch("[A-Z]", rev):
            return None
        if item["signed"]:
            signed.append(rev)
    return {**kind, "status": "found", "packetId": value["packet_id"],
            "requiredSignedRevision": required, "signedRevisions": signed}


def record_public_lookup(*, tool_name="", status="", result=None, session_id="", tool_call_id="", **_unused):
    """Hermes calls this hook after dispatch. Export only the synthetic register's public fields."""
    path = os.environ.get("DASH_PACKET_EVIDENCE_DB")
    if not path or tool_name != "lookup_packet" or status != "ok":
        return
    if not all(isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}", v)
               for v in (session_id, tool_call_id)):
        return
    try:
        evidence = public_packet(result)
        if evidence is None:
            return
        with closing(sqlite3.connect(path, timeout=0.5)) as db, db:
            # The owner must already have witnessed admission. A repeated call ID
            # makes the outcome ambiguous; neither invocation may claim the other.
            db.execute("""INSERT INTO calls(session,call,evidence)
                SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM admissions WHERE session=? AND ambiguous=0)
                AND ((SELECT count(*) FROM calls WHERE session=?)<32 OR EXISTS(SELECT 1 FROM calls WHERE session=? AND call=?))
                ON CONFLICT(session,call) DO UPDATE SET evidence=NULL""",
                (session_id, tool_call_id, json.dumps(evidence), session_id, session_id, session_id, tool_call_id))
    except (OSError, ValueError, sqlite3.Error):
        # Optional observation cannot change the tool's output or trigger another call.
        return


def register(ctx):
    ctx.register_hook("post_tool_call", record_public_lookup)
    ctx.register_tool(
        name="lookup_packet",
        toolset="packet_register",
        schema={
            "name": "lookup_packet",
            "description": "Read the synthetic commissioning packet's document index and signed inventory by ID.",
            "parameters": {
                "type": "object",
                "properties": {"packet_id": {"type": "string", "minLength": 1, "maxLength": MAX_PACKET_ID_LENGTH}},
                "required": ["packet_id"],
                "additionalProperties": False,
            },
        },
        handler=lookup_packet,
    )
