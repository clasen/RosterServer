// Copyright 2016-2018 AJ ONeal. All rights reserved
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
'use strict';

// Patched (roster-server): upstream fell back to require('ursa') and
// require('node-forge') when crypto.generateKeyPairSync was missing. Those would
// resolve from the host application's node_modules and generate private keys
// outside of Node's crypto. Every supported runtime has generateKeyPairSync.
module.exports = function (bitlen, exp) {
	bitlen = parseInt(bitlen, 10) || 2048;
	exp = parseInt(exp, 10) || 65537;
	return require('./generate-privkey-node.js')(bitlen, exp);
};

if (require.main === module) {
	var keypair = module.exports(2048, 0x10001);
	console.info(keypair.privateKeyPem);
}
