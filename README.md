# directus-extension-better-gotenberg

A Directus extension bundle that turns records into PDFs, rendered by Gotenberg.

## Requirements

- Directus `>=12.2.0 <13.0.0` (major 12 only)
- PostgreSQL
- Gotenberg 9.x

## Contributing

```sh
pnpm install         # install dependencies
pnpm run build       # build the bundle into dist/
pnpm run validate    # validate the extension package
pnpm run syntax-test # run the test suite
```

See [docs/contributing.md](docs/contributing.md) for mounted development details.
