// Side Panel 앱 로직
'use strict';

// ===== 상태 관리 =====
const state = {
  products: [],
  selectedIds: new Set(),
  shoppingResults: [],
  singleProduct: null,
  selectedStyle: 'review',
  generatedContent: null,
  logs: [],
  settings: {},
  // Trend mode
  trendingItems: [],
  selectedArticle: null,
  trendGenerated: null,
  currentTrendCategory: 'entertainment',
  trendMode: 'product-trend',
  promoProduct: null,
  localBizInfo: null,
  previewItems: [],
  collectConfig: {},
  /** 미리보기용 ObjectURL — renderPreview마다 revoke */
  _previewObjectUrls: []
};

/** File[] → { name, data, type }[] (data URL) */
async function filesToBase64(files) {
  const results = [];
  const list = Array.isArray(files) ? files : [];
  for (const file of list) {
    if (!file || typeof file.arrayBuffer !== 'function') continue;
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = () => reject(reader.error || new Error('파일 읽기 실패'));
      reader.readAsDataURL(file);
    });
    results.push({ name: file.name || 'image.jpg', data, type: file.type || 'image/jpeg' });
  }
  return results;
}

const STYLE_DATA = {
  review:         { icon: '\uD83D\uDC9C', name: '구매 후기형',   desc: '감성 덕후 리뷰' },
  info:           { icon: '\uD83D\uDCCA', name: '정보 제공형',   desc: '전문가 팩트 분석' },
  comparison:     { icon: '\u2696\uFE0F', name: '비교 분석형',   desc: '비교 후 최종 선택' },
  experience:     { icon: '\uD83D\uDCD4', name: '체험 일기형',   desc: '일상 기록 일기체' },
  recommendation: { icon: '\uD83C\uDFAF', name: '타겟 추천형',   desc: '공감 솔루션 추천' },
  qna:            { icon: '\u2753',       name: 'Q&A형',        desc: 'FAQ 형식 답변' }
};

// ===== 초기화 =====
document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  initTabs();
  initSettingsModal();
  initLogTab();
  if (document.getElementById('pane-main')) {
    initMainTab();
  } else {
    initProductsTab();
    initSearchTab();
    initPublishTab();
    initCollectAndPreview();
    initTrendTab();
    renderStyleGrid();
  }
  initMessageListener();
  addLog('확장프로그램 준비 완료', 'info');
});

// ===== 설정 로드/저장 =====
async function loadSettings() {
  const response = await sendMessage('load-settings');
  if (response?.success) {
    state.settings = response.settings;
  }
}

async function saveSettings() {
  const settings = {
    geminiKey: document.getElementById('input-gemini-key').value,
    commerceId: document.getElementById('input-commerce-id').value,
    commerceSecret: document.getElementById('input-commerce-secret').value,
    blogId: document.getElementById('input-blog-id').value.trim(),
    storeId: document.getElementById('input-store-id').value,
  };
  state.settings = settings;
  await sendMessage('save-settings', settings);
  addLog('설정이 저장되었습니다', 'success');
}

// ===== 탭 네비게이션 =====
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`pane-${btn.dataset.tab}`).classList.add('active');
    });
  });
}

// ===== 설정 모달 =====
function initSettingsModal() {
  const modal = document.getElementById('settings-modal');

  document.getElementById('btn-settings').addEventListener('click', () => {
    // 현재 설정 채우기
    document.getElementById('input-gemini-key').value = state.settings.geminiKey || '';
    document.getElementById('input-commerce-id').value = state.settings.commerceId || '';
    document.getElementById('input-commerce-secret').value = state.settings.commerceSecret || '';
    document.getElementById('input-blog-id').value = state.settings.blogId || '';
    document.getElementById('input-store-id').value = state.settings.storeId || '';
    modal.style.display = 'flex';
  });

  document.getElementById('close-settings').addEventListener('click', () => {
    modal.style.display = 'none';
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.style.display = 'none';
  });

  document.getElementById('btn-save-settings').addEventListener('click', async () => {
    await saveSettings();
    modal.style.display = 'none';
  });

  document.getElementById('btn-test-commerce').addEventListener('click', async () => {
    const resultEl = document.getElementById('commerce-test-result');
    resultEl.textContent = '테스트 중...';
    resultEl.className = 'test-result';

    // 먼저 임시 저장
    await saveSettings();

    const result = await sendMessage('test-commerce');
    if (result?.success) {
      resultEl.textContent = result.message;
      resultEl.className = 'test-result ok';
    } else {
      resultEl.textContent = result?.message || '연결 실패';
      resultEl.className = 'test-result fail';
    }
  });

  document.getElementById('btn-detect-blog-id').addEventListener('click', async () => {
    const btn = document.getElementById('btn-detect-blog-id');
    const resultEl = document.getElementById('blog-id-detect-result');
    btn.disabled = true;
    btn.textContent = '감지중...';
    resultEl.textContent = '';
    resultEl.className = 'test-result';
    try {
      const result = await sendMessage('detect-blog-id', {}, 15000);
      if (result?.success && result.blogId) {
        document.getElementById('input-blog-id').value = result.blogId;
        resultEl.textContent = `감지 성공: ${result.blogId}`;
        resultEl.className = 'test-result ok';
      } else {
        resultEl.textContent = '감지 실패 - 네이버 로그인 후 재시도하거나 직접 입력';
        resultEl.className = 'test-result fail';
      }
    } catch (e) {
      resultEl.textContent = '감지 오류: ' + e.message;
      resultEl.className = 'test-result fail';
    } finally {
      btn.disabled = false;
      btn.textContent = '자동감지';
    }
  });
}

