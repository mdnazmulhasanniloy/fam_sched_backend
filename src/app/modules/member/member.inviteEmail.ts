import fs from 'fs';
import path from 'path';
import config from '../../config';
import { sendEmail } from '../../utils/mailSender';
import {
  createInviteToken,
  hashInviteToken,
} from './member.activation';
import { User } from '../user/user.models';

const INVITE_TTL_MS = 48 * 60 * 60 * 1000;

export const issueInviteTokenForUser = async (userId: string, email: string) => {
  const token = createInviteToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  await User.findByIdAndUpdate(userId, {
    $set: {
      inviteTokenHash: hashInviteToken(token),
      inviteTokenExpiresAt: expiresAt,
      inviteTokenEmail: email.toLowerCase(),
      needsPasswordChange: true,
      temporaryPasswordExpiresAt: expiresAt,
    },
  });
  return { token, expiresAt };
};

export const buildAnydayInviteHtml = ({
  memberName,
  inviterName,
  activationUrl,
  isSocialAccount,
}: {
  memberName: string;
  inviterName: string;
  activationUrl: string;
  isSocialAccount?: boolean;
}) => {
  const templatePath = path.join(
    __dirname,
    '../../../../public/view/add_member.html',
  );
  return fs
    .readFileSync(templatePath, 'utf8')
    .replace(/Sky Sync/g, 'Anyday')
    .replace(/skysync\.com/g, 'anyday.app')
    .replace(/{{memberName}}/g, memberName)
    .replace(/{{addedByName}}/g, inviterName)
    .replace(/{{activationUrl}}/g, activationUrl)
    .replace(
      /{{nextStep}}/g,
      isSocialAccount
        ? 'Open the Anyday app and sign in with this email address (or with Google/Apple) to join this calendar.'
        : 'Open the activation link and set your password to join this calendar.',
    );
};

export const sendAnydayMemberInviteEmail = async ({
  to,
  memberName,
  inviterName,
  inviteToken,
  isSocialAccount,
}: {
  to: string;
  memberName: string;
  inviterName: string;
  inviteToken: string | null;
  isSocialAccount?: boolean;
}) => {
  const base =
    (config.client_Url || config.server_url || '').replace(/\/$/, '') ||
    'https://anyday.app';
  // The invite page is served by this API (the marketing site has no
  // /accept-invite page). Accounts that can already sign in get no token:
  // signing in joins them.
  const apiBase = String(config.server_url || '').replace(/\/$/, '');
  const activationUrl = inviteToken
    ? apiBase
      ? `${apiBase}/auth/accept-invite-page?token=${encodeURIComponent(inviteToken)}`
      : `${base}/accept-invite?token=${encodeURIComponent(inviteToken)}`
    : base;
  const subject = `${inviterName} invited you to join their Anyday calendar`;
  const html = buildAnydayInviteHtml({
    memberName,
    inviterName,
    activationUrl,
    isSocialAccount,
  });

  const result = await sendEmail(to, subject, html);
  return {
    subject,
    activationUrlHost: new URL(activationUrl).host,
    provider: result,
  };
};
