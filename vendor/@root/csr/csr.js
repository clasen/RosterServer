// Copyright 2018-present AJ ONeal. All rights reserved
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
'use strict';

// Rewritten (roster-server): the public key comes from the runtime's crypto as
// SubjectPublicKeyInfo DER and the request is signed with crypto.sign, so the
// only hand-written encoding left is the request structure itself, built with
// @root/asn1. Differences from upstream @root/csr 0.8.1:
// - The signature algorithm in the CSR matches the hash used: P-384 keys sign
//   with ecdsa-with-SHA384. Upstream declared ecdsa-with-SHA256 but signed with
//   SHA-384, so P-384 CSRs failed verification.
// - RSA CSRs always use sha256WithRSAEncryption, also for 3072 and 4096-bit
//   keys, where upstream declared SHA-256 but signed with SHA-384 or SHA-512.
// - CSR._info returns only subject and altnames, the fields ACME.js reads.

var crypto = require('crypto');
var ASN1 = require('../asn1/packer.js');
var Asn1Parser = require('../asn1/parser.js');
var Keypairs = require('../keypairs/keypairs.js');

var Asn1 = ASN1.Any;
var UInt = ASN1.UInt;
var BitStr = ASN1.BitStr;

var CSR = module.exports;

var OID = {
	commonName: '550403',
	subjectAltName: '551d11',
	extensionRequest: '2a864886f70d01090e',
	ecdsaWithSHA256: '2a8648ce3d040302',
	ecdsaWithSHA384: '2a8648ce3d040303',
	sha256WithRSAEncryption: '2a864886f70d01010b'
};

function hex(str) {
	return Buffer.from(str, 'utf8').toString('hex');
}

// { jwk | key | pem, domains, encoding: 'der' | 'pem' } => DER bytes or PEM string
CSR.csr = function (opts) {
	return CSR._prepare(opts).then(function (opts) {
		return CSR.create(opts).then(function (der) {
			return CSR._encode(opts, der);
		});
	});
};

CSR._prepare = function (opts) {
	return Promise.resolve().then(function () {
		if (!opts) {
			throw new Error('You must pass options with key and domains');
		}
		opts = JSON.parse(JSON.stringify(opts));
		if (!Array.isArray(opts.domains) || 0 === opts.domains.length) {
			throw new Error('You must pass options.domains as a non-empty array');
		}
		if (
			!opts.domains.every(function (d) {
				return 'string' === typeof d && d.length > 0;
			})
		) {
			throw new Error('You must pass options.domains as strings');
		}
		if (opts.jwk) {
			return opts;
		}
		if (opts.key && opts.key.kty) {
			opts.jwk = opts.key;
			return opts;
		}
		if (!opts.pem && !opts.key) {
			throw new Error('You must pass options.key as a JSON web key');
		}
		return Keypairs.import({ pem: opts.pem || opts.key }).then(function (jwk) {
			opts.jwk = jwk;
			return opts;
		});
	});
};

CSR._encode = function (opts, der) {
	if ('der' === (opts.encoding || '').toLowerCase()) {
		return der;
	}
	var b64 = Buffer.from(der).toString('base64').match(/.{1,64}/g).join('\n');
	return '-----BEGIN CERTIFICATE REQUEST-----\n' + b64 + '\n-----END CERTIFICATE REQUEST-----';
};

// { jwk, domains } => DER bytes of the signed request
CSR.create = function (opts) {
	return Promise.resolve().then(function () {
		var jwk = opts.jwk;
		if (!jwk || !jwk.d) {
			throw new Error('a private key is required to sign the request');
		}
		var bits = 'EC' === jwk.kty && 'P-384' === jwk.crv ? '384' : '256';
		var algorithm;
		if ('EC' === jwk.kty) {
			algorithm = Asn1('30', Asn1('06', '384' === bits ? OID.ecdsaWithSHA384 : OID.ecdsaWithSHA256));
		} else {
			algorithm = Asn1('30', Asn1('06', OID.sha256WithRSAEncryption), Asn1('05'));
		}
		var request = CSR.request({ jwk: jwk, domains: opts.domains, encoding: 'hex' });
		var alg = 'EC' === jwk.kty ? 'ES' + bits : 'RS256';
		return Keypairs.sign({ jwk: jwk, alg: alg, format: 'x509' }, Buffer.from(request, 'hex')).then(
			function (sig) {
				return Buffer.from(Asn1('30', request, algorithm, BitStr(Buffer.from(sig).toString('hex'))), 'hex');
			}
		);
	});
};

// CertificationRequestInfo (RFC 2986): version, subject CN, public key, and a
// subjectAltName extension request with every domain.
CSR.request = function (opts) {
	var jwk = Keypairs.neuter({ jwk: opts.jwk });
	var spki = crypto
		.createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, n: jwk.n, e: jwk.e }, format: 'jwk' })
		.export({ type: 'spki', format: 'der' })
		.toString('hex');
	var info = Asn1(
		'30',
		UInt('00'),
		Asn1('30', Asn1('31', Asn1('30', Asn1('06', OID.commonName), Asn1('0c', hex(opts.domains[0]))))),
		spki,
		Asn1(
			'a0',
			Asn1(
				'30',
				Asn1('06', OID.extensionRequest),
				Asn1(
					'31',
					Asn1(
						'30',
						Asn1(
							'30',
							Asn1('06', OID.subjectAltName),
							Asn1(
								'04',
								Asn1(
									'30',
									opts.domains
										.map(function (d) {
											return Asn1('82', hex(d));
										})
										.join('')
								)
							)
						)
					)
				)
			)
		)
	);
	if ('hex' === opts.encoding) {
		return info;
	}
	return Buffer.from(info, 'hex');
};

// DER, PEM or base64url CSR => { subject, altnames }
CSR._info = function (der) {
	if ('string' === typeof der && '-' === der[0]) {
		der = Buffer.from(der.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
	} else if ('string' === typeof der) {
		der = Buffer.from(der.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
	}
	var c = Asn1Parser.parse({ der: Uint8Array.from(der), verbose: true, json: false });
	if (3 !== c.children.length) {
		throw new Error("doesn't look like a certificate request: expected 3 parts");
	}
	var req = c.children[0];
	if (4 !== req.children.length) {
		throw new Error("doesn't look like a certificate request: expected 4 parts to request");
	}
	var str = function (bytes) {
		return Buffer.from(bytes).toString('utf8');
	};
	var oid = function (node) {
		return Buffer.from(node.value).toString('hex');
	};
	var subject = str(req.children[1].children[0].children[0].children[1].value);
	var altnames;
	req.children[3].children.forEach(function (attr) {
		if (OID.extensionRequest !== oid(attr.children[0])) {
			return;
		}
		attr.children[1].children[0].children.forEach(function (ext) {
			if (OID.subjectAltName !== oid(ext.children[0])) {
				return;
			}
			altnames = ext.children[1].children[0].children.map(function (name) {
				return str(name.value);
			});
		});
	});
	return { subject: subject, altnames: altnames };
};
