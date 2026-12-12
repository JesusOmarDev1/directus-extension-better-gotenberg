# Fonts

Drop point for the font files you download yourself. Every generation scans this directory and
ships what it finds **inside the document request**: the bundle never fetches a font at runtime,
never calls a font CDN and never depends on a family the engine happens to have. What you put
here is what the PDF renders with.

## Expected layout

One directory per family, the files inside it. These are the actual names of the fonts this
repository was developed against:

```text
fonts/
├── inter/
│   └── inter-variable.ttf
├── open-sans/
│   └── open-sans-variable.ttf
├── lato/
│   ├── lato-regular.ttf
│   └── lato-bold.ttf
└── jetbrains-mono/
    └── jetbrains-mono-variable.ttf
```

- `fonts/<family>/<file>` — one directory per family, one level deep. A nested directory is
  ignored.
- Accepted extensions: `.ttf`, `.otf`, `.woff`, `.woff2`. Anything else here (this README, a
  `.gitkeep`, an archive, a `.txt`) is skipped without a warning.
- Directory and file names may use letters, digits, dot, underscore and hyphen only. A name with
  a space or an accent cannot be addressed inside the document, so that family is skipped.
- Font binaries are not committed: `fonts/.gitignore` keeps them out of the repository's
  history. Only this README and `.gitkeep` are tracked.

## Where the bundle looks

The default is `fonts/` below the working directory of the Directus API process. A host that
mounts the extension somewhere else points at it explicitly:

```sh
PDF_STUDIO_FONTS_DIR=/directus/extensions/directus-extension-better-gotenberg/fonts
```

The directory is scanned once per generation request, not at startup, so adding a file needs no
restart. A missing or empty directory is not an error: the document is generated without a
font part.

## What the bundle does with those files

Composition builds a fourth part, `fonts.css`, and sends it with the document:

```css
:root {
  --font-inter: "Inter";
  --font-open-sans: "Open Sans";
}

@font-face {
  font-family: "Inter";
  src: url("fonts/inter/inter-variable.ttf") format("truetype");
  font-weight: 100 900;
  font-stretch: normal;
  font-style: normal;
}
```

- The family name follows the Fontsource convention: the dashes of the directory name become
  spaces and every word is capitalized, so `open-sans` is `Open Sans` and `geist-mono` is
  `Geist Mono`.
- `font-weight` and `font-style` are read from the file name: `thin` 100, `extralight` 200,
  `light` 300, `regular` 400, `medium` 500, `semibold` 600, `bold` 700, `extrabold` 800,
  `black` 900, `italic` when the name carries it. A name with no weight keyword is declared as
  400. A file with `variable` in the name is declared as the whole range, `font-weight: 100 900`.
- Rules are ordered by family and then by file, so the same directory always composes the same
  bytes.
- `format()` is `truetype` for `.ttf`, `opentype` for `.otf`, and `woff`/`woff2` as they are.

Because the file is sent with the request, a theme or template stylesheet may address it
directly with the same `url("fonts/<family>/<file>")`.

## Using a family in a theme or a template

`fonts.css` publishes one variable per delivered family: **`--font-` plus the directory name**.

| Directory | Variable | Family |
| --- | --- | --- |
| `fonts/inter/` | `--font-inter` | `Inter` |
| `fonts/open-sans/` | `--font-open-sans` | `Open Sans` |
| `fonts/geist-mono/` | `--font-geist-mono` | `Geist Mono` |

Name the family through the variable and always give it a fallback family:

```css
/* pdf_themes.css */
:root {
  --pdf-font-family: var(--font-inter, "Inter"), Arial, sans-serif;
}
```

The fallback is not decoration. A `var()` that resolves to nothing makes the whole
`font-family` declaration invalid at computed-value time, so the text would fall back to the
engine default instead of the next family in your stack. `var(--font-inter, "Inter")` is valid
either way: it uses the delivered family when the family is there, and the literal name — which
the browser then resolves against its own fonts — when it is not. The same form lets you remap a
family without touching the preset: declare `--font-inter: "Roboto"` in your theme CSS and every
stack that reads the variable follows.

The two seeded presets that name a delivered family already do this: Professional and Modern use
`var(--font-inter, "Inter")`, Corporate uses `var(--font-open-sans, "Open Sans")`. Elegant,
Executive and Minimal keep their serif and system stacks, because `fonts/` carries no serif
family.

## What is still refused

A font is delivered, never fetched. That safety rule does not change:

```css
/* refused: PDF_STUDIO_REMOTE_RESOURCE */
@font-face { font-family: "Remote"; src: url("https://fonts.gstatic.com/A.woff2") format("woff2"); }

/* refused: PDF_STUDIO_ASSET_INVALID — a data: URI is for validated images only */
@font-face { font-family: "Inline"; src: url("data:font/woff2;base64,AAAA") format("woff2"); }
```

Only a file that exists under `fonts/` and is sent with the request can be used. A `url()`
naming a file the request does not carry fails the generation with
`PDF_STUDIO_ASSET_MISSING` instead of rendering with a silent fallback.

One gap is deliberate: the editor preview (`/pdf-studio/preview/…`) composes the three
stylesheets for a browser and does not inline the font part, so a family that exists only under
`fonts/` is visible in the generated PDF and not in the HTML preview.
