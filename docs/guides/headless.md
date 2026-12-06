# Use the workspace service from Node

For installation, CI exit codes and a worked evaluation, follow the [operator guide](../reader/src/ci.md).

The [workspace service](../../dash-desktop/lib/workspace-service.cts) opens a local profile and exposes the same typed operations as the desktop. A TypeScript caller in the DASH source tree can use the following pattern. Build the application with `npm run build` in `dash-desktop`. Node can then load `dist/lib/workspace-service.cjs`.

```ts
import {openWorkspace} from "../lib/workspace-service.cjs";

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

Supply a profile directory, snapshot ID and parsed launch request to this example. The public operation list, argument tuples, reply types, host capabilities and progress callback are defined in the [workspace contract](../../dash-desktop/lib/workspace-contract.cts). Use `invoke` for typed arguments and `dispatch` for serialized requests. Both routes validate input and use the same handlers. Planning progress reaches the optional `onPlanningStage` callback.

The service can preview a bounded JSONL document supplied as `workspace.invoke("import", pack, {name, text})`. Commit the returned token with reviewed metadata using `commitImport`. The commissioning demo uses this path for its bundled public dataset. A host can also supply a file picker, export destination, visual decoder or other native capabilities. The desktop authenticates the requesting window before dispatch. A transport accepting requests from another user or process needs its own authorization for workspace access, private data and inference. Application-monitoring counters describe the current process. The profile owns its saved evidence, review queues and settings.
