
const PHONE_REGEX = /^\+?[1-9]\d{6,14}$/;

export function isValidPhoneNumber(phoneNumber: string): boolean {
  if (!phoneNumber || typeof phoneNumber !== 'string') {
    return false;
  }
  const stripped = phoneNumber.replace(/[\s\-\(\)\.]/g, '');
  return PHONE_REGEX.test(stripped);
}
