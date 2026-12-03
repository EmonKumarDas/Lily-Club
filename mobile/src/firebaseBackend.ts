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
} from 'firebase/firestore';
import {
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import { firestore, firebaseAuth } from './firebase';
import { getTodayDhakaYMD } from './dateUtils';

const KEY_ACTIVE_ROOM = 'lily_firebase_active_room_id';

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

async function requireCurrentUser() {
  const u = firebaseAuth.currentUser;
  if (!u) {
    const err: any = new Error('অনুমোদিত নয়। অনুগ্রহ করে আবার লগইন করুন।');
    err.status = 401;
    throw err;
  }
  const userRef = doc(firestore, 'users', u.uid);
  const snap = await getDoc(userRef);
  if (snap.exists()) {
    return { id: u.uid, ...snap.data() } as any;
  }
  const now = Date.now();
  const profile = {
    id: u.uid,
    email: (u.email || '').toLowerCase(),
    name: u.displayName || (u.email ? u.email.split('@')[0] : 'User'),
    picture: u.photoURL || null,
    preferred_language: 'bn',
    created_at: now,
    updated_at: now,
  };
  await setDoc(userRef, profile, { merge: true });
  return profile;
}

async function getMemberRole(roomId: string, uid: string): Promise<string | null> {
  const snap = await getDoc(doc(firestore, 'memberships', `${roomId}_${uid}`));
  if (!snap.exists()) return null;
  const d = snap.data();
  if (d.status !== 'ACTIVE') return null;
  return String(d.role || 'VIEWER');
}

const roomBookingsCache = new Map<
  string,
  { ts: number; promise: Promise<{ bookings: any[]; custMap: Map<string, any>; hallMap: Map<string, any> }> }
>();

function invalidateRoomCache(roomId?: string) {
  if (!roomId) {
    roomBookingsCache.clear();
    return;
  }
  for (const key of Array.from(roomBookingsCache.keys())) {
    if (key.startsWith(`${roomId}:`)) roomBookingsCache.delete(key);
  }
}

async function loadRoomBookingsWithDetails(roomId: string, canSeeMoney: boolean) {
  const cacheKey = `${roomId}:${canSeeMoney ? '1' : '0'}`;
  const now = Date.now();
  const cached = roomBookingsCache.get(cacheKey);
  if (cached && now - cached.ts < 5000) {
    return cached.promise;
  }

  const promise = (async () => {
    const [bSnap, cSnap, hSnap, fSnap] = await Promise.all([
      getDocs(query(collection(firestore, 'bookings'), where('room_id', '==', roomId))),
      getDocs(query(collection(firestore, 'customers'), where('room_id', '==', roomId))),
      getDocs(query(collection(firestore, 'halls'), where('room_id', '==', roomId))),
      canSeeMoney
        ? getDocs(query(collection(firestore, 'booking_financials'), where('room_id', '==', roomId)))
        : Promise.resolve(null),
    ]);

    const cleanField = (v: any) =>
      typeof v === 'string' && v.startsWith('enc:v1:') ? '' : v;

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
    hSnap.forEach((d) => hallMap.set(d.id, { id: d.id, ...d.data() }));
    const finMap = new Map<string, any>();
    if (fSnap) fSnap.forEach((d) => finMap.set(d.id, d.data()));

    const list: any[] = [];
    bSnap.forEach((d) => {
      const raw = d.data();
      if (raw.is_deleted) return;
      const cust = custMap.get(raw.customer_id);
      const hall = hallMap.get(raw.hall_id);
      const fin = finMap.get(d.id) || {};
      list.push({
        id: d.id,
        ...raw,
        customer_name: raw.customer_name || cust?.name || 'Customer',
        customer_phone: raw.customer_phone || cust?.phone || '',
        hall_name: raw.hall_name || hall?.name || 'Main Hall',
        ...(canSeeMoney
          ? {
              base_price: Number(fin.base_price ?? raw.base_price ?? 0),
              hall_rent: Number(fin.hall_rent ?? raw.hall_rent ?? 0),
              extra_services_amount: Number(fin.extra_services_amount ?? raw.extra_services_amount ?? 0),
              total_amount: Number(fin.total_amount ?? raw.total_amount ?? 0),
              advance_amount: Number(fin.advance_amount ?? raw.advance_amount ?? 0),
              due_amount: Number(fin.due_amount ?? raw.due_amount ?? 0),
            }
          : {}),
      });
    });

    list.sort(
      (a, b) =>
        String(b.event_date || '').localeCompare(String(a.event_date || '')) ||
        Number(b.created_at || 0) - Number(a.created_at || 0)
    );
    return { bookings: list, custMap, hallMap };
  })();

  roomBookingsCache.set(cacheKey, { ts: now, promise });
  promise.catch(() => roomBookingsCache.delete(cacheKey));
  return promise;
}

export async function firebaseApiDispatch<T = any>(
  endpoint: string,
  options: RequestInit & { idempotencyKey?: string } = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const { path, params } = parseQuery(endpoint);
  if (method !== 'GET') {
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
      environment: 'firebase-direct',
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

    // Need an authenticated user or create one directly with email+password
    const syntheticEmail = `${loginName.toLowerCase().replace(/[^a-z0-9]/g, '')}.${joinCode.toLowerCase()}@member.lilycc.app`;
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
    await setDoc(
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
    await setDoc(doc(firestore, 'memberships', `${roomId}_${uid}`), {
      id: `${roomId}_${uid}`,
      room_id: roomId,
      user_id: uid,
      user_name: loginName,
      role: inv.role || 'STAFF',
      status: 'ACTIVE',
      invite_id: inviteCode,
      created_at: now,
      updated_at: now,
    });
    await updateDoc(invRef, { status: 'USED', used_by_user_id: uid, used_at: now });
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
    const syntheticEmail = `${loginName.toLowerCase().replace(/[^a-z0-9]/g, '')}.${joinCode.toLowerCase()}@member.lilycc.app`;
    const syntheticPass = `LilyCC#${pin}#Pin`;
    const cred = await signInWithEmailAndPassword(firebaseAuth, syntheticEmail, syntheticPass);
    const lookupSnap = await getDoc(doc(firestore, 'room_join_lookup', joinCode));
    if (lookupSnap.exists()) {
      await AsyncStorage.setItem(KEY_ACTIVE_ROOM, String(lookupSnap.data().room_id));
    }
    return { success: true, token: cred.user.uid } as T;
  }

  // ==================== AUTHENTICATED USER ROUTES ====================
  if (path === '/api/auth/logout' || path === '/api/auth/logout-all') {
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
    mSnap.forEach((d) => memberships.push({ id: d.id, ...d.data() }));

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
    let activeRoom =
      userRooms.find((r) => r.id === savedRoomId && r.member_status === 'ACTIVE') ||
      userRooms.find((r) => r.member_status === 'ACTIVE') ||
      null;
    const activeMember = activeRoom
      ? memberships.find((m) => m.room_id === activeRoom.id) || null
      : null;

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
    return { success: true, user: { ...user, ...patch } } as T;
  }

  if (path === '/api/auth/preferences/language' && method === 'PATCH') {
    const language = body.language === 'en' ? 'en' : 'bn';
    await setDoc(doc(firestore, 'users', user.id), { preferred_language: language, updated_at: Date.now() }, { merge: true });
    return { success: true } as T;
  }

  // ==================== ROOMS ====================
  if (path === '/api/rooms/switch' && method === 'POST') {
    if (body.roomId) await AsyncStorage.setItem(KEY_ACTIVE_ROOM, String(body.roomId));
    return { success: true } as T;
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
    await setDoc(doc(firestore, 'rooms', roomId), roomDoc);
    await setDoc(doc(firestore, 'memberships', `${roomId}_${user.id}`), {
      id: `${roomId}_${user.id}`,
      room_id: roomId,
      user_id: user.id,
      user_name: user.name,
      role: 'OWNER',
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    });
    await setDoc(doc(firestore, 'room_secrets', roomId), {
      room_id: roomId,
      join_code: joinCode,
      updated_at: now,
    });
    await setDoc(doc(firestore, 'room_join_lookup', joinCode), {
      room_id: roomId,
      name: roomName,
      updated_at: now,
    });
    // Auto-create default hall
    const hallId = randomId();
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
    for (const k of ['name', 'address', 'phone', 'email', 'logo', 'primary_color', 'allow_staff_costs']) {
      if (k in body) patch[k] = body[k];
    }
    await updateDoc(doc(firestore, 'rooms', roomId), patch);
    const updated = (await getDoc(doc(firestore, 'rooms', roomId))).data();
    return { success: true, room: { id: roomId, ...updated } } as T;
  }

  if (subPath === '/regenerate-code' && method === 'POST') {
    const oldSecret = await getDoc(doc(firestore, 'room_secrets', roomId));
    const oldCode = oldSecret.exists() ? oldSecret.data().join_code : null;
    const newJoinCode = generateJoinCode();
    const now = Date.now();
    await setDoc(doc(firestore, 'room_secrets', roomId), { room_id: roomId, join_code: newJoinCode, updated_at: now });
    await setDoc(doc(firestore, 'room_join_lookup', newJoinCode), { room_id: roomId, updated_at: now });
    if (oldCode) await deleteDoc(doc(firestore, 'room_join_lookup', oldCode)).catch(() => {});
    return { success: true, newJoinCode } as T;
  }

  // Halls
  if (subPath === '/halls' && method === 'GET') {
    const snap = await getDocs(query(collection(firestore, 'halls'), where('room_id', '==', roomId)));
    const halls: any[] = [];
    snap.forEach((d) => {
      if (!d.data().is_deleted) halls.push({ id: d.id, ...d.data() });
    });
    return { halls } as T;
  }

  // Customers
  if (subPath === '/customers/check-phone' && method === 'GET') {
    const phone = String(params.phone || '').trim();
    const snap = await getDocs(query(collection(firestore, 'customers'), where('room_id', '==', roomId)));
    let found: any = null;
    snap.forEach((d) => {
      if (!d.data().is_deleted && String(d.data().phone || '').trim() === phone) {
        found = { id: d.id, ...d.data() };
      }
    });
    return { exists: Boolean(found), customer: found } as T;
  }

  if (subPath === '/customers' && method === 'GET') {
    const { bookings, custMap } = await loadRoomBookingsWithDetails(roomId, canSeeMoney);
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
    const snap = await getDocs(query(collection(firestore, 'customers'), where('room_id', '==', roomId)));
    let dup = false;
    snap.forEach((d) => {
      if (!d.data().is_deleted && String(d.data().phone || '').trim() === phone) dup = true;
    });
    if (dup) {
      const err: any = new Error('এই ফোন নম্বরে গ্রাহক ইতিমধ্যে আছে।');
      err.status = 409;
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
    return { success: true, customer } as T;
  }

  const custDetailMatch = subPath.match(/^\/customers\/([^/]+)$/);
  if (custDetailMatch && method === 'GET') {
    const cid = custDetailMatch[1];
    const { bookings, custMap } = await loadRoomBookingsWithDetails(roomId, canSeeMoney);
    const customer = custMap.get(cid) || null;
    const cBookings = bookings.filter((b) => b.customer_id === cid);
    return { customer, bookings: cBookings } as T;
  }

  // Bookings
  if (subPath === '/bookings' && method === 'GET') {
    const { bookings } = await loadRoomBookingsWithDetails(roomId, canSeeMoney);
    let filtered = bookings;
    if (params.dateFrom) filtered = filtered.filter((b) => b.event_date >= params.dateFrom);
    if (params.dateTo) filtered = filtered.filter((b) => b.event_date <= params.dateTo);
    if (params.status) filtered = filtered.filter((b) => b.status === params.status);
    if (params.limit) filtered = filtered.slice(0, Number(params.limit));
    return { bookings: filtered } as T;
  }

  if (subPath === '/bookings' && method === 'POST') {
    const todayYMD = getTodayDhakaYMD();
    const eventDate = String(body.event_date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) throw new Error('সঠিক তারিখ নির্বাচন করুন।');
    if (eventDate < todayYMD) throw new Error('অতীত তারিখে নতুন বুকিং করা যাবে না।');

    const slot = String(body.slot || 'DAY').toUpperCase();
    // Resolve hall_id automatically if not provided
    let hallId = body.hall_id ? String(body.hall_id) : '';
    let hallName = 'Main Hall';
    const hSnap = await getDocs(query(collection(firestore, 'halls'), where('room_id', '==', roomId)));
    if (!hallId) {
      hSnap.forEach((d) => {
        if (!hallId && !d.data().is_deleted) {
          hallId = d.id;
          hallName = d.data().name || 'Main Hall';
        }
      });
    } else {
      const hDoc = hSnap.docs.find((d) => d.id === hallId);
      if (hDoc) hallName = hDoc.data().name || 'Main Hall';
    }
    if (!hallId) {
      hallId = randomId();
      await setDoc(doc(firestore, 'halls', hallId), {
        id: hallId,
        room_id: roomId,
        name: 'Main Hall',
        capacity: 500,
        is_active: 1,
        is_deleted: false,
        created_at: Date.now(),
        updated_at: Date.now(),
      });
    }

    const custSnap = await getDoc(doc(firestore, 'customers', String(body.customer_id)));
    const custData = custSnap.exists() ? custSnap.data() : {};
    const year = eventDate.slice(0, 4);
    const slotsToLock = slot === 'FULL' ? ['DAY', 'NIGHT'] : [slot];
    const bookingId = randomId();
    const now = Date.now();
    const hallRent = Math.max(0, Number(body.hall_rent ?? body.total_amount ?? 0));
    const advanceAmount = Math.max(0, Math.min(hallRent, Number(body.advance_amount ?? 0)));
    const dueAmount = Math.max(0, hallRent - advanceAmount);

    const bookingNumber = await runTransaction(firestore, async (tx) => {
      // Check slot locks atomically
      for (const s of slotsToLock) {
        const lockRef = doc(firestore, 'booking_slot_locks', `${hallId}_${eventDate}_${s}`);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          throw new Error(`এই তারিখে ${s === 'DAY' ? 'দিন' : 'রাত'} স্লট ইতিমধ্যে বুক করা আছে!`);
        }
      }
      // Increment booking counter
      const counterRef = doc(firestore, 'booking_counters', `${roomId}_${year}`);
      const cSnap = await tx.get(counterRef);
      const nextSeq = (cSnap.exists() ? Number(cSnap.data().last_seq || 0) : 0) + 1;
      const bNum = `LCC-${year}-${String(nextSeq).padStart(4, '0')}`;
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
        customer_id: String(body.customer_id),
        customer_name: custData.name || 'Customer',
        customer_phone: custData.phone || '',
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
        message_bn: `${custData.name || 'গ্রাহক'} • ${eventDate} (${slotBn})`,
        message_en: `${custData.name || 'Customer'} • ${eventDate} (${slot})`,
        created_at: now,
      });

      return bNum;
    });

    // Fire background push notification to all registered room devices
    try {
      const pSnap = await getDocs(query(collection(firestore, 'push_tokens'), where('room_id', '==', roomId)));
      const tokens: string[] = [];
      pSnap.forEach((d) => {
        if (d.data().token) tokens.push(String(d.data().token));
      });
      const slotBn = slot === 'DAY' ? 'দিন' : slot === 'NIGHT' ? 'রাত' : 'দিন ও রাত';
      void sendExpoPush(
        tokens,
        `নতুন বুকিং (${bookingNumber})`,
        `${custData.name || 'নতুন গ্রাহক'} • ${eventDate} (${slotBn})`,
        { roomId, bookingId, type: 'NEW_BOOKING' }
      );
    } catch { }

    return { success: true, booking: { id: bookingId, booking_number: bookingNumber } } as T;
  }

  const bookingPaymentsMatch = subPath.match(/^\/bookings\/([^/]+)\/payments$/);
  if (bookingPaymentsMatch) {
    const bid = bookingPaymentsMatch[1];
    if (method === 'GET') {
      const snap = await getDocs(
        query(collection(firestore, 'payments'), where('room_id', '==', roomId), where('booking_id', '==', bid))
      );
      const payments: any[] = [];
      snap.forEach((d) => payments.push({ id: d.id, ...d.data() }));
      payments.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
      return { payments } as T;
    }
    if (method === 'POST') {
      const amount = Number(body.amount || 0);
      if (amount <= 0) throw new Error('সঠিক পরিমাণ দিন।');
      const now = Date.now();
      const payId = randomId();
      const todayYMD = getTodayDhakaYMD();
      const year = todayYMD.slice(0, 4);
      const finRef = doc(firestore, 'booking_financials', bid);
      const finSnap = await getDoc(finRef);
      const fin = finSnap.exists() ? finSnap.data() : { total_amount: 0, advance_amount: 0, due_amount: 0 };
      const newAdv = Number(fin.advance_amount || 0) + amount;
      const newDue = Math.max(0, Number(fin.total_amount || 0) - newAdv);
      await setDoc(doc(firestore, 'payments', payId), {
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
      await setDoc(finRef, { advance_amount: newAdv, due_amount: newDue, updated_at: now }, { merge: true });
      return { success: true } as T;
    }
  }

  const bookingDetailMatch = subPath.match(/^\/bookings\/([^/]+)$/);
  if (bookingDetailMatch && method === 'GET') {
    const bid = bookingDetailMatch[1];
    const { bookings } = await loadRoomBookingsWithDetails(roomId, canSeeMoney);
    const booking = bookings.find((b) => b.id === bid) || null;
    return { booking } as T;
  }

  // Payments list
  if (subPath === '/payments' && method === 'GET') {
    const snap = await getDocs(query(collection(firestore, 'payments'), where('room_id', '==', roomId)));
    let payments: any[] = [];
    snap.forEach((d) => payments.push({ id: d.id, ...d.data() }));
    if (params.dateFrom) payments = payments.filter((p) => p.payment_date >= params.dateFrom);
    if (params.dateTo) payments = payments.filter((p) => p.payment_date <= params.dateTo);
    const netTotalAmount = payments
      .filter((p) => !p.is_reversed)
      .reduce((s, p) => s + Number(p.amount || 0), 0);
    return { payments, netTotalAmount } as T;
  }

  // Expenses
  if (subPath === '/expenses' && method === 'GET') {
    const snap = await getDocs(query(collection(firestore, 'expenses'), where('room_id', '==', roomId)));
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
    return { success: true, expense: exp } as T;
  }

  // Dashboard
  if (subPath === '/dashboard' && method === 'GET') {
    const todayYMD = getTodayDhakaYMD();
    const currentMonthYM = todayYMD.slice(0, 7);
    const [ty, tm, td] = todayYMD.split('-').map(Number);
    const plus7Date = new Date(Date.UTC(ty, tm - 1, td + 7));
    const plus7YMD = `${plus7Date.getUTCFullYear()}-${String(plus7Date.getUTCMonth() + 1).padStart(2, '0')}-${String(plus7Date.getUTCDate()).padStart(2, '0')}`;

    const { bookings } = await loadRoomBookingsWithDetails(roomId, canSeeMoney);
    const active = bookings.filter((b) => b.status !== 'CANCELLED' && b.status !== 'NO_SHOW');
    const todayBookings = active.filter((b) => b.event_date === todayYMD);
    const upcomingWeek = active.filter((b) => b.event_date >= todayYMD && b.event_date <= plus7YMD);
    const tentative = active.filter((b) => b.status === 'TENTATIVE');

    const dayBooked = todayBookings.some((b) => b.slot === 'DAY' || b.slot === 'FULL');
    const nightBooked = todayBookings.some((b) => b.slot === 'NIGHT' || b.slot === 'FULL');
    const freeSlots = (dayBooked ? 0 : 1) + (nightBooked ? 0 : 1);

    return {
      dashboard: {
        todayYMD,
        currentMonthYM,
        summaryCards: {
          todaysEventsCount: todayBookings.length,
          upcomingWeekCount: upcomingWeek.length,
          tentativeCount: tentative.length,
          todayFreeSlots: freeSlots,
          todayDayBooked: dayBooked,
          todayNightBooked: nightBooked,
        },
        todayBookings,
      },
    } as T;
  }

  // Reports
  if (subPath === '/reports' && method === 'GET') {
    const df = params.dateFrom || '2020-01-01';
    const dt = params.dateTo || '2035-12-31';
    const [{ bookings }, eSnap] = await Promise.all([
      loadRoomBookingsWithDetails(roomId, true),
      getDocs(query(collection(firestore, 'expenses'), where('room_id', '==', roomId))),
    ]);
    const inRange = bookings.filter(
      (b) => b.status !== 'CANCELLED' && b.status !== 'NO_SHOW' && b.event_date >= df && b.event_date <= dt
    );
    let totalExpenses = 0;
    eSnap.forEach((d) => {
      const e = d.data();
      if (!e.is_reversed && e.expense_date >= df && e.expense_date <= dt) {
        totalExpenses += Number(e.amount || 0);
      }
    });
    const totalRevenue = inRange.reduce((s, b) => s + Number(b.total_amount || 0), 0);
    const totalCollected = inRange.reduce((s, b) => s + Number(b.advance_amount || 0), 0);
    const totalDue = inRange.reduce((s, b) => s + Number(b.due_amount || 0), 0);
    const outstandingDuesList = inRange.filter((b) => Number(b.due_amount || 0) > 0);

    return {
      report: {
        totalRevenue,
        totalCollected,
        totalExpenses,
        netProfit: totalCollected - totalExpenses,
        totalDue,
        bookingCount: inRange.length,
        outstandingDuesList,
      },
    } as T;
  }

  // Notifications & Push Token
  if (subPath === '/notifications' && method === 'GET') {
    const [nSnap, rSnap] = await Promise.all([
      getDocs(query(collection(firestore, 'notifications'), where('room_id', '==', roomId))),
      getDocs(query(collection(firestore, 'notification_reads'), where('user_id', '==', user.id))),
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
    await Promise.all(
      nSnap.docs.map((d) =>
        setDoc(doc(firestore, 'notification_reads', `${d.id}_${user.id}`), {
          notification_id: d.id,
          room_id: roomId,
          user_id: user.id,
          read_at: now,
        })
      )
    );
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
    snap.forEach((d) => invites.push({ id: d.id, ...d.data() }));
    invites.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    return { invites } as T;
  }

  if (subPath === '/invites' && method === 'POST') {
    const code = generateJoinCode();
    const now = Date.now();
    const inv = {
      id: code,
      room_id: roomId,
      invite_code: code,
      display_name: String(body.displayName || 'Staff').trim(),
      role: body.role === 'MANAGER' ? 'MANAGER' : 'STAFF',
      status: 'ACTIVE',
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
          status: m.status,
          device_name: 'Mobile App',
        });
      }
    });
    return { devices } as T;
  }

  const devPatchMatch = subPath.match(/^\/devices\/([^/]+)$/);
  if (devPatchMatch && method === 'PATCH') {
    await updateDoc(doc(firestore, 'memberships', devPatchMatch[1]), {
      status: body.status === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED',
      updated_at: Date.now(),
    });
    return { success: true } as T;
  }

  return { success: true } as T;
}
