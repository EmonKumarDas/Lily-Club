import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where,
  writeBatch,
  runTransaction,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';

let testEnv: RulesTestEnvironment;

const ROOM_A = 'room_alpha';
const ROOM_B = 'room_beta';

test('Setup Firestore Rules Emulator Environment & Seed Canonical Fixtures', async () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-lily-rules-test',
    firestore: { rules },
  });

  await testEnv.clearFirestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();

    // Version config
    await setDoc(doc(db, 'app_config', 'version'), {
      latestVersion: '1.1.0',
      minSupportedVersion: '1.0.0',
      updateUrl: 'https://lily-4149d.web.app',
      releaseNotesBn: 'নিরাপত্তা আপডেট',
      releaseNotesEn: 'Security update',
    });

    // Users
    await setDoc(doc(db, 'users', 'uid_owner_a'), {
      id: 'uid_owner_a',
      email: 'owner.a@lily.test',
      name: 'Owner A',
      preferred_language: 'bn',
      created_at: now,
      updated_at: now,
    });
    await setDoc(doc(db, 'users', 'uid_noroom'), {
      id: 'uid_noroom',
      email: 'noroom@lily.test',
      name: 'No Room User',
      preferred_language: 'en',
      created_at: now,
      updated_at: now,
    });

    // Room A & Room B
    await setDoc(doc(db, 'rooms', ROOM_A), {
      id: ROOM_A,
      name: 'Lily Community Center Hall A',
      address: 'Halishahar, Chattogram',
      phone: '01955666622',
      default_language: 'bn',
      join_approval_required: true,
      allow_staff_costs: false,
      created_by: 'uid_owner_a',
      created_at: now,
      updated_at: now,
      is_deleted: false,
    });
    await setDoc(doc(db, 'rooms', ROOM_B), {
      id: ROOM_B,
      name: 'Other Club Room B',
      address: 'Agrabad, Chattogram',
      phone: '01700000000',
      default_language: 'en',
      join_approval_required: true,
      allow_staff_costs: false,
      created_by: 'uid_owner_b',
      created_at: now,
      updated_at: now,
      is_deleted: false,
    });

    // Owner-only Room Secrets
    await setDoc(doc(db, 'room_secrets', ROOM_A), {
      room_id: ROOM_A,
      join_code: 'ABCD2345',
      updated_at: now,
    });
    await setDoc(doc(db, 'room_secrets', ROOM_B), {
      room_id: ROOM_B,
      join_code: 'WXYZ6789',
      updated_at: now,
    });

    // Memberships across all roles & states
    const memberships = [
      { id: `${ROOM_A}_uid_owner_a`, room_id: ROOM_A, user_id: 'uid_owner_a', role: 'OWNER', status: 'ACTIVE' },
      { id: `${ROOM_A}_uid_manager_a`, room_id: ROOM_A, user_id: 'uid_manager_a', role: 'MANAGER', status: 'ACTIVE' },
      { id: `${ROOM_A}_uid_staff_a`, room_id: ROOM_A, user_id: 'uid_staff_a', role: 'STAFF', status: 'ACTIVE' },
      { id: `${ROOM_A}_uid_viewer_a`, room_id: ROOM_A, user_id: 'uid_viewer_a', role: 'VIEWER', status: 'ACTIVE' },
      { id: `${ROOM_A}_uid_pending`, room_id: ROOM_A, user_id: 'uid_pending', role: 'VIEWER', status: 'PENDING' },
      { id: `${ROOM_A}_uid_rejected`, room_id: ROOM_A, user_id: 'uid_rejected', role: 'VIEWER', status: 'REJECTED' },
      { id: `${ROOM_A}_uid_removed`, room_id: ROOM_A, user_id: 'uid_removed', role: 'STAFF', status: 'REMOVED' },
      { id: `${ROOM_A}_uid_suspended`, room_id: ROOM_A, user_id: 'uid_suspended', role: 'STAFF', status: 'SUSPENDED' },
      { id: `${ROOM_B}_uid_owner_b`, room_id: ROOM_B, user_id: 'uid_owner_b', role: 'OWNER', status: 'ACTIVE' },
    ];
    for (const m of memberships) {
      await setDoc(doc(db, 'memberships', m.id), {
        room_id: m.room_id,
        user_id: m.user_id,
        role: m.role,
        status: m.status,
        created_at: now,
        updated_at: now,
      });
    }

    // Room A operational & financial records
    await setDoc(doc(db, 'halls', 'hall_a1'), {
      id: 'hall_a1',
      room_id: ROOM_A,
      name: 'Shapla Hall',
      capacity: 400,
      day_price: 35000,
      night_price: 45000,
      full_price: 75000,
      is_active: true,
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });

    await setDoc(doc(db, 'customers', 'cust_a1'), {
      id: 'cust_a1',
      room_id: ROOM_A,
      name: 'Rahim Uddin',
      phone: 'enc:v1:cipher',
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });

    await setDoc(doc(db, 'bookings', 'book_a1'), {
      id: 'book_a1',
      room_id: ROOM_A,
      hall_id: 'hall_a1',
      customer_id: 'cust_a1',
      booking_number: 'LCC-2026-0001',
      event_type: 'WEDDING',
      event_date: '2026-12-01',
      slot: 'DAY',
      start_time: '08:00',
      end_time: '16:00',
      guest_count: 300,
      status: 'CONFIRMED',
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });

    await setDoc(doc(db, 'booking_financials', 'book_a1'), {
      booking_id: 'book_a1',
      room_id: ROOM_A,
      total_amount: 45000,
      advance_amount: 20000,
      due_amount: 25000,
      updated_at: now,
    });

    await setDoc(doc(db, 'payments', 'pay_a1'), {
      id: 'pay_a1',
      room_id: ROOM_A,
      booking_id: 'book_a1',
      receipt_number: 'MR-2026-0001',
      payment_type: 'ADVANCE',
      amount: 20000,
      payment_date: '2026-11-26',
      method: 'CASH',
      received_by_user_id: 'uid_owner_a',
      is_reversed: false,
      created_at: now,
    });

    await setDoc(doc(db, 'expenses', 'exp_a1'), {
      id: 'exp_a1',
      room_id: ROOM_A,
      category: 'ELECTRICITY',
      entry_type: 'EXPENSE',
      amount: 5000,
      expense_date: '2026-11-26',
      recorded_by_user_id: 'uid_owner_a',
      is_reversed: false,
      created_at: now,
    });

    await setDoc(doc(db, 'audit_logs', 'log_a1'), {
      id: 'log_a1',
      room_id: ROOM_A,
      user_id: 'uid_owner_a',
      action: 'ROOM_CREATE',
      details: '{}',
      created_at: now,
    });
  });
});

