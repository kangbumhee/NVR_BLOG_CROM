// content-scripts/blog-editor.js
// SE API 기반 네이버 블로그 에디터 자동화
// world: ISOLATED에서 실행 — SE 객체 직접 접근은 background의 executeScript({ world: 'MAIN' })에서

(function () {
  'use strict';

  if (window.__blogEditorInjected) return;
  window.__blogEditorInjected = true;

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ─── SE 문서 JSON 헬퍼 (setDocumentData용 payload 생성) ───
  function uid() { return 'SE-' + crypto.randomUUID(); }

  function makeTextNode(text, style) {
    const node = { id: uid(), value: text, '@ctype': 'textNode' };
    if (style) {
      const ns = { '@ctype': 'nodeStyle' };
      if (style.fontSizeCode) ns.fontSizeCode = style.fontSizeCode;
      if (style.fontFamily) ns.fontFamily = style.fontFamily;
      if (style.bold) ns.bold = true;
      if (style.italic) ns.italic = true;
      if (style.fontColor) ns.fontColor = style.fontColor;
      if (style.underline) ns.underline = true;
      node.style = ns;
    }
    return node;
  }

  function makeParagraph(text, style, align) {
    const p = {
      id: uid(),
      '@ctype': 'paragraph',
      nodes: [makeTextNode(text, style)]
    };
    if (align) p.align = align;
    return p;
  }

  function makeTextComponent(text, style, align) {
    return {
      id: uid(),
      layout: 'default',
      '@ctype': 'text',
      value: [makeParagraph(text, style, align)]
    };
  }

  function makeEmptyLine() {
    return makeTextComponent('', { fontSizeCode: 'fs15', fontFamily: 'nanumgothic' });
  }

  function makeTitleComponent(title) {
    return {
      id: uid(),
      layout: 'default',
      '@ctype': 'documentTitle',
      title: [{
        id: uid(),
        '@ctype': 'paragraph',
        nodes: [{ id: uid(), value: title, '@ctype': 'textNode' }]
      }],
      subTitle: null,
      align: 'left'
    };
  }

  function makeHorizontalLine() {
    return { id: uid(), layout: 'default', '@ctype': 'horizontalLine' };
  }

  const STYLE = {
    subtitle: { fontSizeCode: 'fs19', fontFamily: 'nanumgothic', bold: true, fontColor: '#03c75a' },
    body: { fontSizeCode: 'fs15', fontFamily: 'nanumgothic' },
    bodySmall: { fontSizeCode: 'fs13', fontFamily: 'nanumgothic', fontColor: '#888888' },
    promoTitle: { fontSizeCode: 'fs16', fontFamily: 'nanumgothic', bold: true, fontColor: '#03c75a' },
    promoName: { fontSizeCode: 'fs14', fontFamily: 'nanumgothic', bold: true },
    link: { fontSizeCode: 'fs15', fontFamily: 'nanumgothic' },
    hashTag: { fontSizeCode: 'fs13', fontFamily: 'nanumgothic', fontColor: '#888888' }
  };

  function buildDocumentComponents(postData) {
    const components = [];
    components.push(makeTitleComponent(postData.title || ''));

    const sections = postData.sections || [];
    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      components.push(makeEmptyLine());
      if (section.subtitle) {
        components.push(makeTextComponent(section.subtitle, STYLE.subtitle));
      }
      components.push(makeEmptyLine());

      const paragraphs = (section.body || '').split(/\n\n|\n/).filter(p => p.trim());
      for (const para of paragraphs) {
        let cleanPara = para.trim();
        cleanPara = cleanPara.replace(/\[([^\]]*)\]\((https?:\/\/smartstore[^)]+)\)/g, '');
        cleanPara = cleanPara.replace(/https?:\/\/smartstore\.naver\.com\/[^\s)>\]]+/g, '');
        cleanPara = cleanPara.trim();
        if (cleanPara) {
          components.push(makeTextComponent(cleanPara, STYLE.body));
        }
      }
    }

    components.push(makeEmptyLine());
    components.push(makeHorizontalLine());
    components.push(makeEmptyLine());

    if (postData.productLink) {
      components.push(makeTextComponent('🛒 추천 상품', STYLE.promoTitle));
      if (postData.productTitle) {
        components.push(makeTextComponent(postData.productTitle, STYLE.promoName));
      }
      components.push(makeTextComponent(postData.productLink, STYLE.link));
      components.push(makeEmptyLine());
    }

    if (postData.hashtags) {
      const tags = String(postData.hashtags).split(/[\s,]+/).filter(t => t.trim());
      if (tags.length) {
        components.push(makeTextComponent(tags.join(' '), STYLE.hashTag, 'center'));
      }
    }

    return components;
  }

  /** MAIN world executeScript에서 setDocumentData에 넘길 JSON 생성 (동기) */
  function writePostViaSEAPI(postData) {
    const components = buildDocumentComponents(postData);
    return {
      document: {
        version: '2.9.0',
        theme: 'default',
        language: 'ko-KR',
        id: uid(),
        components
      },
      documentId: uid()
    };
  }

  /**
   * 발행 본문 HTML (문단마다 <p>, 사이 <p><br></p> — SE가 margin을 무시해도 줄간격 확보)
   * 스마트스토어: insertHTML이 <a href>를 무시하므로 URL은 평문으로 넣고, inject 후 insertOgLink로 OG 카드 유도
   */
  function buildPublishHtml(content) {
    let html = '';

    for (let i = 0; i < (content.sections || []).length; i++) {
      const section = content.sections[i];

      if (section.subtitle) {
        html += '<p><br></p>';
        html += '<p><span style="font-size:19px;"><b><span style="color:#03c75a;">' +
          escapeHtml(section.subtitle) + '</span></b></span></p>';
        html += '<p><br></p>';
      }

      const paragraphs = (section.body || '').split(/\n\n|\n/).filter(p => p.trim());
      for (const para of paragraphs) {
        let cleanPara = para.trim();
        cleanPara = cleanPara.replace(/\[([^\]]*)\]\((https?:\/\/smartstore[^)]+)\)/g, '');
        cleanPara = cleanPara.replace(/https?:\/\/smartstore\.naver\.com\/[^\s)>\]]+/g, '');
        cleanPara = cleanPara.trim();
        if (cleanPara) {
          html += '<p><span style="font-size:15px;">' + escapeHtml(cleanPara) + '</span></p>';
          html += '<p><br></p>';
        }
      }
    }

    if (content.productLink) {
      const link = escapeHtml(content.productLink);
      const title = escapeHtml(content.productTitle || '상품 보러가기');
      html += '<p><br></p>';
      html += '<p><span style="font-size:16px;"><b><span style="color:#03c75a;">🛒 추천 상품</span></b></span></p>';
      html += '<p><span style="font-size:14px;"><b>' + title + '</b></span></p>';
      html += '<p><span style="font-size:15px;">' + link + '</span></p>';
      html += '<p><br></p>';
    }

    if (content.hashtags) {
      const tags = String(content.hashtags).split(/[\s,]+/).filter(t => t.trim());
      if (tags.length) {
        html += '<p><span style="font-size:13px;color:#888888;">' +
          tags.map(t => escapeHtml(t)).join(' ') + '</span></p>';
      }
    }

    return html;
  }

  function setPostTitle(title) {
    const t = String(title || '').trim();
    if (!t) return;

    const candidates = [
      'textarea.se-title-input',
      '.se-title-text textarea',
      'textarea.textarea_tit',
      '.se-documentTitle textarea',
      '.se-section-documentTitle textarea'
    ];
    for (const sel of candidates) {
      const ta = document.querySelector(sel);
      if (ta && ta.tagName === 'TEXTAREA') {
        ta.value = t;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
    }

    const titleCe = document.querySelector(
      '.se-documentTitle [contenteditable="true"], .se-section-documentTitle [contenteditable="true"]'
    );
    if (titleCe) {
      titleCe.textContent = t;
      titleCe.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  async function insertOgLink(url) {
    const u = String(url || '').trim();
    if (!u) return false;

    const editable = document.querySelector(
      'article.se-components-wrap .se-component.se-text [contenteditable="true"], ' +
      '.se-component.se-text [contenteditable="true"], .se-main-container [contenteditable="true"]'
    );
    if (!editable) return false;

    const range = document.createRange();
    const selection = window.getSelection();
    range.selectNodeContents(editable);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);

    const clipData = new DataTransfer();
    clipData.setData('text/plain', u);
    const pasteEvent = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: clipData
    });
    editable.dispatchEvent(pasteEvent);
    await sleep(2000);

    const ogComponents = document.querySelectorAll('.se-oglink, .se-module-oglink, [class*="oglink"]');
    return ogComponents.length > 0;
  }

  async function injectPublishBody(postData) {
    try {
      setPostTitle(postData.title || '');
      await sleep(300);

      const html = buildPublishHtml(postData);
      if (!html.trim()) {
        return { success: false, error: '삽입할 본문 HTML 없음' };
      }

      const main = document.querySelector('article.se-components-wrap') ||
        document.querySelector('.se-main-container');
      if (!main) {
        return { success: false, error: 'article.se-components-wrap / se-main-container 없음' };
      }

      const editables = Array.from(main.querySelectorAll('[contenteditable="true"]'));
      const bodyEl = editables.find(el => {
        const sec = el.closest('.se-section-documentTitle, .se-documentTitle, [class*="documentTitle"]');
        return !sec;
      }) || editables[editables.length - 1];

      if (!bodyEl) {
        return { success: false, error: '본문 contenteditable 없음' };
      }

      bodyEl.focus();
      await sleep(150);

      let inserted = false;
      try {
        inserted = document.execCommand('insertHTML', false, html);
      } catch (e) {
        inserted = false;
      }
      if (!inserted) {
        bodyEl.innerHTML = (bodyEl.innerHTML || '') + html;
      }
      bodyEl.dispatchEvent(new Event('input', { bubbles: true }));

      if (postData.productLink) {
        await sleep(1000);
        const ogInserted = await insertOgLink(postData.productLink);
        if (!ogInserted) {
          console.log('[blog-editor] OG 링크 자동 생성 실패 또는 미감지 — URL 텍스트 유지');
        }
      }

      return { success: true, method: inserted ? 'execCommand' : 'innerHTML' };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  // ─── 메시지 수신 ───
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'check-editor-ready') {
      checkReady().then(ready => sendResponse({ ready }));
      return true;
    }
    if (message.action === 'dismiss-popups') {
      dismissPopups().then(() => sendResponse({ success: true }));
      return true;
    }
    if (message.action === 'insert-image') {
      insertImage(message.data).then(sendResponse);
      return true;
    }
    if (message.action === 'insert-images-batch') {
      (async () => {
        const images = message.images || [];
        let inserted = 0;
        for (const img of images) {
          const r = await insertImage(img);
          if (r && r.success) inserted += 1;
          await sleep(1500);
        }
        sendResponse({ success: true, inserted });
      })();
      return true;
    }
    if (message.action === 'set-publish-options') {
      setPublishOptions(message.data).then(sendResponse);
      return true;
    }
    if (message.action === 'click-publish') {
      clickPublish().then(sendResponse);
      return true;
    }
    if (message.action === 'get-categories') {
      getCategories().then(sendResponse);
      return true;
    }
    if (message.action === 'inject-publish-body') {
      injectPublishBody(message.data || {}).then(sendResponse);
      return true;
    }
    if (message.action === 'build-se-document') {
      try {
        const docJson = writePostViaSEAPI(message.data || {});
        sendResponse({ success: true, docJson });
      } catch (e) {
        sendResponse({ success: false, error: e.message });
      }
      return true;
    }
  });

  async function checkReady() {
    return document.querySelectorAll('p.se-text-paragraph').length > 0;
  }

  // ─── 임시저장 팝업 닫기 ───
  async function dismissPopups() {
    const cancelBtn = document.querySelector(
      'button.se-popup-button-cancel, .se-popup-container button.se-popup-button-cancel'
    );
    if (cancelBtn) {
      cancelBtn.click();
      await sleep(500);
    }
    const layerClose = document.querySelector('[class*="layer_popup"] button[class*="close"]');
    if (layerClose) {
      layerClose.click();
      await sleep(300);
    }
  }

  function waitForHiddenFileInput(timeoutMs) {
    const existing = document.querySelector('#hidden-file');
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        observer.disconnect();
        const fb = document.querySelector('#hidden-file');
        if (fb) resolve(fb);
        else reject(new Error('#hidden-file 타임아웃'));
      }, timeoutMs);

      const observer = new MutationObserver(() => {
        const inp = document.querySelector('#hidden-file');
        if (inp) {
          clearTimeout(t);
          observer.disconnect();
          resolve(inp);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
  }

  // ─── 이미지 삽입 (사진 버튼 → #hidden-file 동적 생성 대기) ───
  async function insertImage(data) {
    try {
      const imgBtn = document.querySelector(
        'button.se-image-toolbar-button.se-document-toolbar-basic-button, ' +
        'button[data-name="image"], button.se-insert-menu-button-image, ' +
        'button[data-type="image"]'
      );
      if (!imgBtn) return { success: false, error: '이미지 버튼 없음' };

      const oldHidden = document.querySelector('#hidden-file');
      if (oldHidden && oldHidden.parentNode) oldHidden.parentNode.removeChild(oldHidden);

      const fileWait = waitForHiddenFileInput(5000);
      imgBtn.click();
      await sleep(80);

      let fileInput;
      try {
        fileInput = await fileWait;
      } catch (e) {
        fileInput = document.querySelector('#hidden-file, input[type="file"][accept*="image"]');
      }
      if (!fileInput) return { success: false, error: 'file input 없음' };

      const imageSrc = data.imageUrl || data.data;
      if (imageSrc) {
        try {
          const response = await fetch(imageSrc);
          const blob = await response.blob();
          let fileName = data.name || (String(imageSrc).split('/').pop() || 'product.jpg').split('?')[0];
          if (fileName.length > 80) fileName = 'upload.jpg';
          const file = new File([blob], fileName, { type: data.type || blob.type || 'image/jpeg' });
          const dt = new DataTransfer();
          dt.items.add(file);
          fileInput.files = dt.files;
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(2000);
          return { success: true, fileName };
        } catch (e) {
          return { success: false, error: '이미지 처리 실패: ' + e.message };
        }
      }
      return { success: false, error: 'imageUrl/data 없음' };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  // ─── 카테고리 목록 가져오기 ───
  async function getCategories() {
    // 발행 팝업 열기
    const popup = document.querySelector('[class*="layer_publish"]');
    if (!popup || popup.offsetHeight === 0) {
      document.querySelector('button.publish_btn__m9KHH')?.click();
      await sleep(1500);
    }

    // 카테고리 selectbox 열기
    const selectBtns = document.querySelectorAll('[class*="selectbox"] button[class*="selectbox_button"]');
    if (selectBtns.length > 0) selectBtns[0].click();
    await sleep(800);

    // 카테고리 라디오 목록 수집
    const radios = document.querySelectorAll('input[name="radio"]');
    const categories = Array.from(radios).map(radio => ({
      id: radio.id,
      label: radio.labels?.[0]?.textContent?.trim() ||
             radio.parentElement?.textContent?.trim(),
      checked: radio.checked
    }));

    // 드롭다운 닫기
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(300);

    // 발행 팝업 닫기
    const closeBtn = document.querySelector('button[class*="publish_fold_btn"], [class*="layer_publish"] button[class*="close"]');
    if (closeBtn) closeBtn.click();

    return { success: true, categories };
  }

  // ─── 발행 옵션 설정 ───
  async function setPublishOptions(options) {
    try {
      // 발행 팝업 열기
      const popup = document.querySelector('[class*="layer_publish"]');
      if (!popup || popup.offsetHeight === 0) {
        document.querySelector('button.publish_btn__m9KHH')?.click();
        await sleep(1500);
      }

      // 카테고리 설정
      if (options.categoryId) {
        // selectbox 열기
        const selectBtns = document.querySelectorAll('[class*="selectbox"] button[class*="selectbox_button"]');
        if (selectBtns.length > 0) selectBtns[0].click();
        await sleep(800);

        // 카테고리 라디오 클릭
        const lists = document.querySelectorAll('ul[class*="list"]');
        const visibleLists = Array.from(lists).filter(l => l.offsetHeight > 0);
        let catFound = false;
        for (const list of visibleLists) {
          const items = list.querySelectorAll('li');
          for (const li of items) {
            const radio = li.querySelector('input[type="radio"]');
            if (radio && radio.id === options.categoryId) {
              const label = li.querySelector('label');
              if (label) label.click();
              else radio.click();
              radio.dispatchEvent(new Event('change', { bubbles: true }));
              catFound = true;
              break;
            }
          }
          if (catFound) break;
        }
        await sleep(500);
      }

      // 예약 발행 설정
      if (options.scheduleDate) {
        // 예약 라디오 클릭
        const reserveRadio = document.querySelector('#radio_time2');
        if (reserveRadio) {
          reserveRadio.click();
          reserveRadio.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(800);
        }

        // 날짜 input 클릭 → 달력 열기
        const dateInput = document.querySelector('input.input_date__QmA0s, input[class*="input_date"]');
        if (dateInput) dateInput.click();
        await sleep(800);

        // 달력에서 날짜 클릭
        const targetDay = options.scheduleDay;
        if (targetDay) {
          // 월 이동이 필요하면 처리
          if (options.scheduleMonthDiff && options.scheduleMonthDiff > 0) {
            for (let i = 0; i < options.scheduleMonthDiff; i++) {
              const nextBtn = document.querySelector('.ui-datepicker-next');
              if (nextBtn && !nextBtn.classList.contains('ui-state-disabled')) {
                nextBtn.click();
                await sleep(500);
              }
            }
          }

          const datepicker = document.querySelector('.ui-datepicker');
          if (datepicker) {
            const dayBtns = datepicker.querySelectorAll('td button.ui-state-default, td a.ui-state-default');
            dayBtns.forEach(btn => {
              if (btn.textContent?.trim() === String(targetDay)) {
                const td = btn.closest('td');
                if (td && !td.classList.contains('ui-state-disabled')) {
                  btn.click();
                }
              }
            });
          }
          await sleep(500);
        }

        // 시간 설정
        if (options.scheduleHour) {
          const hourSelect = document.querySelector('select[class*="hour"]');
          if (hourSelect) {
            hourSelect.value = options.scheduleHour;
            hourSelect.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        if (options.scheduleMinute) {
          const minuteSelect = document.querySelector('select[class*="minute"]');
          if (minuteSelect) {
            minuteSelect.value = options.scheduleMinute;
            minuteSelect.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
      } else {
        // 현재 발행
        const nowRadio = document.querySelector('#radio_time1');
        if (nowRadio && !nowRadio.checked) {
          nowRadio.click();
          nowRadio.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }

      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  // ─── 발행 버튼 클릭 ───
  async function clickPublish() {
    try {
      const confirmBtn = document.querySelector('button.confirm_btn__WEaBq, button[class*="confirm_btn"]');
      if (confirmBtn && !confirmBtn.disabled) {
        confirmBtn.click();
        return { success: true };
      }
      return { success: false, error: '발행 버튼 없음 또는 비활성화' };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
})();
