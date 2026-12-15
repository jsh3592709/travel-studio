// Private family cloud sync (Supabase) for Travel Studio.
// - Trips live in a private Supabase table that only signed-in accounts can read/write
//   (Row Level Security + public sign-ups disabled). Nothing trip-related is stored in this repo.
// - The publishable key below is meant to be public; without a signed-in account it can't read anything.
// - Photos / PDFs / QR images stay on each device (only the itinerary syncs).

export const CLOUD_CONFIG = {
  url: 'https://pdlfkxcimfmdbklvxken.supabase.co', // dedicated travel-studio project
  key: 'sb_publishable_XWAlUeQ_6zOzVVBdeiYFGA_jC34C79r',
  table: 'trips'
};

const SKIP_IDS = new Set(['tokyo-sample']); // bundled demo trip never syncs
let client = null;
let session = null;
let suppress = 0; // >0 while applying cloud data locally (don't echo back)
const timers = new Map();
const roles = new Map();       // tripId -> 'owner' | 'editor' | 'viewer'
const ownerEmails = new Map(); // tripId -> owner email

export function roleOf(id) { return roles.get(String(id)) || null; }

async function loadRoles() {
  if (!isSignedIn()) return;
  const { data, error } = await client.rpc('ts_my_trips');
  if (error) throw error;
  roles.clear(); ownerEmails.clear();
  for (const r of data || []) { roles.set(r.trip_id, r.my_role); ownerEmails.set(r.trip_id, r.owner_email); }
}

function uid() { return (session && session.user && session.user.id) || ''; }

// Invite / password-reset links land here as #access_token=...&type=invite|recovery (or #error=...)
const LINK = (() => {
  try {
    const h = (typeof location !== 'undefined' && location.hash) || '';
    if (!/access_token=|error_code=|error=/.test(h)) return null;
    const p = new URLSearchParams(h.replace(/^#/, ''));
    const out = {
      access_token: p.get('access_token'), refresh_token: p.get('refresh_token'),
      type: p.get('type'), error: p.get('error_description') || p.get('error_code') || p.get('error')
    };
    history.replaceState(null, '', location.pathname + location.search + '#shelf'); // keep tokens out of history
    return out;
  } catch { return null; }
})();
let needsPassword = false;
let linkError = '';

function lib() {
  return typeof window !== 'undefined' && window.supabase && window.supabase.createClient ? window.supabase : null;
}

export async function initCloud() {
  const sb = lib();
  if (!sb || !CLOUD_CONFIG.url || !CLOUD_CONFIG.key) return null;
  try {
    client = sb.createClient(CLOUD_CONFIG.url, CLOUD_CONFIG.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'travel-studio-cloud-auth' }
    });
    if (LINK && LINK.access_token && LINK.refresh_token) {
      const { data: d2, error } = await client.auth.setSession({ access_token: LINK.access_token, refresh_token: LINK.refresh_token });
      if (!error && d2 && d2.session) {
        needsPassword = LINK.type === 'invite' || LINK.type === 'recovery' || LINK.type === 'signup';
      }
    }
    const { data } = await client.auth.getSession();
    session = data && data.session ? data.session : null;
    if (session && needsPassword) await showSetPassword(LINK.type);
    else if (LINK && LINK.error) linkError = LINK.error;
  } catch {
    session = null;
  }
  setTimeout(renderPill, 0);
  return session;
}

export function isSignedIn() {
  return Boolean(client && session);
}

export function userEmail() {
  return (session && session.user && session.user.email) || '';
}

export async function signIn(email, password) {
  if (!client) await initCloud();
  if (!client) throw new Error('Cloud library failed to load');
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  session = data.session;
  return session;
}

export async function signOut() {
  if (!client) return;
  await client.auth.signOut().catch(() => {});
  session = null;
}

export async function pullTrips() {
  if (!isSignedIn()) return null;
  const { data, error } = await client.from(CLOUD_CONFIG.table).select('id,data,updated_at');
  if (error) throw error;
  return (data || []).filter((r) => r && r.id && r.data);
}

