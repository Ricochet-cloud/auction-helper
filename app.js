import { firebaseConfig, workerUrl } from './firebase-config.js';

/* =========================================================
 * 기본값 / 상수  (금액 단위: 만원)
 * ======================================================= */
const DEFAULT_SETTINGS = {
  budget: 30000,          // 총 투자 가능 금액
  regions: '',            // 선호 지역 (쉼표 구분, 주소에 포함되면 가산점)
  targetYield: 15,        // 목표 수익률 %
  acqTaxRate: 1.1,        // 취득세 등 세율 % (물건·주택 수에 따라 직접 조정)
  legalFee: 100,          // 법무비 등 고정비
  evictionCost: 300,      // 명도비 기본값
  repairCost: 500,        // 수리비 기본값
  riskPenalty: 15,        // 권리 위험 항목 1개당 감점
  bidTime: '10:00',       // 캘린더에 넣을 기본 입찰 시간
  w: { discount: 40, budget: 20, region: 15, yield: 15, fails: 10 },
};

const STATUSES = [
  ['review', '검토 중'],
  ['visit', '임장 완료'],
  ['bid', '입찰 예정'],
  ['won', '낙찰'],
  ['lost', '패찰'],
  ['drop', '제외'],
];
const ACTIVE = ['review', 'visit', 'bid'];
const TYPES = ['아파트', '빌라', '기타'];

const RISKS = [
  ['seniorTenant', '선순위 임차인 (대항력 있음)'],
  ['lien', '유치권 신고'],
  ['surface', '법정지상권 성립 여지'],
  ['separate', '토지·건물 별도 매각'],
  ['share', '지분 매각'],
  ['unpaidFees', '관리비 체납 많음'],
];

/* =========================================================
 * 아이콘 (선 아이콘 한 세트로 통일)
 * ======================================================= */
const IC = {
  camera: '<svg class="ic" viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
  image: '<svg class="ic" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>',
  plus: '<svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  ext: '<svg class="ic" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  cal: '<svg class="ic" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  download: '<svg class="ic" viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  star: '<svg class="ic star" viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8z"/></svg>',
};

/* =========================================================
 * 상태 & 유틸
 * ======================================================= */
const state = {
  props: [],
  settings: mergeSettings({}),
  user: null,
  mode: 'local',
  ready: false,
  dirty: false,
  error: '',
  listMode: 'board',
  typeFilter: '',
  calMonth: '',
  onbid: { sido: '서울특별시', sgg: '', pvct: 'N', residentialOnly: true, page: 1, items: [], total: 0, loading: false, error: '', searched: false },
};
let store;

function mergeSettings(s) {
  return {
    ...DEFAULT_SETTINGS, ...s,
    w: { ...DEFAULT_SETTINGS.w, ...(s?.w || {}) },
    profile: { name: '', avatar: 'house', photo: '', ...(s?.profile || {}) },
  };
}

/* ---------- 프로필 ---------- */
const AVATARS = [
  ['house', '집'], ['gavel', '망치'], ['key', '열쇠'], ['search', '돋보기'], ['building', '빌딩'],
  ['coins', '동전'], ['cat', '고양이'], ['plant', '화분'], ['pin', '지도'], ['moon', '밤'],
];
const avatarSrc = (pf) => (pf?.photo ? pf.photo : `icons/avatars/${AVATARS.some(([k]) => k === pf?.avatar) ? pf.avatar : 'house'}.svg`);
function renderProfileChrome() {
  const pf = state.settings.profile;
  document.querySelectorAll('[data-profile]').forEach((el) => {
    const show = !(state.mode === 'firebase' && !state.user);
    el.hidden = !show;
    if (!show) return;
    const img = el.querySelector('img');
    if (img && img.getAttribute('src') !== avatarSrc(pf)) img.src = avatarSrc(pf);
    const nm = el.querySelector('.pf-name');
    if (nm) nm.textContent = pf.name || '프로필 설정';
    el.title = pf.name ? `${pf.name} · 설정` : '프로필 설정';
  });
}
// 가운데를 정사각형으로 잘라 256px JPEG로
async function avatarFromFile(file) {
  const img = await loadImage(file);
  const side = Math.min(img.width, img.height);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
  img.close?.();
  return c.toDataURL('image/jpeg', 0.82);
}
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
const statusLabel = (k) => (STATUSES.find(([x]) => x === k) || [, k])[1];

function won(v) {
  if (v == null || !Number.isFinite(v)) return '-';
  v = Math.round(v);
  const neg = v < 0; v = Math.abs(v);
  const eok = Math.floor(v / 10000), man = v % 10000;
  const s = eok ? `${eok}억${man ? ' ' + man.toLocaleString() + '만' : ''}` : `${man.toLocaleString()}만`;
  return (neg ? '-' : '') + s + '원';
}
const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '-' : v.toFixed(d) + '%');

function dday(d) {
  if (!d) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const x = new Date(d + 'T00:00:00');
  if (isNaN(x)) return null;
  return Math.round((x - t) / 86400000);
}
const ddayLabel = (n) => (n == null ? '' : n === 0 ? 'D-DAY' : n > 0 ? `D-${n}` : `D+${-n}`);

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 1600);
}
function region(p) {
  if (p.sigungu) return `${p.sido || ''} ${p.sigungu}`.trim();
  return (p.address || '').split(' ').slice(0, 2).join(' ');
}

/* =========================================================
 * 계산 & 추천 점수
 * ======================================================= */
function calc(p, s = state.settings) {
  const bid = num(p.plannedBid) || num(p.minPrice);
  const market = num(p.marketPrice);
  const repair = p.repairCost === '' || p.repairCost == null ? num(s.repairCost) : num(p.repairCost);
  const fixed = num(s.legalFee) + num(s.evictionCost) + repair;
  const tax = num(s.acqTaxRate) / 100;
  const costs = bid * tax + fixed;
  const total = bid + costs;
  const profit = market ? market - total : null;
  const yld = market && total ? (profit / total) * 100 : null;
  const t = num(s.targetYield) / 100;
  // 목표 수익률을 지키는 최대 입찰가: market = (bid*(1+tax) + fixed) * (1+t)
  const maxBid = market ? Math.max(0, (market / (1 + t) - fixed) / (1 + tax)) : null;
  const discount = market ? ((market - num(p.minPrice)) / market) * 100 : null;
  const deposit = num(p.minPrice) * 0.1;
  return { bid, market, repair, costs, total, profit, yld, maxBid, discount, deposit };
}

function score(p, s = state.settings) {
  const c = calc(p, s);
  const w = s.w;
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const notes = [];
  const parts = {};

  parts.discount = c.market ? clamp(c.discount / 30) * w.discount : 0; // 시세 대비 30% 이상 싸면 만점
  if (!c.market) notes.push('시세 미입력');

  const excluded = num(s.budget) > 0 && c.total > num(s.budget);
  parts.budget = excluded ? 0 : w.budget;
  if (excluded) notes.push('예산 초과');

  const regions = String(s.regions || '').split(',').map((x) => x.trim()).filter(Boolean);
  parts.region = !regions.length || regions.some((r) => (p.address || '').includes(r)) ? w.region : 0;

  parts.yield = c.yld != null ? clamp(c.yld / (num(s.targetYield) || 1)) * w.yield : 0;
  parts.fails = clamp(num(p.failCount) / 3) * w.fails;

  const risks = RISKS.filter(([k]) => p.risks?.[k]);
  parts.risk = -risks.length * num(s.riskPenalty);
  if (risks.length) notes.push(`권리 주의 ${risks.length}`);

  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { score: Math.max(0, Math.round(total)), excluded, notes, risks, parts, c };
}

/* =========================================================
 * 저장소: 로컬(localStorage) / Firebase
 * ======================================================= */
function localStore() {
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { throw new Error('브라우저 저장 공간이 부족해요 (로컬 모드)'); }
  };
  const uid = () => 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return {
    async start(onChange) {
      state.props = load('auction.props', []);
      state.settings = mergeSettings(load('auction.settings', {}));
      onChange();
    },
    async saveProp(p) {
      if (!p.id) p.id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const i = state.props.findIndex((x) => x.id === p.id);
      if (i >= 0) state.props[i] = p; else state.props.push(p);
      save('auction.props', state.props);
      return p.id;
    },
    async deleteProp(id) {
      state.props = state.props.filter((x) => x.id !== id);
      save('auction.props', state.props);
    },
    async saveSettings(s) {
      state.settings = mergeSettings(s);
      save('auction.settings', state.settings);
    },
    // 임장 기록
    async listVisits(propId) { return load('auction.visits', []).filter((v) => v.propId === propId); },
    async saveVisit(v) {
      const all = load('auction.visits', []);
      if (!v.id) v.id = uid();
      const i = all.findIndex((x) => x.id === v.id);
      if (i >= 0) all[i] = v; else all.push(v);
      save('auction.visits', all);
      return v.id;
    },
    async deleteVisit(id) { save('auction.visits', load('auction.visits', []).filter((v) => v.id !== id)); },
    async savePhoto(ph) {
      const all = load('auction.photos', {});
      const id = uid();
      all[id] = ph;
      save('auction.photos', all);
      return id;
    },
    async getPhoto(id) { return load('auction.photos', {})[id] || null; },
    async deletePhotos(ids) {
      const all = load('auction.photos', {});
      ids.forEach((id) => delete all[id]);
      save('auction.photos', all);
    },
  };
}

