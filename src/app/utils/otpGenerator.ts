import crypto from 'crypto';

/** Cryptographically random 6-digit OTP. */
export const generateOtp = () => crypto.randomInt(100000, 1000000).toString();
