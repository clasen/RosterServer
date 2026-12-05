var DIR = module.exports;
var log = require('../../../lib/log.js')('acme');

DIR._getDirectoryUrl = function(dirUrl, domain) {
    var liveUrl = 'https://acme-v02.api.letsencrypt.org/directory';
    dirUrl = DIR._getDefaultDirectoryUrl(dirUrl, '', domain);
    if (!dirUrl) {
        dirUrl = liveUrl;
        if (!DIR._shownDirectoryUrl) {
            DIR._shownDirectoryUrl = true;
            log.info('ACME directory URL:', dirUrl);
        }
    }
    return dirUrl;
};

// Handle staging URLs, pebble test server, etc
// Patched (roster-server): staging comes only from the `staging` option.
// Upstream also switched on ENV=DEV|STAG and a --staging argument.
DIR._getDefaultDirectoryUrl = function(dirUrl, staging, domain) {
    var stagingUrl = 'https://acme-staging-v02.api.letsencrypt.org/directory';
    var stagingRe = /(^http:|staging|^127\.0\.|^::|localhost)/;

    if (staging || stagingRe.test(dirUrl)) {
        if (!stagingRe.test(dirUrl)) {
            dirUrl = stagingUrl;
        }
        log.info('Staging ACME directory:', dirUrl);
        log.warn('Staging mode: fake certificates for testing only', domain);
    }

    return dirUrl;
};

DIR._shownDirectoryUrl = false;
