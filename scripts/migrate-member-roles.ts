/**
 * One-time migration: family Admin role moves from User.role to Member.role.
 *
 * The old code promoted a member by setting their GLOBAL User.role to 'admin',
 * which also gave them platform-admin API access. This script:
 *   1. sets Member.role = 'member_admin' on memberships whose member has
 *      User.role 'admin', and Member.role = 'user' on all others without a role;
 *   2. resets those users' User.role from 'admin' back to 'user'.
 *
 * Users who own platform-admin duties and are NOT anyone's member are untouched.
 * Review the dry run, then apply:
 *   npx ts-node scripts/migrate-member-roles.ts          # dry run
 *   npx ts-node scripts/migrate-member-roles.ts --apply  # write changes
 */
import mongoose from 'mongoose';
import config from '../src/app/config';
import Member from '../src/app/modules/member/member.models';
import { User } from '../src/app/modules/user/user.models';

const apply = process.argv.includes('--apply');

async function main() {
  await mongoose.connect(config.database_url as string);
  const rows = await Member.find({}).select('member role');
  const memberIds = [...new Set(rows.map(r => String(r.member)))];
  const promoted = await User.find({
    _id: { $in: memberIds },
    role: 'admin',
  }).select('_id email');
  const promotedIds = new Set(promoted.map(u => String(u._id)));

  let toAdmin = 0;
  let toUser = 0;
  for (const row of rows) {
    const wanted = promotedIds.has(String(row.member)) ? 'member_admin' : 'user';
    if ((row as any).role === wanted) continue;
    if (wanted === 'member_admin') toAdmin += 1;
    else toUser += 1;
    if (apply) {
      await Member.updateOne({ _id: row._id }, { $set: { role: wanted } });
    }
  }

  console.log(`Memberships -> member_admin: ${toAdmin}`);
  console.log(`Memberships -> user (role was missing): ${toUser}`);
  console.log(`Users with global 'admin' reset to 'user': ${promoted.length}`);
  promoted.forEach(u => console.log(`  - ${u._id} ${u.email}`));

  if (apply && promoted.length) {
    await User.updateMany(
      { _id: { $in: [...promotedIds] } },
      { $set: { role: 'user' } },
    );
  }
  console.log(apply ? 'Applied.' : 'Dry run only. Re-run with --apply.');
  await mongoose.disconnect();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