function ts(v) {
  const n = Date.parse(v || '');
  return Number.isFinite(n) ? n : 0;
}

async function pushNow(trip) {
  if (!isSignedIn() || !trip || !trip.id || SKIP_IDS.has(trip.id)) return;
  if (roleOf(trip.id) === 'viewer') { setStatus('synced'); return; } // view-only: never upload
  const snapshot = JSON.parse(JSON.stringify(trip));
  const localTs = ts(snapshot.updatedAt);
  try {
    const { data: rows } = await client.from(CLOUD_CONFIG.table).select('updated_at').eq('id', snapshot.id);
    const remoteTs = rows && rows[0] ? ts(rows[0].updated_at) : 0;
    if (remoteTs > localTs) {
      showUpdateBanner();
      return; // someone else saved a newer version; don't overwrite it
    }
    const { error } = await client.from(CLOUD_CONFIG.table).upsert({
      id: snapshot.id,
      data: snapshot,
      updated_at: snapshot.updatedAt || new Date().toISOString()
    });
    if (error) { setStatus('offline'); return; }
    if (!roles.has(snapshot.id)) roles.set(snapshot.id, 'owner');
    setStatus('synced');
  } catch {
    setStatus('offline');
  }
}

export function queuePush(trip) {
  if (suppress > 0 || !isSignedIn() || !trip || !trip.id || SKIP_IDS.has(trip.id)) return;
  if (roleOf(trip.id) === 'viewer') return;
  const id = String(trip.id);
  clearTimeout(timers.get(id));
  setStatus('saving');
  timers.set(id, setTimeout(() => { timers.delete(id); pushNow(trip); }, 1500));
}

export async function deleteRemote(id) {
  if (suppress > 0 || !isSignedIn() || !id || SKIP_IDS.has(id)) return;
  const role = roleOf(id);
  try {
    if (role === 'owner') await client.from(CLOUD_CONFIG.table).delete().eq('id', String(id));
    else if (role) await client.rpc('ts_leave_trip', { tid: String(id) });
    roles.delete(String(id));
  } catch {}
}

export async function withoutEcho(fn) {
  suppress += 1;
  try { return await fn(); } finally { suppress -= 1; }
}

// Remove synced trips from this device after sign-out or when a different account signs in.
export async function wipeIfNeeded(localTrips, helpers) {
  const flagged = localStorage.getItem('ts-cloud-wipe') === '1';
  const last = localStorage.getItem('ts-cloud-uid') || '';
  const switched = isSignedIn() && last && last !== uid();
  if (!flagged && !switched) return localTrips;
  const keep = [];
  await withoutEcho(async () => {
    for (const t of localTrips) {
      if (SKIP_IDS.has(t.id)) { keep.push(t); continue; }
      await helpers.deleteLocal(t.id);
    }
  });
  await helpers.setKnown([]);
  localStorage.removeItem('ts-cloud-wipe');
  return keep;
}

