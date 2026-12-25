# Authoring error codes

Syntax errors report line and column. Messages depend on the requester's locale; rely on the code.

| Code | Likely cause | Fix |
| --- | --- | --- |
| `PDF_STUDIO_TEMPLATE_INVALID` | Bad marker or block, marker in an attribute, empty `html`, forbidden element, unparsable CSS, `@page` in the theme, bad `pdf_language` or `pdf_timezone`, unknown helper or bad helper argument | Fix the named field at the line and column |
| `PDF_STUDIO_FIELD_UNAVAILABLE` | Missing or unreadable field, `null` parent, loop over a non-list, printing a list or object, a value a format helper cannot read | Check the name and permissions; guard with `{{#if}}` |
| `PDF_STUDIO_THEME_UNAVAILABLE` | No theme, or unreadable theme | Select a readable theme |
| `PDF_STUDIO_REMOTE_RESOURCE` | URL in an attribute or stylesheet | Remove it or embed a `data:` image |
| `PDF_STUDIO_ASSET_INVALID` | `{{image}}` file unreadable, missing, not a raster image or too large | Grant read on `directus_files`, pick another file or print it smaller |
| `PDF_STUDIO_ASSET_MISSING` | Relative file name such as `logo.png` | Use `{{logo}}` or a `data:` image |
| `PDF_STUDIO_ASSET_INVALID` | Bad `data:` URI or type (SVG included) | Base64 PNG, JPEG, GIF, WEBP or AVIF |
| `PDF_STUDIO_INVALID_CONFIGURATION` | No readable template assigned to the collection, unusable logo, or missing settings | Administrator assigns the template or grants read; fix the logo |
| `PDF_STUDIO_RECORD_UNREADABLE` | Record or password field not readable or not existing | Grant read; check the id and `pdf_password_field` |
| `PDF_STUDIO_PASSWORD_EMPTY` | The record's password field is empty | Fill it, or clear `pdf_password_field` |
| `PDF_STUDIO_REQUEST_INVALID` | Merge of password-protected records, or a `template` query differing from the assignment | Download as ZIP; drop the query |
| `PDF_STUDIO_FONT_CONFLICT` | Two installed font files share a name | Server operator renames one |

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
