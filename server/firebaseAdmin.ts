import { initializeApp as initAdminApp, getApps as getAdminApps, cert, applicationDefault, type App as AdminApp } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore, FieldValue, type Firestore as AdminFirestore } from 'firebase-admin/firestore';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import fs from 'fs';
import path from 'path';
import { getConfig } from './config.js';

let adminApp: AdminApp | null = null;
let adminDb: AdminFirestore | null = null;
let initAttempted = false;
let mode: 'admin' | 'none' = 'none';
const syncedAuthEmails = new Set<string>();

function findServiceAccountPath(): string | null {
  const candidates = [
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH,
    process.env.GOOGLE_APPLICATION_CREDENTIALS,
    path.resolve(process.cwd(), 'data/firebase-service-account.json'),
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }

  return null;
}

async function ensureFirebaseBackend(): Promise<'admin' | 'none'> {
  if (process.env.NODE_TEST_CONTEXT || process.argv.includes('--test')) {
    return 'none';
  }
  if (mode === 'admin' && adminDb) return 'admin';

  if (!initAttempted) {
    initAttempted = true;
    try {
      let app: AdminApp | undefined = getAdminApps()[0];
      const keyPath = findServiceAccountPath();
      if (keyPath) {
        const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
        if (!app) {
          app = initAdminApp({
            credential: cert(serviceAccount),
            projectId: serviceAccount.project_id || process.env.FIREBASE_PROJECT_ID,
          });
        }
        adminApp = app;
        adminDb = getAdminFirestore(app);
        adminDb.settings({ ignoreUndefinedProperties: true });
        mode = 'admin';
        console.log('[Firebase] Connected Admin SDK via service account key.');
        return 'admin';
      } else if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
        if (!app) {
          app = initAdminApp({
            credential: cert(serviceAccount),
            projectId: serviceAccount.project_id || process.env.FIREBASE_PROJECT_ID,
          });
        }
        adminApp = app;
        adminDb = getAdminFirestore(app);
        adminDb.settings({ ignoreUndefinedProperties: true });
        mode = 'admin';
        console.log('[Firebase] Connected Admin SDK via FIREBASE_SERVICE_ACCOUNT_JSON.');
        return 'admin';
      } else if (process.env.K_SERVICE || process.env.GOOGLE_CLOUD_PROJECT) {
        // Managed GCP / Cloud Run Workload Identity (ADC)
        if (!app) {
          app = initAdminApp({
            credential: applicationDefault(),
            projectId: process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT,
          });
        }
        adminApp = app;
        adminDb = getAdminFirestore(app);
        adminDb.settings({ ignoreUndefinedProperties: true });
        mode = 'admin';
        console.log('[Firebase] Connected Admin SDK via Application Default Credentials.');
        return 'admin';
      }
    } catch (err: any) {
      console.warn('[Firebase] Admin SDK init skipped:', err.message);
    }
  }

  return 'none';
}

if (!process.env.NODE_TEST_CONTEXT && !process.argv.includes('--test')) {
  void ensureFirebaseBackend();
}

export function isFirestoreEnabled(): boolean {
  return mode === 'admin' && adminDb !== null;
}

export function getFirebaseProjectId(): string {
  return (process.env.FIREBASE_PROJECT_ID || '').trim() || 'unconfigured';
}

/**
 * Checks whether a user is allowed to sign in / keep an active session based on
 * Firebase Authentication status (blocks disabled or deleted Firebase Auth users).
 */
