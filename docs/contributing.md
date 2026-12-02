# Contributing

## Local development

Requirements: Node.js and pnpm. Install dependencies and verify the bundle and the existing template syntax suite with:

```sh
pnpm install
pnpm run build
pnpm run validate
pnpm run test
```

`pnpm run test` is the single suite entrypoint: `node --test test/`. It includes
`test/fixture.test.js`, the reference template that the README syntax section
quotes. `pnpm run syntax-test` remains the same command. `pnpm run build` creates `dist/app.js` and `dist/api.js`.

## Mounted Directus development

Build the bundle, place the package directory (including its `package.json` and `dist/`) under the Directus instance's configured `EXTENSIONS_PATH`, then restart or reload that instance using its normal extension workflow. Confirm the module is loaded and check the Directus logs if it is not. To recover from a broken development bundle, remove that package from the mounted extension directory and restart/reload; this foundation performs no schema initialization or data writes.

This cut is only a module, endpoint, and hook shell. The endpoint registers no routes and does not generate PDFs. No collections, permissions, Gotenberg integration, initialization/recovery logic, or production UI have been implemented. Verify the built bundle mounted on Directus 12.2.0 and 12.6.1 before treating host compatibility as integration-tested. Marketplace and mounted development installation are separate verification paths; Marketplace installation has not been tested or published. If Marketplace distribution requires `MARKETPLACE_TRUST=all`, that is an instance-wide trust setting, not trust granted only to this package.
