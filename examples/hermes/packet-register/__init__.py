"""A read-only document register for the isolated Hermes commissioning example."""

import json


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


def register(ctx):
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
