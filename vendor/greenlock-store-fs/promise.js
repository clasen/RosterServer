"use strict";

// Patched (roster-server): upstream assigned util.promisify onto the global
// Promise and fell back to require("bluebird"), which would resolve from the
// host application's node_modules. Native promises only, no global mutation.
var util = require("util");

module.exports = {
    promisify: util.promisify,
    all: function(list) {
        return Promise.all(list);
    },
    resolve: function(value) {
        return Promise.resolve(value);
    },
    reject: function(err) {
        return Promise.reject(err);
    }
};
