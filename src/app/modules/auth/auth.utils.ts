import jwt, { JwtPayload, SignOptions } from 'jsonwebtoken';
import firebaseAdmin from '../../utils/firebase';

export const createToken = (
  jwtPayload: { userId: string; role: string },
  secret: string,
  expiresIn: string,
) => {
  return jwt.sign(jwtPayload, secret, {
    expiresIn: expiresIn as SignOptions['expiresIn'],
  });
};

export const verifyToken = (token: string, secret: string) => {
  return jwt.verify(token, secret) as JwtPayload;
};

export const isValidFcmToken = async (token: string): Promise<boolean> => {
  try {
    await firebaseAdmin.messaging().send(
      {
        token,
        data: {
          type: 'token-validation',
        },
      },
      true,
    );

    return true;
  } catch (err: any) {
    console.error('FCM token validation error:', err);

    if (
      err.code === 'messaging/invalid-registration-token' ||
      err.code === 'messaging/registration-token-not-registered' ||
      err.code === 'messaging/invalid-argument'
    ) {
      return false;
    }

    // Firebase itself failed (outage, credentials, network): that says nothing
    // about the token, and push is not a reason to stop someone signing in.
    return true;
  }
};

/** The token if it can receive pushes, else null ("", "null", rejected by FCM). */
export const usableFcmToken = async (
  token?: string | null,
): Promise<string | null> => {
  const value = typeof token === 'string' ? token.trim() : '';
  if (!value || value === 'null' || value === 'undefined') return null;
  return (await isValidFcmToken(value)) ? value : null;
};

// Best effort: a failed push must not fail the sign-in itself.
export const sendLoginNotification = async (token: string) => {
  try {
    return await firebaseAdmin.messaging().send({
      token,
      notification: {
        title: 'Login Alert!',
        body: 'New device login successful!',
      },
      data: {
        type: 'LOGIN_ALERT',
      },
    });
  } catch (err) {
    console.error('Login notification not sent:', (err as Error)?.message);
    return null;
  }
};
