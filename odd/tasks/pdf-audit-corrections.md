# PDF audit corrections
Branch: `feat/pdf-studio-bundle` · Base: `7922b18` · Local implementation only; no publication.

## Specs

- **S1 — PDF merge.** “Usar `/forms/pdf/pipe` con `stages=[{"op":"merge"}]`, como pide el plan, o la [ruta dedicada `/forms/pdf/merge`](https://gotenberg.dev/docs/pdf/merge). Conservar los nombres `0001.pdf`, `0002.pdf`: Gotenberg ordena por nombre. Verificar el **contenido y orden de las páginas**, no solo que la respuesta empiece con `%PDF-`.” Use the pipeline route requested by the foundation.
- **S2 — Theme integrity.** “Bloquear el borrado en la capa de datos y rechazar la generación sin tema. Probar por la API que el borrado falla **y que la plantilla conserva la referencia**. Contemplar las instalaciones existentes, no solo las nuevas.” Incomplete templates remain editable. Theme deletion when unreferenced remains subject to Directus permissions.
- **S3 — Print contract.** “Enviar la opción, cargar los estilos en orden **global → tema → plantilla**, y medir un PDF con tamaño personalizado y los márgenes por defecto de 15 mm.” Foundation defaults: “**Letter, portrait, 15 mm on all sides**.” Do not rewrite saved CSS. `@page` belongs to template CSS. This slice does not add the unrelated utility and font catalog.
- **S4 — Supported hosts.** “Después validá el mismo paquete en `12.2.0` y `12.6.1` antes de preparar la publicación.” Validate each supported fixture independently; do not publish.

## Tasks

- **T1 · S1, S3** — worker · Gotenberg 9 merge and print contract; regression tests and configuration/usage docs · pending commit. Risk: item 3 (shared conversion/preview contracts).
- **T2 · S2** — worker · required theme and reference protection on existing and new databases; regression tests and permission docs · pending commit. Risk: item 2 (data-path guard) and item 1 (existing relation data must survive).
- **T3 · S1–S4** — independent verifier · run bundle and authorized integration checks on the documented fixtures · pending evidence.

## Log

### L1 — Original request (verbatim)

> Implementa los cambios

### L2 — Scope reference

The approved follow-up is the three corrections recommended at the end of the preceding audit and their Directus host validation. The separate production deployment, Marketplace publication, asset syntax, load testing and other audit advisories are not implemented in this slice.
