// 创建 Bug Report 面板
chrome.devtools.panels.create(
  'Bug Report',
  'icons/icon48.png',
  'request-inspector.html',
  function(panel) {
    // 面板显示时自动加载
    panel.onShown.addListener(function(window) {
      if (window && window.loadRequests) {
        // 立即加载一次
        window.loadRequests();

        // 尝试通过多次调用 getHAR 来"唤醒"网络面板数据收集
        // 这是 Chrome DevTools API 的一个 workaround
        let attempts = 0;
        const wakeUpNetwork = setInterval(() => {
          chrome.devtools.network.getHAR(() => {
            attempts++;
            if (attempts >= 5) {
              clearInterval(wakeUpNetwork);
            }
          });
        }, 100);
      }
    });

    panel.onHidden.addListener(function(window) {
      // 面板隐藏时暂停刷新（可选）
    });
  }
);