// =============================================
// 통합 탭 초기화 (전체 교체)
// =============================================
function initMainTab() {

  // ─── 뉴스 소스 정의 ───
  const NEWS_SOURCES = {
    'nate-all':    { label: '🔥 종합',    url: 'https://news.nate.com/rank/?mid=n1000', type: 'nate' },
    'nate-sisa':   { label: '📰 시사',    url: 'https://news.nate.com/rank/interest?sc=sisa&p=day&date={DATE}', type: 'nate' },
    'nate-spo':    { label: '⚽ 스포츠',  url: 'https://news.nate.com/rank/interest?sc=spo&p=day&date={DATE}', type: 'nate' },
    'nate-ent':    { label: '🎬 연예',    url: 'https://news.nate.com/rank/interest?sc=ent&p=day&date={DATE}', type: 'nate' },
    'nate-pol':    { label: '🏛️ 정치',   url: 'https://news.nate.com/rank/interest?sc=pol&p=day&date={DATE}', type: 'nate' },
    'nate-eco':    { label: '💰 경제',    url: 'https://news.nate.com/rank/interest?sc=eco&p=day&date={DATE}', type: 'nate' },
    'nate-soc':    { label: '👥 사회',    url: 'https://news.nate.com/rank/interest?sc=soc&p=day&date={DATE}', type: 'nate' },
    'nate-int':    { label: '🌍 세계',    url: 'https://news.nate.com/rank/interest?sc=int&p=day&date={DATE}', type: 'nate' },
    'nate-its':    { label: '💻 IT',      url: 'https://news.nate.com/rank/interest?sc=its&p=day&date={DATE}', type: 'nate' },
    'naver-081':   { label: '📄 서울신문',    url: 'https://media.naver.com/press/081/ranking?type=popular', type: 'naver-press' },
    'naver-025':   { label: '📄 중앙일보',    url: 'https://media.naver.com/press/025/ranking?type=popular', type: 'naver-press' },
    'naver-009':   { label: '📄 매일경제',    url: 'https://media.naver.com/press/009/ranking?type=popular', type: 'naver-press' },
    'naver-029':   { label: '📄 디지털타임즈', url: 'https://media.naver.com/press/029/ranking?type=popular', type: 'naver-press' },
    'naver-005':   { label: '📄 국민일보',    url: 'https://media.naver.com/press/005/ranking?type=popular', type: 'naver-press' },
    'naver-437':   { label: '📄 JTBC',        url: 'https://media.naver.com/press/437/ranking?type=popular', type: 'naver-press' },
    'naver-011':   { label: '📄 서울경제',    url: 'https://media.naver.com/press/011/ranking?type=popular', type: 'naver-press' },
    'naver-422':   { label: '📄 연합뉴스TV',  url: 'https://media.naver.com/press/422/ranking?type=popular', type: 'naver-press' },
    'naver-277':   { label: '📄 아시아경제',  url: 'https://media.naver.com/press/277/ranking?type=popular', type: 'naver-press' },
    'naver-001':   { label: '📄 연합뉴스',    url: 'https://media.naver.com/press/001/ranking?type=popular', type: 'naver-press' },
    'naver-056':   { label: '📄 KBS',         url: 'https://media.naver.com/press/056/ranking?type=popular', type: 'naver-press' }
  };

  // ─── 상태 초기화 ───
  state.currentNewsSource = state.currentNewsSource || 'nate-ent';
  state.trendMode = state.trendMode || 'trend-only';
  state.bizImages = state.bizImages || [];
  state.postImages = [];
  state.selectedSource = null;
  state.trendingItems = [];
  state.blogResults = [];

  // ─── 오늘 날짜 (YYYYMMDD) ───
  function getTodayStr() {
    const d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }

  // ─── HTML escape ───
  function esc(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // ─── 뉴스 소스 버튼 렌더링 ───
  function renderSourceButtons() {
    const nateGrid = document.getElementById('nate-source-grid');
    const naverGrid = document.getElementById('naver-source-grid');
    if (!nateGrid || !naverGrid) return;

    let nateHtml = '';
    let naverHtml = '';
    for (const [key, src] of Object.entries(NEWS_SOURCES)) {
      const active = key === state.currentNewsSource ? ' active' : '';
      const btn = `<button class="news-src-btn${active}" data-src="${key}">${src.label}</button>`;
      if (src.type === 'nate') nateHtml += btn;
      else naverHtml += btn;
    }
    nateGrid.innerHTML = nateHtml;
    naverGrid.innerHTML = naverHtml;

    document.querySelectorAll('.news-src-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.currentNewsSource = btn.dataset.src;
        document.querySelectorAll('.news-src-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('btn-fetch-trends')?.click();
      });
    });
  }
  renderSourceButtons();

  // ─── 소스 탭 전환 ───
  document.querySelectorAll('.src-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.src-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.src-panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById('src-' + tab.dataset.src)?.classList.add('active');
    });
  });

  // ─── 접기/펼치기 ───
  document.querySelectorAll('.btn-collapse').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.target);
      if (!target) return;
      if (target.style.display === 'none') {
        target.style.display = 'block'; btn.textContent = '접기';
      } else {
        target.style.display = 'none'; btn.textContent = '펼치기';
      }
    });
  });

  // ─── 모드 선택 (홍보 연결) ───
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.trendMode = btn.dataset.mode;
      document.getElementById('promo-product-area').style.display = state.trendMode === 'product-trend' ? 'block' : 'none';
      document.getElementById('promo-localbiz-area').style.display = state.trendMode === 'local-biz' ? 'block' : 'none';
      const statusMsg = document.getElementById('product-status-msg');
      if (statusMsg) {
        statusMsg.style.display = 'none';
        statusMsg.innerHTML = '';
      }
      if (state.trendMode === 'product-trend') {
        populatePromoDropdown();
        if (!state.products || state.products.length === 0) {
          document.getElementById('btn-load-products')?.click();
        }
      }
      if (state.trendMode === 'local-biz') loadLocalBizInfo();
    });
  });

  // ═══════════════════════════════════════
  // 글감 선택 공통
  // ═══════════════════════════════════════
  function setSelectedSource(type, data) {
    state.selectedSource = { type, data };
    state.selectedArticle = {
      title: data.title || '',
      content: data.content || data.description || data.excerpt || '',
      url: data.url || data.sourceUrl || data.link || '',
      keyword: data.keyword || '',
      image: data.image || ''
    };
    state.trendGenerated = null;

    const card = document.getElementById('step-selected');
    const cardContent = document.getElementById('selected-article-card');
    card.style.display = 'block';
    document.getElementById('selected-source-title').textContent =
      type === 'trend' ? '📰 선택된 뉴스 기사' :
      type === 'paste' ? '📋 붙여넣기 글감' :
      type === 'blog' ? '📝 선택된 블로그' :
      type === 'product' ? '🏪 선택된 상품' : '🔍 선택된 쇼핑 상품';

    cardContent.innerHTML = `
      <div style="display:flex;gap:10px;align-items:flex-start;">
        ${data.image ? `<img src="${esc(data.image)}" style="width:60px;height:60px;object-fit:cover;border-radius:6px;flex-shrink:0;" onerror="this.style.display='none'">` : ''}
        <div style="flex:1;min-width:0;">
          <div style="font-size:14px;font-weight:700;color:#333;margin-bottom:4px;">${esc(data.title || '')}</div>
          ${data.keyword ? `<div style="font-size:11px;color:#03c75a;margin-bottom:3px;">키워드: ${esc(data.keyword)}</div>` : ''}
          <div style="font-size:12px;color:#666;line-height:1.5;max-height:60px;overflow:hidden;">${esc((data.content || data.description || '').substring(0, 200))}</div>
          ${data.url ? `<a href="${esc(data.url)}" target="_blank" style="font-size:11px;color:#03c75a;display:inline-block;margin-top:3px;">원문 보기 →</a>` : ''}
        </div>
      </div>
    `;

    const kwInput = document.getElementById('image-keyword');
    if (kwInput) kwInput.value = data.keyword || data.title?.split(' ').slice(0, 3).join(' ') || '';

    document.getElementById('step3-generate').style.display = 'block';
    addLog(`[글감] ${type}: ${(data.title || '').substring(0, 30)}...`, 'info');
  }

  // ═══════════════════════════════════════
  // 소스1: 트렌드 뉴스 불러오기
  // ═══════════════════════════════════════
  document.getElementById('btn-fetch-trends')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-fetch-trends');
    btn.disabled = true; btn.textContent = '불러오는 중...';

    const srcKey = state.currentNewsSource;
    const srcInfo = NEWS_SOURCES[srcKey];
    if (!srcInfo) { btn.disabled = false; btn.textContent = '🔄 트렌드 불러오기'; return; }

    const dateStr = getTodayStr();
    const fetchUrl = srcInfo.url.replace('{DATE}', dateStr);

    addLog(`[트렌드] ${srcInfo.label} 불러오는 중...`, 'info');

    try {
      const result = await sendMessage('fetch-news-ranking', {
        url: fetchUrl,
        type: srcInfo.type,
        sourceKey: srcKey
      }, 30000);

      if (result?.success && result.items?.length > 0) {
        state.trendingItems = result.items;
        renderTrendList();
        addLog(`[트렌드] ${result.items.length}개 기사 로드`, 'success');
      } else {
        addLog(`[트렌드] 실패: ${result?.error || '기사 없음'}`, 'error');
        document.getElementById('trend-items-list').innerHTML =
          '<div style="padding:12px;text-align:center;color:#e74c3c;font-size:12px;">불러오기 실패. 다른 소스를 선택해주세요.</div>';
      }
    } catch (e) {
      addLog(`[트렌드] 오류: ${e.message}`, 'error');
    } finally {
      btn.disabled = false; btn.textContent = '🔄 트렌드 불러오기';
    }
  });

  function renderTrendList() {
    const container = document.getElementById('trend-items-list');
    if (!state.trendingItems?.length) {
      container.innerHTML = '<div style="padding:12px;text-align:center;color:#aaa;font-size:12px;">트렌드를 불러와주세요</div>';
      return;
    }
    container.innerHTML = state.trendingItems.map((item, i) => `
      <div class="trend-item-card" data-idx="${i}">
        <div style="display:flex;gap:8px;align-items:center;">
          <span style="font-size:12px;font-weight:800;color:${i < 3 ? '#e74c3c' : i < 10 ? '#f39c12' : '#999'};min-width:22px;">${i + 1}</span>
          ${item.image ? `<img src="${esc(item.image)}" style="width:44px;height:44px;object-fit:cover;border-radius:4px;flex-shrink:0;" onerror="this.style.display='none'">` : '<div style="width:44px;height:44px;background:#f0f0f0;border-radius:4px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:16px;">📰</div>'}
          <div style="flex:1;min-width:0;">
            <div style="font-size:12px;font-weight:600;color:#333;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.4;">${esc(item.title)}</div>
            ${item.source ? `<div style="font-size:10px;color:#999;margin-top:2px;">${esc(item.source)}</div>` : ''}
          </div>
          ${item.url ? `<a href="${esc(item.url)}" target="_blank" style="font-size:10px;color:#03c75a;flex-shrink:0;text-decoration:none;" onclick="event.stopPropagation()">↗</a>` : ''}
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.trend-item-card').forEach(el => {
      el.addEventListener('click', () => {
        container.querySelectorAll('.trend-item-card').forEach(e => e.classList.remove('selected'));
        el.classList.add('selected');
        const item = state.trendingItems[parseInt(el.dataset.idx, 10)];
        setSelectedSource('trend', {
          title: item.title,
          content: item.summary || item.title,
          url: item.url,
          keyword: item.title.replace(/[\[\]【】\(\)「」『』""''\-_|·…]/g, ' ').split(/\s+/).filter(w => w.length >= 2).slice(0, 4).join(', '),
          image: item.image
        });
      });
    });
  }

  // ═══════════════════════════════════════
  // 소스2: 텍스트 붙여넣기 (URL fetch 대체)
  // ═══════════════════════════════════════
  document.getElementById('btn-use-paste')?.addEventListener('click', () => {
    const title = document.getElementById('paste-title')?.value?.trim();
    const content = document.getElementById('paste-content')?.value?.trim();
    if (!title && !content) { addLog('제목이나 내용을 입력해주세요', 'warning'); return; }
    setSelectedSource('paste', {
      title: title || content.substring(0, 30),
      content: content || title,
      url: '',
      keyword: (title || content).replace(/[\[\]【】\(\)「」『』""''\-_|·…]/g, ' ').split(/\s+/).filter(w => w.length >= 2).slice(0, 4).join(', '),
      image: ''
    });
    addLog('[붙여넣기] 글감 설정 완료', 'success');
  });

  // ═══════════════════════════════════════
  // 소스3: 키워드 블로그 검색
  // ═══════════════════════════════════════
  document.getElementById('btn-search-blog')?.addEventListener('click', async () => {
    const keyword = document.getElementById('input-blog-keyword')?.value?.trim();
    if (!keyword) { addLog('검색 키워드를 입력해주세요', 'warning'); return; }
    const btn = document.getElementById('btn-search-blog');
    btn.disabled = true; btn.textContent = '검색 중...';
    addLog(`[블로그] "${keyword}" 검색 중...`, 'info');

    try {
      const result = await sendMessage('search-naver-blog', { keyword }, 20000);
      if (result?.success && result.items?.length > 0) {
        state.blogResults = result.items;
        renderBlogResults();
        addLog(`[블로그] ${result.items.length}개 결과`, 'success');
      } else {
        addLog(`[블로그] 검색 실패: ${result?.error || '결과 없음'}`, 'error');
      }
    } catch (e) { addLog(`[블로그] 오류: ${e.message}`, 'error'); }
    finally { btn.disabled = false; btn.textContent = '검색'; }
  });

  function renderBlogResults() {
    const container = document.getElementById('blog-results-list');
    if (!state.blogResults?.length) {
      container.innerHTML = '<div style="padding:10px;text-align:center;color:#aaa;font-size:12px;">검색 결과 없음</div>';
      return;
    }
    container.innerHTML = state.blogResults.map((item, i) => `
      <div class="trend-item-card" data-idx="${i}">
        <div style="display:flex;gap:8px;align-items:center;">
          ${item.thumb ? `<img src="${esc(item.thumb)}" style="width:50px;height:50px;object-fit:cover;border-radius:4px;flex-shrink:0;" onerror="this.style.display='none'">` : '<div style="width:50px;height:50px;background:#e8f8ee;border-radius:4px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:18px;">📝</div>'}
          <div style="flex:1;min-width:0;">
            <div style="font-size:12px;font-weight:600;color:#333;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.4;">${esc(item.title)}</div>
            <div style="font-size:10px;color:#999;margin-top:2px;">${esc(item.blogName || '')}</div>
          </div>
          ${item.url ? `<a href="${esc(item.url)}" target="_blank" style="font-size:10px;color:#03c75a;flex-shrink:0;text-decoration:none;" onclick="event.stopPropagation()">↗</a>` : ''}
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.trend-item-card').forEach(el => {
      el.addEventListener('click', () => {
        container.querySelectorAll('.trend-item-card').forEach(e => e.classList.remove('selected'));
        el.classList.add('selected');
        const item = state.blogResults[parseInt(el.dataset.idx, 10)];
        setSelectedSource('blog', {
          title: item.title,
          content: item.excerpt || item.title,
          url: item.url,
          keyword: item.title.replace(/[\[\]【】\(\)「」『』""''\-_|·…<>]/g, ' ').split(/\s+/).filter(w => w.length >= 2).slice(0, 4).join(', '),
          image: item.thumb
        });
      });
    });
  }

  // ═══════════════════════════════════════
  // 소스4: 내 스토어 상품
  // ═══════════════════════════════════════
  document.getElementById('btn-load-products')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-load-products');
    btn.disabled = true; btn.textContent = '불러오는 중...';
    try {
      const result = await sendMessage('get-my-products', {}, 30000);
      if (result?.success) {
        state.products = result.products || [];
        renderProductListMain();
        populatePromoDropdown();
        addLog(`[상품] ${state.products.length}개 로드`, 'success');
        const okMsg = document.getElementById('product-status-msg');
        if (okMsg) {
          okMsg.style.display = 'none';
          okMsg.innerHTML = '';
        }
      } else {
        addLog(`[상품] 실패: ${result?.error}`, 'error');
        const msgEl = document.getElementById('product-status-msg');
        if (msgEl) {
          msgEl.innerHTML = '<span style="color:#e74c3c;font-size:11px;">⚠️ 상품 불러오기 실패. 설정에서 커머스 API 연결을 확인하세요.</span>';
          msgEl.style.display = 'block';
        }
      }
    } catch (e) {
      addLog(`[상품] 오류: ${e.message}`, 'error');
      const msgEl = document.getElementById('product-status-msg');
      if (msgEl) {
        msgEl.innerHTML = '<span style="color:#e74c3c;font-size:11px;">⚠️ 상품 불러오기 실패. 설정에서 커머스 API 연결을 확인하세요.</span>';
        msgEl.style.display = 'block';
      }
    }
    finally { btn.disabled = false; btn.textContent = '상품 불러오기'; }
  });

  function renderProductListMain() {
    const container = document.getElementById('product-list-main');
    const search = document.getElementById('input-product-search-main')?.value?.toLowerCase() || '';
    let filtered = state.products || [];
    if (search) filtered = filtered.filter(p => (p.name || '').toLowerCase().includes(search));

    if (!filtered.length) {
      container.innerHTML = '<div style="padding:10px;text-align:center;color:#aaa;font-size:12px;">상품을 불러와주세요</div>';
      return;
    }
    container.innerHTML = filtered.map((p, i) => `
      <div class="product-mini-card" data-idx="${i}">
        ${p.image ? `<img src="${esc(p.image)}" alt="" onerror="this.style.display='none'">` : ''}
        <div style="flex:1;min-width:0;">
          <div style="font-size:12px;font-weight:600;color:#333;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.name)}</div>
          <div style="font-size:11px;color:#888;">${Number(p.price || 0).toLocaleString()}원</div>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.product-mini-card').forEach(el => {
      el.addEventListener('click', () => {
        container.querySelectorAll('.product-mini-card').forEach(e => e.classList.remove('selected'));
        el.classList.add('selected');
        const p = filtered[parseInt(el.dataset.idx, 10)];
        const pid = p.originProductNo || p.channelProductNo || '';
        const link = `https://smartstore.naver.com/${state.settings?.storeId || ''}/products/${pid}`;
        setSelectedSource('product', { title: p.name, content: '', url: link, keyword: p.name.split(' ').slice(0, 3).join(' '), image: p.image, price: p.price });
      });
    });
  }
  document.getElementById('input-product-search-main')?.addEventListener('input', renderProductListMain);

  // ═══════════════════════════════════════
  // 소스5: 쇼핑 검색
  // ═══════════════════════════════════════
  document.getElementById('btn-search-shopping')?.addEventListener('click', async () => {
    const query = document.getElementById('input-shopping-query')?.value?.trim();
    if (!query) { addLog('검색어를 입력해주세요', 'warning'); return; }
    const btn = document.getElementById('btn-search-shopping');
    btn.disabled = true; btn.textContent = '검색 중...';
    try {
      const result = await sendMessage('search-shopping', { query }, 15000);
      if (result?.success) {
        state.shoppingResults = result.items || [];
        renderShoppingMain();
        addLog(`[쇼핑] ${state.shoppingResults.length}개 검색`, 'success');
      } else { addLog(`[쇼핑] 실패: ${result?.error}`, 'error'); }
    } catch (e) { addLog(`[쇼핑] 오류: ${e.message}`, 'error'); }
    finally { btn.disabled = false; btn.textContent = '검색'; }
  });

  function renderShoppingMain() {
    const container = document.getElementById('shopping-results-main');
    if (!state.shoppingResults?.length) {
      container.innerHTML = '<div style="padding:10px;text-align:center;color:#aaa;font-size:12px;">검색 결과 없음</div>';
      return;
    }
    container.innerHTML = state.shoppingResults.slice(0, 20).map((item, i) => `
      <div class="product-mini-card" data-idx="${i}">
        ${item.image ? `<img src="${esc(item.image)}" alt="" onerror="this.style.display='none'">` : ''}
        <div style="flex:1;min-width:0;">
          <div style="font-size:12px;font-weight:600;color:#333;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc((item.title || '').replace(/<[^>]*>/g, ''))}</div>
          <div style="font-size:11px;color:#888;">${Number(item.lprice || 0).toLocaleString()}원 · ${esc(item.mallName || '')}</div>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.product-mini-card').forEach(el => {
      el.addEventListener('click', () => {
        container.querySelectorAll('.product-mini-card').forEach(e => e.classList.remove('selected'));
        el.classList.add('selected');
        const item = state.shoppingResults[parseInt(el.dataset.idx, 10)];
        setSelectedSource('shopping', {
          title: (item.title || '').replace(/<[^>]*>/g, ''),
          content: '', url: item.link,
          keyword: (item.title || '').replace(/<[^>]*>/g, '').split(' ').slice(0, 3).join(' '),
          image: item.image, price: item.lprice, mallName: item.mallName
        });
      });
    });
  }

  // ═══════════════════════════════════════
  // 홍보 연결 - 상품 드롭다운
  // ═══════════════════════════════════════
  function populatePromoDropdown() {
    const sel = document.getElementById('sel-promo-product');
    if (!sel) return;
    sel.innerHTML = '<option value="">상품을 선택하세요</option>';
    (state.products || []).forEach((p, i) => {
      const opt = document.createElement('option');
      opt.value = i;
      opt.textContent = `${p.name} (${Number(p.price || 0).toLocaleString()}원)`;
      sel.appendChild(opt);
    });
  }

  document.getElementById('sel-promo-product')?.addEventListener('change', (e) => {
    const idx = parseInt(e.target.value, 10);
    if (!isNaN(idx) && state.products[idx]) {
      state.promoProduct = state.products[idx];
      const pid = state.promoProduct.originProductNo || state.promoProduct.channelProductNo || '';
      const link = `https://smartstore.naver.com/${state.settings?.storeId || ''}/products/${pid}`;
      state.promoProduct._link = link;
      document.getElementById('promo-product-info').style.display = 'block';
      document.getElementById('promo-product-info').innerHTML =
        `<strong>${esc(state.promoProduct.name)}</strong><br>💰 ${Number(state.promoProduct.price || 0).toLocaleString()}원<br><a href="${esc(link)}" target="_blank" style="color:#03c75a;">상품 보기 →</a>`;

      sendMessage('fetch-smartstore-product', { url: link, name: state.promoProduct.name }, 15000)
        .then(res => {
          if (res?.success && res.image) {
            state.promoProduct._ogImage = res.image;
            state.promoProduct._ogTitle = res.title || state.promoProduct.name;
            state.promoProduct._ogDescription = res.description || '';
            addLog(`[스토어] OG 이미지 확보: ${(res.title || '').substring(0, 20)}...`, 'success');
          }
        })
        .catch(() => {});
    } else {
      state.promoProduct = null;
      document.getElementById('promo-product-info').style.display = 'none';
    }
  });

  // ═══════════════════════════════════════
  // 홍보 연결 - 자영업 정보
  // ═══════════════════════════════════════
  document.getElementById('btn-save-lb')?.addEventListener('click', () => {
    const name = document.getElementById('lb-name')?.value?.trim();
    const desc = document.getElementById('lb-desc')?.value?.trim();
    if (!name || !desc) { addLog('업체명과 설명은 필수입니다', 'warning'); return; }
    state.localBizInfo = {
      name, description: desc,
      industry: document.getElementById('lb-industry')?.value || 'other',
      contact: document.getElementById('lb-contact')?.value?.trim() || '',
      link: document.getElementById('lb-link')?.value?.trim() || '',
      keywords: document.getElementById('lb-keywords')?.value?.trim() || ''
    };
    chrome.storage.local.set({ localBizInfo: state.localBizInfo });
    document.getElementById('lb-saved').style.display = 'block';
    document.getElementById('lb-saved-name').textContent = name;
    addLog(`[자영업] 저장: ${name}`, 'success');
  });

  function renderLbBizImagePreview() {
    const preview = document.getElementById('lb-image-preview');
    if (!preview) return;
    preview.innerHTML = '';
    (state.bizImages || []).forEach((item, idx) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:relative;display:inline-block;margin:4px;';
      const img = document.createElement('img');
      img.src = item.data;
      img.alt = '';
      img.style.cssText = 'width:50px;height:50px;object-fit:cover;border-radius:6px;border:1px solid #ddd;';
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '✕';
      del.title = '삭제';
      del.style.cssText = 'position:absolute;top:-6px;right:-6px;width:18px;height:18px;border-radius:50%;background:#e74c3c;color:#fff;border:none;font-size:11px;cursor:pointer;line-height:18px;padding:0;';
      del.addEventListener('click', () => {
        state.bizImages.splice(idx, 1);
        renderLbBizImagePreview();
      });
      wrap.appendChild(img);
      wrap.appendChild(del);
      preview.appendChild(wrap);
    });
  }

  document.getElementById('lb-images')?.addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    let pending = files.length;
    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = () => {
        state.bizImages.push({ name: file.name, data: reader.result, type: file.type });
        pending -= 1;
        if (pending === 0) renderLbBizImagePreview();
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  });

  const lbPhotoRow = document.getElementById('lb-images')?.closest('div');
  if (lbPhotoRow && !document.getElementById('btn-clear-biz-images')) {
    const clr = document.createElement('button');
    clr.id = 'btn-clear-biz-images';
    clr.type = 'button';
    clr.textContent = '🗑 명함 전체 삭제';
    clr.className = 'btn-sm';
    clr.style.cssText = 'margin-left:8px;padding:4px 8px;font-size:11px;border:1px solid #e74c3c;color:#e74c3c;background:#fff;border-radius:6px;cursor:pointer;';
    clr.addEventListener('click', () => {
      state.bizImages = [];
      renderLbBizImagePreview();
      chrome.storage.local.get('localBizInfo', (data) => {
        if (data.localBizInfo) {
          const next = { ...data.localBizInfo };
          delete next.bizImageData;
          chrome.storage.local.set({ localBizInfo: next });
        }
      });
    });
    lbPhotoRow.appendChild(clr);
  }

  function loadLocalBizInfo() {
    chrome.storage.local.get('localBizInfo', r => {
      if (!r.localBizInfo) return;
      state.localBizInfo = r.localBizInfo;
      const $ = id => document.getElementById(id);
      if ($('lb-name')) $('lb-name').value = state.localBizInfo.name || '';
      if ($('lb-desc')) $('lb-desc').value = state.localBizInfo.description || '';
      if ($('lb-industry')) $('lb-industry').value = state.localBizInfo.industry || 'other';
      if ($('lb-contact')) $('lb-contact').value = state.localBizInfo.contact || '';
      if ($('lb-link')) $('lb-link').value = state.localBizInfo.link || '';
      if ($('lb-keywords')) $('lb-keywords').value = state.localBizInfo.keywords || '';
      $('lb-saved').style.display = 'block';
      $('lb-saved-name').textContent = state.localBizInfo.name;
    });
  }

  // ═══════════════════════════════════════
  // 포스트 이미지 선택
  // ═══════════════════════════════════════
  document.getElementById('post-images')?.addEventListener('change', (e) => {
    const preview = document.getElementById('post-image-preview');
    preview.innerHTML = '';
    state.postImages = Array.from(e.target.files);
    state.postImages.forEach(file => {
      const url = URL.createObjectURL(file);
      preview.innerHTML += `<img src="${url}" style="width:50px;height:50px;object-fit:cover;border-radius:6px;border:1px solid #ddd;">`;
    });
  });

  // ═══════════════════════════════════════
  // AI 글 생성
  // ═══════════════════════════════════════
  document.getElementById('btn-generate-ai')?.addEventListener('click', async () => {
    if (!state.selectedArticle) { addLog('먼저 글감을 선택해주세요', 'warning'); return; }
    if (!state.settings?.geminiKey) { addLog('Gemini API 키를 설정해주세요', 'error'); return; }

    const mode = state.trendMode || 'trend-only';
    if (mode === 'product-trend' && !state.promoProduct) { addLog('홍보할 상품을 선택해주세요', 'warning'); return; }
    if (mode === 'local-biz' && !state.localBizInfo) { addLog('업체 정보를 먼저 등록해주세요', 'warning'); return; }

    const btn = document.getElementById('btn-generate-ai');
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> AI 생성 중...';
    const style = document.getElementById('writing-style')?.value || 'expert-info';
    addLog(`[AI] 글 생성 중 (${mode}, ${style})...`, 'info');

    try {
      const msgData = {
        article: state.selectedArticle,
        category: state.currentNewsSource,
        geminiKey: state.settings.geminiKey,
        mode, style
      };
      if (mode === 'product-trend' && state.promoProduct) {
        const link = state.promoProduct._link || `https://smartstore.naver.com/${state.settings?.storeId || ''}/products/${state.promoProduct.originProductNo || state.promoProduct.channelProductNo || ''}`;
        msgData.promoProduct = {
          name: state.promoProduct.name, price: state.promoProduct.price,
          link: link, image: state.promoProduct.image || ''
        };
      }
      if (mode === 'local-biz' && state.localBizInfo) {
        msgData.localBiz = state.localBizInfo;
      }

      const result = await sendMessage('generate-trend-content', msgData, 60000);
      if (result?.success) {
        state.trendGenerated = result.content;
        if (mode === 'product-trend' && state.promoProduct) {
          state.trendGenerated.productLink = msgData.promoProduct.link;
          state.trendGenerated.productTitle = state.promoProduct.name;
          state.trendGenerated.productImage = state.promoProduct.image;
          if (state.promoProduct.image) state.trendGenerated.imageUrls = [state.promoProduct.image];
        }
        if (mode === 'local-biz' && state.localBizInfo) {
          state.trendGenerated.productLink = state.localBizInfo.link || '';
          state.trendGenerated.productTitle = state.localBizInfo.name || '';
        }
        renderPreview();
        addLog(`[AI] 생성 완료: ${result.content.title}`, 'success');
      } else { addLog(`[AI] 실패: ${result?.error}`, 'error'); }
    } catch (e) { addLog(`[AI] 오류: ${e.message}`, 'error'); }
    finally { btn.disabled = false; btn.innerHTML = '✨ AI 글 생성'; }
  });

  function getPromoType() {
    const m = state.trendMode || 'trend-only';
    if (m === 'product-trend') return 'product';
    if (m === 'local-biz') return 'local-biz';
    return 'none';
  }

  function calcPreviewImagePositions(paraCount, imgCount) {
    if (!imgCount || !paraCount) return [];
    if (imgCount === 1) return [0];
    const positions = [0];
    const remaining = imgCount - 1;
    const step = Math.max(1, Math.floor((paraCount - 1) / (remaining + 1)));
    for (let i = 0; i < remaining; i++) {
      positions.push(Math.min(1 + step * (i + 1), paraCount - 1));
    }
    return positions;
  }

  // ═══════════════════════════════════════
  // 미리보기 렌더링
  // ═══════════════════════════════════════
  function renderPreview() {
    const c = state.trendGenerated;
    if (!c) return;
    document.getElementById('step4-preview').style.display = 'block';
    const container = document.getElementById('preview-content');

    (state._previewObjectUrls || []).forEach(u => { try { URL.revokeObjectURL(u); } catch (e) {} });
    state._previewObjectUrls = [];

    let totalChars = 0;
    let html = `<div style="font-size:18px;font-weight:800;color:#1a1a1a;margin-bottom:16px;line-height:1.4;padding-bottom:12px;border-bottom:2px solid #03c75a;">${esc(c.title)}</div>`;

    const sections = c.sections || [];
    const paraCount = sections.reduce((n, s) => {
      return n + (s.body || '').split(/\n\n|\n/).filter(p => p.trim()).length;
    }, 0) || Math.max(sections.length, 1);
    const postFiles = state.postImages || [];
    const imgPositions = calcPreviewImagePositions(paraCount, postFiles.length);
    let paraIdx = 0;
    let imgSlot = 0;

    for (const s of sections) {
      const bodyLen = (s.body || '').length;
      totalChars += bodyLen;
      const paragraphs = (s.body || '').split(/\n\n|\n/).filter(p => p.trim());

      let bodyHtml = '';
      for (const p of paragraphs) {
        bodyHtml += `<p style="margin:0 0 12px 0;line-height:1.9;color:#333;font-size:13.5px;">${esc(p.trim())}</p>`;
        if (imgPositions.includes(paraIdx) && imgSlot < postFiles.length) {
          const ou = URL.createObjectURL(postFiles[imgSlot]);
          state._previewObjectUrls.push(ou);
          bodyHtml += `<div style="text-align:center;margin:12px 0;"><img src="${ou}" alt="" style="max-width:100%;max-height:280px;border-radius:8px;border:1px solid #eee;" /></div>`;
          imgSlot += 1;
        }
        paraIdx += 1;
      }

      html += `<div style="margin-bottom:20px;">
        <div style="font-size:15px;font-weight:700;color:#03c75a;margin-bottom:10px;padding:8px 12px;background:#f0fff4;border-left:3px solid #03c75a;border-radius:0 6px 6px 0;">${esc(s.subtitle)}</div>
        <div style="padding:0 4px;">${bodyHtml}</div>
        <div style="font-size:10px;color:#bbb;text-align:right;">${bodyLen}자</div>
      </div>`;
    }

    if (c.productLink) {
      const ogImg = state.promoProduct?._ogImage || state.promoProduct?.image || c.productImage || '';
      const ogTitle = state.promoProduct?._ogTitle || c.productTitle || '상품 보러가기';
      html += `<div style="margin:16px 0;padding:14px;background:linear-gradient(135deg,#f0f8ff,#e8f5e9);border:1px solid #b8d8f8;border-radius:10px;cursor:pointer;" onclick="window.open('${esc(c.productLink)}','_blank')">
        <div style="display:flex;gap:10px;align-items:center;">
          ${ogImg ? `<img src="${esc(ogImg)}" style="width:60px;height:60px;object-fit:cover;border-radius:6px;flex-shrink:0;" onerror="this.style.display='none'">` : ''}
          <div style="flex:1;">
            <div style="font-size:11px;color:#888;margin-bottom:2px;">🛒 추천 상품</div>
            <div style="font-size:14px;color:#03c75a;font-weight:700;">${esc(ogTitle)}</div>
            <div style="font-size:11px;color:#999;margin-top:2px;">${esc(c.productLink)}</div>
          </div>
        </div>
      </div>`;
    }

    if (c.hashtags) {
      const tags = c.hashtags.split(/[\s,]+/).filter(t => t);
      html += `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:12px;">${tags.map(t => `<span style="padding:4px 10px;background:#f5f5f5;border-radius:14px;font-size:11px;color:#555;">${esc(t)}</span>`).join('')}</div>`;
    }

    html += `<div style="margin-top:10px;font-size:11px;color:#888;text-align:right;">총 ${totalChars}자 (${c.sections?.length || 0}개 섹션)</div>`;
    container.innerHTML = html;
  }

  // ═══════════════════════════════════════
  // 발행
  // ═══════════════════════════════════════
  document.getElementById('btn-load-cats')?.addEventListener('click', loadCategories);
  loadCategories();

  async function loadCategories() {
    try {
      const result = await sendMessage('get-blog-categories', {}, 10000);
      if (result?.success && result.categories) {
        const sel = document.getElementById('publish-category');
        sel.innerHTML = '<option value="">기본</option>';
        result.categories.forEach(cat => {
          const opt = document.createElement('option');
          opt.value = cat.id || cat.categoryNo || '';
          opt.textContent = cat.label || cat.name || cat.categoryName || '';
          sel.appendChild(opt);
        });
      }
    } catch (e) { /* ignore */ }
  }

  document.getElementById('publish-time')?.addEventListener('change', (e) => {
    document.getElementById('schedule-area').style.display = e.target.value === 'schedule' ? 'block' : 'none';
  });

  const hourSel = document.getElementById('schedule-hour');
  if (hourSel && hourSel.options.length === 0) {
    for (let h = 0; h < 24; h++) {
      const opt = document.createElement('option');
      opt.value = String(h).padStart(2, '0');
      opt.textContent = String(h).padStart(2, '0');
      hourSel.appendChild(opt);
    }
  }

  document.getElementById('btn-publish')?.addEventListener('click', async () => {
    if (!state.trendGenerated) { addLog('먼저 글을 생성해주세요', 'warning'); return; }
    if (!state.settings?.blogId) { addLog('블로그 ID를 설정해주세요', 'error'); return; }

    const btn = document.getElementById('btn-publish');
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 발행 중...';
    addLog('[발행] 시작...', 'info');

    try {
      const content = state.trendGenerated;
      const postImageData = await filesToBase64(state.postImages || []);
      const promoType = getPromoType();
      const bizList = promoType === 'local-biz' ? (state.bizImages || []) : [];
      const extraImageDataUrls = [
        ...postImageData.map(p => p.data),
        ...bizList.map(b => b.data).filter(Boolean)
      ];

      const publishData = {
        content,
        productLink: content.productLink || '',
        productTitle: content.productTitle || '',
        productImage: content.productImage || state.promoProduct?.image || '',
        promoType,
        localBiz: promoType === 'local-biz' ? state.localBizInfo : null,
        imageUrls: content.imageUrls || [],
        extraImageDataUrls,
        categoryId: document.getElementById('publish-category')?.value || ''
      };

      if (document.getElementById('publish-time')?.value === 'schedule') {
        const date = document.getElementById('schedule-date')?.value;
        const hour = document.getElementById('schedule-hour')?.value || '00';
        const minute = document.getElementById('schedule-minute')?.value || '00';
        if (date) {
          publishData.scheduleDate = date;
          publishData.scheduleDay = `${date}T${hour}:${minute}:00`;
          publishData.scheduleHour = hour;
          publishData.scheduleMinute = minute;
        }
      }

      const result = await sendMessage('publish-to-blog', publishData, 120000);
      if (result?.success) {
        addLog(`[발행] 완료! ${result.postUrl || ''}`, 'success');
        document.querySelector('.tab-btn[data-tab="log"]')?.click();
      } else { addLog(`[발행] 실패: ${result?.error}`, 'error'); }
    } catch (e) { addLog(`[발행] 오류: ${e.message}`, 'error'); }
    finally { btn.disabled = false; btn.innerHTML = '✅ 블로그에 발행'; }
  });

  if (state.products?.length > 0) {
    renderProductListMain();
    populatePromoDropdown();
  }

  console.log('✅ initMainTab 초기화 완료');
}


