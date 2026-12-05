# Vendored dependencies

Roster keeps the code that creates, signs, parses and stores TLS keys and
certificates in this directory instead of installing it from npm. A library's
lockfile does not apply to the people who install it: every
`npm install roster-server` resolves caret ranges again. Vendoring removes that
path, so a compromised publish of one of these packages can't reach the process
that holds the private keys. Upstream has not published releases of these
packages since 2020, so nothing is lost by not following it.

The only runtime dependency left in `package.json` is `lemonlog` (logging), with
`debug` and `ms` below it.

## Rules

- Requires between vendored packages use relative paths. No file in `vendor/`
  requires a vendored package by its npm name.
- Greenlock loads its store, challenge and manager plugins by npm name, and the
  names are also persisted in `greenlock.d/config.json` and `.greenlockrc`.
  `greenlock/lib/vendored.js` maps those names to the copies here. Any other
  name, such as a custom store or DNS provider plugin, is required as given.
- Only runtime files are kept: README, CHANGELOG, tests, examples, `bin/`,
  `dist/`, browser builds and build scripts are dropped. Each package keeps its
  `LICENSE` and its original `package.json` as a record of where it came from.
- Every change to upstream code is marked in the file with a
  `Patched (roster-server)`, `Added (roster-server)` or `Rewritten (roster-server)`
  comment and listed below.
- Prefer the runtime's `crypto` over hand-written key and certificate encoding.
  Key generation, key import and export, signing and certificate parsing all go
  through Node or Bun; the only DER Roster still writes is the CSR structure.
- `test/vendored-deps.test.js` fails if any of this code is loaded from
  `node_modules`.

## Licenses

Most of these packages are MPL-2.0, which applies file by file: the files here,
modified or not, stay under MPL-2.0 and keep their notices, and the rest of
Roster stays MIT. `@root/request`, `safe-replace` and `redirect-https` are
MIT OR Apache-2.0, and `escape-html` is MIT.

## Packages

The integrity values are the npm tarball hashes of the versions the copies were
taken from.

