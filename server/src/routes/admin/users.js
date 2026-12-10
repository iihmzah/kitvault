'use strict';

// /api/admin/users: list accounts, deactivate/reactivate, clear suspicious-activity flags.

const express = require('express');
const { z } = require('zod');
const { validate } = require('../../middleware/validate');
const { logAdminAction } = require('../../security/logger');
const userRepo = require('../../repositories/userRepo');

const router = express.Router();

const listQuery = z.object({
  // "1" = flagged accounts only (the alert list); anything else must be absent or "0".
  flagged: z.enum(['0', '1']).optional().transform((v) => v === '1'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const idParams = z.object({ id: z.string().regex(/^\d{1,10}$/).transform(Number) });
// Only these two changes exist. role/email are not accepted, so no admin endpoint can make
// someone else an admin by accident or by a tampered request.
const patchBody = z
  .object({ isActive: z.boolean().optional(), clearFlag: z.literal(true).optional() })
  .refine((b) => b.isActive !== undefined || b.clearFlag, { message: 'Nothing to change' });

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const status = (u) => ({ isActive: u.isActive, isFlagged: u.isFlagged, flagReason: u.flagReason });

router.get('/', validate({ query: listQuery }), wrap(async (req, res) => {
  res.json(await userRepo.adminListUsers(req.query));
}));

router.patch('/:id', validate({ params: idParams, body: patchBody }), wrap(async (req, res) => {
  const { id } = req.params;
  // An admin cannot deactivate (or otherwise edit) their own account here: prevents locking
  // the last admin out by mistake and a compromised session "covering its tracks".
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot change your own account' });
  const before = await userRepo.adminGetUser(id);
  if (!before) return res.status(404).json({ error: 'User not found' });

  await userRepo.adminUpdateUser(id, req.body);
  // Deactivation logs the user out everywhere NOW (requireAuth would also reject the next
  // request, this additionally removes the stored sessions).
  if (req.body.isActive === false) await userRepo.deleteAllSessions(id);

  const after = await userRepo.adminGetUser(id);
  await logAdminAction(req, { action: 'user.update', target: { userId: id }, userId: id, before: status(before), after: status(after) });
  return res.json(after);
}));

module.exports = router;
