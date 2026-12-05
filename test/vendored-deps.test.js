'use strict';

// The ACME/TLS dependencies are vendored under vendor/ (see vendor/VENDORED.md).
// These tests check that they load from there, never from node_modules, and that
// the key, CSR, certificate and store code paths still work on Node and Bun.
const { it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const VENDOR = path.join(__dirname, '..', 'vendor');
const Keypairs = require('../vendor/@root/keypairs/keypairs.js');
const CSR = require('../vendor/@root/csr/csr.js');
const GreenlockUtils = require('../vendor/greenlock/utils.js');
const plugins = require('../vendor/greenlock/plugins.js');
const vendored = require('../vendor/greenlock/lib/vendored.js');

let tmp;
before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-vendored-'));
});
after(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
});

function hasOpenssl() {
    try {
        execFileSync('openssl', ['version'], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

it('lists only lemonlog as a runtime dependency', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    assert.deepEqual(Object.keys(pkg.dependencies), ['lemonlog']);
});

it('maps plugin names, including ones persisted in configs, to vendored files', () => {
    for (const [name, file] of Object.entries(vendored.ALIASES)) {
        assert.equal(vendored.resolve(name), file);
        assert.ok(file.startsWith(VENDOR + path.sep), `${name} resolves outside vendor/`);
        assert.ok(fs.existsSync(file), `${file} is missing`);
    }
    assert.equal(vendored.resolve('some-custom-store'), 'some-custom-store');
    assert.equal(vendored.resolve('/abs/path/store.js'), '/abs/path/store.js');
});

it('loads the store, challenge and manager plugins by name from vendor/', async () => {
    const store = await plugins._loadStore({ module: 'greenlock-store-fs', basePath: tmp });
    assert.equal(typeof store.certificates.set, 'function');
    const challenge = await plugins._loadChallenge({ 'http-01': { module: 'acme-http-01-standalone' } }, 'http-01');
    assert.equal(typeof challenge.set, 'function');
    assert.equal(typeof plugins._loadSync('@greenlock/manager').create, 'function');
    assert.equal(typeof plugins._loadSync('acme-dns-01-cli').create, 'function');
});

it('does not resolve any ACME/TLS module from node_modules', () => {
    // Load every entry point the server uses, then inspect the module cache.
    require('../index.js');
    require('../vendor/greenlock/greenlock.js');
    require('../vendor/greenlock-express/greenlock-express.js');
    require('../vendor/acme-dns-01-cli-wrapper.js');
    for (const file of Object.values(vendored.ALIASES)) require(file);

    const allowed = /[\\/]node_modules[\\/](\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(lemonlog|debug|ms)[\\/]/;
    const outside = Object.keys(require.cache).filter(f => /[\\/]node_modules[\\/]/.test(f) && !allowed.test(f));
    assert.deepEqual(outside, []);
});

function selfSign(dir, keyFile, csrFile, domains, days) {
    // A SAN extension makes it an X.509 v3 certificate, the shape ACME CAs issue.
    fs.writeFileSync(path.join(dir, 'ext.cnf'), 'subjectAltName=' + domains.map(d => 'DNS:' + d).join(',') + '\n');
    const certFile = path.join(dir, 'cert.pem');
    execFileSync('openssl', ['x509', '-req', '-in', csrFile, '-signkey', keyFile, '-extfile', path.join(dir, 'ext.cnf'),
        '-days', String(days), '-out', certFile], { stdio: 'ignore' });
    return fs.readFileSync(certFile, 'utf8');
}

for (const [label, opts] of [['EC P-256', { kty: 'EC' }], ['EC P-384', { kty: 'EC', namedCurve: 'P-384' }],
    ['RSA 2048', { kty: 'RSA', modulusLength: 2048 }]]) {
    it(`generates a ${label} key, a CSR and reads the issued certificate`, { skip: !hasOpenssl() && 'openssl not installed' }, async () => {
        const pair = await Keypairs.generate(opts);
        assert.equal(pair.private.kid, pair.public.kid);
        assert.equal(pair.public.d, undefined);
        const privateKeyPem = await Keypairs.export({ jwk: pair.private });
        assert.match(privateKeyPem, opts.kty === 'EC' ? /^-----BEGIN EC PRIVATE KEY-----/ : /^-----BEGIN RSA PRIVATE KEY-----/);
        assert.deepEqual(await Keypairs.import({ pem: privateKeyPem }), pair.private);

        const domains = ['example.com', 'www.example.com', '*.example.com'];
        const csrPem = await CSR.csr({ jwk: pair.private, domains, encoding: 'pem' });
        assert.deepEqual(CSR._info(csrPem), { subject: 'example.com', altnames: domains });
        const der = await CSR.csr({ jwk: pair.private, domains, encoding: 'der' });
        assert.deepEqual(CSR._info(Buffer.from(der).toString('base64url')), { subject: 'example.com', altnames: domains });

        const dir = fs.mkdtempSync(path.join(tmp, 'csr-'));
        const csrFile = path.join(dir, 'csr.pem');
        const keyFile = path.join(dir, 'key.pem');
        fs.writeFileSync(csrFile, csrPem);
        fs.writeFileSync(keyFile, privateKeyPem);
        // Throws if the CSR's self-signature does not verify.
        execFileSync('openssl', ['req', '-in', csrFile, '-noout', '-verify'], { stdio: 'ignore' });
        const certPem = selfSign(dir, keyFile, csrFile, domains.slice(0, 2), 30);

        const info = GreenlockUtils._certInfo(certPem);
        const native = new crypto.X509Certificate(certPem);
        assert.equal(info.expiresAt, Date.parse(native.validTo));
        assert.equal(info.issuedAt, Date.parse(native.validFrom));
        assert.equal(info.subject, 'example.com');
        assert.deepEqual(info.altnames, domains.slice(0, 2));
    });
}

it('reads certificates that expire after 2049', { skip: !hasOpenssl() && 'openssl not installed' }, async () => {
    // X.509 switches from UTCTime to GeneralizedTime in 2050.
    const pair = await Keypairs.generate({ kty: 'EC' });
    const dir = fs.mkdtempSync(path.join(tmp, 'far-'));
    fs.writeFileSync(path.join(dir, 'key.pem'), await Keypairs.export({ jwk: pair.private }));
    fs.writeFileSync(path.join(dir, 'csr.pem'), await CSR.csr({ jwk: pair.private, domains: ['far.example'], encoding: 'pem' }));
    const certPem = selfSign(dir, path.join(dir, 'key.pem'), path.join(dir, 'csr.pem'), ['far.example'], 12000);
    const info = GreenlockUtils._certInfo(certPem);
    assert.ok(new Date(info.expiresAt).getUTCFullYear() >= 2050);
    assert.equal(info.expiresAt, Date.parse(new crypto.X509Certificate(certPem).validTo));
});

it('computes RFC 7638 thumbprints with SHA-256', async () => {
    // RFC 7638, section 3.1.
    const jwk = {
        kty: 'RSA', e: 'AQAB', alg: 'RS256', kid: '2011-04-29',
        n: '0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw'
    };
    assert.equal(await Keypairs.thumbprint({ jwk }), 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs');
    // ACME key authorizations need SHA-256 for P-384 account keys too.
    const { public: pub } = await Keypairs.generate({ kty: 'EC', namedCurve: 'P-384' });
    const canonical = JSON.stringify({ crv: pub.crv, kty: 'EC', x: pub.x, y: pub.y });
    assert.equal(await Keypairs.thumbprint({ jwk: pub }), crypto.createHash('sha256').update(canonical).digest('base64url'));
});

for (const [alg, opts] of [['ES256', { kty: 'EC' }], ['ES384', { kty: 'EC', namedCurve: 'P-384' }], ['RS256', { kty: 'RSA' }]]) {
    it(`signs ACME JWS requests with ${alg}`, async () => {
        const { private: jwk } = await Keypairs.generate(opts);
        const jws = await Keypairs.signJws({ jwk, protected: { url: 'https://acme.test/new-order', nonce: 'n1', kid: 'https://acme.test/acct/1' },
            payload: Buffer.from('{"identifiers":[]}') });
        const header = JSON.parse(Buffer.from(jws.protected, 'base64url'));
        assert.equal(header.alg, alg);
        assert.equal(header.kid, 'https://acme.test/acct/1');
        const publicKey = crypto.createPublicKey(await Keypairs.export({ jwk, public: true }));
        assert.ok(crypto.verify('sha' + alg.slice(2), Buffer.from(jws.protected + '.' + jws.payload),
            { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(jws.signature, 'base64url')));
    });
}

it('signs external account bindings with HMAC', async () => {
    const secret = crypto.randomBytes(32).toString('base64url');
    const jws = await Keypairs.signJws({ secret, protected: { alg: 'HS256', kid: 'eab-1', url: 'https://acme.test/new-acct' },
        payload: Buffer.from('{"kty":"EC"}') });
    const expected = crypto.createHmac('sha256', Buffer.from(secret, 'base64url'))
        .update(jws.protected + '.' + jws.payload).digest('base64url');
    assert.equal(jws.signature, expected);
});

it('rejects certificates, encrypted keys and unsupported curves as keys', async () => {
    const certPem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
    await assert.rejects(Keypairs.import({ pem: certPem }), /unencrypted PEM private or public key/);
    await assert.rejects(Keypairs.import({ pem: '-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIIB\n-----END ENCRYPTED PRIVATE KEY-----' }),
        /unencrypted/);
    await assert.rejects(Keypairs.generate({ kty: 'EC', namedCurve: 'P-521' }), /P-256 or P-384/);
    const { public: pub } = await Keypairs.generate({ kty: 'EC' });
    await assert.rejects(Keypairs.export({ jwk: pub, format: 'pkcs8' }), /public keys export as 'spki'/);
});

it('stores and reads back a certificate with greenlock-store-fs', { skip: !hasOpenssl() && 'openssl not installed' }, async () => {
    const pair = await Keypairs.generate({ kty: 'EC' });
    const privkey = await Keypairs.export({ jwk: pair.private });
    const keyFile = path.join(tmp, 'store-key.pem');
    const certFile = path.join(tmp, 'store-cert.pem');
    fs.writeFileSync(keyFile, privkey);
    execFileSync('openssl', ['req', '-x509', '-key', keyFile, '-out', certFile, '-subj', '/CN=store.example',
        '-days', '30'], { stdio: 'ignore' });
    const cert = fs.readFileSync(certFile, 'utf8');

    const store = await plugins._loadStore({ module: 'greenlock-store-fs', basePath: path.join(tmp, 'greenlock.d') });
    const opts = { subject: 'store.example', altnames: ['store.example'], certificate: {} };
    await store.certificates.setKeypair({ ...opts, keypair: { privateKeyPem: privkey } });
    await store.certificates.set({ ...opts, pems: { cert, chain: cert, privkey } });

    const stored = await store.certificates.check(opts);
    assert.equal(stored.cert.trim(), cert.trim());
    const keypair = await store.certificates.checkKeypair(opts);
    assert.equal(keypair.privateKeyPem.trim(), privkey.trim());
});

it('writes private keys and account keys readable by the owner only', { skip: (process.platform === 'win32' && 'POSIX modes') || (!hasOpenssl() && 'openssl not installed') }, async () => {
    const pair = await Keypairs.generate({ kty: 'EC' });
    const privkey = await Keypairs.export({ jwk: pair.private });
    const keyFile = path.join(tmp, 'perm-key.pem');
    const certFile = path.join(tmp, 'perm-cert.pem');
    fs.writeFileSync(keyFile, privkey);
    execFileSync('openssl', ['req', '-x509', '-key', keyFile, '-out', certFile, '-subj', '/CN=perm.example',
        '-days', '30'], { stdio: 'ignore' });
    const cert = fs.readFileSync(certFile, 'utf8');
    const mode = file => fs.statSync(file).mode & 0o777;

    const base = path.join(tmp, 'perm.d');
    const store = await plugins._loadStore({ module: 'greenlock-store-fs', basePath: base });
    const opts = { subject: 'perm.example', altnames: ['perm.example'], certificate: {} };
    const write = async () => {
        await store.certificates.setKeypair({ ...opts, keypair: { privateKeyPem: privkey } });
        await store.certificates.set({ ...opts, pems: { cert, chain: cert, privkey } });
        await store.accounts.setKeypair({ ...opts, account: { id: 'acct-1' }, email: 'ops@example.com',
            keypair: { privateKeyJwk: pair.private } });
    };
    const files = () => {
        const out = [];
        (function find(dir) {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) find(p);
                else out.push(p);
            }
        })(base);
        return out;
    };

    await write();
    const live = path.dirname(files().find(f => path.basename(f) === 'privkey.pem'));
    // Files left readable by an earlier version get tightened on the next write.
    for (const f of files()) fs.chmodSync(f, 0o644);
    fs.writeFileSync(path.join(live, 'bundle.pem.bak'), 'old');
    fs.chmodSync(path.join(live, 'bundle.pem.bak'), 0o644);
    await write();

    assert.equal(mode(path.join(live, 'privkey.pem')), 0o600);
    assert.equal(mode(path.join(live, 'bundle.pem')), 0o600);
    assert.equal(mode(path.join(live, 'bundle.pem.bak')), 0o600);
    const accountFiles = files().filter(f => f.includes(path.sep + 'accounts' + path.sep));
    assert.equal(accountFiles.length, 1);
    assert.equal(mode(accountFiles[0]), 0o600);
    // Directories the store created for the account are owner-only.
    assert.equal(mode(path.dirname(accountFiles[0])), 0o700);
    // Public files keep the default mode.
    assert.notEqual(mode(path.join(live, 'cert.pem')) & 0o044, 0);
});

it('contacts only the ACME directory when the ACME client starts', async () => {
    // Upstream ACME.js registered maintainerEmail, timezone and locale with
    // api.rootprojects.org a few seconds after init (maintainers.js, removed).
    const ACME = require('../vendor/@root/acme/acme.js');
    const urls = [];
    const directory = {
        newNonce: 'https://acme.test/nonce', newAccount: 'https://acme.test/acct', newOrder: 'https://acme.test/order',
        revokeCert: 'https://acme.test/revoke', keyChange: 'https://acme.test/key', meta: { termsOfService: 'https://acme.test/tos' }
    };
    const acme = ACME.create({
        maintainerEmail: 'ops@example.com',
        packageAgent: 'roster-test/1.0',
        skipChallengeTest: true,
        __timeout: 1,
        __request: async opts => {
            urls.push(opts.url);
            return { statusCode: 200, headers: {}, body: directory };
        }
    });
    await acme.init('https://acme.test/directory');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(urls, ['https://acme.test/directory']);
});

// Upstream Greenlock threw away the staging URL, so `staging: true` ordered
// from production, and switched to staging only on ENV=DEV|STAG or --staging.
it('orders from the staging directory when, and only when, staging is set', async t => {
    const Greenlock = require('../vendor/greenlock/greenlock.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-staging-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const previousEnv = process.env.ENV;
    process.env.ENV = 'staging';
    process.argv.push('--staging');
    t.after(() => {
        process.argv.splice(process.argv.indexOf('--staging'), 1);
        if (previousEnv === undefined) delete process.env.ENV;
        else process.env.ENV = previousEnv;
    });

    const directoryFor = async staging => {
        const greenlock = Greenlock.create({
            maintainerEmail: 'ops@example.com', packageAgent: 'roster-test/1', packageRoot: root,
            configDir: path.join(root, `greenlock-${staging}.d`), staging, renew: false, notify() {}
        });
        let used = null;
        greenlock._acme = async (mconf, siteConf, directoryUrl) => {
            used = directoryUrl;
            throw new Error('stop before contacting the directory');
        };
        await assert.rejects(greenlock._order({}, { subject: 'example.com', altnames: ['example.com'] }), /stop before/);
        return used;
    };

    assert.equal(await directoryFor(true), 'https://acme-staging-v02.api.letsencrypt.org/directory');
    assert.equal(await directoryFor(false), 'https://acme-v02.api.letsencrypt.org/directory');
});
