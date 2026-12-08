/* eslint-env jest */
import {webcrypto} from 'crypto';
import {TextEncoder} from 'util';
import {hashPin, isValidPin} from '../../../src/lib/customized/ai-edit-pin';

describe('ai edit PIN', () => {
    beforeAll(() => {
        if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', {value: webcrypto});
        if (!globalThis.TextEncoder) globalThis.TextEncoder = TextEncoder;
    });

    test('only six digits make a PIN', () => {
        expect(isValidPin('012345')).toBe(true);
        expect(isValidPin('12345')).toBe(false);
        expect(isValidPin('1234567')).toBe(false);
        expect(isValidPin('12a456')).toBe(false);
    });

    test('hashes the PIN as SHA-256 hex', async () => {
        expect(await hashPin('123456'))
            .toBe('8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92');
        expect(await hashPin('123457')).not.toBe(await hashPin('123456'));
    });
});
