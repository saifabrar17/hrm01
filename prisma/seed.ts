import "dotenv/config";
import { faker } from "@faker-js/faker";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  EmployeeStatus,
  EmploymentType,
  LeaveType,
  PrismaClient,
  Role,
  ShiftType,
} from "@prisma/client";
import bcrypt from "bcryptjs";

const BCRYPT_ROUNDS = 12;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function utcDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

function roundToHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function computeProRataQuota(joiningDate: Date, annualQuota: number): number {
  const joiningYear = joiningDate.getUTCFullYear();
  const currentYear = new Date().getUTCFullYear();
  if (joiningYear < currentYear) {
    return annualQuota;
  }
  if (joiningYear > currentYear) {
    return 0;
  }

  const monthIndex = joiningDate.getUTCMonth(); // 0-11
  const day = joiningDate.getUTCDate(); // 1-31
  const fullMonthsAfterJoin = 11 - monthIndex;
  const joinMonthWeight = day <= 15 ? 1.0 : 0.5;
  const remainingMonths = fullMonthsAfterJoin + joinMonthWeight;

  return roundToHalf((remainingMonths / 12) * annualQuota);
}

const DEPARTMENTS = [
  { name: "Engineering", code: "ENG" },
  { name: "Human Resources", code: "HR" },
  { name: "Finance & Accounts", code: "FIN" },
  { name: "Operations", code: "OPS" },
  { name: "Sales & Marketing", code: "SAL" },
] as const;

const DESIGNATIONS = [
  { title: "Software Engineer", grade: "L2" },
  { title: "Senior Software Engineer", grade: "L3" },
  { title: "Engineering Manager", grade: "M1" },
  { title: "HR Executive", grade: "L2" },
  { title: "HR Manager", grade: "M1" },
  { title: "Accounts Officer", grade: "L2" },
  { title: "Operations Coordinator", grade: "L2" },
  { title: "Sales Executive", grade: "L2" },
] as const;

const HOLIDAYS_2027: ReadonlyArray<{
  name: string;
  month: number;
  day: number;
  isLunar: boolean;
}> = [
  { name: "Shab-e-Barat", month: 1, day: 25, isLunar: true },
  {
    name: "Shaheed Day & International Mother Language Day",
    month: 2,
    day: 21,
    isLunar: false,
  },
  { name: "Shab-e-Qadr", month: 3, day: 6, isLunar: true },
  { name: "Jumatul Bidah", month: 3, day: 5, isLunar: true },
  { name: "Eid-ul-Fitr (Day 1)", month: 3, day: 10, isLunar: true },
  { name: "Eid-ul-Fitr (Day 2)", month: 3, day: 11, isLunar: true },
  { name: "Eid-ul-Fitr (Day 3)", month: 3, day: 12, isLunar: true },
  { name: "Independence & National Day", month: 3, day: 26, isLunar: false },
  {
    name: "Bengali New Year (Pohela Boishakh)",
    month: 4,
    day: 14,
    isLunar: false,
  },
  { name: "May Day", month: 5, day: 1, isLunar: false },
  { name: "Buddha Purnima", month: 5, day: 20, isLunar: true },
  { name: "Eid-ul-Adha (Day 1)", month: 5, day: 17, isLunar: true },
  { name: "Eid-ul-Adha (Day 2)", month: 5, day: 18, isLunar: true },
  { name: "Eid-ul-Adha (Day 3)", month: 5, day: 19, isLunar: true },
  { name: "Ashura", month: 6, day: 16, isLunar: true },
  { name: "Janmashtami", month: 8, day: 25, isLunar: true },
  { name: "Eid-e-Miladunnabi", month: 8, day: 15, isLunar: true },
  {
    name: "Durga Puja (Vijayadashami)",
    month: 10,
    day: 10,
    isLunar: true,
  },
  { name: "Victory Day", month: 12, day: 16, isLunar: false },
  { name: "Christmas Day", month: 12, day: 25, isLunar: false },
];

