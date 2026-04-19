// Background Service Worker - All-in-one (non-module)
// bcryptjs + Commerce API + Shopping API + Gemini + Prompt Templates

'use strict';

try {
  importScripts('../utils/bcryptjs.min.js');
} catch (e) {
  console.error('bcryptjs 로드 실패:', e);
}

try {
  importScripts('../utils/shortents-service-ext.js');
  importScripts('../utils/trend-prompt-engine.js');
} catch (e) {
  console.warn('Shortents/Trend 유틸 로드 실패:', e);
}

// bcryptjs 글로벌 참조
const bcryptjs = (typeof dcodeIO !== 'undefined' && dcodeIO.bcrypt) || (typeof bcrypt !== 'undefined' ? bcrypt : null);

// =============================================
// 네이버 커머스 API
// =============================================
let commerceAccessToken = null;
let commerceTokenExpiry = 0;
let commerceClientId = null;
let commerceClientSecret = null;

function setCommerceCredentials(id, secret) {
  commerceClientId = id;
  commerceClientSecret = secret;
  commerceAccessToken = null;
  commerceTokenExpiry = 0;
}

function hasCommerceCredentials() {
  return commerceClientId && commerceClientSecret && commerceClientId.length > 10 && commerceClientSecret.length > 10;
}

function generateCommerceSignature(timestamp) {
  if (!bcryptjs) throw new Error('bcryptjs 로드 실패');
  const password = `${commerceClientId}_${timestamp}`;
  const hashed = bcryptjs.hashSync(password, commerceClientSecret);
  return btoa(hashed);
}

async function getCommerceToken() {
  if (!hasCommerceCredentials()) throw new Error('커머스 API 자격 증명이 설정되지 않았습니다');
  if (commerceAccessToken && Date.now() < commerceTokenExpiry) return commerceAccessToken;

  const timestamp = Date.now();
  const signature = generateCommerceSignature(timestamp);
  const params = new URLSearchParams({
    client_id: commerceClientId,
    timestamp: timestamp.toString(),
    client_secret_sign: signature,
    grant_type: 'client_credentials',
    type: 'SELF'
  });

  const response = await fetch('https://api.commerce.naver.com/external/v1/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`토큰 발급 실패: ${text}`);
  }
  const json = await response.json();
  commerceAccessToken = json.access_token;
  commerceTokenExpiry = Date.now() + (json.expires_in * 1000) - 60000;
  return commerceAccessToken;
}

async function commerceAPI(method, apiPath, body) {
  const token = await getCommerceToken();
  const options = {
    method,
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }
  };
  if (body) options.body = JSON.stringify(body);
  const response = await fetch(`https://api.commerce.naver.com/external${apiPath}`, options);
  const data = await response.json().catch(() => response.text());
  return { status: response.status, data };
}

async function testCommerceConnection() {
  try {
    await getCommerceToken();
    const result = await commerceAPI('POST', '/v1/products/search', {});
    if (result.status === 200) {
      const count = result.data.contents?.length || 0;
      return { success: true, message: `연결 성공! 등록된 상품 ${count}개 확인` };
    }
    return { success: false, message: `API 오류: ${result.data.message || '알 수 없는 오류'}` };
  } catch (error) {
    return { success: false, message: error.message };
  }
}

async function getMyProducts(page, size) {
  const result = await commerceAPI('POST', '/v1/products/search', { page: page || 1, size: size || 100 });
  if (result.status === 200) return result.data.contents || [];
  throw new Error(result.data.message || '상품 목록 조회 실패');
}

async function getProductDetail(productNo) {
  const result = await commerceAPI('GET', `/v2/products/origin-products/${productNo}`);
  if (result.status === 200 && result.data.originProduct) {
    const product = result.data.originProduct;
    const images = product.images || {};
    return {
      productNo,
      name: product.name,
      salePrice: product.salePrice,
      representativeImage: images.representativeImage?.url,
      optionalImages: (images.optionalImages || []).map(img => img.url),
      allImages: [images.representativeImage?.url, ...(images.optionalImages || []).map(img => img.url)].filter(Boolean),
      detailContent: product.detailContent
    };
  }
  throw new Error(result.data.message || '상품 상세 조회 실패');
}

async function loadAllMyProducts(onProgress) {
  let allProducts = [];
  for (let page = 1; page <= 10; page++) {
    const pageProducts = await getMyProducts(page, 100);
    if (!pageProducts || pageProducts.length === 0) break;
    if (onProgress) onProgress(`페이지 ${page}: ${pageProducts.length}개`);

    const detailed = pageProducts.map(p => {
      const channel = p.channelProducts?.[0] || {};
      const options = p.optionInfo?.optionCombinations || [];
      return {
        originProductNo: p.originProductNo,
        channelProductNo: channel.channelProductNo || channel.productNo || null,
        name: channel.name || p.name || '',
        price: channel.salePrice || 0,
        image: channel.representativeImage?.url || '',
        statusType: channel.statusType || p.statusType || 'UNKNOWN',
        stockQuantity: p.stockQuantity ?? channel.stockQuantity ?? 0,
        regDate: channel.regDate || p.regDate || null,
        optionStocks: options.map(o => ({
          name: [o.optionName1, o.optionName2, o.optionName3].filter(Boolean).join('/'),
          stock: o.stockQuantity || 0
        }))
      };
    });
    allProducts = allProducts.concat(detailed);
    await new Promise(r => setTimeout(r, 500));
  }
  return allProducts;
}

// =============================================
// 네이버 쇼핑 API
// =============================================
const SHOPPING_CLIENT_ID = 'A_9KFJQ5Jjy0isNXT_g_';
const SHOPPING_CLIENT_SECRET = '44W8fugIUm';

async function searchShoppingProducts(query, display) {
  const url = `https://openapi.naver.com/v1/search/shop.json?query=${encodeURIComponent(query)}&display=${display || 5}`;
  const response = await fetch(url, {
    credentials: 'omit',
    headers: {
      'X-Naver-Client-Id': SHOPPING_CLIENT_ID,
      'X-Naver-Client-Secret': SHOPPING_CLIENT_SECRET
    }
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`쇼핑 API 오류: ${response.status} - ${errText.substring(0, 100)}`);
  }
  const data = await response.json();
  return data.items || [];
}

// =============================================
// Gemini API
// =============================================
async function generateGeminiContent(apiKey, prompt, model) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model || 'gemini-2.0-flash'}:generateContent?key=${apiKey}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.9, topP: 0.95, maxOutputTokens: 4096 }
    })
  });
  if (!response.ok) throw new Error(`Gemini API 오류: ${response.status} ${response.statusText}`);
  const data = await response.json();
  const aiText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!aiText) throw new Error('AI 응답이 비어있습니다');

  const jsonMatch = aiText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('AI 응답에서 JSON을 찾을 수 없습니다');
  try {
    return JSON.parse(jsonMatch[0]);
  } catch (e) {
    const fixed = jsonMatch[0].replace(/,\s*}/g, '}').replace(/,\s*]/g, ']');
    return JSON.parse(fixed);
  }
}

// =============================================
// 프롬프트 템플릿 (간략화)
// =============================================
function createProductPrompt(product, keyword, style) {
  const productName = (product.title || product.name || '').replace(/<[^>]*>/g, '');
  const price = Number(product.lprice || product.price || 0).toLocaleString();
  const mallName = product.mallName || '스마트스토어';
  const shortName = productName.split(' ').slice(0, 3).join(' ');
  const styleGuides = _getStyleGuides();
  const styleDesc = styleGuides[style] || styleGuides['purchase-review'];

  return `당신은 월 방문자 10만 이상의 네이버 인플루언서 블로거입니다.
아래 상품을 실제로 사용해본 사람처럼 고품질 리뷰 글을 작성하세요.

[상품 정보]
상품명: ${productName}
가격: ${price}원
판매처: ${mallName}
메인 키워드: ${keyword || shortName}

[글쓰기 스타일]
${styleDesc}

[핵심 규칙]
- 상품명 "${shortName}"은 전체 글에서 3회 이내로 자연스럽게 언급
- 나머지는 "이 제품" "요 아이" 같은 대명사 활용
- 실제 사용 경험처럼: 구매 계기, 배송, 개봉, 사용감, 장단점, 총평
- 단점도 1~2개 솔직하게 언급 (신뢰도 UP)
- 가격 대비 만족도, 재구매 의사 필수 언급

${_getWritingRules()}

반드시 아래 JSON 형식으로만 응답:
{
  "title": "블로그 제목 (이모지 1~2개, 22자 이내)",
  "sections": [
    { "subtitle": "소제목1", "body": "본문1 (500~800자)" },
    { "subtitle": "소제목2", "body": "본문2 (500~800자)" },
    { "subtitle": "소제목3", "body": "본문3 (500~800자)" },
    { "subtitle": "소제목4", "body": "본문4 (400~600자)" }
  ],
  "hashtags": "#태그1 #태그2 #태그3 #태그4 #태그5 #태그6 #태그7 #태그8"
}`;
}

function buildTrendPrompt({ title, content, category, keyword, sourceUrl, style }) {
  const styleGuides = _getStyleGuides();
  const styleDesc = styleGuides[style] || styleGuides['expert-info'];

  return `당신은 월 방문자 10만 이상의 네이버 인플루언서 블로거입니다.
아래 뉴스 기사를 바탕으로 독자가 끝까지 읽고 공유하고 싶은 고품질 블로그 글을 작성하세요.

[원문 기사]
제목: ${title}
내용: ${(content || '').substring(0, 3000)}
카테고리: ${category || '일반'}
핵심 키워드: ${keyword || ''}

[글쓰기 스타일]
${styleDesc}

${_getWritingRules()}

반드시 아래 JSON 형식으로만 응답:
{
  "title": "블로그 제목 (이모지 1~2개, 22자 이내, 클릭 유도)",
  "sections": [
    { "subtitle": "소제목1 (이모지+핵심 키워드)", "body": "본문1 (500~800자)" },
    { "subtitle": "소제목2", "body": "본문2 (500~800자)" },
    { "subtitle": "소제목3", "body": "본문3 (500~800자)" },
    { "subtitle": "소제목4", "body": "본문4 (400~600자, 마무리)" }
  ],
  "hashtags": "#해시태그1 #해시태그2 #해시태그3 #해시태그4 #해시태그5 #해시태그6 #해시태그7 #해시태그8"
}`;
}

