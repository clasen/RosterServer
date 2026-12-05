"use strict";

var U = module.exports;
var fs = require("fs");

// Added (roster-server): private keys, bundle.pem (which contains the private
// key) and account keys are readable by the owner only. Directories the store
// creates are owner-only too; existing directories are left as they are.
U.SECRET_FILE_MODE = 0o600;
U.DIR_MODE = 0o700;

// Tighten a file that may already exist before it is overwritten, so a key never
// lands in a file other users can read. Missing files are fine.
U._restrictFile = function restrictFile(pathname) {
    return fs.promises.chmod(pathname, U.SECRET_FILE_MODE).catch(function(err) {
        if ("ENOENT" !== err.code) {
            throw err;
        }
    });
};

U._mkdir = function mkdir(mkdirpAsync, dirname) {
    return mkdirpAsync({ name: dirname, mode: U.DIR_MODE });
};

// because not all file systems like '*' in a name (and they're scary)
U._tameWild = function tameWild(pathname, wild) {
    if (!wild) {
        return pathname;
    }
    var tame = wild.replace(/\*/g, "_");
    return pathname.replace(wild, tame);
};

U._tpl = function tpl(store, opts, str) {
    var server = ["directoryUrl", "serverDir", "server"];
    var env = ["env", "directoryUrl"];
    [
        ["basePath", "configDir"],
        server,
        ["subject", "hostname", "domain"],
        env
    ].forEach(function(group) {
        group.forEach(function(tmpl) {
            group.forEach(function(key) {
                var item = opts[key] || store.options[key];
                if ("string" !== typeof item) {
                    return;
                }

                if ("directoryUrl" === key) {
                    item = item.replace(/^https?:\/\//i, "");
                }
                if ("env" === tmpl) {
                    if (/staging/.test(item)) {
                        item = "staging";
                    } else if (/acme-v02/.test(item)) {
                        item = "live";
                    } else {
                        // item = item;
                    }
                }

                if (-1 === str.indexOf(":" + tmpl)) {
                    return;
                }
                str = str.replace(":" + tmpl, item);
            });
        });
    });
    return str;
};
