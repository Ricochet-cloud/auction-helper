// 경매 도우미 - 공공데이터 중계 Worker
// GET /trades?type=apt|rh&lawd=11440&months=12          국토부 실거래가
// GET /onbid?sido=서울특별시&sgg=마포구&page=1&pvct=N    온비드 부동산 공매 물건목록
//  - 공공데이터포털 키는 Worker 비밀값(DATA_GO_KR_KEY)에만 저장
//  - 응답은 지역·월 단위로 하루 캐시

const ENDPOINTS = {
  apt: 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade',
  rh: 'https://apis.data.go.kr/1613000/RTMSDataSvcRHTrade/getRTMSDataSvcRHTrade',
};

// 신·구 필드명 모두 대응
const FIELDS = {
  name: ['aptNm', 'mhouseNm', '아파트', '연립다세대'],
  amount: ['dealAmount', '거래금액'],
  area: ['excluUseAr', '전용면적'],
  dong: ['umdNm', '법정동'],
  jibun: ['jibun', '지번'],
  floor: ['floor', '층'],
  year: ['dealYear', '년'],
  month: ['dealMonth', '월'],
  day: ['dealDay', '일'],
  built: ['buildYear', '건축년도'],
  cancel: ['cdealType', '해제여부'],
};

function tag(xml, names) {
  for (const n of names) {
    const m = xml.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`));
    if (m) return m[1].trim();
  }
  return '';
}

function parse(xml) {
  const code = tag(xml, ['resultCode']);
  if (code && !['00', '000'].includes(code)) {
    throw new Error(`공공데이터 오류 ${code}: ${tag(xml, ['resultMsg'])}`);
  }
  if (!xml.includes('<items') && /returnReasonCode|SERVICE_KEY|errMsg/.test(xml)) {
    throw new Error('공공데이터 오류: ' + (tag(xml, ['returnAuthMsg', 'errMsg']) || '인증키 확인 필요'));
  }
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  return items.map((it) => {
    const f = Object.fromEntries(Object.entries(FIELDS).map(([k, names]) => [k, tag(it, names)]));
    return {
      name: f.name,
      price: Number(f.amount.replace(/[,\s]/g, '')) || 0, // 만원
      area: Number(f.area) || 0,
      dong: f.dong,
      jibun: f.jibun,
      floor: f.floor,
      built: f.built,
      date: `${f.year}-${String(f.month).padStart(2, '0')}-${String(f.day).padStart(2, '0')}`,
      cancelled: !!f.cancel && f.cancel !== '' && f.cancel !== ' ',
    };
  });
}

function months(n) {
  const out = [];
  const d = new Date(Date.now() + 9 * 3600e3); // KST
  for (let i = 0; i < n; i++) {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    out.push(`${x.getUTCFullYear()}${String(x.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

async function fetchMonth(env, ctx, type, lawd, ym) {
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.local/${type}/${lawd}/${ym}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit.json();

  const key = env.DATA_GO_KR_KEY.includes('%') ? env.DATA_GO_KR_KEY : encodeURIComponent(env.DATA_GO_KR_KEY);
  const url = `${ENDPOINTS[type]}?serviceKey=${key}&LAWD_CD=${lawd}&DEAL_YMD=${ym}&pageNo=1&numOfRows=1000`;
  const res = await fetch(url);
  const xml = await res.text();
  if (!res.ok) throw new Error(`공공데이터 응답 ${res.status}`);
  const list = parse(xml);

  const resp = new Response(JSON.stringify(list), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=86400' },
  });
  ctx.waitUntil(cache.put(cacheKey, resp));
  return list;
}


/* ---------------- 온비드 공매 ---------------- */
const ONBID_URL = 'https://apis.data.go.kr/B010003/OnbidRlstListSrvc2/getRlstCltrList2';
const PRPT_DIV_ALL = '0002,0003,0004,0005,0006,0007,0008,0010,0011,0013';

function onbidDate(s) {
  if (!s || String(s).startsWith('2999')) return null; // 미정
  const v = String(s);
  return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)} ${v.slice(8, 10)}:${v.slice(10, 12)}`;
}
function jibunFromPnu(pnu) {
  const v = String(pnu || '');
  if (v.length !== 19) return '';
  const bon = Number(v.slice(11, 15)), bu = Number(v.slice(15, 19));
  return (v[10] === '2' ? '산' : '') + bon + (bu ? '-' + bu : '');
}
const toMan = (won) => { const n = Number(String(won ?? '').replace(/[^\d]/g, '')); return n ? Math.round(n / 10000) : null; };

function normalizeOnbid(it) {
  const ids = [it.onbidCltrno, it.onbidPbancNo, it.pbctNo, it.pbctCdtnNo];
  return {
    id: it.cltrMngNo,
    cdtn: it.pbctCdtnNo,
    name: it.onbidCltrNm,
    sido: it.lctnSdnm, sgg: it.lctnSggnm, emd: it.lctnEmdNm,
    bcode: String(it.ltnoPnu || '').slice(0, 10),
    jibun: jibunFromPnu(it.ltnoPnu),
    usageM: it.cltrUsgMclsCtgrNm, usageS: it.cltrUsgSclsCtgrNm,
    residential: it.cltrUsgMclsCtgrId === '10200',
    prpt: it.prptDivNm,
    appraisal: toMan(it.apslEvlAmt),
    minPrice: toMan(it.lowstBidPrcIndctCont), // 비공개면 null
    bldArea: Number(it.bldSqms) || null,
    landArea: Number(it.landSqms) || null,
    bidStart: onbidDate(it.cltrBidBgngDt),
    bidEnd: onbidDate(it.cltrBidEndDt),
    status: it.pbctStatNm,
    fails: Number(it.usbdNft) || 0,
    org: it.rqstOrgNm || it.orgNm,
    thumb: it.thnlImgUrlAdr || '',
    url: ids.every((x) => x != null && x !== '')
      ? `https://www.onbid.co.kr/op/cltrpbancinf/cltrdtl/CltrDtlController/mvmnCltrDtl.do?onbidCltrno=${ids[0]}&onbidPbancNo=${ids[1]}&pbctNo=${ids[2]}&pbctCdtnNo=${ids[3]}`
      : 'https://www.onbid.co.kr',
  };
}

