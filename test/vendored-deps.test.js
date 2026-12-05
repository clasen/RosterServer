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
const PEM = require('../vendor/@root/pem/index.js');
const certInfo = require('../vendor/cert-info/index.js');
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

for (const kty of ['EC', 'RSA']) {
    it(`generates a ${kty} key, a CSR and reads the issued certificate`, { skip: !hasOpenssl() && 'openssl not installed' }, async () => {
        const pair = await Keypairs.generate({ kty });
        const privateKeyPem = await Keypairs.export({ jwk: pair.private });
        // The exported key must be usable by the runtime's own crypto.
        const nativeKey = crypto.createPrivateKey(privateKeyPem);
        assert.equal(nativeKey.asymmetricKeyType, kty === 'EC' ? 'ec' : 'rsa');

        const domains = ['example.com', 'www.example.com'];
        const csrPem = await CSR.csr({ jwk: pair.private, domains, encoding: 'pem' });
        assert.match(csrPem, /-----BEGIN CERTIFICATE REQUEST-----/);
        assert.ok(PEM.parseBlock(csrPem).bytes.length > 0);

        const dir = fs.mkdtempSync(path.join(tmp, kty + '-'));
        fs.writeFileSync(path.join(dir, 'csr.pem'), csrPem);
        fs.writeFileSync(path.join(dir, 'key.pem'), privateKeyPem);
        execFileSync('openssl', ['req', '-in', path.join(dir, 'csr.pem'), '-noout', '-verify'], { stdio: 'ignore' });
        // A SAN extension makes it an X.509 v3 certificate, the shape ACME CAs issue and cert-info expects.
        fs.writeFileSync(path.join(dir, 'ext.cnf'), 'subjectAltName=' + domains.map(d => 'DNS:' + d).join(',') + '\n');
        execFileSync('openssl', ['x509', '-req', '-in', path.join(dir, 'csr.pem'), '-signkey', path.join(dir, 'key.pem'),
            '-extfile', path.join(dir, 'ext.cnf'), '-days', '30', '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore' });
        const certPem = fs.readFileSync(path.join(dir, 'cert.pem'), 'utf8');

        const info = certInfo.info(certPem);
        const native = new crypto.X509Certificate(certPem);
        assert.equal(info.expiresAt, Date.parse(native.validTo));
        assert.equal(info.issuedAt, Date.parse(native.validFrom));
        assert.equal(info.subject, 'example.com');
    });
}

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