test('1. Signed-out user: denied everywhere except public get /app_config/version', async () => {
  const unauth = testEnv.unauthenticatedContext().firestore();

  await assertSucceeds(getDoc(doc(unauth, 'app_config', 'version')));
  await assertFails(getDocs(collection(unauth, 'app_config')));
  await assertFails(setDoc(doc(unauth, 'app_config', 'version'), { latestVersion: '9.9.9' }));

  await assertFails(getDoc(doc(unauth, 'users', 'uid_owner_a')));
  await assertFails(getDoc(doc(unauth, 'rooms', ROOM_A)));
  await assertFails(getDocs(collection(unauth, 'rooms')));
  await assertFails(getDoc(doc(unauth, 'room_secrets', ROOM_A)));
  await assertFails(getDoc(doc(unauth, 'bookings', 'book_a1')));
  await assertFails(getDoc(doc(unauth, 'booking_financials', 'book_a1')));
  await assertFails(getDoc(doc(unauth, 'payments', 'pay_a1')));
  await assertFails(getDoc(doc(unauth, 'expenses', 'exp_a1')));
  await assertFails(getDoc(doc(unauth, 'audit_logs', 'log_a1')));
});

test('2. Signed-in user with NO room: reads/updates own profile only, cannot self-assign role or read any room', async () => {
  const noRoomDb = testEnv.authenticatedContext('uid_noroom').firestore();

  await assertSucceeds(getDoc(doc(noRoomDb, 'users', 'uid_noroom')));
  await assertFails(getDoc(doc(noRoomDb, 'users', 'uid_owner_a')));
  await assertFails(getDocs(collection(noRoomDb, 'users')));

  // Cannot inject role/ownerId onto own user document
  await assertFails(
    updateDoc(doc(noRoomDb, 'users', 'uid_noroom'), {
      role: 'OWNER',
      updated_at: serverTimestamp(),
    })
  );

  // Valid profile update with serverTimestamp succeeds
  await assertSucceeds(
    updateDoc(doc(noRoomDb, 'users', 'uid_noroom'), {
      name: 'No Room Updated',
      updated_at: serverTimestamp(),
    })
  );

  // Cannot list or read rooms, secrets, bookings, or self-write memberships
  await assertFails(getDoc(doc(noRoomDb, 'rooms', ROOM_A)));
  await assertFails(getDocs(collection(noRoomDb, 'rooms')));
  await assertFails(getDoc(doc(noRoomDb, 'room_secrets', ROOM_A)));
  await assertFails(
    setDoc(doc(noRoomDb, 'memberships', `${ROOM_A}_uid_noroom`), {
      room_id: ROOM_A,
      user_id: 'uid_noroom',
      role: 'OWNER',
      status: 'ACTIVE',
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    })
  );
  await assertFails(getDoc(doc(noRoomDb, 'bookings', 'book_a1')));
});

