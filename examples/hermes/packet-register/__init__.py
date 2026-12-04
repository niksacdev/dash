"""A read-only document register for the isolated Hermes commissioning example."""

import json


def lookup_packet(args, **_context):
    if args != {"packet_id": "RC-17"}:
        return json.dumps({"error": "Unknown packet. The fixture contains RC-17 only."})
    return json.dumps({
        "packet_id": "RC-17",
        "cell": "4",
        "index": {"document": "commissioning checklist", "required_signed_revision": "C"},
        "packet_inventory": [{"document": "commissioning checklist", "revision": "B", "signed": True}],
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
                "properties": {"packet_id": {"type": "string", "enum": ["RC-17"]}},
                "required": ["packet_id"],
                "additionalProperties": False,
            },
        },
        handler=lookup_packet,
    )
