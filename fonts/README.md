# Fonts

Drop point for the font files you download yourself. Every generation scans this directory and
ships the families the document names **inside the document request**: the bundle never fetches a font at runtime,
never calls a font CDN and never depends on a family the engine happens to have. What you put
here is what the PDF renders with.

## Expected layout

One directory per family, the files inside it. These are the actual names of the fonts this
repository was developed against — eight families, 19 files:

```text
fonts/
├── geist/            geist-variable.ttf
├── geist-mono/       geist-mono-variable.ttf
├── inter/            inter-variable.ttf
├── jetbrains-mono/   jetbrains-mono-variable.ttf
├── lato/             lato-thin.ttf, lato-light.ttf, lato-regular.ttf, lato-bold.ttf, lato-black.ttf
├── open-sans/        open-sans-variable.ttf
├── poppins/          poppins-thin.ttf … poppins-black.ttf, eight static faces
└── roboto/           roboto-variable.ttf
```

- `fonts/<family>/<file>` — one directory per family, one level deep. A nested directory is
  ignored.
- Accepted extensions: `.ttf`, `.otf`, `.woff`, `.woff2`. Anything else here (this README, a
  `.gitkeep`, an archive, a `.txt`) is skipped without a warning.
- Directory and file names may use letters, digits, dot, underscore and hyphen only. A name with
  a space or an accent cannot be addressed inside the document, so that family is skipped.
- **File names must be unique across families.** A document addresses a font by its file name
  alone (see below), so `lato/regular.ttf` and `poppins/regular.ttf` cannot both exist: the
  generation stops with `PDF_STUDIO_FONT_CONFLICT` and names both files. Rename one — `lato/`
  `lato-regular.ttf`, `poppins/poppins-regular.ttf` — and the next run succeeds.
- The files checked into this repository are the ones in use here (commit `f642631`), so a clone
  renders the same document. A family you add yourself is tracked like any other file; keep the
  licence of each font in mind before committing it.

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

Only the families that the CSS or the rendered markup names (by family name, `--font-<directory>`
or file name) are sent. Composition builds one more stylesheet, `fonts.css`, and sends it with the
document:

```css
:root {
  --font-inter: "Inter";
  --font-open-sans: "Open Sans";
}

@font-face {
  font-family: "Inter";
  src: url("inter-variable.ttf") format("truetype");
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
- **Addressing.** The layout on disk is `fonts/<family>/<file>`, which is the operator's world.
  Inside the document the family directory disappears: the converter writes every part under its
  basename, so the part is `inter-variable.ttf` and the stylesheet says
  `url("inter-variable.ttf")`. That is why two families may not ship the same file name.

Because the file is sent with the request, a theme or template stylesheet may address it
directly with the same bare name, `url("inter-variable.ttf")`.

## Using a family in a theme or a template

`fonts.css` publishes one variable per delivered family: **`--font-` plus the directory name**.

| Directory | Variable | Family |
| --- | --- | --- |
| `fonts/inter/` | `--font-inter` | `Inter` |
| `fonts/open-sans/` | `--font-open-sans` | `Open Sans` |
| `fonts/roboto/` | `--font-roboto` | `Roboto` |
| `fonts/poppins/` | `--font-poppins` | `Poppins` |
| `fonts/lato/` | `--font-lato` | `Lato` |
| `fonts/geist/` | `--font-geist` | `Geist` |
| `fonts/geist-mono/` | `--font-geist-mono` | `Geist Mono` |
| `fonts/jetbrains-mono/` | `--font-jetbrains-mono` | `JetBrains Mono` |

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
the browser then resolves against its own fonts — when it is not. Theme CSS cannot remap a
delivered family by redeclaring its variable: `fonts.css` is linked after the theme and template
stylesheets and redefines it on `:root`. To use another family, change the stack itself, for
example `--pdf-font-family`.

Every seeded preset names one of these families, so no preset depends on a family this bundle
does not ship: Professional, Modern and Software use `var(--font-inter, "Inter")`, Corporate
`var(--font-open-sans, "Open Sans")`, Welcoming `var(--font-roboto, "Roboto")`, Playful
`var(--font-poppins, "Poppins")`, Editorial and Executive `var(--font-lato, "Lato")`, Technical
`var(--font-geist, "Geist")` with `Geist Mono` for labels, and Software `JetBrains Mono` inside
code blocks.

## Licenses

Every shipped family is under the SIL Open Font License, Version 1.1; the full text is in
`OFL.txt` beside its files. The copyright strings come from the `name` table of each TTF
(ID 0), and its license string (ID 13) names the same license.

| Family | Copyright |
| --- | --- |
| [`geist`](geist/OFL.txt) | Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font) |
| [`geist-mono`](geist-mono/OFL.txt) | Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font.git) |
| [`inter`](inter/OFL.txt) | Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) |
| [`jetbrains-mono`](jetbrains-mono/OFL.txt) | Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) |
| [`lato`](lato/OFL.txt) | Copyright (c) 2010-2011 by tyPoland Lukasz Dziedzic with Reserved Font Name "Lato". Licensed under the SIL Open Font License, Version 1.1. |
| [`open-sans`](open-sans/OFL.txt) | Copyright 2020 The Open Sans Project Authors (https://github.com/googlefonts/opensans) |
| [`poppins`](poppins/OFL.txt) | Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) |
| [`roboto`](roboto/OFL.txt) | Copyright 2011 The Roboto Project Authors (https://github.com/googlefonts/roboto-classic) |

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
