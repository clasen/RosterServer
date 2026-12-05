// Copyright 2016-2018 AJ ONeal. All rights reserved
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
'use strict';

// Rewritten (roster-server) on the runtime's crypto module. Upstream encoded and
// parsed keys with its own ASN.1, X.509 and PEM code (@root/x509, @root/pem);
// here Node or Bun reads and writes every key. This keeps the part of the
// @root/keypairs 0.10.3 API that ACME.js, CSR.js and Greenlock call, with the
// same JWK shapes and the same PEM formats, so stored keys and certificates
// keep working. Differences from upstream:
// - Thumbprints always use SHA-256, as RFC 7638 and ACME (RFC 8555) require.
//   Upstream used SHA-384 for P-384 keys, which broke challenges for P-384
//   account keys.
// - signJws supports HMAC (`secret`) for ACME external account binding;
//   upstream threw.
// - parse, parseOrGenerate, signJwt and SSH keys are not provided.

var crypto = require('crypto');

var Keypairs = module.exports;

var CURVES = ['P-256', 'P-384'];
var PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi'];

function b64url(buf) {
	return Buffer.from(buf)
		.toString('base64')
		.replace(/=+$/, '')
		.replace(/\+/g, '-')
		.replace(/\//g, '_');
}

function fromB64url(str) {
	return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function toBuffer(data) {
	if ('string' === typeof data) {
		return Buffer.from(data, 'utf8');
	}
	if (data instanceof ArrayBuffer) {
		return Buffer.from(new Uint8Array(data));
	}
	if (ArrayBuffer.isView(data)) {
		return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
	}
	throw new Error('payload must be a string, Buffer or Uint8Array');
}

// Only the members a KeyObject reads, so extras such as kid, use or alg don't
// get in the way of importing.
function keyMembers(jwk) {
	var names;
	if ('EC' === jwk.kty) {
		names = ['kty', 'crv', 'x', 'y', 'd'];
	} else if ('RSA' === jwk.kty) {
		names = ['kty', 'n', 'e'].concat(PRIVATE_MEMBERS);
	} else {
		throw new Error("unsupported key type '" + jwk.kty + "': use 'EC' or 'RSA'");
	}
	var out = {};
	names.forEach(function (k) {
		if ('undefined' !== typeof jwk[k] && null !== jwk[k]) {
			out[k] = jwk[k];
		}
	});
	return out;
}

function checkJwk(jwk) {
	if (!jwk || 'object' !== typeof jwk || !jwk.kty) {
		throw new Error('must pass { jwk: jwk } as a JSON object');
	}
	if ('EC' === jwk.kty && -1 === CURVES.indexOf(jwk.crv)) {
		throw new Error("EC keys must use P-256 or P-384, not '" + jwk.crv + "'");
	}
}

function privateKeyObject(jwk) {
	checkJwk(jwk);
	if (!jwk.d) {
		throw new Error('a private key is required');
	}
	return crypto.createPrivateKey({ key: keyMembers(jwk), format: 'jwk' });
}

function publicKeyObject(jwk) {
	checkJwk(jwk);
	return crypto.createPublicKey({ key: Keypairs.neuter({ jwk: keyMembers(jwk) }), format: 'jwk' });
}

function toJwk(keyObject) {
	var jwk = keyObject.export({ format: 'jwk' });
	// Field order of the JWKs upstream produced.
	var order = 'EC' === jwk.kty ? ['kty', 'crv', 'd', 'x', 'y'] : ['kty', 'n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi'];
	var out = {};
	order.forEach(function (k) {
		if (jwk[k]) {
			out[k] = jwk[k];
		}
	});
	checkJwk(out);
	return out;
}

Keypairs.generate = function (opts) {
	opts = opts || {};
	var kty = opts.kty || opts.type || 'EC';
	return new Promise(function (resolve, reject) {
		var type;
		var options;
		if (/^EC/i.test(kty)) {
			type = 'ec';
			options = { namedCurve: opts.namedCurve || opts.crv || 'P-256' };
			if (-1 === CURVES.indexOf(options.namedCurve)) {
				throw new Error("EC keys must use P-256 or P-384, not '" + options.namedCurve + "'");
			}
		} else if (/^RSA$/i.test(kty)) {
			type = 'rsa';
			options = { modulusLength: opts.modulusLength || 2048, publicExponent: opts.publicExponent || 0x10001 };
		} else {
			throw new Error("'" + kty + "' is not a supported key type: use 'EC' or 'RSA'");
		}
		crypto.generateKeyPair(type, options, function (err, publicKey, privateKey) {
			if (err) {
				reject(err);
				return;
			}
			resolve({ private: toJwk(privateKey), public: toJwk(publicKey) });
		});
	}).then(function (pair) {
		return Keypairs.thumbprint({ jwk: pair.public }).then(function (thumb) {
			pair.private.kid = thumb;
			pair.public.kid = thumb;
			return pair;
		});
	});
};

// { pem, public } => JWK, private if the PEM holds a private key
Keypairs.import = function (opts) {
	return Promise.resolve()
		.then(function () {
			if (!opts || 'string' !== typeof opts.pem) {
				throw new Error('must pass { pem: pem } as a string');
			}
			var label = (opts.pem.match(/-----BEGIN ([A-Z0-9 ]+)-----/) || [])[1];
			if (!label || !/(PRIVATE|PUBLIC) KEY$/.test(label) || /ENCRYPTED/.test(label)) {
				throw new Error('expected an unencrypted PEM private or public key');
			}
			var jwk = /PRIVATE/.test(label) ? toJwk(crypto.createPrivateKey(opts.pem)) : toJwk(crypto.createPublicKey(opts.pem));
			if (opts.public) {
				jwk = Keypairs.neuter({ jwk: jwk });
			}
			return jwk;
		})
		.then(function (jwk) {
			return Keypairs.thumbprint({ jwk: jwk }).then(function (thumb) {
				jwk.kid = thumb;
				return jwk;
			});
		});
};

// { jwk, public, format } => PEM without a trailing newline. Default formats, as upstream:
// EC private SEC1, EC public SPKI, RSA private PKCS#1, RSA public PKCS#1.
// `format: 'pkcs8'` for private keys, 'spki' or 'pkix' for public keys.
Keypairs.export = function (opts) {
	return Promise.resolve().then(function () {
		if (!opts) {
			throw new Error('must pass { jwk: jwk } as a JSON object');
		}
		var jwk = opts.jwk;
		checkJwk(jwk);
		var format = opts.format;
		var isPublic = opts.public || !jwk.d || 'spki' === format || 'pkix' === format;
		if (isPublic) {
			if (!format || 'pkcs1' === format) {
				format = 'EC' === jwk.kty ? 'spki' : 'pkcs1';
			} else if ('pkix' === format) {
				format = 'spki';
			}
			if ('spki' !== format && !('pkcs1' === format && 'RSA' === jwk.kty)) {
				throw new Error("public keys export as 'spki'" + ('RSA' === jwk.kty ? " or 'pkcs1'" : '') + ", not '" + format + "'");
			}
			return publicKeyObject(jwk).export({ type: format, format: 'pem' }).trimEnd();
		}
		if (!format) {
			format = 'EC' === jwk.kty ? 'sec1' : 'pkcs1';
		}
		if ('pkcs8' !== format && format !== ('EC' === jwk.kty ? 'sec1' : 'pkcs1')) {
			throw new Error("private keys export as 'pkcs8' or '" + ('EC' === jwk.kty ? 'sec1' : 'pkcs1') + "', not '" + format + "'");
		}
		return privateKeyObject(jwk).export({ type: format, format: 'pem' }).trimEnd();
	});
};

// A copy of the JWK without its private members.
Keypairs.neuter = function (opts) {
	var jwk = {};
	Object.keys(opts.jwk).forEach(function (k) {
		if ('undefined' === typeof opts.jwk[k] || -1 !== PRIVATE_MEMBERS.indexOf(k)) {
			return;
		}
		jwk[k] = JSON.parse(JSON.stringify(opts.jwk[k]));
	});
	return jwk;
};

// RFC 7638 JWK thumbprint, base64url SHA-256.
Keypairs.thumbprint = function (opts) {
	return Promise.resolve()
		.then(function () {
			if (opts.jwk) {
				return opts.jwk;
			}
			if (opts.kty) {
				return opts;
			}
			return Keypairs.import({ pem: opts.pem });
		})
		.then(function (jwk) {
			var canonical;
			if ('EC' === jwk.kty) {
				canonical = { crv: jwk.crv, kty: 'EC', x: jwk.x, y: jwk.y };
			} else if ('RSA' === jwk.kty) {
				canonical = { e: jwk.e, kty: 'RSA', n: jwk.n };
			} else {
				throw new Error("unsupported key type '" + jwk.kty + "'");
			}
			return b64url(crypto.createHash('sha256').update(JSON.stringify(canonical)).digest());
		});
};

Keypairs.publish = function (opts) {
	if (!opts || 'object' !== typeof opts.jwk || !opts.jwk.kty) {
		throw new Error('invalid jwk: ' + JSON.stringify(opts && opts.jwk));
	}
	var jwk = Keypairs.neuter(opts);
	if (!jwk.exp) {
		if (opts.exp) {
			jwk.exp = setTime(opts.exp);
		} else if (opts.expiresIn) {
			jwk.exp = Math.round(Date.now() / 1000) + opts.expiresIn;
		} else if (opts.expiresAt) {
			jwk.exp = opts.expiresAt;
		}
	} else {
		jwk.exp = setTime(jwk.exp);
	}
	if (!jwk.use && false !== jwk.use) {
		jwk.use = 'sig';
	}
	if (jwk.kid) {
		return Promise.resolve(jwk);
	}
	return Keypairs.thumbprint({ jwk: jwk }).then(function (thumb) {
		jwk.kid = thumb;
		return jwk;
	});
};

Keypairs._getBits = function (opts) {
	if (opts.alg) {
		return opts.alg.replace(/[a-z\-]/gi, '');
	}
	if (opts.protected && opts.protected.alg) {
		return opts.protected.alg.replace(/[a-z\-]/gi, '');
	}
	// Same choice as upstream: by curve, or by RSA modulus size in bytes.
	var jwk = opts.jwk || {};
	var len = Math.floor((jwk.n || '').length * 0.75);
	if (/521/.test(jwk.crv) || len >= 511) {
		return '512';
	}
	if (/384/.test(jwk.crv) || len >= 383) {
		return '384';
	}
	return '256';
};

// Sign with the private JWK. EC signatures are raw r||s for JWS, or DER with
// `format: 'x509'` (as in a CSR). RSA signatures are PKCS#1 v1.5.
Keypairs.sign = function (opts, payload) {
	return Promise.resolve().then(function () {
		var key = privateKeyObject(opts.jwk);
		var ec = 'EC' === opts.jwk.kty;
		return crypto.sign('sha' + Keypairs._getBits(opts), toBuffer(payload), {
			key: key,
			dsaEncoding: ec && !/x509|asn1/i.test(opts.format || '') ? 'ieee-p1363' : 'der'
		});
	});
};

// Flattened JWS: { protected, payload, signature }, all base64url.
Keypairs.signJws = function (opts) {
	return Promise.resolve()
		.then(function () {
			if (opts.jwk || opts.secret) {
				return opts.jwk;
			}
			return Keypairs.import({ pem: opts.pem }).then(function (jwk) {
				opts.jwk = jwk;
				return jwk;
			});
		})
		.then(function (jwk) {
			return jwk ? Keypairs.thumbprint({ jwk: jwk }) : null;
		})
		.then(function (thumb) {
			var protect = opts.protected;
			var protected64 = '';
			if (false !== protect) {
				protect = protect || {};
				if (!protect.alg) {
					if (opts.secret) {
						protect.alg = 'HS256';
					} else {
						protect.alg = (opts.jwk.alg) || ('RSA' === opts.jwk.kty ? 'RS' : 'ES') + Keypairs._getBits({ jwk: opts.jwk });
					}
				}
				// A kid unless it is `false` or the header carries the key itself.
				if (!protect.kid) {
					if (false === protect.kid) {
						protect.kid = undefined;
					} else if (!protect.jwk && thumb) {
						protect.kid = thumb;
					}
				}
				protected64 = b64url(JSON.stringify(protect));
			}

			var payload = opts.payload;
			if (
				payload &&
				'string' !== typeof payload &&
				'undefined' === typeof payload.byteLength &&
				'undefined' === typeof payload.buffer
			) {
				payload = JSON.stringify(payload);
			}
			var payload64 = b64url(toBuffer(payload || ''));
			var msg = protected64 + '.' + payload64;

			var signature;
			if (opts.secret) {
				// ACME external account binding: the CA hands out a base64url HMAC key.
				var alg = (protect && protect.alg) || 'HS256';
				if (!/^HS(256|384|512)$/.test(alg)) {
					throw new Error("external account binding needs HS256, HS384 or HS512, not '" + alg + "'");
				}
				signature = Promise.resolve(
					crypto.createHmac('sha' + alg.slice(2), fromB64url(opts.secret)).update(msg).digest()
				);
			} else {
				signature = Keypairs.sign({ jwk: opts.jwk, alg: protect && protect.alg }, msg);
			}
			return signature.then(function (buf) {
				return { protected: protected64, payload: payload64, signature: b64url(buf) };
			});
		});
};

Keypairs._b64url = b64url;

function setTime(time) {
	if ('number' === typeof time) {
		return time;
	}
	var t = String(time).match(/^(\-?\d+)([dhms])$/i);
	if (!t) {
		throw new Error(
			"'" + time + "' should be datetime in seconds or human-readable format (i.e. 3d, 1h, 15m, 30s)"
		);
	}
	var mult = { d: 86400, h: 3600, m: 60, s: 1 }[t[2].toLowerCase()];
	return Math.round(Date.now() / 1000) + mult * parseInt(t[1], 10);
}