// ===== 내 스토어 탭 =====
function initProductsTab() {
  document.getElementById('btn-load-products').addEventListener('click', loadProducts);
  document.getElementById('chk-sale-only').addEventListener('change', renderProducts);
  document.getElementById('input-product-search').addEventListener('input', renderProducts);
  document.getElementById('btn-select-all').addEventListener('click', () => selectAll(true));
  document.getElementById('btn-deselect-all').addEventListener('click', () => selectAll(false));
  document.getElementById('btn-start-batch').addEventListener('click', startBatchPublish);
  document.getElementById('btn-stop-batch').addEventListener('click', stopBatchPublish);
}

async function loadProducts() {
  const btn = document.getElementById('btn-load-products');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> 불러오는 중...';

  addLog('내 스토어 상품 불러오는 중...', 'info');

  const result = await sendMessage('load-products');

  btn.disabled = false;
  btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg> 상품 불러오기`;

  if (result?.success) {
    state.products = result.products;
    addLog(`상품 ${result.products.length}개 로드 완료`, 'success');
    renderProducts();
  } else {
    addLog(`상품 로드 실패: ${result?.error || '알 수 없는 오류'}`, 'error');
  }
}

function renderProducts() {
  const list = document.getElementById('product-list');
  const saleOnly = document.getElementById('chk-sale-only').checked;
  const search = document.getElementById('input-product-search').value.toLowerCase();

  let filtered = state.products;
  if (saleOnly) filtered = filtered.filter(p => p.statusType === 'SALE');
  if (search) filtered = filtered.filter(p => p.name.toLowerCase().includes(search));

  if (filtered.length === 0) {
    list.innerHTML = `<div class="empty-state"><p>${state.products.length === 0 ? '"상품 불러오기"를 눌러주세요' : '조건에 맞는 상품이 없습니다'}</p></div>`;
    updateSelectedCount();
    return;
  }

  list.innerHTML = filtered.map(p => {
    const selected = state.selectedIds.has(String(p.originProductNo));
    const statusClass = p.statusType === 'SALE' ? 'sale' : p.statusType === 'STOP' ? 'stop' : 'unknown';
    const statusText = p.statusType === 'SALE' ? '판매중' : p.statusType === 'STOP' ? '판매중지' : p.statusType;
    return `
      <div class="product-card ${selected ? 'selected' : ''}" data-id="${p.originProductNo}">
        <input type="checkbox" class="chk" ${selected ? 'checked' : ''}>
        <img class="thumb" src="${p.image || ''}" alt="" onerror="this.style.display='none'">
        <div class="info">
          <div class="name">${escapeHtml(p.name)}</div>
          <div class="meta">
            <span class="price">${Number(p.price).toLocaleString()}원</span>
            <span class="status ${statusClass}">${statusText}</span>
            <span class="stock">재고 ${p.stockQuantity ?? '-'}</span>
          </div>
        </div>
      </div>`;
  }).join('');

  // 클릭 이벤트
  list.querySelectorAll('.product-card').forEach(card => {
    card.addEventListener('click', (e) => {
      const id = card.dataset.id;
      if (state.selectedIds.has(id)) {
        state.selectedIds.delete(id);
      } else {
        state.selectedIds.add(id);
      }
      renderProducts();
    });
  });

  updateSelectedCount();
}

function selectAll(select) {
  const saleOnly = document.getElementById('chk-sale-only').checked;
  const search = document.getElementById('input-product-search').value.toLowerCase();
  let filtered = state.products;
  if (saleOnly) filtered = filtered.filter(p => p.statusType === 'SALE');
  if (search) filtered = filtered.filter(p => p.name.toLowerCase().includes(search));

  state.selectedIds.clear();
  if (select) {
    filtered.forEach(p => state.selectedIds.add(String(p.originProductNo)));
  }
  renderProducts();
}

function updateSelectedCount() {
  const count = state.selectedIds.size;
  document.getElementById('selected-count').textContent = `${count}개 선택`;
  const config = document.getElementById('publish-config');
  config.style.display = count > 0 ? 'block' : 'none';
}

function getSelectedProducts() {
  const selected = state.products
    .filter(p => state.selectedIds.has(String(p.originProductNo)))
    .map(p => {
      const productNo = p.channelProductNo || p.originProductNo;
      return {
        ...p,
        link: `https://smartstore.naver.com/${state.settings?.storeId || ''}/products/${productNo}`,
        imageUrl: p.image || ''
      };
    });

  if (selected.length > 0) return selected;
  if (state.singleProduct) {
    return [{
      name: state.singleProduct.name,
      price: state.singleProduct.price,
      mallName: state.singleProduct.mallName || '스마트스토어',
      link: state.singleProduct.link || '',
      imageUrl: state.singleProduct.image || ''
    }];
  }
  return [];
}

