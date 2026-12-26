# The PDF Studio MCP server

A PDF Studio instance can offer its own MCP server at `/pdf-studio/mcp`, off until an administrator turns it on. When its tools are connected, prefer them to guessing: they answer with the connected user's permissions and save nothing.

| Order | Tool | Use it for |
| --- | --- | --- |
| 1 | `template_guide` | These guides, by topic. |
| 2 | `describe_collection` | The fields that exist and you can read, as markers ready to copy. `list_templates` gives the theme ids. |
| 3 | `validate_template` | Check the body and CSS until it answers OK. It checks one record: a branch or loop that record does not run is not checked. |
| 4 | `preview_template` | Look at the real PDF, one page per call (`page`), up to the page count it answers. Try the longest record and one with empty values with `id`. |
| 5 | you | Show the result and wait for an explicit OK. |
| 6 | Directus MCP server | Save the record. PDF Studio's server cannot. |

A draft is only `body`, `css`, `theme` and `language`: `header_html`, `footer_html`, `logo`, watermark, password and time zone are not previewed. Check those on the saved template's PDF.

Without this server, follow the skill's execution steps as written.
