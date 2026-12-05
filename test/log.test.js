'use strict';

// Logging goes through lib/log.js: `roster` and `acme` loggers, warn and error
// shown by default, the `logLevel` option to change that, DEBUG still honored.
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const LOG = path.join(__dirname, '..', 'lib', 'log.js');
const INDEX = path.join(__dirname, '..', 'index.js');

// Runs `setup` in a fresh process, then logs one message per logger and level.
function run(setup = '', env = {}) {
    const script = `
        const logging = require(${JSON.stringify(LOG)});
        const roster = logging('roster');
        const acme = logging('acme');
        ${setup}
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

const level = l => `logging.setLevel(${JSON.stringify(l)});`;

it('shows warnings and errors by default', () => {
    assert.deepEqual(run(), ['acme-error', 'acme-warn', 'roster-error', 'roster-warn']);
});

it('follows the level, also for loggers created before it was set', () => {
    assert.deepEqual(run(level('info')), ['acme-error', 'acme-info', 'acme-warn', 'roster-error', 'roster-info', 'roster-warn']);
    assert.deepEqual(run(level('error')), ['acme-error', 'roster-error']);
    assert.equal(run(level('debug')).length, 8);
    assert.deepEqual(run(level('none')), []);
    assert.deepEqual(run(level('none') + level('warn')), ['acme-error', 'acme-warn', 'roster-error', 'roster-warn']);
});

it('takes the level from the Roster constructor', () => {
    const setup = `const Roster = require(${JSON.stringify(INDEX)}); new Roster({ local: true, logLevel: 'error' });`;
    assert.deepEqual(run(setup), ['acme-error', 'roster-error']);
    assert.throws(() => new (require('../index.js'))({ local: true, logLevel: 'verbose' }), /logLevel must be one of/);
});

it('ignores ROSTER_LOG_LEVEL', () => {
    assert.deepEqual(run('', { ROSTER_LOG_LEVEL: 'debug' }), ['acme-error', 'acme-warn', 'roster-error', 'roster-warn']);
});

it('still prints lower levels selected with DEBUG, unless the level is none', () => {
    assert.deepEqual(run('', { DEBUG: 'roster:*' }), ['acme-error', 'acme-warn', 'roster-debug', 'roster-error', 'roster-info', 'roster-warn']);
    assert.deepEqual(run(level('error'), { DEBUG: 'acme:*' }), ['acme-debug', 'acme-error', 'acme-info', 'acme-warn', 'roster-error']);
    assert.deepEqual(run(level('none'), { DEBUG: '*' }), []);
});

it('reads no ROSTER_ environment variables', () => {
    const root = path.join(__dirname, '..');
    const files = [path.join(root, 'index.js'), path.join(root, 'vendor', 'acme-dns-01-cli-wrapper.js'),
        ...fs.readdirSync(path.join(root, 'lib')).map(f => path.join(root, 'lib', f))];
    const offenders = files.filter(file => /process\.env\b[^\n]*ROSTER_/.test(fs.readFileSync(file, 'utf8')));
    assert.deepEqual(offenders, []);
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
