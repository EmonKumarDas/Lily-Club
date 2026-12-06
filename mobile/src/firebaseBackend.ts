import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  runTransaction,
  writeBatch,
} from 'firebase/firestore/lite';
import {
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import { firestore, firebaseAuth } from './firebase';
import { getTodayDhakaYMD } from './dateUtils';

const KEY_ACTIVE_ROOM = 'lily_firebase_active_room_id';
const KEY_CACHED_SESSION = 'lily_cached_session_v2';

export function isAuthRevokedError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'auth/user-disabled' ||
    code === 'auth/user-not-found' ||
    code === 'auth/user-token-expired' ||
    code === 'auth/invalid-user-token' ||
    code === 'auth/id-token-revoked' ||
    code === 'auth/id-token-expired' ||
    code === 'auth/user-mismatch' ||
    msg.includes('user_disabled') ||
    msg.includes('user-disabled') ||
    msg.includes('user_not_found') ||
    msg.includes('user-not-found') ||
    msg.includes('invalid_id_token') ||
    msg.includes('token_expired') ||
    msg.includes('token-expired') ||
    msg.includes('id-token-revoked') ||
    msg.includes('account has been disabled')
  );
}

export function isPermissionDeniedError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'permission-denied' ||
    code.endsWith('/permission-denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('permission-denied')
  );
}

export async function forceLocalFirebaseLogout(): Promise<void> {
  invalidateAllBackendCaches();
  try {
    const keys = await AsyncStorage.getAllKeys();
    const toRemove = keys.filter(
      (k) =>
        k === KEY_ACTIVE_ROOM ||
        k === KEY_CACHED_SESSION ||
        k.startsWith('lily_cached_room_v2_')
    );
    if (toRemove.length > 0) {
      await AsyncStorage.multiRemove(toRemove);
    }
  } catch {
    // Ignore storage cleanup failures
  }
  await signOut(firebaseAuth).catch(() => {});
}

export async function verifySessionIntegrity(opts?: {
  activeRoomId?: string | null;
  requireExistingUserDoc?: boolean;
}): Promise<{
  valid: boolean;
  reason?: 'AUTH_REVOKED' | 'USER_DELETED' | 'MEMBERSHIP_REVOKED';
}> {
  try {
    await Promise.race([
      firebaseAuth.authStateReady(),
      new Promise((resolve) => setTimeout(resolve, 10000)),
    ]);
  } catch {
    return { valid: true };
  }
  const fbUser = firebaseAuth.currentUser;
  if (!fbUser) {
    return { valid: false, reason: 'AUTH_REVOKED' };
  }

  try {
    await fbUser.reload();
    await fbUser.getIdToken(true);
  } catch (err: any) {
    if (isAuthRevokedError(err)) {
      await forceLocalFirebaseLogout();
      return { valid: false, reason: 'AUTH_REVOKED' };
    }
    const msg = String(err?.message || '').toLowerCase();
    const code = String(err?.code || '').toLowerCase();
    if (
      code === 'auth/network-request-failed' ||
      code === 'unavailable' ||
      msg.includes('network') ||
      msg.includes('failed to fetch')
    ) {
      return { valid: true };
    }
  }

  try {
    const [cachedSession, savedRoomId] = await Promise.all([
      AsyncStorage.getItem(KEY_CACHED_SESSION),
      AsyncStorage.getItem(KEY_ACTIVE_ROOM),
    ]);
    const hadSession = Boolean(cachedSession || savedRoomId || opts?.requireExistingUserDoc);
    const uSnap = await getDoc(doc(firestore, 'users', fbUser.uid));
    if (!uSnap.exists() && hadSession) {
      await forceLocalFirebaseLogout();
      return { valid: false, reason: 'USER_DELETED' };
    }

    const checkRoomId = opts?.activeRoomId || savedRoomId;
    if (checkRoomId) {
      const mSnap = await getDoc(doc(firestore, 'memberships', `${checkRoomId}_${fbUser.uid}`));
      if (!mSnap.exists() || mSnap.data()?.status !== 'ACTIVE') {
        await forceLocalFirebaseLogout();
        return { valid: false, reason: 'MEMBERSHIP_REVOKED' };
      }
    } else if (fbUser.email?.endsWith('@member.lilycc.app')) {
      const mQ = await getDocs(
        query(collection(firestore, 'memberships'), where('user_id', '==', fbUser.uid))
      );
      let hasActive = false;
      mQ.forEach((d) => {
        if (d.data()?.status === 'ACTIVE') hasActive = true;
      });
      if (!hasActive) {
        await forceLocalFirebaseLogout();
        return { valid: false, reason: 'MEMBERSHIP_REVOKED' };
      }
    }
  } catch (err: any) {
    if (isAuthRevokedError(err) || isPermissionDeniedError(err)) {
      await forceLocalFirebaseLogout();
      return { valid: false, reason: 'AUTH_REVOKED' };
    }
    return { valid: true };
  }

  return { valid: true };
}

function randomId(): string {
  const s4 = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
  return `${s4()}${s4()}-${s4()}-4${s4().slice(1)}-${s4()}-${s4()}${s4()}${s4()}`;
}

function generateJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function cleanField(v: any): any {
  return typeof v === 'string' && v.startsWith('enc:v1:') ? '' : v;
}

function parseQuery(endpoint: string): { path: string; params: Record<string, string> } {
  const [path, qs] = endpoint.split('?');
  const params: Record<string, string> = {};
  if (qs) {
    for (const pair of qs.split('&')) {
      const [k, v] = pair.split('=');
      if (k) params[decodeURIComponent(k)] = decodeURIComponent(v || '');
    }
  }
  return { path, params };
}

async function sendExpoPush(tokens: string[], title: string, body: string, data: Record<string, any>) {
  const valid = Array.from(
    new Set(
      tokens.filter(
        (t) =>
          typeof t === 'string' &&
          (t.startsWith('ExponentPushToken[') || t.startsWith('ExpoPushToken['))
      )
    )
  );
  if (valid.length === 0) return;
  try {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(
        valid.slice(0, 100).map((to) => ({
          to,
          sound: 'default',
          priority: 'high',
          title,
          body,
          data,
        }))
      ),
    });
  } catch {
    // Non-blocking
  }
}

function dispatchRoomPushInBackground(
  roomId: string,
  title: string,
  bodyText: string,
  payload: Record<string, any>
) {
  void (async () => {
    try {
      const pSnap = await getDocs(
        query(collection(firestore, 'push_tokens'), where('room_id', '==', roomId))
      );
      const tokens: string[] = [];
      pSnap.forEach((d) => {
        const td: any = d.data();
        if (td?.token) tokens.push(String(td.token));
      });
      await sendExpoPush(tokens, title, bodyText, payload);
    } catch {
      // Never block UI on push notifications
    }
  })();
}

// ==================== IN-MEMORY CACHES (ZERO DUPLICATE READS) ====================
let userProfileCache: { uid: string; ts: number; promise: Promise<any> } | null = null;
const memberRoleCache = new Map<string, { ts: number; role: string | null }>();

interface RoomSnapshot {
  bookings: any[];
  halls: any[];
  custMap: Map<string, any>;
  hallMap: Map<string, any>;
  payments: any[];
  expenses: any[];
}

const roomSnapshotCache = new Map<
  string,
  { ts: number; promise: Promise<RoomSnapshot>; resolved?: RoomSnapshot }
>();

export function invalidateAllBackendCaches() {
  userProfileCache = null;
  memberRoleCache.clear();
  roomSnapshotCache.clear();
}

function invalidateRoomCache(roomId?: string) {
  if (!roomId) {
    roomSnapshotCache.clear();
    return;
  }
  for (const key of Array.from(roomSnapshotCache.keys())) {
    if (key.startsWith(`${roomId}:`)) roomSnapshotCache.delete(key);
  }
}

function getWarmRoomSnapshot(roomId: string): RoomSnapshot | null {
  const moneyEntry = roomSnapshotCache.get(`${roomId}:1`);
  if (moneyEntry?.resolved) return moneyEntry.resolved;
  const opsEntry = roomSnapshotCache.get(`${roomId}:0`);
  if (opsEntry?.resolved) return opsEntry.resolved;
  return null;
}

