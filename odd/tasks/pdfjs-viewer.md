# PDF.js item viewer
Branch: feat/pdfjs-viewer. Replace the Studio item HTML frame only; preserve the HTML endpoint.
Delivery: local changes only per repository policy.

## Specs
- S1 “Vamos a buscar otras opciones que utilicen javascript en lugar de Vue como por ejemplo PDF.js para resolver el problema que mencionas de multipagina” — PDF.js Core, one active page, local worker without CDN or policy changes, selectable text, re-render on zoom.
- S2 “Vamos con tu recomendacion, implementalo ya, utiliza subagentes para hacerlo rapido y eficiente” — Directus toolbar with individual page navigation, zoom, page and width fit, 90-degree rotation, download and open the same generated PDF. Keep localized controls.
- S3 “A partir de 320px se sigue cortando la vista previa” — verify mobile paint, pan, refit, multipage behavior and close/reopen resource lifetime with Docker and Playwright.

## Tasks
- T1 [done] S1 — PDF.js renderer and worker packaging; worker; commit: not requested.
- T2 [done] S2 — Studio integration, localization and docs; worker; commit: not requested.
- T3 [done] S3 — Browser regression coverage and integrated checks; worker + parent; commit: not requested.

## Log
L1 “Vamos con tu recomendacion, implementalo ya, utiliza subagentes para hacerlo rapido y eficiente”
L2 “Continua”
L3 T1: eight renderer tests passed, including worker packaging, DPR bounds, rotation and disposal. Type check passed. Integrated build and browser checks follow.
L4 T2: integrated SDK build, extension validation, typecheck and 382/382 tests passed. Browser verification remains in T3.
L5 T3: all four new browser tests failed on the old iframe. After integration, corrected pixel sampling and Blob inspection, then fixed a 15px desktop width-fit overflow by measuring client width. Docker Playwright 8/8, Node 382/382, SDK build/validate and type check passed. Independent Brave mobile emulation passed 93 checks before the last desktop width-fit correction. No physical device run.
