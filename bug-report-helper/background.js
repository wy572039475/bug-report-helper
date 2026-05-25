// Background Service Worker
// 用于处理扩展的后台逻辑

console.log('Bug Report Helper Background Service Worker 已启动');

// 空的 background，主要用于扩展生命周期管理
// 响应体缓存改用 DevTools Panel 本地存储

chrome.runtime.onInstalled.addListener(() => {
  console.log('Bug Report Helper 已安装');
});