function buildProductTrendPrompt({ title, content, category, keyword, sourceUrl, product, style }) {
  const styleGuides = _getStyleGuides();
  const styleDesc = styleGuides[style] || styleGuides['visit-review'];
  const productName = product.name || product.title || '';
  const productPrice = product.price ? Number(product.price).toLocaleString() + '원' : '';
  const productLink = product.link || '';

  return `당신은 월 방문자 10만 이상의 네이버 인플루언서 블로거입니다.
트렌드 뉴스를 소재로 시작하되, 읽는 사람이 자연스럽게 상품에 관심을 갖도록 유도하는 고품질 글을 작성하세요.

[트렌드 기사 원문]
제목: ${title}
내용: ${(content || '').substring(0, 2500)}
카테고리: ${category || '일반'}

[홍보할 상품]
상품명: ${productName}
가격: ${productPrice}
구매링크: ${productLink}
상품이미지: ${product.image || ''}

[자연스러운 상품 연결 전략 — 반드시 따를 것]
1단계(섹션1~2): 트렌드 뉴스 내용을 깊이있게 분석. 상품 언급 절대 금지.
2단계(섹션3): 뉴스 주제에서 자연스럽게 파생되는 니즈/고민을 제기하며 상품 카테고리 언급 시작.
  - 예: "이런 트렌드를 보니까 요즘 ~에 대한 관심이 높아지고 있는데요"
3단계(섹션4): 본인 경험담처럼 상품을 소개.
  - 예: "저도 최근에 써보고 있는데, 솔직히 가격 대비 만족도가 꽤 높더라고요"
  - 상품명 "${productName}" 전체 글에서 2~3회만 자연스럽게 언급
  - 마지막은 "궁금하신 분은 글 하단 추천 상품을 참고해 주세요"처럼만 유도 (URL·마크다운·smartstore 주소는 본문에 쓰지 말 것)

[절대 금지]
- "광고" "협찬" "이 글은 ~와 관련없지만" 같은 문구
- 노골적 판매 문구 ("지금 바로 구매!" "한정 특가!")
- 기사 내용과 무관한 억지 연결
- 상품만 나열하는 카탈로그식 글

[글쓰기 스타일]
${styleDesc}

${_getWritingRules()}

반드시 아래 JSON 형식으로만 응답:
{
  "title": "블로그 제목 (이모지 1~2개, 22자 이내)",
  "sections": [
    { "subtitle": "소제목1 (트렌드 분석)", "body": "본문1 (500~800자, 뉴스 심층 분석)" },
    { "subtitle": "소제목2 (트렌드 확장)", "body": "본문2 (500~800자, 관련 정보/의견)" },
    { "subtitle": "소제목3 (니즈 연결)", "body": "본문3 (500~800자, 고민→관심 유도)" },
    { "subtitle": "소제목4 (경험+추천)", "body": "본문4 (500~700자, 상품 자연 소개+링크)" }
  ],
  "hashtags": "#태그1 #태그2 #태그3 #태그4 #태그5 #태그6 #태그7 #태그8"
}`;
}

function buildLocalBizTrendPrompt({ title, content, category, keyword, sourceUrl, localBiz, style }) {
  const styleGuides = _getStyleGuides();
  const styleDesc = styleGuides[style] || styleGuides['local-guide'];
  const industryNames = {
    restaurant: '음식점/카페', beauty: '미용/뷰티', health: '병원/건강', fitness: '피트니스/스포츠',
    education: '교육/학원', pet: '반려동물', interior: '인테리어/가구', auto: '자동차/정비',
    travel: '여행/숙박', fashion: '패션/의류', digital: '디지털/IT', kids: '육아/키즈',
    wedding: '웨딩/행사', legal: '법률/세무', realestate: '부동산', cleaning: '청소/세탁',
    flower: '꽃/선물', photo: '사진/영상', music: '음악/공연', food_delivery: '배달/푸드',
    consulting: '컨설팅', other: '기타'
  };

  return `당신은 월 방문자 10만 이상의 네이버 인플루언서 블로거입니다.
트렌드 뉴스를 소재로 시작하되, 지역 업체/자영업자의 서비스로 자연스럽게 연결하는 고품질 글을 작성하세요.

[트렌드 기사 원문]
제목: ${title}
내용: ${(content || '').substring(0, 2500)}
카테고리: ${category || '일반'}

[홍보할 업체 정보]
업체명: ${localBiz.name}
업종: ${industryNames[localBiz.industry] || localBiz.industry || '기타'}
설명: ${localBiz.description}
연락처/주소: ${localBiz.contact || '정보 없음'}
홈페이지: ${localBiz.link || '없음'}
강조 키워드: ${localBiz.keywords || ''}

[자연스러운 업체 연결 전략]
1단계(섹션1~2): 트렌드 뉴스를 깊이있게 분석하고 독자 공감 유도. 업체 언급 금지.
2단계(섹션3): 뉴스 주제와 연관된 일상 경험담 → "${localBiz.name}" 방문/이용 경험으로 자연 전환
  - "${industryNames[localBiz.industry] || '기타'}" 업종 특성을 살려서 연결
  - "그러고 보니 얼마 전에 ~했는데요" "이 뉴스 보고 떠오른 곳이 있어요" 식
3단계(섹션4): 업체 상세 소개 + 연락처/위치 안내 + 추천 마무리
  - 주소: ${localBiz.contact || ''}
  - 링크: ${localBiz.link || ''}
  - "가보실 분들은 여기로 문의하세요~" 식으로 자연스럽게

[절대 금지]
- "광고입니다" "협찬" 같은 문구
- 갑작스러운 업체 소개 ("갑자기 주제가 바뀌는데...")
- 기사 내용을 무시한 채 업체만 소개

[글쓰기 스타일]
${styleDesc}

${_getWritingRules()}

반드시 아래 JSON 형식으로만 응답:
{
  "title": "블로그 제목 (이모지 1~2개, 22자 이내)",
  "sections": [
    { "subtitle": "소제목1", "body": "본문1 (500~800자, 뉴스 분석)" },
    { "subtitle": "소제목2", "body": "본문2 (500~800자, 확장/공감)" },
    { "subtitle": "소제목3", "body": "본문3 (500~800자, 경험→업체 연결)" },
    { "subtitle": "소제목4", "body": "본문4 (400~600자, 업체 상세+마무리)" }
  ],
  "hashtags": "#태그1 #태그2 #태그3 #태그4 #태그5 #태그6 #태그7 #태그8"
}`;
}

function _getStyleGuides() {
  return {
    'visit-review': `[방문 후기형] 실제 방문한 사람의 생생한 후기.
구성: 방문 계기 → 도착/첫인상 → 체험(메뉴/서비스) → 총평+팁
- "여기 진짜 대박이에요" "솔직히 기대 안했는데" 같은 리얼 감탄
- 오감 묘사 필수 (맛, 향, 인테리어, 분위기, 직원 친절도)
- 구체적 수치: 가격, 대기시간, 메뉴명, 위치 설명`,
    'purchase-review': `[구매 후기형] 실제 구매자의 솔직한 리뷰.
구성: 구매 계기/고민 → 언박싱/첫인상 → 1주일 사용기 → 장단점 총평
- "처음엔 반신반의했는데" "써보니까 진짜~" 같은 진솔한 톤
- 비포/애프터 변화 묘사, 다른 제품과 미묘한 비교
- 가격 대비 만족도, 재구매 의사 명시`,
    'experience': `[체험 스토리형] 일상 속 자연스러운 경험담.
구성: 그날의 상황 설명 → 발견/체험 과정 → 느낀 점 → 다음 계획
- "어제 퇴근길에 우연히~" "주말에 심심해서~" 같은 자연스러운 시작
- 시간순 전개, 감정 변화 묘사, 사진 찍듯 장면 묘사`,
    'expert-info': `[전문가 정보형] 해당 분야 전문가처럼 팩트 중심 분석.
구성: 핵심 이슈 요약 → 배경/원인 분석 → 전문가 시각 해석 → 전망/조언
- 수치, 통계, 출처를 적극 활용
- "~에 따르면" "전문가들은 ~라고 분석합니다" 같은 신뢰감 있는 톤
- 독자가 실생활에 적용할 수 있는 구체적 팁 필수`,
    'how-to': `[꿀팁/하우투형] 독자가 바로 따라할 수 있는 실용 가이드.
구성: 문제 제기 → 핵심 팁 3~5개 → 실전 적용법 → 주의사항
- "이것만 알면 끝!" "5분이면 되는" 같은 명쾌한 구성
- 단계별 넘버링, 각 팁마다 "왜 효과적인지" 이유 설명
- 실패 사례도 함께 언급하면 신뢰도 UP`,
    'compare': `[비교 분석형] 여러 옵션을 공정하게 비교 후 결론.
구성: 비교 대상 소개 → 항목별 비교(가격/품질/편의성) → 상황별 추천 → 최종 결론
- "A vs B, 뭐가 더 나을까?" 구조
- 각 항목에 별점/점수 부여, 한눈에 보이는 비교
- 결론은 확실하게 ("저라면 ~를 선택합니다")`,
    'trend-report': `[트렌드 리포트형] 최신 트렌드를 데이터 기반으로 분석.
구성: 트렌드 현황 → 왜 뜨는지 원인 분석 → 실제 사례 → 앞으로 전망
- "2025년 가장 핫한~" "MZ세대가 열광하는~" 같은 시의성
- 검색 트렌드, SNS 언급량 등 수치 활용
- 국내외 사례 비교, 전문가 의견 인용`,
    'daily-story': `[일상 에세이형] 따뜻하고 편안한 일기체 글.
구성: 그날의 풍경/기분 → 에피소드 전개 → 깨달음/감상 → 독자에게 한마디
- "오늘 하루가 특별했던 이유" 같은 감성적 시작
- 디테일한 감각 묘사, 혼잣말 스타일
- 짧은 문장+여백으로 호흡 조절`,
    'recommend': `[추천 리스트형] TOP N 형식의 베스트 추천.
구성: 선정 기준 설명 → 각 추천 항목 (이유+디테일) → 총정리
- "놓치면 후회할 TOP 5" "전문가가 뽑은 BEST" 구조
- 각 항목마다 추천 이유, 가격, 구매처 등 구체 정보
- 랭킹 형식이지만 나열식 X, 스토리텔링으로`,
    'before-after': `[비포-애프터형] 변화 전후를 극적으로 대비.
구성: 변화 전 상태(고민) → 계기/결심 → 과정 → 놀라운 변화 결과
- "한 달 전만 해도..." → "지금은 완전 달라졌어요"
- 구체적 수치 변화, 사진 묘사, 감정 변화
- 독자도 할 수 있다는 동기부여 마무리`,
    'problem-solve': `[고민 해결형] 독자의 고민을 정확히 짚고 해결책 제시.
구성: 고민 공감 → 원인 분석 → 해결책 3가지 → 실행 가이드
- "혹시 이런 고민 있으신가요?" 시작
- 독자가 "맞아 나도!" 할 수 있는 구체적 상황 묘사
- 해결책은 당장 실천 가능한 것 위주`,
    'seasonal': `[시즌/이벤트형] 계절이나 시즌에 맞춘 시의성 있는 글.
구성: 시즌 분위기 묘사 → 이 시기에 필요한 것 → 추천/팁 → 마무리
- "벚꽃 시즌 맞이~" "연말 준비~" 같은 시의성
- 계절감을 오감으로 표현, 시즌 한정 정보 강조`,
    'local-guide': `[지역 가이드형] 동네/지역 전문가의 로컬 소개.
구성: 지역 소개 → 핫플/맛집/명소 → 코스 추천 → 꿀팁
- "이 동네 10년 토박이가 알려주는" 느낌
- 주소, 영업시간, 가격대 등 실용 정보 필수
- 관광객 코스 vs 현지인 코스 구분`,
    'qna': `[Q&A형] 자주 묻는 질문 5~6개로 궁금증 해결.
구성: Q1~Q5 질문+답변, 보너스 팁
- Q는 독자 입장의 자연스러운 질문
- A는 경험 기반의 상세한 답변 (200~300자)
- 마지막 Q는 "결론적으로 추천하나요?" 식`,
    'storytelling': `[스토리텔링형] 기승전결이 있는 이야기 구조.
구성: 흥미로운 도입(훅) → 사건 전개 → 클라이맥스 → 깨달음/교훈
- 소설처럼 몰입감 있는 전개
- 대화체 삽입으로 생동감
- 반전이나 의외의 결말로 공유 욕구 자극`,
    'tip-sharing': `[꿀팁 공유형] "나만 알고 싶은" 실속 정보 공유.
구성: 꿀팁 발견 계기 → 핵심 팁 상세 → 실제 적용 후기 → 추가 팁
- "아는 사람만 아는" "직원이 몰래 알려준" 같은 희소성
- 구체적 방법, 정확한 절차 설명
- 돈/시간 절약 효과를 수치로 제시`
  };
}

