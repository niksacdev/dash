# Resume a saved evaluation setup

An operator preparing an incoming-inspection run needs to check another part of the workbench before both candidates and graders are ready. Leaving an edited Quick compare or Dataset run offers **Save and leave**, **Discard changes** and **Stay here**. A **Drafts** destination under Workbench lists the mode, snapshot or objective, preparation stage and last save. Saving a setup creates no experiment or model call.

- Save during objective entry, after prompt generation, or after choosing components. Reopen the original snapshot, editable business text, approved or prepared prompt, model IDs, grader mappings and weights. Approved prompts and trusted generated drafts stay with their existing main-process owner. Saving does not approve a prompt.
- Run-bound grader catalogue navigation is part of the same draft. Opening a standalone workspace page is a departure. A clean page and navigation to a successfully started run require no prompt.
- Pin each saved setup independently. Discard closes the working copy and releases its saved-stage pointer. Sidebar entry and browser Back start fresh, including after reload. A previous explicit save remains available under Drafts. A late save or preparation reply must leave the next working copy untouched. Failure to save keeps the form and destination available.
- Exclude held-out Quick reference answers and session credentials from storage. Explain the required re-entry when saving and resuming. Model discovery and score readiness still run before GO.
- Check both run types through saved and cancelled navigation, reload, the catalogue round trip and approval after main-process restart. The restart test saves both modes, exits Electron, opens the same synthetic profile in a new process, and approves the previously reviewed prompt.

## Revisit a step or start another run

A Manufacturing reviewer has a prompt and two candidate models ready. They can open Business outcome from either Review prompt or evaluation setup and revisit Review prompt from setup. Returning to setup keeps their exact prompt version, selected models, graders, weights and unsaved case evidence. Moving among reached steps calls no model and saves no new version. A revision is explicit. Future steps stay unavailable until their prerequisites exist.

Opening New run offers Quick compare and Dataset run anywhere in the workbench. Choosing either starts a fresh setup, including when already on that route. An edited setup offers Save, Discard and Stay first. Opening and dismissing the menu does not change the current draft. Previously saved drafts remain independently resumable. Dataset runs that use row instructions continue to open on their native setup.

The product critic flagged accidental loss of the lineup when treating a step click as a revision. The technical critic identified same-route guards and restored setup receipts as independent failure modes. Exercise these through the running renderer.

Product review required isolation for two drafts based on one prompt or snapshot. Technical review identified the expiring main-process draft and suggestion caches. Capture the trusted generated prompt on explicit Save, keep metric selections editable, and validate the resumed inputs before approval.