async function startBatchPublish() {
  const selected = state.products.filter(p => state.selectedIds.has(String(p.originProductNo)));
  if (selected.length === 0) {
    addLog('발행할 상품을 선택해주세요', 'warning');
    return;
  }

  if (!state.settings.geminiKey) {
    addLog('Gemini API 키를 먼저 설정해주세요', 'error');
    return;
  }
  if (!state.settings.storeId) {
    addLog('스마트스토어 ID를 먼저 설정해주세요', 'error');
    return;
  }
  if (!state.settings.blogId) {
    addLog('블로그 ID를 먼저 설정해주세요 (설정 > 네이버 블로그)', 'error');
    return;
  }

  document.getElementById('btn-start-batch').style.display = 'none';
  document.getElementById('btn-stop-batch').style.display = 'flex';
  document.getElementById('progress-area').style.display = 'block';

  addLog(`일괄 발행 시작: ${selected.length}개 상품`, 'info');
  // 로그 탭으로 자동 전환
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  const logBtn = document.querySelector('.tab-btn[data-tab="log"]');
  if (logBtn) logBtn.classList.add('active');
  const logPane = document.getElementById('pane-log');
  if (logPane) logPane.classList.add('active');

  try {
    const result = await sendMessage('batch-publish', {
      products: selected,
      settings: {
        ...state.settings,
        promptStyle: document.getElementById('select-style').value,
        publishInterval: parseInt(document.getElementById('input-interval').value) || 5,
        boldKeywords: document.getElementById('input-bold-keywords').value
      }
    }, 600000);

    if (!result?.success) {
      addLog(`일괄 발행 오류: ${result?.error || '알 수 없는 오류'}`, 'error');
    }
  } catch (error) {
    addLog(`일괄 발행 중 오류: ${error.message}`, 'error');
  } finally {
    document.getElementById('btn-start-batch').style.display = 'flex';
    document.getElementById('btn-stop-batch').style.display = 'none';
  }
}

