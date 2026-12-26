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
- A Directus Translations field: `{{ $translations.name }}` prints the active language (`?lang=`, else `pdf_language`); `{{#each $translations}}` prints all. Fixed template text is not translated.
- Never put a marker inside an HTML attribute, or in the template CSS or theme CSS fields.
- No remote resources, scripts or SVG. Record and fixed Files images only through `{{image}}`.
- Guard every nullable relation or JSON parent with `{{#if}}`.
- Always set a theme.
- Write to Directus only after an explicit OK. Write only `pdf_templates`. Never write `pdf_settings`, delete anything, or create or alter collections or fields.
- Never ask for or print tokens or passwords.
- Never claim a template works unless it was previewed.

## Decision Gates

| Situation | Action |
| --- | --- |
| Directus MCP available | Read the schema with `schema` (default tools include `schema` and `items`; with `?tool_mode=registry` only `search`, `execute`, `schema`, and `items` runs through `search` then `execute`) |
| No MCP | Ask for the collection name, each field's name and type, each relation and its kind, and the related collection's fields |
| Date, currency, percent or number formatting | Use a format helper; set `pdf_language` and, for timestamps, `pdf_timezone` |
| Needed value has no field (such as a total) | Say so; offer a field the user creates |
| Many-to-many, deeper relation, list inside a list | Supported: verify each hop and the junction's relation field. Loops nest one level; many-to-any targets are not supported |
| Updating a template | Read it first and name it (id and name) in the confirmation |

## Execution Steps

1. Discover fields of the target collection, including related collections. MCP runs with the connected user's permissions, which may exceed those of whoever generates the PDF: that person needs read access to every field used.
2. Agree on layout: sections, header/footer, page size, theme.
3. Write the template from verified fields only, mapping types as in [syntax](references/syntax.md#field-types). Page setup and styling: [print CSS](references/print-css.md).
4. Show the output (below). To save through MCP, state the exact record and values and wait for OK; then use `items` with `collection: "pdf_templates"`: `action: "read"` first, then `"create"` with `data`, or `"update"` with `keys` and `data`. Get the theme id from `pdf_themes`.
5. Tell the user an administrator enables and assigns it: Settings → Data Model → collection → Collection Configuration → Enable PDF Studio, and PDF Template. Do not edit system collections.
6. Verify. After assignment, the user opens `GET /pdf-studio/preview/:collection/:id` while signed in (HTML, no Gotenberg), then previews or downloads the PDF in Studio (needs Gotenberg). A template that prints translated fields offers a language selector in the preview dialog and the sidebar. Check the watermark, header overlap, page breaks and fonts in the PDF: the HTML preview does not show them. Try a record with empty values and empty lists. On failure, use the returned code with [errors](references/errors.md).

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
- [Print CSS, template fields and layout](references/print-css.md)
- [Error codes](references/errors.md)
- [Complete example: invoice](references/invoice-example.md)
