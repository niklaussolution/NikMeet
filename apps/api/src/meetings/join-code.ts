import { randomInt } from 'crypto';

// Lower-case letters without look-alikes (no i, l, o) so codes are easy to
// read out loud and type: e.g. "kpwd-mfra-zqhe". 23^12 ≈ 2^54 combinations.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz';

export function generateJoinCode(): string {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${part()}-${part()}-${part()}`;
}

export const JOIN_CODE_RE = /^[a-z]{4}-[a-z]{4}-[a-z]{4}$/;