export async function verifyFirebaseAuthAccess(
  emailRaw: string,
  existingUserInDb: boolean
): Promise<{ allowed: boolean; reason?: 'DISABLED' | 'DELETED' }> {
  if (process.env.NODE_TEST_CONTEXT || process.argv.includes('--test')) {
    return { allowed: true };
  }
  const email = (emailRaw || '').trim().toLowerCase();
  if (!email || !email.includes('@')) return { allowed: true };

  const activeMode = await ensureFirebaseBackend();
  if (activeMode !== 'admin' || !adminApp) return { allowed: true };

  try {
    const auth = getAdminAuth(adminApp);
    const existing = await auth.getUserByEmail(email);
    if (existing.disabled) {
      return { allowed: false, reason: 'DISABLED' };
    }
    return { allowed: true };
  } catch (err: any) {
    if (err?.code === 'auth/user-not-found') {
      if (existingUserInDb && !email.endsWith('@member.lilycc.local')) {
        return { allowed: false, reason: 'DELETED' };
      }
      return { allowed: true };
    }
    console.warn(`[Firebase Auth] Access check skipped for ${email}:`, err?.message);
    return { allowed: true };
  }
}

/**
 * Ensures a Google/app user exists in Firebase Authentication so they appear
 * in the Firebase Console Authentication -> Users list.
 */
export async function syncUserToFirebaseAuth(
  user: {
    id: string;
    email: string;
    name?: string | null;
    picture?: string | null;
  },
  allowCreate = true
): Promise<void> {
  const email = (user.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) return;

  const activeMode = await ensureFirebaseBackend();
  if (activeMode !== 'admin' || !adminApp) return;

  try {
    const auth = getAdminAuth(adminApp);
    const displayName = (user.name || '').trim() || undefined;
    const photoURL =
      user.picture && /^https?:\/\//i.test(user.picture) ? user.picture : undefined;

    try {
      const existing = await auth.getUserByEmail(email);
      const needsUpdate =
        (displayName && existing.displayName !== displayName) ||
        (photoURL && existing.photoURL !== photoURL);
      if (needsUpdate) {
        await auth.updateUser(existing.uid, {
          ...(displayName ? { displayName } : {}),
          ...(photoURL ? { photoURL } : {}),
        });
      }
      syncedAuthEmails.add(email);
    } catch (err: any) {
      if (err?.code === 'auth/user-not-found') {
        if (!allowCreate) return;
        try {
          await auth.createUser({
            uid: String(user.id),
            email,
            emailVerified: true,
            ...(displayName ? { displayName } : {}),
            ...(photoURL ? { photoURL } : {}),
          });
        } catch (createErr: any) {
          if (createErr?.code === 'auth/uid-already-exists') {
            await auth.createUser({
              email,
              emailVerified: true,
              ...(displayName ? { displayName } : {}),
              ...(photoURL ? { photoURL } : {}),
            });
          } else {
            throw createErr;
          }
        }
        syncedAuthEmails.add(email);
        console.log(`[Firebase Auth] Created user record for ${email}`);
      } else {
        console.warn(`[Firebase Auth] Lookup failed for ${email}:`, err?.message);
      }
    }
  } catch (err: any) {
    console.warn('[Firebase Auth] Sync error:', err?.message);
  }
}

function isDemoRecord(data: Record<string, any> | undefined | null): boolean {
  if (!data) return false;
  if (
    data.is_demo === 1 ||
    data.is_demo === true ||
    data.is_demo === '1' ||
    data.is_demo === 'true'
  ) {
    return true;
  }
  for (const field of ['name', 'notes', 'note']) {
    if (typeof data[field] === 'string' && data[field].includes('[DEMO]')) {
      return true;
    }
  }
  return false;
}

/**
 * Permanently removes all demo records (`is_demo = 1` / `is_demo = true` / `[DEMO]`)
 * from both SQLite and Cloud Firestore so deleted demo data never returns.
 */
