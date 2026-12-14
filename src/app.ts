/* eslint-disable no-undef */
/* eslint-disable no-unused-vars */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Application, Request, Response } from 'express';
import globalErrorHandler from './app/middleware/globalErrorhandler';
import notFound from './app/middleware/notfound';
import router from './app/routes';
import config from './app/config';
import {
  rateLimit,
  sanitizeRequest,
  securityHeaders,
} from './app/middleware/security';
const app: Application = express();
app.disable('x-powered-by');
// Behind nginx / Cloudflare: trust the first proxy for client IPs.
// Which proxies may set X-Forwarded-For (decides req.ip for rate limits).
// Default: only private-network proxies (nginx in docker, cloudflared on the
// same host). If the API is exposed straight to the internet, a client's own
// X-Forwarded-For is then ignored. Override with TRUST_PROXY (e.g. "1", "false").
const trustProxyEnv = (process.env.TRUST_PROXY || '').trim();
app.set(
  'trust proxy',
  trustProxyEnv === ''
    ? 'loopback, linklocal, uniquelocal'
    : trustProxyEnv === 'false'
      ? false
      : /^\d+$/.test(trustProxyEnv)
        ? Number(trustProxyEnv)
        : trustProxyEnv,
);
app.use(securityHeaders);
app.use(express.static('public'));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ limit: '2mb', extended: true }));
app.set('view engine', 'ejs');
app.set('views', 'public/ejs');

//parsers
app.use(cookieParser());
app.use(sanitizeRequest);

// Brute-force protection on sign-in, OTP and password flows.
// Per account (stops password guessing on one email) plus a looser per-IP cap
// (stops spraying many emails) so a family on one Wi-Fi does not lock itself out.
const authLimiterAccount = rateLimit({
  name: 'auth',
  windowSeconds: 15 * 60,
  max: 10,
  keyBy: 'ip+email',
});
const authLimiterIp = rateLimit({ name: 'auth-ip', windowSeconds: 15 * 60, max: 100 });
const authLimiter = [authLimiterIp, authLimiterAccount];
const otpLimiter = rateLimit({
  name: 'otp',
  windowSeconds: 15 * 60,
  max: 10,
  keyBy: 'ip+email',
});
app.use('/api/v1/auth/login', authLimiter);
app.use('/api/v1/auth/google-login', authLimiter);
app.use('/api/v1/auth/apple-login', authLimiter);
app.use('/api/v1/auth/accept-invite', authLimiter);
app.use('/api/v1/auth/reset-password', authLimiter);
app.use('/api/v1/auth/forgot-password', otpLimiter);
app.use('/api/v1/otp', otpLimiter);
app.post('/api/v1/users', rateLimit({ name: 'signup', windowSeconds: 3600, max: 10 }));
// Browsers may call the API with cookies only from our own web apps
// (dashboard). The mobile app sends no Origin header and is not affected.
const allowedOrigins = [
  config.client_Url,
  ...String(process.env.CORS_ORIGINS || '').split(','),
]
  .map(origin => String(origin || '').trim().replace(/\/$/, ''))
  .filter(Boolean);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ''))) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  }),
);

// application routes
app.use('/api/v1', router);
app.get('/', (req: Request, res: Response) => {
  res.send('server is running');
});
app.use(globalErrorHandler);

//Not Found
app.use(notFound);

export default app;