async function requireCurrentUser() {
  await firebaseAuth.authStateReady();
  const u = firebaseAuth.currentUser;
  if (!u) {
    const err: any = new Error('অনুমোদিত নয়। অনুগ্রহ করে আবার লগইন করুন।');
    err.status = 401;
    throw err;
  }
  const now = Date.now();
  if (userProfileCache && userProfileCache.uid === u.uid && now - userProfileCache.ts < 15_000) {
    return userProfileCache.promise;
  }
  const promise = (async () => {
    const userRef = doc(firestore, 'users', u.uid);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      return { ...snap.data(), id: u.uid } as any;
    }
    const isMemberAccount = String(u.email || '').toLowerCase().endsWith('@member.lilycc.app');
    const [cachedSession, savedRoomId] = await Promise.all([
      AsyncStorage.getItem(KEY_CACHED_SESSION).catch(() => null),
      AsyncStorage.getItem(KEY_ACTIVE_ROOM).catch(() => null),
    ]);
    if (isMemberAccount || cachedSession || savedRoomId) {
      await forceLocalFirebaseLogout();
      const err: any = new Error('আপনার অ্যাকাউন্ট মুছে ফেলা হয়েছে বা অনুমতি বাতিল করা হয়েছে।');
      err.status = 401;
      throw err;
    }
    const tsNow = Date.now();
    const profile = {
      id: u.uid,
      email: (u.email || '').toLowerCase(),
      name: u.displayName || (u.email ? u.email.split('@')[0] : 'User'),
      picture: u.photoURL || null,
      preferred_language: 'bn',
      created_at: tsNow,
      updated_at: tsNow,
    };
    await setDoc(userRef, profile, { merge: true });
    return profile;
  })();
  userProfileCache = { uid: u.uid, ts: now, promise };
  promise.catch(() => {
    if (userProfileCache?.uid === u.uid) userProfileCache = null;
  });
  return promise;
}

async function getMemberRole(roomId: string, uid: string): Promise<string | null> {
  const key = `${roomId}_${uid}`;
  const now = Date.now();
  const cached = memberRoleCache.get(key);
  if (cached && now - cached.ts < 15_000) {
    return cached.role;
  }
  const snap = await getDoc(doc(firestore, 'memberships', key));
  if (!snap.exists()) {
    memberRoleCache.set(key, { ts: now, role: null });
    return null;
  }
  const d = snap.data();
  const role = d.status === 'ACTIVE' ? String(d.role || 'VIEWER') : null;
  memberRoleCache.set(key, { ts: now, role });
  return role;
}

async function loadRoomSnapshot(roomId: string, canSeeMoney: boolean): Promise<RoomSnapshot> {
  const cacheKey = `${roomId}:${canSeeMoney ? '1' : '0'}`;
  const now = Date.now();
  const cached = roomSnapshotCache.get(cacheKey);
  if (cached && now - cached.ts < 30_000) {
    return cached.promise;
  }

  const entry: { ts: number; promise: Promise<RoomSnapshot>; resolved?: RoomSnapshot } = {
    ts: now,
    promise: null as any,
  };

  entry.promise = (async () => {
    const [bSnap, cSnap, hSnap, fSnap, pSnap, eSnap] = await Promise.all([
      getDocs(query(collection(firestore, 'bookings'), where('room_id', '==', roomId))),
      getDocs(query(collection(firestore, 'customers'), where('room_id', '==', roomId))),
      getDocs(query(collection(firestore, 'halls'), where('room_id', '==', roomId))),
      canSeeMoney
        ? getDocs(query(collection(firestore, 'booking_financials'), where('room_id', '==', roomId))).catch(() => null)
        : Promise.resolve(null),
      canSeeMoney
        ? getDocs(query(collection(firestore, 'payments'), where('room_id', '==', roomId))).catch(() => null)
        : Promise.resolve(null),
      canSeeMoney
        ? getDocs(query(collection(firestore, 'expenses'), where('room_id', '==', roomId))).catch(() => null)
        : Promise.resolve(null),
    ]);

    const custMap = new Map<string, any>();
    cSnap.forEach((d) => {
      const cd = d.data();
      custMap.set(d.id, {
        id: d.id,
        ...cd,
        phone: cleanField(cd.phone) || '',
        alt_phone: cleanField(cd.alt_phone) || null,
        address: cleanField(cd.address) || null,
      });
    });

    const hallMap = new Map<string, any>();
    const halls: any[] = [];
    hSnap.forEach((d) => {
      const hd: any = { id: d.id, ...d.data() };
      hallMap.set(d.id, hd);
      if (!hd.is_deleted) halls.push(hd);
    });

    const finMap = new Map<string, any>();
    if (fSnap) fSnap.forEach((d) => finMap.set(d.id, d.data()));

    const rawPayments: any[] = [];
    const paymentSumsByBooking = new Map<string, number>();
    if (pSnap) {
      pSnap.forEach((d) => {
        const pd: any = { id: d.id, ...d.data() };
        rawPayments.push(pd);
        if (!pd.is_reversed && pd.booking_id) {
          const prev = paymentSumsByBooking.get(pd.booking_id) || 0;
          paymentSumsByBooking.set(pd.booking_id, prev + Number(pd.amount || 0));
        }
      });
    }

    const expenses: any[] = [];
    if (eSnap) {
      eSnap.forEach((d) => expenses.push({ id: d.id, ...d.data() }));
      expenses.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    }

    const bookingMap = new Map<string, any>();
    const bookings: any[] = [];
    bSnap.forEach((d) => {
      const raw = d.data();
      if (raw.is_deleted) return;
      const cust = custMap.get(raw.customer_id);
      const hall = hallMap.get(raw.hall_id);
      const fin = finMap.get(d.id) || {};

      const hallRent = Number(fin.hall_rent ?? fin.base_price ?? raw.hall_rent ?? raw.base_price ?? 0);
      const extraAmt = Number(fin.extra_services_amount ?? raw.extra_services_amount ?? 0);
      const totalAmount = Number(fin.total_amount ?? raw.total_amount ?? hallRent + extraAmt);
      const advanceAmount = Number(fin.advance_amount ?? raw.advance_amount ?? 0);
      const hasPayments = paymentSumsByBooking.has(d.id);
      const paidAmount = hasPayments
        ? Math.max(0, Number(paymentSumsByBooking.get(d.id) || 0))
        : fin.due_amount !== undefined
        ? Math.max(0, totalAmount - Number(fin.due_amount || 0))
        : advanceAmount;
      const isCancelled = raw.status === 'CANCELLED';
      const dueAmount = isCancelled
        ? 0
        : Math.max(
            0,
            hasPayments
              ? totalAmount - paidAmount
              : Number(fin.due_amount ?? raw.due_amount ?? totalAmount - advanceAmount)
          );

      const mapped = {
        id: d.id,
        ...raw,
        customer_name: cleanField(raw.customer_name) || cust?.name || 'Customer',
        customer_phone: cleanField(raw.customer_phone) || cust?.phone || '',
        customer_address: cleanField(raw.customer_address) || cust?.address || '',
        hall_name: raw.hall_name || hall?.name || 'Main Hall',
        ...(canSeeMoney
          ? {
              base_price: Number(fin.base_price ?? raw.base_price ?? hallRent),
              hall_rent: hallRent,
              extra_services_amount: extraAmt,
              total_amount: totalAmount,
              advance_amount: advanceAmount,
              paid_amount: paidAmount,
              due_amount: dueAmount,
            }
          : {}),
      };
      bookingMap.set(d.id, mapped);
      bookings.push(mapped);
    });

    bookings.sort(
      (a, b) =>
        String(b.event_date || '').localeCompare(String(a.event_date || '')) ||
        Number(b.created_at || 0) - Number(a.created_at || 0)
    );

    const payments = rawPayments.map((p) => {
      const b = bookingMap.get(p.booking_id);
      const cust = b ? custMap.get(b.customer_id) : undefined;
      return {
        ...p,
        customer_name: p.customer_name || b?.customer_name || cust?.name || 'Customer',
        customer_phone: cleanField(p.customer_phone) || b?.customer_phone || cust?.phone || '',
        customer_address: cleanField(p.customer_address) || b?.customer_address || cust?.address || '',
        hall_name: p.hall_name || b?.hall_name || 'Main Hall',
        slot: p.slot || b?.slot || 'DAY',
        booking_number: p.booking_number || b?.booking_number || '',
        event_date: p.event_date || b?.event_date || p.payment_date || '',
      };
    });
    payments.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));

    const result = { bookings, halls, custMap, hallMap, payments, expenses };
    entry.resolved = result;
    return result;
  })();

  roomSnapshotCache.set(cacheKey, entry);
  entry.promise.catch(() => roomSnapshotCache.delete(cacheKey));
  return entry.promise;
}

