# Licence files the packages leave out

`scripts/notices.mjs` writes the third-party notices from the licence file each bundled package ships. A few npm
packages leave that file out of their tarball. For those, the file here is the one from the package's own repository,
listed with its source in `SUPPLIED` in `notices.mjs`. Any other package without a licence file fails the build.

| Package | File | Taken from |
|---|---|---|
| `@cfworker/json-schema` (MIT) | `@cfworker__json-schema.LICENSE.md` | `cfworker/cfworker` `LICENSE.md` at `27592a13550dbe0df2c1e80de80a7c5908090872`, 2026-11-17 |
