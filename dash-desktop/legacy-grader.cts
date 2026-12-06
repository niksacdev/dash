import {join} from "node:path";

// Desktop profiles may retain graders pinned to the original Python evaluator.
process.env.DASH_OPIK_VENV ??= join(__dirname, "..", ".opik-venv");
