---
name: pdf-studio-templates
description: "Trigger: PDF Studio template, PDF template, pdf_templates, invoice or report to PDF in Directus, plantilla PDF, plantilla de PDF Studio, crear plantilla, factura o reporte en PDF. Author Directus PDF Studio templates from verified collection fields."
license: MIT
metadata:
  version: "1.0"
---

## Activation Contract

Use when someone wants a PDF Studio template (the Directus 12 extension) created, changed or debugged.

Do not use for developing the extension itself, for Directus Flows or Liquid templates, or for other PDF tools.

## Hard Rules

- Use only fields you verified in the schema or the user stated. Never invent a field.
- Read [syntax](references/syntax.md) before writing markup. It is not Handlebars, Mustache or Liquid: only the format helpers `money`, `number`, `percent`, `date` and `datetime`; `label` and `badge` for choice fields; arithmetic in parentheses and the totals `sum`, `avg`, `min`, `max`, `count`; loop `where(…)` and `sort(…)`; no other helpers or filters.
- Write body markup only: no `<!DOCTYPE>`, `<html>`, `<head>` or `<body>`.
- A Directus Translations field: `{{ $translations.name }}` prints the active language (`?lang=`, else `pdf_language`); `{{#each $translations}}` prints all. Fixed template text is not translated; see [fixed labels per language](references/syntax.md#fixed-labels-per-language).
- Never put a marker inside an HTML attribute, or in the template CSS or theme CSS fields.
- No remote resources, scripts or SVG. Record and fixed Files images only through `{{image}}`.
- Guard every nullable relation or JSON parent with `{{#if}}`.
- Always set a theme.
- A `@page` margin box does not inherit the theme's font: set `font-family` and `font-size` inside it.
- No logo or company details given: ask. Never invent a company.
- Write to Directus only after an explicit OK. Write only `pdf_templates`. Never write `pdf_settings`, delete anything, or create or alter collections or fields.
- Never ask for or print tokens or passwords.
- Never claim a template works unless it was previewed.

## Decision Gates

| Situation | Action |
| --- | --- |
| Directus MCP available | Read the schema with `schema` ([argument shapes and gaps](references/print-css.md#directus-mcp)) |
| No MCP | Ask for the collection name, each field's name and type, each relation and its kind, and the related collection's fields |
| Date, currency, percent or number formatting | Use a format helper; set `pdf_language` and, for timestamps, `pdf_timezone` |
| Needed value has no field (such as a total) | Say so; offer a field the user creates |
| Many-to-many, deeper relation, list inside a list | Supported: verify each hop and the junction's relation field. Loops nest one level; many-to-any targets are not supported |
| Updating a template | Read it first and name it (id and name) in the confirmation |

## PDF Studio MCP

If the tools `template_guide`, `describe_collection`, `validate_template` and `preview_template` are connected, prefer them for the guide, the fields, the checks and the preview, then save through the Directus MCP server after the explicit OK: see [PDF Studio MCP](references/mcp-server.md). They are optional; the steps below work without them.

## Execution Steps

1. Discover fields of the target collection, including related collections. MCP runs with the connected user's permissions, which may exceed those of whoever generates the PDF: that person needs read access to every field used.
2. Agree on layout: sections, header/footer, page size, theme.
3. Write the template from verified fields only, mapping types as in [syntax](references/syntax.md#field-types). Page setup and styling: [print CSS](references/print-css.md). To preview with a particular record, find its id with the Directus MCP server's `items` tool, or use one the user gives; without `id` the first readable record is used.
4. Show the output (below). To save through MCP, state the exact record and values and wait for OK; then use `items` with `collection: "pdf_templates"`: `action: "read"` first, then `"create"` with `data`, or `"update"` with `keys` and `data`. Get the theme id from `pdf_themes`, skipping rows with `archived` true.
5. Tell the user an administrator enables and assigns it: Settings → Data Model → collection → Collection Configuration → Enable PDF Studio, and PDF Template. Do not edit system collections.
6. Verify, only after the administrator has assigned it. With a token you already hold, fetch `GET /pdf-studio/document/:collection/:id` (`Authorization: Bearer <token>`, `?lang=es-MX` for another language; needs Gotenberg); otherwise the user previews or downloads it in Studio. `GET /pdf-studio/preview/:collection/:id` gives HTML without Gotenberg. LOOK at every page of the PDF (open or rasterize it): page numbers, watermark, header overlap, page breaks, image sizes and fonts are not visible in the HTML. Try a record with empty values and empty lists, and each language. On failure, use the returned code with [errors](references/errors.md).

## Output Contract

Return:

- Each `pdf_templates` value in its own block: `name`, `html`, `css`, `header_html`, `footer_html`, `pdf_watermark`, `pdf_password_field`, `theme`, `logo`, `pdf_timezone`, `pdf_tagged`, `pdf_bookmarks`, `pdf_language` (say which stay empty).
- Fields used, with type and source (schema or user), for the permission grant.
- Whether it was saved, and whether it was previewed.

Checklist before delivering:

- [ ] Every marker names a verified field
- [ ] Nullable parents guarded; loops only over lists, nested at most one level
- [ ] No marker in attributes or CSS fields; no remote reference
- [ ] `@page` only in template CSS; theme selected

## References

- [Template syntax](references/syntax.md)
- [PDF Studio MCP server](references/mcp-server.md)
- [Print CSS, template fields and layout](references/print-css.md)
- [Error codes](references/errors.md)
- [Complete example: invoice](references/invoice-example.md)