async function fetchOnbid(env, ctx, q) {
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.local/onbid/${encodeURIComponent(JSON.stringify(q))}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit.json();

  const params = new URLSearchParams({
    resultType: 'json', pageNo: String(q.page), numOfRows: '100',
    prptDivCd: PRPT_DIV_ALL, pvctTrgtYn: q.pvct, dspsMthodCd: '0001', lctnSdnm: q.sido,
  });
  if (q.sgg) params.set('lctnSggnm', q.sgg);
  const key = env.DATA_GO_KR_KEY.includes('%') ? env.DATA_GO_KR_KEY : encodeURIComponent(env.DATA_GO_KR_KEY);
  const res = await fetch(`${ONBID_URL}?serviceKey=${key}&${params}`);
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error('온비드 오류: ' + (tag(text, ['returnAuthMsg', 'errMsg']) || `응답 ${res.status}`));
  }
  const head = data.header || data.result || {};
  let out;
  if (head.resultCode === '03') out = { total: 0, items: [] }; // NODATA
  else if (head.resultCode && head.resultCode !== '00') throw new Error(`온비드 오류 ${head.resultCode}: ${head.resultMsg || ''}`);
  else {
    const body = data.body || {};
    const raw = body.items?.item ?? body.items ?? [];
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    out = { total: Number(body.totalCount) || list.length, items: list.map(normalizeOnbid) };
  }
  ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(out), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=1800' },
  })));
  return out;
}

function cors(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim());
  return allowed.includes(origin) ? origin : null;
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    },
  });
}

export default {
  async fetch(request, env, ctx) {
    const origin = cors(request.headers.get('Origin') || '', env);
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: origin ? 204 : 403,
        headers: origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } : {},
      });
    }
    if (!origin) return json({ error: '허용되지 않은 사이트예요' }, 403, null);

    const url = new URL(request.url);
    if (!env.DATA_GO_KR_KEY) return json({ error: 'Worker에 DATA_GO_KR_KEY가 없어요' }, 500, origin);

    if (url.pathname === '/onbid') {
      const q = {
        sido: (url.searchParams.get('sido') || '').trim(),
        sgg: (url.searchParams.get('sgg') || '').trim(),
        page: Math.max(1, Math.min(200, Number(url.searchParams.get('page')) || 1)),
        pvct: url.searchParams.get('pvct') === 'Y' ? 'Y' : 'N',
      };
      if (!q.sido) return json({ error: '시도를 골라 주세요' }, 400, origin);
      try {
        return json({ ...q, ...(await fetchOnbid(env, ctx, q)) }, 200, origin);
      } catch (e) {
        return json({ error: e.message }, 502, origin);
      }
    }
    if (url.pathname !== '/trades') return json({ error: 'not found' }, 404, origin);

    const type = url.searchParams.get('type');
    const lawd = url.searchParams.get('lawd') || '';
    const n = Math.min(24, Math.max(1, Number(url.searchParams.get('months')) || 12));
    if (!ENDPOINTS[type]) return json({ error: 'type은 apt 또는 rh' }, 400, origin);
    if (!/^\d{5}$/.test(lawd)) return json({ error: '지역코드(5자리)가 필요해요' }, 400, origin);
    try {
      const lists = await Promise.all(months(n).map((ym) => fetchMonth(env, ctx, type, lawd, ym)));
      const trades = lists.flat().filter((t) => !t.cancelled && t.price > 0);
      trades.sort((a, b) => b.date.localeCompare(a.date));
      return json({ type, lawd, months: n, count: trades.length, trades }, 200, origin);
    } catch (e) {
      return json({ error: e.message }, 502, origin);
    }
  },
};