// Merge cloud trips into local ones. Returns the new local trip list.
// helpers: { saveLocal(trip), deleteLocal(id), normalize(raw), getKnown(), setKnown(ids) }
export async function syncOnLoad(localTrips, helpers) {
  if (!isSignedIn()) return localTrips;
  let remote;
  try {
    remote = await pullTrips();
  } catch {
    setStatus('offline');
    return localTrips;
  }
  if (!remote) return localTrips;
  try { await loadRoles(); } catch {}
  localStorage.setItem('ts-cloud-uid', uid());
  const known = new Set((await helpers.getKnown()) || []);
  const remoteIds = new Set(remote.map((r) => r.id));
  const out = [];
  const byId = new Map(localTrips.map((t) => [t.id, t]));

  await withoutEcho(async () => {
    for (const r of remote) {
      const local = byId.get(r.id);
      const rTs = ts(r.data.updatedAt || r.updated_at);
      const viewer = roleOf(r.id) === 'viewer';
      if (!local || (viewer ? rTs !== ts(local.updatedAt) : rTs > ts(local.updatedAt))) {
        const fresh = helpers.normalize(Object.assign({}, r.data, { updatedAt: r.data.updatedAt || r.updated_at }));
        await helpers.saveLocal(fresh);
        byId.set(r.id, fresh);
      }
    }
    // Trips that were in the cloud before but got deleted by someone else
    for (const t of localTrips) {
      if (known.has(t.id) && !remoteIds.has(t.id)) {
        await helpers.deleteLocal(t.id);
        byId.delete(t.id);
      }
    }
  });

  for (const t of byId.values()) {
    out.push(t);
    if (!remoteIds.has(t.id) && !known.has(t.id)) queuePush(t); // local-only trip → upload
  }
  await helpers.setKnown([...new Set([...remoteIds, ...out.map((t) => t.id)])].filter((id) => !SKIP_IDS.has(id)));
  setStatus('synced');
  return out;
}

// Check for changes made on other phones (called when the app comes back to the foreground)
export async function checkForRemoteChanges(localTrips) {
  if (!isSignedIn()) return;
  try {
    const remote = await pullTrips();
    const byId = new Map((localTrips || []).map((t) => [t.id, t]));
    const newer = (remote || []).some((r) => {
      const l = byId.get(r.id);
      return !l || ts(r.data.updatedAt || r.updated_at) > ts(l.updatedAt);
    });
    if (newer) showUpdateBanner();
  } catch {}
}

/* ---------------- tiny UI (self-contained) ---------------- */

const CSS = `
#ts-cloud-gate{position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:20px;font-family:-apple-system,BlinkMacSystemFont,'PingFang TC','Noto Sans TC','Segoe UI',Roboto,sans-serif}
#ts-cloud-gate form{background:#fff;color:#111827;border-radius:16px;padding:22px;max-width:360px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.25)}
#ts-cloud-gate h2{margin:0 0 4px;font-size:19px}
#ts-cloud-gate p{margin:0 0 14px;font-size:13px;color:#4B5563;line-height:1.45}
#ts-cloud-gate input{width:100%;box-sizing:border-box;font-size:16px;padding:11px 12px;border:1px solid #CBD5E1;border-radius:10px;margin-bottom:10px}
#ts-cloud-gate button{width:100%;font-size:16px;padding:11px;border:0;border-radius:10px;background:#0F3D4C;color:#fff;font-weight:600}
#ts-cloud-gate .err{color:#B91C1C;font-size:13px;min-height:18px;margin:0 0 8px}
#ts-cloud-gate .skip{background:none;color:#64748B;font-weight:500;margin-top:6px;font-size:13px}
#ts-cloud-pill{position:fixed;left:10px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:9000;font:12px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:rgba(255,255,255,.92);color:#334155;border:1px solid #E2E8F0;border-radius:999px;padding:5px 10px;box-shadow:0 2px 8px rgba(0,0,0,.08)}
#ts-cloud-pill a{color:#0F3D4C;margin-left:6px;cursor:pointer;text-decoration:underline}
#ts-cloud-banner{position:fixed;left:50%;transform:translateX(-50%);top:calc(10px + env(safe-area-inset-top));z-index:99998;background:#0F3D4C;color:#fff;border-radius:12px;padding:10px 14px;font:14px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.2);display:flex;gap:10px;align-items:center}
#ts-cloud-banner button{background:#fff;color:#0F3D4C;border:0;border-radius:8px;padding:6px 10px;font-weight:600}
`;

