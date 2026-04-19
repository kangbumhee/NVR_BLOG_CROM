document.getElementById('btn-open-panel').addEventListener('click', async () => {
  // 사이드패널 열기
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    await chrome.sidePanel.open({ tabId: tab.id });
  }
  window.close();
});
