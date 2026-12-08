// CUSTOM: the 6-digit PIN that guards the AI helper's "Can also change the project" setting. Only its hash is kept.

/**
 * @param {string} pin - what was typed.
 * @returns {boolean} whether it is exactly six digits.
 */
const isValidPin = pin => /^\d{6}$/.test(pin);

/**
 * @param {string} pin - a six-digit PIN.
 * @returns {Promise<string>} its SHA-256 hash, as hex.
 */
const hashPin = async pin => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pin));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
};

export {hashPin, isValidPin};
