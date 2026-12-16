import {
  isValidEthiopianPhoneNumber,
  normalizeEthiopianPhoneNumber,
  sanitizeEthiopianPhoneInput
} from './ethiopianPhone';

describe('Ethiopian phone number input', () => {
  test('limits input to ten digits and strips non-numeric characters', () => {
    expect(sanitizeEthiopianPhoneInput('09a1122334455')).toBe('0911223344');
  });

  test('normalizes saved +251 numbers to the ten-digit local format', () => {
    expect(normalizeEthiopianPhoneNumber('+251 911 223 344')).toBe('0911223344');
  });

  test('accepts only ten-digit Ethiopian local mobile numbers', () => {
    expect(isValidEthiopianPhoneNumber('0911223344')).toBe(true);
    expect(isValidEthiopianPhoneNumber('0711223344')).toBe(true);
    expect(isValidEthiopianPhoneNumber('911223344')).toBe(true);
    expect(isValidEthiopianPhoneNumber('09112233445')).toBe(false);
  });
});
