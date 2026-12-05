'use strict';

// Greenlock's ACME client must complete HTTP exchanges on Node and Bun: run with `pnpm test` and `pnpm test:bun`.
const { it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const Greenlock = require('../vendor/greenlock/greenlock.js');
const GreenlockUtils = require('../vendor/greenlock/utils.js');

let server;
let directoryUrl;
let packageRoot;
before(async () => {
    packageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-acme-request-'));
    server = http.createServer((req, res) => {
        const base = `http://127.0.0.1:${server.address().port}`;
        res.writeHead(200, { 'Content-Type': 'application/json', 'Replay-Nonce': 'nonce-1' });
        res.end(JSON.stringify({
            newNonce: `${base}/nonce`, newAccount: `${base}/acct`, newOrder: `${base}/order`,
            revokeCert: `${base}/revoke`, keyChange: `${base}/key`, meta: { termsOfService: `${base}/tos` }
        }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    directoryUrl = `http://127.0.0.1:${server.address().port}/directory`;
});
after(() => {
    server.close();
    fs.rmSync(packageRoot, { recursive: true, force: true });
});

function createGreenlock() {
    fs.writeFileSync(path.join(packageRoot, 'package.json'), JSON.stringify({ name: 'acme-request-test', version: '1.0.0' }));
    return Greenlock.create({
        packageRoot,
        configDir: path.join(packageRoot, 'greenlock.d'),
        maintainerEmail: 'ops@example.com',
        renew: false,
        notify() {}
    });
}

it('reads the ACME directory without touching the sent request headers', async t => {
    // The maintainer MX check would otherwise depend on the network's DNS.
    t.mock.method(GreenlockUtils, '_validMx', async () => [{ exchange: 'mx.example.com', priority: 10 }]);
    const greenlock = createGreenlock();
    const acme = await greenlock._acme({}, {}, directoryUrl);
    assert.equal(acme._tos, `http://127.0.0.1:${server.address().port}/tos`);
});

it('keeps the process running when the maintainer MX lookup fails', async t => {
    const lookup = t.mock.method(GreenlockUtils, '_validMx', async () => {
        throw Object.assign(new Error('queryMx ENOTFOUND example.com'), { code: 'ENOTFOUND' });
    });
    const exit = t.mock.method(process, 'exit', () => {});
    createGreenlock();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(lookup.mock.callCount(), 1);
    assert.equal(exit.mock.callCount(), 0);
});
