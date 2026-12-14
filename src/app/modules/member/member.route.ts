import { Router } from 'express';
import { memberController } from './member.controller';
import auth from '../../middleware/auth';
import { USER_ROLE } from '../user/user.constants';
import validateRequest from '../../middleware/validateRequest';
import { memberValidation } from './member.validation';

const router = Router();

router.post(
  '/resend-invite/:id',
  auth(USER_ROLE.user, USER_ROLE.worker, USER_ROLE.admin),
  memberController.resendInvite,
);

router.post(
  '/',
  auth(USER_ROLE.user, USER_ROLE.worker, USER_ROLE.admin),
  validateRequest(memberValidation.createMemberSchema),
  memberController.createMember,
);

router.patch(
  '/:id/role',
  auth(USER_ROLE.user, USER_ROLE.worker, USER_ROLE.admin),
  validateRequest(memberValidation.updateMemberRoleSchema),
  memberController.updateMemberRole,
);

router.delete(
  '/:id',
  auth(USER_ROLE.user, USER_ROLE.worker, USER_ROLE.admin),
  memberController.deleteMember,
);

router.get(
  '/:id',
  auth(USER_ROLE.user, USER_ROLE.worker, USER_ROLE.admin),
  memberController.getMemberById,
);

router.get(
  '/',
  auth(USER_ROLE.user, USER_ROLE.worker, USER_ROLE.admin),
  memberController.getMyMembers,
);

export const memberRoutes = router;