export async function purgeDemoDataFromSqliteAndFirestore(
  sqliteDb: any
): Promise<{ sqliteDeleted: number; firestoreDeleted: number }> {
  let sqliteDeleted = 0;
  try {
    sqliteDb.exec('PRAGMA foreign_keys = OFF');
    try {
      const queries = [
        "DELETE FROM payments WHERE is_demo = 1 OR COALESCE(note, '') LIKE '%[DEMO]%'",
        "DELETE FROM expenses WHERE is_demo = 1 OR COALESCE(note, '') LIKE '%[DEMO]%'",
        "DELETE FROM bookings WHERE is_demo = 1 OR COALESCE(notes, '') LIKE '%[DEMO]%'",
        "DELETE FROM customers WHERE is_demo = 1 OR COALESCE(name, '') LIKE '%[DEMO]%'",
        "DELETE FROM halls WHERE is_demo = 1 OR COALESCE(name, '') LIKE '%[DEMO]%'",
      ];
      for (const sql of queries) {
        try {
          const res = sqliteDb.prepare(sql).run();
          sqliteDeleted += Number(res?.changes || 0);
        } catch {
          // Ignore if table or column does not exist
        }
      }
    } finally {
      sqliteDb.exec('PRAGMA foreign_keys = ON');
    }
  } catch (err: any) {
    console.warn('[Demo Purge] SQLite purge error:', err?.message);
  }

  let firestoreDeleted = 0;
  const activeMode = await ensureFirebaseBackend();
  if (activeMode === 'admin' && adminDb) {
    const dbRef = adminDb;
    const collections = ['payments', 'expenses', 'bookings', 'customers', 'halls'];
    for (const col of collections) {
      try {
        const snap = await dbRef.collection(col).get();
        if (snap.empty) continue;
        let batch = dbRef.batch();
        let count = 0;
        for (const docSnap of snap.docs) {
          if (!isDemoRecord(docSnap.data())) continue;
          batch.delete(docSnap.ref);
          if (col === 'bookings') {
            batch.delete(dbRef.collection('booking_financials').doc(docSnap.id));
          }
          count++;
          firestoreDeleted++;
          if (count % 400 === 0) {
            await batch.commit();
            batch = dbRef.batch();
          }
        }
        if (count % 400 !== 0) await batch.commit();
      } catch (err: any) {
        console.warn(`[Demo Purge] Firestore ${col} error:`, err?.message);
      }
    }
  }

  if (sqliteDeleted > 0 || firestoreDeleted > 0) {
    console.log(
      `[Demo Purge] Removed demo data: SQLite=${sqliteDeleted}, Firestore=${firestoreDeleted}`
    );
  }
  return { sqliteDeleted, firestoreDeleted };
}

/**
 * Syncs SQLite tables into Cloud Firestore via Firebase Admin SDK ONLY (never via client superuser UID):
 * - `join_code` is STRIPPED from `rooms/{roomId}` and stored ONLY in owner-only `room_secrets/{roomId}`.
 * - Financial totals are STRIPPED from `bookings/{bookingId}` and stored ONLY in manager/owner `booking_financials/{bookingId}`.
 * - Public version configuration is published read-only to `app_config/version`.
 */
