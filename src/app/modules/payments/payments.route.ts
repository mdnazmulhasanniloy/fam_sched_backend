import { raw, Router } from 'express';
import { paymentsController } from './payments.controller';
import auth from '../../middleware/auth';
import { USER_ROLE } from '../user/user.constants';

const router = Router();

router.post(
  '/checkout',
  auth(USER_ROLE.user, USER_ROLE.worker),
  paymentsController.checkout,
);
router.post(
  '/revenuecat/webhooks',
  raw({ type: 'application/json' }),
  paymentsController.revenueCatWebHook,
);
router.get('/confirm-payment', paymentsController.confirmPayment);

const adminRoles = [USER_ROLE.admin, USER_ROLE.sub_admin, USER_ROLE.super_admin];
router.post('/', auth(...adminRoles), paymentsController.createPayments);
router.get('/:id', auth(...adminRoles), paymentsController.getPaymentsById);
router.get('/', auth(...adminRoles), paymentsController.getAllPayments);

export const paymentsRoutes = router;