function ensureCss() {
  if (document.getElementById('ts-cloud-css')) return;
  const s = document.createElement('style');
  s.id = 'ts-cloud-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

let pill = null;
let lastStatus = '';
function setStatus(st) {
  lastStatus = st;
  renderPill();
}

let pillKey = '';
function renderPill() {
  if (typeof document === 'undefined') return;
  const key = [location.hash, isSignedIn(), Boolean(client), lastStatus].join('|');
  if (key === pillKey && pill) return;
  pillKey = key;
  ensureCss();
  const onShelf = !location.hash || location.hash === '#' || location.hash.startsWith('#shelf');
  if (!onShelf || (!isSignedIn() && !client)) {
    if (pill) pill.style.display = 'none';
    return;
  }
  if (!pill) {
    pill = document.createElement('div');
    pill.id = 'ts-cloud-pill';
    document.body.appendChild(pill);
  }
  if (!isSignedIn()) {
    pill.style.display = '';
    pill.textContent = '☁︎ 未登入 Not signed in';
    const a = document.createElement('a');
    a.textContent = '登入 Sign in';
    a.onclick = () => { localStorage.removeItem('ts-cloud-skip'); location.reload(); };
    pill.appendChild(a);
    return;
  }
  if (!pill) {
    pill = document.createElement('div');
    pill.id = 'ts-cloud-pill';
    document.body.appendChild(pill);
  }
  pill.style.display = '';
  const label = lastStatus === 'offline' ? '☁︎ 離線 Offline' : lastStatus === 'saving' ? '☁︎ 同步中… Syncing' : '☁︎ 已同步 Synced';
  pill.textContent = `${label} · ${userEmail()}`;
  const a = document.createElement('a');
  a.textContent = '登出 Sign out';
  a.onclick = async () => {
    if (!confirm('登出？同步咗嘅行程會喺呢部裝置移除（雲端仍然保留）。\nSign out? Synced trips are removed from this device (they stay in the cloud).')) return;
    localStorage.setItem('ts-cloud-wipe', '1');
    await signOut();
    location.reload();
  };
  pill.appendChild(a);
}

if (typeof window !== 'undefined') {
  // The app switches views with history.pushState (no hashchange event), so re-check periodically
  window.addEventListener('hashchange', renderPill);
  window.addEventListener('popstate', renderPill);
  setInterval(() => { renderPill(); decorate(); }, 800);
}

let bannerShown = false;
export function showUpdateBanner() {
  if (bannerShown || typeof document === 'undefined') return;
  bannerShown = true;
  ensureCss();
  const b = document.createElement('div');
  b.id = 'ts-cloud-banner';
  b.innerHTML = '<span>行程喺另一部手機更新咗 · Updated on another phone</span>';
  const btn = document.createElement('button');
  btn.textContent = '重新載入 Refresh';
  btn.onclick = () => location.reload();
  b.appendChild(btn);
  document.body.appendChild(b);
}

export function showSignInGate() {
  return new Promise((resolve) => {
    if (!client) { resolve(false); return; }
    ensureCss();
    if (localStorage.getItem('ts-cloud-skip') === '1') { resolve(false); return; }
    const wrap = document.createElement('div');
    wrap.id = 'ts-cloud-gate';
    wrap.innerHTML = `
      <form autocomplete="on">
        <h2>登入 · Sign in</h2>
        <p>登入後會自動載入屋企人共用嘅行程，改動會同步去其他手機。<br>Sign in to load the family's shared trips. Changes sync to the other phones.</p>
        <input type="email" name="email" autocomplete="username" placeholder="Email" required>
        <input type="password" name="password" autocomplete="current-password" placeholder="Password 密碼" required>
        <div class="err"></div>
        <button type="submit">登入 Sign in</button>
        <button type="button" class="skip forgot">忘記密碼？ Forgot password?</button>
        <button type="button" class="skip">暫時唔登入 Not now</button>
      </form>`;
    document.body.appendChild(wrap);
    const form = wrap.querySelector('form');
    const err = wrap.querySelector('.err');
    if (linkError) err.textContent = '連結已失效，請叫對方再寄一次 · This link has expired or was already used, ask for a new one';
    wrap.querySelector('.forgot').onclick = async () => {
      const email = (form.email.value || '').trim() || (prompt('Email') || '').trim();
      if (!email) return;
      err.textContent = '';
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      err.style.color = error ? '#B91C1C' : '#065F46';
      err.textContent = error ? '寄唔到，請稍後再試 · Could not send, try again later'
        : '已寄出重設連結（如帳戶存在）· If that account exists, a reset link is on its way';
    };
    wrap.querySelector('.skip:not(.forgot)').onclick = () => {
      localStorage.setItem('ts-cloud-skip', '1');
      wrap.remove();
      resolve(false);
      setTimeout(renderPill, 0);
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      err.textContent = '';
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      btn.textContent = '登入中… Signing in';
      try {
        await signIn(form.email.value.trim(), form.password.value);
        localStorage.removeItem('ts-cloud-skip');
        wrap.remove();
        resolve(true);
      } catch (ex) {
        err.textContent = '登入失敗：請檢查 email／密碼 · Sign-in failed, check email/password';
        btn.disabled = false;
        btn.textContent = '登入 Sign in';
      }
    };
  });
}


/* ---------------- sharing UI ---------------- */

const SHARE_CSS = `
.ts-share-row{display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap}
.ts-share-btn{font:600 13px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;border:1px solid #CBD5E1;background:#fff;color:#0F3D4C;border-radius:999px;padding:5px 12px;cursor:pointer}
.ts-shared-chip{font:12px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#EEF2FF;color:#3730A3;border-radius:999px;padding:4px 10px}
#ts-viewonly{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(72px + env(safe-area-inset-bottom));z-index:9000;background:#3730A3;color:#fff;border-radius:999px;padding:6px 14px;font:13px -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.2);white-space:nowrap}
#ts-share-modal{position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:18px;font-family:-apple-system,BlinkMacSystemFont,'PingFang TC','Noto Sans TC','Segoe UI',Roboto,sans-serif}
#ts-share-modal .box{background:#fff;color:#111827;border-radius:16px;padding:20px;max-width:400px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.25);max-height:85vh;overflow:auto}
#ts-share-modal h2{margin:0 0 4px;font-size:18px}
#ts-share-modal p{margin:0 0 12px;font-size:13px;color:#4B5563;line-height:1.45}
#ts-share-modal ul{list-style:none;margin:0 0 14px;padding:0}
#ts-share-modal li{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #F1F5F9;font-size:14px}
#ts-share-modal li small{color:#64748B}
#ts-share-modal input,#ts-share-modal select{font-size:16px;padding:10px;border:1px solid #CBD5E1;border-radius:10px;box-sizing:border-box}
#ts-share-modal input{width:100%;margin-bottom:8px}
#ts-share-modal .row{display:flex;gap:8px}
#ts-share-modal .row select{flex:1}
#ts-share-modal button.primary{flex:1;font-size:15px;padding:10px;border:0;border-radius:10px;background:#0F3D4C;color:#fff;font-weight:600}
#ts-share-modal button.link{background:none;border:0;color:#B91C1C;font-size:13px;cursor:pointer}
#ts-share-modal .err{color:#B91C1C;font-size:13px;min-height:18px;margin:6px 0}
#ts-share-modal .close{margin-top:10px;width:100%;background:#F1F5F9;border:0;border-radius:10px;padding:10px;font-size:14px}
`;
function ensureShareCss() {
  if (document.getElementById('ts-share-css')) return;
  const st = document.createElement('style'); st.id = 'ts-share-css'; st.textContent = SHARE_CSS;
  document.head.appendChild(st);
}

const ROLE_LABEL = { owner: '擁有者 Owner', editor: '可編輯 Can edit', viewer: '只可睇 View only' };

function decorate() {
  if (typeof document === 'undefined' || !isSignedIn()) return;
  ensureShareCss();
  document.querySelectorAll('.trip-shelf-card[data-trip-id]').forEach((card) => {
    const id = card.getAttribute('data-trip-id');
    const role = roleOf(id);
    const key = role || 'none';
    if (card.getAttribute('data-ts-decorated') === key) return;
    card.querySelectorAll('.ts-share-row').forEach((n) => n.remove());
    card.setAttribute('data-ts-decorated', key);
    if (!role) return;
    const row = document.createElement('div');
    row.className = 'ts-share-row';
    if (role === 'owner') {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ts-share-btn'; b.textContent = '👥 分享 Share';
      b.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); openShareModal(id); });
      row.appendChild(b);
    } else {
      const c = document.createElement('span');
      c.className = 'ts-shared-chip';
      c.textContent = `👥 ${ownerEmails.get(id) || ''} 分享 · ${ROLE_LABEL[role]}`;
      row.appendChild(c);
    }
    card.appendChild(row);
  });
  // view-only banner inside a trip
  const m = /^#trip\/([^/?#]+)/.exec(location.hash || '');
  const tripId = m ? decodeURIComponent(m[1]) : '';
  let ban = document.getElementById('ts-viewonly');
  if (tripId && roleOf(tripId) === 'viewer') {
    if (!ban) {
      ban = document.createElement('div'); ban.id = 'ts-viewonly';
      ban.textContent = '👀 只可睇 View only · 改動唔會儲存 changes won\'t be saved';
      document.body.appendChild(ban);
    }
  } else if (ban) ban.remove();
}

