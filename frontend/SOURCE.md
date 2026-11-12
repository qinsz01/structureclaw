# Frontend source

The frontend was exported with `git archive` from StructureClaw commit
`26fb914811d0906880ee71a79307345ea37ea4bd` (branch `verify/freeze-20261111`,
derived from `structureclaw/structureclaw`), original path `frontend/`.
No `node_modules` or `.next` files were copied.

The structural viewer, scene, geometry/result adapters, visualization tests,
Markdown renderer, design tokens, fonts and button component are retained.
The conversation UI and API client were replaced for the small v2 HTTP adapter.
The layout, providers and translation dictionary were reduced accordingly.
Database administration, YJK/provider configuration, input and result reviews,
capability catalogs, run policies and task queues were removed along with their
routes, stores, clients, translations and obsolete tests. No old backend code is
included. Analysis-only viewer modes remain conditional on real result data.

The original frontend was written by the StructureClaw contributors. See the
original repository history for authorship. The MIT license and its copyright
notice apply.