export async function syncAllSqliteToFirestore(
  sqliteDb: any
): Promise<{ synced: Record<string, number>; enabled: boolean; mode: string }> {
  const activeMode = await ensureFirebaseBackend();
  if (activeMode === 'none' || !adminDb) {
    return { synced: {}, enabled: false, mode: 'none' };
  }

  const dbRef = adminDb;
  const writeDocs = async (
    collectionName: string,
    items: Array<{ id: string; data: Record<string, any> }>
  ) => {
    if (items.length === 0) return 0;
    let batch = dbRef.batch();
    let count = 0;
    for (const item of items) {
      batch.set(
        dbRef.collection(collectionName).doc(item.id),
        { ...item.data, _synced_at: FieldValue.serverTimestamp() },
        { merge: true }
      );
      count++;
      if (count % 400 === 0) {
        await batch.commit();
        batch = dbRef.batch();
      }
    }
    if (count % 400 !== 0) await batch.commit();
    return count;
  };

  const synced: Record<string, number> = {};

  try {
    const cfg = getConfig();
    await dbRef.collection('app_config').doc('version').set(
      {
        latestVersion: cfg.APP_LATEST_VERSION,
        minSupportedVersion: cfg.APP_MIN_SUPPORTED_VERSION,
        updateUrl: cfg.APP_UPDATE_URL,
        releaseNotesBn: cfg.APP_RELEASE_NOTES_BN,
        releaseNotesEn: cfg.APP_RELEASE_NOTES_EN,
        updated_at: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    synced.app_config = 1;

    // 1. Users (+ ensure each user exists in Firebase Authentication)
    const users = sqliteDb
      .prepare('SELECT id, google_id, email, name, picture, preferred_language, created_at, updated_at FROM users')
      .all() as any[];
    synced.users = await writeDocs(
      'users',
      users.map((u) => ({ id: String(u.id), data: u }))
    );
    for (const u of users) {
      const email = String(u.email || '').trim().toLowerCase();
      if (email && !syncedAuthEmails.has(email)) {
        await syncUserToFirebaseAuth(u, false);
      }
    }

    // 2. Rooms (WITHOUT join_code) + Room Secrets (ONLY join_code for Owner)
    const rooms = sqliteDb.prepare('SELECT * FROM rooms').all() as any[];
    synced.rooms = await writeDocs(
      'rooms',
      rooms.map((r) => {
        const { join_code: _omit, ...publicRoom } = r;
        return {
          id: String(r.id),
          data: {
            ...publicRoom,
            allow_staff_costs: Boolean(r.allow_staff_costs),
            join_approval_required: Boolean(r.join_approval_required),
            is_deleted: Boolean(r.is_deleted),
          },
        };
      })
    );
    synced.room_secrets = await writeDocs(
      'room_secrets',
      rooms.map((r) => ({
        id: String(r.id),
        data: { room_id: String(r.id), join_code: r.join_code, updated_at: FieldValue.serverTimestamp() },
      }))
    );

    // 3. Memberships
    const members = sqliteDb.prepare('SELECT * FROM room_members').all() as any[];
    synced.memberships = await writeDocs(
      'memberships',
      members.map((m) => ({ id: `${m.room_id}_${m.user_id}`, data: m }))
    );

    // 4. Halls (never sync demo rows)
    const halls = sqliteDb.prepare("SELECT * FROM halls WHERE COALESCE(is_demo, 0) = 0 AND COALESCE(name, '') NOT LIKE '%[DEMO]%'").all() as any[];
    synced.halls = await writeDocs(
      'halls',
      halls.map((h) => ({ id: String(h.id), data: { ...h, is_deleted: Boolean(h.is_deleted) } }))
    );

    // 5. Customers (sensitive fields stay encrypted/masked as stored in SQLite; never sync demo rows)
    const customers = sqliteDb.prepare("SELECT * FROM customers WHERE COALESCE(is_demo, 0) = 0 AND COALESCE(name, '') NOT LIKE '%[DEMO]%'").all() as any[];
    synced.customers = await writeDocs(
      'customers',
      customers.map((c) => ({ id: String(c.id), data: { ...c, is_deleted: Boolean(c.is_deleted) } }))
    );

    // 6. Bookings (operational fields ONLY) + Booking Financials (Manager/Owner only; never sync demo rows)
    const bookings = sqliteDb.prepare("SELECT * FROM bookings WHERE COALESCE(is_demo, 0) = 0 AND COALESCE(notes, '') NOT LIKE '%[DEMO]%'").all() as any[];
    synced.bookings = await writeDocs(
      'bookings',
      bookings.map((b) => {
        const {
          base_price: _bp,
          hall_rent: _hr,
          extra_services_amount: _esa,
          extra_services: _es,
          decoration_charge: _dc,
          catering_charge: _cc,
          sound_lighting_charge: _sl,
          other_charges: _oc,
          discount_amount: _da,
          total_amount: _ta,
          advance_amount: _aa,
          paid_amount: _pa,
          due_amount: _dua,
          ...operationalBooking
        } = b;
        return {
          id: String(b.id),
          data: { ...operationalBooking, is_deleted: Boolean(b.is_deleted) },
        };
      })
    );
    synced.booking_financials = await writeDocs(
      'booking_financials',
      bookings.map((b) => ({
        id: String(b.id),
        data: {
          booking_id: String(b.id),
          room_id: String(b.room_id),
          base_price: b.base_price ?? 0,
          hall_rent: b.hall_rent ?? 0,
          extra_services_amount: b.extra_services_amount ?? 0,
          total_amount: b.total_amount ?? 0,
          advance_amount: b.advance_amount ?? 0,
          due_amount: b.due_amount ?? 0,
          updated_at: FieldValue.serverTimestamp(),
        },
      }))
    );

    // 7. Payments (Manager/Owner only; never sync demo rows)
    const payments = sqliteDb.prepare("SELECT * FROM payments WHERE COALESCE(is_demo, 0) = 0 AND COALESCE(note, '') NOT LIKE '%[DEMO]%'").all() as any[];
    synced.payments = await writeDocs(
      'payments',
      payments.map((p) => ({ id: String(p.id), data: p }))
    );

    // 8. Expenses (Manager/Owner read; Staff create only when allow_staff_costs == true; never sync demo rows)
    const expenses = sqliteDb.prepare("SELECT * FROM expenses WHERE COALESCE(is_demo, 0) = 0 AND COALESCE(note, '') NOT LIKE '%[DEMO]%'").all() as any[];
    synced.expenses = await writeDocs(
      'expenses',
      expenses.map((e) => ({
        id: String(e.id),
        data: { ...e, is_reversed: Boolean(e.is_reversed) },
      }))
    );

    // 9. Audit Logs (Owner only, append-only)
    const audits = sqliteDb.prepare('SELECT * FROM audit_logs').all() as any[];
    synced.audit_logs = await writeDocs(
      'audit_logs',
      audits.map((a) => ({ id: String(a.id), data: a }))
    );

    // 10. Member Invites (hashes only), Member Credentials (scrypt hashes only) & Devices
    try {
      const invites = sqliteDb.prepare('SELECT * FROM member_invites').all() as any[];
      synced.member_invites = await writeDocs('member_invites', invites.map((i) => ({ id: String(i.id), data: i })));
      const devices = sqliteDb.prepare('SELECT * FROM member_devices').all() as any[];
      synced.member_devices = await writeDocs('member_devices', devices.map((d) => ({ id: String(d.id), data: d })));
      const creds = sqliteDb.prepare('SELECT * FROM member_credentials').all() as any[];
      synced.member_credentials = await writeDocs('member_credentials', creds.map((c) => ({ id: String(c.user_id), data: c })));
    } catch { }

    // 11. Active Sessions, Slot Locks, Counters, Booking History & Notifications
    try {
      const now = Date.now();
      const sessions = sqliteDb
        .prepare('SELECT * FROM sessions WHERE is_revoked = 0 AND expires_at > ?')
        .all(now) as any[];
      synced.sessions = await writeDocs('sessions', sessions.map((s) => ({ id: String(s.id), data: s })));

      const slotLocks = sqliteDb.prepare('SELECT * FROM booking_slot_locks').all() as any[];
      synced.booking_slot_locks = await writeDocs(
        'booking_slot_locks',
        slotLocks.map((l) => ({ id: String(l.id), data: l }))
      );

      const bCounters = sqliteDb.prepare('SELECT * FROM booking_counters').all() as any[];
      synced.booking_counters = await writeDocs(
        'booking_counters',
        bCounters.map((c) => ({ id: `${c.room_id}_${c.year}`, data: c }))
      );

      const rCounters = sqliteDb.prepare('SELECT * FROM receipt_counters').all() as any[];
      synced.receipt_counters = await writeDocs(
        'receipt_counters',
        rCounters.map((c) => ({ id: `${c.room_id}_${c.year}`, data: c }))
      );

      const bHistory = sqliteDb.prepare('SELECT * FROM booking_history').all() as any[];
      synced.booking_history = await writeDocs(
        'booking_history',
        bHistory.map((h) => ({ id: String(h.id), data: h }))
      );

      const notifs = sqliteDb.prepare('SELECT * FROM notifications').all() as any[];
      synced.notifications = await writeDocs(
        'notifications',
        notifs.map((n) => ({ id: String(n.id), data: n }))
      );

      const pushTokens = sqliteDb.prepare('SELECT * FROM push_tokens').all() as any[];
      synced.push_tokens = await writeDocs(
        'push_tokens',
        pushTokens.map((p) => ({ id: String(p.id), data: p }))
      );
    } catch { }
  } catch (err: any) {
    console.error('[Firebase Full Sync Error]:', err.message);
  }

  return { synced, enabled: true, mode: activeMode };
}

/**
 * Restores all collections from Cloud Firestore into local SQLite on server boot.
 * Ensures zero data loss on ephemeral 24/7 cloud hosts (Render, Railway, Cloud Run).
 */
export async function hydrateSqliteFromFirestore(sqliteDb: any): Promise<{ restored: Record<string, number>; enabled: boolean }> {
  const activeMode = await ensureFirebaseBackend();
  if (activeMode !== 'admin' || !adminDb) {
    return { restored: {}, enabled: false };
  }

  const readDocs = async (collectionName: string): Promise<Array<{ id: string; data: Record<string, any> }>> => {
    try {
      const snap = await adminDb!.collection(collectionName).get();
      return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
    } catch (err: any) {
      console.warn(`[Firebase Hydrate Skip] ${collectionName}:`, err.message);
      return [];
    }
  };

  const upsertTable = (tableName: string, rows: Record<string, any>[]) => {
    if (rows.length === 0) return 0;
    const colsInfo = sqliteDb.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    const validCols = new Set(colsInfo.map((c) => c.name));
    let count = 0;
    for (const row of rows) {
      const keys = Object.keys(row).filter((k) => validCols.has(k));
      if (keys.length === 0) continue;
      const placeholders = keys.map(() => '?').join(', ');
      const values = keys.map((k) => {
        const v = row[k];
        if (typeof v === 'boolean') return v ? 1 : 0;
        if (v && typeof v === 'object' && typeof v.toMillis === 'function') return v.toMillis();
        return v ?? null;
      });
      try {
        sqliteDb.prepare(`INSERT OR REPLACE INTO ${tableName} (${keys.join(', ')}) VALUES (${placeholders})`).run(...values);
        count++;
      } catch (err: any) {
        console.warn(`[Firebase Hydrate] Failed ${tableName} row:`, err?.message);
      }
    }
    return count;
  };

  const restored: Record<string, number> = {};
  sqliteDb.exec('PRAGMA foreign_keys = OFF');
  try {
    const users = await readDocs('users');
    // Consolidate any historical duplicate user IDs that share the same email
    // (caused by earlier cold-start logins before hydration finished).
    const emailToCanonicalId = new Map<string, string>();
    const dupUserIdToCanonical = new Map<string, string>();
    const sortedUsers = [...users].sort(
      (a, b) => Number(a.data.created_at || 0) - Number(b.data.created_at || 0)
    );
    const canonicalUsers: Record<string, any>[] = [];
    for (const u of sortedUsers) {
      const email = String(u.data.email || '').trim().toLowerCase();
      const uid = String(u.data.id || u.id);
      if (email) {
        const existingId = emailToCanonicalId.get(email);
        if (existingId && existingId !== uid) {
          dupUserIdToCanonical.set(uid, existingId);
          continue;
        }
        emailToCanonicalId.set(email, uid);
      }
      canonicalUsers.push({
        ...u.data,
        id: uid,
        email: email || `${uid}@member.lilycc.local`,
        google_id: u.data.google_id || `restored-${uid}`,
      });
    }
    const remapUid = (uid: any) => {
      const s = String(uid || '');
      return dupUserIdToCanonical.get(s) || s;
    };

    restored.users = upsertTable('users', canonicalUsers);

    const rooms = await readDocs('rooms');
    const secrets = await readDocs('room_secrets');
    const secretMap = new Map(secrets.map((s) => [s.id, s.data.join_code]));
    restored.rooms = upsertTable(
      'rooms',
      rooms.map((r) => ({
        ...r.data,
        created_by_user_id: remapUid(r.data.created_by_user_id),
        join_code: secretMap.get(r.id) || r.data.join_code || `R-${String(r.id).slice(0, 8)}`,
      }))
    );

    const members = await readDocs('memberships');
    restored.room_members = upsertTable(
      'room_members',
      members.map((m) => ({ ...m.data, user_id: remapUid(m.data.user_id) }))
    );

    const halls = (await readDocs('halls')).filter((h) => !isDemoRecord(h.data));
    restored.halls = upsertTable('halls', halls.map((h) => h.data));

    const customers = (await readDocs('customers')).filter((c) => !isDemoRecord(c.data));
    restored.customers = upsertTable('customers', customers.map((c) => c.data));

    const bookings = (await readDocs('bookings')).filter((b) => !isDemoRecord(b.data));
    const financials = await readDocs('booking_financials');
    const finMap = new Map(financials.map((f) => [f.id, f.data]));
    restored.bookings = upsertTable(
      'bookings',
      bookings.map((b) => ({ ...b.data, ...(finMap.get(b.id) || {}) }))
    );

    const payments = (await readDocs('payments')).filter((p) => !isDemoRecord(p.data));
    restored.payments = upsertTable('payments', payments.map((p) => p.data));

    const expenses = (await readDocs('expenses')).filter((e) => !isDemoRecord(e.data));
    restored.expenses = upsertTable('expenses', expenses.map((e) => e.data));

    const invites = await readDocs('member_invites');
    restored.member_invites = upsertTable('member_invites', invites.map((i) => i.data));

    const devices = await readDocs('member_devices');
    restored.member_devices = upsertTable('member_devices', devices.map((d) => d.data));

    const creds = await readDocs('member_credentials');
    restored.member_credentials = upsertTable('member_credentials', creds.map((c) => c.data));

    const sessions = await readDocs('sessions');
    restored.sessions = upsertTable(
      'sessions',
      sessions.map((s) => ({ ...s.data, user_id: remapUid(s.data.user_id) }))
    );

    const slotLocks = await readDocs('booking_slot_locks');
    restored.booking_slot_locks = upsertTable('booking_slot_locks', slotLocks.map((l) => l.data));

    const bCounters = await readDocs('booking_counters');
    restored.booking_counters = upsertTable('booking_counters', bCounters.map((c) => c.data));

    const rCounters = await readDocs('receipt_counters');
    restored.receipt_counters = upsertTable('receipt_counters', rCounters.map((c) => c.data));

    const bHistory = await readDocs('booking_history');
    restored.booking_history = upsertTable('booking_history', bHistory.map((h) => h.data));

    const notifs = await readDocs('notifications');
    restored.notifications = upsertTable('notifications', notifs.map((n) => n.data));

    const pushTokens = await readDocs('push_tokens');
    restored.push_tokens = upsertTable(
      'push_tokens',
      pushTokens.map((p) => ({ ...p.data, user_id: remapUid(p.data.user_id) }))
    );
  } finally {
    sqliteDb.exec('PRAGMA foreign_keys = ON');
  }

  console.log('[Firebase] Hydrated SQLite from Cloud Firestore:', restored);
  return { restored, enabled: true };
}

/**
 * Sends background & foreground push notifications via Expo Push Service
 * to all registered devices in a room. Never throws.
 */
export async function sendExpoPushNotifications(
  tokens: string[],
  title: string,
  body: string,
  data?: Record<string, any>
): Promise<void> {
  if (process.env.NODE_TEST_CONTEXT || process.argv.includes('--test')) return;
  const validTokens = Array.from(
    new Set(
      tokens.filter(
        (t) =>
          typeof t === 'string' &&
          (t.startsWith('ExponentPushToken[') || t.startsWith('ExpoPushToken['))
      )
    )
  );
  if (validTokens.length === 0) return;

  for (let i = 0; i < validTokens.length; i += 100) {
    const chunk = validTokens.slice(i, i + 100).map((to) => ({
      to,
      sound: 'default',
      priority: 'high',
      title,
      body,
      data: data || {},
    }));
    try {
      await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(chunk),
      });
    } catch (err: any) {
      console.warn('[Push Send Error]:', err?.message);
    }
  }
}
