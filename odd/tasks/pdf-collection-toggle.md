# PDF Studio collection toggle
Studio only. No staging or commits. Preserve existing assignments and API behavior.

## Specs
S1 “En las acciones del PDF deberia poder editarse el valor raw, copiarlo y pegarlo como otros campos” — native label and menu for pdf_studio_template; localized presentation-divider pdf_studio_divider with picture_as_pdf above both fields.
S2 “un campo nuevo para activar o desactivar las acciones de PDF Studio” “por defecto deberia estar desactivado ya el administrador se encargara de activarlo manualmente por coleccion” — directus_collections.pdf_studio_enabled boolean false. Use native Save. Disable selector while off without clearing template.
S3 “toda accion que sea generar, combinar o descargar por separado o en lotes estara desactivado en la UI” “Solo en la UI de Directus” — disable preview, download, merge, ZIP with localized explanation unless enabled and assigned. Keep API unchanged.

## Tasks
T1 S1-S2 native settings and initialization | worker | verified locally, uncommitted
T2 S3 record and sidebar controls | worker | verified locally, uncommitted
T3 S1-S3 Docker Playwright regression and verification | worker + parent | verified locally, uncommitted

## Log
L1 En las acciones del PDF deberia poder editarse el valor raw, copiarlo y pegarlo como otros campos, busca con el MCP de Directus Docs como agregar este campo y como deberia realizarse, ademas de esto deberia haber un campo nuevo para activar o desactivar las acciones de PDF Studio ya que algunas colecciones realmente no lo necesitan en su mayoria y por defecto deberia estar desactivado ya el administrador se encargara de activarlo manualmente por coleccion y si te preguntas por ejemplo que sucede si esta desactivado, bueno simple, toda accion que sea generar, combinar o descargar por separado o en lotes estara desactivado en la UI. Para esto necesito que me des recomendaciones y me ayudes a planearlo mejor buscando en la documentacion oficial de Directus.
L2 Bueno ya que tenemos la planificacion ahora pasaremos a la implementacion, dale inicia
L3 Solo en la UI de Directus
L4 T1: 86/86 schema and selector checks; T2: 85/85 Studio checks. T3 Docker pending. Baseline: pdf_audit_records template 1, template sort 1.
L5 Docker Directus 12.2.0: preserved template 1 and default false; native raw edit/copy/paste, Guardar and reload, disabled controls and unchanged API verified. 446/446 Node, TypeScript, bundle build and validation passed; Playwright 28/28 on the updated host. Independent verifier could not bind a toggle-only pre-change baseline; native assessment blocked on untracked paths. No staged changes or commits.