function friendlyError(msg) {
  const m = String(msg || '');
  if (m.includes('invite limit')) return '今日邀請已達上限（每日 5 個）· Daily invite limit reached (5 per day)';
  if (m.includes('email rate limit')) return '而家寄太多電郵，請遲啲再試 · Too many emails right now, try again later';
  if (m.includes('already has an account')) return '呢個 email 已經有帳戶 · That email already has an account';
  if (m.includes('no account')) return '搵唔到呢個 email 嘅帳戶 · No account with that email yet';
  if (m.includes('that is you')) return '呢個係你自己 · That is you';
  if (m.includes('only the owner')) return '只有擁有者可以分享 · Only the owner can share';
  return '出錯，請再試 · Something went wrong, try again';
}

async function openShareModal(tripId) {
  ensureShareCss();
  document.getElementById('ts-share-modal')?.remove();
  const wrap = document.createElement('div');
  wrap.id = 'ts-share-modal';
  wrap.innerHTML = `<div class="box">
      <h2>👥 分享行程 Share trip</h2>
      <p>預設只有你睇到。輸入對方 email：有帳戶就即刻加入，未有帳戶就寄邀請。<br>Only you can see this trip. Add someone by email; if they don't have an account yet, they get an invite.</p>
      <ul class="people"><li><small>載入中… Loading…</small></li></ul>
      <form>
        <input type="email" name="email" placeholder="Email" required autocomplete="off">
        <div class="row">
          <select name="role"><option value="viewer">只可睇 View only</option><option value="editor">可編輯 Can edit</option></select>
          <button class="primary" type="submit">加入 Add</button>
        </div>
        <div class="err"></div>
      </form>
      <button class="close" type="button">完成 Done</button>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector('.close').onclick = close;
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  const list = wrap.querySelector('.people');
  const err = wrap.querySelector('.err');

  async function refresh() {
    const { data, error } = await client.rpc('ts_trip_people', { tid: tripId });
    if (error) { list.innerHTML = '<li><small>載入失敗 Could not load</small></li>'; return; }
    list.innerHTML = '';
    for (const p of data || []) {
      const li = document.createElement('li');
      const left = document.createElement('span');
      left.innerHTML = `${p.email.replace(/[<>&]/g, '')}<br><small>${ROLE_LABEL[p.role] || p.role}</small>`;
      li.appendChild(left);
      if (p.role !== 'owner') {
        const rm = document.createElement('button');
        rm.type = 'button'; rm.className = 'link'; rm.textContent = '移除 Remove';
        rm.onclick = async () => {
          if (!confirm(`移除 ${p.email}？ Remove access?`)) return;
          const { error: e2 } = await client.rpc('ts_unshare_trip', { tid: tripId, member: p.user_id });
          if (e2) err.textContent = friendlyError(e2.message); else refresh();
        };
        li.appendChild(rm);
      }
      list.appendChild(li);
    }
  }
  refresh();

  wrap.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    err.textContent = '';
    const f = e.target;
    const btn = f.querySelector('button.primary');
    btn.disabled = true;
    const email = f.email.value.trim();
    const role = f.role.value;
    const { error } = await client.rpc('ts_share_trip', { tid: tripId, invitee_email: email, member_role: role });
    if (error && String(error.message || '').includes('no account')) {
      // Not a user yet: offer to email them an invite (handled server-side by the share-invite function)
      if (!confirm(`${email} 未有帳戶。要寄邀請電郵俾佢嗎？佢設定密碼後就會見到呢個行程。\n${email} has no account yet. Send them an invite email? They'll see this trip after setting a password.`)) {
        btn.disabled = false; return;
      }
      err.style.color = '#4B5563'; err.textContent = '寄緊邀請… Sending invite…';
      let msg = '';
      try {
        const { data, error: fErr } = await client.functions.invoke('share-invite', { body: { tripId, email, role } });
        if (fErr) {
          try { msg = (await fErr.context.json()).error || fErr.message; } catch { msg = fErr.message || 'failed'; }
        } else if (!data || !data.ok) msg = (data && data.error) || 'failed';
      } catch (ex) { msg = String(ex && ex.message || ex); }
      btn.disabled = false;
      if (msg) { err.style.color = '#B91C1C'; err.textContent = friendlyError(msg); return; }
      err.style.color = '#065F46';
      err.textContent = `已寄邀請俾 ${email}（24 小時內有效，記得叫佢睇埋垃圾郵件）· Invite sent, valid 24 hours (ask them to check junk)`;
      f.email.value = '';
      refresh();
      return;
    }
    btn.disabled = false;
    if (error) { err.style.color = '#B91C1C'; err.textContent = friendlyError(error.message); return; }
    err.textContent = '';
    f.email.value = '';
    refresh();
  };
}


