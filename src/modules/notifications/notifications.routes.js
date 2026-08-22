import { Router } from 'express';
import {
    listNotifications,
    markRead,
    markAllRead,
    deleteNotification,
    clearAll,
} from './notifications.controller.js';
import { requireUser } from '../../middlewares/userAuth.js';

const router = Router();

router.get('/', requireUser, listNotifications);
router.patch('/read-all', requireUser, markAllRead);
router.delete('/all', requireUser, clearAll);
router.patch('/:id/read', requireUser, markRead);
router.delete('/:id', requireUser, deleteNotification);

export default router;
