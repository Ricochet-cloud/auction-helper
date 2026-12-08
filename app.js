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
const TYPES = ['아파트', '빌라'];

const RISKS = [
  ['seniorTenant', '선순위 임차인 (대항력 있음)'],
  ['lien', '유치권 신고'],
  ['surface', '법정지상권 성립 여지'],
  ['separate', '토지·건물 별도 매각'],
  ['share', '지분 매각'],
  ['unpaidFees', '관리비 체납 많음'],
];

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
};
let store;

function mergeSettings(s) {
  return { ...DEFAULT_SETTINGS, ...s, w: { ...DEFAULT_SETTINGS.w, ...(s?.w || {}) } };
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
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('저장 공간 오류'); } };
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
        state.user = user; state.error = '';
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
  };
}

/* =========================================================
 * 공통 조각
 * ======================================================= */
function card(p) {
  const r = score(p);
  const d = dday(p.saleDate);
  const disc = r.c.discount;
  return `<a class="card" href="#/p/${esc(p.id)}">
    <div class="card-top">
      <span class="badge type">${esc(p.type || '-')}</span>
      <span class="score ${r.excluded ? 'ex' : ''}">${r.excluded ? '추천 제외' : r.score + '점'}</span>
    </div>
    <div class="title">${esc(p.address || '(주소 없음)')}</div>
    <div class="sub">${esc(p.court || '')} ${esc(p.caseNo || '')}</div>
    <div class="row">
      <span>최저가 ${won(num(p.minPrice))}</span>
      ${disc != null ? `<span>시세 대비 ${disc >= 0 ? '-' : '+'}${Math.abs(disc).toFixed(0)}%</span>` : ''}
      ${num(p.failCount) ? `<span>유찰 ${num(p.failCount)}회</span>` : ''}
      ${d != null ? `<span class="dd">${ddayLabel(d)}</span>` : ''}
    </div>
    ${r.notes.length ? `<div class="notes">${r.notes.map((n) => `<span class="warn">${esc(n)}</span>`).join('')}</div>` : ''}
  </a>`;
}
const cards = (list, empty = '아직 없어요') =>
  list.length ? `<div class="cards">${list.map(card).join('')}</div>` : `<div class="empty">${empty}</div>`;

/* =========================================================
 * 화면
 * ======================================================= */