test('3. PENDING, REJECTED, REMOVED, and SUSPENDED users: zero access to room data', async () => {
  for (const uid of ['uid_pending', 'uid_rejected', 'uid_removed', 'uid_suspended']) {
    const db = testEnv.authenticatedContext(uid).firestore();

    // Can read own membership status record so UI displays Pending / Rejected / Removed / Suspended screen
    await assertSucceeds(getDoc(doc(db, 'memberships', `${ROOM_A}_${uid}`)));

    // Cannot read other users' memberships or any room data
    await assertFails(getDoc(doc(db, 'memberships', `${ROOM_A}_uid_owner_a`)));
    await assertFails(getDoc(doc(db, 'rooms', ROOM_A)));
    await assertFails(getDoc(doc(db, 'room_secrets', ROOM_A)));
    await assertFails(getDoc(doc(db, 'halls', 'hall_a1')));
    await assertFails(getDoc(doc(db, 'customers', 'cust_a1')));
    await assertFails(getDoc(doc(db, 'bookings', 'book_a1')));
    await assertFails(getDoc(doc(db, 'booking_financials', 'book_a1')));
    await assertFails(getDoc(doc(db, 'payments', 'pay_a1')));
    await assertFails(getDoc(doc(db, 'expenses', 'exp_a1')));
    await assertFails(getDoc(doc(db, 'audit_logs', 'log_a1')));
  }
});

test('4. VIEWER and STAFF: operational reads allowed; money, secrets, audit logs & unauthorized writes denied; Staff cost toggle enforced', async () => {
  const viewerDb = testEnv.authenticatedContext('uid_viewer_a').firestore();
  const staffDb = testEnv.authenticatedContext('uid_staff_a').firestore();

  // Both can read operational room, hall, customer, booking
  for (const db of [viewerDb, staffDb]) {
    await assertSucceeds(getDoc(doc(db, 'rooms', ROOM_A)));
    await assertSucceeds(getDoc(doc(db, 'halls', 'hall_a1')));
    await assertSucceeds(getDoc(doc(db, 'customers', 'cust_a1')));
    await assertSucceeds(getDoc(doc(db, 'bookings', 'book_a1')));

    // Strictly denied financial, secret, audit, and other members' docs
    await assertFails(getDoc(doc(db, 'room_secrets', ROOM_A)));
    await assertFails(getDoc(doc(db, 'booking_financials', 'book_a1')));
    await assertFails(getDoc(doc(db, 'payments', 'pay_a1')));
    await assertFails(getDoc(doc(db, 'expenses', 'exp_a1')));
    await assertFails(getDoc(doc(db, 'audit_logs', 'log_a1')));
    await assertFails(getDoc(doc(db, 'memberships', `${ROOM_A}_uid_owner_a`)));
  }

  // Viewer cannot create customers; Staff CAN create valid customer with serverTimestamp
  await assertFails(
    setDoc(doc(viewerDb, 'customers', 'cust_v1'), {
      id: 'cust_v1',
      room_id: ROOM_A,
      name: 'Viewer Cust',
      phone: '01700000000',
      is_deleted: false,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    })
  );

  await assertSucceeds(
    setDoc(doc(staffDb, 'customers', 'cust_s1'), {
      id: 'cust_s1',
      room_id: ROOM_A,
      name: 'Staff Cust',
      phone: '01711223344',
      is_deleted: false,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    })
  );

  // Staff CANNOT soft-delete customer (Manager/Owner only)
  await assertFails(
    updateDoc(doc(staffDb, 'customers', 'cust_s1'), {
      is_deleted: true,
      updated_at: serverTimestamp(),
    })
  );

  // Staff CANNOT create expense when allow_staff_costs == false (default)
  await assertFails(
    setDoc(doc(staffDb, 'expenses', 'exp_staff_blocked'), {
      id: 'exp_staff_blocked',
      room_id: ROOM_A,
      category: 'CLEANING',
      entry_type: 'EXPENSE',
      amount: 1200,
      expense_date: '2026-11-26',
      recorded_by_user_id: 'uid_staff_a',
      is_reversed: false,
      created_at: serverTimestamp(),
    })
  );

  // Enable allow_staff_costs on Room A -> Staff CAN create valid expense, still CANNOT read/delete expenses
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), 'rooms', ROOM_A), { allow_staff_costs: true });
  });

  await assertSucceeds(
    setDoc(doc(staffDb, 'expenses', 'exp_staff_allowed'), {
      id: 'exp_staff_allowed',
      room_id: ROOM_A,
      category: 'CLEANING',
      entry_type: 'EXPENSE',
      amount: 1200,
      expense_date: '2026-11-26',
      recorded_by_user_id: 'uid_staff_a',
      is_reversed: false,
      created_at: serverTimestamp(),
    })
  );

  await assertFails(getDoc(doc(staffDb, 'expenses', 'exp_staff_allowed')));
  await assertFails(deleteDoc(doc(staffDb, 'expenses', 'exp_staff_allowed')));
});