function _getWritingRules() {
  return `[필수 글쓰기 규칙 — 반드시 모두 지킬 것]
1. 각 섹션 본문은 최소 500자, 최대 800자. 절대 300자 미만 금지.
2. 한 문단은 2~3문장으로 끊고, 문단 사이에 빈 줄로 가독성 확보.
3. 이모지는 소제목에 1개, 본문에서 핵심 포인트마다 1~2개 (과하지 않게).
4. "~요" "~죠" "~는데요" "~거든요" 같은 친근한 블로거 존댓말.
5. 첫 문장에서 독자의 관심을 확 잡기: 질문, 놀라운 사실, 공감 포인트.
6. 구체적 수치/이름/장소를 사용해 신뢰감 부여 (대충 넘기지 말 것).
7. 각 섹션 마지막에 다음 섹션으로의 자연스러운 연결 문장.
8. 해시태그는 검색 유입용 8개: 대표 키워드 3 + 세부 키워드 3 + 감성 태그 2.
9. 독자가 "나한테도 해당되는 이야기"라고 느끼게 공감 포인트 삽입.
10. 결론에서는 반드시 독자에게 행동 유도 (댓글, 공유, 방문 등).
11. 네이버 검색 최적화: 제목과 소제목에 핵심 키워드 자연 포함.
12. 단순 정보 나열 금지. 반드시 본인의 경험/의견/분석을 섞을 것.
13. 스마트스토어·구매 URL은 본문(sections의 body)에 넣지 마세요. 마크다운 링크 [텍스트](URL) 금지. https://smartstore.naver.com/ 로 시작하는 URL도 본문에 쓰지 마세요. 상품 언급은 일반 문장으로만 하고, 링크는 시스템이 별도 처리합니다.
14. 글 제목(title)에는 홍보 상품명·업체명·브랜드명을 절대 넣지 마세요. 제목은 뉴스/트렌드/키워드 주제만 반영합니다. 상품·업체 홍보는 본문 후반에서만 자연스럽게 연결합니다.
15. 본문에 넣을 사진 위치는 {IMAGE_1}, {IMAGE_2} 같은 플레이스홀더로만 표시하고, 실제 URL이나 HTML img 태그는 넣지 마세요.`;
}

// =============================================
// 사이드패널 열기 설정
// =============================================
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// =============================================
// 상태
// =============================================
let isPublishing = false;
let shouldStop = false;

// =============================================
// 메시지 핸들러
// =============================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse).catch(err => {
    sendResponse({ success: false, error: err.message });
  });
  return true;
});