| Package | Version | License | Integrity |
|---|---|---|---|
| `@root/acme` | 3.1.0 | MPL-2.0 | `sha512-GAyaW63cpSYd2KvVp5lHLbCWeEhJPKZK9nsJvZJOKsD9Uv88KEttn4FpDZEJ+2q3Jsey0DWpuQ2I4ft0JV9p2w==` |
| `@root/csr` (rewritten) | 0.8.1 | MPL-2.0 | `sha512-hKl0VuE549TK6SnS2Yn9nRvKbFZXn/oAg+dZJU/tlKl/f/0yRXeuUzf8akg3JjtJq+9E592zDqeXZ7yyrg8fSQ==` |
| `@root/keypairs` (rewritten) | 0.10.3 | MPL-2.0 | `sha512-hbmjVbk/G99Z1XlUzJM4VOAaR8jm4vMnfwpZL301FA24ubJ/bOjj6enCrz9gKsQvBO6RY4/R4MgUuWpXeqeZZQ==` |
| `@root/encoding` | 1.0.1 | MPL-2.0 | `sha512-OaEub02ufoU038gy6bsNHQOjIn8nUjGiLcaRmJ40IUykneJkIW5fxDqKxQx48cszuNflYldsJLPPXCrGfHs8yQ==` |
| `@root/asn1` | 1.0.2 | MPL-2.0 | `sha512-v9TNX5n06882Z+TSkXrY2jCvoEHlrPB2Nnto5hhi3wRZrsR8XumdgpPDk/XCI33tA8XpxmCCS2kh0ZDwd3AIlg==` |
| `@root/mkdirp` | 1.0.0 | MPL-2.0 | `sha512-hxGAYUx5029VggfG+U9naAhQkoMSXtOeXtbql97m3Hi6/sQSRL/4khKZPyOF6w11glyCOU38WCNLu9nUcSjOfA==` |
| `@greenlock/manager` | 3.1.0 | MPL-2.0 | `sha512-PBy5CMK+j4oD7sj7hF5qE+xKEOSiiuL2hHd5X5ttEbtnTSDKjNeqbrR5k2ZddwVNdjOVeBIeuqlm81IFZ+Ftew==` |
| `greenlock-manager-fs` | 3.1.1 | MPL-2.0 | `sha512-np6qdnPIOZx40PAcSQcqK1eMPWjTKxsxcgRd/OVg0ai49WC1Ds74CTrwmB84pq2n53ikbnDBQFmKEQ4AC0DK8w==` |
| `greenlock-store-fs` | 3.2.2 | MPL-2.0 | `sha512-92ejLB4DyV4qv/2b6VLGF2nKfYQeIfg3o+e/1cIoYLjlIaUFdbBXkzLTRozFlHsQPZt2ALi5qYrpC9IwH7GK8A==` |
| `safe-replace` | 1.1.0 | MIT OR Apache-2.0 | `sha512-9/V2E0CDsKs9DWOOwJH7jYpSl9S3N05uyevNjvsnDauBqRowBPOyot1fIvV5N2IuZAbYyvrTXrYFVG0RZInfFw==` |
| `acme-http-01-standalone` | 3.0.5 | MPL-2.0 | `sha512-W4GfK+39GZ+u0mvxRVUcVFCG6gposfzEnSBF20T/NUwWAKG59wQT1dUbS1NixRIAsRuhpGc4Jx659cErFQH0Pg==` |
| `acme-dns-01-cli` | 3.0.7 | MPL-2.0 | `sha512-Aa4bUpq6ftX1VODiShOetOY5U0tsXY5EV7+fQwme3Q8Y9rjYBArBXHgFCAVKtK1AF+Ev8pIuF6Z42hzMFa73/w==` |
| `redirect-https` | 1.3.1 | MIT OR Apache-2.0 | `sha512-Stex2nI+tMpZXKvy++32TiBXEy+GdpAfp3EUnl5BqCiJ5f5i6XvUSFrs7TR7IoRSlthM7ZtD89uYGTtJBXlFYg==` |
| `escape-html` | 1.0.3 | MIT | `sha512-NiSupZ4OeuGwr68lGIeym/ksIZMJodUGOSCZ/FSnTxcrekbvqrgdUxlJOMpijaKZVjAJrWrGs/6Jy8OMuyj9ow==` |

`@root/pem` 1.0.4, `@root/x509` 0.7.2 and `cert-info` 1.5.1 were vendored and
then replaced by the runtime's `crypto` (see below), so they are no longer here.
The `package.json` files of the rewritten packages are kept as a record and
still list the dependencies upstream had.

These were vendored earlier and carry changes of their own, recorded in their
git history (`git log -- vendor/greenlock`):

| Directory | From | Notes |
|---|---|---|
| `greenlock/` | `@root/greenlock` 4.0.5 | Retries ACME directory init, logs through lemonlog, issues on Bun. |
| `greenlock-express/` | `greenlock-express` 4.0.4 | Shim for Roster's servers; per-host TLS on Bun. |
| `request/` | `@root/request` 1.9.2 | Doesn't assign `ClientRequest#headers`, which throws on Bun. Also used by `@root/acme`. |

## Patches

- **All packages**: requires of other vendored packages rewritten to relative
  paths. `@root/acme` uses `request/request.js` instead of `@root/request`.