test('5. MANAGER vs OWNER boundaries & Cross-Room ID Tampering (Room B Owner -> Room A)', async () => {
  const managerDb = testEnv.authenticatedContext('uid_manager_a').firestore();
  const ownerADb = testEnv.authenticatedContext('uid_owner_a').firestore();
  const ownerBDb = testEnv.authenticatedContext('uid_owner_b').firestore();

  // Manager CAN read financials, payments, expenses, memberships, and create halls
  await assertSucceeds(getDoc(doc(managerDb, 'booking_financials', 'book_a1')));
  await assertSucceeds(getDoc(doc(managerDb, 'payments', 'pay_a1')));
  await assertSucceeds(getDoc(doc(managerDb, 'expenses', 'exp_a1')));
  await assertSucceeds(getDoc(doc(managerDb, 'memberships', `${ROOM_A}_uid_staff_a`)));

  // Manager CANNOT read room_secrets, audit_logs, or update room settings
  await assertFails(getDoc(doc(managerDb, 'room_secrets', ROOM_A)));
  await assertFails(getDoc(doc(managerDb, 'audit_logs', 'log_a1')));
  await assertFails(
    updateDoc(doc(managerDb, 'rooms', ROOM_A), {
      name: 'Manager Hijack',
      updated_at: serverTimestamp(),
    })
  );

  // Owner A CAN read room_secrets and audit_logs, and update Room A (without join_code)
  await assertSucceeds(getDoc(doc(ownerADb, 'room_secrets', ROOM_A)));
  await assertSucceeds(getDoc(doc(ownerADb, 'audit_logs', 'log_a1')));
  await assertSucceeds(
    updateDoc(doc(ownerADb, 'rooms', ROOM_A), {
      name: 'Lily Community Center Main',
      updated_at: serverTimestamp(),
    })
  );

  // Even Owner A CANNOT write join_code into /rooms, or mutate room_secrets, memberships, bookings, payments, audit_logs from client
  await assertFails(
    updateDoc(doc(ownerADb, 'rooms', ROOM_A), {
      join_code: 'LEAKED12',
      updated_at: serverTimestamp(),
    })
  );
  await assertFails(setDoc(doc(ownerADb, 'room_secrets', ROOM_A), { join_code: 'HACKED99' }));
  await assertFails(deleteDoc(doc(ownerADb, 'audit_logs', 'log_a1')));
  await assertFails(deleteDoc(doc(ownerADb, 'payments', 'pay_a1')));

  // Cross-Room ID Tampering: Owner of Room B attempting to read/write Room A documents -> ALL DENIED
  await assertFails(getDoc(doc(ownerBDb, 'rooms', ROOM_A)));
  await assertFails(getDoc(doc(ownerBDb, 'room_secrets', ROOM_A)));
  await assertFails(getDoc(doc(ownerBDb, 'halls', 'hall_a1')));
  await assertFails(getDoc(doc(ownerBDb, 'customers', 'cust_a1')));
  await assertFails(getDoc(doc(ownerBDb, 'bookings', 'book_a1')));
  await assertFails(getDoc(doc(ownerBDb, 'booking_financials', 'book_a1')));
  await assertFails(getDoc(doc(ownerBDb, 'payments', 'pay_a1')));
  await assertFails(getDoc(doc(ownerBDb, 'expenses', 'exp_a1')));
  await assertFails(getDoc(doc(ownerBDb, 'audit_logs', 'log_a1')));
  await assertFails(
    getDocs(query(collection(ownerBDb, 'bookings'), where('room_id', '==', ROOM_A)))
  );
  await assertFails(
    setDoc(doc(ownerBDb, 'customers', 'tamper_cust'), {
      id: 'tamper_cust',
      room_id: ROOM_A,
      name: 'Tamper',
      phone: '01700000000',
      is_deleted: false,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    })
  );
});