/* ---------------- set password (after invite / reset link) ---------------- */
function showSetPassword(type) {
  return new Promise((resolve) => {
    ensureCss();
    const wrap = document.createElement('div');
    wrap.id = 'ts-cloud-gate';
    const title = type === 'recovery' ? '重設密碼 · Reset password' : '歡迎！設定密碼 · Welcome! Set your password';
    wrap.innerHTML = `
      <form autocomplete="on">
        <h2>${title}</h2>
        <p>${(session && session.user && session.user.email) || ''}<br>最少 12 個字，要有大楷、細楷同數字。<br>At least 12 characters with upper case, lower case and a number.</p>
        <input type="email" name="username" autocomplete="username" value="${((session && session.user && session.user.email) || '').replace(/"/g, '')}" style="display:none">
        <input type="password" name="pw" autocomplete="new-password" placeholder="新密碼 New password" required>
        <input type="password" name="pw2" autocomplete="new-password" placeholder="再輸入 Confirm password" required>
        <div class="err"></div>
        <button type="submit">儲存密碼 Save password</button>
      </form>`;
    document.body.appendChild(wrap);
    const form = wrap.querySelector('form');
    const err = wrap.querySelector('.err');
    form.onsubmit = async (e) => {
      e.preventDefault();
      err.textContent = '';
      const pw = form.pw.value;
      if (pw !== form.pw2.value) { err.textContent = '兩次輸入唔一樣 · Passwords don\'t match'; return; }
      if (pw.length < 12 || !/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) {
        err.textContent = '密碼太弱 · Needs 12+ characters with upper, lower case and a number'; return;
      }
      const btn = form.querySelector('button');
      btn.disabled = true;
      const { error } = await client.auth.updateUser({ password: pw });
      btn.disabled = false;
      if (error) { err.textContent = '儲存失敗：' + (error.message || '') + ' · Could not save, try again'; return; }
      needsPassword = false;
      wrap.remove();
      resolve(true);
    };
  });
}