- **`@root/keypairs`** `keypairs.js` (rewritten; `rsa.js`, `ecdsa.js` and `lib/`
  removed): generation, PEM/JWK import and export, and signing use `crypto`.
  The API ACME.js, CSR.js and Greenlock call is kept, with the same JWK shapes
  and PEM formats (EC private SEC1, RSA private PKCS#1, EC public SPKI, RSA
  public PKCS#1), byte for byte. Upstream also fell back to `ursa` and
  `node-forge` from the host application's `node_modules` for RSA keys.
  Behavior changes:
  - Thumbprints use SHA-256 for every key, as RFC 7638 and ACME require.
    Upstream used SHA-384 for P-384 keys, so HTTP-01 and DNS-01 key
    authorizations were wrong for P-384 account keys.
  - `signJws` signs ACME external account bindings with HMAC; upstream threw.
  - `parse`, `parseOrGenerate`, `signJwt` and SSH keys are gone (unused).
- **`@root/csr`** `csr.js` (rewritten): the public key is the runtime's
  SubjectPublicKeyInfo and the request is signed with `crypto.sign`; the
  structure is built with `@root/asn1`. P-384 CSRs declare `ecdsa-with-SHA384`:
  upstream declared SHA-256 but signed with SHA-384, so those CSRs failed
  verification. RSA CSRs always use SHA-256 (upstream signed 3072 and 4096-bit
  RSA CSRs with SHA-384 and SHA-512 under a SHA-256 label). For P-256 and RSA
  2048 the output is unchanged; RSA CSRs are byte-identical.
- **`greenlock`** `utils.js`: certificate subject, altnames and validity come
  from `crypto.X509Certificate` instead of `cert-info`, which also handles
  certificates valid past 2049 (GeneralizedTime).
- **`@root/acme`** `acme.js`: uses its own `lib/node/sha2.js`. A missing
  `packageAgent` throws instead of printing and calling `process.exit(1)`.
- **`@root/acme`** `maintainers.js` (removed), `lib/native.js`: upstream sent
  `maintainerEmail`, the timezone and the locale to `api.rootprojects.org` a
  few seconds after every ACME client start, after solving a hashcash from the
  same server. The project is abandoned, so whoever controls that domain would
  receive them. The ACME client now talks only to the ACME directory and the
  URLs it lists.
- **Logging, all packages**: every logger comes from Roster's `lib/log.js` as
  `acme`, and the `console.*` calls that ran in production (ACME client,
  store, manager, request, DNS-01 cleanup notice) go through it. Plugin-author
  hints such as "dns-01 challenge plugin should have zones()" are at `debug`.
  The interactive prompts of `acme-dns-01-cli`'s `set` and `get`, which Roster's
  wrapper replaces, still write to the terminal.
- **`safe-replace`** `index.js`: uses native promises. Upstream preferred
  `bluebird` whenever the host application had it installed.
- **`greenlock-store-fs`** `promise.js`: uses native promises and no longer
  assigns `util.promisify` onto the global `Promise` or falls back to `bluebird`.
- **`greenlock-store-fs`** `utils.js`, `certificates.js`, `accounts.js`:
  `privkey.pem`, `bundle.pem`, `bundle.pem.bak` and account key files are
  written with mode `0600`, and existing ones are restricted before they are
  overwritten. Directories the store creates get `0700`. Upstream used the
  process umask, usually leaving keys readable by every local user.
- **`@root/mkdirp`** `mkdirp.js`: accepts `opts.mode` for the directories it
  creates.
- **`greenlock`** `greenlock.js`, `lib/directory-url.js`: `staging: true`
  orders from the Let's Encrypt staging directory. Upstream computed the
  staging URL and discarded it, so the option only printed a warning and
  certificates came from production; staging was reached only through
  `ENV=DEV|STAG` or a `--staging` argument, which are now ignored.
- **`greenlock-express`** `sni.js`, `master.js`: no longer read `ENV` (unknown
  and invalid SNI names are always reported, at `debug`) or
  `NUMBER_OF_PROCESSORS` (the runtime's CPU count is used). Roster's own
  settings come only from the constructor; `vendor/` still honors `NODE_DEBUG`
  (Node's convention) and the debug module's `DEBUG`.
- **`greenlock`** `lib/vendored.js` (added), `plugins.js`,
  `lib/manager-wrapper.js`: plugin names resolve to the vendored copies.

## Updating

There is no script to re-vendor from npm, and none is wanted: changes to this
code are made here, reviewed as diffs, and recorded in the list above.
