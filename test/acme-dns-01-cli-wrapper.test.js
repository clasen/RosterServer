'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert');
const wrapper = require('../vendor/acme-dns-01-cli-wrapper.js');

function buildChallengeOpts() {
    return {
        challenge: {
            altname: '*.example.com',
            dnsHost: '_acme-challenge.example.com',
            dnsAuthorization: 'test-token'
        }
    };
}

function manualChallenger(extra = {}) {
    return wrapper.create({
        verifyDnsBeforeContinue: false,
        propagationDelay: 0,
        dryRunDelay: 0,
        ...extra
    });
}

describe('acme-dns-01-cli-wrapper manual DNS-01', () => {
    const originalFetch = global.fetch;
    const originalLinodeApiKey = process.env.LINODE_API_KEY;

    afterEach(() => {
        global.fetch = originalFetch;
        if (originalLinodeApiKey === undefined) delete process.env.LINODE_API_KEY;
        else process.env.LINODE_API_KEY = originalLinodeApiKey;
    });

    it('remembers the presented token for get()', async () => {
        const challenger = manualChallenger();
        await challenger.set(buildChallengeOpts());
        const got = await challenger.get({ challenge: { altname: '*.example.com' } });
        assert.strictEqual(got.dnsAuthorization, 'test-token');
        assert.strictEqual(got.dnsHost, '_acme-challenge.example.com');
        assert.strictEqual(await challenger.get({ challenge: { altname: 'other.example.com' } }), null);
    });

    it('calls no DNS provider API, even with old provider settings', async () => {
        process.env.LINODE_API_KEY = 'leftover-key';
        let fetchCalls = 0;
        global.fetch = async () => {
            fetchCalls += 1;
            return { ok: true, status: 200, json: async () => ({}) };
        };

        const challenger = manualChallenger({ provider: 'linode', linodeApiKey: 'fake-token' });
        await challenger.set(buildChallengeOpts());
        await challenger.remove(buildChallengeOpts());
        assert.strictEqual(fetchCalls, 0);
    });

    it('derives the zone from the challenge host', async () => {
        const challenger = manualChallenger();
        assert.deepStrictEqual(await challenger.zones({ dnsHost: '_acme-challenge.sub.example.com' }), ['sub.example.com']);
        assert.deepStrictEqual(await challenger.zones({}), []);
    });
});