async function main(): Promise<void> {
  const databaseUrl = requireEnv("DATABASE_URL");
  const adminPassword = requireEnv("SEED_ADMIN_PASSWORD");
  const defaultEmployeePasswordHash = await bcrypt.hash(
    adminPassword,
    BCRYPT_ROUNDS,
  );

  const adapter = new PrismaPg({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter });

  try {
    // 1. Seed Regular 9-5 Shift (Fri/Sat off = [5, 6], 15 min grace)
    const regularShift = await prisma.shift.upsert({
      where: { code: "REG" },
      update: {
        name: "Regular (9:00 AM - 5:00 PM)",
        type: ShiftType.REGULAR,
        startTime: "09:00",
        endTime: "17:00",
        isCrossMidnight: false,
        durationMinutes: 480,
        graceMinutes: 15,
        defaultOffDays: [5, 6],
        isActive: true,
      },
      create: {
        name: "Regular (9:00 AM - 5:00 PM)",
        code: "REG",
        type: ShiftType.REGULAR,
        startTime: "09:00",
        endTime: "17:00",
        isCrossMidnight: false,
        durationMinutes: 480,
        graceMinutes: 15,
        defaultOffDays: [5, 6],
        isActive: true,
      },
    });

    // 2. Seed 5 Departments (headEmployeeId = null first to break circular FK)
    const departments = [];
    for (const dept of DEPARTMENTS) {
      const record = await prisma.department.upsert({
        where: { code: dept.code },
        update: {
          name: dept.name,
          nameNormalized: dept.name.toLowerCase(),
          isActive: true,
        },
        create: {
          name: dept.name,
          nameNormalized: dept.name.toLowerCase(),
          code: dept.code,
          isActive: true,
        },
      });
      departments.push(record);
    }

    // 3. Seed 8 Designations
    const designations = [];
    for (const desig of DESIGNATIONS) {
      const record = await prisma.designation.upsert({
        where: { titleNormalized: desig.title.toLowerCase() },
        update: {
          title: desig.title,
          grade: desig.grade,
          isActive: true,
        },
        create: {
          title: desig.title,
          titleNormalized: desig.title.toLowerCase(),
          grade: desig.grade,
          isActive: true,
        },
      });
      designations.push(record);
    }

    // 4. Seed 2027 Bangladesh Public Holidays
    for (const holiday of HOLIDAYS_2027) {
      const date = utcDate(2027, holiday.month, holiday.day);
      await prisma.publicHoliday.upsert({
        where: { date },
        update: {
          name: holiday.name,
          year: 2027,
          isLunar: holiday.isLunar,
          isActive: true,
        },
        create: {
          name: holiday.name,
          date,
          year: 2027,
          isLunar: holiday.isLunar,
          isActive: true,
        },
      });
    }

    // 5. Seed LeavePolicyConfig for 2027 (and current year if different)
    const currentYear = new Date().getUTCFullYear();
    const policyYears = Array.from(new Set([2027, currentYear]));
    for (const leaveYear of policyYears) {
      await prisma.leavePolicyConfig.upsert({
        where: { leaveYear },
        update: {},
        create: {
          leaveYear,
          sickAnnualQuota: 10.0,
          casualAnnualQuota: 7.0,
          earnedMonthlyAccrual: 1.0,
          earnedMaxCarryForward: 40.0,
          compOffValidityDays: 15,
          sickProofThresholdDays: 3,
          defaultGraceMinutes: 15,
        },
      });
    }

    // 6. Seed Super Admin and HR Admin Users
    const adminPasswordHash = await bcrypt.hash(adminPassword, BCRYPT_ROUNDS);
    const adminUsers = [
      { email: "superadmin@hrm.local", role: Role.SUPER_ADMIN },
      { email: "hradmin@hrm.local", role: Role.HR_ADMIN },
    ];
    for (const admin of adminUsers) {
      await prisma.user.upsert({
        where: { emailNormalized: admin.email },
        update: {
          email: admin.email,
          role: admin.role,
          isActive: true,
        },
        create: {
          email: admin.email,
          emailNormalized: admin.email,
          passwordHash: adminPasswordHash,
          role: admin.role,
          isActive: true,
        },
      });
    }

    // 7. Seed 40 Fake Employees via @faker-js/faker (deterministic)
    faker.seed(2027);

    const departmentHeadsByDeptId = new Map<string, string>();
    const seededEmployees: Array<{
      id: string;
      joiningDate: Date;
      employmentType: EmploymentType;
    }> = [];

    for (let i = 0; i < 40; i++) {
      const dept = departments[i % departments.length]!;
      const isDeptHead = i < departments.length;
      const desig = isDeptHead
        ? (designations.find((d) => d.grade === "M1") ?? designations[0]!)
        : designations[i % designations.length]!;

      const firstName = faker.person.firstName();
      const lastName = faker.person.lastName();
      const employeeCode = `EMP-${String(i + 1).padStart(4, "0")}`;
      const workEmail = `${firstName}.${lastName}.${i + 1}@company.com.bd`
        .toLowerCase()
        .replace(/[^a-z0-9.@_-]/g, "");

      const isProbation = !isDeptHead && i % 5 === 0;
      const employmentType = isProbation
        ? EmploymentType.PROBATION
        : EmploymentType.PERMANENT;

      const joiningDate = isProbation
        ? utcDate(currentYear, 7, 1)
        : utcDate(currentYear - 1, (i % 12) + 1, (i % 20) + 1);
      const confirmationDate = isProbation
        ? null
        : utcDate(
            joiningDate.getUTCFullYear(),
            joiningDate.getUTCMonth() + 1,
            joiningDate.getUTCDate(),
          );

      const managerId = isDeptHead
        ? null
        : (departmentHeadsByDeptId.get(dept.id) ?? null);

      const user = await prisma.user.upsert({
        where: { emailNormalized: workEmail },
        update: {
          email: workEmail,
          role: isDeptHead ? Role.MANAGER : Role.EMPLOYEE,
          isActive: true,
        },
        create: {
          email: workEmail,
          emailNormalized: workEmail,
          passwordHash: defaultEmployeePasswordHash,
          role: isDeptHead ? Role.MANAGER : Role.EMPLOYEE,
          isActive: true,
        },
      });

      const baseSalary = isDeptHead
        ? faker.number.int({ min: 95000, max: 145000 })
        : faker.number.int({ min: 30000, max: 85000 });

      const employee = await prisma.employee.upsert({
        where: { employeeCode },
        update: {
          userId: user.id,
          firstName,
          lastName,
          workEmail,
          status: EmployeeStatus.ACTIVE,
          employmentType,
          departmentId: dept.id,
          designationId: desig.id,
          managerId,
          defaultShiftId: regularShift.id,
          currentJoiningDate: joiningDate,
          confirmationDate,
          baseSalary,
          currency: "BDT",
        },
        create: {
          userId: user.id,
          employeeCode,
          firstName,
          lastName,
          workEmail,
          status: EmployeeStatus.ACTIVE,
          employmentType,
          departmentId: dept.id,
          designationId: desig.id,
          managerId,
          defaultShiftId: regularShift.id,
          currentJoiningDate: joiningDate,
          confirmationDate,
          nid: faker.string.numeric(10),
          personalPhone: `+88017${faker.string.numeric(8)}`,
          homeAddress: `${faker.location.streetAddress()}, Dhaka`,
          emergencyContactName: faker.person.fullName(),
          emergencyContactPhone: `+88018${faker.string.numeric(8)}`,
          baseSalary,
          currency: "BDT",
        },
      });

      if (isDeptHead) {
        departmentHeadsByDeptId.set(dept.id, employee.id);
      }

      // Idempotent EmploymentHistory check
      const existingHistory = await prisma.employmentHistory.findFirst({
        where: { employeeId: employee.id, joiningDate },
      });
      if (!existingHistory) {
        await prisma.employmentHistory.create({
          data: {
            employeeId: employee.id,
            joiningDate,
            confirmationDate,
            employmentTypeAtStart: employmentType,
            departmentSnapshot: dept.name,
            designationSnapshot: desig.title,
          },
        });
      }

      seededEmployees.push({
        id: employee.id,
        joiningDate,
        employmentType,
      });
    }

    // 8. Assign Department Heads AFTER employees exist
    for (const [deptId, headEmployeeId] of departmentHeadsByDeptId.entries()) {
      await prisma.department.update({
        where: { id: deptId },
        data: { headEmployeeId },
      });
    }

    // 9. Seed LeaveBalance rows for the current leave year for each employee
    for (const emp of seededEmployees) {
      const sickEntitled = computeProRataQuota(emp.joiningDate, 10);
      const casualEntitled = computeProRataQuota(emp.joiningDate, 7);

      const balances: Array<{
        leaveType: LeaveType;
        entitled: number;
      }> = [
        { leaveType: LeaveType.SICK, entitled: sickEntitled },
        { leaveType: LeaveType.CASUAL, entitled: casualEntitled },
        { leaveType: LeaveType.EARNED, entitled: 0 },
        { leaveType: LeaveType.COMPENSATORY, entitled: 0 },
      ];

      for (const bal of balances) {
        await prisma.leaveBalance.upsert({
          where: {
            employeeId_leaveYear_leaveType: {
              employeeId: emp.id,
              leaveYear: currentYear,
              leaveType: bal.leaveType,
            },
          },
          update: {},
          create: {
            employeeId: emp.id,
            leaveYear: currentYear,
            leaveType: bal.leaveType,
            entitled: bal.entitled,
          },
        });
      }
    }

    console.log(
      `Seeded: 1 shift, ${departments.length} departments, ${designations.length} designations, ${HOLIDAYS_2027.length} holidays (2027), 2 admin users, ${seededEmployees.length} employees, and ${currentYear} leave balances.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("Seed failed:", error);
  process.exit(1);
});
