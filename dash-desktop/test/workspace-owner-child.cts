import {acquireWorkspaceOwnership} from "../lib/workspace-ownership.cjs";

const owner = acquireWorkspaceOwnership(process.argv[2]);
process.once("disconnect", () => owner.close());
process.send?.("owned");
