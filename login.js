const AUTH_SESSION_KEY = 'sehatplus_akun_session_v1';
const CLINIC_PROFILE_CACHE_KEY = 'sehatplus_klinik_profile_v1';
const LOCK_STORAGE_KEY = 'sehatplus_daftar_locked_v1';
const LOCK_POLL_INTERVAL_MS = 5000;

let authPhotoBase64 = '';
let clinicLogoBase64 = '';
let __refreshLoaderDismissed = false;
let __refreshLoaderMinTimer = null;
let __isDaftarLocked = false;
let __lockTimerId = null;

function readCachedLock_() {
  try {
    return localStorage.getItem(LOCK_STORAGE_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function writeCachedLock_(locked) {
  try {
    localStorage.setItem(LOCK_STORAGE_KEY, locked ? '1' : '0');
  } catch (_) {}
}

function applyDaftarLockState_(isLocked, persist = true) {
  __isDaftarLocked = Boolean(isLocked);
  if (persist) writeCachedLock_(__isDaftarLocked);

  const ctaWrap = document.getElementById('auth-register-cta');
  const btnLoginDaftar = document.getElementById('btn-daftar-sekarang');
  const btnSubmitReg = document.getElementById('btn-submit-register');

  if (ctaWrap) {
    ctaWrap.classList.toggle('hidden', __isDaftarLocked);
    ctaWrap.style.display = __isDaftarLocked ? 'none' : '';
  }

  if (btnLoginDaftar) {
    btnLoginDaftar.classList.toggle('hidden', __isDaftarLocked);
    btnLoginDaftar.disabled = __isDaftarLocked;
    btnLoginDaftar.setAttribute('aria-hidden', String(__isDaftarLocked));
  }

  if (btnSubmitReg) {
    btnSubmitReg.classList.toggle('hidden', __isDaftarLocked);
    btnSubmitReg.disabled = __isDaftarLocked;
  }

  const regForm = document.getElementById('form-auth-register');
  if (__isDaftarLocked && regForm && !regForm.classList.contains('hidden')) {
    switchAuthMode('login');
  }
}

function resolveGasUrl_() {
  if (typeof APPS_SCRIPT_URL === 'string' && APPS_SCRIPT_URL.trim()) return APPS_SCRIPT_URL.trim();
  if (typeof GAS_URL === 'string' && GAS_URL.trim()) return GAS_URL.trim();
  if (typeof API_URL === 'string' && API_URL.trim()) return API_URL.trim();
  if (typeof SCRIPT_URL === 'string' && SCRIPT_URL.trim()) return SCRIPT_URL.trim();
  if (typeof WEB_APP_URL === 'string' && WEB_APP_URL.trim()) return WEB_APP_URL.trim();
  if (typeof window.APPS_SCRIPT_URL === 'string' && window.APPS_SCRIPT_URL.trim()) return window.APPS_SCRIPT_URL.trim();
  if (typeof window.GAS_URL === 'string' && window.GAS_URL.trim()) return window.GAS_URL.trim();
  if (typeof window.API_URL === 'string' && window.API_URL.trim()) return window.API_URL.trim();
  return '';
}

async function syncDaftarLockRealtime_() {
  const baseUrl = resolveGasUrl_();
  if (!baseUrl) return;

  try {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const url = `${baseUrl}${sep}sheet=akses&action=getAksesDaftar&_t=${Date.now()}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return;

    const data = await res.json();
    if (data && data.success) {
      applyDaftarLockState_(Boolean(data.locked), true);
    }
  } catch (err) {
    console.warn('[Lock] Gagal sinkronisasi sheet Akses:', err);
  }
}

function startDaftarLockPolling_() {
  // Terapkan cache segera tanpa menimpa cache sebelum fetch selesai
  applyDaftarLockState_(readCachedLock_(), false);
  if (__lockTimerId) return;
  syncDaftarLockRealtime_();
  __lockTimerId = window.setInterval(syncDaftarLockRealtime_, LOCK_POLL_INTERVAL_MS);
}

function notifyBerandaRendered() {
  window.__BERANDA_RENDER_DONE__ = true;
  document.dispatchEvent(new CustomEvent('sehatplus:beranda-rendered'));
}

function isBerandaDomReady() {
  const host =
    document.getElementById('beranda-content') ||
    document.getElementById('view-beranda') ||
    document.getElementById('main-scroll-area');
  if (!host) return false;

  const text = (host.innerText || '').trim();
  const hasSkeleton = !!host.querySelector('.skeleton, .animate-pulse, [data-loading="true"]');
  const hasMeaningfulContent = text.length > 40 && !/memuat data|loading\.\.\./i.test(text);
  return !hasSkeleton && hasMeaningfulContent;
}

async function runBerandaDataLoaders_() {
  const candidateFns = [
    'syncBerandaRealtimeFromSheet',
    'loadBerandaData',
    'fetchBerandaData',
    'initBeranda',
    'loadPatients',
    'loadBerobat',
    'loadRekamMedis',
    'renderBeranda',
    'refreshDashboard'
  ];

  const tasks = [];
  for (const fnName of candidateFns) {
    const fn = window[fnName];
    if (typeof fn === 'function') {
      try {
        const res = fn();
        if (res && typeof res.then === 'function') {
          tasks.push(res.catch(() => null));
        }
      } catch (_) {}
    }
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}

function waitForBerandaRendered(maxWaitMs = 9000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      clearTimeout(hardTimeout);
      document.removeEventListener('sehatplus:beranda-rendered', onCustomDone);
      resolve();
    };

    const onCustomDone = () => {
      requestAnimationFrame(() => requestAnimationFrame(done));
    };

    document.addEventListener('sehatplus:beranda-rendered', onCustomDone, { once: true });

    const pollTimer = setInterval(() => {
      if (window.__BERANDA_RENDER_DONE__ || isBerandaDomReady()) {
        requestAnimationFrame(() => requestAnimationFrame(done));
      }
    }, 120);

    const hardTimeout = setTimeout(done, maxWaitMs);
  });
}

function readAuthSession() {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY) || sessionStorage.getItem(AUTH_SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && parsed.user ? parsed : null;
  } catch (_) {
    return null;
  }
}

function saveAuthSession(sessionData, remember = true) {
  const serialized = JSON.stringify(sessionData);
  try {
    if (remember) {
      localStorage.setItem(AUTH_SESSION_KEY, serialized);
      sessionStorage.removeItem(AUTH_SESSION_KEY);
    } else {
      sessionStorage.setItem(AUTH_SESSION_KEY, serialized);
      localStorage.removeItem(AUTH_SESSION_KEY);
    }
  } catch (_) {
    const compactData = {
      token: sessionData.token,
      user: { ...sessionData.user, foto: '' }
    };
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(compactData));
  }
  document.documentElement.setAttribute('data-auth-ok', '1');
}

function readClinicProfileCache_() {
  try {
    const raw = localStorage.getItem(CLINIC_PROFILE_CACHE_KEY) || sessionStorage.getItem(CLINIC_PROFILE_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function saveClinicProfileCache_(klinikData) {
  try {
    localStorage.setItem(CLINIC_PROFILE_CACHE_KEY, JSON.stringify(klinikData));
  } catch (_) {
    try {
      const compact = { ...klinikData, logo: '' };
      localStorage.setItem(CLINIC_PROFILE_CACHE_KEY, JSON.stringify(compact));
    } catch (_) {}
  }
}

function applyClinicProfileToUi_(klinik) {
  let profile = klinik;
  if (!profile) {
    try {
      const cached = localStorage.getItem('sehatplus_klinik_profile_v1');
      if (cached) profile = JSON.parse(cached);
    } catch (_) {}
  }
  if (!profile || typeof profile !== 'object') return;
  
  const namaKlinik = String(profile.namaKlinik || profile.nama || '').trim();
  const alamat = String(profile.alamatKlinik || profile.alamat || '').trim();
  const noHpKlinik = String(
    profile.noHpKlinik || profile.noHp || profile.telepon || profile.hp || ''
  ).trim();
  const namaPemilik = String(
    profile.namaPemilik || profile.pemilik || profile.dokter || ''
  ).trim();
  const logo = String(profile.logo || '').trim();
  
  if (namaKlinik) {
    document.querySelectorAll('[data-clinic-name]').forEach((el) => {
      el.textContent = namaKlinik;
    });
  }
  
  if (alamat) {
    document.querySelectorAll('[data-clinic-address]').forEach((el) => {
      el.textContent = alamat;
    });
  }
  
  if (noHpKlinik) {
    document.querySelectorAll('[data-clinic-phone]').forEach((el) => {
      el.textContent = noHpKlinik;
    });
    document.querySelectorAll('[data-clinic-phone-label]').forEach((el) => {
      el.textContent = `HP: ${noHpKlinik}`;
    });
  }
  
  if (namaPemilik) {
    document.querySelectorAll('[data-clinic-owner]').forEach((el) => {
      el.textContent = namaPemilik;
    });
    document.querySelectorAll('[data-clinic-owner-label]').forEach((el) => {
      el.textContent = `Terapis: ${namaPemilik}`;
    });
  }
  
  if (logo) {
    document.querySelectorAll('[data-clinic-logo]').forEach((img) => {
      img.onerror = () => {
        img.classList.add('hidden');
        const cardFallback = document.getElementById('card-clinic-logo-fallback');
        if (cardFallback) cardFallback.classList.remove('hidden');
      };
      img.src = logo;
      img.classList.remove('hidden');
    });
    
    const receiptFallback = document.getElementById('receipt-clinic-logo-fallback');
    if (receiptFallback) receiptFallback.classList.add('hidden');
    
    const cardFallback = document.getElementById('card-clinic-logo-fallback');
    if (cardFallback) cardFallback.classList.add('hidden');
  }
}

function handleClinicLogoUpload(inputEl) {
  const file = inputEl?.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const maxSize = 200;
      const scale = Math.min(maxSize / img.width, maxSize / img.height, 1);
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      clinicLogoBase64 = canvas.toDataURL('image/jpeg', 0.7);
      const preview = document.getElementById('clinic-logo-preview');
      const placeholder = document.getElementById('clinic-logo-placeholder');
      if (preview) {
        preview.src = clinicLogoBase64;
        preview.classList.remove('hidden');
      }
      placeholder?.classList.add('hidden');
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

function openClinicOnboardingScreen(user) {
  const screen = document.getElementById('clinic-onboarding-screen');
  const authScreen = document.getElementById('auth-screen');
  const shell = document.getElementById('app-shell');

  authScreen?.classList.add('hidden');
  shell?.classList.add('auth-locked');
  screen?.classList.remove('hidden');
  hideRefreshLoader(0);

  const badgeEl = document.getElementById('clinic-onboard-username-badge');
  const pemilikInput = document.getElementById('clinic-reg-pemilik');
  const hpInput = document.getElementById('clinic-reg-hp');

  if (badgeEl) badgeEl.textContent = user?.username ? `@${user.username}` : '@baru';
  if (pemilikInput && !pemilikInput.value && user?.nama) {
    pemilikInput.value = user.nama;
  }
  if (hpInput && !hpInput.value && (user?.noHp || user?.no_hp)) {
    hpInput.value = typeof normalizePhoneKeepZero_ === 'function'
      ? normalizePhoneKeepZero_(user.noHp || user.no_hp)
      : String(user.noHp || user.no_hp);
  }
}

function closeClinicOnboardingScreen() {
  document.getElementById('clinic-onboarding-screen')?.classList.add('hidden');
  document.getElementById('app-shell')?.classList.remove('auth-locked');
}

async function ensureUserClinicRegistered_(user, forceNewUser = false) {
  if (!user?.username) return false;

  const cached = readClinicProfileCache_();
  if (!forceNewUser && cached && String(cached.username || '').toLowerCase() === user.username.toLowerCase()) {
    applyClinicProfileToUi_(cached);
    closeClinicOnboardingScreen();
    return true;
  }

  try {
    const url = `${APPS_SCRIPT_URL}${APPS_SCRIPT_URL.includes('?') ? '&' : '?'}route=admin&sheet=Klinik&action=getKlinik&username=${encodeURIComponent(user.username)}&_t=${Date.now()}`;
    const res = await fetch(url);
    const data = await res.json();

    if (data?.success && data.hasKlinik && data.klinik) {
      saveClinicProfileCache_(data.klinik);
      applyClinicProfileToUi_(data.klinik);
      closeClinicOnboardingScreen();
      return true;
    }
  } catch (err) {
    console.warn('Gagal memeriksa profil Klinik:', err);
    if (!forceNewUser && cached) {
      applyClinicProfileToUi_(cached);
      return true;
    }
  }

  openClinicOnboardingScreen(user);
  return false;
}

async function enterBerandaWithLoader_(user) {
  closeClinicOnboardingScreen();
  __refreshLoaderDismissed = false;
  window.__BERANDA_RENDER_DONE__ = false;

  showRefreshLoader(user?.nama || '');
  applyAuthenticatedUser(user);

  const minDisplayPromise = new Promise((resolve) => {
    __refreshLoaderMinTimer = setTimeout(resolve, 450);
  });

  await runBerandaDataLoaders_();
  await Promise.all([minDisplayPromise, waitForBerandaRendered(9000)]);
  hideRefreshLoader(150);
}

async function submitClinicOnboarding(event) {
  event.preventDefault();
  const btn = document.getElementById('btn-submit-clinic-onboarding');
  const orig = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Menyimpan Profil Klinik...</span>';
  }

  try {
    const session = readAuthSession();
    const username = session?.user?.username || '';
    if (!username) throw new Error('Sesi akun tidak ditemukan, silakan login ulang');

    const rawHp = document.getElementById('clinic-reg-hp')?.value || '';
    const cleanHp = typeof normalizePhoneKeepZero_ === 'function'
      ? normalizePhoneKeepZero_(rawHp)
      : rawHp.trim();

    const payload = {
      route: 'admin',
      sheet: 'Klinik',
      action: 'registerKlinik',
      username,
      namaKlinik: document.getElementById('clinic-reg-nama')?.value.trim() || '',
      alamatKlinik: document.getElementById('clinic-reg-alamat')?.value.trim() || '',
      noHpKlinik: cleanHp,
      namaPemilik: document.getElementById('clinic-reg-pemilik')?.value.trim() || '',
      logo: clinicLogoBase64
    };

    const res = await fetch(APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!data?.success) throw new Error(data?.message || 'Gagal menyimpan data klinik');

    const savedKlinik = data.klinik || payload;
    saveClinicProfileCache_(savedKlinik);
    applyClinicProfileToUi_(savedKlinik);

    clinicLogoBase64 = '';
    document.getElementById('form-clinic-onboarding')?.reset();
    document.getElementById('clinic-logo-preview')?.classList.add('hidden');
    document.getElementById('clinic-logo-placeholder')?.classList.remove('hidden');

    await enterBerandaWithLoader_(session.user);

    if (typeof showToast === 'function') {
      showToast('Klinik berhasil didaftarkan ✓', { type: 'success', title: 'Selamat Datang' });
    }
  } catch (err) {
    if (typeof showToast === 'function') {
      showToast(err.message || 'Gagal mendaftarkan klinik', { type: 'warning', title: 'Pendaftaran Klinik' });
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  }
}

function showRefreshLoader(userName = '') {
  const loader = document.getElementById('app-refresh-loader');
  const userEl = document.getElementById('refresh-loader-user');
  document.documentElement.removeAttribute('data-app-ready');
  if (!loader) return;
  if (userEl && userName) {
    userEl.textContent = `Selamat datang kembali, ${userName}`;
  }
  loader.classList.remove('hidden', 'dc-loader-exit');
}

function hideRefreshLoader(delayMs = 180) {
  if (__refreshLoaderDismissed) return;
  const loader = document.getElementById('app-refresh-loader');
  if (!loader) return;

  __refreshLoaderDismissed = true;
  clearTimeout(__refreshLoaderMinTimer);

  setTimeout(() => {
    loader.classList.add('dc-loader-exit');
    setTimeout(() => {
      document.documentElement.setAttribute('data-app-ready', '1');
      loader.classList.add('hidden');
      loader.classList.remove('dc-loader-exit');
    }, 360);
  }, delayMs);
}

function togglePasswordVisibility(inputId, btnEl) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const isPwd = input.type === 'password';
  input.type = isPwd ? 'text' : 'password';
  const icon = btnEl?.querySelector('i');
  if (icon) icon.className = isPwd ? 'fa-regular fa-eye-slash' : 'fa-regular fa-eye';
}

function switchAuthMode(mode) {
  const locked = __isDaftarLocked || readCachedLock_();
  const isRegister = mode === 'register' && !locked;

  const titleEl = document.getElementById('auth-title');
  const subEl = document.getElementById('auth-subtitle');
  const heroLogin = document.getElementById('auth-hero-login');
  const heroReg = document.getElementById('auth-hero-register');
  const loginForm = document.getElementById('form-auth-login');
  const regForm = document.getElementById('form-auth-register');

  heroLogin?.classList.toggle('hidden', isRegister);
  heroReg?.classList.toggle('hidden', !isRegister);

  loginForm?.classList.toggle('hidden', isRegister);
  regForm?.classList.toggle('hidden', !isRegister);

  if (titleEl) {
    titleEl.textContent = isRegister ? 'Daftar Akun' : 'Selamat Datang';
  }
  if (subEl) {
    subEl.textContent = isRegister
      ? 'Buat akun baru untuk menikmati layanan kami'
      : 'Masuk ke akun Anda untuk melanjutkan layanan kami';
  }

  // Jaga agar tombol Daftar Sekarang tetap sinkron dengan status kunci
  applyDaftarLockState_(locked, false);

  const activeForm = isRegister ? regForm : loginForm;
  if (activeForm) {
    activeForm.classList.remove('dc-card-rise');
    void activeForm.offsetWidth;
    activeForm.classList.add('dc-card-rise');
  }
}

function handleAuthPhotoUpload(inputEl) {
  const file = inputEl?.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const maxSize = 240;
      const scale = Math.min(maxSize / img.width, maxSize / img.height, 1);
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      authPhotoBase64 = canvas.toDataURL('image/jpeg', 0.72);
      const preview = document.getElementById('reg-foto-preview');
      const placeholder = document.getElementById('reg-foto-placeholder');
      if (preview) {
        preview.src = authPhotoBase64;
        preview.classList.remove('hidden');
      }
      placeholder?.classList.add('hidden');
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

function applyAuthenticatedUser(user) {
  const shell = document.getElementById('app-shell');
  const authScreen = document.getElementById('auth-screen');
  document.documentElement.setAttribute('data-auth-ok', '1');
  shell?.classList.remove('auth-locked');
  authScreen?.classList.add('hidden');

  if (user) {
    const nameEl = document.getElementById('header-user-name');
    const accNama = document.getElementById('acc-nama');
    const accEmail = document.getElementById('acc-email');
    const avatarImg = document.querySelector('#btn-profile img');

    if (nameEl && user.nama) nameEl.textContent = user.nama;
    if (accNama && user.nama) accNama.value = user.nama;
    if (accEmail && user.email) accEmail.value = user.email;
    if (avatarImg && user.foto) avatarImg.src = user.foto;

    if (typeof renderAccountSettingsForm_ === 'function') {
      renderAccountSettingsForm_(user);
    }
  }

  const cachedKlinik = readClinicProfileCache_();
  if (cachedKlinik) {
    applyClinicProfileToUi_(cachedKlinik);
  }

  if (typeof syncPaymentHistoryFromSheet === 'function' && !window.__RIWAYAT_BOOT_SYNCED__) {
    window.__RIWAYAT_BOOT_SYNCED__ = true;
    syncPaymentHistoryFromSheet(false);
  }

  if (typeof syncAccountSettingsFromSheet === 'function' && !window.__ACCOUNT_BOOT_SYNCED__) {
    window.__ACCOUNT_BOOT_SYNCED__ = true;
    syncAccountSettingsFromSheet(false);
  }
}

function lockAuthScreen() {
  const shell = document.getElementById('app-shell');
  const authScreen = document.getElementById('auth-screen');
  document.documentElement.removeAttribute('data-auth-ok');
  document.documentElement.setAttribute('data-app-ready', '1');
  shell?.classList.add('auth-locked');
  authScreen?.classList.remove('hidden');
  document.getElementById('clinic-onboarding-screen')?.classList.add('hidden');
  applyDaftarLockState_(readCachedLock_(), false);
  switchAuthMode('login');
}

function logoutAkunSession() {
  localStorage.removeItem(AUTH_SESSION_KEY);
  sessionStorage.removeItem(AUTH_SESSION_KEY);
  localStorage.removeItem(CLINIC_PROFILE_CACHE_KEY);
  sessionStorage.removeItem(CLINIC_PROFILE_CACHE_KEY);
  window.__RIWAYAT_BOOT_SYNCED__ = false;
  window.__ACCOUNT_BOOT_SYNCED__ = false;
  if (typeof accountDraftPhotoBase64 !== 'undefined') accountDraftPhotoBase64 = '';
  authPhotoBase64 = '';
  clinicLogoBase64 = '';
  if (typeof closeLogoutConfirmModal === 'function') closeLogoutConfirmModal();
  lockAuthScreen();
  showToast('Anda telah keluar dari sesi akun', { type: 'info', title: 'Log Out' });
}

async function submitLoginAkun(event) {
  event.preventDefault();
  const btn = document.getElementById('btn-submit-login');
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Memeriksa...</span>';

  try {
    const payload = {
      route: 'admin',
      sheet: 'Akun',
      action: 'loginAkun',
      identifier: document.getElementById('login-identifier').value.trim(),
      password: document.getElementById('login-password').value
    };

    const res = await fetch(APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Login gagal');

    const rememberMe = document.getElementById('login-remember')?.checked ?? true;
    saveAuthSession({ token: data.token, user: data.user }, rememberMe);

    if (data.klinik) {
      saveClinicProfileCache_(data.klinik);
      applyClinicProfileToUi_(data.klinik);
    }

    const hasClinic = data.klinik
      ? true
      : await ensureUserClinicRegistered_(data.user, false);

    if (!hasClinic) {
      showToast('Lengkapi profil klinik Anda terlebih dahulu', { type: 'info', title: 'Setup Klinik' });
      return;
    }

    await enterBerandaWithLoader_(data.user);
    showToast(`Selamat datang, ${data.user?.nama || 'Admin'} ✓`, { type: 'success', title: 'Login Berhasil' });
  } catch (err) {
    showToast(err.message || 'Gagal login', { type: 'warning', title: 'Login Gagal' });
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

async function submitRegisterAkun(event) {
  event.preventDefault();
  if (__isDaftarLocked || readCachedLock_()) {
    switchAuthMode('login');
    showToast('Pendaftaran akun sedang ditutup sementara', { type: 'warning', title: 'Pendaftaran Dikunci' });
    return;
  }

  const btn = document.getElementById('btn-submit-register');
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Mendaftarkan...</span>';

  try {
    const rawHp = document.getElementById('reg-akun-hp').value.trim();
    const cleanHp = typeof normalizePhoneKeepZero_ === 'function'
      ? normalizePhoneKeepZero_(rawHp)
      : rawHp;

    const payload = {
      route: 'admin',
      sheet: 'Akun',
      action: 'registerAkun',
      mode: 'register',
      username: document.getElementById('reg-akun-username').value.trim(),
      email: document.getElementById('reg-akun-email').value.trim(),
      nama: document.getElementById('reg-akun-nama').value.trim(),
      noHp: cleanHp,
      foto: authPhotoBase64,
      password: document.getElementById('reg-akun-password').value
    };

    const res = await fetch(APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Registrasi gagal');

    saveAuthSession({ token: data.token, user: data.user }, true);
    localStorage.removeItem(CLINIC_PROFILE_CACHE_KEY);
    sessionStorage.removeItem(CLINIC_PROFILE_CACHE_KEY);
    document.getElementById('form-auth-register').reset();
    authPhotoBase64 = '';
    document.getElementById('reg-foto-preview')?.classList.add('hidden');
    document.getElementById('reg-foto-placeholder')?.classList.remove('hidden');

    openClinicOnboardingScreen(data.user);
    showToast('Akun berhasil dibuat, silakan lengkapi profil klinik', { type: 'success', title: 'Registrasi Sukses' });
  } catch (err) {
    showToast(err.message || 'Gagal mendaftar', { type: 'warning', title: 'Registrasi Gagal' });
  } finally {
    btn.disabled = false;
    btn.innerHTML = orig;
  }
}

// Mulai polling Lock Akses Daftar Sekarang + cek ulang saat tab aktif kembali
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startDaftarLockPolling_, { once: true });
} else {
  startDaftarLockPolling_();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    syncDaftarLockRealtime_();
  }
});

// Cek sesi saat halaman dimuat / di-refresh: tahan loader sampai data beranda ter-render
(() => {
  const session = window.__SEHATPLUS_BOOT_SESSION__ || readAuthSession();
  if (!session || !session.user) {
    lockAuthScreen();
    return;
  }

  __refreshLoaderDismissed = false;
  window.__BERANDA_RENDER_DONE__ = false;

  showRefreshLoader(session.user.nama || '');
  applyAuthenticatedUser(session.user);

  const minDisplayPromise = new Promise((resolve) => {
    __refreshLoaderMinTimer = setTimeout(resolve, 450);
  });

  const startGate = async () => {
    const hasClinic = await ensureUserClinicRegistered_(session.user, false);
    if (!hasClinic) return;

    await runBerandaDataLoaders_();
    await Promise.all([minDisplayPromise, waitForBerandaRendered(9000)]);
    hideRefreshLoader(150);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startGate, { once: true });
  } else {
    startGate();
  }
})();
