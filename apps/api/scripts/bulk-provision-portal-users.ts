/**
 * Bulk-provision portal users from a JSON file.
 *
 * Reads /app/apps/api/scripts/users-to-provision.json (same shape as the
 * extract script produces), creates one STORE_MANAGER or AREA_MANAGER per row
 * with a generated readable temp password, and writes the results to
 * /app/apps/api/scripts/provisioned-users.csv so the admin can send each
 * user their credentials.
 *
 * Idempotent-ish: if a user with the email already exists we SKIP (don't
 * overwrite their password or role). Skip reason is logged in the output CSV.
 *
 * Usage inside the API container:
 *   npx ts-node /app/apps/api/scripts/bulk-provision-portal-users.ts
 */
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as fs   from 'fs';
import * as path from 'path';

const prisma = new PrismaClient();

// Everyone gets the same initial password; mustChangePassword=true forces
// each user to pick a new one on their first login via ForceChangePasswordModal.
const INITIAL_PASSWORD = 'Fusion786@';
function tempPassword(): string {
  return INITIAL_PASSWORD;
}

async function roleByCode(code: string) {
  return prisma.role.findUnique({ where: { code } });
}

async function provisionStoreUser(opts: {
  storeCode: string;
  email: string;
  fullName: string;
}): Promise<{ ok: true; tempPassword: string; status: 'created' } | { ok: false; reason: string }> {
  const { storeCode, email, fullName } = opts;

  // Store exists?
  const store = await prisma.store.findUnique({ where: { code: storeCode } });
  if (!store) return { ok: false, reason: `store ${storeCode} not found` };

  // User already exists?
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return { ok: false, reason: `user ${email} already exists - skipped` };

  const role = await roleByCode('STORE_MANAGER');
  if (!role) return { ok: false, reason: 'STORE_MANAGER role missing' };

  const pw = tempPassword();
  await prisma.user.create({
    data: {
      email,
      fullName,
      passwordHash: await bcrypt.hash(pw, 10),
      roleId: role.id,
      storeId: store.id,
      isActive: true,
      mustChangePassword: true,
    },
  });
  return { ok: true, tempPassword: pw, status: 'created' };
}

async function provisionAm(opts: {
  email: string;
  fullName: string;
  assignedTechName: string;
}): Promise<{ ok: true; tempPassword: string; status: 'created' } | { ok: false; reason: string }> {
  const { email, fullName, assignedTechName } = opts;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return { ok: false, reason: `user ${email} already exists - skipped` };

  const role = await roleByCode('AREA_MANAGER');
  if (!role) return { ok: false, reason: 'AREA_MANAGER role missing' };

  // Find or create an AreaManager entity matching the name.
  let am = await prisma.areaManager.findFirst({ where: { fullName } });
  if (!am) {
    am = await prisma.areaManager.create({
      data: { fullName, email },
    });
  }

  // Try to resolve assigned tech by name. If not found, leave null.
  if (assignedTechName) {
    const tech = await prisma.user.findFirst({
      where: {
        fullName: { equals: assignedTechName, mode: 'insensitive' },
        role: { code: { in: ['TECHNICIAN', 'IT_MANAGER', 'ADMINISTRATOR'] } },
      },
    });
    if (tech && am.assignedTechId !== tech.id) {
      await prisma.areaManager.update({ where: { id: am.id }, data: { assignedTechId: tech.id } });
    }
  }

  const pw = tempPassword();
  await prisma.user.create({
    data: {
      email,
      fullName,
      passwordHash: await bcrypt.hash(pw, 10),
      roleId: role.id,
      areaManagerId: am.id,
      isActive: true,
      mustChangePassword: true,
    },
  });
  return { ok: true, tempPassword: pw, status: 'created' };
}

async function main() {
  const inputPath = path.resolve(__dirname, 'users-to-provision.json');
  if (!fs.existsSync(inputPath)) {
    console.error(`Input not found: ${inputPath}`);
    process.exit(1);
  }
  const data = JSON.parse(fs.readFileSync(inputPath, 'utf-8'));

  const results: Array<{ role: string; email: string; fullName: string;
                         storeCode?: string; status: string; tempPassword: string }> = [];

  console.log(`Provisioning ${data.stores.length} store users + ${data.ams.length} AMs…\n`);

  for (const s of data.stores) {
    const r = await provisionStoreUser({
      storeCode: s.storeCode, email: s.email, fullName: s.fullName,
    });
    if (r.ok) {
      console.log(`  ✓ STORE  ${s.storeCode.padEnd(10)} ${s.email.padEnd(45)} ${r.tempPassword}`);
      results.push({ role: 'STORE_MANAGER', email: s.email, fullName: s.fullName,
                     storeCode: s.storeCode, status: r.status, tempPassword: r.tempPassword });
    } else {
      console.log(`  × STORE  ${s.storeCode.padEnd(10)} ${s.email.padEnd(45)} ${r.reason}`);
      results.push({ role: 'STORE_MANAGER', email: s.email, fullName: s.fullName,
                     storeCode: s.storeCode, status: r.reason, tempPassword: '' });
    }
  }

  console.log();

  for (const a of data.ams) {
    const r = await provisionAm({
      email: a.email, fullName: a.fullName, assignedTechName: a.assignedTech,
    });
    if (r.ok) {
      console.log(`  ✓ AM     ${a.email.padEnd(45)} ${a.fullName.padEnd(25)} ${r.tempPassword}`);
      results.push({ role: 'AREA_MANAGER', email: a.email, fullName: a.fullName,
                     status: r.status, tempPassword: r.tempPassword });
    } else {
      console.log(`  × AM     ${a.email.padEnd(45)} ${a.fullName.padEnd(25)} ${r.reason}`);
      results.push({ role: 'AREA_MANAGER', email: a.email, fullName: a.fullName,
                     status: r.reason, tempPassword: '' });
    }
  }

  // Write results CSV
  const outCsv = path.resolve(__dirname, 'provisioned-users.csv');
  const header = 'role,email,fullName,storeCode,status,tempPassword,portalUrl\n';
  const portalUrl = process.env.WEB_BASE_URL
    ? `${process.env.WEB_BASE_URL.replace(/\/$/, '')}/portal`
    : 'https://it.ffgsa.co.za:41235/portal';
  const body = results.map(r =>
    [r.role, r.email, r.fullName, r.storeCode ?? '', r.status, r.tempPassword, portalUrl]
      .map(v => (v ?? '').toString().replace(/"/g, '""'))
      .map(v => /[",\n]/.test(v) ? `"${v}"` : v)
      .join(',')
  ).join('\n');
  fs.writeFileSync(outCsv, header + body + '\n');

  const created = results.filter(r => r.tempPassword).length;
  const skipped = results.length - created;
  console.log(`\nDone. ${created} created, ${skipped} skipped.`);
  console.log(`Output: ${outCsv}`);
}

main()
  .then(() => prisma.$disconnect())
  .catch((e) => { console.error(e); process.exit(1); });
