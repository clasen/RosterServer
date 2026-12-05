'use strict';

// Added (roster-server): greenlock loads its store, challenge and manager
// plugins by npm name, and those names are also persisted in config files.
// Map the names of the plugins vendored under vendor/ to their local copies so
// they never resolve from node_modules. Any other name is required as given.
var path = require('path');

var VENDOR = path.join(__dirname, '..', '..');

var ALIASES = {
    '@greenlock/manager': path.join(VENDOR, '@greenlock', 'manager', 'manager.js'),
    'greenlock-manager-fs': path.join(VENDOR, 'greenlock-manager-fs', 'manager.js'),
    'greenlock-store-fs': path.join(VENDOR, 'greenlock-store-fs', 'index.js'),
    'acme-http-01-standalone': path.join(VENDOR, 'acme-http-01-standalone', 'index.js'),
    'acme-dns-01-cli': path.join(VENDOR, 'acme-dns-01-cli', 'index.js')
};

function resolve(modname) {
    if ('string' === typeof modname && Object.prototype.hasOwnProperty.call(ALIASES, modname)) {
        return ALIASES[modname];
    }
    return modname;
}

module.exports = { ALIASES: ALIASES, resolve: resolve };