async function stopBatchPublish() {
  await sendMessage('stop-publish');
  addLog('발행 중지 요청됨', 'warning');
  document.getElementById('btn-start-batch').style.display = 'flex';
  document.getElementById('btn-stop-batch').style.display = 'none';
}

// ===== 쇼핑 검색 탭 =====
function initSearchTab() {
  document.getElementById('btn-search-shopping').addEventListener('click', searchShopping);
  document.getElementById('input-shopping-search').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') searchShopping();
  });
}

async function searchShopping() {
  const query = document.getElementById('input-shopping-search').value.trim();
  if (!query) return;

  const btn = document.getElementById('btn-search-shopping');
  btn.disabled = true;
  btn.textContent = '검색중...';

  const result = await sendMessage('search-shopping', { query, display: 10 });

  btn.disabled = false;
  btn.textContent = '검색';

  if (result?.success) {
    state.shoppingResults = result.items;
    renderShoppingResults();
  } else {
    addLog(`검색 실패: ${result?.error}`, 'error');
  }
}

function renderShoppingResults() {
  const list = document.getElementById('shopping-results');

  if (state.shoppingResults.length === 0) {
    list.innerHTML = '<div class="empty-state"><p>검색 결과가 없습니다</p></div>';
    return;
  }

  list.innerHTML = state.shoppingResults.map((p, i) => `
    <div class="product-card" data-idx="${i}" onclick="selectShoppingProduct(${i})">
      <img class="thumb" src="${p.image}" alt="" onerror="this.style.display='none'">
      <div class="info">
        <div class="name">${p.title.replace(/<[^>]*>/g, '')}</div>
        <div class="meta">
          <span class="price">${Number(p.lprice).toLocaleString()}원</span>
          <span class="stock">${p.mallName}</span>
        </div>
      </div>
    </div>
  `).join('');
}

// 전역 함수로 노출
window.selectShoppingProduct = function(idx) {
  const product = state.shoppingResults[idx];
  if (!product) return;

  state.singleProduct = {
    name: product.title.replace(/<[^>]*>/g, ''),
    price: product.lprice,
    image: product.image,
    mallName: product.mallName,
    link: product.link
  };

  updateSelectedProductCard();
  // 발행 탭으로 전환
  document.querySelector('[data-tab="publish"]').click();
};

// ===== 발행 탭 =====
function initPublishTab() {
  document.getElementById('btn-generate').addEventListener('click', generateContent);
  document.getElementById('btn-publish-single').addEventListener('click', executePublish);
  document.getElementById('btn-load-categories')?.addEventListener('click', loadCategories);
  document.querySelectorAll('input[name="publish-time"]').forEach(el => {
    el.addEventListener('change', toggleScheduleUI);
  });
  initScheduleSelectors();
}

function initScheduleSelectors() {
  const hourSelect = document.getElementById('schedule-hour');
  if (hourSelect && hourSelect.options.length === 0) {
    for (let h = 0; h < 24; h++) {
      const opt = document.createElement('option');
      opt.value = String(h).padStart(2, '0');
      opt.textContent = String(h).padStart(2, '0');
      if (h === 9) opt.selected = true;
      hourSelect.appendChild(opt);
    }
  }

  const dateInput = document.getElementById('schedule-date');
  if (dateInput) {
    const today = new Date().toISOString().split('T')[0];
    dateInput.min = today;
    if (!dateInput.value) dateInput.value = today;
  }
}

async function loadCategories() {
  const select = document.getElementById('category-select');
  if (!select) return;

  select.innerHTML = '<option value="">카테고리 로딩중...</option>';
  select.disabled = true;

  try {
    const response = await chrome.runtime.sendMessage({ action: 'get-blog-categories' });
    if (response?.success && response.categories) {
      select.innerHTML = '';
      response.categories.forEach(cat => {
        const option = document.createElement('option');
        option.value = cat.id;
        option.textContent = cat.label;
        if (cat.checked) option.selected = true;
        select.appendChild(option);
      });
      select.disabled = false;
      addLog('카테고리 로드 완료', 'success');
    } else {
      select.innerHTML = '<option value="">카테고리 로드 실패</option>';
      addLog(response?.error || '카테고리 로드 실패', 'error');
    }
  } catch (e) {
    select.innerHTML = '<option value="">에디터 탭을 먼저 열어주세요</option>';
    addLog('카테고리 로드 오류: ' + e.message, 'error');
  }
}

function toggleScheduleUI() {
  const mode = document.querySelector('input[name="publish-time"]:checked')?.value;
  const scheduleArea = document.getElementById('schedule-options');
  if (scheduleArea) {
    scheduleArea.style.display = mode === 'schedule' ? 'block' : 'none';
  }
}