async function handleMessage(message, sender) {
  const { action, data } = message;

  switch (action) {
    case 'save-settings': {
      await chrome.storage.local.set({ settings: data });
      if (data.commerceId && data.commerceSecret) {
        setCommerceCredentials(data.commerceId, data.commerceSecret);
      }
      return { success: true };
    }

    case 'load-settings': {
      const result = await chrome.storage.local.get('settings');
      const settings = result.settings || {};
      if (settings.commerceId && settings.commerceSecret) {
        setCommerceCredentials(settings.commerceId, settings.commerceSecret);
      }
      return { success: true, settings };
    }

    case 'test-commerce': {
      if (!hasCommerceCredentials()) return { success: false, message: '커머스 API 자격 증명을 먼저 설정해주세요' };
      return await testCommerceConnection();
    }

    case 'load-products': {
      try {
        const products = await loadAllMyProducts(msg => broadcastLog(msg, 'info'));
        const saleCount = products.filter(p => p.statusType === 'SALE').length;
        broadcastLog(`총 ${products.length}개 (판매중: ${saleCount}개)`, 'success');
        return { success: true, products };
      } catch (error) {
        return { success: false, error: error.message, products: [] };
      }
    }
    case 'get-my-products': {
      try {
        const products = await loadAllMyProducts(msg => broadcastLog(msg, 'info'));
        return { success: true, products };
      } catch (error) {
        return { success: false, error: error.message, products: [] };
      }
    }

    case 'get-product-detail': {
      try {
        const detail = await getProductDetail(data.productNo);
        return { success: true, detail };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'search-shopping': {
      try {
        const items = await searchShoppingProducts(data.query, data.display || 10);
        return { success: true, items };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'generate-content': {
      if (!data.geminiKey) return { success: false, error: 'Gemini API 키가 설정되지 않았습니다' };
      try {
        const prompt = createProductPrompt(data.product, data.keyword, data.style);
        const content = await generateGeminiContent(data.geminiKey, prompt);
        return { success: true, content };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'publish-to-blog': {
      try {
        const content = data.content || {};
        const tags = String(content.hashtags || '')
          .replace(/#/g, '')
          .split(/[\s,]+/)
          .filter(Boolean);
        return await executeBlogPost(
          {
            title: content.title || '',
            sections: content.sections || [],
            hashtags: content.hashtags || '',
            productLink: data.productLink || content.productLink || '',
            productTitle: data.productTitle || content.productTitle || '',
            productImage: data.productImage || content.productImage || '',
            promoType: data.promoType || 'none',
            localBiz: data.localBiz || null,
            imageUrls: Array.isArray(data.imageUrls)
              ? data.imageUrls
              : (data.imageUrl ? [data.imageUrl] : []),
            extraImageDataUrls: Array.isArray(data.extraImageDataUrls) ? data.extraImageDataUrls.filter(Boolean) : []
          },
          {
            categoryId: data.categoryId || '',
            tags,
            scheduleDate: data.scheduleDate || '',
            scheduleDay: data.scheduleDay || '',
            scheduleMonthDiff: data.scheduleMonthDiff || 0,
            scheduleHour: data.scheduleHour || '',
            scheduleMinute: data.scheduleMinute || data.scheduleMin || ''
          }
        );
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'execute-blog-post': {
      const postData = message.postData || data?.postData || {};
      const publishOptions = message.publishOptions || data?.publishOptions || {};
      return await executeBlogPost(postData, publishOptions);
    }

    case 'get-blog-categories': {
      const tabs = await chrome.tabs.query({ url: 'https://blog.naver.com/*' });
      const editor = tabs.find(t => t.url?.includes('postwrite'));
      if (!editor) return { success: false, error: '에디터 탭 없음' };
      try {
        await chrome.scripting.executeScript({ target: { tabId: editor.id }, files: ['content-scripts/blog-editor.js'] });
      } catch (e) {
        // no-op: already injected
      }
      await sleep(500);
      return await getCategories(editor.id);
    }

    case 'batch-publish': {
      return await handleBatchPublish(data);
    }

    case 'stop-publish': {
      shouldStop = true;
      return { success: true };
    }

    case 'fetch-shortents': {
      try {
        if (typeof fetchShortentsSection !== 'function') {
          return { success: false, error: 'shortents 유틸이 로드되지 않았습니다' };
        }
        const result = await fetchShortentsSection(data.category);
        return { success: true, items: result.items };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'fetch-news-ranking': {
      try {
        const payload = data || {};
        const { url, type } = payload;

        const response = await fetch(url, {
          credentials: 'omit',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept': 'text/html,application/xhtml+xml',
            'Accept-Language': 'ko-KR,ko;q=0.9'
          }
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        let html;
        if (type === 'nate') {
          const buffer = await response.arrayBuffer();
          html = new TextDecoder('euc-kr').decode(buffer);
        } else {
          html = await response.text();
        }

        let items = [];
        if (type === 'nate') {
          items = parseNateRanking(html);
        } else if (type === 'naver-press') {
          items = parseNaverPressRanking(html);
        }

        const needImage = items.filter(it => !it.image).slice(0, 10);
        const imagePromises = needImage.map(async (item) => {
          try {
            const r = await fetch(item.url, {
              credentials: 'omit',
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
            });
            if (!r.ok) return;
            let h;
            if (item.url.includes('nate.com')) {
              const buf = await r.arrayBuffer();
              h = new TextDecoder('euc-kr').decode(buf);
            } else {
              h = await r.text();
            }
            const ogMatch = h.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
              h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
            if (ogMatch) item.image = ogMatch[1];
          } catch (e) { /* ignore */ }
        });
        await Promise.allSettled(imagePromises);

        return { success: true, items };
      } catch (error) {
        return { success: false, error: error.message, items: [] };
      }
    }

    case 'search-naver-blog': {
      try {
        const keyword = String((data || {}).keyword || '').trim();
        if (!keyword) {
          return { success: false, error: '키워드 없음', items: [] };
        }

        const items = await searchNaverBlogPostsMobile(keyword);
        return {
          success: items.length > 0,
          items,
          error: items.length ? undefined : '블로그 포스트(제목 확보)를 찾지 못했습니다'
        };
      } catch (error) {
        return { success: false, error: error.message, items: [] };
      }
    }

    case 'fetch-article': {
      try {
        const article = await fetchArticlePage(data.url);
        return { success: true, article };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'collect-articles': {
      try {
        if (typeof fetchShortentsSection !== 'function') {
          return { success: false, error: 'shortents 유틸이 로드되지 않았습니다' };
        }
        const config = data.config || {};
        const allItems = [];

        const categoryMap = {
          entertainment: { count: config.entertainmentCount || 0 },
          sports: { count: config.sportsCount || 0 },
          economy: { count: config.economyCount || 0 }
        };

        for (const [cat, info] of Object.entries(categoryMap)) {
          if (info.count <= 0) continue;
          try {
            const result = await fetchShortentsSection(cat);
            const items = (result.items || []).slice(0, info.count);
            items.forEach(item => {
              allItems.push({
                id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).substr(2),
                category: cat,
                title: item.title || '',
                excerpt: item.content || item.summary || '',
                sourceUrl: item.url || item.link || '',
                keyword: item.keyword || '',
                imageKeywords: (item.title || '').replace(/[\[\]【】\(\)「」]/g, ' ').split(/\s+/).filter(w => w.length >= 2).slice(0, 3).join(', '),
                localImages: [],
                selected: true,
                status: 'draft'
              });
            });
          } catch (e) {
            console.warn(`[collect] ${cat} 수집 실패:`, e.message);
          }
        }

        if (config.blogCount > 0 && config.blogUrl) {
          try {
            const article = await fetchArticlePage(config.blogUrl);
            allItems.push({
              id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).substr(2),
              category: 'blog',
              title: article.title,
              excerpt: (article.description || article.content || '').substring(0, 300),
              sourceUrl: article.url,
              keyword: article.keyword || '',
              imageKeywords: article.keyword || '',
              localImages: [],
              selected: true,
              status: 'draft'
            });
          } catch (e) {
            console.warn('[collect] 블로그 수집 실패:', e.message);
          }
        }

        if (config.keywordCount > 0 && config.keyword) {
          try {
            const searchUrl = `https://m.search.naver.com/search.naver?where=news&query=${encodeURIComponent(config.keyword)}&sm=tab_opt&sort=1`;
            const resp = await fetch(searchUrl, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Accept-Language': 'ko-KR,ko;q=0.9'
              }
            });
            const html = await resp.text();
            const newsPattern = /<a[^>]+class=["'][^"']*news_tit[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
            let match;
            let kwCount = 0;
            while ((match = newsPattern.exec(html)) !== null && kwCount < config.keywordCount) {
              const newsUrl = match[1];
              const newsTitle = match[2].replace(/<[^>]+>/g, '').trim();
              if (newsTitle) {
                allItems.push({
                  id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).substr(2),
                  category: 'keyword',
                  title: decodeHtmlEntities(newsTitle),
                  excerpt: '',
                  sourceUrl: newsUrl,
                  keyword: config.keyword,
                  imageKeywords: config.keyword,
                  localImages: [],
                  selected: true,
                  status: 'draft'
                });
                kwCount++;
              }
            }
          } catch (e) {
            console.warn('[collect] 키워드 수집 실패:', e.message);
          }
        }

        return { success: true, items: allItems, totalCount: allItems.length };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'enrich-article': {
      try {
        const article = await fetchArticlePage(data.url);
        return {
          success: true,
          title: article.title,
          excerpt: (article.description || article.content || '').substring(0, 500),
          content: article.content,
          image: article.image,
          keyword: article.keyword
        };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'generate-trend-content': {
      if (!data.geminiKey) return { success: false, error: 'Gemini API 키가 설정되지 않았습니다' };
      try {
        if (typeof buildTrendPrompt !== 'function') {
          return { success: false, error: '트렌드 프롬프트 유틸이 로드되지 않았습니다' };
        }
        const mode = data.mode || 'trend-only';
        let prompt;

        if (mode === 'product-trend' && data.promoProduct) {
          prompt = buildProductTrendPrompt({
            title: data.article.title,
            content: data.article.content,
            category: data.category,
            keyword: data.article.keyword,
            sourceUrl: data.article.url,
            product: data.promoProduct,
            style: data.style || 'review'
          });
        } else if (mode === 'local-biz' && data.localBiz) {
          prompt = buildLocalBizTrendPrompt({
            title: data.article.title,
            content: data.article.content,
            category: data.category,
            keyword: data.article.keyword,
            sourceUrl: data.article.url,
            localBiz: data.localBiz,
            style: data.style || 'review'
          });
        } else {
          prompt = buildTrendPrompt({
            title: data.article.title,
            content: data.article.content,
            category: data.category,
            keyword: data.article.keyword,
            sourceUrl: data.article.url,
            style: data.style || 'expert-info'
          });
        }

        const content = await generateGeminiContent(data.geminiKey, prompt);

        // 모드별 상품 정보 추가
        if (mode === 'product-trend' && data.promoProduct) {
          content.productLink = data.promoProduct.link || '';
          content.productTitle = data.promoProduct.name || '';
          if (data.promoProduct.image) {
            content.imageUrls = [data.promoProduct.image];
          }
        } else if (mode === 'local-biz' && data.localBiz) {
          content.productLink = data.localBiz.link || '';
          content.productTitle = data.localBiz.name || '';
        }

        stripSmartstoreMarkdownFromTrendContent(content);

        return { success: true, content };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    // ═══════════════════════════════════════
    // 외부 이미지 fetch (CORS 우회)
    // ═══════════════════════════════════════
    case 'fetch-external-image': {
      try {
        const imageUrl = data.url;
        if (!imageUrl) return { success: false, error: 'URL 없음' };

        const response = await fetch(imageUrl, {
          credentials: 'omit',
          redirect: 'follow',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          }
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const blob = await response.blob();
        const arrayBuffer = await blob.arrayBuffer();
        const bytes = Array.from(new Uint8Array(arrayBuffer));
        const contentType = response.headers.get('content-type') || blob.type || 'image/jpeg';

        return { success: true, bytes, contentType };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    // ═══════════════════════════════════════
    // URL에서 OG 메타 파싱 (범용)
    // ═══════════════════════════════════════
    case 'fetch-og-meta': {
      try {
        const targetUrl = data.url;
        if (!targetUrl) return { success: false, error: 'URL 없음' };

        const response = await fetch(targetUrl, {
          credentials: 'omit',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept': 'text/html,application/xhtml+xml',
            'Accept-Language': 'ko-KR,ko;q=0.9'
          }
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        let html;
        if (targetUrl.includes('nate.com')) {
          const buf = await response.arrayBuffer();
          html = new TextDecoder('euc-kr', { fatal: false }).decode(buf);
        } else {
          html = await response.text();
        }

        const ogImage = (html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
                         html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) || [])[1] || '';
        const ogTitle = (html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
                         html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i) || [])[1] || '';
        const ogDesc = (html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ||
                        html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i) || [])[1] || '';

        return {
          success: true,
          ogImage: decodeHtmlEntities(ogImage),
          ogTitle: decodeHtmlEntities(ogTitle),
          ogDescription: decodeHtmlEntities(ogDesc)
        };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    // ═══════════════════════════════════════
    // 스마트스토어 상품 정보 (쇼핑API + OG 폴백)
    // ═══════════════════════════════════════
    case 'fetch-smartstore-product': {
      try {
        const productUrl = data.url || '';
        const productName = data.name || '';
        let image = '', title = '', description = '', price = '';

        if (productName) {
          try {
            const items = await searchShoppingProducts(productName, 3);
            if (items.length > 0) {
              const best = items[0];
              image = best.image || '';
              title = (best.title || '').replace(/<[^>]*>/g, '');
              price = best.lprice || '';
              description = `${title} - ${Number(price).toLocaleString()}원`;
            }
          } catch (e) {
            console.warn('[smartstore] 쇼핑API 실패:', e.message);
          }
        }

        if (!image && productUrl) {
          try {
            const mobileUrl = productUrl.replace('smartstore.naver.com', 'm.smartstore.naver.com');
            const resp = await fetch(mobileUrl, {
              credentials: 'omit',
              headers: {
                'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15',
                'Accept': 'text/html'
              }
            });
            if (resp.ok) {
              const html = await resp.text();
              const ogImg = (html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || [])[1];
              const ogTit = (html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || [])[1];
              const ogDsc = (html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) || [])[1];
              if (ogImg) image = image || decodeHtmlEntities(ogImg);
              if (ogTit) title = title || decodeHtmlEntities(ogTit);
              if (ogDsc) description = description || decodeHtmlEntities(ogDsc);

              const phinf = html.match(/https:\/\/shop-phinf\.pstatic\.net[^"'\s)]+/g) || [];
              if (!image && phinf.length > 0) image = phinf[0];
            }
          } catch (e) {
            console.warn('[smartstore] OG 파싱 실패:', e.message);
          }
        }

        return {
          success: !!image || !!title,
          image, title, description, price,
          url: productUrl
        };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    // ═══════════════════════════════════════
    // 네이버 블로그 검색 API
    // ═══════════════════════════════════════
    case 'search-naver-blog-api': {
      try {
        const keyword = String((data || {}).keyword || '').trim();
        if (!keyword) return { success: false, error: '키워드 없음', items: [] };

        const url = `https://openapi.naver.com/v1/search/blog.json?query=${encodeURIComponent(keyword)}&display=${data.display || 10}&sort=sim`;
        const response = await fetch(url, {
          credentials: 'omit',
          headers: {
            'X-Naver-Client-Id': SHOPPING_CLIENT_ID,
            'X-Naver-Client-Secret': SHOPPING_CLIENT_SECRET
          }
        });
        if (!response.ok) throw new Error(`블로그 API 오류: ${response.status}`);
        const result = await response.json();
        const items = (result.items || []).map(item => ({
          title: decodeHtmlEntities((item.title || '').replace(/<[^>]*>/g, '')),
          description: decodeHtmlEntities((item.description || '').replace(/<[^>]*>/g, '')),
          link: item.link || '',
          bloggerName: item.bloggername || '',
          postdate: item.postdate || ''
        }));
        return { success: true, items };
      } catch (error) {
        return { success: false, error: error.message, items: [] };
      }
    }

    case 'detect-blog-id': {
      try {
        const blogId = await detectBlogIdFromNaver();
        if (blogId) {
          return { success: true, blogId };
        }
        return { success: false, error: '블로그 ID를 자동 감지할 수 없습니다' };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    case 'publish-bundle': {
      try {
        if (typeof buildTrendPrompt !== 'function') {
          return { success: false, error: '트렌드 프롬프트 유틸이 로드되지 않았습니다' };
        }
        const items = data.items || [];
        const options = data.options || {};
        const results = [];
        const intervalMs = (options.intervalMinutes || 5) * 60 * 1000;

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          broadcastLog(`[배치] ${i + 1}/${items.length} 발행 중: ${item.title?.substring(0, 30)}...`);

          try {
            const genData = {
              article: {
                title: item.title,
                content: item.excerpt || item.content || '',
                url: item.sourceUrl,
                keyword: item.keyword
              },
              category: item.category,
              geminiKey: options.geminiKey,
              mode: options.mode || 'trend-only',
              style: options.style || 'visit-review'
            };

            if (options.mode === 'product-trend' && options.promoProduct) {
              genData.promoProduct = options.promoProduct;
            }
            if (options.mode === 'local-biz' && options.localBiz) {
              genData.localBiz = options.localBiz;
            }

            const prompt = options.mode === 'product-trend' && options.promoProduct
              ? buildProductTrendPrompt({ ...genData.article, category: genData.category, sourceUrl: genData.article.url, product: genData.promoProduct, style: genData.style })
              : options.mode === 'local-biz' && options.localBiz
              ? buildLocalBizTrendPrompt({ ...genData.article, category: genData.category, sourceUrl: genData.article.url, localBiz: genData.localBiz, style: genData.style })
              : buildTrendPrompt({ ...genData.article, category: genData.category, sourceUrl: genData.article.url });

            const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${options.geminiKey}`;
            const geminiResp = await fetch(geminiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.85, maxOutputTokens: 3000 }
              })
            });

            if (!geminiResp.ok) throw new Error(`Gemini API: ${geminiResp.status}`);
            const geminiResult = await geminiResp.json();
            const aiText = geminiResult.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const jsonMatch = aiText.match(/\{[\s\S]*\}/);
            if (!jsonMatch) throw new Error('AI 응답 JSON 파싱 실패');

            let content;
            try {
              content = JSON.parse(jsonMatch[0]);
            } catch (_) {
              content = JSON.parse(jsonMatch[0].replace(/,\s*}/g, '}').replace(/,\s*]/g, ']'));
            }

            stripSmartstoreMarkdownFromTrendContent(content);

            const publishResult = await executeBlogPost(
              {
                title: content.title || item.title,
                sections: content.sections || [],
                hashtags: content.hashtags || '',
                productLink: options.productLink || '',
                productTitle: options.productTitle || '',
                imageUrls: item.localImages || []
              },
              {
                categoryId: options.categoryId || '',
                tags: String(content.hashtags || '').replace(/#/g, '').split(/[\s,]+/).filter(Boolean)
              }
            );

            results.push({ id: item.id, success: publishResult.success, title: content.title });
            broadcastLog(`[배치] ${i + 1}/${items.length} 완료: ${content.title?.substring(0, 30)}`);
          } catch (e) {
            results.push({ id: item.id, success: false, error: e.message });
            broadcastLog(`[배치] ${i + 1}/${items.length} 실패: ${e.message}`);
          }

          if (i < items.length - 1) {
            broadcastLog(`[배치] ${options.intervalMinutes || 5}분 대기 중...`);
            await sleep(intervalMs);
          }
        }

        return { success: true, results, totalPublished: results.filter(r => r.success).length };
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    // 진행 상황 / 로그 전달 (side panel에서 수신)
    case 'log':
    case 'progress':
      return { success: true };

    default:
      return { success: false, error: `Unknown action: ${action}` };
  }
}

async function handleBatchPublish(data) {
  const { products, settings } = data;
  isPublishing = true;
  shouldStop = false;
  const results = { success: 0, fail: 0, total: products.length };

  const blogId = await getBlogId();
  if (!blogId) {
    broadcastLog('블로그 ID가 설정되지 않았습니다. 설정에서 블로그 ID를 입력해주세요.', 'error');
    return { success: false, error: '블로그 ID가 설정되지 않았습니다.' };
  }

  for (let i = 0; i < products.length; i++) {
    if (shouldStop) { broadcastLog('사용자 요청으로 중단됨', 'warning'); break; }

    const product = products[i];
    broadcastProgress({ current: i + 1, total: products.length, product: product.name });
    broadcastLog(`[${i + 1}/${products.length}] ${product.name.substring(0, 30)}... 발행 시작`, 'info');

    try {
      broadcastLog('AI 글 생성 중...', 'info');
      const prompt = createProductPrompt(
        { title: product.name, lprice: product.price, mallName: '스마트스토어' },
        product.name.split(' ').slice(0, 3).join(' '),
        settings.promptStyle || 'review'
      );
      const content = await generateGeminiContent(settings.geminiKey, prompt);
      broadcastLog(`제목: ${content.title}`, 'success');

      let imageUrls = [product.image].filter(Boolean);
      try {
        const detail = await getProductDetail(product.originProductNo);
        const detailedImages = detail.allImages?.slice(0, 5) || [];
        imageUrls = detailedImages.length > 0 ? detailedImages : [product.image].filter(Boolean);
        broadcastLog(`이미지 ${imageUrls.length}장 확인`, 'info');
      } catch (e) {
        broadcastLog('이미지 조회 실패, 대표이미지 사용', 'warning');
      }

      const productNo = product.channelProductNo || product.originProductNo;
      const productLink = `https://smartstore.naver.com/${settings.storeId}/products/${productNo}`;

      broadcastLog('네이버 블로그 발행 중...', 'info');
      const publishResult = await executeBlogPost(
        {
          title: content.title || '',
          sections: content.sections || [],
          hashtags: content.hashtags || '',
          productLink,
          productTitle: product.name || '',
          imageUrls: imageUrls
        },
        {}
      );

      if (publishResult?.success) {
        results.success++;
        broadcastLog('발행 완료!', 'success');
      } else {
        results.fail++;
        broadcastLog(`발행 실패: ${publishResult?.error}`, 'error');
      }
    } catch (error) {
      results.fail++;
      broadcastLog(`오류: ${error.message}`, 'error');
    }

    if (i < products.length - 1 && !shouldStop) {
      const interval = (settings.publishInterval || 5) * 60 * 1000;
      broadcastLog(`다음 상품까지 ${settings.publishInterval || 5}분 대기...`, 'info');
      await sleep(interval);
    }
  }

  isPublishing = false;
  broadcastLog(`일괄 발행 완료! 성공: ${results.success}, 실패: ${results.fail}`, 'success');
  broadcastProgress({ current: products.length, total: products.length, done: true, results });
  return { success: true, results };
}

// ============================================================
// 블로그 글쓰기 + 발행 (SE API + MAIN world)
// ============================================================
async function writePostViaSEAPI(tabId, postData) {
  const result = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: (data) => {
      try {
        if (typeof SE === 'undefined' || !SE.launcher?._editors) {
          return { success: false, error: 'SE 에디터를 찾을 수 없습니다' };
        }
        const ed = SE.launcher._editors.blogpc001 ||
                   SE.launcher._editors[Object.keys(SE.launcher._editors)[0]];
        if (!ed) return { success: false, error: '에디터 인스턴스 없음' };

        const docData = ed.getDocumentData();
        const comps = docData.document.components || [];

        function uid() { return 'SE-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36)); }

        function makeNode(text, opts) {
          const n = { '@ctype': 'textNode', id: uid(), value: text };
          if (opts) {
            n.style = { '@ctype': 'nodeStyle', fontFamily: 'nanumgothic' };
            if (opts.fontSize) n.style.fontSizeCode = opts.fontSize;
            if (opts.bold) n.style.bold = true;
            if (opts.color) n.style.fontColor = opts.color;
          }
          return n;
        }

        function makePara(nodes, align, lineHeight) {
          const lh = lineHeight != null ? lineHeight : 1.8;
          return {
            '@ctype': 'paragraph',
            id: uid(),
            style: {
              '@ctype': 'paragraphStyle',
              align: align || 'left',
              lineHeight: lh
            },
            nodes: nodes.length > 0 ? nodes : [makeNode(' ')]
          };
        }

        function makeText(paragraphs) {
          return {
            '@ctype': 'text',
            id: uid(),
            layout: 'default',
            value: Array.isArray(paragraphs) ? paragraphs : [paragraphs]
          };
        }

        // 기존 이미지 컴포넌트 추출 (보존)
        const existingImages = comps.filter(c =>
          c['@ctype'] === 'image' ||
          c['@ctype'] === 'imageStrip' ||
          c['@ctype'] === 'imageGroup'
        );

        // 제목 설정
        const titleComp = comps.find(c => c['@ctype'] === 'documentTitle');
        if (titleComp && data.title) {
          titleComp.title = [
            makePara([makeNode(data.title, { fontSize: 'fs32' })])
          ];
        }

        // 새 컴포넌트: 제목만으로 시작
        const newComps = comps.filter(c => c['@ctype'] === 'documentTitle');

        // 섹션 구성 + 이미지를 섹션 사이에 분배
        const sections = data.sections || [];
        const totalSections = sections.length;

        function distributeImages(images, sectionCount) {
          const slots = sectionCount + 1;
          const distribution = Array.from({ length: slots }, () => []);
          if (images.length === 0) return distribution;

          if (images.length === 1) {
            distribution[0].push(images[0]);
          } else if (images.length <= slots) {
            distribution[0].push(images[0]);
            for (let i = 1; i < images.length; i++) {
              const slotIdx = Math.min(i, slots - 1);
              distribution[slotIdx].push(images[i]);
            }
          } else {
            for (let i = 0; i < images.length; i++) {
              const slotIdx = Math.floor(i * slots / images.length);
              distribution[slotIdx].push(images[i]);
            }
          }

          return distribution;
        }

        const imageDistribution = distributeImages(existingImages, totalSections);

        // 컴포넌트 조합: [슬롯0 이미지] [섹션1] [슬롯1 이미지] [섹션2] ...
        // 문단마다 별도 text 컴포넌트로 쪼개 SE가 줄간격·블록 단위로 처리하도록 함
        for (let sIdx = 0; sIdx < totalSections; sIdx++) {
          const beforeImages = imageDistribution[sIdx] || [];
          beforeImages.forEach(img => newComps.push(img));

          const section = sections[sIdx];

          if (section.subtitle) {
            newComps.push(makeText([
              makePara([makeNode(' ')]),
              makePara([makeNode(section.subtitle, { fontSize: 'fs24', bold: true, color: '#03c75a' })], 'left', 1.65),
              makePara([makeNode(' ')])
            ]));
          }

          if (section.body) {
            const paras = section.body.split(/\n\n|\n/).map(p => p.trim()).filter(Boolean);
            for (const p of paras) {
              newComps.push(makeText([
                makePara([makeNode(p, { fontSize: 'fs15' })], 'left', 1.95)
              ]));
            }
          }

          if (sIdx < totalSections - 1) {
            newComps.push(makeText([makePara([makeNode('\u00a0', { fontSize: 'fs8' })], 'left', 1.25)]));
          }
        }

        const afterImages = imageDistribution[totalSections] || [];
        afterImages.forEach(img => newComps.push(img));

        // 스마트스토어 / 링크 블록 (구분선 + 강조 + OG 링크)
        if (data.productLink) {
          let domain = '';
          try { domain = new URL(data.productLink).hostname; } catch (e) {}
          newComps.push(makeText([
            makePara([makeNode(' ')]),
            makePara([makeNode('────────────────────────', { fontSize: 'fs15', color: '#cccccc' })], 'center', 1.4),
            makePara([makeNode(' ')]),
            makePara([makeNode(`🛒 ${data.productTitle || '상품 보러가기'}`, { fontSize: 'fs18', bold: true, color: '#03c75a' })], 'center', 1.6),
            makePara([makeNode(' ')])
          ]));
          newComps.push({
            '@ctype': 'oglink',
            id: uid(),
            layout: 'image',
            title: data.productTitle || '상품 보러가기',
            domain: domain,
            link: data.productLink,
            thumbnail: null,
            description: '',
            video: false
          });
        }

        if (data.hashtags) {
          const raw = String(data.hashtags).split(/[\s,]+/).map(t => t.trim()).filter(Boolean);
          const tags = raw.map(t => (t.startsWith('#') ? t : '#' + t));
          if (tags.length > 0) {
            newComps.push(makeText([
              makePara([makeNode(' ')]),
              makePara([makeNode(tags.join('  '), { fontSize: 'fs15', color: '#888888' })], 'left', 1.6)
            ]));
          }
        }

        docData.document.components = newComps;
        ed.setDocumentData(docData);

        const after = ed.getDocumentData();
        const ac = after.document.components || [];
        return {
          success: true,
          title: ac.find(c => c['@ctype'] === 'documentTitle')?.title?.[0]?.nodes?.[0]?.value,
          componentCount: ac.length,
          types: ac.map(c => c['@ctype']),
          imageCount: ac.filter(c => c['@ctype'] === 'image' || c['@ctype'] === 'imageStrip').length,
          sectionCount: totalSections
        };
      } catch (e) {
        return { success: false, error: e.message };
      }
    },
    args: [postData]
  });

  return result[0]?.result || { success: false, error: '스크립트 실행 실패' };
}

async function insertImage(tabId, imageUrl) {
  // 1) 서비스워커에서 이미지 다운로드 → base64 변환
  const response = await fetch(imageUrl);
  if (!response.ok) throw new Error(`이미지 다운로드 실패: ${response.status}`);
  const blob = await response.blob();
  const arrayBuffer = await blob.arrayBuffer();
  const uint8Array = new Uint8Array(arrayBuffer);
  let binary = '';
  for (let i = 0; i < uint8Array.length; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  const base64 = btoa(binary);
  const mimeType = blob.type || 'image/jpeg';

  // 2) 에디터 탭에서: 사진 버튼 클릭 → hidden-file 생성 대기 → 이미지 주입
  const result = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: (b64, mime, fileName) => {
      return new Promise(resolve => {
        try {
          const photoBtn = document.querySelector(
            'button.se-image-toolbar-button.se-document-toolbar-basic-button, ' +
            'button.se-image-toolbar-button, button[data-name="image"], ' +
            'button.se-insert-menu-button-image, button[data-type="image"]'
          );
          if (!photoBtn) {
            resolve({ success: false, error: '사진 버튼 없음' });
            return;
          }

          const stale = document.querySelector('#hidden-file');
          if (stale && stale.parentNode) stale.parentNode.removeChild(stale);

          photoBtn.click();

          // #hidden-file 동적 생성 대기 (최대 5초)
          let checks = 0;
          const waitForInput = setInterval(() => {
            checks++;
            const fileInput = document.querySelector('#hidden-file');

            if (fileInput) {
              clearInterval(waitForInput);
              injectFile(fileInput);
            }

            if (checks > 50) {
              clearInterval(waitForInput);
              resolve({ success: false, error: '#hidden-file 5초 내 미생성' });
            }
          }, 100);

          // 2-3) 파일 주입
          function injectFile(input) {
            const binaryStr = atob(b64);
            const bytes = new Uint8Array(binaryStr.length);
            for (let i = 0; i < binaryStr.length; i++) {
              bytes[i] = binaryStr.charCodeAt(i);
            }
            const file = new File([bytes], fileName, { type: mime });
            let beforeCount = 0;
            try {
              const beforeEd = SE?.launcher?._editors?.blogpc001 ||
                               SE.launcher._editors[Object.keys(SE.launcher._editors)[0]];
              const beforeComps = beforeEd.getDocumentData().document.components || [];
              beforeCount = beforeComps.filter(c => c['@ctype'] === 'image' || c['@ctype'] === 'imageStrip').length;
            } catch (e) {}

            const dt = new DataTransfer();
            dt.items.add(file);
            input.files = dt.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));

            // 2-4) SE 이미지 컴포넌트 생성 확인 (최대 4초)
            let verifyChecks = 0;
            const verify = setInterval(() => {
              verifyChecks++;
              try {
                const ed = SE?.launcher?._editors?.blogpc001 ||
                           SE.launcher._editors[Object.keys(SE.launcher._editors)[0]];
                const comps = ed.getDocumentData().document.components || [];
                const imgCount = comps.filter(c => c['@ctype'] === 'image' || c['@ctype'] === 'imageStrip').length;

                if (imgCount > beforeCount) {
                  clearInterval(verify);
                  resolve({
                    success: true,
                    imageCount: imgCount,
                    types: comps.map(c => c['@ctype'])
                  });
                }
              } catch (e) {}

              if (verifyChecks > 40) {
                clearInterval(verify);
                resolve({ success: false, error: '이미지 컴포넌트 증가 확인 실패' });
              }
            }, 100);
          }
        } catch (e) {
          resolve({ success: false, error: e.message });
        }
      });
    },
    args: [base64, mimeType, `product-${Date.now()}.jpg`]
  });

  return result[0]?.result || { success: false, error: '스크립트 실행 실패' };
}

async function getCategories(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { action: 'get-categories' });
    return response;
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function publishPost(tabId, options) {
  try {
    const optResult = await chrome.tabs.sendMessage(tabId, {
      action: 'set-publish-options',
      data: options
    });
    if (!optResult?.success) {
      return { success: false, error: '발행 옵션 설정 실패: ' + optResult?.error };
    }

    await sleep(1000);

    const pubResult = await chrome.tabs.sendMessage(tabId, { action: 'click-publish' });
    return pubResult;
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function executeBlogPost(postData, publishOptions) {
  const { settings } = await chrome.storage.local.get('settings');
  if (!settings?.blogId) throw new Error('blogId 설정 없음');

  // 1) 에디터 탭 찾기 또는 열기
  let tabs = await chrome.tabs.query({ url: 'https://blog.naver.com/*' });
  let editor = tabs.find(t => t.url?.includes('postwrite'));

  if (!editor) {
    editor = await chrome.tabs.create({
      url: `https://blog.naver.com/${settings.blogId}/postwrite`
    });
    await waitForTabComplete(editor.id);
    await sleep(3000);
  }

  const tabId = editor.id;

  // 2) content script 주입
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content-scripts/blog-editor.js']
    });
  } catch (e) {
    // already injected
  }
  await sleep(500);

  // 3) SE 에디터 준비 확인
  const readyCheck = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: () => {
      try {
        const ed = SE?.launcher?._editors?.blogpc001 ||
                   (SE?.launcher?._editors ? SE.launcher._editors[Object.keys(SE.launcher._editors)[0]] : null);
        return { ready: !!ed && typeof ed.getDocumentData === 'function' };
      } catch (e) {
        return { ready: false };
      }
    }
  });

  if (!readyCheck[0]?.result?.ready) {
    throw new Error('SE 에디터 준비 안됨');
  }

  // 4) 팝업 닫기
  try {
    await chrome.tabs.sendMessage(tabId, { action: 'dismiss-popups' });
  } catch (e) {}
  await sleep(500);

  // 5) 본문 먼저 (SE 에디터에 텍스트/OG 링크 삽입 후 이미지 업로드가 안정적)
  let writeResult;
  try {
    writeResult = await chrome.tabs.sendMessage(tabId, {
      action: 'inject-publish-body',
      data: postData
    });
  } catch (e) {
    writeResult = { success: false, error: e.message };
  }
  if (!writeResult?.success) {
    broadcastLog(`본문 HTML 주입 실패, SE API로 재시도: ${writeResult?.error || 'unknown'}`, 'warning');
    writeResult = await writePostViaSEAPI(tabId, postData);
  }
  if (!writeResult.success) throw new Error('글 작성 실패: ' + writeResult.error);

  // 6) 이미지 삽입 (본문용 URL + 업로드/업체 base64 data URL)
  const baseUrls = postData.imageUrls || (postData.imageUrl ? [postData.imageUrl] : []);
  const extraData = postData.extraImageDataUrls || [];
  const imageUrls = [...baseUrls, ...extraData].filter(Boolean);
  let insertedCount = 0;
  for (let i = 0; i < imageUrls.length; i++) {
    if (!imageUrls[i]) continue;
    try {
      broadcastLog(`이미지 삽입 중... (${i + 1}/${imageUrls.length})`, 'info');
      const inserted = await insertImage(tabId, imageUrls[i]);
      if (!inserted?.success) {
        throw new Error(inserted?.error || '이미지 삽입 실패');
      }
      insertedCount += 1;
      await sleep(2000);
    } catch (e) {
      broadcastLog(`이미지 ${i + 1} 삽입 실패: ${e.message}`, 'warn');
    }
  }
  if (imageUrls.length > 0) {
    broadcastLog(`이미지 ${insertedCount}장 삽입 완료`, 'info');
    await sleep(1000);
  }

  // 7) 발행
  return await publishPost(tabId, publishOptions || {});
}

// =============================================
// 블로그 ID 관련
// =============================================
async function getBlogId() {
  const result = await chrome.storage.local.get('settings');
  const settings = result.settings || {};
  return settings.blogId || '';
}

async function detectBlogIdFromNaver() {
  // 방법 1: 네이버가 열려있는 탭에서 스크립트 실행으로 감지
  try {
    const naverTabs = await chrome.tabs.query({ url: 'https://*.naver.com/*' });
    if (naverTabs.length > 0) {
      const tabId = naverTabs[0].id;
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          return new Promise((resolve) => {
            fetch('https://blog.naver.com/MyBlog.naver', { redirect: 'follow', credentials: 'include' })
              .then(resp => {
                const url = resp.url;
                const match = url.match(/blog\.naver\.com\/([a-zA-Z0-9_-]+)/);
                if (match && match[1] && !['MyBlog', 'PostWriteForm', 'postwrite'].includes(match[1])) {
                  resolve(match[1]);
                  return;
                }
                return resp.text();
              })
              .then(html => {
                if (typeof html === 'string') {
                  const m = html.match(/blogId["']\s*:\s*["']([a-zA-Z0-9_-]+)["']/);
                  resolve(m ? m[1] : null);
                }
              })
              .catch(() => resolve(null));
          });
        }
      });
      if (results?.[0]?.result) return results[0].result;
    }
  } catch (e) {
    console.warn('Tab-based blog ID detection failed:', e);
  }

  // 방법 2: 네이버 쿠키에서 NID_AUT 확인 후 직접 fetch
  try {
    const response = await fetch('https://blog.naver.com/MyBlog.naver', {
      redirect: 'follow',
      credentials: 'include'
    });
    const finalUrl = response.url;
    const urlMatch = finalUrl.match(/blog\.naver\.com\/([a-zA-Z0-9_-]+)/);
    if (urlMatch && urlMatch[1] && !['PostWriteForm', 'postwrite', 'MyBlog'].includes(urlMatch[1])) {
      return urlMatch[1];
    }
    const html = await response.text();
    const blogIdMatch = html.match(/blogId["']\s*[=:]\s*["']([a-zA-Z0-9_-]+)["']/);
    if (blogIdMatch) return blogIdMatch[1];
  } catch (e) {
    console.warn('Direct fetch blog ID detection failed:', e);
  }

  return null;
}

// =============================================
// 유틸
// =============================================
function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const c = parseInt(hex, 16);
      return Number.isFinite(c) ? String.fromCharCode(c) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const c = parseInt(dec, 10);
      return Number.isFinite(c) ? String.fromCharCode(c) : _;
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHtmlTags(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Nate 등 EUC-KR(KS X 1001) 페이지용 */
function isNateHost(urlOrHint) {
  return String(urlOrHint || '').includes('nate.com');
}

function decodeHtmlBytes(arrayBuffer, useEucKr) {
  if (!useEucKr) {
    return new TextDecoder('utf-8', { fatal: false }).decode(arrayBuffer);
  }
  try {
    return new TextDecoder('euc-kr', { fatal: false }).decode(arrayBuffer);
  } catch (e) {
    return new TextDecoder('utf-8', { fatal: false }).decode(arrayBuffer);
  }
}

async function fetchHtmlWithEncoding(response, useEucKr) {
  const buf = await response.arrayBuffer();
  return decodeHtmlBytes(buf, useEucKr);
}

/** AI 본문에 남은 스마트스토어 마크다운/URL 제거 → oglink로만 노출 */
function stripSmartstoreMarkdownFromTrendContent(content) {
  if (!content || !Array.isArray(content.sections)) return;
  for (const section of content.sections) {
    if (!section.body) continue;
    let b = section.body;
    b = b.replace(/\[([^\]]*)\]\((https?:\/\/smartstore[^)]+)\)/g, '');
    b = b.replace(/\[\]\([^)]*\)/g, '');
    b = b.replace(/https?:\/\/smartstore\.naver\.com\/[^\s)>\]]+/g, '');
    b = b.replace(/\n{3,}/g, '\n\n').trim();
    section.body = b;
  }
}

// ═══════════════════════════════════════
// Nate 랭킹 파싱
// ═══════════════════════════════════════
function parseNateRanking(html) {
  const items = [];
  const seenUrl = new Set();

  const pushNate = (title, url, image, source, rank) => {
    const t = decodeHtmlEntities(String(title || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (!t || t.length < 4 || !url || seenUrl.has(url)) return;
    seenUrl.add(url);
    items.push({
      title: t,
      url,
      image: image || '',
      source: (source || '').replace(/<[^>]+>/g, '').trim(),
      rank: rank != null ? rank : items.length + 1
    });
  };

  // ── 확정 레이아웃: a.lt1 + h2.tit + img + span.medium (mlt01 반복, mlt02 없음 대응)
  const lt1BlockRe = /<a([^>]*\blt1\b[^>]*)>([\s\S]*?)<\/a>/gi;
  let ltMatch;
  while ((ltMatch = lt1BlockRe.exec(html)) !== null && items.length < 55) {
    const attr = ltMatch[1];
    const inner = ltMatch[2];
    const hrefM = attr.match(/href="([^"]+)"/i);
    if (!hrefM) continue;
    let link = hrefM[1].trim();
    if (link.startsWith('//')) link = 'https:' + link;
    else if (!/^https?:\/\//i.test(link)) link = 'https://news.nate.com' + link;
    if (!link.includes('news.nate.com') || !/\/view\//i.test(link)) continue;

    const titM = inner.match(/<h2[^>]*\btit\b[^>]*>([\s\S]*?)<\/h2>/i) ||
      inner.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    let title = titM ? titM[1] : inner.replace(/<[^>]+>/g, ' ');
    title = title.split('\n')[0].trim();

    const imgM = inner.match(/<img[^>]*src="([^"]+)"[^>]*onerror/i) ||
      inner.match(/<img[^>]+src="([^"]+)"/i);
    let thumb = imgM ? imgM[1].trim() : '';
    if (thumb.startsWith('//')) thumb = 'https:' + thumb;
    if (thumb) thumb = thumb.replace('/news90/', '/view610/');

    const medM = inner.match(/<span[^>]*\bmedium\b[^>]*>([^<]+)/i);
    const source = medM ? medM[1].trim() : '';

    pushNate(title, link, thumb, source, items.length + 1);
  }

  const top5Regex = /<div[^>]*class=["'][^"']*mduSubjectList[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*(?=<div|$)/gi;
  let top5Match;
  while ((top5Match = top5Regex.exec(html)) !== null) {
    const block = top5Match[1];
    const linkMatch = block.match(/<a[^>]+href=["']([^"']+view[^"']+)["'][^>]*>/i);
    const titleEl = block.match(/<div[^>]*class=["']mlt01["'][^>]*>([\s\S]*?)<\/div>/i) ||
      block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const imgMatch = block.match(/<img[^>]+src=["']((?:https?:)?\/\/thumbnews\.nateimg[^"']+)["']/i);
    const sourceMatch = block.match(/<span[^>]*class=["']medium["'][^>]*>([\s\S]*?)<\/span>/i);

    if (linkMatch) {
      let url = linkMatch[1];
      if (url.startsWith('//')) url = 'https:' + url;
      else if (!url.startsWith('http')) url = 'https://news.nate.com' + url;

      let title = '';
      if (titleEl) {
        title = titleEl[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      }

      let image = '';
      if (imgMatch) {
        image = imgMatch[1];
        if (image.startsWith('//')) image = 'https:' + image;
        image = image.replace('/news90/', '/view610/');
      }

      let source = '';
      if (sourceMatch) source = sourceMatch[1].replace(/<[^>]+>/g, '').trim();

      pushNate(title, url, image, source, items.length + 1);
    }
  }

  const rankRegex = /<ul[^>]*class=["'][^"']*mduRankSubject[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi;
  let ulMatch;
  while ((ulMatch = rankRegex.exec(html)) !== null) {
    const ulHtml = ulMatch[1];
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let liMatch;
    while ((liMatch = liRegex.exec(ulHtml)) !== null) {
      const li = liMatch[1];
      const rankMatch = li.match(/<em[^>]*>(\d+)<\/em>/i);
      const aMatch = li.match(/<a[^>]+href=["']([^"']+view[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);

      if (aMatch) {
        let url = aMatch[1];
        if (url.startsWith('//')) url = 'https:' + url;
        else if (!url.startsWith('http')) url = 'https://news.nate.com' + url;

        const title = aMatch[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        const rank = rankMatch ? parseInt(rankMatch[1], 10) : items.length + 1;

        if (title) pushNate(title, url, '', '', rank);
      }
    }
  }

  items.sort((a, b) => a.rank - b.rank);
  return items.slice(0, 50);
}

// ═══════════════════════════════════════
// Naver 언론사 랭킹 파싱
// ═══════════════════════════════════════
function parseNaverPressRanking(html) {
  const items = [];

  const itemRegex = /<li[^>]*class=["'][^"']*as_thumb[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = itemRegex.exec(html)) !== null) {
    const block = match[1];
    const linkMatch = block.match(/<a[^>]+href=["'](https?:\/\/n\.news\.naver\.com\/article[^"']+)["']/i);
    const imgMatch = block.match(/<img[^>]+src=["'](https?:\/\/mimgnews[^"']+)["']/i);
    const titleMatch = block.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
    const viewMatch = block.match(/조회수\s*([\d,]+)/i);

    if (linkMatch) {
      const url = linkMatch[1];
      const image = imgMatch ? imgMatch[1] : '';
      let title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';

      if (!title) {
        const aText = block.match(/<a[^>]*>([\s\S]*?)<\/a>/i);
        if (aText) title = aText[1].replace(/<[^>]+>/g, '').replace(/조회수[\d,]+/g, '').replace(/\s+/g, ' ').trim();
      }

      const views = viewMatch ? viewMatch[1] : '';
      if (title) {
        items.push({ title, url, image, source: views ? `조회 ${views}` : '', rank: items.length + 1 });
      }
    }
  }

  if (items.length === 0) {
    const altRegex = /<a[^>]+href=["'](https?:\/\/n\.news\.naver\.com\/article\/[^"']+ntype=RANKING[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let altMatch;
    while ((altMatch = altRegex.exec(html)) !== null) {
      const url = altMatch[1];
      const inner = altMatch[2];
      const imgMatch2 = inner.match(/<img[^>]+src=["'](https?:\/\/mimgnews[^"']+)["']/i);
      const title = inner.replace(/<[^>]+>/g, '').replace(/조회수[\d,]+/g, '').replace(/\s+/g, ' ').trim();
      const image = imgMatch2 ? imgMatch2[1] : '';

      if (title && title.length > 5) {
        items.push({ title, url, image, source: '', rank: items.length + 1 });
      }
    }
  }

  return items.slice(0, 20);
}

/**
 * m.search 모바일 블로그 검색 → 본문 포스트 URL만 수집(숏클립 등 짧은 docNo 제외) 후 OG로 제목·썸네일 보강
 */
async function searchNaverBlogPostsMobile(keyword) {
  const searchUrl = `https://m.search.naver.com/search.naver?where=m_blog&query=${encodeURIComponent(keyword)}&sm=mtb_nmr`;
  const resp = await fetch(searchUrl, {
    credentials: 'omit',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
      Accept: 'text/html',
      'Accept-Language': 'ko-KR,ko;q=0.9'
    }
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const html = await resp.text();

  const seen = new Set();
  const raw = [];

  const postRe = /blog\.naver\.com\/([a-zA-Z0-9_-]+)\/(\d{9,})/g;
  let pm;
  while ((pm = postRe.exec(html)) !== null && raw.length < 20) {
    const blogId = pm[1];
    const docNo = pm[2];
    if (docNo.length < 9) continue;
    const key = `${blogId}/${docNo}`;
    if (seen.has(key)) continue;
    seen.add(key);
    raw.push({
      blogId,
      docNo,
      url: `https://blog.naver.com/${blogId}/${docNo}`,
      title: '',
      thumb: '',
      blogName: '',
      excerpt: ''
    });
  }

  if (raw.length === 0) {
    const pairRe = /data-blog-id="([^"]+)"[\s\S]{0,600}?data-doc-no="(\d+)"/g;
    let prm;
    while ((prm = pairRe.exec(html)) !== null && raw.length < 20) {
      const docNo = prm[2];
      if (docNo.length < 9) continue;
      const blogId = prm[1];
      const key = `${blogId}/${docNo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      raw.push({
        blogId,
        docNo,
        url: `https://blog.naver.com/${blogId}/${docNo}`,
        title: '',
        thumb: '',
        blogName: '',
        excerpt: ''
      });
    }
  }

  if (raw.length === 0) {
    const legacy = parseMSearchBlogResults(html);
    for (const l of legacy) {
      const m = String(l.url || '').match(/blog\.naver\.com\/([a-zA-Z0-9_-]+)\/(\d+)/i);
      if (!m || m[2].length < 9) continue;
      const blogId = m[1];
      const docNo = m[2];
      const key = `${blogId}/${docNo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      raw.push({
        blogId,
        docNo,
        url: String(l.url).replace('m.blog.naver.com', 'blog.naver.com'),
        title: l.title || '',
        thumb: l.thumb || '',
        blogName: l.blogName || '',
        excerpt: l.excerpt || ''
      });
    }
  }

  const ogMeta = (ogHtml, prop) => {
    const re = new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i');
    const m = ogHtml.match(re);
    return m ? m[1].trim() : '';
  };

  /** 포스트 본문 페이지는 PostView.naver 형식에서만 안정적으로 OG 제공 */
  const postViewUrl = (blogId, logNo) =>
    `https://blog.naver.com/PostView.naver?blogId=${encodeURIComponent(blogId)}&logNo=${encodeURIComponent(logNo)}`;

  await Promise.allSettled(raw.slice(0, 7).map(async (item) => {
    try {
      const ogUrl = postViewUrl(item.blogId, item.docNo);
      const ogRes = await fetch(ogUrl, {
        credentials: 'omit',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
      });
      if (!ogRes.ok) return;
      const ogHtml = await ogRes.text();
      const ogTitle = ogMeta(ogHtml, 'og:title');
      if (ogTitle) item.title = decodeHtmlEntities(stripHtmlTags(ogTitle));
      const ogDesc = ogMeta(ogHtml, 'og:description');
      if (ogDesc) item.excerpt = decodeHtmlEntities(stripHtmlTags(ogDesc)).substring(0, 120);
      const ogImg = ogMeta(ogHtml, 'og:image');
      if (ogImg) item.thumb = ogImg;
      const ogSite = ogMeta(ogHtml, 'og:site_name');
      if (ogSite) item.blogName = decodeHtmlEntities(stripHtmlTags(ogSite));
      if (!item.title) {
        const ttlM = ogHtml.match(/<title>([^<]+)<\/title>/i);
        if (ttlM) {
          item.title = decodeHtmlEntities(stripHtmlTags(ttlM[1].replace(/\s*:\s*네이버\s*블로그\s*$/i, '').trim()));
        }
      }
    } catch (e) { /* ignore */ }
  }));

  const withTitle = raw.filter(it => it.title && String(it.title).trim().length > 2);
  return withTitle.slice(0, 10).map(it => ({
    title: it.title,
    url: it.url,
    thumb: it.thumb || '',
    blogName: it.blogName || '',
    excerpt: it.excerpt || ''
  }));
}

/** m.search.naver.com 모바일 블로그 검색 HTML 파싱 */
function parseMSearchBlogResults(html) {
  const items = [];
  const blockPattern = /<div[^>]*class="[^"]*total_wrap[^"]*"[^>]*>([\s\S]*?)(?=<div[^>]*class="[^"]*total_wrap|$)/gi;
  let blockMatch;
  while ((blockMatch = blockPattern.exec(html)) !== null && items.length < 15) {
    const block = blockMatch[1];
    const urlMatch = block.match(/<a[^>]+href="(https?:\/\/(?:m\.)?blog\.naver\.com\/[^"]+)"/i);
    if (!urlMatch) continue;
    const url = urlMatch[1].replace('m.blog.naver.com', 'blog.naver.com');

    const titleMatch = block.match(/class="[^"]*title_area[^"]*"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i) ||
      block.match(/class="[^"]*api_txt_lines[^"]*"[^>]*>([\s\S]*?)<\/a>/i) ||
      block.match(/<a[^>]+class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]*>/g, '').trim() : '';
    if (!title || title.length < 3) continue;

    const thumbMatch = block.match(/data-source="(https?:\/\/[^"]*(?:blogthumb|pstatic)[^"]*)"/i) ||
      block.match(/<img[^>]+src="(https?:\/\/[^"]*(?:blogthumb|pstatic)[^"]*)"/i) ||
      block.match(/background-image:\s*url\(["']?(https?:\/\/[^"')]+)["']?\)/i);
    const thumb = thumbMatch ? thumbMatch[1] : '';

    const nameMatch = block.match(/class="[^"]*sub_txt[^"]*"[^>]*>\s*<a[^>]*>([^<]+)<\/a>/i) ||
      block.match(/class="[^"]*name[^"]*"[^>]*>([^<]+)/i);
    const blogName = nameMatch ? nameMatch[1].trim() : '';

    const descMatch = block.match(/class="[^"]*dsc_area[^"]*"[^>]*>([\s\S]*?)<\/div>/i) ||
      block.match(/class="[^"]*api_txt_lines[^"]*dsc[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/i);
    const excerpt = descMatch ? descMatch[1].replace(/<[^>]*>/g, '').trim().substring(0, 200) : '';

    if (!items.find(i => i.url === url)) {
      items.push({ title, url, thumb, blogName, excerpt });
    }
  }
  return items;
}

async function fetchArticlePage(url) {
  let fetchUrl = String(url || '').trim();
  if (!fetchUrl) throw new Error('URL 없음');
  if (!fetchUrl.startsWith('http')) fetchUrl = 'https://' + fetchUrl;
  fetchUrl = fetchUrl.replace('m.entertain.naver.com', 'entertain.naver.com')
    .replace('m.sports.naver.com', 'sports.naver.com');

  const response = await fetch(fetchUrl, {
    credentials: 'omit',
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'ko-KR,ko;q=0.9'
    }
  });
  if (!response.ok) throw new Error(`페이지 요청 실패 (${response.status})`);

  const html = await fetchHtmlWithEncoding(response, isNateHost(fetchUrl));

  function getMeta(prop) {
    const patterns = [
      new RegExp(`<meta[^>]+property=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i'),
      new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${prop}["']`, 'i'),
      new RegExp(`<meta[^>]+name=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i')
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m) return m[1].trim();
    }
    return '';
  }

  let title = getMeta('og:title') || '';
  if (!title) {
    const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    title = m ? m[1].trim() : '';
  }
  title = decodeHtmlEntities(stripHtmlTags(title));

  const description = decodeHtmlEntities(getMeta('og:description') || getMeta('description'));
  const image = getMeta('og:image');

  let content = '';
  const bodyPatterns = [
    /<article[^>]*id=["']?dic_area["']?[^>]*>([\s\S]*?)<\/article>/i,
    /<div[^>]*id=["']?articleBodyContents["']?[^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*id=["']?newsEndContents["']?[^>]*>([\s\S]*?)<\/div>/i,
    /<div[^>]*class=["'][^"']*article[_-]?body[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i
  ];
  for (const pat of bodyPatterns) {
    const m = html.match(pat);
    if (m && m[1].length > 200) {
      content = m[1];
      break;
    }
  }

  if (!content) {
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch) content = bodyMatch[1];
  }

  content = content.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ').replace(/&[a-zA-Z]+;/gi, ' ').replace(/\s+/g, ' ').trim().substring(0, 5000);

  const keyword = title.replace(/[\[\]【】\(\)「」『』""''\-_|·]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2 && !/^[a-zA-Z]{1}$/.test(w))
    .slice(0, 5)
    .join(', ');

  return {
    title,
    content: description ? (description + '\n\n' + content) : content,
    url: fetchUrl,
    image,
    description,
    keyword
  };
}

async function findBlogEditorTab() {
  const tabs = await chrome.tabs.query({ url: 'https://blog.naver.com/*' });
  return tabs.find(t => {
    const url = t.url || '';
    return url.includes('PostWriteForm') || url.includes('postwrite') || url.includes('Redirect=Write');
  });
}

// 블로그 에디터를 새로 열거나 기존 탭에서 새 글쓰기로 이동
async function openBlogEditor(blogId) {
  // 기존 에디터 탭 찾기
  let tab = await findBlogEditorTab();
  const writeUrl = `https://blog.naver.com/${blogId}/postwrite`;

  if (tab) {
    // 기존 탭을 새 글쓰기로 이동 (이전 글 덮어쓰기 방지)
    await chrome.tabs.update(tab.id, { url: writeUrl, active: true });
  } else {
    tab = await chrome.tabs.create({ url: writeUrl, active: true });
  }

  // 페이지 완전 로드 대기 (리다이렉트 포함)
  await waitForTabComplete(tab.id);
  return tab;
}

// 탭 로드 대기 - 리다이렉트 완료까지 기다림
function waitForTabComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let lastUpdate = Date.now();

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        chrome.tabs.onUpdated.removeListener(listener);
        resolve(); // 타임아웃이어도 일단 진행
      }
    }, timeoutMs);

    const listener = (id, info) => {
      if (id !== tabId) return;
      lastUpdate = Date.now();
      if (info.status === 'complete') {
        // 리다이렉트가 있을 수 있으므로 잠시 후 안정화 확인
        setTimeout(() => {
          if (Date.now() - lastUpdate >= 1500 && !settled) {
            settled = true;
            clearTimeout(timeout);
            chrome.tabs.onUpdated.removeListener(listener);
            resolve();
          }
        }, 2000);
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
  });
}

function waitForTabLoad(tabId) {
  return new Promise(resolve => {
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// 콘텐츠 스크립트가 없으면 수동 주입
async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: 'check-editor-ready' });
  } catch (e) {
    // 콘텐츠 스크립트 없음 - 수동 주입
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content-scripts/blog-editor.js']
      });
      await sleep(1000);
    } catch (injectErr) {
      console.warn('콘텐츠 스크립트 주입 실패:', injectErr);
    }
  }
}

async function waitForContentScript(tabId, maxRetries = 15, delayMs = 2000) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const response = await new Promise((resolve, reject) => {
        const tid = setTimeout(() => reject(new Error('timeout')), 5000);
        chrome.tabs.sendMessage(tabId, { action: 'check-editor-ready' }, resp => {
          clearTimeout(tid);
          if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
          else resolve(resp);
        });
      });
      if (response?.ready) return true;
    } catch (e) {
      // 재주입 시도 (중간에 한번)
      if (i === 5) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId },
            files: ['content-scripts/blog-editor.js']
          });
        } catch (_) {}
      }
    }
    await sleep(delayMs);
  }
  throw new Error('블로그 에디터가 준비되지 않았습니다. 페이지를 새로고침 후 다시 시도해주세요.');
}

async function sendToTab(tabId, message, maxRetries = 3, delayMs = 2000) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await new Promise((resolve, reject) => {
        const tid = setTimeout(() => reject(new Error('timeout')), 15000);
        chrome.tabs.sendMessage(tabId, message, resp => {
          clearTimeout(tid);
          if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
          else resolve(resp || { success: false, error: '응답 없음' });
        });
      });
    } catch (e) {
      if (i < maxRetries - 1) await sleep(delayMs);
      else throw e;
    }
  }
}

function broadcastLog(message, type) {
  chrome.runtime.sendMessage({ action: 'log', data: { message, type: type || 'info', timestamp: Date.now() } }).catch(() => {});
}

function broadcastProgress(progress) {
  chrome.runtime.sendMessage({ action: 'progress', data: progress }).catch(() => {});
}
