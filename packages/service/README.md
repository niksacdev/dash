# DASH evaluation service

Use this TypeScript package to run an approved model or agent evaluation from Node. The Electron workbench and the `dash-evaluate` CLI use the same workspace, grading and persistence contracts.

From the repository root, build a distributable package.

```sh
npm ci
npm pack --workspace @dash/service
```

Install the resulting tarball in a Node project, then import `openWorkspace` from `@dash/service`. Each active process needs its own profile directory. Close the workspace when the job finishes.

```ts
import { openWorkspace } from "@dash/service";

const workspace = openWorkspace({
  profileDirectory: process.argv[2],
  backgroundProcessing: false,
});

try {
  const state = await workspace.invoke("list");
  console.log(state.runs.length);
} finally {
  await workspace.close();
}
```

The [CI guide](https://niksacdev.github.io/dash/ci.html) includes a complete evaluation and its exit codes. The [DASH repository](https://github.com/niksacdev/dash) contains the desktop host, provider examples and public bootstrap sources.