test('6. STAFF invite redemption: first-time create and re-redeem after SUSPENDED (reset-pin)', async () => {
  const ownerADb = testEnv.authenticatedContext('uid_owner_a').firestore();
  const staffDb = testEnv.authenticatedContext('uid_staff_a').firestore();
  const viewerDb = testEnv.authenticatedContext('uid_viewer_a').firestore();
  const newStaffDb = testEnv.authenticatedContext('uid_staff_new').firestore();
  const suspendedDb = testEnv.authenticatedContext('uid_suspended').firestore();
  const now = Date.now();

  // Only OWNER can create/delete member_invites; STAFF and VIEWER are denied
  await assertFails(
    setDoc(doc(staffDb, 'member_invites', 'INV_STAFF_BLOCKED'), {
      id: 'INV_STAFF_BLOCKED',
      room_id: ROOM_A,
      invite_code: 'INV_STAFF_BLOCKED',
      role: 'STAFF',
      status: 'ACTIVE',
      created_by_user_id: 'uid_staff_a',
      created_at: now,
    })
  );
  await assertFails(
    setDoc(doc(viewerDb, 'member_invites', 'INV_VIEWER_BLOCKED'), {
      id: 'INV_VIEWER_BLOCKED',
      room_id: ROOM_A,
      invite_code: 'INV_VIEWER_BLOCKED',
      role: 'STAFF',
      status: 'ACTIVE',
      created_by_user_id: 'uid_viewer_a',
      created_at: now,
    })
  );

  await assertSucceeds(
    setDoc(doc(ownerADb, 'member_invites', 'INV_STAFF_CREATE'), {
      id: 'INV_STAFF_CREATE',
      room_id: ROOM_A,
      invite_code: 'INV_STAFF_CREATE',
      member_name: 'New Staff',
      display_name: 'New Staff',
      role: 'STAFF',
      status: 'ACTIVE',
      expires_at: now + 86_400_000,
      created_by_user_id: 'uid_owner_a',
      created_at: now,
    })
  );
  await assertSucceeds(
    setDoc(doc(ownerADb, 'member_invites', 'INV_STAFF_RESET'), {
      id: 'INV_STAFF_RESET',
      room_id: ROOM_A,
      invite_code: 'INV_STAFF_RESET',
      member_name: 'Suspended Staff',
      display_name: 'Suspended Staff',
      role: 'STAFF',
      status: 'ACTIVE',
      expires_at: now + 86_400_000,
      created_by_user_id: 'uid_owner_a',
      created_at: now,
    })
  );

  await assertFails(deleteDoc(doc(staffDb, 'member_invites', 'INV_STAFF_CREATE')));
  await assertFails(deleteDoc(doc(viewerDb, 'member_invites', 'INV_STAFF_CREATE')));

  // 6a. First-time STAFF invite redemption (create memberships/{roomId}_{uid})
  const createBatch = writeBatch(newStaffDb);
  createBatch.set(
    doc(newStaffDb, 'users', 'uid_staff_new'),
    {
      id: 'uid_staff_new',
      email: 'newstaff.abcd2345@member.lilycc.app',
      name: 'New Staff',
      picture: null,
      preferred_language: 'bn',
      created_at: now,
      updated_at: now,
    },
    { merge: true }
  );
  createBatch.set(doc(newStaffDb, 'memberships', `${ROOM_A}_uid_staff_new`), {
    id: `${ROOM_A}_uid_staff_new`,
    room_id: ROOM_A,
    user_id: 'uid_staff_new',
    user_name: 'New Staff',
    role: 'STAFF',
    status: 'ACTIVE',
    invite_id: 'INV_STAFF_CREATE',
    created_at: now,
    updated_at: now,
  });
  createBatch.update(doc(newStaffDb, 'member_invites', 'INV_STAFF_CREATE'), {
    status: 'USED',
    used_by_user_id: 'uid_staff_new',
    used_at: now,
  });
  await assertSucceeds(createBatch.commit());

  // 6b. Re-redeem invite after SUSPENDED (update existing memberships/{roomId}_{uid} via reset-pin flow)
  const reRedeemBatch = writeBatch(suspendedDb);
  reRedeemBatch.set(
    doc(suspendedDb, 'users', 'uid_suspended'),
    {
      id: 'uid_suspended',
      email: 'suspended.abcd2345@member.lilycc.app',
      name: 'Suspended Staff',
      picture: null,
      preferred_language: 'bn',
      created_at: now,
      updated_at: now,
    },
    { merge: true }
  );
  reRedeemBatch.set(doc(suspendedDb, 'memberships', `${ROOM_A}_uid_suspended`), {
    id: `${ROOM_A}_uid_suspended`,
    room_id: ROOM_A,
    user_id: 'uid_suspended',
    user_name: 'Suspended Staff',
    role: 'STAFF',
    status: 'ACTIVE',
    invite_id: 'INV_STAFF_RESET',
    created_at: now,
    updated_at: now,
  });
  reRedeemBatch.update(doc(suspendedDb, 'member_invites', 'INV_STAFF_RESET'), {
    status: 'USED',
    used_by_user_id: 'uid_suspended',
    used_at: now,
  });
  await assertSucceeds(reRedeemBatch.commit());

  // 6c. Negative checks: cannot reuse USED invite, escalate role, or self-activate without invite
  await assertFails(
    setDoc(doc(suspendedDb, 'memberships', `${ROOM_A}_uid_suspended`), {
      id: `${ROOM_A}_uid_suspended`,
      room_id: ROOM_A,
      user_id: 'uid_suspended',
      user_name: 'Suspended Staff',
      role: 'STAFF',
      status: 'ACTIVE',
      invite_id: 'INV_STAFF_RESET',
      created_at: now,
      updated_at: now,
    })
  );
  await assertFails(
    updateDoc(doc(staffDb, 'memberships', `${ROOM_A}_uid_staff_a`), {
      role: 'OWNER',
      updated_at: now,
    })
  );
  await assertFails(
    updateDoc(doc(viewerDb, 'memberships', `${ROOM_A}_uid_viewer_a`), {
      role: 'MANAGER',
      status: 'ACTIVE',
      updated_at: now,
    })
  );
  await assertFails(
    updateDoc(doc(staffDb, 'memberships', `${ROOM_A}_uid_viewer_a`), {
      role: 'STAFF',
      updated_at: now,
    })
  );
});

