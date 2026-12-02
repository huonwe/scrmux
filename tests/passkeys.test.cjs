const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('passkey UI enforces HTTPS domain and serializes WebAuthn ceremonies', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../public/static/passkeys.js'), 'utf8');
    const module = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
    globalThis.window = { location: { protocol: 'https:', hostname: 'example.test' }, isSecureContext: true, PublicKeyCredential: class {} };
    assert.equal(module.passkeysAvailable(), true);
    for (const [protocol, hostname] of [['http:', 'example.test'], ['https:', '127.0.0.1'], ['https:', 'localhost']]) {
        window.location = { protocol, hostname };
        assert.equal(module.passkeysAvailable(), false);
    }

    const requests = [];
    globalThis.fetch = async (url, options) => {
        requests.push({ url, body: JSON.parse(options.body) });
        const optionsResponse = url.endsWith('/begin') ? {
            publicKey: {
                challenge: 'AQID',
                user: { id: 'BAUG' },
                excludeCredentials: [{ id: 'BwgJ', type: 'public-key' }],
                allowCredentials: [{ id: 'BwgJ', type: 'public-key' }],
            },
        } : {};
        return { ok: true, json: async () => optionsResponse };
    };
    const bytes = (...values) => Uint8Array.from(values).buffer;
    const credential = {
        id: 'BwgJ', rawId: bytes(7, 8, 9), type: 'public-key',
        authenticatorAttachment: 'platform', getClientExtensionResults: () => ({}),
        response: { clientDataJSON: bytes(1, 2), attestationObject: bytes(3, 4), getTransports: () => ['internal'] },
    };
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
        credentials: {
            create: async ({ publicKey }) => {
                assert.deepEqual([...publicKey.challenge], [1, 2, 3]);
                assert.deepEqual([...publicKey.user.id], [4, 5, 6]);
                assert.deepEqual([...publicKey.excludeCredentials[0].id], [7, 8, 9]);
                return credential;
            },
            get: async ({ publicKey }) => {
                assert.deepEqual([...publicKey.allowCredentials[0].id], [7, 8, 9]);
                return { ...credential, response: {
                    clientDataJSON: bytes(1, 2), authenticatorData: bytes(3, 4),
                    signature: bytes(5, 6), userHandle: bytes(7, 8),
                } };
            },
        },
    } });
    await module.registerPasskey('My key');
    assert.deepEqual(requests[0].body, { name: 'My key' });
    assert.equal(requests[1].body.response.attestationObject, 'AwQ');
    assert.deepEqual(requests[1].body.response.transports, ['internal']);
    await module.loginWithPasskey('admin');
    assert.deepEqual(requests[2].body, { username: 'admin' });
    assert.equal(requests[3].body.response.signature, 'BQY');
    assert.equal(requests[3].body.response.userHandle, 'Bwg');
});
