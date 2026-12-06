# Use the workspace service from Node

For installation, CI exit codes and a worked evaluation, follow the [operator guide](../reader/src/ci.md).

The [workspace service](../../packages/service/lib/workspace-service.cts) opens a local profile and exposes the same typed operations as the desktop. Install workspace dependencies with `npm ci` at the repository root and build it with `npm run build --workspace @dash/service`. The package entry point is `@dash/service`. A Node caller imports the same entry point that serves the desktop.

```ts
import {openWorkspace} from "@dash/service";

const workspace = openWorkspace({profileDirectory, backgroundProcessing: false});
try {
  const snapshot = await workspace.invoke("dataset", datasetId);
  const id = await workspace.dispatch("start", [requestFromJson]);
  await workspace.waitForRun(id);
  const report = await workspace.invoke("detail", id);
  // Compare the saved case outcomes with the intended decision for this snapshot.
} finally {
  await workspace.close();
}
```

Supply a profile directory, snapshot ID and parsed launch request to this example. The public operation list, argument tuples, reply types, host capabilities and progress callback are defined in the [workspace contract](../../packages/service/lib/workspace-contract.cts). Use `invoke` for typed arguments and `dispatch` for serialized requests. Both routes validate input and use the same handlers. Planning progress reaches the optional `onPlanningStage` callback.

The service can preview a bounded JSONL document supplied as `workspace.invoke("import", pack, {name, text})`. Commit the returned token with reviewed metadata using `commitImport`. The commissioning demo uses this path for its bundled public dataset. A host can also supply a file picker, export destination, visual decoder or other native capabilities. The desktop authenticates the requesting window before dispatch. A transport accepting requests from another user or process needs its own authorization for workspace access, private data and inference. Application-monitoring counters describe the current process. The profile owns its saved evidence, review queues and settings.
