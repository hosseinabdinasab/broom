# Swagger UI 5.36.0 (vendored, unmodified)

The page that shows this server's API (`/api-docs`, served by src/apidocs.rs) from its OpenAPI document
(`/api/openapi.json`, src/openapi.rs).

- Source: npm package `swagger-ui-dist` 5.36.0 (https://registry.npmjs.org/swagger-ui-dist/-/swagger-ui-dist-5.36.0.tgz,
  sha1 `d5805b115efd5406d8d3987096fcf6b31519f590`), i.e. https://github.com/swagger-api/swagger-ui/tree/v5.36.0 — only
  `swagger-ui-bundle.js`, `swagger-ui.css` and the license files, byte for byte.
- License: Apache License 2.0 (LICENSE.txt, Copyright 2020-2021 SmartBear Software Inc.); the licenses of the libraries
  inside the bundle are in swagger-ui-bundle.js.LICENSE.txt.
- `index.html` and `init.js` are Broom's own (no inline script: the CSP allows scripts from this server only).
- Served at /api-docs/... (each file listed in src/assets.rs). The vendored files are never edited: a new version
  replaces them whole.
