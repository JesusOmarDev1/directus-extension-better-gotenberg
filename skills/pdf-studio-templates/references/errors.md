# Authoring error codes

Syntax errors report line and column. Messages depend on the requester's locale; rely on the code.

| Code | Likely cause | Fix |
| --- | --- | --- |
| `PDF_STUDIO_TEMPLATE_INVALID` | Bad marker or block, marker in an attribute, empty `html`, forbidden element, unparsable CSS, `@page` in the theme, bad `pdf_language` or `pdf_timezone`, unknown helper or bad helper argument, a dotted path over 20 names, or a fixed `pdf_password` that cannot be decrypted | Fix the named field at the line and column; for the password, the user types it again in Studio |
| `PDF_STUDIO_FIELD_UNAVAILABLE` | Missing or unreadable field, `null` parent, loop over a non-list, printing a list or object, a value a format helper cannot read, over 10,000,000 printed characters, over 5,000,000 rows read by totals and `where`, over 100,000 nested loop rows | Check the name and permissions; guard with `{{#if}}`; print less or read shorter lists |
| `PDF_STUDIO_THEME_UNAVAILABLE` | No theme, or unreadable theme | Select a readable theme |
| `PDF_STUDIO_REMOTE_RESOURCE` | URL in an attribute or stylesheet | Remove it or embed a `data:` image |
| `PDF_STUDIO_ASSET_INVALID` | `{{image}}` file unreadable, missing, not a raster image, not resizable or too large; or a bad `data:` URI or type (SVG included) | Grant read on `directus_files`, pick another file or print it smaller; use base64 PNG, JPEG, GIF, WEBP or AVIF |
| `PDF_STUDIO_ASSET_MISSING` | Relative file name such as `logo.png` | Use `{{logo}}` or a `data:` image |
| `PDF_STUDIO_INVALID_CONFIGURATION` | No readable template assigned to the collection, unusable logo, or missing settings | Administrator assigns the template or grants read; fix the logo |
| `PDF_STUDIO_RECORD_UNREADABLE` | Record or password field not readable or not existing | Grant read; check the id and `pdf_password_field` |
| `PDF_STUDIO_PASSWORD_EMPTY` | The record's password field is empty | Fill it, or clear `pdf_password_field` |
| `PDF_STUDIO_REQUEST_INVALID` | Merge of records with per-record passwords, or a `template` query differing from the assignment | Download as ZIP; drop the query |
| `PDF_STUDIO_FONT_CONFLICT` | Two installed font files share a name | Server operator renames one |
| `PDF_STUDIO_ENGINE_BUSY` | Gotenberg or the server's conversion queue is full or unavailable, or the engine's own time limit was exceeded | Choose **Retry**; if it repeats, select fewer records or lighten the document, and have the operator check Gotenberg |
| `PDF_STUDIO_ENGINE_TIMEOUT` | Conversion exceeded the configured timeout | Lighten the document or select fewer records; administrator raises the timeout |
| `PDF_STUDIO_ENGINE_FAILED` | Gotenberg unreachable, rejected the document, or returned a PDF over 64 MiB | Administrator checks the Gotenberg URL and logs; reduce images and length |
| `PDF_STUDIO_BATCH_TOO_LARGE` | Too many records, or the resulting PDFs are too large | Select fewer records |

Examples of refused markup:

```html body rejected=PDF_STUDIO_REMOTE_RESOURCE
<img alt="" src="https://example.com/logo.png">
```

```html body rejected=PDF_STUDIO_ASSET_MISSING
<img alt="" src="logo.png">
```

```html body rejected=PDF_STUDIO_TEMPLATE_INVALID
<svg></svg>
```

```css theme rejected=PDF_STUDIO_TEMPLATE_INVALID
@page { margin: 0; }
```
