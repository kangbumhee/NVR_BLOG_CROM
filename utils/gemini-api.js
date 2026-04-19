// Gemini API 클라이언트

export async function generateContent(apiKey, prompt, model = 'gemini-2.0-flash') {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.8, maxOutputTokens: 2048 }
    })
  });

  if (!response.ok) {
    throw new Error(`Gemini API 오류: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  const aiText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';

  if (!aiText) {
    throw new Error('AI 응답이 비어있습니다');
  }

  // JSON 파싱
  const jsonMatch = aiText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('AI 응답에서 JSON을 찾을 수 없습니다');
  }

  try {
    return JSON.parse(jsonMatch[0]);
  } catch (e) {
    // JSON 수리 시도
    let fixed = jsonMatch[0]
      .replace(/,\s*}/g, '}')
      .replace(/,\s*]/g, ']')
      .replace(/[\x00-\x1F\x7F]/g, ' ');
    return JSON.parse(fixed);
  }
}
