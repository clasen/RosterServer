'use strict';

// Logging goes through lib/log.js: `roster` and `acme` loggers, warn and error
// shown by default, ROSTER_LOG_LEVEL to change that, DEBUG still honored.
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const LOG = path.join(__dirname, '..', 'lib', 'log.js');

function run(env) {
    const script = `
        const roster = require(${JSON.stringify(LOG)})('roster');
        const acme = require(${JSON.stringify(LOG)})('acme');
        roster.debug('roster-debug'); roster.info('roster-info'); roster.warn('roster-warn'); roster.error('roster-error');
        acme.debug('acme-debug'); acme.info('acme-info'); acme.warn('acme-warn'); acme.error('acme-error');
    `;
    const childEnv = { ...process.env, ...env };
    for (const key of ['DEBUG', 'ROSTER_LOG_LEVEL']) if (!(key in env)) delete childEnv[key];
    const result = spawnSync(process.execPath, ['-e', script], { env: childEnv, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout + result.stderr;
    return ['debug', 'info', 'warn', 'error'].flatMap(l => ['roster', 'acme'].map(n => `${n}-${l}`)).filter(m => out.includes(m)).sort();
}

it('shows warnings and errors by default', () => {
    assert.deepEqual(run({}), ['acme-error', 'acme-warn', 'roster-error', 'roster-warn']);
});

it('follows ROSTER_LOG_LEVEL', () => {
    assert.deepEqual(run({ ROSTER_LOG_LEVEL: 'info' }), ['acme-error', 'acme-info', 'acme-warn', 'roster-error', 'roster-info', 'roster-warn']);
    assert.deepEqual(run({ ROSTER_LOG_LEVEL: 'error' }), ['acme-error', 'roster-error']);
    assert.equal(run({ ROSTER_LOG_LEVEL: 'debug' }).length, 8);
    assert.deepEqual(run({ ROSTER_LOG_LEVEL: 'none' }), []);
});

it('still prints lower levels selected with DEBUG, unless the level is none', () => {
    assert.deepEqual(run({ DEBUG: 'roster:*' }), ['acme-error', 'acme-warn', 'roster-debug', 'roster-error', 'roster-info', 'roster-warn']);
    assert.deepEqual(run({ DEBUG: '*', ROSTER_LOG_LEVEL: 'none' }), []);
});

it('ignores an unknown ROSTER_LOG_LEVEL and says so', () => {
    const result = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(LOG)})('roster').info('hidden')`],
        { env: { ...process.env, ROSTER_LOG_LEVEL: 'verbose', DEBUG: '' }, encoding: 'utf8' });
    const out = result.stdout + result.stderr;
    assert.match(out, /Ignoring ROSTER_LOG_LEVEL=verbose/);
    assert.doesNotMatch(out, /hidden/);
});

it('only creates the roster and acme loggers', () => {
    const createLogger = require('../lib/log.js');
    assert.throws(() => createLogger('greenlock-plugins'), /Unknown logger/);
    assert.equal(createLogger('roster'), createLogger('roster'));
});

it('routes every logger in the runtime code through lib/log.js', () => {
    const root = path.join(__dirname, '..');
    // CLI, tests and examples of the vendored packages never run in Roster.
    const skip = /[\\/](bin|tests|examples)[\\/]|demo\.js$|order\.js$|greenlock-express[\\/]config\.js$/;
    const files = [path.join(root, 'index.js')];
    const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(file);
            else if (file.endsWith('.js') && !skip.test(file) && file !== LOG) files.push(file);
        }
    };
    walk(path.join(root, 'lib'));
    walk(path.join(root, 'vendor'));
    const offenders = files.filter(file => /require\(['"]lemonlog['"]\)/.test(fs.readFileSync(file, 'utf8')));
    assert.deepEqual(offenders, []);
});