function viewLogin() {
  return `<div class="panel center">
    <h2>로그인</h2>
    ${state.error ? `<p class="err">${esc(state.error)}</p>` : ''}
    <form id="loginForm" style="text-align:left">
      <div class="field"><label>이메일</label><input type="email" name="email" autocomplete="username" required></div>
      <div class="field"><label>비밀번호</label><input type="password" name="pw" autocomplete="current-password" required></div>
      <button class="btn primary block" type="submit">로그인</button>
    </form>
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

  return `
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
      <div class="hint">검색으로 고르면 2단계 실거래가 자동 조회에 쓸 지역코드가 같이 저장돼요.</div>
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
      <div class="field"><label>시세 (만원)</label><input name="marketPrice" inputmode="numeric" value="${v('marketPrice')}" placeholder="실거래가 참고"></div>
      <div class="field"><label>수리비 (만원)</label><input name="repairCost" inputmode="numeric" value="${v('repairCost')}" placeholder="비우면 기본값"></div>
    </div>
    <div class="field"><label>상태</label><select name="status">${STATUSES.map(([k, l]) => `<option value="${k}" ${(p.status || 'review') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>

    <h2>권리 체크</h2>
    ${RISKS.map(([k, l]) => `<label class="check"><input type="checkbox" name="risk_${k}" ${p.risks?.[k] ? 'checked' : ''}> ${l}</label>`).join('')}

    <h2>임장 메모</h2>
    <div class="field"><textarea name="memo" placeholder="주변 시세, 관리 상태, 동네 분위기…">${v('memo')}</textarea></div>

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
  return `<dl class="kv">
    <dt>입찰 보증금 (최저가 10%)</dt><dd>${won(c.deposit)}</dd>
    <dt>입찰가</dt><dd>${won(c.bid)}</dd>
    <dt>세금·법무·명도·수리</dt><dd>${won(c.costs)}</dd>
    <dt>총 투자금</dt><dd>${won(c.total)}</dd>
    <dt>시세</dt><dd>${c.market ? won(c.market) : '미입력'}</dd>
    <dt>예상 차익</dt><dd class="${c.profit != null && c.profit < 0 ? 'neg' : ''}">${c.profit != null ? won(c.profit) : '-'}</dd>
    <dt>예상 수익률</dt><dd class="${c.yld != null && c.yld < 0 ? 'neg' : ''}">${pct(c.yld)}</dd>
    <dt>목표 ${num(state.settings.targetYield)}% 기준 최대 입찰가</dt><dd class="big">${c.maxBid != null ? won(c.maxBid) : '-'}</dd>
    <dt>추천 점수</dt><dd class="big">${r.excluded ? '추천 제외 (예산 초과)' : r.score + '점'}</dd>
  </dl>`;
}

/* ---------- 실거래가 시세 ---------- */
const tradeCache = {};
const tradeType = (p) => (p.type === '빌라' ? 'rh' : 'apt');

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
      <div><div class="muted small">추정 시세 · ${esc(m.label)} ${m.list.length}건 중앙값</div><div class="market-est">${won(m.estimate)}</div></div>
      <button class="btn primary" id="mktApply">시세로 적용</button>
    </div>
    ${!num(p.area) ? '<p class="hint">전용면적을 입력하면 ㎡당 가격으로 더 정확하게 계산해요.</p>' : ''}
    <div class="table-wrap"><table>
      <tr><th>계약일</th><th>이름</th><th>전용</th><th>층</th><th>금액</th></tr>
      ${m.list.slice(0, 12).map((t) => `<tr><td>${esc(t.date)}</td><td>${esc(t.name)}</td><td>${t.area}㎡</td><td>${esc(t.floor)}</td><td>${won(t.price)}</td></tr>`).join('')}
    </table></div>
    ${m.list.length > 12 ? `<p class="hint">최근 12건만 보여요 (전체 ${m.list.length}건)</p>` : ''}`;
}

function marketPanel(p) {
  let body;
  if (!workerUrl) body = '<p class="muted small">firebase-config.js에 workerUrl을 넣으면 실거래가를 자동으로 불러올 수 있어요.</p>';
  else if (!p.bcode) body = '<p class="muted small">물건 수정에서 주소를 "검색"으로 다시 골라 저장하면 조회할 수 있어요.</p>';
  else body = `<button class="btn block" id="mktBtn">최근 12개월 ${p.type === '빌라' ? '연립·다세대' : '아파트'} 실거래가 불러오기</button><div id="mktOut"></div>`;
  const meta = p.marketMeta ? `<p class="hint">현재 시세는 ${esc(p.marketMeta.label)} ${p.marketMeta.count}건 기준 (${esc(p.marketMeta.at)})</p>` : '';
  return `<div class="panel"><h2 style="margin-top:0">실거래가 시세</h2>${meta}${body}</div>`;
}

function viewDetail(p) {
  if (!p) return `<div class="empty">물건을 찾을 수 없어요. <a href="#/list">목록으로</a></div>`;
  const r = score(p);
  const ap = num(p.appraisal);
  return `<div class="detail-grid">
  <div class="col-left">
  <div class="panel">
    <div class="card-top"><span class="badge type">${esc(p.type || '-')}</span><span class="dd">${ddayLabel(dday(p.saleDate))} ${esc(p.saleDate || '')}</span></div>
    <h2 style="margin:6px 0 2px">${esc(p.address || '')}</h2>
    <div class="muted small">${esc(p.court || '')} ${esc(p.caseNo || '')}${p.buildingName ? ' · ' + esc(p.buildingName) : ''}</div>
    <dl class="kv" style="margin-top:10px">
      <dt>감정가</dt><dd>${won(ap)}</dd>
      <dt>최저가</dt><dd>${won(num(p.minPrice))}${ap ? ` (${pct((num(p.minPrice) / ap) * 100, 0)})` : ''}</dd>
      <dt>유찰</dt><dd>${num(p.failCount)}회</dd>
      <dt>전용면적</dt><dd>${p.area ? esc(p.area) + '㎡' : '-'}</dd>
    </dl>
    <div class="field" style="margin-top:12px">
      <label>상태</label>
      <select id="statusSel">${STATUSES.map(([k, l]) => `<option value="${k}" ${(p.status || 'review') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    ${r.notes.length ? `<div class="notes">${r.notes.map((n) => `<span class="warn">${esc(n)}</span>`).join('')}</div>` : ''}
  </div>

  <div class="panel">
    <h2 style="margin-top:0">권리 체크</h2>
    ${r.risks.length ? r.risks.map(([, l]) => `<div class="warn" style="display:inline-block;margin:2px">${l}</div>`).join('') : '<div class="muted">체크된 위험 항목 없음</div>'}
    <h2>임장 메모</h2>
    <div style="white-space:pre-wrap">${esc(p.memo || '') || '<span class="muted">메모 없음</span>'}</div>
    ${p.myBid || p.winningPrice ? `<h2>입찰 결과</h2><dl class="kv">
      <dt>내 입찰가</dt><dd>${won(num(p.myBid))}</dd>
      <dt>낙찰가</dt><dd>${won(num(p.winningPrice))}</dd>
      ${ap && p.winningPrice ? `<dt>낙찰가율</dt><dd>${pct((num(p.winningPrice) / ap) * 100)}</dd>` : ''}
    </dl>` : ''}
  </div>

  <div class="btns">
    <a class="btn" href="#/edit/${esc(p.id)}">수정</a>
    <button class="btn danger" id="delBtn">삭제</button>
  </div>
  </div>

  <div class="col-right">
  <div class="panel">
    <h2 style="margin-top:0">입찰가 계산기</h2>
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
  <p class="muted small">물건 수정 화면에서 '실제 낙찰가'를 넣으면 여기 쌓여요. 패찰한 물건도 넣어두면 다음 입찰가 감 잡는 데 좋아요.</p>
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
  return `<h2>내 기준</h2>
  <form id="setForm" class="panel">
    ${f('budget', '총 투자 가능 금액 (만원)', s.budget, '총 투자금이 이걸 넘으면 추천에서 빠져요.')}
    <div class="field"><label>선호 지역 (쉼표로 구분)</label><input name="regions" value="${esc(s.regions)}" placeholder="마포구, 성동구, 분당구"></div>
    <div class="grid2">
      ${f('targetYield', '목표 수익률 (%)', s.targetYield)}
      ${f('acqTaxRate', '취득세 등 세율 (%)', s.acqTaxRate)}
    </div>
    <div class="hint" style="margin:-6px 0 12px">세율은 가격·주택 수·지역에 따라 달라요. 물건마다 차이가 크면 세무 확인 후 조정하세요.</div>
    <div class="grid2">
      ${f('legalFee', '법무비 등 (만원)', s.legalFee)}
      ${f('evictionCost', '명도비 (만원)', s.evictionCost)}
    </div>
    <div class="grid2">
      ${f('repairCost', '기본 수리비 (만원)', s.repairCost)}
      ${f('riskPenalty', '위험 항목당 감점', s.riskPenalty)}
    </div>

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
    <h2 style="margin-top:0">데이터</h2>
    <p class="muted small">${state.mode === 'local'
      ? '지금은 로컬 모드라 이 기기 브라우저에만 저장돼요. firebase-config.js를 채우면 둘이 같이 쓸 수 있어요.'
      : `로그인: ${esc(state.user?.email || '')}`}</p>
    <div class="btns">
      <button class="btn" id="exportBtn">백업 내보내기</button>
      <label class="btn" style="margin:0;color:var(--ink)">가져오기<input type="file" id="importFile" accept="application/json" hidden></label>
    </div>
    ${state.mode === 'firebase' ? '<button class="btn block danger" id="logoutBtn" style="margin-top:8px">로그아웃</button>' : ''}
  </div>`;
}

/* =========================================================
 * 이벤트 바인딩
 * ======================================================= */
function readPropForm(form, base = {}) {
  const fd = new FormData(form);
  const p = { ...base };
  ['caseNo', 'court', 'address', 'bcode', 'sido', 'sigungu', 'bname', 'buildingName', 'jibun', 'type', 'saleDate', 'status', 'memo'].forEach((k) => (p[k] = (fd.get(k) || '').toString().trim()));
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

  $('#loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = '로그인 중…';
    try {
      await store.login(f.email.value.trim(), f.pw.value);
    } catch (err) {
      const msg = {
        'auth/invalid-credential': '이메일 또는 비밀번호가 맞지 않아요.',
        'auth/invalid-email': '이메일 형식을 확인해 주세요.',
        'auth/too-many-requests': '시도가 너무 많아요. 잠시 후 다시 해주세요.',
        'auth/network-request-failed': '네트워크 연결을 확인해 주세요.',
      }[err.code] || err.message;
      toast(msg); btn.disabled = false; btn.textContent = '로그인';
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
      if (!confirm('이 물건을 삭제할까요?')) return;
      await store.deleteProp(p.id);
      toast('삭제했어요'); location.hash = '#/list';
    });
  }

  if (view === 'settings') {
    $('#setForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const s = { regions: (fd.get('regions') || '').toString(), w: {} };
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
  }
}

/* =========================================================
 * 라우터
 * ======================================================= */
function render() {
  const app = $('#app');
  const [, a = '', b = ''] = (location.hash.slice(1) || '/').split('/');
  const tab = { '': 'home', list: 'list', new: 'new', records: 'records', settings: 'settings', p: 'list', edit: 'list' }[a] || 'home';
  document.querySelectorAll('.tabbar a').forEach((el) => el.classList.toggle('active', el.dataset.tab === tab));
  $('#modeBadge').textContent = state.mode === 'local' ? '로컬 모드' : state.user?.email || '';

  if (!state.ready) { app.innerHTML = '<p class="muted center">불러오는 중…</p>'; return; }
  if (state.mode === 'firebase' && !state.user) { app.innerHTML = viewLogin(); bind('login'); return; }

  const err = state.error ? `<p class="err">${esc(state.error)}</p>` : '';
  const find = (id) => state.props.find((x) => x.id === id);
  let view = 'home', p, html;
  switch (a) {
    case 'list': view = 'list'; html = viewList(); break;
    case 'new': view = 'form'; html = viewForm(); break;
    case 'edit': view = 'form'; p = find(b); html = p ? viewForm(p) : viewDetail(null); break;
    case 'p': view = 'detail'; p = find(b); html = viewDetail(p); break;
    case 'records': view = 'records'; html = viewRecords(); break;
    case 'settings': view = 'settings'; html = viewSettings(); break;
    default: html = viewHome();
  }
  app.innerHTML = err + html;
  bind(view, p);
}

async function main() {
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
