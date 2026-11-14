import { Router } from 'express';
import { eventsController } from './events.controller';
import auth from '../../middleware/auth';
import { USER_ROLE } from '../user/user.constants';
import validateRequest from '../../middleware/validateRequest';
import { eventsValidation } from './events.validation';

const router = Router();

const manageRoles = [USER_ROLE.user, USER_ROLE.admin, USER_ROLE.worker];
const viewRoles = [
  USER_ROLE.admin,
  USER_ROLE.sub_admin,
  USER_ROLE.super_admin,
  USER_ROLE.user,
  USER_ROLE.worker,
];

router.post('/', auth(...manageRoles), eventsController.createEvents);

router.patch(
  '/:id/respond',
  auth(...viewRoles),
  validateRequest(eventsValidation.respondToAssignmentSchema),
  eventsController.respondToAssignment,
);

router.post(
  '/:id/resend-invite',
  auth(...manageRoles),
  eventsController.resendEventInvite,
);

router.patch('/:id', auth(...manageRoles), eventsController.updateEvents);

router.delete('/:id', auth(...manageRoles), eventsController.deleteEvents);

router.get('/:id', auth(...viewRoles), eventsController.getEventsById);

router.get('/', auth(...viewRoles), eventsController.getAllEvents);

export const eventsRoutes = router;
