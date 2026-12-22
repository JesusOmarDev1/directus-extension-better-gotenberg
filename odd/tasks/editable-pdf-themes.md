# Editable PDF themes
Pilot: Modern and Professional. Preserve existing rows. No staging or commits.
## Specs
S1 “vamos a modificar todos los demas temas para agregar CSS customizable” — “cambie radicalmente el PDF”
S2 “las clases css van en ingles” — “en el campo CSS aparezca todo el CSS completo para que el usuario pueda customizarlo a como se le de la gana.”
S3 “Elimina lo de la versiones V2 y reemplaza las plantillas anteriores” — rows carry the shipped CSS; no v2 rows remain.
## Tasks
T1 [done] S1–S2 — worker: all nine presets: editable presets and seed validation; commit: not requested
T2 [done] S1–S3 — worker + inline: compare the same document through Gotenberg and check editable CSS; commit: not requested
T3 [done] S1–S2 — inline: docs and integration checks; commit: not requested
## Log
L1 Recuerda que las clases css van en ingles y me parece bien agregar estilos automaticos para HTML Comun y la idea de los temas es que en el campo CSS aparezca todo el CSS completo para que el usuario pueda customizarlo a como se le de la gana.
L2 Modern y Professional primero (recomendado)
L3 Baseline: identical Chromium screenshots and 59 drawing operations for both shipped presets with no template styles.
L4 Crear dos copias editables (recomendado)
L5 Six tests failed before the complete CSS and selector changes, 44/44 passed after, 103/103 hook and shared tests passed.
L6 Chromium 4/4. Gotenberg with 19 fonts: 60 lines retained; Professional 2 pages, Modern 4. A trailing total paragraph can stand alone; grouping last row and total in a non-breaking tbody kept them together. Added Professional v2 (10) and Modern v2 (11) through local API. Read back exact CSS, verified original nine rows and assignments unchanged.
L7 Independent comparison confirmed seven other presets unchanged and 14 prior validator cases preserved. 415/415 Node, typecheck, build, extension validation, 23/23 Docker Playwright and diff checks passed. Both local copies retained exact CSS after restart. Native review assessment unavailable due to untracked files.

L8 Elimina lo de la versiones V2 y reemplaza las plantillas anteriores y vamos a modificar todos los demas temas para agregar CSS customizable. Reopened T1 for the seven remaining presets and T2 to replace stored rows.

L9 Nine themes replaced in local Docker with exact shipped CSS. Professional v2 and Modern v2 deleted; Template 1 moved from Modern v2 (11) to Modern (2), preserved 11 themes before, assignments intact.

L10 Verification after replacement: 424 Node tests, typecheck, build and Directus validation passed. 23/23 Docker Playwright passed after case-folding the theme-transformed heading text in the multipage selection assertion (contract change). Host: nine themes byte-equal shipped CSS, zero v2 rows, collection field absent, Template 1 theme 2, assignment 1.
