# Fonts

Drop point for font files you download yourself. The bundle never fetches a font at runtime, and
it does not bundle any: what the converter renders is what the request carries.

## Expected layout

One directory per family, the Fontsource files inside it:

```text
fonts/
├── inter/
│   ├── Inter-Regular.woff2
│   ├── Inter-Regular.woff
│   ├── Inter-Bold.woff2
│   └── Inter-Bold.woff
└── ibm-plex-sans/
    ├── IBMPlexSans-Regular.woff2
    └── IBMPlexSans-Regular.woff
```

- `fonts/<family>/<name>.woff2` and `fonts/<family>/<name>.woff` — the two files Fontsource ships
  for each weight and style. Keep the filenames Fontsource gives them; do not rename or concatenate
  them.
- Nothing under `fonts/` is loaded by the bundle or imported at build time: the directory only
  keeps your downloaded files together with this README. Font binaries are not meant to be
  committed; keep them out of the repository's history.
- Only `.woff2`/`.woff` binary files belong here. No archives, no `@font-face` CSS files, no
  licensed fonts you cannot redistribute.

## Declaring the family in theme CSS

`@font-face` declarations belong in the theme CSS (`pdf_themes.css`), next to the custom
properties a preset sets, so every template that selects the theme inherits the family:

```css
/* pdf_themes.css */
@font-face {
  font-family: "Inter";
  src: url("fonts/inter/Inter-Regular.woff2") format("woff2"),
       url("fonts/inter/Inter-Regular.woff") format("woff");
  font-weight: 400;
  font-style: normal;
  font-display: block;
}

:root {
  --pdf-font-family: "Inter", system-ui, sans-serif;
}
```

The family name in `font-family` is what `--pdf-font-family` and the template CSS refer to;
the `url()` names the file on disk.

**In this cycle that declaration does not survive composition** — the `url()` is refused before
the request is built. The next section has the exact answer the generation returns and the two
workarounds.

## Status in this cycle: a font file cannot reach the document yet

Verified against the composition rules in `src/generate/document.ts`: a document request carries
exactly three parts — `global.css`, `theme.css` and `template.css`. Every `url()` in a
stylesheet is resolved against those three names, so an `@font-face` whose `src` points at a file
under `fonts/` is refused **before** anything is sent to Gotenberg:

```text
PDF_STUDIO_ASSET_MISSING :: The template references the asset "fonts/inter/Inter-Regular.woff2" in url() in theme.css, which this generation does not provide. Only the assets sent with the request are available inside the document.
```

A `data:` URI fails too, with `PDF_STUDIO_ASSET_INVALID`, because only PNG, JPEG, GIF, WEBP and
AVIF payloads are accepted:

```text
PDF_STUDIO_ASSET_INVALID :: The template embeds an image that cannot be used: the type "font/woff2" is not allowed. Send PNG, JPEG, GIF, WEBP or AVIF bytes instead.
```

So, today:

- `fonts/` is where the files you need live, not a container the extension serves.
- A family that exists inside the engine's Chromium renders by name alone; a family that needs an
  `@font-face` does not render in the PDF yet, and the generation fails loudly rather than
  silently falling back.
- Two ways to ship a different family today: use one the Chromium image already carries, or extend
  the document composition so the font file becomes a fourth part sent with the request (a change
  that needs a spec, a test and a log entry — see `CONTRIBUTING.md`).

The preview path is subject to the same rule: it embeds the composed stylesheets and refuses the
same references.

## Why no runtime fetching

The document never carries a URL the engine could fetch. A document that can choose a URL is a
document that can exfiltrate user data or hang on an external host, so a remote reference in a
template or a theme fails the generation (`PDF_STUDIO_REMOTE_RESOURCE`) instead of being loaded.
