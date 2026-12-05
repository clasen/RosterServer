'use strict';

// One place to create loggers, so every message from Roster and from its
// vendored certificate stack follows the same names and levels.
//
// Names: `roster` for Roster itself, `acme` for certificate issuance and
// renewal (Greenlock, the ACME client, the store and the challenges). lemonlog
// pads namespaces to a fixed width, so names must stay within 9 characters or
// they get cut and stop matching DEBUG patterns.
//
// Level: debug|info|warn|error|none, default `warn`, set with the Roster
// constructor's `logLevel` option (setLevel here). It applies to the whole
// process. Messages at or above the level are always printed. Lower ones stay
// available through the debug module's DEBUG variable (DEBUG=roster*,acme*).
// `none` silences everything, DEBUG included.

const lemonlog = require('lemonlog');

const LEVELS = ['debug', 'info', 'warn', 'error', 'none'];
const METHODS = ['debug', 'info', 'warn', 'error'];
const NAMES = ['roster', 'acme'];
const DEFAULT_LEVEL = 'warn';

let level = DEFAULT_LEVEL;
const loggers = new Map();

function apply(log) {
    const floor = LEVELS.indexOf(level);
    for (const method of METHODS) {
        // true: always printed. false: never. null: up to DEBUG, as the debug
        // module decides by default.
        log.loggers[method].enabled = level === 'none' ? false : (LEVELS.indexOf(method) >= floor ? true : null);
    }
}

function createLogger(name) {
    if (!NAMES.includes(name)) {
        throw new Error(`Unknown logger '${name}'; use one of: ${NAMES.join(', ')}`);
    }
    if (loggers.has(name)) return loggers.get(name);
    const log = lemonlog(name, 'debug');
    apply(log);
    loggers.set(name, log);
    return log;
}

function setLevel(value) {
    if (!LEVELS.includes(value)) {
        throw new TypeError(`logLevel must be one of ${LEVELS.join(', ')}; got ${JSON.stringify(value)}`);
    }
    level = value;
    for (const log of loggers.values()) apply(log);
}

module.exports = createLogger;
module.exports.setLevel = setLevel;
module.exports.getLevel = () => level;
module.exports.LEVELS = LEVELS;
