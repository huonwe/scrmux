export function passkeysAvailable() {
    const host = window.location.hostname;
    return window.location.protocol === 'https:' && window.isSecureContext &&
        host.includes('.') && !/^\d+(\.\d+){3}$/.test(host) &&
        !host.includes(':') && !!window.PublicKeyCredential;
}

function decode(value) {
    const bytes = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bytes, c => c.charCodeAt(0));
}

function encode(value) {
    return btoa(String.fromCharCode(...new Uint8Array(value)))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function api(url, body) {
    const response = await fetch(url, body === undefined ? {} : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
}

function serialize(credential) {
    const response = credential.response;
    const result = {
        id: credential.id,
        rawId: encode(credential.rawId),
        type: credential.type,
        authenticatorAttachment: credential.authenticatorAttachment,
        clientExtensionResults: credential.getClientExtensionResults(),
        response: { clientDataJSON: encode(response.clientDataJSON) },
    };
    if (response.attestationObject) {
        result.response.attestationObject = encode(response.attestationObject);
        if (response.getTransports) result.response.transports = response.getTransports();
    } else {
        result.response.authenticatorData = encode(response.authenticatorData);
        result.response.signature = encode(response.signature);
        if (response.userHandle) result.response.userHandle = encode(response.userHandle);
    }
    return result;
}

export async function registerPasskey(name) {
    const options = (await api('/api/account/passkey/begin', { name })).publicKey;
    options.challenge = decode(options.challenge);
    options.user.id = decode(options.user.id);
    if (options.excludeCredentials) {
        options.excludeCredentials.forEach(item => { item.id = decode(item.id); });
    }
    const credential = await navigator.credentials.create({ publicKey: options });
    if (!credential) throw new Error('Passkey registration cancelled');
    await api('/api/account/passkey/finish', serialize(credential));
}

export async function loginWithPasskey(username) {
    const options = (await api('/api/passkey/login/begin', { username })).publicKey;
    options.challenge = decode(options.challenge);
    if (options.allowCredentials) {
        options.allowCredentials.forEach(item => { item.id = decode(item.id); });
    }
    const credential = await navigator.credentials.get({ publicKey: options });
    if (!credential) throw new Error('Passkey login cancelled');
    await api('/api/passkey/login/finish', serialize(credential));
}