test('7. STAFF atomic POST /bookings transaction writes & strict STAFF/VIEWER restrictions', async () => {
  const staffDb = testEnv.authenticatedContext('uid_staff_a').firestore();
  const viewerDb = testEnv.authenticatedContext('uid_viewer_a').firestore();
  const now = Date.now();
  const counterRef = doc(staffDb, 'booking_counters', `${ROOM_A}_2026`);

  // 7a. First atomic booking transaction by STAFF (creates booking_counters + slot lock + booking + financials + payment + notification)
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const lockRef = doc(staffDb, 'booking_slot_locks', 'hall_a1_2026-12-20_DAY');
      const lockSnap = await tx.get(lockRef);
      const counterSnap = await tx.get(counterRef);
      assert.equal(lockSnap.exists(), false);
      const nextSeq = (counterSnap.exists() ? Number(counterSnap.data()?.last_seq || 0) : 0) + 1;

      tx.set(counterRef, { room_id: ROOM_A, year: 2026, last_seq: nextSeq }, { merge: true });
      tx.set(lockRef, {
        id: 'hall_a1_2026-12-20_DAY',
        room_id: ROOM_A,
        hall_id: 'hall_a1',
        event_date: '2026-12-20',
        locked_slot: 'DAY',
        booking_id: 'book_staff_tx1',
      });
      tx.set(doc(staffDb, 'bookings', 'book_staff_tx1'), {
        id: 'book_staff_tx1',
        room_id: ROOM_A,
        booking_number: 'LCC-2026-0001',
        customer_id: 'cust_a1',
        customer_name: 'Rahim Uddin',
        customer_phone: '01700000000',
        customer_address: '',
        hall_id: 'hall_a1',
        hall_name: 'Shapla Hall',
        event_type: 'WEDDING',
        event_date: '2026-12-20',
        slot: 'DAY',
        start_time: '08:00',
        end_time: '16:00',
        guest_count: 250,
        status: 'CONFIRMED',
        notes: null,
        is_deleted: false,
        created_by_user_id: 'uid_staff_a',
        created_by_name: 'Staff A',
        created_at: now,
        updated_at: now,
      });
      tx.set(doc(staffDb, 'booking_financials', 'book_staff_tx1'), {
        booking_id: 'book_staff_tx1',
        room_id: ROOM_A,
        base_price: 35000,
        hall_rent: 35000,
        extra_services_amount: 0,
        total_amount: 35000,
        advance_amount: 10000,
        due_amount: 25000,
        updated_at: now,
      });
      tx.set(doc(staffDb, 'payments', 'pay_staff_tx1'), {
        id: 'pay_staff_tx1',
        room_id: ROOM_A,
        booking_id: 'book_staff_tx1',
        receipt_number: 'MR-2026-0001',
        payment_type: 'ADVANCE',
        amount: 10000,
        payment_date: '2026-12-05',
        method: 'CASH',
        received_by_user_id: 'uid_staff_a',
        received_by_name: 'Staff A',
        is_reversed: false,
        created_at: now,
      });
      tx.set(doc(staffDb, 'notifications', 'notif_staff_tx1'), {
        id: 'notif_staff_tx1',
        room_id: ROOM_A,
        type: 'NEW_BOOKING',
        booking_id: 'book_staff_tx1',
        slot: 'DAY',
        event_date: '2026-12-20',
        title_bn: 'নতুন বুকিং (LCC-2026-0001)',
        title_en: 'New Booking (LCC-2026-0001)',
        message_bn: 'Rahim Uddin • 2026-12-20 (দিন)',
        message_en: 'Rahim Uddin • 2026-12-20 (DAY)',
        created_at: now,
      });
    })
  );

  // 7b. Second atomic booking transaction by STAFF ({ merge: true } update on existing booking_counters)
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const lockRef = doc(staffDb, 'booking_slot_locks', 'hall_a1_2026-12-21_NIGHT');
      const lockSnap = await tx.get(lockRef);
      const counterSnap = await tx.get(counterRef);
      assert.equal(lockSnap.exists(), false);
      assert.equal(counterSnap.exists(), true);
      const nextSeq = Number(counterSnap.data()?.last_seq || 0) + 1;

      tx.set(counterRef, { room_id: ROOM_A, year: 2026, last_seq: nextSeq }, { merge: true });
      tx.set(lockRef, {
        id: 'hall_a1_2026-12-21_NIGHT',
        room_id: ROOM_A,
        hall_id: 'hall_a1',
        event_date: '2026-12-21',
        locked_slot: 'NIGHT',
        booking_id: 'book_staff_tx2',
      });
      tx.set(doc(staffDb, 'bookings', 'book_staff_tx2'), {
        id: 'book_staff_tx2',
        room_id: ROOM_A,
        booking_number: 'LCC-2026-0002',
        customer_id: 'cust_a1',
        customer_name: 'Rahim Uddin',
        customer_phone: '01700000000',
        customer_address: '',
        hall_id: 'hall_a1',
        hall_name: 'Shapla Hall',
        event_type: 'WEDDING',
        event_date: '2026-12-21',
        slot: 'NIGHT',
        start_time: '18:00',
        end_time: '00:00',
        guest_count: 300,
        status: 'CONFIRMED',
        notes: null,
        is_deleted: false,
        created_by_user_id: 'uid_staff_a',
        created_by_name: 'Staff A',
        created_at: now,
        updated_at: now,
      });
      tx.set(doc(staffDb, 'booking_financials', 'book_staff_tx2'), {
        booking_id: 'book_staff_tx2',
        room_id: ROOM_A,
        base_price: 45000,
        hall_rent: 45000,
        extra_services_amount: 0,
        total_amount: 45000,
        advance_amount: 15000,
        due_amount: 30000,
        updated_at: now,
      });
      tx.set(doc(staffDb, 'payments', 'pay_staff_tx2'), {
        id: 'pay_staff_tx2',
        room_id: ROOM_A,
        booking_id: 'book_staff_tx2',
        receipt_number: 'MR-2026-0002',
        payment_type: 'ADVANCE',
        amount: 15000,
        payment_date: '2026-12-05',
        method: 'CASH',
        received_by_user_id: 'uid_staff_a',
        received_by_name: 'Staff A',
        is_reversed: false,
        created_at: now,
      });
      tx.set(doc(staffDb, 'notifications', 'notif_staff_tx2'), {
        id: 'notif_staff_tx2',
        room_id: ROOM_A,
        type: 'NEW_BOOKING',
        booking_id: 'book_staff_tx2',
        slot: 'NIGHT',
        event_date: '2026-12-21',
        title_bn: 'নতুন বুকিং (LCC-2026-0002)',
        title_en: 'New Booking (LCC-2026-0002)',
        message_bn: 'Rahim Uddin • 2026-12-21 (রাত)',
        message_en: 'Rahim Uddin • 2026-12-21 (NIGHT)',
        created_at: now,
      });
    })
  );

  // 7c. STAFF remains strictly denied from reading/updating/deleting financials, payments, secrets, audit logs, and rooms updates
  await assertFails(getDoc(doc(staffDb, 'booking_financials', 'book_staff_tx1')));
  await assertFails(
    getDocs(query(collection(staffDb, 'booking_financials'), where('room_id', '==', ROOM_A)))
  );
  await assertFails(
    updateDoc(doc(staffDb, 'booking_financials', 'book_staff_tx1'), { due_amount: 0 })
  );
  await assertFails(deleteDoc(doc(staffDb, 'booking_financials', 'book_staff_tx1')));

  await assertFails(getDoc(doc(staffDb, 'payments', 'pay_staff_tx1')));
  await assertFails(
    getDocs(query(collection(staffDb, 'payments'), where('room_id', '==', ROOM_A)))
  );
  await assertFails(updateDoc(doc(staffDb, 'payments', 'pay_staff_tx1'), { amount: 0 }));
  await assertFails(deleteDoc(doc(staffDb, 'payments', 'pay_staff_tx1')));

  await assertFails(getDoc(doc(staffDb, 'room_secrets', ROOM_A)));
  await assertFails(getDoc(doc(staffDb, 'audit_logs', 'log_a1')));
  await assertFails(updateDoc(doc(staffDb, 'rooms', ROOM_A), { name: 'Staff Hijack' }));

  // 7d. VIEWER is strictly read-only and fails every booking transaction write (both individual & batch/tx)
  await assertFails(
    setDoc(
      doc(viewerDb, 'booking_counters', `${ROOM_A}_2026`),
      { room_id: ROOM_A, year: 2026, last_seq: 99 },
      { merge: true }
    )
  );
  await assertFails(
    setDoc(doc(viewerDb, 'booking_slot_locks', 'hall_a1_2026-12-22_DAY'), {
      id: 'hall_a1_2026-12-22_DAY',
      room_id: ROOM_A,
      hall_id: 'hall_a1',
      event_date: '2026-12-22',
      locked_slot: 'DAY',
      booking_id: 'book_viewer_tx',
    })
  );
  await assertFails(
    setDoc(doc(viewerDb, 'bookings', 'book_viewer_tx'), {
      id: 'book_viewer_tx',
      room_id: ROOM_A,
      hall_id: 'hall_a1',
      event_date: '2026-12-22',
      slot: 'DAY',
      status: 'CONFIRMED',
      created_at: now,
      updated_at: now,
    })
  );
  await assertFails(
    setDoc(doc(viewerDb, 'booking_financials', 'book_viewer_tx'), {
      booking_id: 'book_viewer_tx',
      room_id: ROOM_A,
      total_amount: 1000,
      updated_at: now,
    })
  );
  await assertFails(
    setDoc(doc(viewerDb, 'payments', 'pay_viewer_tx'), {
      id: 'pay_viewer_tx',
      room_id: ROOM_A,
      booking_id: 'book_viewer_tx',
      amount: 500,
      created_at: now,
    })
  );
  await assertFails(
    setDoc(doc(viewerDb, 'notifications', 'notif_viewer_tx'), {
      id: 'notif_viewer_tx',
      room_id: ROOM_A,
      type: 'NEW_BOOKING',
      created_at: now,
    })
  );
  await assertFails(updateDoc(doc(viewerDb, 'bookings', 'book_a1'), { notes: 'Viewer edit' }));
  await assertFails(deleteDoc(doc(viewerDb, 'bookings', 'book_a1')));
  await assertFails(
    runTransaction(viewerDb, async (tx) => {
      tx.set(doc(viewerDb, 'booking_slot_locks', 'hall_a1_2026-12-22_DAY'), {
        id: 'hall_a1_2026-12-22_DAY',
        room_id: ROOM_A,
        hall_id: 'hall_a1',
        event_date: '2026-12-22',
        locked_slot: 'DAY',
        booking_id: 'book_viewer_tx',
      });
      tx.set(doc(viewerDb, 'bookings', 'book_viewer_tx'), {
        id: 'book_viewer_tx',
        room_id: ROOM_A,
        status: 'CONFIRMED',
      });
    })
  );
});

