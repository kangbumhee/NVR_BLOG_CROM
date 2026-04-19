// 네이버 커머스 API 클라이언트 (브라우저 호환)
// bcryptjs 브라우저 버전 사용

import bcryptjs from './bcryptjs.min.js';

let accessToken = null;
let tokenExpiry = 0;
let clientId = null;
let clientSecret = null;

export function setCredentials(id, secret) {
  clientId = id;
  clientSecret = secret;
  accessToken = null;
  tokenExpiry = 0;
}

export function hasCredentials() {
  return clientId && clientSecret && clientId.length > 10 && clientSecret.length > 10;
}

export function getCredentialValues() {
  return { clientId, clientSecret };
}

function generateSignature(timestamp) {
  const password = `${clientId}_${timestamp}`;
  const hashed = bcryptjs.hashSync(password, clientSecret);
  return btoa(hashed);
}

export async function getAccessToken() {
  if (!hasCredentials()) {
    throw new Error('커머스 API 자격 증명이 설정되지 않았습니다');
  }
  if (accessToken && Date.now() < tokenExpiry) {
    return accessToken;
  }

  const timestamp = Date.now();
  const signature = generateSignature(timestamp);

  const params = new URLSearchParams({
    client_id: clientId,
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
  accessToken = json.access_token;
  tokenExpiry = Date.now() + (json.expires_in * 1000) - 60000;
  return accessToken;
}

export async function callAPI(method, apiPath, body = null) {
  const token = await getAccessToken();
  const options = {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    }
  };
  if (body) {
    options.body = JSON.stringify(body);
  }

  const response = await fetch(`https://api.commerce.naver.com/external${apiPath}`, options);
  const data = await response.json().catch(() => response.text());
  return { status: response.status, data };
}

export async function testConnection() {
  try {
    await getAccessToken();
    const result = await callAPI('POST', '/v1/products/search', {});
    if (result.status === 200) {
      const count = result.data.contents?.length || 0;
      return { success: true, message: `연결 성공! 등록된 상품 ${count}개 확인` };
    }
    return { success: false, message: `API 오류: ${result.data.message || '알 수 없는 오류'}` };
  } catch (error) {
    return { success: false, message: error.message };
  }
}

export async function getMyProducts(page = 1, size = 100) {
  const result = await callAPI('POST', '/v1/products/search', { page, size });
  if (result.status === 200) {
    return result.data.contents || [];
  }
  throw new Error(result.data.message || '상품 목록 조회 실패');
}

export async function getProductDetail(productNo) {
  const result = await callAPI('GET', `/v2/products/origin-products/${productNo}`);
  if (result.status === 200 && result.data.originProduct) {
    const product = result.data.originProduct;
    const images = product.images || {};
    return {
      productNo,
      name: product.name,
      salePrice: product.salePrice,
      representativeImage: images.representativeImage?.url,
      optionalImages: (images.optionalImages || []).map(img => img.url),
      allImages: [
        images.representativeImage?.url,
        ...(images.optionalImages || []).map(img => img.url)
      ].filter(Boolean),
      detailContent: product.detailContent
    };
  }
  throw new Error(result.data.message || '상품 상세 조회 실패');
}

export async function loadAllMyProducts(onProgress) {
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
