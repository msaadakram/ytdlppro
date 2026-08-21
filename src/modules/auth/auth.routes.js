import { Router } from 'express';
import { register, login, logout, getMe, changePassword, googleAuth } from './auth.controller.js';
import { registerSchema, loginSchema, changePasswordSchema, googleAuthSchema } from './auth.validator.js';
import { validate } from '../../middlewares/validate.js';
import { requireUser } from '../../middlewares/userAuth.js';
import { infoLimiter } from '../../middlewares/rateLimit.js';

const router = Router();

router.post('/register', infoLimiter, validate(registerSchema), register);
router.post('/login', infoLimiter, validate(loginSchema), login);
router.post('/google', infoLimiter, validate(googleAuthSchema), googleAuth);
router.post('/logout', requireUser, logout);
router.get('/me', requireUser, getMe);
router.post('/change-password', requireUser, validate(changePasswordSchema), changePassword);

export default router;
