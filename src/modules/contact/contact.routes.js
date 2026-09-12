import { Router } from 'express';
import { submitContact, subscribeNewsletter } from './contact.controller.js';
import { contactSchema, subscribeSchema } from './contact.validator.js';
import { validate } from '../../middlewares/validate.js';
import { infoLimiter } from '../../middlewares/rateLimit.js';

export const contactRouter = Router();
contactRouter.post('/', infoLimiter, validate(contactSchema), submitContact);

export const newsletterRouter = Router();
newsletterRouter.post('/subscribe', infoLimiter, validate(subscribeSchema), subscribeNewsletter);
