# PDF settings defaults and Advanced sidebar

Two work units: initialize the singleton on installation and simplify the existing Advanced controls. Publication to the feature branch was explicitly requested after verification.

## Specs

- **S1 — Installation defaults.** “Recuerda que debe de haber valores por defecto al momento de instalar la extension en la coleccion "pdf_settings" aqui te dejo adjunto lo que deberia estar por defecto una vez que el usuario instala la extension.” Images 1–2 show `gotenberg_url: http://gotenberg:3000`, an empty filename prefix, `batch_size: 10`, `timeout_seconds: 30`, `color_mode: color`, `optimize: true`, and `optimize_passes: {"object_streams":true,"dedup":true,"recompress_images":false,"compress_streams":true,"subset_fonts":false}`. Seed the singleton on installation only when no row exists, without replacing any saved row or its values on later boots. The operator can still set a different Gotenberg URL.
- **S2 — Advanced layout.** “Me gustaria mejorar el layout del sidebar derecho de "Configuracion PDF" en "Avanzado" para que no aparezcan puros checkbox, acepto recomendaciones”. Approved recommendation: “**Modo de color:** selector de dos opciones, **Color** y **Escala de grises**.” “**Optimizar PDF:** un solo interruptor.” “**Pasadas de optimización:** sección plegable con un resumen, por ejemplo **3 de 5 activas**. Al abrirla, se pueden ajustar individualmente.” “**Guardar:** habilitado solo cuando haya cambios.” Keep the existing settings, localization, permissions, and save behavior apart from those changes.

## Tasks

- **T1 · S1** — verified on fresh Directus and after restart · bounded worker (context backstop) · `3362a4f`. Risk: item 3 (shared initialization seed path also provisions themes).
- **T2 · S2** — focused Studio E2E verified · bounded worker (context backstop) · `225c1e8`.
- **T3 · S1–S2** — verified, 29/29 E2E after synchronizing collection-form reload assertions · evidence below.
- **T4 · S1–S2** — native review approved and acknowledged (`review-956f693c14181966`) · evidence below.

## Log

### L1 — Original request

> [Image #1] [Image #2] Recuerda que debe de haber valores por defecto al momento de instalar la extension en la coleccion "pdf_settings" aqui te dejo adjunto lo que deberia estar por defecto una vez que el usuario instala la extension.
>
> [Image #3] Me gustaria mejorar el layout del sidebar derecho de "Configuracion PDF" en "Avanzado" para que no aparezcan puros checkbox, acepto recomendaciones

### L2 — Authorization

> Dale hazlo

### L3 — T1 implementation evidence

- Focused RED: 53 passed, 6 failed (no settings seed and theme-only seed summary). Focused GREEN: 59 passed. Full Node suite: 492 passed. Type check and diff check passed.
- Independent verifier: 76 focused hook tests, 37 generator fallback tests, and 17/17 targeted probes passed on the candidate; baseline passed 8/17. A fresh Directus API check remains pending.

### L4 — T2 implementation evidence

- Focused RED reproduced the missing pass summary and missing segmented color controls. GREEN: 25 layout tests and 495 full Node tests passed; type check, E2E syntax and diff check passed. Real Studio verification follows in L5.

### L5 — Directus and browser evidence

- The final localized sidebar label is Grayscale / Escala de grises; focused RED reproduced the old label. Candidate checks passed: 495 Node tests, types, build, manifest, and diff check.
- An isolated Docker Compose installation on Directus 12.2.0 returned all seven defaults and five exact optimization pass values from the API. Editing `batch_size` to 11 and restarting preserved the same singleton and custom value; the probe restored 10 afterward.
- The new Advanced panel E2E passed. The first full E2E run returned 28 passed, 1 failed: the pre-existing collection toggle reload test observed `false` immediately after reload although its API assertion already confirmed the saved `true`. The rerun used the existing saved-name hydration wait before both exact reload assertions: 29 passed, 0 failed, 0 skipped. Final diff check passed.

### L6 — Native review

- Authorized managed sync resolved `managed_assets_outdated`. The ordinary facade assessment still required an explicit untracked declaration; the provider inspect with untracked tracking excluded offered a fresh START. Native review closed with approval acknowledged for `review-956f693c14181966`.
- Non-blocking advisory R3-001 (`src/shared/schema/definition.ts:1683`): simultaneous Directus startups against the same empty settings collection could race in the shared seed path. The documented single Directus service path and restart preservation were verified; clustered cold-start behavior was not changed or tested.

### L7 — GitHub delivery authorization and slices

> Sube los cambios a github

- Feature branch: `feat/pdf-settings-defaults-sidebar`; `main` unchanged. Scope: publish the branch, no pull request or merge.
- `3362a4f` groups installation seeding, preservation tests and operator documentation (314 diff lines).
- `225c1e8` groups the Advanced sidebar with its Node and browser checks (480 diff lines). The controls and their test coverage stay together even though this exceeds the approximately 400-line target.
