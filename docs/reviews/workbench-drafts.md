# Resume a saved evaluation setup

An operator preparing an incoming-inspection run needs to check another part of the workbench before both candidates and graders are ready. Leaving an edited Quick compare or Dataset run offers **Save and leave**, **Discard changes** and **Stay here**. A **Drafts** destination under Workbench lists the mode, snapshot or objective, preparation stage and last save. Saving a setup creates no experiment or model call.

- Save during objective entry, after prompt generation, or after choosing components. Reopen the original snapshot, editable business text, approved or prepared prompt, model IDs, grader mappings and weights. Approved prompts and trusted generated drafts stay with their existing main-process owner. Saving does not approve a prompt.
- Run-bound grader catalogue navigation is part of the same draft. Opening a standalone workspace page is a departure. A clean page and navigation to a successfully started run require no prompt.
- Pin each saved setup independently. Discarding later edits restores the last saved version. Failure to save leaves the form and destination untouched.
- Exclude held-out Quick reference answers and session credentials from storage. Explain the required re-entry when saving and resuming. Model discovery and score readiness still run before GO.
- Check both run types through saved and cancelled navigation, reload, the catalogue round trip and approval after main-process restart. The restart test saves both modes, exits Electron, opens the same synthetic profile in a new process, and approves the previously reviewed prompt.

Product review required isolation for two drafts based on one prompt or snapshot. Technical review identified the expiring main-process draft and suggestion caches. Capture the trusted generated prompt on explicit Save, keep metric selections editable, and validate the resumed inputs before approval.
