'use strict';

// One place to create loggers, so every message from Roster and from its
// vendored certificate stack follows the same names and levels.
//
// Names: `roster` for Roster itself, `acme` for certificate issuance and
// renewal (Greenlock, the ACME client, the store and the challenges). lemonlog
// pads namespaces to a fixed width, so names must stay within 9 characters or
// they get cut and stop matching DEBUG patterns.
//
// Levels: ROSTER_LOG_LEVEL=debug|info|warn|error|none, default `warn`.
// Messages at or above the level are always printed. Lower ones stay available
// through the debug module's DEBUG variable (DEBUG=roster*,acme*), as before.
// `none` silences everything, DEBUG included.

const lemonlog = require('lemonlog');

const LEVELS = ['debug', 'info', 'warn', 'error', 'none'];
const NAMES = ['roster', 'acme'];
const DEFAULT_LEVEL = 'warn';

const raw = String(process.env.ROSTER_LOG_LEVEL ?? '').trim().toLowerCase();
const level = LEVELS.includes(raw) ? raw : DEFAULT_LEVEL;
const loggers = new Map();

function createLogger(name) {
    if (!NAMES.includes(name)) {
        throw new Error(`Unknown logger '${name}'; use one of: ${NAMES.join(', ')}`);
    }
    if (loggers.has(name)) return loggers.get(name);

    const log = lemonlog(name, level === 'none' ? 'none' : 'debug');
    if (level !== 'none') {
        const floor = LEVELS.indexOf(level);
        for (const method of ['debug', 'info', 'warn', 'error']) {
            if (LEVELS.indexOf(method) >= floor) log.loggers[method].enabled = true;
        }
    }
    loggers.set(name, log);
    return log;
}

if (raw && !LEVELS.includes(raw)) {
    createLogger('roster').warn(`Ignoring ROSTER_LOG_LEVEL=${raw}; use ${LEVELS.join(', ')}. Using ${DEFAULT_LEVEL}`);
}

module.exports = createLogger;
module.exports.level = level;
module.exports.LEVELS = LEVELS;
