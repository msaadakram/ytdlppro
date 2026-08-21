import { config } from '../config/index.js';
import logger from './logger.js';

/**
 * Verify a Google ID token and return the decoded payload.
 * Uses Google's tokeninfo endpoint (no extra dependency).
 * Validates aud, iss, exp, and email_verified.
 *
 * @param {string} idToken - raw JWT from Google Identity Services
 * @returns {Promise<{email:string, email_verified:boolean, name:string, given_name:string, family_name:string, picture:string, sub:string}>}
 * @throws {Error} with message for client
 */
export async function verifyGoogleIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string') {
    const err = new Error('Missing id_token');
    err.statusCode = 400;
    err.code = 'BAD_REQUEST';
    throw err;
  }

  if (!config.googleClientId) {
    logger.error('GOOGLE_CLIENT_ID not configured');
    const err = new Error('Google Sign-In is not configured on this server');
    err.statusCode = 503;
    err.code = 'SERVICE_UNAVAILABLE';
    throw err;
  }

  // Use tokeninfo endpoint for verification. Timeout after 8s.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let data;
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      logger.warn({ status: res.status, body: text?.slice(0, 300) }, 'google tokeninfo failed');
      const err = new Error('Invalid Google token');
      err.statusCode = 401;
      err.code = 'UNAUTHORIZED';
      throw err;
    }
    data = await res.json();
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error('Google verification timed out');
      e.statusCode = 502;
      e.code = 'DOWNLOAD_FAILED';
      throw e;
    }
    if (err.statusCode) throw err;
    logger.error({ err: err.message }, 'google tokeninfo network error');
    const e = new Error('Failed to verify Google token');
    e.statusCode = 502;
    e.code = 'INTERNAL';
    throw e;
  } finally {
    clearTimeout(timer);
  }

  // Validate required claims
  const { aud, iss, exp, email, email_verified, name, given_name, family_name, picture, sub, azp } = data;

  if (!email || !sub) {
    const err = new Error('Google token missing required claims');
    err.statusCode = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  // aud must equal our client ID (or contain it when azp flow)
  if (aud !== config.googleClientId) {
    // Some flows use azp == clientId when aud is different; handle strictly: aud must match.
    logger.warn({ aud, expected: config.googleClientId, sub }, 'google token aud mismatch');
    const err = new Error('Google token audience mismatch');
    err.statusCode = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  // iss must be one of Google's issuers
  const validIssuers = ['https://accounts.google.com', 'accounts.google.com'];
  if (!validIssuers.includes(iss)) {
    logger.warn({ iss }, 'google token invalid issuer');
    const err = new Error('Google token invalid issuer');
    err.statusCode = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  // exp is seconds since epoch (tokeninfo already validates, but double-check)
  const nowSec = Math.floor(Date.now() / 1000);
  if (exp && Number(exp) < nowSec) {
    const err = new Error('Google token expired');
    err.statusCode = 401;
    err.code = 'UNAUTHORIZED';
    throw err;
  }

  // email_verified must be true (Google returns string "true")
  const isVerified = email_verified === true || email_verified === 'true';
  if (!isVerified) {
    const err = new Error('Google email not verified');
    err.statusCode = 403;
    err.code = 'BAD_REQUEST';
    throw err;
  }

  return {
    email: email.toLowerCase(),
    email_verified: true,
    name: name || `${given_name || ''} ${family_name || ''}`.trim(),
    given_name: given_name || '',
    family_name: family_name || '',
    picture: picture || null,
    sub,
  };
}
