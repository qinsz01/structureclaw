# Frontend source

The original frontend was exported from StructureClaw commit
`26fb914811d0906880ee71a79307345ea37ea4bd` (branch `verify/freeze-20261111`),
original path `frontend/`. No dependencies or generated builds were copied.
The original contributors' authorship and MIT license remain applicable.

## Restored console

Copied verbatim in this task:

- `src/components/ui/dialog-shell.tsx`: dialog appearance, focus management,
  Escape, overlay dismissal and suspension for a fullscreen viewer.

Copied with wiring or removal of unsupported branches:

- `components/chat/ai-console.tsx` and `console/`: retain the original history
  widths, collapse/mobile navigation, centered welcome, quick prompts, composer,
  scrolling transcript, bubble styles and output dialog/tab appearance. Components
  consume v2 conversations and progress directly. `idle-welcome.tsx` only changes
  the state field name for errors. No old message/archive format is constructed.
- `components/chat/tool-call-card.tsx`: original compact status/detail appearance;
  reads actual v2 tool events, arguments and output. Skill badges and synthetic
  timing are omitted because the kernel does not supply them.
- `components/settings/workspace-settings-dialog.tsx`: original dialog/tab
  styles, reduced to Model, Appearance and Data. The model field cards retain
  their original styles and write directly to `/api/settings`.
- `components/settings/appearance-settings-panel.tsx`: original component, with
  only its preference-helper import changed. Theme, language and history
  collapse use the original preference keys; the default theme is dark.
- `lib/locale-preference.ts`, `lib/layout-preference.ts`, `lib/i18n/`: retain the
  original cookie-before-localStorage locale selection and English default;
  copy only the old UI strings used by the retained features. New strings explain
  write-only keys, next-turn application and real kernel output.
- `app/page.tsx`, `app/layout.tsx`, `app/providers.tsx`: restore the original
  full-height console shell and theme behavior without the old application store.

Retained unchanged from the preceding v2 frontend: `visualization/**` (including
its existing v2 model/result wiring), visualization translations/tests,
`chat/markdown-body.tsx`, design tokens, fonts, logo and button. The v2 result
reader now lives in `console/analysis-tab.tsx` and uses the active locale.

## Data and settings

The lean `console/use-console-state.ts` uses only `/api/conversations...` and SSE;
reloads reopen the folder-backed server conversation. Browser storage holds only
UI preferences and the last conversation ID. Tool parameters/output, model
versions, runs, query values, input evidence and ledger entries come from the
kernel through the HTTP adapter. Context shows the recorded model/evidence;
Report shows actual assistant answers and queried quantities. Results retain the
existing 3D viewer with real run/case selection. No old result schema adapter is
included.

The web server reads `<web-data>/llm.json` first, otherwise `SCLAW_LLM_CONFIG`
or `llm.local.json`. Saving preserves other fields, atomically writes only the
web file with mode 600 and takes effect from the next turn. Settings responses
allow only model, sanitized base URL, `hasApiKey` and data directory; they never
include a key or partial/masked key. A blank password preserves the current key.
The CLI/benchmark configuration and agent implementation are unchanged.

## Deliberately excluded

Old backend synchronization, browser conversation archives, reviews, task/job
queues, capability/skill selectors, policies, engine/provider/YJK configuration,
database administration, vision-model settings and their translations are not
included. The temporary three-column workspace/CSS and unused separator/toast
dependencies were removed. Seismic/design-check cards and PDF/calculation-book
exports are not restored: the new web API has no corresponding structured
reports or generated document URLs. Raw run results remain inspectable.

Source-size comparison (all text lines under `frontend/src`, including blank
lines, excluding tests, dependencies and generated files): 6,623 before this
restoration; 7,593 after. This is about 61% below the brief's 19,400-line legacy
baseline (the supplied legacy checkout measures 19,624 with this same method).
