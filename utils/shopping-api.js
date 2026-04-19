// 네이버 쇼핑 API 클라이언트

const CLIENT_ID = 'A_9KFJQ5Jjy0isNXT_g_';
const CLIENT_SECRET = '44W8fugIUm';

export async function searchProducts(query, display = 5) {
  const encodedQuery = encodeURIComponent(query);
  const url = `https://openapi.naver.com/v1/search/shop.json?query=${encodedQuery}&display=${display}`;

  const response = await fetch(url, {
    credentials: 'omit',
    headers: {
      'X-Naver-Client-Id': CLIENT_ID,
      'X-Naver-Client-Secret': CLIENT_SECRET
    }
  });

  if (!response.ok) {
    throw new Error(`쇼핑 API 오류: ${response.status}`);
  }

  const data = await response.json();
  return data.items || [];
}
