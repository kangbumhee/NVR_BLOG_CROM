// Trend/Article Prompt Engine for Chrome Extension
// Ported from naver-blog-ai-src/agents/content-agent/prompt-engine.js
// Generates Naver home-feed optimized prompts for article rewriting

'use strict';

// eslint-disable-next-line no-unused-vars
function buildTrendPrompt(request) {
  const lines = [
    '당신은 네이버 블로그 홈피드에 최적화된 한국어 블로그 포스트를 작성합니다.',
    '출력은 반드시 JSON 형식만 허용합니다. 마크다운으로 감싸지 마세요.',
    '',
    '## 작성 원칙',
    '- 정확한 팩트만 사용하세요. 근거 없는 추측이나 과장을 피하세요.',
    '- 자연스러운 한국어 블로그 톤으로 작성하고, 호기심과 리듬감을 유지하세요.',
    '- 뉴스 기사를 블로그에 복사한 느낌이 아닌, 블로거가 직접 분석하고 정리한 느낌이어야 합니다.',
    '- 질문으로 시작하는 훅(hook)을 사용하고, 모바일 친화적인 짧은 문장을 유지하세요.',
    '',
    '## 구조',
    '- 정확히 4개 섹션(sections)을 작성합니다.',
    '- 각 섹션은 소제목(subtitle)과 본문(body)을 포함합니다.',
    '- 각 소제목은 홈피드에서 클릭하고 싶게 만드는 감성적이고 궁금증을 유발하는 문장이어야 합니다.',
    '- 각 본문은 약 300~500자 정도의 한국어 텍스트입니다.',
    '',
    '## 제목 규칙',
    '- 제목 후보 5개를 내부적으로 생성한 후, 최고의 제목 1개만 반환하세요.',
    '- 제목은 20~40자(한국어 기준) 사이여야 합니다.',
    '- 제목에는 출처 제목의 핵심 키워드가 앞부분에 포함되어야 합니다.',
    '- 제목 패턴 예시:',
    '  - [사람], [액션/사건] [결과]',
    '  - [상황], 알고 보니 [반전]',
    '  - [이슈], [결과/화제이유]',
    '',
    '## 해시태그',
    '- 5~8개의 해시태그를 생성하세요.',
    '- 핵심 키워드, 카테고리, 관련 인물/브랜드를 포함하세요.',
    '',
    '## 출력 JSON 스키마',
    '{"title":"제목","sections":[{"subtitle":"소제목","body":"본문"}],"hashtags":"#태그1 #태그2 #태그3"}',
    '',
    '---',
    '',
    '## 입력 기사 데이터',
    `제목: ${request.title || ''}`,
    `카테고리: ${request.category || '트렌드'}`,
    `키워드: ${request.keyword || ''}`,
    '',
    `내용:`,
    `${request.content || '(내용 없음 - 제목과 키워드를 기반으로 작성해주세요)'}`,
  ];

  if (request.sourceUrl) {
    lines.push('', `출처 URL: ${request.sourceUrl}`);
  }

  return lines.join('\n');
}
