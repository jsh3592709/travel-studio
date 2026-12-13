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

function lib() {
  return typeof window !== 'undefined' && window.supabase && window.supabase.createClient ? window.supabase : null;
}

export async function initCloud() {
  const sb = lib();
  if (!sb || !CLOUD_CONFIG.url || !CLOUD_CONFIG.key) return null;
  try {
    client = sb.createClient(CLOUD_CONFIG.url, CLOUD_CONFIG.key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'travel-studio-cloud-auth' }
    });
    const { data } = await client.auth.getSession();
    session = data && data.session ? data.session : null;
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
  const snapshot = JSON.parse(JSON.stringify(trip));
  const localTs = ts(snapshot.updatedAt);
  try {
    const { data: rows } = await client.from(CLOUD_CONFIG.table).select('updated_at').eq('id', snapshot.id);
    const remoteTs = rows && rows[0] ? ts(rows[0].updated_at) : 0;
    if (remoteTs > localTs) {
      showUpdateBanner();
      return; // someone else saved a newer version; don't overwrite it
    }
    await client.from(CLOUD_CONFIG.table).upsert({
      id: snapshot.id,
      data: snapshot,
      updated_at: snapshot.updatedAt || new Date().toISOString()
    });
    setStatus('synced');
  } catch {
    setStatus('offline');
  }
}

export function queuePush(trip) {
  if (suppress > 0 || !isSignedIn() || !trip || !trip.id || SKIP_IDS.has(trip.id)) return;
  const id = String(trip.id);
  clearTimeout(timers.get(id));
  setStatus('saving');
  timers.set(id, setTimeout(() => { timers.delete(id); pushNow(trip); }, 1500));
}

export async function deleteRemote(id) {
  if (suppress > 0 || !isSignedIn() || !id || SKIP_IDS.has(id)) return;
  try {
    await client.from(CLOUD_CONFIG.table).delete().eq('id', String(id));
  } catch {}
}

export async function withoutEcho(fn) {
  suppress += 1;
  try { return await fn(); } finally { suppress -= 1; }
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
  const known = new Set((await helpers.getKnown()) || []);
  const remoteIds = new Set(remote.map((r) => r.id));
  const out = [];
  const byId = new Map(localTrips.map((t) => [t.id, t]));

  await withoutEcho(async () => {
    for (const r of remote) {
      const local = byId.get(r.id);
      if (!local || ts(r.data.updatedAt || r.updated_at) > ts(local.updatedAt)) {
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
    if (!confirm('登出？此裝置上的行程會保留。\nSign out? Trips stay on this device.')) return;
    await signOut();
    location.reload();
  };
  pill.appendChild(a);
}

if (typeof window !== 'undefined') {
  // The app switches views with history.pushState (no hashchange event), so re-check periodically
  window.addEventListener('hashchange', renderPill);
  window.addEventListener('popstate', renderPill);
  setInterval(renderPill, 800);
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
        <button type="button" class="skip">暫時唔登入 Not now</button>
      </form>`;
    document.body.appendChild(wrap);
    const form = wrap.querySelector('form');
    const err = wrap.querySelector('.err');
    wrap.querySelector('.skip').onclick = () => {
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