function buildMemberSyntheticEmail(loginName: string, joinCode: string): string {
  const ascii = loginName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const local =
    ascii ||
    `u${Array.from(loginName)
      .map((ch) => (ch.codePointAt(0) || 0).toString(16))
      .join('')
      .slice(0, 16)}`;
  return `${local}.${joinCode.toLowerCase()}@member.lilycc.app`;
}

export async function firebaseApiDispatch<T = any>(
  endpoint: string,
  options: RequestInit & { idempotencyKey?: string } = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const { path, params } = parseQuery(endpoint);
  if (params.refresh === '1') {
    invalidateRoomCache();
  }
  let body: any = {};
  if (typeof options.body === 'string' && options.body.trim()) {
    try {
      body = JSON.parse(options.body);
    } catch {
      body = {};
    }
  }

  // ==================== PUBLIC HEALTH ====================
  if (path === '/api/health') {
    return {
      status: 'healthy',
      environment: 'firebase-direct-lite',
      firebaseProjectId: 'lily-4149d',
      firebaseEnabled: true,
      latestVersion: '1.0.0',
      minSupportedVersion: '1.0.0',
      timestamp: Date.now(),
    } as T;
  }

  // ==================== MEMBER PIN / INVITE AUTH ====================
  if (path === '/api/auth/member/redeem-invite' && method === 'POST') {
    const joinCode = String(body.roomJoinCode || '').trim().toUpperCase();
    const inviteCode = String(body.inviteCode || '').trim().toUpperCase();
    const loginName = String(body.loginName || '').trim();
    const pin = String(body.pin || '').trim();
    if (!joinCode || !inviteCode || !loginName || pin.length < 6) {
      throw new Error('রুম আইডি, ইনভাইট কোড, লগইন নাম এবং ৬+ ডিজিটের পিন দিন।');
    }

    const syntheticEmail = buildMemberSyntheticEmail(loginName, joinCode);
    const syntheticPass = `LilyCC#${pin}#Pin`;
    let cred;
    try {
      cred = await createUserWithEmailAndPassword(firebaseAuth, syntheticEmail, syntheticPass);
    } catch (err: any) {
      if (err?.code === 'auth/email-already-in-use') {
        cred = await signInWithEmailAndPassword(firebaseAuth, syntheticEmail, syntheticPass);
      } else {
        throw err;
      }
    }
    const uid = cred.user.uid;
    await updateProfile(cred.user, { displayName: loginName }).catch(() => {});

    const lookupSnap = await getDoc(doc(firestore, 'room_join_lookup', joinCode));
    if (!lookupSnap.exists()) throw new Error('রুম আইডি সঠিক নয়।');
    const roomId = String(lookupSnap.data().room_id);

    const invRef = doc(firestore, 'member_invites', inviteCode);
    const invSnap = await getDoc(invRef);
    if (!invSnap.exists()) throw new Error('ইনভাইট কোডটি সঠিক নয়।');
    const inv = invSnap.data();
    if (inv.room_id !== roomId || inv.status !== 'ACTIVE') {
      throw new Error('ইনভাইট কোডটি ইতিমধ্যে ব্যবহৃত বা বাতিল হয়ে গেছে।');
    }

    const now = Date.now();
    const assignedRole = inv.role || 'STAFF';
    const batch = writeBatch(firestore);
    batch.set(
      doc(firestore, 'users', uid),
      {
        id: uid,
        email: syntheticEmail,
        name: loginName,
        picture: null,
        preferred_language: 'bn',
        created_at: now,
        updated_at: now,
      },
      { merge: true }
    );
    batch.set(doc(firestore, 'memberships', `${roomId}_${uid}`), {
      id: `${roomId}_${uid}`,
      room_id: roomId,
      user_id: uid,
      user_name: loginName,
      role: assignedRole,
      status: 'ACTIVE',
      invite_id: inviteCode,
      created_at: now,
      updated_at: now,
    });
    batch.update(invRef, { status: 'USED', used_by_user_id: uid, used_at: now });
    await batch.commit();

    invalidateAllBackendCaches();
    memberRoleCache.set(`${roomId}_${uid}`, { ts: now, role: assignedRole });
    await AsyncStorage.setItem(KEY_ACTIVE_ROOM, roomId);
    return { success: true, token: uid } as T;
  }

  if (path === '/api/auth/member/login' && method === 'POST') {
    const joinCode = String(body.roomJoinCode || '').trim().toUpperCase();
    const loginName = String(body.loginName || '').trim();
    const pin = String(body.pin || '').trim();
    if (!joinCode || !loginName || pin.length < 6) {
      throw new Error('রুম আইডি, লগইন নাম এবং ৬+ ডিজিটের পিন দিন।');
    }
    const syntheticEmail = buildMemberSyntheticEmail(loginName, joinCode);
    const syntheticPass = `LilyCC#${pin}#Pin`;
    const cred = await signInWithEmailAndPassword(firebaseAuth, syntheticEmail, syntheticPass);
    invalidateAllBackendCaches();
    const lookupSnap = await getDoc(doc(firestore, 'room_join_lookup', joinCode));
    if (!lookupSnap.exists()) {
      await forceLocalFirebaseLogout();
      throw new Error('রুম আইডি সঠিক নয় বা রুমটি মুছে ফেলা হয়েছে।');
    }
    const roomId = String(lookupSnap.data().room_id);
    const [uSnap, memSnap] = await Promise.all([
      getDoc(doc(firestore, 'users', cred.user.uid)),
      getDoc(doc(firestore, 'memberships', `${roomId}_${cred.user.uid}`)),
    ]);
    if (!uSnap.exists() || !memSnap.exists() || memSnap.data()?.status !== 'ACTIVE') {
      await forceLocalFirebaseLogout();
      throw new Error('আপনার অ্যাকাউন্ট বা রুমের অনুমতি বাতিল করা হয়েছে। মালিকের সাথে যোগাযোগ করুন।');
    }
    await AsyncStorage.setItem(KEY_ACTIVE_ROOM, roomId);
    return { success: true, token: cred.user.uid } as T;
  }

  // ==================== AUTHENTICATED USER ROUTES ====================
  if (path === '/api/auth/logout' || path === '/api/auth/logout-all') {
    invalidateAllBackendCaches();
    await AsyncStorage.removeItem(KEY_ACTIVE_ROOM);
    await signOut(firebaseAuth).catch(() => {});
    return { success: true } as T;
  }

  const user = await requireCurrentUser();

  if (path === '/api/auth/me' && method === 'GET') {
    const mSnap = await getDocs(
      query(collection(firestore, 'memberships'), where('user_id', '==', user.id))
    );
    const memberships: any[] = [];
    const now = Date.now();
    mSnap.forEach((d) => {
      const md = { id: d.id, ...d.data() } as any;
      memberships.push(md);
      memberRoleCache.set(`${md.room_id}_${user.id}`, {
        ts: now,
        role: md.status === 'ACTIVE' ? String(md.role || 'VIEWER') : null,
      });
    });

    const roomResults = await Promise.all(
      memberships.map(async (m) => {
        try {
          const [rSnap, sSnap] = await Promise.all([
            getDoc(doc(firestore, 'rooms', m.room_id)),
            m.role === 'OWNER' && m.status === 'ACTIVE'
              ? getDoc(doc(firestore, 'room_secrets', m.room_id))
              : Promise.resolve(null),
          ]);
          if (!rSnap.exists()) return null;
          const rData = rSnap.data();
          if (rData.is_deleted) return null;
          const joinCode = sSnap && sSnap.exists() ? sSnap.data().join_code : undefined;
          return {
            id: rSnap.id,
            ...rData,
            ...(joinCode ? { join_code: joinCode } : {}),
            role: m.role,
            member_status: m.status,
          };
        } catch {
          return null;
        }
      })
    );
    const userRooms: any[] = roomResults.filter(Boolean);

    const savedRoomId = await AsyncStorage.getItem(KEY_ACTIVE_ROOM);
    const activeRoom =
      userRooms.find((r) => r.id === savedRoomId && r.member_status === 'ACTIVE') ||
      userRooms.find((r) => r.member_status === 'ACTIVE') ||
      null;
    const activeMember = activeRoom
      ? memberships.find((m) => m.room_id === activeRoom.id) || null
      : null;

    if (!activeRoom) {
      const isMemberAccount = String(user.email || '').endsWith('@member.lilycc.app');
      if (isMemberAccount || savedRoomId) {
        await forceLocalFirebaseLogout();
        const err: any = new Error('আপনার রুমের অনুমতি বাতিল বা মুছে ফেলা হয়েছে।');
        err.status = 401;
        throw err;
      }
    }

    if (activeRoom) {
      await AsyncStorage.setItem(KEY_ACTIVE_ROOM, activeRoom.id);
    }

    return {
      authenticated: true,
      user,
      userRooms,
      rooms: userRooms,
      activeRoom,
      activeMember,
      membershipNotices: [],
    } as T;
  }

  if (path === '/api/auth/profile' && method === 'PATCH') {
    const patch: Record<string, any> = { updated_at: Date.now() };
    if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim();
    if ('picture' in body) patch.picture = body.picture || null;
    await setDoc(doc(firestore, 'users', user.id), patch, { merge: true });
    userProfileCache = null;
    return { success: true, user: { ...user, ...patch } } as T;
  }

  if (path === '/api/auth/preferences/language' && method === 'PATCH') {
    const language = body.language === 'en' ? 'en' : 'bn';
    await setDoc(
      doc(firestore, 'users', user.id),
      { preferred_language: language, updated_at: Date.now() },
      { merge: true }
    );
    userProfileCache = null;
    return { success: true } as T;
  }

  // ==================== ROOMS ====================
  if (path === '/api/rooms/switch' && method === 'POST') {
    if (body.roomId) await AsyncStorage.setItem(KEY_ACTIVE_ROOM, String(body.roomId));
    return { success: true } as T;
  }

  if (path === '/api/rooms/join' && method === 'POST') {
    const joinCode = String(body.joinCode || '').trim().toUpperCase();
    if (!joinCode) throw new Error('সঠিক রুম আইডি দিন।');
    const lookupSnap = await getDoc(doc(firestore, 'room_join_lookup', joinCode));
    if (!lookupSnap.exists()) {
      throw new Error('ভুল কোড বা প্রবেশের অনুমতি নেই।');
    }
    const roomId = String(lookupSnap.data().room_id);
    const memRef = doc(firestore, 'memberships', `${roomId}_${user.id}`);
    const existing = await getDoc(memRef);
    if (existing.exists()) {
      const st = existing.data().status;
      if (st === 'ACTIVE') {
        await AsyncStorage.setItem(KEY_ACTIVE_ROOM, roomId);
        return {
          success: true,
          status: 'ACTIVE',
          messageBn: 'আপনি ইতোমধ্যে এই রুমের সক্রিয় সদস্য।',
          messageEn: 'You are already an active member of this room.',
        } as T;
      }
      if (st === 'PENDING') {
        return {
          success: true,
          status: 'PENDING',
          messageBn: 'আপনার যোগদানের আবেদনটি ইতোমধ্যে অনুমোদনের অপেক্ষায় রয়েছে।',
          messageEn: 'Your join request is already pending Owner approval.',
        } as T;
      }
    }
    const now = Date.now();
    await setDoc(memRef, {
      id: `${roomId}_${user.id}`,
      room_id: roomId,
      user_id: user.id,
      user_name: user.name,
      role: 'VIEWER',
      status: 'PENDING',
      created_at: now,
      updated_at: now,
    });
    return {
      success: true,
      status: 'PENDING',
      messageBn: 'যোগদানের আবেদন সফলভাবে জমা হয়েছে। ওনার অনুমোদন দিলে আপনি প্রবেশ করতে পারবেন।',
      messageEn: 'Join request submitted successfully. You can enter once the Owner approves.',
    } as T;
  }

  if (path === '/api/rooms' && method === 'POST') {
    const roomId = randomId();
    const joinCode = generateJoinCode();
    const now = Date.now();
    const roomName = String(body.name || 'Lily Community Center').trim();
    const roomDoc = {
      id: roomId,
      name: roomName,
      logo: body.logo || null,
      address: String(body.address || '').trim(),
      phone: String(body.phone || '').trim(),
      default_language: body.default_language || 'bn',
      join_approval_required: true,
      allow_staff_costs: false,
      is_deleted: false,
      created_by_user_id: user.id,
      created_at: now,
      updated_at: now,
    };
    const hallId = randomId();
    const batch = writeBatch(firestore);
    batch.set(doc(firestore, 'rooms', roomId), roomDoc);
    batch.set(doc(firestore, 'memberships', `${roomId}_${user.id}`), {
      id: `${roomId}_${user.id}`,
      room_id: roomId,
      user_id: user.id,
      user_name: user.name,
      role: 'OWNER',
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    });
    batch.set(doc(firestore, 'room_secrets', roomId), {
      room_id: roomId,
      join_code: joinCode,
      updated_at: now,
    });
    batch.set(doc(firestore, 'room_join_lookup', joinCode), {
      room_id: roomId,
      join_code: joinCode,
      updated_at: now,
    });
    await batch.commit();

    // Create default Main Hall after membership is committed so both legacy and
    // updated Firestore security rules accept the room-scoped hall write.
    await setDoc(doc(firestore, 'halls', hallId), {
      id: hallId,
      room_id: roomId,
      name: roomName || 'Main Hall',
      capacity: 500,
      day_price: 0,
      night_price: 0,
      full_price: 0,
      is_active: 1,
      is_deleted: false,
      created_at: now,
      updated_at: now,
    });

    memberRoleCache.set(`${roomId}_${user.id}`, { ts: now, role: 'OWNER' });
    await AsyncStorage.setItem(KEY_ACTIVE_ROOM, roomId);
    return { success: true, room: { ...roomDoc, join_code: joinCode } } as T;
  }

  // ==================== ROOM-SCOPED ROUTES ====================
  const roomMatch = path.match(/^\/api\/rooms\/([^/]+)(.*)$/);
  if (!roomMatch) {
    throw new Error(`Unsupported endpoint: ${path}`);
  }
  const roomId = roomMatch[1];
  const subPath = roomMatch[2] || '';
  const role = (await getMemberRole(roomId, user.id)) || 'VIEWER';
  const canSeeMoney = role === 'OWNER' || role === 'MANAGER';

  // Settings & Join Code Regeneration
  if (subPath === '/settings' && method === 'PATCH') {
    const patch: Record<string, any> = { updated_at: Date.now() };
    for (const k of [
      'name',
      'address',
      'phone',
      'email',
      'logo',
      'primary_color',
      'logo_scale',
      'allow_staff_costs',
      'join_approval_required',
    ]) {
      if (k in body) patch[k] = body[k];
    }
    await updateDoc(doc(firestore, 'rooms', roomId), patch);
    const [updatedSnap, secretSnap] = await Promise.all([
      getDoc(doc(firestore, 'rooms', roomId)),
      role === 'OWNER' ? getDoc(doc(firestore, 'room_secrets', roomId)) : Promise.resolve(null),
    ]);
    const updated = updatedSnap.data() || {};
    const joinCode = secretSnap && secretSnap.exists() ? secretSnap.data().join_code : undefined;
    return {
      success: true,
      room: {
        id: roomId,
        ...updated,
        ...(joinCode ? { join_code: joinCode } : {}),
        role,
        member_status: 'ACTIVE',
      },
    } as T;
  }

  if (subPath === '/regenerate-code' && method === 'POST') {
    const oldSecret = await getDoc(doc(firestore, 'room_secrets', roomId));
    const oldCode = oldSecret.exists() ? oldSecret.data().join_code : null;
    const newJoinCode = generateJoinCode();
    const now = Date.now();
    const batch = writeBatch(firestore);
    batch.set(doc(firestore, 'room_secrets', roomId), {
      room_id: roomId,
      join_code: newJoinCode,
      updated_at: now,
    });
    batch.set(doc(firestore, 'room_join_lookup', newJoinCode), {
      room_id: roomId,
      join_code: newJoinCode,
      updated_at: now,
    });
    if (oldCode) batch.delete(doc(firestore, 'room_join_lookup', oldCode));
    await batch.commit();
    return { success: true, newJoinCode } as T;
  }

  // Halls
  if (subPath === '/halls' && method === 'GET') {
    const { halls } = await loadRoomSnapshot(roomId, canSeeMoney);
    return { halls } as T;
  }

  // Customers
  if (subPath === '/customers/check-phone' && method === 'GET') {
    const phone = String(params.phone || '').trim();
    const { custMap } = await loadRoomSnapshot(roomId, canSeeMoney);
    let found: any = null;
    custMap.forEach((c) => {
      if (!c.is_deleted && String(c.phone || '').trim() === phone) {
        found = c;
      }
    });
    return { exists: Boolean(found), customer: found } as T;
  }

  if (subPath === '/customers' && method === 'GET') {
    const { bookings, custMap } = await loadRoomSnapshot(roomId, canSeeMoney);
    const customers: any[] = [];
    custMap.forEach((c) => {
      if (c.is_deleted) return;
      const cBookings = bookings.filter((b) => b.customer_id === c.id && b.status !== 'CANCELLED');
      const totalDue = canSeeMoney
        ? cBookings.reduce((sum, b) => sum + Number(b.due_amount || 0), 0)
        : 0;
      customers.push({
        ...c,
        booking_count: cBookings.length,
        total_due: totalDue,
      });
    });
    customers.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    return { customers } as T;
  }

  if (subPath === '/customers' && method === 'POST') {
    const phone = String(body.phone || '').trim();
    const warm = getWarmRoomSnapshot(roomId);
    let existingCustomer: any = null;
    if (warm) {
      warm.custMap.forEach((c) => {
        if (!c.is_deleted && String(c.phone || '').trim() === phone && phone.length > 0) {
          existingCustomer = c;
        }
      });
    } else {
      const snap = await getDocs(
        query(collection(firestore, 'customers'), where('room_id', '==', roomId))
      );
      snap.forEach((d) => {
        const cd = d.data();
        if (!cd.is_deleted && String(cleanField(cd.phone) || '').trim() === phone && phone.length > 0) {
          existingCustomer = { id: d.id, ...cd, phone };
        }
      });
    }
    if (existingCustomer) {
      const err: any = new Error('এই ফোন নম্বরে গ্রাহক ইতিমধ্যে আছে।');
      err.status = 409;
      err.data = { existingCustomer };
      throw err;
    }
    const id = randomId();
    const now = Date.now();
    const customer = {
      id,
      room_id: roomId,
      name: String(body.name || '').trim(),
      phone,
      alt_phone: body.alt_phone || null,
      address: body.address || null,
      notes: body.notes || null,
      is_deleted: false,
      created_at: now,
      updated_at: now,
    };
    await setDoc(doc(firestore, 'customers', id), customer);
    invalidateRoomCache(roomId);
    return { success: true, customer } as T;
  }

  const custDetailMatch = subPath.match(/^\/customers\/([^/]+)$/);
  if (custDetailMatch && method === 'GET') {
    const cid = custDetailMatch[1];
    const { bookings, custMap } = await loadRoomSnapshot(roomId, canSeeMoney);
    const customer = custMap.get(cid) || null;
    const cBookings = bookings.filter((b) => b.customer_id === cid);
    return { customer, bookings: cBookings } as T;
  }

  // Bookings
  if (subPath === '/bookings' && method === 'GET') {
    const { bookings } = await loadRoomSnapshot(roomId, canSeeMoney);
    let filtered = bookings;
    if (params.dateFrom) filtered = filtered.filter((b) => b.event_date >= params.dateFrom);
    if (params.dateTo) filtered = filtered.filter((b) => b.event_date <= params.dateTo);
    if (params.status) filtered = filtered.filter((b) => b.status === params.status);
    if (params.limit) filtered = filtered.slice(0, Number(params.limit));
    return { bookings: filtered } as T;
  }

  // Single-step, stateless HTTP/2 atomic booking creation (<400ms)
  if (subPath === '/bookings' && method === 'POST') {
    const todayYMD = getTodayDhakaYMD();
    const eventDate = String(body.event_date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) throw new Error('সঠিক তারিখ নির্বাচন করুন।');
    if (eventDate < todayYMD) throw new Error('অতীত তারিখে নতুন বুকিং করা যাবে না।');

    const slot = String(body.slot || 'DAY').toUpperCase();
    const slotsToLock = slot === 'FULL' ? ['DAY', 'NIGHT'] : [slot];
    const warm = getWarmRoomSnapshot(roomId);

    // 1. Resolve Hall (0ms from warm cache, or targeted query if cold)
    let hallId = body.hall_id ? String(body.hall_id) : '';
    let hallName = 'Main Hall';
    let needCreateDefaultHall = false;

    if (warm && warm.halls.length > 0) {
      const targetHall = hallId ? warm.halls.find((h) => h.id === hallId) || warm.halls[0] : warm.halls[0];
      hallId = targetHall.id;
      hallName = targetHall.name || 'Main Hall';
    } else {
      const hSnap = await getDocs(query(collection(firestore, 'halls'), where('room_id', '==', roomId)));
      hSnap.forEach((d) => {
        if (!hallId && !d.data().is_deleted) {
          hallId = d.id;
          hallName = d.data().name || 'Main Hall';
        } else if (hallId && d.id === hallId) {
          hallName = d.data().name || 'Main Hall';
        }
      });
      if (!hallId) {
        hallId = randomId();
        needCreateDefaultHall = true;
      }
    }

    // 2. Resolve Customer (supports inline new_customer in the same atomic transaction!)
    let customerId = body.customer_id ? String(body.customer_id) : '';
    let custName = 'Customer';
    let custPhone = '';
    let custAddress = '';
    let inlineCustomerDoc: Record<string, any> | null = null;

    if (body.new_customer && typeof body.new_customer === 'object') {
      const ncName = String(body.new_customer.name || '').trim();
      const ncPhone = String(body.new_customer.phone || '').trim();
      const ncAddr = body.new_customer.address ? String(body.new_customer.address).trim() : '';
      let existingMatch: any = null;
      if (warm) {
        warm.custMap.forEach((c) => {
          if (!c.is_deleted && String(c.phone || '').trim() === ncPhone && ncPhone.length > 0) {
            existingMatch = c;
          }
        });
      }
      if (existingMatch) {
        customerId = existingMatch.id;
        custName = existingMatch.name || ncName;
        custPhone = existingMatch.phone || ncPhone;
        custAddress = existingMatch.address || ncAddr;
      } else {
        customerId = randomId();
        custName = ncName;
        custPhone = ncPhone;
        custAddress = ncAddr;
        const tsNow = Date.now();
        inlineCustomerDoc = {
          id: customerId,
          room_id: roomId,
          name: ncName,
          phone: ncPhone,
          alt_phone: null,
          address: ncAddr || null,
          notes: null,
          is_deleted: false,
          created_at: tsNow,
          updated_at: tsNow,
        };
      }
    } else if (customerId) {
      const cachedCust = warm?.custMap.get(customerId);
      if (cachedCust) {
        custName = cachedCust.name || 'Customer';
        custPhone = cachedCust.phone || '';
        custAddress = cachedCust.address || '';
      } else {
        const custSnap = await getDoc(doc(firestore, 'customers', customerId));
        if (custSnap.exists()) {
          const cd = custSnap.data();
          custName = cleanField(cd.name) || 'Customer';
          custPhone = cleanField(cd.phone) || '';
          custAddress = cleanField(cd.address) || '';
        }
      }
    }

    // 3. Check date conflict on this event_date (single tiny date-scoped query, O(1) even with 50,000 bookings!)
    const existingDateBookingsSnap = await getDocs(
      query(
        collection(firestore, 'bookings'),
        where('room_id', '==', roomId),
        where('event_date', '==', eventDate)
      )
    );
    existingDateBookingsSnap.forEach((d) => {
      const eb = d.data();
      if (eb.is_deleted || eb.status === 'CANCELLED' || eb.status === 'NO_SHOW') return;
      if (eb.hall_id && eb.hall_id !== hallId) return;
      const ebSlots = eb.slot === 'FULL' ? ['DAY', 'NIGHT'] : [String(eb.slot || 'DAY').toUpperCase()];
      for (const s of slotsToLock) {
        if (ebSlots.includes(s)) {
          throw new Error(`এই তারিখে ${s === 'DAY' ? 'দিন' : 'রাত'} স্লট ইতিমধ্যে বুক করা আছে!`);
        }
      }
    });

    const year = eventDate.slice(0, 4);
    const bookingId = randomId();
    const now = Date.now();
    const hallRent = Math.max(0, Number(body.hall_rent ?? body.total_amount ?? 0));
    const advanceAmount = Math.max(0, Math.min(hallRent, Number(body.advance_amount ?? 0)));
    const dueAmount = Math.max(0, hallRent - advanceAmount);

    const bookingNumber = await runTransaction(firestore, async (tx) => {
      // Read all transaction docs in parallel (1 single :batchGet REST call!)
      const lockRefs = slotsToLock.map((s) =>
        doc(firestore, 'booking_slot_locks', `${hallId}_${eventDate}_${s}`)
      );
      const counterRef = doc(firestore, 'booking_counters', `${roomId}_${year}`);
      const txSnaps = await Promise.all([...lockRefs.map((r) => tx.get(r)), tx.get(counterRef)]);
      const lockSnaps = txSnaps.slice(0, lockRefs.length);
      const cSnap = txSnaps[lockRefs.length];

      lockSnaps.forEach((ls, idx) => {
        if (ls.exists()) {
          const s = slotsToLock[idx];
          throw new Error(`এই তারিখে ${s === 'DAY' ? 'দিন' : 'রাত'} স্লট ইতিমধ্যে বুক করা আছে!`);
        }
      });

      const nextSeq = (cSnap.exists() ? Number(cSnap.data()?.last_seq || 0) : 0) + 1;
      const bNum = `LCC-${year}-${String(nextSeq).padStart(4, '0')}`;

      if (needCreateDefaultHall) {
        tx.set(doc(firestore, 'halls', hallId), {
          id: hallId,
          room_id: roomId,
          name: 'Main Hall',
          capacity: 500,
          is_active: 1,
          is_deleted: false,
          created_at: now,
          updated_at: now,
        });
      }
      if (inlineCustomerDoc) {
        tx.set(doc(firestore, 'customers', customerId), inlineCustomerDoc);
      }

      tx.set(counterRef, { room_id: roomId, year: Number(year), last_seq: nextSeq }, { merge: true });

      for (const s of slotsToLock) {
        const lockRef = doc(firestore, 'booking_slot_locks', `${hallId}_${eventDate}_${s}`);
        tx.set(lockRef, {
          id: `${hallId}_${eventDate}_${s}`,
          room_id: roomId,
          hall_id: hallId,
          event_date: eventDate,
          locked_slot: s,
          booking_id: bookingId,
        });
      }

      tx.set(doc(firestore, 'bookings', bookingId), {
        id: bookingId,
        room_id: roomId,
        booking_number: bNum,
        customer_id: customerId,
        customer_name: custName,
        customer_phone: custPhone,
        customer_address: custAddress,
        hall_id: hallId,
        hall_name: hallName,
        event_type: body.event_type || 'WEDDING',
        event_date: eventDate,
        slot,
        start_time: slot === 'NIGHT' ? '18:00' : '08:00',
        end_time: slot === 'DAY' ? '16:00' : '00:00',
        guest_count: Number(body.guest_count || 100),
        status: body.status || 'CONFIRMED',
        notes: body.notes || null,
        is_deleted: false,
        created_by_user_id: user.id,
        created_by_name: user.name,
        created_at: now,
        updated_at: now,
      });

      tx.set(doc(firestore, 'booking_financials', bookingId), {
        booking_id: bookingId,
        room_id: roomId,
        base_price: hallRent,
        hall_rent: hallRent,
        extra_services_amount: 0,
        total_amount: hallRent,
        advance_amount: advanceAmount,
        due_amount: dueAmount,
        updated_at: now,
      });

      if (advanceAmount > 0) {
        const payId = randomId();
        tx.set(doc(firestore, 'payments', payId), {
          id: payId,
          room_id: roomId,
          booking_id: bookingId,
          receipt_number: `MR-${year}-${String(nextSeq).padStart(4, '0')}`,
          payment_type: 'ADVANCE',
          amount: advanceAmount,
          payment_date: todayYMD,
          method: 'CASH',
          received_by_user_id: user.id,
          received_by_name: user.name,
          is_reversed: false,
          created_at: now,
        });
      }

      const slotBn = slot === 'DAY' ? 'দিন' : slot === 'NIGHT' ? 'রাত' : 'দিন ও রাত';
      const notifId = randomId();
      tx.set(doc(firestore, 'notifications', notifId), {
        id: notifId,
        room_id: roomId,
        type: 'NEW_BOOKING',
        booking_id: bookingId,
        slot,
        event_date: eventDate,
        title_bn: `নতুন বুকিং (${bNum})`,
        title_en: `New Booking (${bNum})`,
        message_bn: `${custName} • ${eventDate} (${slotBn})`,
        message_en: `${custName} • ${eventDate} (${slot})`,
        created_at: now,
      });

      return bNum;
    });

    invalidateRoomCache(roomId);

    const slotBn = slot === 'DAY' ? 'দিন' : slot === 'NIGHT' ? 'রাত' : 'দিন ও রাত';
    dispatchRoomPushInBackground(
      roomId,
      `নতুন বুকিং (${bookingNumber})`,
      `${custName} • ${eventDate} (${slotBn})`,
      { roomId, bookingId, type: 'NEW_BOOKING' }
    );

    return { success: true, booking: { id: bookingId, booking_number: bookingNumber } } as T;
  }

  // Cancel Booking (releases slot locks atomically so date/slot becomes free immediately!)
  const bookingCancelMatch = subPath.match(/^\/bookings\/([^/]+)\/cancel$/);
  if (bookingCancelMatch && method === 'POST') {
    const bid = bookingCancelMatch[1];
    const bookingRef = doc(firestore, 'bookings', bid);
    const [bSnap, locksSnap] = await Promise.all([
      getDoc(bookingRef),
      getDocs(
        query(
          collection(firestore, 'booking_slot_locks'),
          where('room_id', '==', roomId),
          where('booking_id', '==', bid)
        )
      ),
    ]);
    if (!bSnap.exists()) throw new Error('বুকিংটি খুঁজে পাওয়া যায়নি।');
    const bData = bSnap.data();
    if (bData.status === 'CANCELLED') {
      return { success: true } as T;
    }

    const now = Date.now();
    const batch = writeBatch(firestore);
    batch.update(bookingRef, {
      status: 'CANCELLED',
      cancelled_at: now,
      cancelled_by_user_id: user.id,
      cancelled_by_name: user.name,
      cancel_reason: body.reason || null,
      updated_at: now,
    });
    locksSnap.forEach((lk) => {
      batch.delete(lk.ref);
    });
    const slot = String(bData.slot || 'DAY');
    const slotBn = slot === 'DAY' ? 'দিন' : slot === 'NIGHT' ? 'রাত' : 'দিন ও রাত';
    const notifId = randomId();
    batch.set(doc(firestore, 'notifications', notifId), {
      id: notifId,
      room_id: roomId,
      type: 'BOOKING_CANCELLED',
      booking_id: bid,
      slot,
      event_date: bData.event_date || '',
      title_bn: `বুকিং বাতিল (${bData.booking_number || ''})`,
      title_en: `Booking Cancelled (${bData.booking_number || ''})`,
      message_bn: `${bData.customer_name || 'গ্রাহক'} • ${bData.event_date || ''} (${slotBn}) স্লট খালি হয়েছে`,
      message_en: `${bData.customer_name || 'Customer'} • ${bData.event_date || ''} (${slot}) slot released`,
      created_at: now,
    });
    await batch.commit();

    invalidateRoomCache(roomId);
    dispatchRoomPushInBackground(
      roomId,
      `বুকিং বাতিল (${bData.booking_number || ''})`,
      `${bData.customer_name || 'গ্রাহক'} • ${bData.event_date || ''} (${slotBn})`,
      { roomId, bookingId: bid, type: 'BOOKING_CANCELLED' }
    );
    return { success: true } as T;
  }

  const bookingPaymentsMatch = subPath.match(/^\/bookings\/([^/]+)\/payments$/);
  if (bookingPaymentsMatch) {
    const bid = bookingPaymentsMatch[1];
    if (method === 'GET') {
      const { payments } = await loadRoomSnapshot(roomId, true);
      const bPayments = payments.filter((p) => p.booking_id === bid);
      return { payments: bPayments } as T;
    }
    if (method === 'POST') {
      const amount = Number(body.amount || 0);
      if (amount <= 0) throw new Error('সঠিক পরিমাণ দিন।');
      const now = Date.now();
      const payId = randomId();
      const todayYMD = getTodayDhakaYMD();
      const year = todayYMD.slice(0, 4);
      const finRef = doc(firestore, 'booking_financials', bid);
      const [finSnap, existingPaysSnap] = await Promise.all([
        getDoc(finRef),
        getDocs(
          query(
            collection(firestore, 'payments'),
            where('room_id', '==', roomId),
            where('booking_id', '==', bid)
          )
        ),
      ]);
      const fin = finSnap.exists()
        ? finSnap.data()
        : { room_id: roomId, booking_id: bid, total_amount: 0, advance_amount: 0, due_amount: 0 };
      let existingPaid = 0;
      let hasPayRows = false;
      existingPaysSnap.forEach((d) => {
        hasPayRows = true;
        if (!d.data().is_reversed) existingPaid += Number(d.data().amount || 0);
      });
      const basePaid = hasPayRows ? existingPaid : Number(fin.advance_amount || 0);
      const totalAmt = Number(fin.total_amount || 0);
      const newPaid = basePaid + amount;
      const newDue = Math.max(0, totalAmt - newPaid);

      const batch = writeBatch(firestore);
      batch.set(doc(firestore, 'payments', payId), {
        id: payId,
        room_id: roomId,
        booking_id: bid,
        receipt_number: `MR-${year}-${String(Math.floor(1000 + Math.random() * 9000))}`,
        payment_type: body.payment_type || (newDue === 0 ? 'FINAL' : 'PARTIAL'),
        amount,
        payment_date: body.payment_date || todayYMD,
        method: body.method || 'CASH',
        note: body.note || null,
        received_by_user_id: user.id,
        received_by_name: user.name,
        is_reversed: false,
        created_at: now,
      });
      batch.set(
        finRef,
        {
          room_id: roomId,
          booking_id: bid,
          total_amount: totalAmt,
          advance_amount: Number(fin.advance_amount || 0),
          due_amount: newDue,
          updated_at: now,
        },
        { merge: true }
      );
      await batch.commit();
      invalidateRoomCache(roomId);
      return { success: true } as T;
    }
  }

  const bookingDetailMatch = subPath.match(/^\/bookings\/([^/]+)$/);
  if (bookingDetailMatch) {
    const bid = bookingDetailMatch[1];
    if (method === 'GET') {
      const { bookings } = await loadRoomSnapshot(roomId, canSeeMoney);
      const booking = bookings.find((b) => b.id === bid) || null;
      return { booking } as T;
    }
    if (method === 'PATCH') {
      const patch: Record<string, any> = { updated_at: Date.now() };
      if (body.status && ['CONFIRMED', 'TENTATIVE', 'COMPLETED'].includes(String(body.status))) {
        patch.status = String(body.status);
      }
      if ('notes' in body) patch.notes = body.notes || null;
      await updateDoc(doc(firestore, 'bookings', bid), patch);
      invalidateRoomCache(roomId);
      return { success: true } as T;
    }
  }

  // Payments list (enriched with customer/hall/booking details for Income Modal)
  if (subPath === '/payments' && method === 'GET') {
    const { payments } = await loadRoomSnapshot(roomId, true);
    let filtered = payments;
    if (params.dateFrom) filtered = filtered.filter((p) => p.payment_date >= params.dateFrom);
    if (params.dateTo) filtered = filtered.filter((p) => p.payment_date <= params.dateTo);
    const netTotalAmount = filtered
      .filter((p) => !p.is_reversed)
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    return { payments: filtered, netTotalAmount } as T;
  }

  // Expenses
  if (subPath === '/expenses' && method === 'GET') {
    if (canSeeMoney) {
      const { expenses } = await loadRoomSnapshot(roomId, true);
      let filtered = expenses;
      if (params.dateFrom) filtered = filtered.filter((e) => e.expense_date >= params.dateFrom);
      if (params.dateTo) filtered = filtered.filter((e) => e.expense_date <= params.dateTo);
      return { expenses: filtered } as T;
    }
    const snap = await getDocs(
      query(
        collection(firestore, 'expenses'),
        where('room_id', '==', roomId),
        where('recorded_by_user_id', '==', user.id)
      )
    );
    let expenses: any[] = [];
    snap.forEach((d) => expenses.push({ id: d.id, ...d.data() }));
    if (params.dateFrom) expenses = expenses.filter((e) => e.expense_date >= params.dateFrom);
    if (params.dateTo) expenses = expenses.filter((e) => e.expense_date <= params.dateTo);
    expenses.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    return { expenses } as T;
  }

  if (subPath === '/expenses' && method === 'POST') {
    const id = randomId();
    const now = Date.now();
    const exp = {
      id,
      room_id: roomId,
      expense_number: `EXP-${String(Math.floor(1000 + Math.random() * 9000))}`,
      category: body.category || 'OTHER',
      entry_type: 'EXPENSE',
      amount: Number(body.amount || 0),
      expense_date: body.expense_date || getTodayDhakaYMD(),
      note: body.note || null,
      is_reversed: false,
      recorded_by_user_id: user.id,
      recorded_by_name: user.name,
      created_at: now,
    };
    await setDoc(doc(firestore, 'expenses', id), exp);
    invalidateRoomCache(roomId);
    return { success: true, expense: exp } as T;
  }

  // Dashboard (100% shape parity with App.tsx & server/db.ts)
  if (subPath === '/dashboard' && method === 'GET') {
    const todayYMD = getTodayDhakaYMD();
    const currentMonthYM = todayYMD.slice(0, 7);
    const [ty, tm, td] = todayYMD.split('-').map(Number);
    const daysInThisMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    const monthStartYMD = `${currentMonthYM}-01`;
    const monthEndYMD = `${currentMonthYM}-${String(daysInThisMonth).padStart(2, '0')}`;
    const plus7Date = new Date(Date.UTC(ty, tm - 1, td + 7));
    const plus7YMD = `${plus7Date.getUTCFullYear()}-${String(plus7Date.getUTCMonth() + 1).padStart(2, '0')}-${String(plus7Date.getUTCDate()).padStart(2, '0')}`;

    const { bookings, halls } = await loadRoomSnapshot(roomId, canSeeMoney);
    const active = bookings.filter((b) => b.status !== 'CANCELLED' && b.status !== 'NO_SHOW');
    const todayBookings = active.filter((b) => b.event_date === todayYMD);
    const upcomingWeek = active.filter((b) => b.event_date >= todayYMD && b.event_date <= plus7YMD);
    const tentative = active.filter((b) => b.status === 'TENTATIVE');

    const dayBooked = todayBookings.some((b) => b.slot === 'DAY' || b.slot === 'FULL');
    const nightBooked = todayBookings.some((b) => b.slot === 'NIGHT' || b.slot === 'FULL');
    const freeSlots = (dayBooked ? 0 : 1) + (nightBooked ? 0 : 1);

    const activeHallsCount = Math.max(
      1,
      halls.filter((h) => h.is_active !== 0 && h.is_active !== false).length || halls.length || 1
    );
    const monthActiveBookings = active.filter(
      (b) => b.event_date >= monthStartYMD && b.event_date <= monthEndYMD
    );
    let bookedDaySlots = 0;
    let bookedNightSlots = 0;
    for (const b of monthActiveBookings) {
      if (b.slot === 'DAY' || b.slot === 'FULL') bookedDaySlots++;
      if (b.slot === 'NIGHT' || b.slot === 'FULL') bookedNightSlots++;
    }
    const totalDaySlotsCapacityThisMonth = activeHallsCount * daysInThisMonth;
    const totalNightSlotsCapacityThisMonth = activeHallsCount * daysInThisMonth;
    const freeDaySlotsThisMonth = Math.max(0, totalDaySlotsCapacityThisMonth - bookedDaySlots);
    const freeNightSlotsThisMonth = Math.max(0, totalNightSlotsCapacityThisMonth - bookedNightSlots);

    const thisMonthRevenue = canSeeMoney
      ? monthActiveBookings.reduce((s, b) => s + Number(b.total_amount || 0), 0)
      : 0;
    const totalDueAmount = canSeeMoney
      ? active.reduce((s, b) => s + Number(b.due_amount || 0), 0)
      : 0;

    return {
      dashboard: {
        todayYMD,
        currentMonthYM,
        monthStartYMD,
        monthEndYMD,
        hideMoney: !canSeeMoney,
        summaryCards: {
          todaysEventsCount: todayBookings.length,
          upcomingWeekCount: upcomingWeek.length,
          pendingTentativeCount: tentative.length,
          tentativeCount: tentative.length,
          todayFreeSlots: freeSlots,
          todayDayBooked: dayBooked,
          todayNightBooked: nightBooked,
          freeDaySlotsThisMonth,
          freeNightSlotsThisMonth,
          totalDaySlotsCapacityThisMonth,
          totalNightSlotsCapacityThisMonth,
          ...(canSeeMoney
            ? {
                thisMonthRevenue,
                totalDueAmount,
              }
            : {}),
        },
        todayBookings,
      },
    } as T;
  }

  // Reports (100% shape parity with App.tsx & server/db.ts)
  if (subPath === '/reports' && method === 'GET') {
    const df = params.dateFrom || '2020-01-01';
    const dt = params.dateTo || '2035-12-31';
    const { bookings, expenses: allExpenses } = await loadRoomSnapshot(roomId, true);

    const inRange = bookings.filter(
      (b) => b.status !== 'CANCELLED' && b.status !== 'NO_SHOW' && b.event_date >= df && b.event_date <= dt
    );
    const expensesTotal = allExpenses
      .filter((e) => !e.is_reversed && e.expense_date >= df && e.expense_date <= dt)
      .reduce((s, e) => s + Number(e.amount || 0), 0);

    const revenue = inRange.reduce((s, b) => s + Number(b.total_amount || 0), 0);
    const collected = inRange.reduce((s, b) => s + Number(b.paid_amount ?? b.advance_amount ?? 0), 0);
    const due = inRange.reduce((s, b) => s + Number(b.due_amount || 0), 0);
    const profit = revenue - expensesTotal;

    const outstandingDuesList = inRange
      .filter((b) => Number(b.due_amount || 0) > 0)
      .map((b) => ({
        booking_id: b.id,
        id: b.id,
        booking_number: b.booking_number,
        customer_name: b.customer_name || '',
        customer_phone: b.customer_phone || '',
        hall_name: b.hall_name || '',
        event_date: b.event_date,
        slot: b.slot,
        start_time: b.start_time,
        end_time: b.end_time,
        total_amount: Number(b.total_amount || 0),
        paid_amount: Number(b.paid_amount ?? b.advance_amount ?? 0),
        due_amount: Number(b.due_amount || 0),
        status: b.status,
      }));

    return {
      report: {
        dateFrom: df,
        dateTo: dt,
        revenue,
        collected,
        expenses: expensesTotal,
        profit,
        due,
        totalRevenue: revenue,
        totalCollected: collected,
        totalExpenses: expensesTotal,
        netProfit: collected - expensesTotal,
        totalDue: due,
        totalBookings: inRange.length,
        activeBookingsCount: inRange.length,
        bookingCount: inRange.length,
        outstandingDuesList,
      },
    } as T;
  }

  // Notifications & Push Token
  if (subPath === '/notifications' && method === 'GET') {
    const [nSnap, rSnap] = await Promise.all([
      getDocs(query(collection(firestore, 'notifications'), where('room_id', '==', roomId))),
      getDocs(
        query(
          collection(firestore, 'notification_reads'),
          where('room_id', '==', roomId),
          where('user_id', '==', user.id)
        )
      ),
    ]);
    const readIds = new Set<string>();
    rSnap.forEach((d) => readIds.add(String(d.data().notification_id)));
    const notifications: any[] = [];
    nSnap.forEach((d) => {
      notifications.push({ id: d.id, ...d.data(), is_read: readIds.has(d.id) ? 1 : 0 });
    });
    notifications.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    const unreadCount = notifications.filter((n) => !n.is_read).length;
    return { notifications, unreadCount } as T;
  }

  if (subPath === '/notifications/read-all' && method === 'POST') {
    const nSnap = await getDocs(query(collection(firestore, 'notifications'), where('room_id', '==', roomId)));
    const now = Date.now();
    const batch = writeBatch(firestore);
    nSnap.docs.slice(0, 400).forEach((d) => {
      batch.set(doc(firestore, 'notification_reads', `${d.id}_${user.id}`), {
        notification_id: d.id,
        room_id: roomId,
        user_id: user.id,
        read_at: now,
      });
    });
    await batch.commit();
    return { success: true } as T;
  }

  const notifReadMatch = subPath.match(/^\/notifications\/([^/]+)\/read$/);
  if (notifReadMatch && method === 'POST') {
    const nid = notifReadMatch[1];
    await setDoc(doc(firestore, 'notification_reads', `${nid}_${user.id}`), {
      notification_id: nid,
      room_id: roomId,
      user_id: user.id,
      read_at: Date.now(),
    });
    return { success: true } as T;
  }

  if (subPath === '/push-token' && method === 'POST') {
    const token = String(body.token || '').trim();
    if (token) {
      await setDoc(doc(firestore, 'push_tokens', `${roomId}_${user.id}`), {
        id: `${roomId}_${user.id}`,
        room_id: roomId,
        user_id: user.id,
        token,
        platform: body.platform || 'android',
        updated_at: Date.now(),
      });
    }
    return { success: true } as T;
  }

  // Invites & Devices
  if (subPath === '/invites' && method === 'GET') {
    const snap = await getDocs(query(collection(firestore, 'member_invites'), where('room_id', '==', roomId)));
    const invites: any[] = [];
    snap.forEach((d) => {
      const idata = d.data();
      invites.push({
        id: d.id,
        ...idata,
        member_name: idata.member_name || idata.display_name || 'Member',
      });
    });
    invites.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    return { invites } as T;
  }

  if (subPath === '/invites' && method === 'POST') {
    const code = generateJoinCode();
    const now = Date.now();
    const memberName = String(body.memberName || body.displayName || 'Staff').trim();
    const inv = {
      id: code,
      room_id: roomId,
      invite_code: code,
      member_name: memberName,
      display_name: memberName,
      role: body.role === 'MANAGER' ? 'MANAGER' : 'STAFF',
      status: 'ACTIVE',
      expires_at: now + 24 * 60 * 60 * 1000,
      created_by_user_id: user.id,
      created_at: now,
    };
    await setDoc(doc(firestore, 'member_invites', code), inv);
    return { success: true, invite: inv, inviteCode: code } as T;
  }

  const invDelMatch = subPath.match(/^\/invites\/([^/]+)$/);
  if (invDelMatch && method === 'DELETE') {
    await deleteDoc(doc(firestore, 'member_invites', invDelMatch[1]));
    return { success: true } as T;
  }

  if (subPath === '/devices' && method === 'GET') {
    const snap = await getDocs(query(collection(firestore, 'memberships'), where('room_id', '==', roomId)));
    const devices: any[] = [];
    snap.forEach((d) => {
      const m = d.data();
      if (m.role !== 'OWNER') {
        devices.push({
          id: d.id,
          user_id: m.user_id,
          user_name: m.user_name || 'Member',
          role: m.role,
          user_role: m.role,
          status: m.status === 'ACTIVE' ? 'APPROVED' : 'REVOKED',
          device_name: 'LilyCC Mobile App',
        });
      }
    });
    return { devices } as T;
  }

  const devPatchMatch = subPath.match(/^\/devices\/([^/]+)$/);
  if (devPatchMatch && method === 'PATCH') {
    const nextStatus =
      body.status === 'ACTIVE' || body.status === 'APPROVED' ? 'ACTIVE' : 'SUSPENDED';
    await updateDoc(doc(firestore, 'memberships', devPatchMatch[1]), {
      status: nextStatus,
      updated_at: Date.now(),
    });
    memberRoleCache.clear();
    return { success: true } as T;
  }

  const resetPinMatch = subPath.match(/^\/members\/([^/]+)\/reset-pin$/);
  if (resetPinMatch && method === 'POST') {
    const targetUid = resetPinMatch[1];
    const memSnap = await getDoc(doc(firestore, 'memberships', `${roomId}_${targetUid}`));
    const mData = memSnap.exists() ? memSnap.data() : { role: 'STAFF', user_name: 'Member' };
    const code = generateJoinCode();
    const now = Date.now();
    const batch = writeBatch(firestore);
    if (memSnap.exists()) {
      batch.update(doc(firestore, 'memberships', `${roomId}_${targetUid}`), {
        status: 'SUSPENDED',
        updated_at: now,
      });
    }
    batch.set(doc(firestore, 'member_invites', code), {
      id: code,
      room_id: roomId,
      invite_code: code,
      member_name: mData.user_name || 'Member',
      display_name: mData.user_name || 'Member',
      role: mData.role === 'MANAGER' ? 'MANAGER' : 'STAFF',
      status: 'ACTIVE',
      expires_at: now + 24 * 60 * 60 * 1000,
      created_by_user_id: user.id,
      created_at: now,
    });
    await batch.commit();
    memberRoleCache.clear();
    return { success: true, inviteCode: code } as T;
  }

  return { success: true } as T;
}