async function firebaseStore() {
  const V = '10.12.2';
  const base = `https://www.gstatic.com/firebasejs/${V}`;
  const [appM, authM, fs] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`),
    import(`${base}/firebase-firestore.js`),
  ]);
  const app = appM.initializeApp(firebaseConfig);
  const auth = authM.getAuth(app);
  const db = fs.getFirestore(app);
  let unsubs = [];
  const onErr = (onChange) => (err) => {
    state.error = err.code === 'permission-denied' ? '허용되지 않은 계정이에요. firestore.rules의 이메일을 확인하세요.' : err.message;
    onChange();
  };

  return {
    async start(onChange) {
      authM.onAuthStateChanged(auth, (user) => {
        unsubs.forEach((u) => u()); unsubs = [];
        state.user = user; state.error = ''; state.dirty = false; // 로그인/로그아웃 직후엔 항상 화면 갱신
        if (!user) { state.props = []; state.ready = true; onChange(); return; }
        unsubs.push(fs.onSnapshot(fs.collection(db, 'properties'), (snap) => {
          state.props = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          state.ready = true; onChange();
        }, onErr(onChange)));
        unsubs.push(fs.onSnapshot(fs.doc(db, 'settings', 'main'), (snap) => {
          state.settings = mergeSettings(snap.exists() ? snap.data() : {});
          onChange();
        }, onErr(onChange)));
      });
    },
    login: (email, pw) => authM.signInWithEmailAndPassword(auth, email, pw),
    logout: () => authM.signOut(auth),
    async saveProp(p) {
      const { id, ...data } = p;
      if (id) { await fs.setDoc(fs.doc(db, 'properties', id), data); return id; }
      const ref = await fs.addDoc(fs.collection(db, 'properties'), data);
      return ref.id;
    },
    deleteProp: (id) => fs.deleteDoc(fs.doc(db, 'properties', id)),
    saveSettings: (s) => fs.setDoc(fs.doc(db, 'settings', 'main'), s),
    // 임장 기록: visits(썸네일 포함) / photos(압축 원본) 컬렉션
    async listVisits(propId) {
      const snap = await fs.getDocs(fs.query(fs.collection(db, 'visits'), fs.where('propId', '==', propId)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async saveVisit(v) {
      const { id, ...data } = v;
      if (id) { await fs.setDoc(fs.doc(db, 'visits', id), data); return id; }
      return (await fs.addDoc(fs.collection(db, 'visits'), data)).id;
    },
    deleteVisit: (id) => fs.deleteDoc(fs.doc(db, 'visits', id)),
    async savePhoto(ph) { return (await fs.addDoc(fs.collection(db, 'photos'), ph)).id; },
    async getPhoto(id) { const snap = await fs.getDoc(fs.doc(db, 'photos', id)); return snap.exists() ? snap.data() : null; },
    async deletePhotos(ids) { await Promise.all(ids.map((id) => fs.deleteDoc(fs.doc(db, 'photos', id)))); },
  };
}

/* =========================================================
 * 공통 조각
 * ======================================================= */
function card(p) {
  const r = score(p);
  const d = dday(p.saleDate);
  const disc = r.c.discount;
  const cover = p.coverThumb || p.onbidThumb || '';
  return `<a class="card ${cover ? 'has-thumb' : ''}" href="#/p/${esc(p.id)}">
    ${cover ? `<img class="card-thumb" src="${esc(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.remove('has-thumb');this.remove()">` : ''}
    <div class="card-body">
      <div class="card-top">
        <span class="meta">${esc(p.type || '-')}${d != null ? ` · <span class="dd">${ddayLabel(d)}</span>` : ''}</span>
        <span class="score ${r.excluded ? 'ex' : ''}">${r.excluded ? '제외' : r.score}</span>
      </div>
      <div class="title">${esc(p.address || '(주소 없음)')}</div>
      <div class="price-line">
        <b class="num">${won(num(p.minPrice))}</b>
        ${disc != null ? `<span class="${disc >= 0 ? 'down' : 'up'}">시세 ${disc >= 0 ? '-' : '+'}${Math.abs(disc).toFixed(0)}%</span>` : ''}
        ${num(p.failCount) ? `<span class="muted">유찰 ${num(p.failCount)}</span>` : ''}
      </div>
      ${r.notes.length ? `<div class="notes">${r.notes.map((n) => `<span class="warn">${esc(n)}</span>`).join('')}</div>` : ''}
    </div>
  </a>`;
}
const cards = (list, empty = '아직 없어요') =>
  list.length ? `<div class="cards">${list.map(card).join('')}</div>` : `<div class="empty">${empty}</div>`;

/* =========================================================
 * 화면
 * ======================================================= */
function viewLogin() {
  return `<div class="login-wrap">
    <div class="login-card">
      <img src="icons/icon.svg" alt="" width="64" height="64" class="login-logo">
      <h1>경매 도우미</h1>
      <p class="muted">관심 물건, 시세, 임장 기록을 한곳에서</p>
      ${state.error ? `<p class="err">${esc(state.error)}</p>` : ''}
      <form id="loginForm">
        <div class="field"><label for="lgEmail">이메일</label><input id="lgEmail" type="email" name="email" autocomplete="username" inputmode="email" required></div>
        <div class="field"><label for="lgPw">비밀번호</label>
          <div class="pw-wrap"><input id="lgPw" type="password" name="pw" autocomplete="current-password" required>
          <button type="button" class="pw-toggle" id="pwToggle" aria-label="비밀번호 보기">보기</button></div>
        </div>
        <p class="err small" id="loginErr" hidden></p>
        <button class="btn primary block" type="submit">로그인</button>
      </form>
      <p class="hint center">로그인 상태는 이 기기에서 유지돼요.</p>
    </div>
  </div>`;
}

function viewHome() {
  const active = state.props.filter((p) => ACTIVE.includes(p.status || 'review'));
  const scored = active
    .map((p) => ({ p, r: score(p), d: dday(p.saleDate) }))
    .filter((x) => !x.r.excluded && (x.d == null || x.d >= 0))
    .sort((a, b) => b.r.score - a.r.score)
    .slice(0, 5)
    .map((x) => x.p);
  const soon = active
    .filter((p) => { const d = dday(p.saleDate); return d != null && d >= 0 && d <= 14; })
    .sort((a, b) => dday(a.saleDate) - dday(b.saleDate));
  const bidCount = state.props.filter((p) => p.status === 'bid').length;

  const pf = state.settings.profile;
  const greet = pf.name
    ? `<div class="greet"><img src="${esc(avatarSrc(pf))}" alt=""><div><b>${esc(pf.name)}님</b><span>${soon.length ? `2주 안에 매각기일 ${soon.length}건이 있어요` : '다가오는 매각기일이 없어요'}</span></div></div>`
    : `<a class="greet greet-empty" href="#/settings"><img src="${esc(avatarSrc(pf))}" alt=""><div><b>이름을 정해 주세요</b><span>설정 → 프로필</span></div></a>`;
  return `${greet}
    <div class="stats">
      <div class="stat"><b>${active.length}</b><span>진행 중</span></div>
      <div class="stat"><b>${bidCount}</b><span>입찰 예정</span></div>
      <div class="stat"><b>${soon.length}</b><span>2주 내 매각</span></div>
    </div>
    <div class="home-grid">
    <section>
    <h2>이번 주 추천 Top 5</h2>
    ${cards(scored, '추천할 물건이 없어요. ＋ 버튼으로 관심 물건을 등록해 보세요.')}
    </section>
    <section>
    <h2>다가오는 매각기일</h2>
    ${soon.length ? `<div class="cards">${soon.map((p) => `
      <a class="card" href="#/p/${esc(p.id)}">
        <div class="card-top"><span class="dd">${ddayLabel(dday(p.saleDate))} · ${esc(p.saleDate)}</span><span class="badge">${esc(statusLabel(p.status || 'review'))}</span></div>
        <div class="title">${esc(p.address || '')}</div>
        <div class="row"><span>보증금 준비 ${won(num(p.minPrice) * 0.1)}</span><span>${esc(p.court || '')}</span></div>
      </a>`).join('')}</div>` : `<div class="empty">2주 안에 잡힌 매각기일이 없어요</div>`}
    </section>
    </div>
  `;
}

function viewList() {
  let list = state.props.slice();
  if (state.typeFilter) list = list.filter((p) => p.type === state.typeFilter);
  const toolbar = `<div class="toolbar">
    <div class="seg" id="modeSeg">
      <button data-mode="board" class="${state.listMode === 'board' ? 'on' : ''}">보드</button>
      <button data-mode="score" class="${state.listMode === 'score' ? 'on' : ''}">점수순</button>
    </div>
    <div class="seg" id="typeSeg">
      ${['', ...TYPES].map((t) => `<button data-type="${t}" class="${state.typeFilter === t ? 'on' : ''}">${t || '전체'}</button>`).join('')}
    </div>
  </div>`;

  if (state.listMode === 'score') {
    const sorted = list
      .filter((p) => ACTIVE.includes(p.status || 'review'))
      .sort((a, b) => {
        const ra = score(a), rb = score(b);
        if (ra.excluded !== rb.excluded) return ra.excluded ? 1 : -1;
        return rb.score - ra.score;
      });
    return toolbar + cards(sorted, '진행 중인 물건이 없어요').replace('class="cards"', 'class="cards wide"');
  }
  return toolbar + `<div class="board">${STATUSES.map(([k, label]) => {
    const col = list.filter((p) => (p.status || 'review') === k);
    return `<div class="col"><h3>${label} · ${col.length}</h3>${cards(col, '비어 있음')}</div>`;
  }).join('')}</div>`;
}

function viewForm(p = {}) {
  const v = (k) => esc(p[k] ?? '');
  const isEdit = !!p.id;
  return `<h2>${isEdit ? '물건 수정' : '관심 물건 등록'}</h2>
  <form id="propForm" class="panel form-wide" autocomplete="off">
    <div class="grid2">
      <div class="field"><label>사건번호</label><input name="caseNo" value="${v('caseNo')}" placeholder="2026타경12345"></div>
      <div class="field"><label>법원</label><input name="court" value="${v('court')}" placeholder="서울중앙지법"></div>
    </div>
    <div class="field">
      <label>주소</label>
      <div class="inline">
        <input name="address" value="${v('address')}" placeholder="주소 검색 또는 직접 입력" required>
        <button type="button" class="btn" id="addrBtn">검색</button>
      </div>
      <input type="hidden" name="bcode" value="${v('bcode')}">
      <input type="hidden" name="sido" value="${v('sido')}">
      <input type="hidden" name="sigungu" value="${v('sigungu')}">
      <input type="hidden" name="bname" value="${v('bname')}">
      <input type="hidden" name="buildingName" value="${v('buildingName')}">
      <input type="hidden" name="jibun" value="${v('jibun')}">
    </div>
    <div class="grid2">
      <div class="field"><label>유형</label><select name="type">${TYPES.map((t) => `<option ${p.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="field"><label>전용면적 (㎡)</label><input name="area" inputmode="decimal" value="${v('area')}"></div>
    </div>
    <div class="grid2">
      <div class="field"><label>감정가 (만원)</label><input name="appraisal" inputmode="numeric" value="${v('appraisal')}"></div>
      <div class="field"><label>최저가 (만원)</label><input name="minPrice" inputmode="numeric" value="${v('minPrice')}" required></div>
    </div>
    <div class="grid2">
      <div class="field"><label>유찰 횟수</label><input name="failCount" inputmode="numeric" value="${v('failCount')}"></div>
      <div class="field"><label>매각기일</label><input type="date" name="saleDate" value="${v('saleDate')}"></div>
    </div>
    <div class="grid2">
      <div class="field"><label>입찰 시간</label><input type="time" name="saleTime" value="${v('saleTime')}"></div>
      <div></div>
    </div>
    <div class="grid2">
      <div class="field"><label>시세 (만원)</label><input name="marketPrice" inputmode="numeric" value="${v('marketPrice')}" placeholder="실거래가 참고"></div>
      <div class="field"><label>수리비 (만원)</label><input name="repairCost" inputmode="numeric" value="${v('repairCost')}" placeholder="비우면 기본값"></div>
    </div>
    <div class="field"><label>상태</label><select name="status">${STATUSES.map(([k, l]) => `<option value="${k}" ${(p.status || 'review') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>

    <h2>권리 체크</h2>
    ${RISKS.map(([k, l]) => `<label class="check"><input type="checkbox" name="risk_${k}" ${p.risks?.[k] ? 'checked' : ''}> ${l}</label>`).join('')}

    <h2>메모</h2>
    <div class="field"><textarea name="memo" placeholder="사진과 체크리스트는 물건 상세의 '임장 기록'에서 남길 수 있어요">${v('memo')}</textarea></div>

    <h2>입찰 결과</h2>
    <div class="grid2">
      <div class="field"><label>내 입찰가 (만원)</label><input name="myBid" inputmode="numeric" value="${v('myBid')}"></div>
      <div class="field"><label>실제 낙찰가 (만원)</label><input name="winningPrice" inputmode="numeric" value="${v('winningPrice')}"></div>
    </div>

    <div class="btns">
      <a class="btn" href="${isEdit ? '#/p/' + esc(p.id) : '#/list'}">취소</a>
      <button class="btn primary" type="submit">저장</button>
    </div>
  </form>`;
}

function calcPanel(p) {
  const r = score(p);
  const c = r.c;
  const neg = (v) => (v != null && v < 0 ? 'neg' : '');
  return `<div class="calc-hero">
      <div><span>최대 입찰가 <small>목표 ${num(state.settings.targetYield)}%</small></span><b class="num accent">${c.maxBid != null ? won(c.maxBid) : '—'}</b></div>
      <div><span>예상 수익률</span><b class="num ${neg(c.yld)}">${pct(c.yld)}</b></div>
      <div><span>추천 점수</span><b class="num">${r.excluded ? '제외' : r.score}</b></div>
    </div>
    <dl class="kv">
      <dt>입찰가</dt><dd class="num">${won(c.bid)}</dd>
      <dt>세금·법무·명도·수리</dt><dd class="num">${won(c.costs)}</dd>
      <dt>총 투자금</dt><dd class="num">${won(c.total)}</dd>
      <dt>시세</dt><dd class="num">${c.market ? won(c.market) : '—'}</dd>
      <dt>예상 차익</dt><dd class="num ${neg(c.profit)}">${c.profit != null ? won(c.profit) : '—'}</dd>
      <dt>보증금 (최저가 10%)</dt><dd class="num">${won(c.deposit)}</dd>
    </dl>`;
}

/* ---------- 실거래가 시세 ---------- */
const tradeCache = {};
const tradeType = (p) => (p.type === '빌라' ? 'rh' : p.type === '아파트' ? 'apt' : null);

async function fetchTrades(p) {
  const lawd = String(p.bcode || '').slice(0, 5);
  const type = tradeType(p);
  const key = `${type}:${lawd}`;
  if (tradeCache[key]) return tradeCache[key];
  const res = await fetch(`${workerUrl.replace(/\/$/, '')}/trades?type=${type}&lawd=${lawd}&months=12`);
  let data = {};
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error(data.error || `응답 오류 ${res.status}`);
  return (tradeCache[key] = data.trades || []);
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function matchTrades(p, trades) {
  const norm = (x) => String(x || '').replace(/\s|아파트|빌라|맨션|타운|\(.*?\)/g, '');
  const area = num(p.area);
  const near = (t, tol) => !area || Math.abs(t.area - area) / area <= tol;
  const sameDong = (t) => !p.bname || t.dong === p.bname;
  const bName = norm(p.buildingName);

  const same = trades.filter((t) =>
    (p.jibun && t.jibun === p.jibun && sameDong(t)) || (bName.length >= 2 && norm(t.name).includes(bName)));
  let base = same.filter((t) => near(t, 0.1));
  let label = '같은 단지·건물, 비슷한 면적';
  if (!base.length && same.length) { base = same; label = '같은 단지·건물 (면적 무관)'; }
  if (!base.length) { base = trades.filter((t) => sameDong(t) && near(t, 0.2)); label = `같은 동네${p.bname ? `(${p.bname})` : ''}, 면적 ±20%`; }
  if (!base.length) return { label: '비교할 만한 거래가 없어요', list: [], estimate: null };

  const estimate = area ? median(base.map((t) => t.price / t.area)) * area : median(base.map((t) => t.price));
  return { label, list: base, estimate: Math.round(estimate) };
}

function marketResult(p, m) {
  if (!m.list.length) return `<p class="muted">${esc(m.label)}</p>`;
  return `
    <div class="market-head">
      <div><div class="muted small">${esc(m.label)} ${m.list.length}건 중앙값</div><div class="market-est num">${won(m.estimate)}</div></div>
      <button class="btn primary" id="mktApply">시세로 적용</button>
    </div>
    <div class="table-wrap"><table>
      <tr><th>계약일</th><th>이름</th><th>전용</th><th>층</th><th>금액</th></tr>
      ${m.list.slice(0, 12).map((t) => `<tr><td>${esc(t.date)}</td><td>${esc(t.name)}</td><td>${t.area}㎡</td><td>${esc(t.floor)}</td><td>${won(t.price)}</td></tr>`).join('')}
    </table></div>
    ${m.list.length > 12 ? `<p class="hint">최근 12건 / 전체 ${m.list.length}건</p>` : ''}`;
}

function marketPanel(p) {
  let body;
  if (!workerUrl) body = '<p class="muted small">Worker 주소 미설정</p>';
  else if (!tradeType(p)) body = '<p class="muted small">아파트·빌라만 조회돼요</p>';
  else if (!p.bcode) body = '<p class="muted small">수정 → 주소 "검색"으로 다시 저장하면 조회돼요</p>';
  else body = `<button class="btn block" id="mktBtn">최근 12개월 ${p.type === '빌라' ? '연립·다세대' : '아파트'} 실거래가</button><div id="mktOut"></div>`;
  const meta = p.marketMeta ? `<span class="muted small">${esc(p.marketMeta.label)} ${p.marketMeta.count}건 · ${esc(p.marketMeta.at)}</span>` : '';
  return `<section class="sect d-market"><div class="sect-head"><h2>실거래가</h2>${meta}</div>${body}</section>`;
}

function viewDetail(p) {
  if (!p) return `<div class="empty">물건을 찾을 수 없어요. <a href="#/list">목록으로</a></div>`;
  const r = score(p);
  const ap = num(p.appraisal);
  return `<div class="detail-grid">
  <div class="col-left">
  <section class="d-info">
    <div class="meta">${esc(p.type || '-')} · ${esc(p.court || '')} ${esc(p.caseNo || '')}${p.saleDate ? ` · <span class="dd">${ddayLabel(dday(p.saleDate))}</span> ${esc(p.saleDate)}` : ''}</div>
    <h1 class="detail-title">${esc(p.address || '')}</h1>
    ${p.buildingName ? `<div class="muted small">${esc(p.buildingName)}</div>` : ''}
    <div class="figures">
      <div><span>감정가</span><b class="num">${won(ap)}</b></div>
      <div><span>최저가${ap ? ` <em>${pct((num(p.minPrice) / ap) * 100, 0)}</em>` : ''}</span><b class="num">${won(num(p.minPrice))}</b></div>
      <div><span>유찰</span><b class="num">${num(p.failCount)}회</b></div>
      <div><span>전용</span><b class="num">${p.area ? esc(p.area) + '㎡' : '—'}</b></div>
    </div>
    <div class="status-row">
      <label for="statusSel">상태</label>
      <select id="statusSel">${STATUSES.map(([k, l]) => `<option value="${k}" ${(p.status || 'review') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    ${r.notes.length ? `<div class="notes">${r.notes.map((n) => `<span class="warn">${esc(n)}</span>`).join('')}</div>` : ''}
    ${p.onbidUrl ? `<a class="link-ext" href="${esc(p.onbidUrl)}" target="_blank" rel="noopener">온비드 원문 ${IC.ext}</a>` : ''}
  </section>

  ${visitsPanel(p)}

  <section class="sect d-cal">
    <div class="sect-head"><h2>캘린더</h2></div>
    ${calButtons(p)}
  </section>

  <section class="sect d-rights">
    <div class="sect-head"><h2>권리 체크</h2></div>
    ${r.risks.length ? r.risks.map(([, l]) => `<div class="warn" style="display:inline-block;margin:2px">${l}</div>`).join('') : '<div class="muted">체크된 위험 항목 없음</div>'}
    <div class="sect-head" style="margin-top:16px"><h2>메모</h2></div>
    <div style="white-space:pre-wrap">${esc(p.memo || '') || '<span class="muted">메모 없음</span>'}</div>
    ${p.myBid || p.winningPrice ? `<div class="sect-head" style="margin-top:16px"><h2>입찰 결과</h2></div><dl class="kv">
      <dt>내 입찰가</dt><dd class="num">${won(num(p.myBid))}</dd>
      <dt>낙찰가</dt><dd class="num">${won(num(p.winningPrice))}</dd>
      ${ap && p.winningPrice ? `<dt>낙찰가율</dt><dd class="num">${pct((num(p.winningPrice) / ap) * 100)}</dd>` : ''}
    </dl>` : ''}
  </section>

  <div class="btns">
    <a class="btn" href="#/edit/${esc(p.id)}">수정</a>
    <button class="btn danger" id="delBtn">삭제</button>
  </div>
  </div>

  <div class="col-right">
  <div class="panel d-calc">
    <div class="sect-head"><h2>입찰가 계산기</h2></div>
    <div class="grid2">
      <div class="field"><label>입찰가 (만원)</label><input id="cBid" inputmode="numeric" value="${esc(p.plannedBid ?? '')}" placeholder="${esc(p.minPrice ?? '')}"></div>
      <div class="field"><label>시세 (만원)</label><input id="cMarket" inputmode="numeric" value="${esc(p.marketPrice ?? '')}"></div>
    </div>
    <div class="field"><label>수리비 (만원)</label><input id="cRepair" inputmode="numeric" value="${esc(p.repairCost ?? '')}" placeholder="기본값 ${num(state.settings.repairCost)}"></div>
    <div id="calcOut">${calcPanel(p)}</div>
    <button class="btn primary block" id="calcSave" style="margin-top:12px">이 값으로 저장</button>
  </div>
  ${marketPanel(p)}
  </div>
  </div>`;
}

function viewRecords() {
  const done = state.props.filter((p) => num(p.winningPrice) > 0);
  const rate = (p) => (num(p.appraisal) ? (num(p.winningPrice) / num(p.appraisal)) * 100 : null);
  const avg = (arr) => { const xs = arr.map(rate).filter((x) => x != null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
  const groups = {};
  done.forEach((p) => { const k = `${region(p)} · ${p.type || '-'}`; (groups[k] ||= []).push(p); });

  return `<h2>낙찰가율 기록</h2>
  <div class="stats" style="grid-template-columns:1fr 1fr">
    <div class="stat"><b>${done.length}</b><span>기록된 물건</span></div>
    <div class="stat"><b>${pct(avg(done))}</b><span>평균 낙찰가율</span></div>
  </div>
  ${Object.keys(groups).length ? `<h2>지역·유형별 평균</h2><div class="table-wrap"><table>
    <tr><th>지역 · 유형</th><th>건수</th><th>평균 낙찰가율</th></tr>
    ${Object.entries(groups).map(([k, arr]) => `<tr><td>${esc(k)}</td><td>${arr.length}</td><td>${pct(avg(arr))}</td></tr>`).join('')}
  </table></div>` : ''}
  <h2>전체 목록</h2>
  ${done.length ? `<div class="table-wrap"><table>
    <tr><th>물건</th><th>감정가</th><th>낙찰가</th><th>낙찰가율</th><th>내 입찰가</th><th>결과</th></tr>
    ${done.map((p) => `<tr>
      <td><a href="#/p/${esc(p.id)}">${esc(p.address || '')}</a></td>
      <td>${won(num(p.appraisal))}</td><td>${won(num(p.winningPrice))}</td><td>${pct(rate(p))}</td>
      <td>${p.myBid ? won(num(p.myBid)) : '-'}</td><td>${esc(statusLabel(p.status || ''))}</td></tr>`).join('')}
  </table></div>` : '<div class="empty">아직 기록이 없어요</div>'}`;
}

function viewSettings() {
  const s = state.settings;
  const f = (name, label, val, hint = '') => `<div class="field"><label>${label}</label><input name="${name}" inputmode="decimal" value="${esc(val)}">${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  const wsum = Object.values(s.w).reduce((a, b) => a + num(b), 0);
  const pf = s.profile;
  return `<h2>프로필</h2>
  <form id="profileForm" class="panel profile-form" autocomplete="off">
    <div class="pf-top">
      <img id="pfPreview" class="pf-big" src="${esc(avatarSrc(pf))}" alt="">
      <div class="field" style="flex:1;margin:0"><label>이름</label><input name="name" value="${esc(pf.name)}" maxlength="20" placeholder="예: 채령"></div>
    </div>
    <label style="margin-top:14px">프로필 사진</label>
    <div class="avatar-grid" id="avatarGrid">
      ${AVATARS.map(([k, l]) => `<button type="button" data-av="${k}" class="${!pf.photo && pf.avatar === k ? 'on' : ''}" title="${l}"><img src="icons/avatars/${k}.svg" alt="${l}"></button>`).join('')}
      <label class="av-upload ${pf.photo ? 'on' : ''}" title="내 사진">
        ${pf.photo ? `<img src="${esc(pf.photo)}" alt="내 사진">` : IC.camera}
        <input type="file" accept="image/*" id="pfFile" hidden>
      </label>
    </div>
    ${pf.photo ? '<button type="button" class="btn small-btn" id="pfPhotoDel" style="margin-top:8px">내 사진 지우기</button>' : ''}
    <button class="btn primary block" type="submit" style="margin-top:14px">프로필 저장</button>
  </form>

  <h2>내 기준</h2>
  <form id="setForm" class="panel">
    ${f('budget', '예산 한도 (만원)', s.budget)}
    <div class="field"><label>선호 지역 (쉼표로 구분)</label><input name="regions" value="${esc(s.regions)}" placeholder="마포구, 성동구, 분당구"></div>
    <div class="grid2">
      ${f('targetYield', '목표 수익률 (%)', s.targetYield)}
      ${f('acqTaxRate', '취득세 등 세율 (%)', s.acqTaxRate)}
    </div>
    <div class="grid2">
      ${f('legalFee', '법무비 등 (만원)', s.legalFee)}
      ${f('evictionCost', '명도비 (만원)', s.evictionCost)}
    </div>
    <div class="grid2">
      ${f('repairCost', '기본 수리비 (만원)', s.repairCost)}
      ${f('riskPenalty', '위험 항목당 감점', s.riskPenalty)}
    </div>
    <div class="field"><label>캘린더 기본 입찰 시간</label><input type="time" name="bidTime" value="${esc(s.bidTime)}"></div>

    <h2>점수 가중치 <span class="small ${wsum === 100 ? 'muted' : 'err'}">(합계 ${wsum})</span></h2>
    <div class="grid2">
      ${f('w_discount', '시세 대비 할인율', s.w.discount)}
      ${f('w_budget', '예산 안', s.w.budget)}
      ${f('w_region', '선호 지역', s.w.region)}
      ${f('w_yield', '예상 수익률', s.w.yield)}
      ${f('w_fails', '유찰 횟수', s.w.fails)}
    </div>
    <button class="btn primary block" type="submit">저장</button>
  </form>

  <div class="panel">
    <h2 style="margin-top:0">화면</h2>
    <div class="seg" id="themeSeg">
      ${[['auto', '자동 (기기 설정)'], ['light', '라이트'], ['dark', '다크']].map(([k, l]) => `<button type="button" data-th="${k}" class="${themePref() === k ? 'on' : ''}">${l}</button>`).join('')}
    </div>
  </div>

  <div class="panel">
    <h2 style="margin-top:0">데이터</h2>
    <p class="muted small">${state.mode === 'local'
      ? '로컬 모드 (이 브라우저에만 저장)'
      : `로그인: ${esc(state.user?.email || '')}`}</p>
    <div class="btns">
      <button class="btn" id="exportBtn">백업 내보내기</button>
      <label class="btn" style="margin:0;color:var(--ink)">가져오기<input type="file" id="importFile" accept="application/json" hidden></label>
    </div>
    ${state.mode === 'firebase' ? '<button class="btn block danger" id="logoutBtn" style="margin-top:8px">로그아웃</button>' : ''}
  </div>`;
}

/* =========================================================
 * 캘린더 / 일정 내보내기
 * ======================================================= */
const pad2 = (n) => String(n).padStart(2, '0');
function eventTimes(p) {
  // 매각기일 + 시간(KST) → UTC 문자열
  const [h, m] = String(p.saleTime || state.settings.bidTime || '10:00').split(':').map(Number);
  const start = new Date(`${p.saleDate}T${pad2(h || 0)}:${pad2(m || 0)}:00+09:00`);
  const end = new Date(start.getTime() + 2 * 3600e3);
  const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { start: f(start), end: f(end) };
}
function eventText(p) {
  const kind = p.source === 'onbid' ? '공매 입찰마감' : '경매 매각기일';
  const title = `[${kind}] ${p.buildingName || p.address || ''}`.trim();
  const details = [
    p.caseNo && `사건: ${p.caseNo}`,
    p.address && `주소: ${p.address}`,
    p.minPrice && `최저가: ${won(num(p.minPrice))}`,
    p.minPrice && p.source !== 'onbid' && `보증금(10%): ${won(num(p.minPrice) * 0.1)}`,
    p.plannedBid && `입찰 예정가: ${won(num(p.plannedBid))}`,
    p.onbidUrl && `온비드: ${p.onbidUrl}`,
  ].filter(Boolean).join('\n');
  return { title, details, location: p.court || '' };
}
function googleCalUrl(p) {
  const t = eventTimes(p), e = eventText(p);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: `${t.start}/${t.end}`, details: e.details, location: e.location });
  return `https://calendar.google.com/calendar/render?${q}`;
}
function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsFold(line) {
  const enc = new TextEncoder();
  const out = []; let cur = ''; let bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > (out.length ? 73 : 74)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
function buildIcs(list) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//auction-helper//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:경매 도우미'];
  list.forEach((p) => {
    const t = eventTimes(p), e = eventText(p);
    lines.push('BEGIN:VEVENT', `UID:${p.id}-${p.saleDate}@auction-helper`, `DTSTAMP:${stamp}`, `DTSTART:${t.start}`, `DTEND:${t.end}`,
      `SUMMARY:${icsEscape(e.title)}`, `DESCRIPTION:${icsEscape(e.details)}`, `LOCATION:${icsEscape(e.location)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:내일 입찰이에요. 보증금 준비하세요', 'TRIGGER:-P1D', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:오늘 입찰일이에요', 'TRIGGER:-PT2H', 'END:VALARM',
      'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}
function downloadIcs(list, name) {
  const blob = new Blob([buildIcs(list)], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function calButtons(p) {
  if (!p.saleDate) return '<p class="muted small">매각기일 없음</p>';
  return `<div class="btns cal-btns">
    <a class="btn" href="${esc(googleCalUrl(p))}" target="_blank" rel="noopener">${IC.cal} 구글 캘린더</a>
    <button class="btn" id="icsBtn" title="전날·당일 2시간 전 알림 포함">${IC.download} 아이폰 캘린더</button>
  </div>`;
}

function viewCalendar() {
  const now = new Date();
  const ym = state.calMonth || `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
  const [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const todayStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const items = state.props.filter((p) => p.saleDate && p.status !== 'drop');
  const byDay = {};
  items.forEach((p) => { (byDay[p.saleDate] ||= []).push(p); });
  const monthItems = items.filter((p) => p.saleDate.startsWith(ym)).sort((a, b) => a.saleDate.localeCompare(b.saleDate));

  let cells = '';
  for (let i = 0; i < first.getDay(); i++) cells += '<div class="cal-cell empty-cell"></div>';
  for (let d = 1; d <= days; d++) {
    const ds = `${ym}-${pad2(d)}`;
    const list = byDay[ds] || [];
    const dow = (first.getDay() + d - 1) % 7;
    cells += `<div class="cal-cell ${ds === todayStr ? 'today' : ''} ${dow === 0 ? 'sun' : dow === 6 ? 'sat' : ''}">
      <div class="cal-day">${d}</div>
      ${list.map((p) => `<a class="cal-ev st-${esc(p.status || 'review')}" href="#/p/${esc(p.id)}" title="${esc(p.address || '')}">${esc(p.buildingName || (p.address || '').split(' ').slice(-2).join(' '))}</a>`).join('')}
    </div>`;
  }
  const prev = new Date(y, m - 2, 1), next = new Date(y, m, 1);
  const ymOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  const upcoming = items.filter((p) => ACTIVE.includes(p.status || 'review') && p.saleDate >= todayStr);

  return `<div class="toolbar cal-toolbar">
      <button class="btn" data-cal="${ymOf(prev)}">‹</button>
      <h2 style="margin:0">${y}년 ${m}월</h2>
      <button class="btn" data-cal="${ymOf(next)}">›</button>
      <button class="btn" data-cal="${ymOf(now)}">오늘</button>
      <span style="flex:1"></span>
      <button class="btn" id="icsAll" ${upcoming.length ? '' : 'disabled'}>다가오는 일정 전체 .ics (${upcoming.length})</button>
    </div>
    <div class="cal-grid">
      ${['일', '월', '화', '수', '목', '금', '토'].map((w) => `<div class="cal-head">${w}</div>`).join('')}
      ${cells}
    </div>
    <div class="cal-legend"><span class="cal-ev st-review">검토 중</span><span class="cal-ev st-visit">임장 완료</span><span class="cal-ev st-bid">입찰 예정</span><span class="cal-ev st-won">낙찰</span><span class="cal-ev st-lost">패찰</span></div>
    <h2>${m}월 일정</h2>
    ${monthItems.length ? `<div class="cards">${monthItems.map((p) => `
      <a class="card" href="#/p/${esc(p.id)}">
        <div class="card-top"><span class="dd">${esc(p.saleDate)} ${esc(p.saleTime || '')} · ${ddayLabel(dday(p.saleDate))}</span><span class="badge">${esc(statusLabel(p.status || 'review'))}</span></div>
        <div class="title">${esc(p.address || '')}</div>
        <div class="row"><span>${esc(p.court || '')}</span><span>최저가 ${won(num(p.minPrice))}</span></div>
      </a>`).join('')}</div>` : '<div class="empty">이 달에는 일정이 없어요</div>'}`;
}

/* =========================================================
 * 온비드 공매
 * ======================================================= */
const SIDO = ['서울특별시', '경기도', '인천광역시', '부산광역시', '대구광역시', '광주광역시', '대전광역시', '울산광역시', '세종특별자치시',
  '강원특별자치도', '충청북도', '충청남도', '전북특별자치도', '전라남도', '경상북도', '경상남도', '제주특별자치도'];

function onbidType(it) {
  const u = `${it.usageS || ''}`;
  return /아파트/.test(u) ? '아파트' : /다세대|연립|빌라/.test(u) ? '빌라' : '기타';
}
function onbidToProp(it) {
  const [bd = '', bt = ''] = String(it.bidEnd || '').split(' ');
  return {
    source: 'onbid', onbidId: it.id, onbidUrl: it.url, onbidThumb: it.thumb || '',
    caseNo: `공매 ${it.id}`, court: `온비드${it.org ? ` (${it.org})` : ''}`,
    address: it.name, sido: it.sido, sigungu: it.sgg, bname: it.emd, bcode: it.bcode, jibun: it.jibun, buildingName: '',
    type: onbidType(it), area: it.bldArea || '', appraisal: it.appraisal || '', minPrice: it.minPrice || '',
    failCount: it.fails || 0, saleDate: bd, saleTime: bt, status: 'review', risks: {},
    memo: `온비드 ${it.prpt || ''} · ${it.usageS || it.usageM || ''}\n입찰기간: ${it.bidStart || '미정'} ~ ${it.bidEnd || '미정'}`,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

function onbidCard(it) {
  const saved = state.props.find((p) => p.onbidId === it.id);
  const rate = it.appraisal && it.minPrice ? Math.round((it.minPrice / it.appraisal) * 100) : null;
  return `<div class="card onbid-card">
    ${it.thumb ? `<img class="thumb" src="${esc(it.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <div class="onbid-body">
      <div class="card-top">
        <span class="badge type">${esc(it.usageS || it.usageM || '-')}</span>
        <span class="badge">${esc(it.status || '')}</span>
      </div>
      <div class="title">${esc(it.name)}</div>
      <div class="sub">${esc(it.prpt || '')} · ${esc(it.org || '')} · ${esc(it.id)}</div>
      <div class="row">
        <span>감정가 ${it.appraisal ? won(it.appraisal) : '-'}</span>
        <span>최저가 ${it.minPrice ? won(it.minPrice) : '비공개'}${rate ? ` (${rate}%)` : ''}</span>
        ${it.fails ? `<span>유찰 ${it.fails}회</span>` : ''}
        ${it.bldArea ? `<span>건물 ${it.bldArea}㎡</span>` : ''}
      </div>
      <div class="row"><span class="dd">입찰 ${esc(it.bidStart || '미정')} ~ ${esc(it.bidEnd || '미정')}</span></div>
      <div class="btns">
        <a class="btn" href="${esc(it.url)}" target="_blank" rel="noopener">온비드 ${IC.ext}</a>
        ${saved ? `<a class="btn" href="#/p/${esc(saved.id)}">담은 물건</a>` : `<button class="btn primary" data-add="${esc(it.id)}">${IC.plus} 담기</button>`}
      </div>
    </div>
  </div>`;
}

function viewOnbid() {
  const o = state.onbid;
  const shown = o.items.filter((it) => !o.residentialOnly || it.residential);
  return `<h2>온비드 공매 검색</h2>
  <form id="onbidForm" class="panel onbid-form">
    <div class="field"><label>시도</label><select name="sido">${SIDO.map((s) => `<option ${o.sido === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <div class="field"><label>시군구 (선택)</label><input name="sgg" value="${esc(o.sgg)}" placeholder="마포구, 수원시 영통구…"></div>
    <div class="field checks">
      <label class="check"><input type="checkbox" name="res" ${o.residentialOnly ? 'checked' : ''}> 주거용만</label>
      <label class="check"><input type="checkbox" name="pvct" ${o.pvct === 'Y' ? 'checked' : ''}> 수의계약 가능 물건</label>
    </div>
    <button class="btn primary" type="submit">${o.loading ? '검색 중…' : '검색'}</button>
  </form>
  ${!workerUrl ? '<p class="err">firebase-config.js에 workerUrl이 있어야 검색할 수 있어요.</p>' : ''}
  ${o.error ? `<p class="err">${esc(o.error)}</p>` : ''}
  ${o.searched ? `<p class="muted small">전체 ${o.total.toLocaleString()}건 중 ${o.items.length}건 불러옴${o.residentialOnly ? ` · 주거용 ${shown.length}건 표시` : ''}</p>` : ''}
  ${o.searched ? (shown.length ? `<div class="cards wide">${shown.map(onbidCard).join('')}</div>` : '<div class="empty">조건에 맞는 물건이 없어요</div>') : ''}
  ${o.searched && o.items.length < o.total ? `<button class="btn block" id="onbidMore" style="margin-top:12px">${o.loading ? '불러오는 중…' : '더 불러오기'}</button>` : ''}`;
}

async function loadOnbid(reset) {
  const o = state.onbid;
  if (o.loading) return;
  o.loading = true; o.error = ''; render();
  try {
    const page = reset ? 1 : o.page + 1;
    const q = new URLSearchParams({ sido: o.sido, sgg: o.sgg, page: String(page), pvct: o.pvct });
    const res = await fetch(`${workerUrl.replace(/\/$/, '')}/onbid?${q}`);
    let data = {};
    try { data = await res.json(); } catch { /* ignore */ }
    if (!res.ok) throw new Error(data.error || `응답 오류 ${res.status}`);
    o.items = reset ? data.items : o.items.concat(data.items);
    o.total = data.total; o.page = page; o.searched = true;
  } catch (e) {
    o.error = '검색 실패: ' + e.message;
  } finally {
    o.loading = false; render();
  }
}

/* =========================================================
 * 임장 기록 (사진은 압축해서 Firestore에 저장)
 * ======================================================= */
const VISIT_CHECKS = [
  ['transit', '교통·역 접근성'],
  ['light', '채광·향'],
  ['noise', '소음'],
  ['parking', '주차'],
  ['exterior', '외관·관리 상태'],
  ['leak', '누수·균열 흔적'],
  ['unpaid', '우편물·관리비 체납'],
  ['amenity', '주변 편의시설'],
];
const CHECK_LV = [['', '-'], ['good', '좋음'], ['ok', '보통'], ['bad', '나쁨']];
const TIMES = ['오전', '오후', '저녁', '밤'];
const visitCache = {}; // propId -> visits[]

function todayKst() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }

async function loadImage(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* 아래로 */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(url); }
}
function drawJpeg(src, maxSide, quality) {
  const w0 = src.width, h0 = src.height;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return { data: c.toDataURL('image/jpeg', quality), w: c.width, h: c.height };
}
// 긴 변 1600px, 약 350KB 이하로 압축 + 320px 썸네일
async function compressPhoto(file) {
  const img = await loadImage(file);
  let side = 1600, q = 0.75, out = drawJpeg(img, side, q);
  while (out.data.length > 470000 && (q > 0.45 || side > 900)) {
    if (q > 0.45) q -= 0.1; else side -= 300;
    out = drawJpeg(img, side, q);
  }
  const thumb = drawJpeg(img, 320, 0.6).data;
  img.close?.();
  return { data: out.data, thumb, w: out.w, h: out.h };
}

async function refreshCover(p) {
  try {
    const vs = await getVisits(p.id, true);
    const withPhoto = vs.find((v) => v.photos?.length);
    const cover = withPhoto ? withPhoto.photos[0].thumb : '';
    const cur = state.props.find((x) => x.id === p.id) || p;
    if ((cur.coverThumb || '') !== cover) await store.saveProp({ ...cur, coverThumb: cover });
  } catch { /* 대표 사진은 실패해도 무시 */ }
}

async function getVisits(propId, force) {
  if (!force && visitCache[propId]) return visitCache[propId];
  const list = await store.listVisits(propId);
  list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  return (visitCache[propId] = list);
}

const stars = (n) => `<span class="stars" aria-label="별점 ${n || 0}">${[1, 2, 3, 4, 5].map((i) => IC.star.replace('class="ic star"', `class="ic star ${i <= (n || 0) ? 'on' : ''}"`)).join('')}</span>`;

function visitsHtml(p, list) {
  if (!list.length) return '<p class="muted">아직 임장 기록이 없어요.</p>';
  return list.map((v) => {
    const bad = VISIT_CHECKS.filter(([k]) => v.checks?.[k] === 'bad').map(([, l]) => l);
    const good = VISIT_CHECKS.filter(([k]) => v.checks?.[k] === 'good').map(([, l]) => l);
    return `<div class="visit">
      <div class="card-top">
        <span class="visit-head"><b class="num">${esc(v.date || '')}</b> <span class="muted small">${esc(v.time || '')}</span> ${stars(v.rating)}</span>
        <a class="small" href="#/visit/${esc(p.id)}/${esc(v.id)}">수정</a>
      </div>
      ${good.length || bad.length ? `<div class="notes">${good.map((l) => `<span class="ok-chip">${esc(l)}</span>`).join('')}${bad.map((l) => `<span class="warn">${esc(l)}</span>`).join('')}</div>` : ''}
      ${v.broker ? `<div class="small" style="margin-top:6px"><span class="muted">부동산 의견</span> ${esc(v.broker)}</div>` : ''}
      ${v.occupant ? `<div class="small"><span class="muted">점유 상황</span> ${esc(v.occupant)}</div>` : ''}
      ${v.memo ? `<div class="small" style="white-space:pre-wrap;margin-top:6px">${esc(v.memo)}</div>` : ''}
      ${v.photos?.length ? `<div class="thumbs">${v.photos.map((ph, i) => `<img src="${ph.thumb}" alt="" data-visit="${esc(v.id)}" data-idx="${i}">`).join('')}</div>` : ''}
    </div>`;
  }).join('');
}

function visitsPanel(p) {
  return `<section class="sect d-visit">
    <div class="sect-head"><h2>임장 기록</h2><a class="btn small-btn" href="#/visit/${esc(p.id)}/new">${IC.plus} 기록</a></div>
    <div id="visitsBox"><p class="muted small">불러오는 중…</p></div>
  </section>`;
}

async function fillVisits(p) {
  const box = $('#visitsBox');
  if (!box) return;
  try {
    const list = await getVisits(p.id);
    if (!document.body.contains(box)) return;
    box.innerHTML = visitsHtml(p, list);
    box.querySelectorAll('img[data-visit]').forEach((img) => img.addEventListener('click', () => {
      const v = list.find((x) => x.id === img.dataset.visit);
      openViewer(v.photos, Number(img.dataset.idx));
    }));
  } catch (e) {
    box.innerHTML = `<p class="err">불러오기 실패: ${esc(e.message)}</p>`;
  }
}

/* ---------- 사진 크게 보기 ---------- */
async function openViewer(photos, idx) {
  let i = idx;
  const ov = document.createElement('div');
  ov.className = 'viewer';
  ov.innerHTML = `<button class="v-close" aria-label="닫기">✕</button>
    <button class="v-prev" aria-label="이전">‹</button><img alt=""><button class="v-next" aria-label="다음">›</button>
    <div class="v-count"></div>`;
  document.body.appendChild(ov);
  const img = ov.querySelector('img');
  const show = async () => {
    const ph = photos[i];
    ov.querySelector('.v-count').textContent = `${i + 1} / ${photos.length}`;
    img.src = ph.thumb; img.classList.add('loading');
    try {
      const full = ph.data ? ph : await store.getPhoto(ph.id);
      if (full?.data && photos[i] === ph) { img.src = full.data; ph.data = full.data; }
    } catch { /* 썸네일만 */ }
    img.classList.remove('loading');
  };
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const go = (d) => { i = (i + d + photos.length) % photos.length; show(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  ov.querySelector('.v-close').onclick = close;
  ov.querySelector('.v-prev').onclick = () => go(-1);
  ov.querySelector('.v-next').onclick = () => go(1);
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  document.addEventListener('keydown', onKey);
  if (photos.length < 2) ov.querySelectorAll('.v-prev,.v-next').forEach((b) => b.remove());
  show();
}

/* ---------- 작성/수정 화면 ---------- */
let visitDraft = null; // { photos: [{id?, thumb, data?}], removed: [] }

function viewVisitForm(p, v) {
  if (!p) return '<div class="empty">물건을 찾을 수 없어요.</div>';
  v = v || { date: todayKst(), time: '오후', rating: 0, checks: {} };
  const val = (k) => esc(v[k] ?? '');
  return `<h2>${v.id ? '임장 기록 수정' : '임장 기록 추가'}</h2>
  <p class="muted small">${esc(p.address || '')}</p>
  <form id="visitForm" class="panel form-wide" autocomplete="off">
    <div class="grid2">
      <div class="field"><label>방문일</label><input type="date" name="date" value="${val('date')}" required></div>
      <div class="field"><label>시간대</label><select name="time">${TIMES.map((t) => `<option ${v.time === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>느낌</label>
      <div class="rating" id="rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-r="${n}" class="${n <= (v.rating || 0) ? 'on' : ''}" aria-label="${n}점">${IC.star}</button>`).join('')}</div>
      <input type="hidden" name="rating" value="${v.rating || 0}">
    </div>

    <h2>체크리스트</h2>
    <div class="checklist">
      ${VISIT_CHECKS.map(([k, l]) => `<div class="check-row"><span>${l}</span>
        <div class="seg">${CHECK_LV.slice(1).map(([lv, ll]) => `<button type="button" data-k="${k}" data-lv="${lv}" class="lv-${lv} ${v.checks?.[k] === lv ? 'on' : ''}">${ll}</button>`).join('')}</div>
      </div>`).join('')}
    </div>

    <div class="grid2" style="margin-top:12px">
      <div class="field"><label>근처 부동산 의견</label><input name="broker" value="${val('broker')}" placeholder="시세, 매물 상황, 분위기"></div>
      <div class="field"><label>점유 상황</label><input name="occupant" value="${val('occupant')}" placeholder="거주 중, 공실, 임차인 여부 등"></div>
    </div>
    <div class="field"><label>메모</label><textarea name="memo" placeholder="느낀 점, 확인할 것">${val('memo')}</textarea></div>

    <h2>사진</h2>
    <div class="photo-actions">
      <label class="btn">${IC.camera} 촬영<input type="file" accept="image/*" capture="environment" id="camInput" hidden></label>
      <label class="btn">${IC.image} 앨범<input type="file" accept="image/*" multiple id="fileInput" hidden></label>
      <span class="muted small" id="photoStatus"></span>
    </div>
    <div class="thumbs edit" id="photoPreview"></div>

    <div class="btns">
      <a class="btn" href="#/p/${esc(p.id)}">취소</a>
      ${v.id ? '<button type="button" class="btn danger" id="visitDel">삭제</button>' : ''}
      <button class="btn primary" type="submit" id="visitSave">저장</button>
    </div>
  </form>`;
}

function renderPreview() {
  const box = $('#photoPreview');
  if (!box || !visitDraft) return;
  box.innerHTML = visitDraft.photos.map((ph, i) => `<div class="pv"><img src="${ph.thumb}" alt=""><button type="button" data-rm="${i}" aria-label="삭제">✕</button></div>`).join('');
  box.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
    const [ph] = visitDraft.photos.splice(Number(b.dataset.rm), 1);
    if (ph.id) visitDraft.removed.push(ph.id);
    state.dirty = true;
    renderPreview();
  }));
}

function bindVisitForm(p, v) {
  visitDraft = { photos: (v?.photos || []).map((x) => ({ ...x })), removed: [] };
  renderPreview();
  const form = $('#visitForm');
  const status = $('#photoStatus');

  $('#rating').addEventListener('click', (e) => {
    const r = Number(e.target.closest('[data-r]')?.dataset.r); if (!r) return;
    const cur = Number(form.rating.value);
    form.rating.value = cur === r ? 0 : r;
    $('#rating').querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.r) <= Number(form.rating.value)));
    state.dirty = true;
  });
  form.querySelectorAll('.checklist [data-k]').forEach((b) => b.addEventListener('click', () => {
    const row = form.querySelectorAll(`[data-k="${b.dataset.k}"]`);
    const was = b.classList.contains('on');
    row.forEach((x) => x.classList.remove('on'));
    if (!was) b.classList.add('on');
    state.dirty = true;
  }));

  const addFiles = async (files) => {
    const list = [...files].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    state.dirty = true;
    for (let i = 0; i < list.length; i++) {
      status.textContent = `사진 줄이는 중… (${i + 1}/${list.length})`;
      try { visitDraft.photos.push(await compressPhoto(list[i])); renderPreview(); }
      catch { toast('이 사진은 열 수 없어요 (HEIC면 앨범에서 JPEG로 공유해 주세요)'); }
    }
    status.textContent = list.length ? `${visitDraft.photos.length}장` : '';
    state.dirty = true;
  };
  $('#camInput').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  $('#fileInput').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });

  $('#visitDel')?.addEventListener('click', async () => {
    if (!confirm('이 임장 기록과 사진을 삭제할까요?')) return;
    await store.deletePhotos((v.photos || []).map((x) => x.id).filter(Boolean));
    await store.deleteVisit(v.id);
    delete visitCache[p.id];
    await refreshCover(p);
    state.dirty = false; toast('삭제했어요'); location.hash = '#/p/' + p.id;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#visitSave'); btn.disabled = true;
    try {
      const fd = new FormData(form);
      const checks = {};
      form.querySelectorAll('.checklist button.on').forEach((b) => { checks[b.dataset.k] = b.dataset.lv; });
      const photos = [];
      const fresh = visitDraft.photos.filter((x) => !x.id).length;
      let n = 0;
      for (const ph of visitDraft.photos) {
        if (ph.id) { photos.push({ id: ph.id, thumb: ph.thumb }); continue; }
        btn.textContent = `사진 올리는 중… (${++n}/${fresh})`;
        const id = await store.savePhoto({ propId: p.id, data: ph.data, w: ph.w, h: ph.h, createdAt: Date.now() });
        photos.push({ id, thumb: ph.thumb });
      }
      btn.textContent = '저장 중…';
      const rec = {
        ...(v?.id ? { id: v.id } : {}),
        propId: p.id,
        date: fd.get('date'), time: fd.get('time'), rating: Number(fd.get('rating')) || 0,
        checks, broker: (fd.get('broker') || '').toString().trim(), occupant: (fd.get('occupant') || '').toString().trim(),
        memo: (fd.get('memo') || '').toString(), photos,
        createdAt: v?.createdAt || Date.now(), updatedAt: Date.now(),
      };
      await store.saveVisit(rec);
      if (visitDraft.removed.length) await store.deletePhotos(visitDraft.removed);
      delete visitCache[p.id];
      await refreshCover(p);
      state.dirty = false; toast('임장 기록을 저장했어요');
      location.hash = '#/p/' + p.id;
    } catch (err) {
      toast('저장 실패: ' + err.message);
      btn.disabled = false; btn.textContent = '저장';
    }
  });
}


/* =========================================================
 * 화면 테마 (기기별 저장: auto | light | dark)
 * ======================================================= */
const ICON_MOON = '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
const ICON_SUN = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const darkMq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
function themePref() { try { return localStorage.getItem('auction.theme') || 'auto'; } catch { return 'auto'; } }
function applyTheme() {
  const pref = themePref();
  const dark = pref === 'dark' || (pref === 'auto' && !!darkMq?.matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#121615' : '#2f5d50');
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
    const svg = dark ? ICON_SUN : ICON_MOON;
    const label = b.querySelector('span');
    b.innerHTML = svg + (label ? `<span>${dark ? '라이트 모드' : '다크 모드'}</span>` : '');
    b.title = dark ? '라이트 모드로' : '다크 모드로';
  });
}
function setTheme(pref) {
  try { localStorage.setItem('auction.theme', pref); } catch { /* 무시 */ }
  applyTheme();
}
darkMq?.addEventListener?.('change', () => { if (themePref() === 'auto') applyTheme(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-theme-toggle]');
  if (!b) return;
  setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  if (location.hash.startsWith('#/settings')) render();
});
/* =========================================================
 * 이벤트 바인딩
 * ======================================================= */
function readPropForm(form, base = {}) {
  const fd = new FormData(form);
  const p = { ...base };
  ['caseNo', 'court', 'address', 'bcode', 'sido', 'sigungu', 'bname', 'buildingName', 'jibun', 'type', 'saleDate', 'saleTime', 'status', 'memo'].forEach((k) => (p[k] = (fd.get(k) || '').toString().trim()));
  ['area', 'appraisal', 'minPrice', 'failCount', 'marketPrice', 'repairCost', 'myBid', 'winningPrice'].forEach((k) => {
    const raw = (fd.get(k) || '').toString().replace(/,/g, '').trim();
    p[k] = raw === '' ? '' : num(raw);
  });
  p.risks = Object.fromEntries(RISKS.map(([k]) => [k, fd.get('risk_' + k) === 'on']));
  p.updatedAt = Date.now();
  if (!p.createdAt) p.createdAt = Date.now();
  return p;
}

function bind(view, p) {
  const app = $('#app');
  app.querySelectorAll('input, textarea, select').forEach((el) => el.addEventListener('input', () => (state.dirty = true)));

  $('#pwToggle')?.addEventListener('click', (e) => {
    const pw = $('#lgPw'); const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password'; e.target.textContent = show ? '숨기기' : '보기';
  });
  $('#loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = '로그인 중…';
    $('#loginErr').hidden = true;
    try {
      await store.login(f.email.value.trim(), f.pw.value);
    } catch (err) {
      const msg = {
        'auth/invalid-credential': '이메일 또는 비밀번호가 맞지 않아요.',
        'auth/invalid-email': '이메일 형식을 확인해 주세요.',
        'auth/too-many-requests': '시도가 너무 많아요. 잠시 후 다시 해주세요.',
        'auth/network-request-failed': '네트워크 연결을 확인해 주세요.',
      }[err.code] || err.message;
      const box = $('#loginErr'); box.textContent = msg; box.hidden = false;
      btn.disabled = false; btn.textContent = '로그인';
    }
  });

  if (view === 'list') {
    $('#modeSeg')?.addEventListener('click', (e) => { const m = e.target.dataset.mode; if (m) { state.listMode = m; render(); } });
    $('#typeSeg')?.addEventListener('click', (e) => { const t = e.target.dataset.type; if (t != null) { state.typeFilter = t; render(); } });
  }

  if (view === 'form') {
    $('#addrBtn').addEventListener('click', () => {
      if (!window.daum?.Postcode) return toast('주소 검색을 불러오지 못했어요. 직접 입력해 주세요.');
      new daum.Postcode({
        oncomplete: (d) => {
          const form = $('#propForm');
          form.address.value = d.roadAddress || d.jibunAddress || d.address;
          form.bcode.value = d.bcode || '';
          form.sido.value = d.sido || '';
          form.sigungu.value = d.sigungu || '';
          form.bname.value = d.bname || '';
          form.buildingName.value = d.buildingName || '';
          const jibunAddr = d.jibunAddress || d.autoJibunAddress || '';
          form.jibun.value = jibunAddr.split(' ').pop() || '';
          if (d.apartment === 'Y' && form.type) form.type.value = '아파트';
          state.dirty = true;
        },
      }).open();
    });
    $('#propForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = readPropForm(e.target, p || {});
      try {
        const id = await store.saveProp(data);
        state.dirty = false;
        toast('저장했어요');
        location.hash = '#/p/' + id;
      } catch (err) { toast('저장 실패: ' + err.message); }
    });
  }

  if (view === 'detail' && p) {
    const live = () => ({ ...p, plannedBid: $('#cBid').value, marketPrice: $('#cMarket').value, repairCost: $('#cRepair').value });
    ['#cBid', '#cMarket', '#cRepair'].forEach((s) => $(s).addEventListener('input', () => { $('#calcOut').innerHTML = calcPanel(live()); }));
    $('#calcSave').addEventListener('click', async () => {
      const l = live();
      const clean = (v) => (String(v).trim() === '' ? '' : num(v));
      const next = { ...p, plannedBid: clean(l.plannedBid), marketPrice: clean(l.marketPrice), repairCost: clean(l.repairCost), updatedAt: Date.now() };
      if (next.marketPrice !== p.marketPrice) delete next.marketMeta; // 직접 고친 시세
      await store.saveProp(next);
      state.dirty = false; toast('저장했어요'); render();
    });
    $('#mktBtn')?.addEventListener('click', async (e) => {
      const btn = e.target; const out = $('#mktOut');
      btn.disabled = true; btn.textContent = '불러오는 중…';
      try {
        const m = matchTrades(p, await fetchTrades(p));
        out.innerHTML = marketResult(p, m);
        btn.textContent = '다시 불러오기'; btn.disabled = false;
        $('#mktApply')?.addEventListener('click', async () => {
          const at = new Date().toISOString().slice(0, 10);
          await store.saveProp({ ...p, marketPrice: m.estimate, marketMeta: { label: m.label, count: m.list.length, at }, updatedAt: Date.now() });
          state.dirty = false; toast('시세를 적용했어요'); render();
        });
      } catch (err) {
        out.innerHTML = `<p class="err">불러오기 실패: ${esc(err.message)}</p>`;
        btn.textContent = '다시 시도'; btn.disabled = false;
      }
    });
    $('#statusSel').addEventListener('change', async (e) => {
      await store.saveProp({ ...p, status: e.target.value, updatedAt: Date.now() });
      state.dirty = false; toast(statusLabel(e.target.value) + '(으)로 변경'); render();
    });
    $('#delBtn').addEventListener('click', async () => {
      if (!confirm('이 물건을 삭제할까요? 임장 기록과 사진도 함께 지워져요.')) return;
      try {
        const vs = await store.listVisits(p.id);
        for (const v of vs) {
          await store.deletePhotos((v.photos || []).map((x) => x.id).filter(Boolean));
          await store.deleteVisit(v.id);
        }
      } catch { /* 기록 정리 실패해도 물건은 삭제 */ }
      delete visitCache[p.id];
      await store.deleteProp(p.id);
      toast('삭제했어요'); location.hash = '#/list';
    });
  }

  if (view === 'detail' && p) {
    fillVisits(p);
    $('#icsBtn')?.addEventListener('click', () => downloadIcs([p], `경매-${p.saleDate}.ics`));
  }

  if (view === 'calendar') {
    app.querySelectorAll('[data-cal]').forEach((b) => b.addEventListener('click', () => { state.calMonth = b.dataset.cal; render(); }));
    $('#icsAll')?.addEventListener('click', () => {
      const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
      const list = state.props.filter((x) => x.saleDate && x.saleDate >= today && ACTIVE.includes(x.status || 'review'));
      downloadIcs(list, `경매-일정-${today}.ics`);
    });
  }

  if (view === 'onbid') {
    $('#onbidForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      Object.assign(state.onbid, { sido: fd.get('sido'), sgg: (fd.get('sgg') || '').toString().trim(), residentialOnly: fd.get('res') === 'on', pvct: fd.get('pvct') === 'on' ? 'Y' : 'N' });
      state.dirty = false;
      loadOnbid(true);
    });
    $('#onbidForm [name=res]').addEventListener('change', (e) => { state.onbid.residentialOnly = e.target.checked; state.dirty = false; render(); });
    $('#onbidMore')?.addEventListener('click', () => loadOnbid(false));
    app.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', async () => {
      const it = state.onbid.items.find((x) => x.id === b.dataset.add);
      if (!it) return;
      b.disabled = true;
      try {
        const id = await store.saveProp(onbidToProp(it));
        toast('관심 물건으로 담았어요');
        if (state.mode === 'local') render();
        b.outerHTML = `<a class="btn" href="#/p/${esc(id)}">담은 물건 보기</a>`;
      } catch (err) { toast('담기 실패: ' + err.message); b.disabled = false; }
    }));
  }

  if (view === 'settings') {
    $('#setForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const s = { profile: state.settings.profile, regions: (fd.get('regions') || '').toString(), bidTime: (fd.get('bidTime') || '10:00').toString(), w: {} };
      ['budget', 'targetYield', 'acqTaxRate', 'legalFee', 'evictionCost', 'repairCost', 'riskPenalty'].forEach((k) => (s[k] = num(fd.get(k))));
      Object.keys(DEFAULT_SETTINGS.w).forEach((k) => (s.w[k] = num(fd.get('w_' + k))));
      await store.saveSettings(mergeSettings(s));
      state.dirty = false; toast('기준을 저장했어요'); render();
    });
    $('#exportBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ props: state.props, settings: state.settings }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `auction-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click(); URL.revokeObjectURL(a.href);
    });
    $('#importFile').addEventListener('change', async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        for (const p of data.props || []) await store.saveProp(p);
        if (data.settings) await store.saveSettings(mergeSettings(data.settings));
        toast(`${(data.props || []).length}건 가져왔어요`); render();
      } catch (err) { toast('가져오기 실패: ' + err.message); }
    });
    $('#logoutBtn')?.addEventListener('click', () => store.logout());
    const pfDraft = { ...state.settings.profile };
    const pfForm = $('#profileForm');
    const pfSync = () => {
      $('#pfPreview').src = avatarSrc(pfDraft);
      $('#avatarGrid').querySelectorAll('[data-av]').forEach((b) => b.classList.toggle('on', !pfDraft.photo && b.dataset.av === pfDraft.avatar));
      $('#avatarGrid .av-upload').classList.toggle('on', !!pfDraft.photo);
      state.dirty = true;
    };
    $('#avatarGrid').addEventListener('click', (e) => {
      const b = e.target.closest('[data-av]'); if (!b) return;
      pfDraft.avatar = b.dataset.av; pfDraft.photo = ''; pfSync();
    });
    $('#pfFile').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        pfDraft.photo = await avatarFromFile(f);
        const up = $('#avatarGrid .av-upload');
        up.querySelector('img, svg')?.remove();
        up.insertAdjacentHTML('afterbegin', `<img src="${pfDraft.photo}" alt="내 사진">`);
        pfSync();
      } catch { toast('이 사진은 열 수 없어요'); }
      e.target.value = '';
    });
    $('#pfPhotoDel')?.addEventListener('click', () => { pfDraft.photo = ''; pfSync(); });
    pfForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      pfDraft.name = pfForm.name.value.trim();
      try {
        await store.saveSettings(mergeSettings({ ...state.settings, profile: { ...pfDraft } }));
        state.dirty = false; toast('프로필을 저장했어요'); render();
      } catch (err) { toast('저장 실패: ' + err.message); }
    });
    $('#themeSeg').addEventListener('click', (e) => { const k = e.target.dataset.th; if (k) { setTheme(k); render(); } });
  }
}

/* =========================================================
 * 라우터
 * ======================================================= */
function render() {
  const app = $('#app');
  const [, a = '', b = ''] = (location.hash.slice(1) || '/').split('/');
  let visitEdit = null;
  const tab = { visit: 'list', '': 'home', list: 'list', new: 'new', records: 'records', settings: 'settings', calendar: 'calendar', onbid: 'onbid', p: 'list', edit: 'list' }[a] || 'home';
  document.querySelectorAll('.tabbar a, .top-link, .top-avatar').forEach((el) => el.classList.toggle('active', el.dataset.tab === tab));
  $('#modeBadge').textContent = state.mode === 'local' ? '로컬 모드' : state.user?.email || '';
  $('#modeBadge').title = $('#modeBadge').textContent;
  renderProfileChrome();

  if (!state.ready) { app.innerHTML = '<p class="muted center">불러오는 중…</p>'; return; }
  const needLogin = state.mode === 'firebase' && !state.user;
  document.body.classList.toggle('auth', needLogin);
  if (needLogin) {
    if (!$('#loginForm')) { app.innerHTML = viewLogin(); bind('login'); setTimeout(() => $('#lgEmail')?.focus(), 50); }
    return;
  }

  const err = state.error ? `<p class="err">${esc(state.error)}</p>` : '';
  const find = (id) => state.props.find((x) => x.id === id);
  let view = 'home', p, html;
  switch (a) {
    case 'list': view = 'list'; html = viewList(); break;
    case 'new': view = 'form'; html = viewForm(); break;
    case 'edit': view = 'form'; p = find(b); html = p ? viewForm(p) : viewDetail(null); break;
    case 'p': view = 'detail'; p = find(b); html = viewDetail(p); break;
    case 'records': view = 'records'; html = viewRecords(); break;
    case 'calendar': view = 'calendar'; html = viewCalendar(); break;
    case 'onbid': view = 'onbid'; html = viewOnbid(); break;
    case 'visit': {
      view = 'visit'; p = find(b);
      const vid = (location.hash.split('/')[3] || 'new');
      visitEdit = vid === 'new' ? null : (visitCache[b] || []).find((x) => x.id === vid) || null;
      if (vid !== 'new' && !visitEdit && p) {
        html = '<p class="muted center">불러오는 중…</p>';
        getVisits(b, true).then(() => { if (location.hash.includes(vid)) render(); });
        app.innerHTML = html; return;
      }
      html = viewVisitForm(p, visitEdit);
      break;
    }
    case 'settings': view = 'settings'; html = viewSettings(); break;
    default: html = viewHome();
  }
  app.innerHTML = err + html;
  bind(view, p);
  if (view === 'visit' && p) bindVisitForm(p, visitEdit);
}

async function main() {
  applyTheme();
  const useFirebase = !!firebaseConfig?.apiKey && !firebaseConfig.apiKey.startsWith('YOUR');
  state.mode = useFirebase ? 'firebase' : 'local';
  store = useFirebase ? await firebaseStore() : localStore();
  if (!useFirebase) state.ready = true;
  window.addEventListener('hashchange', () => { state.dirty = false; render(); window.scrollTo(0, 0); });
  await store.start(() => { if (!state.dirty) render(); });
  render();
}

main().catch((e) => {
  $('#app').innerHTML = `<p class="err">시작 오류: ${esc(e.message)}</p>`;
});
