import { Router } from 'express';
import {
  register, login, logout, getMe, changePassword, googleAuth,
  verifyEmail, resendVerification, forgotPassword, resetPassword,
} from './auth.controller.js';
import {
  registerSchema, loginSchema, changePasswordSchema, googleAuthSchema,
  verifyEmailSchema, resendVerificationSchema, forgotPasswordSchema, resetPasswordSchema,
} from './auth.validator.js';
import { validate } from '../../middlewares/validate.js';
import { requireUser } from '../../middlewares/userAuth.js';
import { infoLimiter, otpLimiter, otpIpLimiter, codeVerifyLimiter, loginLimiter } from '../../middlewares/rateLimit.js';

const router = Router();

router.post('/register', infoLimiter, otpLimiter, otpIpLimiter, validate(registerSchema), register);
router.post('/login', infoLimiter, loginLimiter, validate(loginSchema), login);
router.post('/google', infoLimiter, loginLimiter, validate(googleAuthSchema), googleAuth);
router.post('/logout', requireUser, logout);
router.get('/me', requireUser, getMe);
router.post('/change-password', requireUser, validate(changePasswordSchema), changePassword);

// ─── One-time code flows (email verification + password reset) ───
// otpLimiter bounds code ISSUANCE per recipient; codeVerifyLimiter bounds code
// GUESSING per recipient (6-digit codes are brute-forceable without it).
router.post('/verify-email', codeVerifyLimiter, validate(verifyEmailSchema), verifyEmail);
router.post('/resend-verification', otpLimiter, otpIpLimiter, validate(resendVerificationSchema), resendVerification);
router.post('/forgot-password', otpLimiter, otpIpLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', codeVerifyLimiter, validate(resetPasswordSchema), resetPassword);

export default router;