function renderStyleGrid() {
  const grid = document.getElementById('style-grid');
  grid.innerHTML = Object.entries(STYLE_DATA).map(([key, s]) => `
    <div class="style-card ${key === state.selectedStyle ? 'active' : ''}" data-style="${key}">
      <span class="style-icon">${s.icon}</span>
      <div class="style-info">
        <span class="style-name">${s.name}</span>
        <span class="style-desc">${s.desc}</span>
      </div>
    </div>
  `).join('');

  grid.querySelectorAll('.style-card').forEach(card => {
    card.addEventListener('click', () => {
      state.selectedStyle = card.dataset.style;
      grid.querySelectorAll('.style-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
    });
  });
}

function updateSelectedProductCard() {
  const card = document.getElementById('selected-product-card');
  const p = state.singleProduct;

  if (!p) {
    card.innerHTML = '<div class="empty-state small"><p>내 스토어 또는 쇼핑검색에서<br>상품을 선택하세요</p></div>';
    return;
  }

  card.innerHTML = `
    <div class="selected-product-info">
      <img class="thumb" src="${p.image || ''}" alt="" onerror="this.style.display='none'">
      <div class="detail">
        <div class="name">${escapeHtml(p.name)}</div>
        <div class="price">${Number(p.price).toLocaleString()}원</div>
      </div>
    </div>
  `;
}

async function generateContent() {
  if (!state.singleProduct) {
    addLog('먼저 상품을 선택해주세요', 'warning');
    return;
  }
  if (!state.settings.geminiKey) {
    addLog('Gemini API 키를 먼저 설정해주세요', 'error');
    return;
  }

  const btn = document.getElementById('btn-generate');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> 생성 중...';

  addLog('AI 글 생성 중...', 'info');

  const keyword = document.getElementById('input-single-keyword').value || state.singleProduct.name.split(' ').slice(0, 3).join(' ');

  try {
    const result = await sendMessage('generate-content', {
      product: {
        title: state.singleProduct.name,
        lprice: state.singleProduct.price,
        mallName: state.singleProduct.mallName || '스마트스토어'
      },
      keyword,
      style: state.selectedStyle,
      geminiKey: state.settings.geminiKey
    });

    if (result?.success) {
      state.generatedContent = result.content;
      renderPreview(result.content);
      addLog(`글 생성 완료: ${result.content.title}`, 'success');
    } else {
      addLog(`글 생성 실패: ${result?.error || '알 수 없는 오류'}`, 'error');
    }
  } catch (error) {
    addLog(`생성 중 오류: ${error.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg> AI 글 생성`;
  }
}

async function generateContentForProduct(product, style, keywordsInput) {
  const keyword = keywordsInput || product.name.split(' ').slice(0, 3).join(' ');
  const result = await sendMessage('generate-content', {
    product: {
      title: product.name,
      lprice: product.price,
      mallName: product.mallName || '스마트스토어'
    },
    keyword,
    style: style || state.selectedStyle,
    geminiKey: state.settings.geminiKey
  }, 30000);
  if (!result?.success) {
    throw new Error(result?.error || 'AI 글 생성 실패');
  }
  return result.content;
}

async function executePublish() {
  const selectedProducts = getSelectedProducts();
  if (selectedProducts.length === 0) {
    addLog('발행할 상품을 선택해주세요.', 'warning');
    return;
  }
  if (!state.settings.geminiKey) {
    addLog('Gemini API 키를 먼저 설정해주세요.', 'error');
    return;
  }
  if (!state.settings.blogId) {
    addLog('블로그 ID를 먼저 설정해주세요.', 'error');
    return;
  }

  const publishMode = document.querySelector('input[name="publish-time"]:checked')?.value || 'now';
  const categoryId = document.getElementById('category-select')?.value || '';
  const styleSelect = document.getElementById('style-select')?.value || state.selectedStyle || 'review';
  const intervalInput = document.getElementById('publish-interval')?.value || '5';
  const keywordsInput = document.getElementById('emphasis-keywords')?.value || '';

  let scheduleOptions = {};
  if (publishMode === 'schedule') {
    const scheduleDate = document.getElementById('schedule-date')?.value;
    const scheduleHour = document.getElementById('schedule-hour')?.value;
    const scheduleMinute = document.getElementById('schedule-minute')?.value;

    if (!scheduleDate) {
      addLog('예약 날짜를 선택해주세요.', 'warning');
      return;
    }

    const target = new Date(scheduleDate);
    const now = new Date();
    const monthDiff = (target.getFullYear() - now.getFullYear()) * 12 +
                      (target.getMonth() - now.getMonth());

    scheduleOptions = {
      scheduleDate: `${target.getFullYear()}. ${String(target.getMonth() + 1).padStart(2, '0')}. ${String(target.getDate()).padStart(2, '0')}`,
      scheduleDay: target.getDate(),
      scheduleMonthDiff: monthDiff > 0 ? monthDiff : 0,
      scheduleHour: scheduleHour || '09',
      scheduleMinute: scheduleMinute || '00'
    };
  }

  const btn = document.getElementById('btn-publish-single');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 발행 중...';
  }

  let successCount = 0;
  let failCount = 0;
  const interval = parseInt(intervalInput, 10) * 60 * 1000;

  for (let i = 0; i < selectedProducts.length; i++) {
    const product = selectedProducts[i];
    addLog(`[${i + 1}/${selectedProducts.length}] ${product.name} 발행 시작...`, 'info');

    try {
      const content = await generateContentForProduct(product, styleSelect, keywordsInput);
      if (i === 0) {
        state.generatedContent = content;
        renderPreview(content);
      }

      const postData = {
        title: content.title,
        sections: content.sections,
        hashtags: content.hashtags,
        productLink: product.link || `https://smartstore.naver.com/${state.settings?.storeId || ''}`,
        productTitle: product.name,
        imageUrl: product.imageUrl
      };

      const publishOptions = {
        categoryId: categoryId,
        tags: String(content.hashtags || '').replace(/#/g, '').split(/[\s,]+/).filter(t => t.trim()),
        ...scheduleOptions
      };

      if (publishMode === 'schedule' && i > 0) {
        const baseDate = new Date(document.getElementById('schedule-date')?.value);
        const baseHour = parseInt(scheduleOptions.scheduleHour || '9', 10);
        const baseMinute = parseInt(scheduleOptions.scheduleMinute || '0', 10);
        baseDate.setHours(baseHour, baseMinute + (i * parseInt(intervalInput, 10)), 0);

        publishOptions.scheduleDay = baseDate.getDate();
        publishOptions.scheduleHour = String(baseDate.getHours()).padStart(2, '0');
        publishOptions.scheduleMinute = String(Math.floor(baseDate.getMinutes() / 10) * 10).padStart(2, '0');

        const monthDiff = (baseDate.getFullYear() - new Date().getFullYear()) * 12 +
                          (baseDate.getMonth() - new Date().getMonth());
        publishOptions.scheduleMonthDiff = monthDiff > 0 ? monthDiff : 0;
      }

      const result = await chrome.runtime.sendMessage({
        action: 'execute-blog-post',
        postData,
        publishOptions
      });

      if (result?.success) {
        successCount++;
        addLog(`✅ ${product.name} 발행 성공!`, 'success');
      } else {
        failCount++;
        addLog(`❌ ${product.name} 발행 실패: ${result?.error || '알 수 없는 오류'}`, 'error');
      }
    } catch (e) {
      failCount++;
      addLog(`❌ ${product.name} 에러: ${e.message}`, 'error');
    }

    if (i < selectedProducts.length - 1) {
      addLog(`⏳ ${intervalInput}분 대기 중...`, 'info');
      await new Promise(r => setTimeout(r, interval));
    }
  }

  addLog(`=== 완료: 성공 ${successCount}, 실패 ${failCount} ===`, failCount === 0 ? 'success' : 'warning');
  if (btn) {
    btn.disabled = false;
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m5 12 5 5L20 7"/></svg> 블로그에 발행';
  }
}

function renderPreview(content) {
  const area = document.getElementById('preview-area');
  const card = document.getElementById('preview-card');
  area.style.display = 'block';

  let html = `<div class="preview-title">${escapeHtml(content.title)}</div>`;

  for (const section of content.sections || []) {
    html += `
      <div class="preview-section">
        <div class="preview-subtitle">${escapeHtml(section.subtitle)}</div>
        <div class="preview-body">${escapeHtml(section.body)}</div>
      </div>`;
  }

  if (content.hashtags) {
    const tags = content.hashtags.split(/[\s,]+/).filter(t => t);
    html += `<div class="preview-tags">${tags.map(t => `<span class="preview-tag">${escapeHtml(t)}</span>`).join('')}</div>`;
  }

  card.innerHTML = html;
  card.scrollTop = 0;
}

async function publishSingle() {
  if (!state.generatedContent) {
    addLog('먼저 AI 글을 생성해주세요', 'warning');
    return;
  }
  if (!state.settings.blogId) {
    addLog('블로그 ID를 먼저 설정해주세요 (설정 > 네이버 블로그)', 'error');
    return;
  }

  const btn = document.getElementById('btn-publish-single');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> 발행 중...';

  addLog('블로그 발행 시작...', 'info');

  const productLink = state.singleProduct?.link || '';

  try {
    const result = await sendMessage('publish-to-blog', {
      content: state.generatedContent,
      productLink,
      boldKeywords: document.getElementById('input-single-keyword').value,
      imageUrls: state.singleProduct?.image ? [state.singleProduct.image] : []
    }, 30000);

    if (result?.success) {
      addLog('블로그 발행 완료!', 'success');
    } else {
      addLog(`발행 실패: ${result?.error || '알 수 없는 오류'}`, 'error');
    }
  } catch (error) {
    addLog(`발행 중 오류: ${error.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m5 12 5 5L20 7"/></svg> 블로그에 발행`;
  }
}

// =============================================
// 수집 설정 + 미리보기 리스트 기능
// =============================================
function initCollectAndPreview() {
  document.getElementById('btn-toggle-collect')?.addEventListener('click', () => {
    const body = document.getElementById('collect-settings-body');
    const btn = document.getElementById('btn-toggle-collect');
    if (!body || !btn) return;
    if (body.style.display === 'none') {
      body.style.display = 'block';
      btn.textContent = '접기';
    } else {
      body.style.display = 'none';
      btn.textContent = '펼치기';
    }
  });

  document.getElementById('btn-toggle-preview')?.addEventListener('click', () => {
    const body = document.getElementById('preview-list-body');
    const btn = document.getElementById('btn-toggle-preview');
    if (!body || !btn) return;
    if (body.style.display === 'none') {
      body.style.display = 'block';
      btn.textContent = '접기';
    } else {
      body.style.display = 'none';
      btn.textContent = '펼치기';
    }
  });

  document.getElementById('btn-start-collect')?.addEventListener('click', startCollecting);

  document.getElementById('check-select-all')?.addEventListener('change', (e) => {
    state.previewItems.forEach(item => { item.selected = e.target.checked; });
    renderPreviewList();
  });

  document.getElementById('btn-batch-publish')?.addEventListener('click', startCollectedBatchPublish);
  loadBatchCategories();

  chrome.storage.local.get('previewItems', (r) => {
    if (r.previewItems?.length) {
      state.previewItems = r.previewItems;
      const card = document.getElementById('preview-list-card');
      if (card) card.style.display = 'block';
      renderPreviewList();
    }
  });
}

async function loadBatchCategories() {
  try {
    const result = await sendMessage('get-blog-categories', {}, 10000);
    if (result?.success && result.categories) {
      const sel = document.getElementById('batch-category');
      if (!sel) return;
      result.categories.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat.id || cat.categoryNo || '';
        opt.textContent = cat.label || cat.name || cat.categoryName || '';
        sel.appendChild(opt);
      });
    }
  } catch (e) {
    // ignore
  }
}

async function startCollecting() {
  const btn = document.getElementById('btn-start-collect');
  const status = document.getElementById('collect-status');
  if (!btn || !status) return;
  btn.disabled = true;
  btn.textContent = '수집 중...';
  status.textContent = '';

  const config = {
    entertainmentCount: parseInt(document.getElementById('collect-entertainment')?.value) || 0,
    sportsCount: parseInt(document.getElementById('collect-sports')?.value) || 0,
    economyCount: parseInt(document.getElementById('collect-economy')?.value) || 0,
    blogCount: parseInt(document.getElementById('collect-blog-count')?.value) || 0,
    blogUrl: document.getElementById('collect-blog-url')?.value?.trim() || '',
    keywordCount: parseInt(document.getElementById('collect-keyword-count')?.value) || 0,
    keyword: document.getElementById('collect-keyword')?.value?.trim() || ''
  };
  state.collectConfig = config;

  const totalRequested = config.entertainmentCount + config.sportsCount + config.economyCount + config.blogCount + config.keywordCount;
  if (totalRequested === 0) {
    addLog('수집할 건수를 1개 이상 설정해주세요', 'warning');
    btn.disabled = false;
    btn.textContent = '수집 시작';
    return;
  }

  addLog(`[수집] 총 ${totalRequested}건 수집 시작...`, 'info');

  try {
    const result = await sendMessage('collect-articles', { config }, 60000);
    if (result?.success) {
      state.previewItems = result.items || [];
      chrome.storage.local.set({ previewItems: state.previewItems });
      enrichPreviewItems();
      const card = document.getElementById('preview-list-card');
      if (card) card.style.display = 'block';
      renderPreviewList();
      status.textContent = `기사 수집 완료: ${result.totalCount}건`;
      status.style.color = '#03c75a';
      addLog(`[수집] ${result.totalCount}건 수집 완료`, 'success');
    } else {
      status.textContent = `수집 실패: ${result?.error}`;
      status.style.color = '#e74c3c';
      addLog(`[수집] 실패: ${result?.error}`, 'error');
    }
  } catch (e) {
    status.textContent = `오류: ${e.message}`;
    status.style.color = '#e74c3c';
    addLog(`[수집] 오류: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '수집 시작';
  }
}

async function enrichPreviewItems() {
  for (let i = 0; i < state.previewItems.length; i++) {
    const item = state.previewItems[i];
    if (item.sourceUrl && (!item.excerpt || item.excerpt.length < 50)) {
      try {
        const result = await sendMessage('enrich-article', { url: item.sourceUrl }, 15000);
        if (result?.success) {
          if (result.excerpt) state.previewItems[i].excerpt = result.excerpt;
          if (result.keyword && !item.imageKeywords) state.previewItems[i].imageKeywords = result.keyword;
          if (result.image) state.previewItems[i].image = result.image;
        }
      } catch (e) {
        // skip
      }
    }
  }
  chrome.storage.local.set({ previewItems: state.previewItems });
  renderPreviewList();
}

function renderPreviewList() {
  const container = document.getElementById('preview-items-list');
  const countEl = document.getElementById('preview-count');
  if (!container) return;

  const selected = state.previewItems.filter(i => i.selected).length;
  if (countEl) countEl.textContent = `${selected}/${state.previewItems.length}건 선택`;

  if (state.previewItems.length === 0) {
    container.innerHTML = '<div style="padding:20px;text-align:center;color:#aaa;font-size:13px;">수집된 기사가 없습니다</div>';
    return;
  }

  const categoryLabels = {
    entertainment: '연예', sports: '스포츠', economy: '경제',
    blog: '블로그', keyword: '키워드', food: '맛집', health: '건강',
    it: 'IT', travel: '여행', beauty: '뷰티', fashion: '패션'
  };
  const categoryColors = {
    entertainment: '#e91e63', sports: '#2196f3', economy: '#ff9800',
    blog: '#03c75a', keyword: '#9c27b0'
  };

  container.innerHTML = state.previewItems.map((item, idx) => `
    <div class="preview-item" data-idx="${idx}" style="padding:12px;border:1px solid ${item.selected ? '#03c75a' : '#e0e0e0'};border-radius:10px;margin-bottom:8px;background:${item.status === 'done' ? '#f0fff4' : item.status === 'error' ? '#fff5f5' : '#fff'};transition:all 0.2s;">
      <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
        <input type="checkbox" class="item-check" data-idx="${idx}" ${item.selected ? 'checked' : ''} style="margin-top:3px;cursor:pointer;">
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <span style="font-size:12px;font-weight:700;color:#333;">${idx + 1}.</span>
            <span style="font-size:10px;padding:2px 6px;border-radius:4px;background:${categoryColors[item.category] || '#666'};color:#fff;font-weight:600;">[${categoryLabels[item.category] || item.category}]</span>
            ${item.status === 'done' ? '<span style="font-size:10px;color:#03c75a;font-weight:600;">✅ 발행완료</span>' : ''}
            ${item.status === 'error' ? '<span style="font-size:10px;color:#e74c3c;font-weight:600;">❌ 실패</span>' : ''}
          </div>
          <div style="font-size:13px;font-weight:600;color:#333;line-height:1.4;word-break:break-word;">${escapeHtml(item.title)}</div>
        </div>
      </div>

      ${item.excerpt ? `<div style="font-size:11px;color:#666;line-height:1.5;margin-bottom:8px;max-height:60px;overflow:hidden;word-break:break-word;">본문: ${escapeHtml(item.excerpt.substring(0, 200))}${item.excerpt.length > 200 ? '...' : ''}</div>` : ''}
      ${item.sourceUrl ? `<div style="margin-bottom:8px;"><a href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noopener" style="font-size:11px;color:#03c75a;word-break:break-all;">${escapeHtml(item.sourceUrl.substring(0, 80))}${item.sourceUrl.length > 80 ? '...' : ''}</a></div>` : ''}

      <div style="display:flex;gap:6px;align-items:center;">
        <label style="font-size:11px;font-weight:600;color:#555;white-space:nowrap;">이미지 키워드</label>
        <input type="text" class="item-image-kw" data-idx="${idx}" value="${escapeHtml(item.imageKeywords || '')}" placeholder="이미지 검색용 키워드" style="flex:1;padding:5px 8px;border:1px solid #ddd;border-radius:6px;font-size:11px;">
      </div>

      <div style="display:flex;gap:6px;margin-top:6px;align-items:center;">
        <button class="btn-item-folder" data-idx="${idx}" style="padding:5px 10px;background:#5c6bc0;color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;">이미지 폴더</button>
        <span class="item-image-count" data-idx="${idx}" style="font-size:11px;color:#888;">${item.localImages?.length ? item.localImages.length + '개 선택' : ''}</span>
        <div style="flex:1;"></div>
        <button class="btn-item-delete" data-idx="${idx}" style="padding:5px 10px;background:#fff;color:#e74c3c;border:1px solid #e74c3c;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;">삭제</button>
      </div>

      <input type="file" class="item-file-input" data-idx="${idx}" accept="image/*" multiple style="display:none;">
    </div>
  `).join('');

  container.querySelectorAll('.item-check').forEach(cb => {
    cb.addEventListener('change', (e) => {
      const idx = parseInt(e.target.dataset.idx);
      state.previewItems[idx].selected = e.target.checked;
      chrome.storage.local.set({ previewItems: state.previewItems });
      renderPreviewList();
    });
  });

  container.querySelectorAll('.item-image-kw').forEach(input => {
    input.addEventListener('input', (e) => {
      const idx = parseInt(e.target.dataset.idx);
      state.previewItems[idx].imageKeywords = e.target.value;
    });
    input.addEventListener('blur', () => {
      chrome.storage.local.set({ previewItems: state.previewItems });
    });
  });

  container.querySelectorAll('.btn-item-folder').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.target.dataset.idx);
      const fileInput = container.querySelector(`.item-file-input[data-idx="${idx}"]`);
      fileInput?.click();
    });
  });

  container.querySelectorAll('.item-file-input').forEach(input => {
    input.addEventListener('change', async (e) => {
      const idx = parseInt(e.target.dataset.idx);
      const files = Array.from(e.target.files || []);
      try {
        const dataUrls = await Promise.all(files.map(fileToDataUrl));
        state.previewItems[idx].localImages = dataUrls;
        state.previewItems[idx]._files = files;
        chrome.storage.local.set({ previewItems: state.previewItems });
        const ce = container.querySelector(`.item-image-count[data-idx="${idx}"]`);
        if (ce) ce.textContent = files.length + '개 선택';
        addLog(`[미리보기] ${idx + 1}번 항목에 이미지 ${files.length}개 선택`, 'info');
      } catch (err) {
        addLog(`[미리보기] 이미지 읽기 실패: ${err.message}`, 'error');
      }
    });
  });

  container.querySelectorAll('.btn-item-delete').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.target.dataset.idx);
      state.previewItems.splice(idx, 1);
      chrome.storage.local.set({ previewItems: state.previewItems });
      renderPreviewList();
      addLog(`[미리보기] ${idx + 1}번 항목 삭제`, 'info');
    });
  });
}

async function startCollectedBatchPublish() {
  const selectedItems = state.previewItems.filter(i => i.selected && i.status !== 'done');
  if (selectedItems.length === 0) {
    addLog('발행할 항목을 선택해주세요', 'warning');
    return;
  }
  if (!state.settings.geminiKey) {
    addLog('Gemini API 키를 먼저 설정해주세요', 'error');
    return;
  }
  if (!state.settings.blogId) {
    addLog('블로그 ID를 먼저 설정해주세요', 'error');
    return;
  }

  const mode = document.getElementById('batch-mode')?.value || 'trend-only';
  const style = document.getElementById('batch-style')?.value || 'visit-review';
  const intervalMinutes = parseInt(document.getElementById('batch-interval')?.value) || 5;
  const categoryId = document.getElementById('batch-category')?.value || '';

  const progressDiv = document.getElementById('batch-progress');
  const progressFill = document.getElementById('batch-progress-fill');
  const progressText = document.getElementById('batch-progress-text');
  if (progressDiv) progressDiv.style.display = 'block';

  const btn = document.getElementById('btn-batch-publish');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 발행 진행 중...';
  }

  addLog(`[배치] ${selectedItems.length}건 묶음 발행 시작 (간격: ${intervalMinutes}분)`, 'info');

  const options = { geminiKey: state.settings.geminiKey, mode, style, intervalMinutes, categoryId };

  if (mode === 'product-trend' && state.promoProduct) {
    options.promoProduct = {
      name: state.promoProduct.name,
      price: state.promoProduct.price,
      link: `https://smartstore.naver.com/${state.settings.storeId}/products/${state.promoProduct.originProductNo}`,
      image: state.promoProduct.image || ''
    };
    options.productLink = options.promoProduct.link;
    options.productTitle = state.promoProduct.name;
  }
  if (mode === 'local-biz' && state.localBizInfo) {
    options.localBiz = state.localBizInfo;
  }

  try {
    const timeout = selectedItems.length * (intervalMinutes * 60 + 120) * 1000;
    const result = await sendMessage('publish-bundle', { items: selectedItems, options }, timeout);
    if (result?.success) {
      result.results.forEach(r => {
        const item = state.previewItems.find(i => i.id === r.id);
        if (item) {
          item.status = r.success ? 'done' : 'error';
          if (r.error) item.error = r.error;
        }
      });
      chrome.storage.local.set({ previewItems: state.previewItems });
      renderPreviewList();
      if (progressFill) progressFill.style.width = '100%';
      if (progressText) progressText.textContent = `완료! ${result.totalPublished}/${selectedItems.length}건 발행 성공`;
      addLog(`[배치] 완료: ${result.totalPublished}/${selectedItems.length}건 성공`, 'success');
    } else {
      if (progressText) progressText.textContent = `실패: ${result?.error}`;
      addLog(`[배치] 실패: ${result?.error}`, 'error');
    }
  } catch (e) {
    if (progressText) progressText.textContent = `오류: ${e.message}`;
    addLog(`[배치] 오류: ${e.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m5 12 5 5L20 7"/></svg> 선택 항목 묶음 발행';
    }
  }
}

// ===== 로그 탭 =====
function initLogTab() {
  document.getElementById('btn-clear-log').addEventListener('click', () => {
    state.logs = [];
    document.getElementById('log-console').innerHTML = '';
  });
}

function addLog(message, type = 'info') {
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

  state.logs.push({ message, type, time });

  const console = document.getElementById('log-console');
  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.innerHTML = `<span class="log-time">${time}</span><span class="log-msg">${escapeHtml(message)}</span>`;
  console.appendChild(entry);
  console.scrollTop = console.scrollHeight;
}

// ===== 메시지 통신 =====
function sendMessage(action, data = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      reject(new Error(`요청 타임아웃 (${action})`));
    }, timeoutMs);

    try {
      chrome.runtime.sendMessage({ action, data }, response => {
        clearTimeout(timeoutId);
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response || { success: false, error: '응답 없음' });
      });
    } catch (error) {
      clearTimeout(timeoutId);
      reject(error);
    }
  });
}

function initMessageListener() {
  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === 'log') {
      addLog(message.data.message, message.data.type);
    }
    if (message.action === 'progress') {
      updateProgress(message.data);
    }
  });
}

function updateProgress(data) {
  const fill = document.getElementById('progress-fill');
  const text = document.getElementById('progress-text');
  const pct = Math.round((data.current / data.total) * 100);
  fill.style.width = `${pct}%`;
  text.textContent = `${data.current} / ${data.total}`;

  if (data.done) {
    document.getElementById('btn-start-batch').style.display = 'flex';
    document.getElementById('btn-stop-batch').style.display = 'none';
    addLog(`일괄 발행 완료 - 성공: ${data.results.success}, 실패: ${data.results.fail}`, 'success');
  }
}

// ===== 유틸 =====
function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('파일 읽기 실패'));
    reader.readAsDataURL(file);
  });
}

// ============================================================
//  트렌드 모드 (모드1: 상품+트렌드, 모드2: 트렌드단독, 모드3: 자영업)
// ============================================================

function initTrendTab() {
  // 모드 선택 버튼
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => {
        b.classList.remove('active');
        b.style.borderColor = '#ddd';
        b.style.background = '#fff';
        b.style.color = '#888';
      });
      btn.classList.add('active');
      btn.style.borderColor = '#03c75a';
      btn.style.background = '#e8f8ee';
      btn.style.color = '#03c75a';

      state.trendMode = btn.dataset.mode;
      updateTrendModeUI();
    });
  });

  // 카테고리 버튼
  document.querySelectorAll('.category-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.category-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.currentTrendCategory = btn.dataset.category;
      state.trendingItems = [];
      state.selectedArticle = null;
      state.trendGenerated = null;
      renderTrendItems();
      updateTrendUI();
    });
  });

  // 버튼 이벤트
  document.getElementById('btn-fetch-trends').addEventListener('click', fetchTrendingTopics);
  document.getElementById('btn-fetch-article').addEventListener('click', fetchManualArticle);
  document.getElementById('btn-generate-trend').addEventListener('click', generateTrendContent);
  document.getElementById('btn-publish-trend').addEventListener('click', publishTrendPost);

  // 자영업 저장 버튼
  document.getElementById('btn-save-local-biz')?.addEventListener('click', saveLocalBizInfo);

  // 상품 선택 드롭다운
  document.getElementById('select-promo-product')?.addEventListener('change', (e) => {
    const idx = parseInt(e.target.value);
    if (!isNaN(idx) && state.products[idx]) {
      state.promoProduct = state.products[idx];
      const info = document.getElementById('promo-product-info');
      info.style.display = 'block';
      info.innerHTML = `<strong>${escapeHtml(state.promoProduct.name)}</strong><br>가격: ${(state.promoProduct.price || 0).toLocaleString()}원<br>링크: <a href="https://smartstore.naver.com/${state.settings.storeId}/products/${state.promoProduct.originProductNo}" target="_blank" style="color:#03c75a;">상품 보기</a>`;
    } else {
      state.promoProduct = null;
      document.getElementById('promo-product-info').style.display = 'none';
    }
  });

  // 발행 시간 토글
  document.getElementById('trend-publish-time')?.addEventListener('change', (e) => {
    document.getElementById('trend-schedule-area').style.display = e.target.value === 'schedule' ? 'block' : 'none';
  });

  // 시간 옵션 생성
  const hourSel = document.getElementById('trend-schedule-hour');
  const minSel = document.getElementById('trend-schedule-min');
  if (hourSel) {
    for (let h = 0; h < 24; h++) {
      const opt = document.createElement('option');
      opt.value = String(h).padStart(2, '0');
      opt.textContent = String(h).padStart(2, '0') + '시';
      hourSel.appendChild(opt);
    }
    hourSel.value = '09';
  }
  if (minSel) {
    for (let m = 0; m < 60; m += 10) {
      const opt = document.createElement('option');
      opt.value = String(m).padStart(2, '0');
      opt.textContent = String(m).padStart(2, '0') + '분';
      minSel.appendChild(opt);
    }
    minSel.value = '00';
  }

  // 오늘 날짜 기본값
  const dateInput = document.getElementById('trend-schedule-date');
  if (dateInput) {
    const today = new Date();
    dateInput.value = today.toISOString().split('T')[0];
  }

  // 카테고리 로드
  loadTrendCategories();

  // 초기 모드
  state.trendMode = 'product-trend';
  state.promoProduct = null;
  state.localBizInfo = null;
  updateTrendModeUI();
}

function updateTrendModeUI() {
  const mode = state.trendMode || 'product-trend';
  const productSelector = document.getElementById('product-trend-selector');
  const localBizRegister = document.getElementById('local-biz-register');
  const modeDesc = document.getElementById('mode-description');

  if (productSelector) productSelector.style.display = (mode === 'product-trend') ? 'block' : 'none';
  if (localBizRegister) localBizRegister.style.display = (mode === 'local-biz') ? 'block' : 'none';

  const descriptions = {
    'product-trend': '트렌드 뉴스 주제로 글을 쓰면서 내 스마트스토어 상품을 자연스럽게 홍보합니다. 주제가 무한하므로 같은 상품으로 계속 글을 쓸 수 있습니다.',
    'trend-only': '트렌드 뉴스를 바탕으로 블로그 글을 작성합니다. 상품 홍보 없이 순수 콘텐츠 블로그를 운영할 때 적합합니다.',
    'local-biz': '스마트스토어가 없는 자영업자를 위한 모드입니다. 내 업체/상품 정보를 직접 입력하고, 트렌드 뉴스에 자연스럽게 홍보를 넣습니다.'
  };
  if (modeDesc) modeDesc.textContent = descriptions[mode] || '';

  if (mode === 'product-trend') {
    populatePromoProducts();
  }

  if (mode === 'local-biz') {
    loadLocalBizInfo();
  }
}

function populatePromoProducts() {
  const select = document.getElementById('select-promo-product');
  if (!select) return;

  select.innerHTML = '<option value="">상품을 선택하세요</option>';

  if (state.products.length === 0) {
    select.innerHTML = '<option value="">내 스토어 탭에서 상품을 먼저 로드하세요</option>';
    return;
  }

  state.products.forEach((p, i) => {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = `${p.name} (${(p.price || 0).toLocaleString()}원)`;
    select.appendChild(opt);
  });
}

function saveLocalBizInfo() {
  const name = document.getElementById('local-biz-name')?.value?.trim();
  const desc = document.getElementById('local-biz-desc')?.value?.trim();

  if (!name || !desc) {
    addLog('상품/업체명과 설명은 필수입니다', 'warning');
    return;
  }

  state.localBizInfo = {
    name,
    description: desc,
    contact: document.getElementById('local-biz-contact')?.value?.trim() || '',
    link: document.getElementById('local-biz-link')?.value?.trim() || '',
    keywords: document.getElementById('local-biz-keywords')?.value?.trim() || ''
  };

  chrome.storage.local.set({ localBizInfo: state.localBizInfo });

  document.getElementById('local-biz-saved').style.display = 'block';
  document.getElementById('local-biz-saved-name').textContent = name;
  addLog(`[자영업] 상품 정보 저장: ${name}`, 'success');
}

function loadLocalBizInfo() {
  chrome.storage.local.get('localBizInfo', (result) => {
    if (result.localBizInfo) {
      state.localBizInfo = result.localBizInfo;
      const info = state.localBizInfo;
      if (document.getElementById('local-biz-name')) document.getElementById('local-biz-name').value = info.name || '';
      if (document.getElementById('local-biz-desc')) document.getElementById('local-biz-desc').value = info.description || '';
      if (document.getElementById('local-biz-contact')) document.getElementById('local-biz-contact').value = info.contact || '';
      if (document.getElementById('local-biz-link')) document.getElementById('local-biz-link').value = info.link || '';
      if (document.getElementById('local-biz-keywords')) document.getElementById('local-biz-keywords').value = info.keywords || '';

      document.getElementById('local-biz-saved').style.display = 'block';
      document.getElementById('local-biz-saved-name').textContent = info.name;
    }
  });
}

async function loadTrendCategories() {
  try {
    const result = await sendMessage('get-blog-categories', {}, 10000);
    if (result?.success && result.categories) {
      const select = document.getElementById('trend-publish-category');
      if (select) {
        select.innerHTML = '<option value="">기본</option>';
        result.categories.forEach(cat => {
          const opt = document.createElement('option');
          opt.value = cat.id || cat.categoryNo || '';
          opt.textContent = cat.label || cat.name || cat.categoryName || '';
          select.appendChild(opt);
        });
      }
    }
  } catch (e) {
    // 카테고리 로드 실패는 무시
  }
}

async function fetchTrendingTopics() {
  const btn = document.getElementById('btn-fetch-trends');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> 불러오는 중...';

  addLog(`[트렌드] ${state.currentTrendCategory} 카테고리 불러오는 중...`, 'info');

  try {
    const result = await sendMessage('fetch-shortents', {
      category: state.currentTrendCategory
    }, 15000);

    if (result?.success) {
      state.trendingItems = result.items || [];
      renderTrendItems();
      document.getElementById('trend-items').style.display = 'block';
      addLog(`[트렌드] ${state.trendingItems.length}개 기사 불러옴`, 'success');
    } else {
      addLog(`[트렌드] 불러오기 실패: ${result?.error}`, 'error');
    }
  } catch (error) {
    addLog(`[트렌드] 오류: ${error.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg> 트렌드 불러오기';
  }
}

function renderTrendItems() {
  const list = document.getElementById('items-list');

  if (state.trendingItems.length === 0) {
    list.innerHTML = '<div class="empty-state small"><p>트렌드를 불러와주세요</p></div>';
    return;
  }

  list.innerHTML = state.trendingItems.map((item, i) => `
    <div class="trend-item" data-idx="${i}">
      <div class="trend-item-title">${escapeHtml(item.title)}</div>
      <div class="trend-item-meta">
        ${item.timeText ? `<span>${escapeHtml(item.timeText)}</span>` : ''}
        ${item.keyword ? `<span class="trend-keyword">${escapeHtml(item.keyword)}</span>` : ''}
      </div>
    </div>
  `).join('');

  list.querySelectorAll('.trend-item').forEach(el => {
    el.addEventListener('click', () => selectTrendingItem(parseInt(el.dataset.idx)));
  });
}

function selectTrendingItem(idx) {
  const item = state.trendingItems[idx];
  if (!item) return;

  document.querySelectorAll('.trend-item').forEach(el => el.classList.remove('active'));
  document.querySelector(`.trend-item[data-idx="${idx}"]`)?.classList.add('active');

  state.selectedArticle = {
    title: item.title,
    content: item.summary || '',
    url: item.url,
    keyword: item.keyword
  };
  state.trendGenerated = null;

  updateTrendUI();
  addLog(`[트렌드] 기사 선택: ${item.title.substring(0, 30)}...`, 'info');
}

async function fetchManualArticle() {
  const url = document.getElementById('input-article-url').value.trim();
  if (!url) {
    addLog('기사 URL을 입력해주세요', 'warning');
    return;
  }

  const btn = document.getElementById('btn-fetch-article');
  btn.disabled = true;
  btn.textContent = '불러오는 중...';

  addLog('[트렌드] 기사 내용 불러오는 중...', 'info');

  try {
    const result = await sendMessage('fetch-article', { url }, 15000);

    if (result?.success) {
      state.selectedArticle = result.article;
      state.trendGenerated = null;
      updateTrendUI();
      addLog(`[트렌드] 기사 불러오기 완료: ${result.article.title.substring(0, 30)}...`, 'success');
    } else {
      addLog(`[트렌드] 기사 불러오기 실패: ${result?.error}`, 'error');
    }
  } catch (error) {
    addLog(`[트렌드] 오류: ${error.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '가져오기';
  }
}

function updateTrendUI() {
  const articleArea = document.getElementById('selected-article');
  const generateArea = document.getElementById('trend-generate');
  const previewArea = document.getElementById('trend-preview');

  if (state.selectedArticle) {
    articleArea.style.display = 'block';
    renderArticleCard();
    generateArea.style.display = 'block';
  } else {
    articleArea.style.display = 'none';
    generateArea.style.display = 'none';
  }

  if (state.trendGenerated) {
    previewArea.style.display = 'block';
    renderTrendPreview(state.trendGenerated);
  } else {
    previewArea.style.display = 'none';
  }
}

function renderArticleCard() {
  const card = document.getElementById('article-card');
  const article = state.selectedArticle;
  if (!article) return;

  card.innerHTML = `
    <div class="article-title">${escapeHtml(article.title)}</div>
    <div class="article-keyword">${escapeHtml(article.keyword || '')}</div>
    <div class="article-preview">${escapeHtml((article.content || '').substring(0, 200))}${article.content?.length > 200 ? '...' : ''}</div>
  `;
}

async function generateTrendContent() {
  if (!state.selectedArticle) {
    addLog('먼저 기사를 선택해주세요', 'warning');
    return;
  }
  if (!state.settings.geminiKey) {
    addLog('Gemini API 키를 먼저 설정해주세요', 'error');
    return;
  }

  const mode = state.trendMode || 'trend-only';

  if (mode === 'product-trend' && !state.promoProduct) {
    addLog('홍보할 상품을 먼저 선택해주세요', 'warning');
    return;
  }
  if (mode === 'local-biz' && !state.localBizInfo) {
    addLog('업체/상품 정보를 먼저 등록해주세요', 'warning');
    return;
  }

  const btn = document.getElementById('btn-generate-trend');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> 생성 중...';

  const style = document.getElementById('trend-style')?.value || 'review';
  addLog(`[트렌드] AI 글 생성 중... (모드: ${mode})`, 'info');

  try {
    const msgData = {
      article: state.selectedArticle,
      category: state.currentTrendCategory,
      geminiKey: state.settings.geminiKey,
      mode: mode,
      style: style
    };

    if (mode === 'product-trend' && state.promoProduct) {
      msgData.promoProduct = {
        name: state.promoProduct.name,
        price: state.promoProduct.price,
        link: `https://smartstore.naver.com/${state.settings.storeId}/products/${state.promoProduct.originProductNo}`,
        image: state.promoProduct.image || ''
      };
    }
    if (mode === 'local-biz' && state.localBizInfo) {
      msgData.localBiz = state.localBizInfo;
    }

    const result = await sendMessage('generate-trend-content', msgData, 45000);

    if (result?.success) {
      state.trendGenerated = result.content;
      updateTrendUI();
      addLog(`[트렌드] 글 생성 완료: ${result.content.title}`, 'success');
    } else {
      addLog(`[트렌드] 글 생성 실패: ${result?.error}`, 'error');
    }
  } catch (error) {
    addLog(`[트렌드] 생성 오류: ${error.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg> AI 글 생성';
  }
}

function renderTrendPreview(content) {
  const card = document.getElementById('trend-preview-card');

  let html = `<div class="preview-title">${escapeHtml(content.title)}</div>`;

  for (const section of content.sections || []) {
    html += `
      <div class="preview-section">
        <div class="preview-subtitle">${escapeHtml(section.subtitle)}</div>
        <div class="preview-body">${escapeHtml(section.body)}</div>
      </div>`;
  }

  if (content.hashtags) {
    const tags = content.hashtags.split(/[\s,]+/).filter(t => t);
    html += `<div class="preview-tags">${tags.map(t => `<span class="preview-tag">${escapeHtml(t)}</span>`).join('')}</div>`;
  }

  if (content.productLink) {
    html += `<div style="margin-top:8px;padding:8px;background:#f0f8ff;border-radius:6px;font-size:12px;"><strong>🔗 상품 링크:</strong> <a href="${escapeHtml(content.productLink)}" target="_blank" style="color:#03c75a;">${escapeHtml(content.productTitle || '상품 보러가기')}</a></div>`;
  }

  card.innerHTML = html;
  card.scrollTop = 0;
}

async function publishTrendPost() {
  if (!state.trendGenerated) {
    addLog('먼저 글을 생성해주세요', 'warning');
    return;
  }
  if (!state.settings.blogId) {
    addLog('블로그 ID를 먼저 설정해주세요 (설정 > 네이버 블로그)', 'error');
    return;
  }

  const btn = document.getElementById('btn-publish-trend');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> 발행 중...';

  addLog('[트렌드] 블로그 발행 시작...', 'info');

  try {
    const content = state.trendGenerated;
    const mode = state.trendMode || 'trend-only';

    const categoryId = document.getElementById('trend-publish-category')?.value || '';
    const publishTime = document.getElementById('trend-publish-time')?.value || 'now';

    const publishData = {
      content: content,
      productLink: content.productLink || '',
      productTitle: content.productTitle || '',
      imageUrls: content.imageUrls || [],
      categoryId: categoryId
    };

    if (mode === 'product-trend' && state.promoProduct) {
      publishData.productLink = `https://smartstore.naver.com/${state.settings.storeId}/products/${state.promoProduct.originProductNo}`;
      publishData.productTitle = state.promoProduct.name;
      if (state.promoProduct.image) {
        publishData.imageUrls = [state.promoProduct.image];
      }
    } else if (mode === 'local-biz' && state.localBizInfo?.link) {
      publishData.productLink = state.localBizInfo.link;
      publishData.productTitle = state.localBizInfo.name;
    }

    if (publishTime === 'schedule') {
      publishData.scheduleDate = document.getElementById('trend-schedule-date')?.value || '';
      publishData.scheduleHour = document.getElementById('trend-schedule-hour')?.value || '09';
      publishData.scheduleMin = document.getElementById('trend-schedule-min')?.value || '00';
      publishData.scheduleMinute = publishData.scheduleMin;
      publishData.scheduleDay = (publishData.scheduleDate ? new Date(publishData.scheduleDate).getDate() : null);
      const baseDate = publishData.scheduleDate ? new Date(publishData.scheduleDate) : new Date();
      const now = new Date();
      const monthDiff = (baseDate.getFullYear() - now.getFullYear()) * 12 + (baseDate.getMonth() - now.getMonth());
      publishData.scheduleMonthDiff = monthDiff > 0 ? monthDiff : 0;
    }

    const result = await sendMessage('publish-to-blog', publishData, 60000);

    if (result?.success) {
      addLog('[트렌드] 블로그 발행 완료!', 'success');
      document.querySelector('.tab-btn[data-tab="log"]')?.click();
    } else {
      addLog(`[트렌드] 발행 실패: ${result?.error}`, 'error');
    }
  } catch (error) {
    addLog(`[트렌드] 발행 오류: ${error.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m5 12 5 5L20 7"/></svg> 블로그에 발행';
  }
}
