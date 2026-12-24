import bcrypt from "bcryptjs";

const SALT_ROUNDS = 10;

// Bcrypt silently truncates input beyond 72 UTF-8 bytes (Track 3 P3 F-10.3).
export const MAX_PASSWORD_BYTES = 72;

export function isWithinPasswordByteLimit(plainPassword: string): boolean {
  return new TextEncoder().encode(plainPassword).length <= MAX_PASSWORD_BYTES;
}

// Precomputed cost-10 bcrypt hash used for timing equalization when an account
// is missing or disabled during sign-in (never corresponds to a real credential).
export const DUMMY_PASSWORD_HASH =
  "$2b$10$Jdz8IKFmcAdowEea/qxg/epYR5Ufx4FG3cVuV.l6ZqgyPQ/HouMbG";

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}
