"""Write Pi's public tool fixture to stdout from the Hermes packet register."""

import json
from pathlib import Path
import runpy
import sys


def main(plugin: Path) -> None:
    register = runpy.run_path(str(plugin))
    lookup = register["lookup_packet"]
    print(json.dumps({
        key: json.loads(lookup({"packet_id": key}))
        for key in sorted(register["SIGNED_CHECKLIST_REVISIONS"])
    }, sort_keys=True))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
