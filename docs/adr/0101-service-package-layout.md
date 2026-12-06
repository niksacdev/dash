# 0101. Give the evaluation service its own package

**Status** Accepted

The desktop and headless clients adopted the standalone service in [PR #123](https://github.com/niksacdev/dash/pull/123).

## Operator objective

An evaluation engineer installs the service in a Node CI job, runs an approved evaluation and reads the resulting grades without opening a desktop window. A desktop operator running the same setup receives the same candidate inputs, grades and trace. There must be one implementation to fix when either channel finds a scoring or recovery defect.

## Source ownership

Make the repository a TypeScript workspace. The `@dash/service` package owns the application contract, run lifecycle, grading, provider integrations, platform agents and resources needed to execute them. Both the desktop and CLI call its public entry point. The desktop owns rendering, native dialogs, sandboxed preload, sender authorization and other operating-system presentation actions. Keep its existing launch directory for installed workbenches and contributor scripts. The service can use host capabilities explicitly supplied by a caller.

The service owns the shared request and response types. The renderer can extend these with its own UI state. Keep Electron types and ambient window globals out of the published service declarations. Export deliberate package entry points. Package the compiler output, type declarations, bootstrap catalogue, worker entries and required resources from their reviewable sources. Keep generated JavaScript and tarballs out of Git.

Use npm workspaces and TypeScript's existing compiler before introducing another build framework. One workspace install can serve the desktop and service. An isolated consumer installation must also work with only the package's declared runtime dependencies. Leave independently deployed external agent examples with their own release manifests.

## Migration and acceptance

The shared contract is reviewed separately from its physical move. Retain file history across moves, update links and build inputs at the same time, and preserve the original source of each bootstrap record. Keep source relocation separate from feature changes to scoring, storage, submission and scheduling. A later HTTP or MCP transport can depend on the service under its own authentication and authorization policy.

A clean package consumer must typecheck a TypeScript call, launch the documented offline case, wait for completion, read its saved verdict and reopen the profile without a desktop installation. Verify the desktop’s existing launcher, native smoke suite, headless command, worker assets, case data and published guide from clean installs. Check that the service dependency tree excludes Electron and the desktop UI. Compare bootstrap content, selected versions, dispatched inputs and results across the move.

The product review found that ten renderer declarations supplied the apparent service contract and that a core device type came from Electron. It also found that the packaged grader bridge, LM Studio worker, GDPval source cache and visual fixture require paths relative to compiled modules. These are explicit packaging tests. The [shared service contract](0100-workspace-service.md) remains the normal application entry point. This decision also extends [the TypeScript runtime decision](0003-typescript-runtime.md).

We replayed the same earnings snapshot through each layout in a disposable profile. Both saved identical answers, scores, candidate configurations and snapshot hashes. Both reopened each other’s single-case pass and eight-case result with seven passes and one failure. A clean tarball installation also exercised a strict NodeNext consumer and the CLI without Electron.