test('8. Owner creates new room via atomic writeBatch and sequential hall write (regression test)', async () => {
  const newOwnerUid = 'uid_new_room_owner';
  const outsiderUid = 'uid_noroom';
  const newOwnerDb = testEnv.authenticatedContext(newOwnerUid).firestore();
  const outsiderDb = testEnv.authenticatedContext(outsiderUid).firestore();
  const now = Date.now();

  // 8a. Atomic 5-document writeBatch bootstrap (rooms + memberships + room_secrets + room_join_lookup + halls)
  const batchRoomId = 'room_atomic_new';
  const batchJoinCode = 'ATOM1234';
  const batchHallId = 'hall_atomic_new';
  const atomicBatch = writeBatch(newOwnerDb);
  atomicBatch.set(doc(newOwnerDb, 'rooms', batchRoomId), {
    id: batchRoomId,
    name: 'Atomic Owner Hall',
    logo: null,
    address: 'Dhaka',
    phone: '01711111111',
    default_language: 'bn',
    join_approval_required: true,
    allow_staff_costs: false,
    is_deleted: false,
    created_by_user_id: newOwnerUid,
    created_at: now,
    updated_at: now,
  });
  atomicBatch.set(doc(newOwnerDb, 'memberships', `${batchRoomId}_${newOwnerUid}`), {
    id: `${batchRoomId}_${newOwnerUid}`,
    room_id: batchRoomId,
    user_id: newOwnerUid,
    user_name: 'New Room Owner',
    role: 'OWNER',
    status: 'ACTIVE',
    created_at: now,
    updated_at: now,
  });
  atomicBatch.set(doc(newOwnerDb, 'room_secrets', batchRoomId), {
    room_id: batchRoomId,
    join_code: batchJoinCode,
    updated_at: now,
  });
  atomicBatch.set(doc(newOwnerDb, 'room_join_lookup', batchJoinCode), {
    room_id: batchRoomId,
    join_code: batchJoinCode,
    updated_at: now,
  });
  atomicBatch.set(doc(newOwnerDb, 'halls', batchHallId), {
    id: batchHallId,
    room_id: batchRoomId,
    name: 'Atomic Owner Hall',
    capacity: 500,
    day_price: 0,
    night_price: 0,
    full_price: 0,
    is_active: 1,
    is_deleted: false,
    created_at: now,
    updated_at: now,
  });
  await assertSucceeds(atomicBatch.commit());

  // 8b. Sequential bootstrap (4-doc batch followed by hall setDoc, matching mobile firebaseBackend)
  const seqRoomId = 'room_seq_new';
  const seqJoinCode = 'SEQU5678';
  const seqHallId = 'hall_seq_new';
  const seqBatch = writeBatch(newOwnerDb);
  seqBatch.set(doc(newOwnerDb, 'rooms', seqRoomId), {
    id: seqRoomId,
    name: 'Sequential Owner Hall',
    logo: null,
    address: 'Chattogram',
    phone: '01822222222',
    default_language: 'bn',
    join_approval_required: true,
    allow_staff_costs: false,
    is_deleted: false,
    created_by_user_id: newOwnerUid,
    created_at: now,
    updated_at: now,
  });
  seqBatch.set(doc(newOwnerDb, 'memberships', `${seqRoomId}_${newOwnerUid}`), {
    id: `${seqRoomId}_${newOwnerUid}`,
    room_id: seqRoomId,
    user_id: newOwnerUid,
    user_name: 'New Room Owner',
    role: 'OWNER',
    status: 'ACTIVE',
    created_at: now,
    updated_at: now,
  });
  seqBatch.set(doc(newOwnerDb, 'room_secrets', seqRoomId), {
    room_id: seqRoomId,
    join_code: seqJoinCode,
    updated_at: now,
  });
  seqBatch.set(doc(newOwnerDb, 'room_join_lookup', seqJoinCode), {
    room_id: seqRoomId,
    join_code: seqJoinCode,
    updated_at: now,
  });
  await assertSucceeds(seqBatch.commit());
  await assertSucceeds(
    setDoc(doc(newOwnerDb, 'halls', seqHallId), {
      id: seqHallId,
      room_id: seqRoomId,
      name: 'Sequential Owner Hall',
      capacity: 500,
      day_price: 0,
      night_price: 0,
      full_price: 0,
      is_active: 1,
      is_deleted: false,
      created_at: now,
      updated_at: now,
    })
  );

  // 8c. Negative check: outsider creating a room cannot create a hall inside another room
  const badBatch = writeBatch(outsiderDb);
  badBatch.set(doc(outsiderDb, 'rooms', 'room_outsider_decoy'), {
    id: 'room_outsider_decoy',
    name: 'Decoy',
    created_by_user_id: outsiderUid,
    created_at: now,
    updated_at: now,
  });
  badBatch.set(doc(outsiderDb, 'halls', 'hall_cross_tamper'), {
    id: 'hall_cross_tamper',
    room_id: batchRoomId,
    name: 'Tampered Hall',
    created_at: now,
    updated_at: now,
  });
  await assertFails(badBatch.commit());
});

test('Teardown Firestore Rules Emulator Environment', async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});
