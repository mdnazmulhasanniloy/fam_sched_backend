import nodemailer from 'nodemailer';
import config from '../config';

export type TEmailDeliveryResult = {
  accepted: string[];
  rejected: string[];
  response?: string;
  messageId?: string;
  from: string;
};

export const sendEmail = async (
  to: string,
  subject: string,
  html: string,
): Promise<TEmailDeliveryResult> => {
  const fromAddress =
    config.nodemailer_from_email ||
    config.nodemailer_host_email ||
    'noreply@anyday.app';

  if (!config.nodemailer_host_email || !config.nodemailer_host_pass) {
    throw new Error('Email credentials are not configured');
  }

  const transporter = nodemailer.createTransport({
    host: config.nodemailer_host || 'smtp.gmail.com',
    port: Number(config.nodemailer_port || 587),
    secure: false,
    auth: {
      user: config.nodemailer_host_email,
      pass: config.nodemailer_host_pass,
    },
  });

  const info = await transporter.sendMail({
    from: `"Anyday" <${fromAddress}>`,
    to,
    subject,
    text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    html,
  });

  return {
    accepted: info.accepted?.map(String) || [],
    rejected: info.rejected?.map(String) || [],
    response: info.response,
    messageId: info.messageId,
    from: fromAddress,
  };
};
