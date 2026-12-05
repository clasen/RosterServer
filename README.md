# 👾 RosterServer

Host multiple domains behind one Node.js entry point, with HTTPS certificates managed through Greenlock, Express and Socket.IO integration, static file serving, local HTTP development, and [post-quantum TLS](#post-quantum-tls-ml-kem) key exchange (hybrid ML-KEM). Each site receives a virtual server for request and upgrade listeners. By default every site directory runs in its own process, so a busy, blocked, or crashed site does not take the others down; see [site isolation](#site-isolation).

## Installation

```sh
pnpm add roster-server
```

`npm install roster-server` and `bun add roster-server` are also supported installation commands. On Bun, Roster requires Bun 1.4.3 or later and refuses to load on older versions. The package exports a CommonJS constructor that can also be imported as an ESM default, and ships TypeScript declarations. Server examples below use `.mjs`; site examples use `.cjs`.

## Quick start: local HTTP

Save as `server.mjs` and run `node server.mjs` from your application directory:

```javascript
import path from 'node:path';
import Roster from 'roster-server';

const roster = new Roster({
    local: true,
    wwwPath: path.resolve('www')
});

roster.register('example.com', () => (req, res) => res.end('Hello'));
await roster.start();
console.log(roster.getUrl('example.com'));
```

Local mode binds to `hostname` (default `::`, IPv4 and IPv6 on all interfaces; `0.0.0.0` on hosts without IPv6), skips certificates, and assigns domain ports within `minLocalPort`–`maxLocalPort` (default `4000`–`9999`). Assignments use a domain hash and resolve collisions within the instance; they do not probe for available OS ports. A bind failure rejects startup. Read the assigned URL with `getUrl()` instead of hardcoding a sample port.

For production HTTPS, use a real contact email, public DNS pointing to the host, and explicit storage paths:

```javascript
import Roster from 'roster-server';

const roster = new Roster({
    email: 'admin@example.com',
    wwwPath: '/srv/www',
    greenlockStorePath: '/srv/greenlock.d'
});

await roster.start();
```

Standalone HTTPS opens port `80` for ACME challenges in addition to the configured HTTPS ports. Port `80` cannot be a production site port. Use `staging: true` when testing certificate issuance; staging certificates are not publicly trusted.

## Sites and routing

```text
www/
├── example.com/index.cjs
├── api.example.com/index.mjs
├── static.example.com/index.html
└── *.example.com/index.cjs
```

For each directory, discovery checks `index.js`, `index.mjs`, `index.cjs`, `index.ts`, `index.mts`, then `index.cts`. If none exists, `index.html` enables static serving. `filename` changes the script basename; the static entry remains `index.html`. Match `.js` exports to the site's package module type, or use `.cjs`/`.mjs` explicitly.

Discovery happens during `init()`. Register manual sites before initialization. Discovered sites use HTTPS port **443**, even when the instance's `port` is different; a discovered registration replaces a manual registration for the same domain and port. Loading new sites requires a new instance or process restart.

### Site factory contract

Export a **synchronous factory** `(virtualServer) => requestHandler`. The returned `(req, res)` handler may be asynchronous. Return an Express app directly; do not call `app.listen()` inside a factory.

Basic site, saved as `www/example.com/index.cjs`:

```javascript
module.exports = () => async (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Hello');
};
```

Express site, with Express installed in the consuming application:

```javascript
const express = require('express');

module.exports = () => {
    const app = express();
    app.get('/', (req, res) => res.json({ ok: true }));
    return app;
};
```

The virtual server supports request/upgrade listener integration; it is not a separately listening TCP server. Process isolation comes from [site isolation](#site-isolation), not from the virtual server. Request listeners own their requests, including asynchronous responses. Roster does not invoke the returned handler just because a listener has not finished. Wrappers can capture the site's HTTP fallback through `server.listeners('request')`.

Thrown or rejected request-handler errors produce a `500`, or destroy the response if headers were already sent.

A site written in TypeScript, saved as `www/example.com/index.ts`:

```typescript
import type { SiteFactory } from 'roster-server';

const site: SiteFactory = server => async (req, res) => {
    res.end(`Hello from ${server.domain}`);
};

export default site;
```

Roster loads TypeScript entries without a build step, relying on the runtime to strip types: Bun, or Node.js 22.18 and later. Node.js only strips type annotations, so it rejects syntax that needs transformation, such as `enum` and parameter properties, and relative imports must name the `.ts` file.

### Socket.IO and resource cleanup

With Socket.IO installed in the consuming application:

```javascript
const { Server } = require('socket.io');

module.exports = (server) => {
    const io = new Server(server);
    io.on('connection', socket => {
        socket.on('chat:message', message => io.emit('chat:message', message));
    });
    server.onClose(() => new Promise(resolve => io.close(resolve)));

    return (req, res) => res.end('Socket.IO site');
};
```

Socket.IO handles its own endpoint and delegates other requests to the returned handler. No manual path exclusion is required. Use the public `io.path()` method if application code needs its configured path.

### Manual registration and custom ports

After creating `roster`, register factories before `init()` or `start()`:

```javascript
const site = () => (req, res) => res.end('API');
roster.register('api.example.com', site);
roster.register('api.example.com:8443', site);
roster.register('*.example.com:8443', site);
```

Instead of a factory, `register()` also accepts a site directory, loaded like a discovered site. A directory registration can run in an isolated process, and every domain registered with the same directory, including the discovered one, shares that process:

```javascript
roster.register('en.example.com', path.join(wwwPath, 'example.com'));
```

A registration without an explicit port uses the instance's `port`. Exact hosts take precedence over wildcard matches. `*.example.com` does not match the apex `example.com`; register the apex separately if needed. Wildcard certificates require [DNS-01 configuration](#certificates-and-dns).

Requests to `www` hosts redirect to the host without `www`, preserving the explicit port in the Host header. `getUrl(domain)` normalizes `www` and supports wildcard lookups. In local mode it returns `localhost` or a subdomain such as `api.localhost`, with the assigned port. In production it uses the instance's default port; it is not a per-port URL lookup for registrations made only on non-default ports, which can return `null`.

### Static sites

A directory with `index.html` and no entry script needs no JavaScript factory:

- `GET` streams the requested file; `HEAD` reads metadata without reading the body.
- `/` and directory requests serve the corresponding `index.html`.
- Missing files return `404`; there is no SPA fallback. Unsupported methods return `405`.
- Paths that resolve outside the site root are rejected. Content type is inferred from the file extension.

Filesystem operations are asynchronous, and disconnected downloads close their file handles.

## Site isolation

`start()` runs each site directory in its own Node.js process. This applies to discovered `www/` sites and to directories passed to `register()`. One process serves every domain and port registered with that directory, so a site with SQLite, files written by lowdb, cron jobs, or internal servers never runs twice. Disable isolation with `isolation: false`.

The main process keeps the listeners, certificate issuance and renewal (ACME, SNI, wildcard), port 80, and shutdown. For each HTTPS connection it reads only the TLS ClientHello and passes the raw socket to the process serving that SNI host. That process terminates TLS and handles requests, WebSocket upgrades, request plugins, and `onClose` hooks. The socket is the client's own connection, so `req.socket.remoteAddress` and all headers arrive unchanged. A TLS handshake does not use the main process's CPU or event loop. In local mode, each isolated process listens on its own assigned port.

These sites stay in the main process:

- A factory function passed to `register()`, because a function cannot move to another process. Register the site directory instead to isolate it.
- A site whose entry module the main process already loaded with `require()`. Isolating it would create a second instance. This check cannot see ESM modules imported by the application; do not import an isolated site's module from the server script.
- Connections without SNI, or for a host no isolated site serves.

Roster lists the sites that are not isolated at startup, at the `info` [log level](#logging).

A crashed isolated process is restarted after `isolation.restartDelayMs`, and the other sites keep serving. While it is down, its connections are refused. If its startup fails, `start()` rejects, as it does for an in-process factory error. Once more than `isolation.backlog` connections are waiting for a site process, new connections to that site are dropped. A client that sends no ClientHello within `isolation.helloTimeoutMs` is disconnected.

```javascript
const roster = new Roster({
    isolation: { restartDelayMs: 1000, backlog: 511, helloTimeoutMs: 10000 }
});
```

When at least one site is isolated, request plugins added with `use()` before `start()` are recreated in every isolated process. Plugin state, such as scanner-blocker bans, is therefore per site. A plugin can be recreated only if it carries a `Roster.pluginSource` descriptor whose options are JSON-serializable; otherwise `start()` rejects. `createScannerBlocker()` provides one unless its options include functions such as `onBlock`. For a custom plugin:

```javascript
// my-plugin.cjs
const Roster = require('roster-server');

function createMyPlugin(options) {
    const plugin = (req, res, context) => false;
    plugin[Roster.pluginSource] = { module: __filename, export: 'createMyPlugin', options };
    return plugin;
}

module.exports = { createMyPlugin };
```

On `close()`, or a handled signal, each isolated process drains its requests, runs its `onClose` hooks, and exits. Hook errors from those processes appear in the same `AggregateError`. When `closeTimeoutMs` expires, Roster kills the remaining isolated processes. Isolated processes ignore `SIGINT` and `SIGTERM` and wait for the main process, so a signal sent to the whole process group by a terminal or process manager does not cut their drain short. If the main process exits without closing, each isolated process closes itself.

Isolation needs a Roster-owned listener, so it applies only when `start()` initializes the instance. Calling `init()` yourself keeps every site in the current process for `attach()` and the other external-server helpers. Isolation cannot be combined with the legacy `cluster: true` launcher, which disables it by default.

Each isolated process loads Node.js and its site, so memory use grows with the number of site directories. Code that runs when a site's module loads runs in that site's process, not in the main process.

### Socket sites

A site directory whose entry exports an object with a `connection(socket, head)` method receives raw client connections instead of requests. Use it for a site that terminates TLS itself, for example to spread connections across its own worker processes:

```javascript
// www/game.example.com/index.js
export default {
    async start({ certificate }) {
        // Runs once before the first connection, e.g. to fork workers.
        // certificate(servername) resolves { key, cert } PEM strings; cert includes the chain.
    },
    connection(socket, head) {
        // Terminate TLS here, or pass socket and head to another process.
    },
    async close() {
        // Release the site's resources; runs after Roster stops accepting connections.
    }
};
```

In production, `socket` is the client's TCP connection and `head` holds the TLS ClientHello that Roster already read; put it back with `socket.unshift(head)` before terminating TLS, and do not `resume()` the socket after wrapping it. To terminate TLS with an HTTPS server, create it with `Roster.createHttpsServer()` and hand it the socket with `Roster.acceptTlsConnection(server, socket)`: on Node these are `https.createServer()` and `server.emit('connection', socket)`, and on Bun they also select certificates per host and adopt the socket, which Bun's own `https.Server` does not. In local mode, the site's assigned port accepts plain TCP connections, `socket` arrives paused, and `head` is empty. `connection()` runs synchronously; if it throws, Roster destroys the socket.

`certificate(servername)` returns the certificate Roster would serve for that host, with the same wildcard and zone matching. A missing certificate is issued by the main process first, as for any isolated site. Roster also renews it; call `certificate()` again to pick up a renewal, for example on an interval or when a cached copy gets old. It is not available in local mode. Request plugins, `www.` redirects, and `onClose` hooks do not apply: the site owns every connection it receives. A socket site must run isolated; Roster rejects it when it would be served by the main process.

## Startup and shutdown

Concurrent `init()` calls share initialization, so each factory runs once per registered domain/port. Concurrent `start()` calls share startup. In standalone and local modes, `await roster.start()` waits for listeners to bind. Initialization or bind failures reject and clean up resources already initialized by the instance.

Register `virtualServer.onClose(fn)` in a factory for timers, databases, queues, or other site-owned resources. Hooks may return Promises, run once, and run concurrently after active HTTP requests drain. Put dependent cleanup operations in the same async hook. This is separate from the virtual server's `close` event, which is emitted when shutdown begins so integrations can release long polling requests.

`await roster.close()`:

1. Stops accepting work and cancels Roster's renewal/retry timers.
2. Closes listeners opened by `start()`, including ACME HTTP, and routed WebSockets; drains active HTTP requests and waits for pending certificate work.
3. Runs site cleanup hooks. Individual failures do not prevent other hooks from running; failures are reported in an `AggregateError`.

`closeTimeoutMs` (default `30000`) bounds the whole operation. At the deadline Roster destroys remaining owned connections and active routed responses, attempts cleanup hooks, and rejects with a timeout. It cannot forcibly interrupt an application Promise or an ACME operation already in progress.

Closing is **idempotent and terminal**: repeated calls return the same Promise. Create a new instance after closure or failed initialization/startup.

For automatic shutdown on `SIGINT` or `SIGTERM`, explicitly enable `handleSignals`:

```javascript
const roster = new Roster({ handleSignals: true });
await roster.start();
```

The option defaults to `false`. Listeners are installed once when `init()` or `start()` begins and removed when closure completes, including failed startup or cleanup. Signals call `roster.close()`; repeated signals during closure do not repeat cleanup. Existing application signal listeners remain installed. Shutdown failures are logged and set `process.exitCode = 1`.

Roster does not force process termination or close caller-owned servers. The process exits naturally when its remaining work finishes; other resources or cluster workers still require application coordination. If the application already coordinates shutdown, leave `handleSignals` disabled and connect Roster to that flow:

```javascript
async function shutdown() {
    try {
        await roster.close();
    } catch (error) {
        console.error(error);
        process.exitCode = 1;
    }
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
```

## External servers and workers

Use `init()` when your application or cluster manager owns the listener. It loads sites and invokes factories without binding ports. In production, it also generates certificate configuration and, unless `autoCertificates: false`, creates the certificate runtime and renewal timer.

A serving-only worker with existing certificates:

```javascript
import Roster from 'roster-server';

const roster = new Roster({
    email: 'admin@example.com',
    wwwPath: '/srv/www',
    greenlockStorePath: '/srv/greenlock.d',
    autoCertificates: false
});

await roster.init();
const server = await roster.createServingHttpsServer({ servername: 'example.com' });
server.listen(8443);
```

The caller owns this server's listen/error/close lifecycle. To wire an existing HTTP(S) server instead, call `roster.attach(server, { port: 443 })`. The `port` selects a routing table; it does not change the server's listening port. Attach request handling only where Roster should own dispatch. Repeating the same attachment is a no-op; attaching that server to a different routing port throws.

During shutdown, `roster.close()` drains its routed requests, closes its routed upgraded sockets, and removes only listeners added by `attach()`. It **does not close the external server**, including servers returned by the HTTPS helpers. Coordinate both closures in the owning application. Manually wired `requestHandler()`/`upgradeHandler()` listeners must also be removed by their owner.

For multiple workers, keep certificate issuance in one manager process and use `autoCertificates: false` with `init()` in serving workers. The manager can use `start()` to provide ACME HTTP and `ensureCertificate()` before starting workers. Keep domain/certificate configuration consistent: `init()` still writes configuration even in serving-only mode. `start()` retains the standalone ACME lifecycle even if `autoCertificates` is false.

The legacy `cluster: true` launcher delegates process management to Greenlock and turns off [site isolation](#site-isolation). `close()` applies to the current Roster instance; it does not stop worker processes. External cluster managers should coordinate shutdown in each worker.

## Certificates and DNS

The default DNS-01 integration is a wrapper around `acme-dns-01-cli`, with `propagationDelay: 120000` and `dryRunDelay` matching propagation delay. It does not call any DNS provider's API: you create the TXT records it logs, and it waits until public resolvers see them. `dnsChallenge: false` disables this integration, not HTTPS itself.

Wildcard sites normally receive a separate wildcard certificate using DNS-01; apex/www use their regular certificate flow. `combineWildcardCerts: true` puts apex, www, and wildcard names on the primary certificate and requires DNS-01. `disableWildcard: true` ignores wildcard site registrations and discovery.

To create the records automatically, install a Greenlock DNS plugin for your provider in the consuming application and pass its module name and options as the constructor's `dnsChallenge` option. The default wrapper reads its settings only from that object; it reads no environment variables:

| Option | Default | Meaning |
| --- | --- | --- |
| `propagationDelay` | `120000` | Wait, in ms, before continuing when DNS verification is off. |
| `verifyDnsBeforeContinue` | `true` | Poll public resolvers until the TXT record appears. |
| `dnsPollIntervalMs` | `15000` | Interval between polls. |
| `dnsPollTimeoutMs` | `propagationDelay * 2` | How long to poll before continuing anyway; `null` waits without limit. |
| `dryRunDelay`, `dryRunPollTimeoutMs` | `propagationDelay`, `dryRunDelay * 2` | The same, for Greenlock's dry-run challenge. |
| `dnsResolvers` | `['1.1.1.1', '8.8.8.8']` | Resolvers to poll. |
| `dnsPollDebug` | `true` | Log each poll at `info`. |

New certificates use an `EC-P256` key by default, which makes each full TLS handshake much cheaper for the server than an RSA key. Clients that cannot negotiate ECDSA, such as Windows XP or Android 2.x, need `serverKeyType: 'RSA-2048'`. The key type applies to certificates issued after it is set: renewal reuses a certificate's existing key, so certificates issued before 3.2.0 keep their RSA key. To move an existing name to the configured key type, remove its directory under `greenlockStorePath/live/` and restart; Roster issues a new certificate on the first connection for that name.

Files holding private keys are readable by their owner only: `privkey.pem`, `bundle.pem` (key, certificate and chain, for HAProxy), and the ACME account keys under `accounts/` are written with mode `0600`, and directories Roster creates under `greenlockStorePath` with `0700`. Files left readable by earlier versions are restricted the next time they are written; existing directories keep their mode. Run any other server that reads these keys, such as HAProxy or nginx, as the same user or as root.

Roster's file-based SNI resolvers cache TLS contexts and detect changed certificate files through metadata, including updates from another process. Concurrent requests for the same certificate name share loads and checks. Standalone startup reuses the initialized certificate runtime and Roster's cancellable renewal loop. Loading an existing certificate does not itself force renewal.

## Post-quantum TLS (ML-KEM)

RosterServer's HTTPS is post-quantum (PQ) ready for key exchange: TLS 1.3 connections negotiate the hybrid `X25519MLKEM768` group, which combines X25519 with ML-KEM-768 (FIPS 203, formerly Kyber). This protects traffic that is recorded today against decryption by a future quantum computer ("harvest now, decrypt later"). Current Chrome, Edge, Firefox and Safari offer this group by default.

It is on by default and needs no configuration. The `postQuantum` option controls it:

| Value | Behavior |
| --- | --- |
| `'prefer'` (default; `true` is the same) | Every HTTPS server Roster creates, including isolated sites, sets `ecdhCurve` to `X25519MLKEM768:X25519:P-256:P-384`: the hybrid group first, then classical groups for clients without ML-KEM. If the runtime cannot negotiate ML-KEM, Roster serves with classical key exchange and emits a warning. |
| `'require'` | Same, but the constructor throws when the runtime cannot negotiate ML-KEM, so a deployment never serves without it by accident. Local mode, which has no TLS, is exempt. |
| `false` | Leaves the key exchange groups to the runtime's defaults. Roster warns if the runtime supports ML-KEM, since it could be on. |

```javascript
const roster = new Roster({
    email: 'admin@example.com',
    postQuantum: 'require',   // fail at startup instead of serving without ML-KEM
    tlsMinVersion: 'TLSv1.3'  // optional: refuse TLS 1.2, which cannot use ML-KEM
});
```

Roster emits its post-quantum warnings with `process.emitWarning` (code `ROSTER_POST_QUANTUM`), so they print to stderr by default, unlike Roster's debug log. It warns, at most once per instance:

- with `postQuantum: false` on a runtime that supports ML-KEM;
- with `'prefer'` on a runtime that cannot negotiate it;
- when `tlsOptions.ecdhCurve` passed to `createManagedHttpsServer()` or `createServingHttpsServer()` leaves out `X25519MLKEM768`. A custom `ecdhCurve` always wins; keep the hybrid group first, as in `Roster.postQuantumEcdhCurve`.

To keep it working:

- **Runtime.** ML-KEM needs Bun (1.4.4 is verified) or a Node.js build with OpenSSL 3.5 or later (check with `node -p process.versions.openssl`). Node.js packaged by Linux distributions often links the system's older OpenSSL, so the Node.js version alone does not guarantee it. `Roster.supportsPostQuantum()` reports whether the running runtime can negotiate it.
- **TLS 1.3 only.** TLS 1.2 has no PQ key exchange. When every client supports TLS 1.3, set `tlsMinVersion: 'TLSv1.3'`. Clients that support TLS 1.3 but not ML-KEM still connect with X25519.
- **Socket sites** terminate TLS themselves; pass `ecdhCurve: Roster.postQuantumEcdhCurve` to the TLS server they create.

**Performance.** The hybrid exchange costs only during the TLS handshake; once connected, encryption is the same. Measured on Node.js 22 (OpenSSL 3.5) and Bun 1.4.4 with an `EC-P256` certificate, a full handshake took roughly 50–150 µs more server CPU than X25519 alone, and each direction carries about 1.1 KB more, which still fits in the first flight, so there is no extra round trip. Clients that send key shares for both groups, as current browsers do, never trigger a HelloRetryRequest with Roster's list. Keep-alive pays the cost once per connection rather than per request; see `keepAliveTimeoutMs`. Current Node.js and Bun already negotiate ML-KEM with their default groups, so `postQuantum: false` does not save this cost there.

Check a live host with OpenSSL 3.5 or later; the output names the group when the server accepts it, and the handshake fails when it does not:

```bash
openssl s_client -connect example.com:443 -servername example.com -groups X25519MLKEM768 </dev/null 2>&1 | grep -i group
# Negotiated TLS1.3 group: X25519MLKEM768
```

The test suite checks, on both Node and Bun, that Roster's HTTPS servers accept a client that offers only `X25519MLKEM768`, and covers each `postQuantum` mode and warning.

Certificates are a separate matter: they still use classical signatures (`EC-P256` by default, or RSA). Post-quantum signatures (ML-DSA) are not yet issued by public certificate authorities nor accepted by browsers. A signature broken in the future does not expose traffic recorded today, so key exchange is the part that matters now.

## Logging

Roster writes warnings and errors by default: a site that fails to load, an isolated site that crashes, a failed certificate renewal, a server that cannot listen. Startup and routine events, such as loaded sites, listening ports and issued certificates, are at `info`; details that help with debugging, such as stack traces and failed TLS handshakes from clients, are at `debug`.

Set the level with the `logLevel` option: `debug`, `info`, `warn` (default), `error`, or `none`.

```javascript
const roster = new Roster({ email: 'admin@example.com', logLevel: 'info' });
```

The level applies to the whole process: the last Roster created with `logLevel` sets it for every Roster in it. Isolated site processes receive the level from the main process.

Messages come from two loggers: `roster` for Roster itself, and `acme` for certificate issuance and renewal. Both are [lemonlog](https://github.com/clasen/LemonLog) loggers on top of the `debug` module, so `DEBUG` still turns on lower levels for one of them, for example `DEBUG=acme:*` for every ACME detail. `logLevel: 'none'` silences both, `DEBUG` included. Errors go to stderr and the other levels to stdout; when the output is not a terminal, each line starts with an ISO timestamp.

## Configuration reference

Pass operational settings through the constructor, using the consuming application's configuration source. Prefer absolute `wwwPath` and `greenlockStorePath`. `basePath` supplies their defaults; it does not rebase explicitly supplied relative paths.

| Option | Default | Meaning |
| --- | --- | --- |
| `email` | `admin@example.com` | Replace with the real certificate contact. |
| `basePath` | Derived from package location | Default parent for `www` and `greenlock.d`; set explicitly when relying on it. |
| `wwwPath` | `basePath/www` | Discovered sites. |
| `greenlockStorePath` | `basePath/greenlock.d` | Certificate files and generated configuration. |
| `filename` | `index` | Script entry basename, without extension. |
| `local` | `false` | Local HTTP mode with assigned ports and no certificates. |
| `port` | `443` | Default port for manual registrations and routing helpers. |
| `hostname` | `::`, or `0.0.0.0` without IPv6 | Bind address in production and local mode. The default listens on all interfaces: dual stack where the host has an IPv6 address, IPv4 only otherwise. An explicit value is used as given. |
| `minLocalPort`, `maxLocalPort` | `4000`, `9999` | Inclusive local assignment range. |
| `staging` | `false` | Issue from the Let's Encrypt staging directory; its certificates are not publicly trusted. |
| `autoCertificates` | `true` | Certificate runtime during `init()`; disable for serving-only workers. |
| `certificateRenewIntervalMs` | `43200000` (12h) | Roster renewal check interval; minimum `60000`. |
| `closeTimeoutMs` | `30000` | Positive finite total shutdown deadline. |
| `handleSignals` | `false` | Close this instance on `SIGINT`/`SIGTERM`; does not force process exit. |
| `isolation` | `true` (`false` with `cluster`) | One process per site directory under `start()`; `false` or `{ restartDelayMs, backlog, helloTimeoutMs }` (defaults `1000`, `511`, `10000`). See [site isolation](#site-isolation). |
| `tlsMinVersion`, `tlsMaxVersion` | `TLSv1.2`, `TLSv1.3` | Protocol limits for created HTTPS servers. `TLSv1.3` as minimum leaves no connection without [post-quantum key exchange](#post-quantum-tls-ml-kem) available. |
| `postQuantum` | `'prefer'` | Hybrid `X25519MLKEM768` key exchange: `'prefer'`/`true`, `'require'`, or `false`. See [post-quantum TLS](#post-quantum-tls-ml-kem). |
| `logLevel` | `'warn'` | `debug`, `info`, `warn`, `error` or `none`, for the whole process. See [logging](#logging). |
| `keepAliveTimeoutMs` | Node.js default (`5000`) | Idle time before a site server closes a keep-alive connection, in isolated and main-process sites. Set it above the interval at which clients repeat requests so they reuse the connection instead of paying a new TLS handshake. |
| `serverKeyType` | `EC-P256` | Key for newly issued certificates: `EC-P256`, `EC-P384`, `RSA-2048`, `RSA-3072`, or `RSA-4096`. See [certificates](#certificates-and-dns). |
| `skipLocalCheck` | `true` | Skips Greenlock dry-run/local challenge checks. |
| `dnsChallenge` | CLI wrapper | DNS-01 options or `false`; see [certificates](#certificates-and-dns). |
| `disableWildcard`, `combineWildcardCerts` | `false`, `false` | Wildcard registration and certificate behavior. |
| `cluster` | `false` | Legacy Greenlock-managed cluster launcher. |

## API reference

| Method | Contract |
| --- | --- |
| `register(domain, factory \| siteDirectory)` | Register before initialization; accepts `domain:port` and wildcard domains. A site directory can be isolated; a factory runs in the main process. Returns `Roster`. |
| `use(plugin)` | Add a synchronous request plugin. Returns `Roster`. |
| `init()` | `Promise<Roster>`; prepare routing and factories without listening. |
| `start()` | Start standalone/local listeners; await readiness. |
| `close()` | `Promise<void>`; drain and clean up the instance. |
| `getUrl(domain)` | URL or `null`; local assignment is available after startup. See [routing](#manual-registration-and-custom-ports) for port limitations. |
| `requestHandler(port?)` | HTTP dispatcher for the selected routing port. Requires `init()`. |
| `upgradeHandler(port?)` | WebSocket upgrade dispatcher. Requires `init()`. |
| `attach(server, { port }?)` | Add both dispatchers to a caller-owned server. Requires `init()`; returns `Roster`. |
| `sniCallback()` | TLS SNI callback. Requires production-mode `init()`. |
| `ensureCertificate(servername)` | `Promise<{ key, cert }>`; load existing PEMs or issue missing ones when enabled. Requires production-mode `init()`. |
| `loadCertificate(servername)` | Synchronously load `{ key, cert }` without issuance. Requires production-mode `init()`. |
| `createManagedHttpsServer({ servername, port?, ensureCertificate?, tlsOptions? })` | `Promise<https.Server>` with certificates and dispatchers; does not listen. Certificate assurance defaults to `true`. Requires production-mode `init()`. |
| `createServingHttpsServer({ servername, port?, tlsOptions? })` | Same helper with `ensureCertificate: false`; set `autoCertificates: false` for a serving-only instance. |
| `virtualServer.onClose(fn)` | Register a cleanup hook; returns the virtual server. See [shutdown](#startup-and-shutdown). |
| `Roster.createHttpsServer(options, handler?)` | `https.createServer()` with per-host `SNICallback`, `setSecureContext()`, and adopted sockets on both Node and Bun. Roster creates its HTTPS servers with it. |
| `Roster.acceptTlsConnection(server, socket)` | Hand a raw client socket, with any bytes already read put back, to a server from `createHttpsServer()` to terminate TLS. |
| `Roster.supportsPostQuantum()` | Whether the running runtime can negotiate the hybrid `X25519MLKEM768` key exchange. |
| `Roster.postQuantumEcdhCurve` | The `ecdhCurve` list Roster sets with `postQuantum` on, hybrid group first; use it for TLS servers you create yourself. |
| `Roster.pluginSource` | Symbol for a request plugin's `{ module, export, options }` descriptor. See [site isolation](#site-isolation). |

## Request plugins

Plugins run before redirects and site dispatch. They receive `(req, res, { host, domain })`; return `true` after handling the response, or `false`/`undefined` to continue. Plugins must be synchronous. Thrown errors or Promise returns produce a `500` response.

Enable the optional scanner blocker before startup:

```javascript
import { createScannerBlocker } from 'roster-server/plugins/scanner-blocker.js';

roster.use(createScannerBlocker());
```

The blocker rejects common PHP, WordPress, repository, and sensitive-file probes with `404`. Defaults: a `60000` ms strike window, `3` strikes, a `900000` ms ban, `10000` tracked clients, and `trustProxy: false`. Configure `windowMs`, `strikeThreshold`, `banDurationMs`, and `maxTrackedClients` on the plugin. State is bounded, in memory, and per process, so each isolated site keeps its own bans.

Enable `trustProxy` only behind a trusted proxy that overwrites `X-Forwarded-For`. The optional synchronous `onBlock(event)` callback can integrate the application's logging or enforcement; it does not itself provide shared or persistent bans.

## Troubleshooting and runtime limits

| Symptom | Check |
| --- | --- |
| Startup rejects with a port error | Free the conflicting port or change the configured range/port, then create a new instance. Standalone HTTPS also needs port 80. |
| A site returns `404` | Check the domain, routing port, entry filename, module type, and factory export. Discovered sites stay on 443. |
| A site import fails with a relative path | Pass an absolute `wwwPath`; explicit paths are not rebased onto `basePath`. |
| Static deep links return `404` | There is no SPA fallback; use a site handler when that behavior is required. |
| Socket.IO falls through or double-responds | Attach it to the supplied virtual server, return the ordinary HTTP handler, and let Socket.IO own its endpoint. |
| Certificates are missing in a worker | Ensure the manager has issued them into the same store before worker startup. `init()` alone does not bind ACME HTTP. |
| Startup fails with `EAFNOSUPPORT` | The host has no IPv6 but `hostname` is set to an IPv6 address such as `::`; leave it unset or use `0.0.0.0`. |
| Log warns it could not verify the MX record of the maintainer contact | DNS failed at startup or the `email` domain has no MX record. Startup continues; set a real, mail-capable `email` for certificate notices. |
| Shutdown times out | Inspect the aggregated errors and site hooks, active requests, and pending certificate operations. |

Local integration checks cover Node HTTP/TLS and Socket.IO polling/WebSocket shutdown on Node and Bun, and the test suite runs on both. Bun's `node:https` server never invokes `SNICallback`, lacks `addContext()` and `setSecureContext()`, and cannot adopt a socket passed to `emit('connection')` (checked on Bun 1.3.4 through 1.4.4). Before Bun 1.4.3, `tls.Server` also ignores `setSecureContext()`, so Roster requires Bun 1.4.3 or later. On Bun, Roster therefore terminates TLS with a `tls.Server` in front of an `http.Server`, so per-host certificates, certificate reload, custom HTTPS ports and site isolation behave as on Node. The visible difference is the server's class: on Bun, `Roster.createHttpsServer()`, `createManagedHttpsServer()` and `createServingHttpsServer()` return an `http.Server` whose `listen()`, `close()`, `address()` and certificate methods act on the inner `tls.Server`, so `instanceof https.Server` is `false` there.

## Agent skill and development

The [RosterServer skill](skills/roster-server/SKILL.md) guides application integration:

```sh
npx skills add https://github.com/clasen/RosterServer --skill roster-server
```

Contributors can run `pnpm test` for the Node test suite and `pnpm test:bun` to run the same suite under Bun. Examples live in [demo](demo); they are separate from the published API reference above.

## License

The MIT License (MIT)

Copyright (c) Martin Clasen

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
