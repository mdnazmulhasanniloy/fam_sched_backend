import { NextFunction, Request, Response } from 'express';
import httpStatus from 'http-status';
import { pubClient } from '../redis';

/**
 * Removes keys that start with `$` or contain `.` from body, query and params,
 * so request data can never become a MongoDB operator (NoSQL injection),
 * e.g. `?user[$ne]=x` or `{ "email": { "$gt": "" } }`.
 */
const scrub = (value: unknown, depth = 0): unknown => {
  if (depth > 20 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(v => scrub(v, depth + 1));
  if (Buffer.isBuffer(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (key.startsWith('$') || key.includes('.')) continue;
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    out[key] = scrub(v, depth + 1);
  }
  return out;
};

export const sanitizeRequest = (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    req.body = scrub(req.body);
  }
  if (req.params) req.params = scrub(req.params) as typeof req.params;
  if (req.query) {
    const clean = scrub(req.query) as Record<string, unknown>;
    // Express 4 lets us replace query; keep the same object for safety.
    for (const key of Object.keys(req.query)) delete (req.query as any)[key];
    Object.assign(req.query, clean);
  }
  next();
};

/** Basic hardening headers (what helmet would set for a JSON API). */
export const securityHeaders = (
  _req: Request,
  res: Response,
  next: NextFunction,
) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Strict-Transport-Security',
    'max-age=15552000; includeSubDomains',
  );
  next();
};

// Client IP for rate limits. Never read X-Forwarded-For directly (anyone can
// send it): req.ip honours app.set('trust proxy', ...) so only our own proxy's
// hop is believed. CF-Connecting-IP is used only when the origin is reachable
// solely through Cloudflare (TRUST_CLOUDFLARE_IP=true).
const clientIp = (req: Request) => {
  if (process.env.TRUST_CLOUDFLARE_IP === 'true') {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf) return cf;
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
};

/**
 * Fixed-window rate limit in Redis (works across instances). If Redis is down
 * the request is let through rather than taking the API offline.
 */
export const rateLimit = ({
  name,
  windowSeconds,
  max,
  keyBy = 'ip',
}: {
  name: string;
  windowSeconds: number;
  max: number;
  keyBy?: 'ip' | 'ip+email';
}) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      let id = clientIp(req);
      if (keyBy === 'ip+email' && typeof req.body?.email === 'string') {
        id = `${id}:${req.body.email.trim().toLowerCase()}`;
      }
      const key = `rl:${name}:${id}`;
      const count = await pubClient.incr(key);
      if (count === 1) await pubClient.expire(key, windowSeconds);
      if (count > max) {
        res.setHeader('Retry-After', String(windowSeconds));
        return res.status(httpStatus.TOO_MANY_REQUESTS).json({
          success: false,
          message: 'Too many requests. Please try again later.',
        });
      }
    } catch (err) {
      console.error('Rate limiter unavailable:', (err as Error)?.message);
    }
    next();
  };
};
