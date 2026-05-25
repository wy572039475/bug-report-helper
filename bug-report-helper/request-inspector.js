// 存储网络请求
let allRequests = [];
let filteredRequests = [];
let selectedRequest = null;

// ============================================================================
// 注意：本扩展仅支持 Chromium 系浏览器（Chrome 88+ / Edge / Opera / Brave / Vivaldi）
// 不支持 Firefox（DevTools API 差异）和 Safari（仍使用 Manifest V2）
// ============================================================================

// 防抖函数
function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

// 响应体内容缓存 (HAR 不包含响应体，需要单独获取)
const responseBodyCache = new Map();
const MAX_CACHE_SIZE = 200; // 限制缓存大小，防止内存泄漏

// 缓存写入（带大小限制）
function setResponseBodyCache(key, value) {
  if (responseBodyCache.size >= MAX_CACHE_SIZE) {
    // 删除最旧的缓存项（Map 保持插入顺序）
    const firstKey = responseBodyCache.keys().next().value;
    responseBodyCache.delete(firstKey);
  }
  responseBodyCache.set(key, value);
}

// 缓存当前用户信息
let cachedCurrentUser = null;

// 控制台错误收集
let consoleErrors = [];

// 界面问题截图收集
let uiScreenshots = [];

// BUG字段数据
let bugFields = {
  title: '',
  steps: '',
  expected: '',
  actual: ''
};

// 编辑模式状态
let isEditMode = false;

// ==================== 全局错误处理 ====================
// 添加错误边界，防止单个错误导致整个面板崩溃
window.addEventListener('error', (e) => {
  // 忽略一些无害的错误
  if (e.message) {
    const msg = e.message.toLowerCase();
    // 忽略网络相关错误、扩展脚本错误等
    if (msg.includes('network') || msg.includes('script') || msg.includes('extension')) {
      return false;
    }
  }
  // 阻止默认错误提示
  e.preventDefault();
  // 显示友好的错误提示（只在控制台打印详细信息）
  console.error('Bug Report Helper Error:', e.error || e.message);
  showToast('操作出错，请刷新面板重试', true);
  return true;
});

// 捕获未处理的 Promise 错误
window.addEventListener('unhandledrejection', (e) => {
  // 阻止默认错误提示
  e.preventDefault();
  // 在控制台打印详细信息
  console.error('Bug Report Helper Promise Error:', e.reason);
  showToast('操作出错，请刷新面板重试', true);
});

// 清理字符串中的特殊字符，只保留可显示的纯文本
// 优化：合并正则表达式，减少遍历次数；添加缓存避免重复处理
const cleanStringCache = new Map();

function cleanString(str) {
  if (typeof str !== 'string') return str;

  // 短字符串不缓存，直接处理
  if (str.length < 50) {
    return str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F​-‍﻿-￰-￿]/g, '');
  }

  // 长字符串使用缓存
  if (cleanStringCache.has(str)) {
    return cleanStringCache.get(str);
  }

  const cleaned = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F​-‍﻿-￰-￿]/g, '');

  // 限制缓存大小
  if (cleanStringCache.size > 100) {
    const firstKey = cleanStringCache.keys().next().value;
    cleanStringCache.delete(firstKey);
  }
  cleanStringCache.set(str, cleaned);

  return cleaned;
}

// 在目标页面上下文中获取当前登录用户信息
function getCurrentUser(callback) {
  // 如果已有缓存，直接返回
  if (cachedCurrentUser) {
    callback(cachedCurrentUser);
    return;
  }

  // 检查 chrome.devtools.inspectedWindow 是否可用
  if (!chrome.devtools || !chrome.devtools.inspectedWindow) {
    callback('未知');
    return;
  }

  // 在目标页面上下文中执行代码
  chrome.devtools.inspectedWindow.eval(
    `(() => {
      const result = {
        found: false,
        value: null,
        debug: {
          localStorageKeys: [],
          sessionStorageKeys: [],
          sample: {}
        }
      };

      const storageKeys = ['username', 'user', 'userId', 'currentUser', 'loginUser', 'user_name', 'user_id', 'userInfo', 'account', 'loginData', 'token', 'userinfo'];

      // 收集所有 localStorage keys
      try {
        result.debug.localStorageKeys = Object.keys(localStorage);
      } catch (e) {
        result.debug.localStorageError = e.message;
      }

      // 尝试从 localStorage 获取
      for (const key of storageKeys) {
        try {
          const value = localStorage.getItem(key);
          if (value) {
            result.debug.sample[key] = value;
            try {
              const parsed = JSON.parse(value);
              if (typeof parsed === 'object') {
                if (parsed.username || parsed.name || parsed.userName || parsed.user_name || parsed.accountName || parsed.account) {
                  result.found = true;
                  result.value = parsed.username || parsed.name || parsed.userName || parsed.user_name || parsed.accountName || parsed.account;
                  break;
                }
                if (parsed.id || parsed.userId || parsed.uid) {
                  result.found = true;
                  result.value = 'ID: ' + (parsed.id || parsed.userId || parsed.uid);
                  break;
                }
              } else {
                result.found = true;
                result.value = value;
                break;
              }
            } catch (e) {
              result.found = true;
              result.value = value;
              break;
            }
          }
        } catch (e) {}
      }

      // 如果没找到，尝试 sessionStorage
      if (!result.found) {
        try {
          result.debug.sessionStorageKeys = Object.keys(sessionStorage);
        } catch (e) {
          result.debug.sessionStorageError = e.message;
        }

        for (const key of storageKeys) {
          try {
            const value = sessionStorage.getItem(key);
            if (value) {
              result.debug.sample[key] = value;
              try {
                const parsed = JSON.parse(value);
                if (typeof parsed === 'object') {
                  if (parsed.username || parsed.name || parsed.userName || parsed.accountName) {
                    result.found = true;
                    result.value = parsed.username || parsed.name || parsed.userName || parsed.accountName;
                    break;
                  }
                } else {
                  result.found = true;
                  result.value = value;
                  break;
                }
              } catch (e) {
                result.found = true;
                result.value = value;
                break;
              }
            }
          } catch (e) {}
        }
      }

      return result;
    })()`,
    (result, exceptionInfo) => {
      if (exceptionInfo) {
        callback('异常: ' + JSON.stringify(exceptionInfo));
        return;
      }

      if (!result) {
        callback('未知（无结果）');
        return;
      }

      if (result.found && result.value) {
        cachedCurrentUser = result.value;
        callback(result.value);
      } else {
        // 如果没找到用户，显示调试信息
        const lsKeys = result.debug?.localStorageKeys || [];
        const ssKeys = result.debug?.sessionStorageKeys || [];

        // 尝试从 keys 中猜测
        const allKeys = [...lsKeys, ...ssKeys];
        const userRelatedKey = allKeys.find(k => k.toLowerCase().includes('user') || k.toLowerCase().includes('account'));

        if (userRelatedKey) {
          cachedCurrentUser = `发现相关key: ${userRelatedKey}`;
          callback(cachedCurrentUser);
        } else {
          cachedCurrentUser = '未知';
          callback(cachedCurrentUser);
        }
      }
    }
  );
}

// 获取环境信息
function getEnvInfo() {
  return {
    currentUser: cachedCurrentUser || '加载中...',
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    screen: `${window.screen.width}x${window.screen.height}`,
    cookieEnabled: navigator.cookieEnabled,
    online: navigator.onLine
  };
}

// 异步获取环境信息（等待用户信息加载完成）
function getEnvInfoAsync(callback) {
  getCurrentUser((user) => {
    callback({
      currentUser: user,
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      screen: `${window.screen.width}x${window.screen.height}`,
      cookieEnabled: navigator.cookieEnabled,
      online: navigator.onLine
    });
  });
}

// 筛选状态
let searchKeyword = '';
let methodFilter = '';
let statusFilter = '';
let typeFilter = 'xhr'; // 默认只显示 Fetch/XHR

// 敏感字段列表
const SENSITIVE_FIELDS = [
  'password', 'passwd', 'pwd', 'pass',
  'token', 'access_token', 'refresh_token', 'auth_token', 'session_token',
  'secret', 'api_secret', 'client_secret',
  'key', 'api_key', 'apikey', 'secret_key', 'private_key', 'public_key',
  'authorization', 'auth', 'bearer',
  'session', 'sessionid', 'session_id', 'jsessionid',
  'cookie', 'set_cookie', 'csrf', 'xsrf',
  'jwt', 'id_token',
  'private', 'credential', 'credentials',
  'answer', 'security_answer',
  'pin', 'otp', 'totp'
];

// 过滤敏感信息，同时清理所有字符串中的特殊字符
function filterSensitive(obj) {
  if (!obj || typeof obj !== 'object') return obj;

  if (Array.isArray(obj)) {
    return obj.map(filterSensitive);
  }

  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    const keyLower = key.toLowerCase();
    if (SENSITIVE_FIELDS.some(sf => keyLower.includes(sf))) {
      result[key] = '***FILTERED***';
    } else if (typeof value === 'object') {
      result[key] = filterSensitive(value);
    } else if (typeof value === 'string') {
      result[key] = cleanString(value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

// 应用筛选
function applyFilters() {
  filteredRequests = allRequests.filter(req => {
    // 类型筛选 (默认只显示 xhr/fetch)
    if (typeFilter) {
      if (typeFilter === 'xhr') {
        // 只显示 XHR 和 Fetch 类型
        if (req.type !== 'xhr' && req.type !== 'fetch') return false;
      } else if (req.type !== typeFilter) {
        return false;
      }
    }

    // URL 搜索
    if (searchKeyword) {
      if (!req.url.toLowerCase().includes(searchKeyword.toLowerCase())) return false;
    }

    // 方法筛选
    if (methodFilter && req.method !== methodFilter) return false;

    // 状态筛选
    if (statusFilter) {
      if (statusFilter === 'error' && req.status >= 200 && req.status < 400) return false;
      if (statusFilter === '2xx' && (req.status < 200 || req.status >= 300)) return false;
      if (statusFilter === '3xx' && (req.status < 300 || req.status >= 400)) return false;
      if (statusFilter === '4xx' && (req.status < 400 || req.status >= 500)) return false;
      if (statusFilter === '5xx' && req.status < 500) return false;
    }

    return true;
  });
  renderRequestList();
}

// 解码请求体内容
function decodeRequestBody(text) {
  if (!text) return null;

  let decoded = text;

  // 尝试 base64 解码
  const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/;
  if (base64Pattern.test(decoded) && decoded.length % 4 === 0 && decoded.length > 4) {
    try {
      const decodedBase64 = atob(decoded);
      if (/^[\x20-\x7E一-龥\s]+$/.test(decodedBase64) || decodedBase64.includes('{')) {
        decoded = decodedBase64;
      }
    } catch (e) {}
  }

  // 尝试 URL 解码
  if (decoded.includes('%')) {
    try {
      const urlDecoded = decodeURIComponent(decoded);
      if (urlDecoded !== decoded && urlDecoded.length < decoded.length * 2) {
        decoded = urlDecoded;
      }
    } catch (e) {}
  }

  // 处理 Unicode 转义序列
  if (decoded.includes('\\u')) {
    try {
      decoded = JSON.parse(`"${decoded}"`);
    } catch (e) {}
  }

  return decoded;
}

// 格式化时间戳为易读格式
function formatRequestTime(timestamp) {
  if (!timestamp) return '--:--:--';

  try {
    // HAR 的时间格式是 ISO 8601: "2024-05-25T14:32:05.123Z"
    const date = new Date(timestamp);
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    const millis = String(date.getMilliseconds()).padStart(3, '0');

    return `${hours}:${minutes}:${seconds}.${millis}`;
  } catch (e) {
    return '--:--:--';
  }
}

// 高亮搜索关键词
function highlightKeyword(text, keyword) {
  if (!keyword || !text) return escapeHtml(text);

  const escapedText = escapeHtml(text);
  const escapedKeyword = escapeHtml(keyword);

  // 使用正则表达式进行不区分大小写的替换
  try {
    const regex = new RegExp(`(${escapedKeyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    return escapedText.replace(regex, '<span class="search-highlight">$1</span>');
  } catch (e) {
    return escapedText;
  }
}

// 获取请求的唯一标识
function getRequestId(request) {
  return `${request.request.url}_${request.request.method}_${request.startedDateTime}`;
}

// 监听网络请求完成事件，实时添加请求到列表
chrome.devtools.network.onRequestFinished.addListener((request) => {
  // 生成请求 ID
  const requestId = `${request.request.url}_${request.request.method}_${request.startedDateTime}`;

  // 调试：记录请求开始
  console.log('[RequestInspector] 请求完成:', request.request.method, request.request.url);

  // 检查请求是否已存在
  const existingIndex = allRequests.findIndex(req => req.requestId === requestId);

  // 获取请求类型
  let resourceType = request._resourceType || 'other';

  // 判断是否为 XHR/Fetch（只显示这些类型的请求）
  const isXhrOrFetch = resourceType === 'xhr' || resourceType === 'fetch';

  // 如果不是 XHR/Fetch 且已存在，直接返回
  if (!isXhrOrFetch && existingIndex === -1) {
    return;
  }

  // 处理请求体
  let requestBodyText = null;
  if (request.request.postData) {
    if (request.request.postData.text) {
      requestBodyText = decodeRequestBody(request.request.postData.text);
    } else if (request.request.postData.params && request.request.postData.params.length > 0) {
      requestBodyText = request.request.postData.params
        .map(p => `${p.name}=${p.value}`)
        .join('&');
    }
  }

  // 构建请求对象
  const newRequest = {
    id: `req_${Date.now()}_${Math.random()}`,
    requestId: requestId,
    method: request.request.method,
    url: request.request.url,
    status: request.response.status,
    type: resourceType,
    request: {
      method: request.request.method,
      url: request.request.url,
      headers: request.request.headers || [],
      postData: request.request.postData,
      queryString: request.request.queryString || []
    },
    response: {
      status: request.response.status,
      statusText: request.response.statusText,
      headers: request.response.headers || [],
      content: request.response.content,
      text: null // 将在获取响应体后填充
    },
    time: request.startedDateTime,
    size: request.response.bodySize || 0,
    duration: request.time || 0,
    hasBody: !!requestBodyText,
    hasResponse: false
  };

  if (existingIndex === -1) {
    // 新请求，添加到列表开头
    allRequests.unshift(newRequest);

    // 限制列表大小
    if (allRequests.length > 100) {
      allRequests.pop();
    }

    // 应用筛选并更新 UI
    applyFilters();

    // 更新 HAR 长度跟踪，避免 smartRefresh 重复加载
    lastHarLength = Math.max(lastHarLength, allRequests.length);
  } else {
    // 已存在的请求，更新状态
    allRequests[existingIndex] = { ...allRequests[existingIndex], ...newRequest };
    applyFilters();
  }

  // 获取响应体内容（必须立即调用，否则响应体可能被丢弃）
  try {
    request.getContent((content, encoding) => {
      // 调试：记录响应体获取结果
      console.log('[RequestInspector] getContent 回调:', content ? `成功 (${content.length} 字符)` : '空', '编码:', encoding);

      // 即使 content 为空，也要更新状态（表示已经尝试获取）
      const targetRequest = allRequests.find(req => req.requestId === requestId);
      if (!targetRequest) {
        console.log('[RequestInspector] 请求对象未找到:', requestId);
        return;
      }

      if (content) {
        let decodedContent = content;
        if (encoding === 'base64') {
          try {
            decodedContent = atob(content);
          } catch (e) {
            decodedContent = content;
          }
        }

        setResponseBodyCache(requestId, decodedContent);
        targetRequest.response.text = decodedContent;
        targetRequest.hasResponse = true;
        console.log('[RequestInspector] 响应体已更新');
      } else {
        // content 为空，标记为已尝试获取
        targetRequest.response.text = null;
        targetRequest.hasResponse = false;
        console.log('[RequestInspector] 响应体为空');
      }

      // 如果当前选中的是这个请求，刷新详情显示
      if (selectedRequest && selectedRequest.id === targetRequest.id) {
        showRequestDetail(targetRequest);
      }

      // 刷新列表以更新响应指示器
      applyFilters();
    });
  } catch (e) {
    console.error('获取响应体失败:', e);
  }
});

// 加载请求列表
function loadRequests() {
  chrome.devtools.network.getHAR((harLog) => {
    if (!harLog || !harLog.entries || harLog.entries.length === 0) {
      // HAR 为空，显示等待状态
      showNoRequests(true);
      return;
    }

    // 转换 HAR 数据为我们的格式
    allRequests = harLog.entries
      .slice(-100)
      .reverse()
      .map((entry, index) => {
        const requestId = getRequestId(entry);

        // 处理请求体
        let requestBodyText = null;
        if (entry.request.postData) {
          if (entry.request.postData.text) {
            requestBodyText = decodeRequestBody(entry.request.postData.text);
          } else if (entry.request.postData.params && entry.request.postData.params.length > 0) {
            requestBodyText = entry.request.postData.params
              .map(p => `${p.name}=${p.value}`)
              .join('&');
          }
        }

        // 从缓存获取响应体 (通过 onRequestFinished 获取)
        let responseText = responseBodyCache.get(requestId);

        // 如果缓存中没有，尝试从 HAR 获取（HAR 中也可能有部分响应体）
        if (!responseText && entry.response.content && entry.response.content.text) {
          responseText = entry.response.content.text;
          if (entry.response.content.encoding === 'base64' && responseText) {
            try {
              responseText = atob(responseText);
            } catch (e) {}
          }
        }

        // 获取请求类型 (HAR 中的 _resourceType 或根据 mimeType 判断)
        let resourceType = entry._resourceType || 'other';

        // 如果没有 _resourceType，尝试从 mimeType 判断
        if (!entry._resourceType) {
          const mimeType = (entry.response.content.mimeType || '').toLowerCase();
          if (mimeType.includes('javascript') || entry.request.url.endsWith('.js')) {
            resourceType = 'script';
          } else if (mimeType.includes('css') || entry.request.url.endsWith('.css')) {
            resourceType = 'stylesheet';
          } else if (mimeType.includes('image')) {
            resourceType = 'image';
          } else if (mimeType.includes('font')) {
            resourceType = 'font';
          } else if (mimeType.includes('html')) {
            resourceType = 'document';
          } else if (entry.request.url.includes('api') || resourceType === 'xhr') {
            resourceType = 'xhr';
          }
        }

        // 判断是否为 fetch (HAR 中 fetch 也可能被标记为 xhr，需要进一步判断)
        if (resourceType === 'xhr') {
          const initiator = entry._initiator;
          if (initiator && initiator.type === 'fetch') {
            resourceType = 'fetch';
          }
        }

        return {
          id: `req_${Date.now()}_${index}`,
          requestId: requestId,
          method: entry.request.method,
          url: entry.request.url,
          status: entry.response.status,
          type: resourceType,
          request: {
            method: entry.request.method,
            url: entry.request.url,
            headers: entry.request.headers || [],
            postData: entry.request.postData,
            queryString: entry.request.queryString || []
          },
          response: {
            status: entry.response.status,
            statusText: entry.response.statusText,
            headers: entry.response.headers || [],
            content: entry.response.content,
            text: responseText
          },
          time: entry.startedDateTime,
          size: entry.response.bodySize || 0,
          duration: entry.time || 0,
          hasBody: !!requestBodyText,
          hasResponse: !!responseText
        };
      });

    applyFilters();
  });
}

// 显示无请求状态
function showNoRequests(waitingForNetwork = false) {
  allRequests = [];
  filteredRequests = [];
  selectedRequest = null;
  updateRequestCount();

  if (waitingForNetwork) {
    // 等待网络面板数据
    document.getElementById('requestList').innerHTML = `
      <div class="no-requests">
        <p>⏳ 正在等待网络数据...</p>
        <p class="hint">如果长时间没有数据，请点击"网络"面板后再返回</p>
      </div>
    `;
  } else {
    document.getElementById('requestList').innerHTML = `
      <div class="no-requests">
        <p>暂无 Fetch/XHR 请求</p>
        <p class="hint">请在网页中操作产生请求，或点击刷新按钮</p>
      </div>
    `;
  }
  showEmptyDetail();
}

// 渲染请求列表
function renderRequestList() {
  const container = document.getElementById('requestList');
  updateRequestCount();

  if (filteredRequests.length === 0) {
    if (allRequests.length > 0) {
      container.innerHTML = `
        <div class="no-filter-results">
          <p>没有匹配的请求</p>
          <p class="hint">当前筛选: ${typeFilter === 'xhr' ? 'Fetch/XHR' : typeFilter || '全部'}</p>
        </div>
      `;
    } else {
      showNoRequests();
    }
    return;
  }

  container.innerHTML = filteredRequests.map((req) => {
    const statusClass = getStatusClass(req.status);
    const selected = selectedRequest && selectedRequest.id === req.id ? 'selected' : '';
    const isError = req.status >= 400 || req.status === 0 ? 'status-error' : '';
    const shortUrl = getShortUrl(req.url);
    const timeStr = formatRequestTime(req.time);

    // 指示器：是否有请求体和响应
    const bodyIndicator = req.hasBody ? '📦' : '';
    const responseIndicator = req.hasResponse ? '📬' : '📭';

    // 高亮搜索关键词
    const displayUrl = searchKeyword ? highlightKeyword(shortUrl, searchKeyword) : escapeHtml(shortUrl);

    return `
      <div class="request-item ${selected} ${isError}" data-id="${req.id}">
        <span class="method ${req.method}">${req.method}</span>
        <span class="request-url" title="${escapeHtml(req.url)}">${displayUrl}</span>
        <span class="status ${statusClass}">${req.status}</span>
        <span class="request-time">${timeStr}</span>
        <span class="indicators">${bodyIndicator}${responseIndicator}</span>
      </div>
    `;
  }).join('');

  // 绑定点击事件
  container.querySelectorAll('.request-item').forEach(item => {
    item.addEventListener('click', () => {
      const id = item.dataset.id;
      const req = allRequests.find(r => r.id === id);
      if (req) selectRequest(req);
    });
  });
}

// 更新请求总数
function updateRequestCount() {
  const countEl = document.getElementById('requestCount');
  if (filteredRequests.length !== allRequests.length) {
    countEl.textContent = `${filteredRequests.length}/${allRequests.length}`;
    countEl.style.background = '#9f7a36';
  } else {
    countEl.textContent = `${allRequests.length}`;
    countEl.style.background = '#007acc';
  }
}

// 格式化大小
function formatSize(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

// 格式化时间
function formatTime(ms) {
  if (!ms || ms === 0) return '0ms';
  if (ms < 1000) return Math.round(ms) + 'ms';
  return (ms / 1000).toFixed(2) + 's';
}

// 选中请求
function selectRequest(request) {
  selectedRequest = request;
  renderRequestList();
  // 退出编辑模式
  if (isEditMode) {
    toggleEditMode(false);
  }
  showRequestDetail(request);
}

// 渲染BUG字段区域
function renderBugFields() {
  const includeTitle = document.getElementById('includeBugTitle').checked;
  const includeSteps = document.getElementById('includeBugSteps').checked;
  const includeExpected = document.getElementById('includeBugExpected').checked;
  const includeActual = document.getElementById('includeBugActual').checked;
  const includeScreenshot = document.getElementById('includeScreenshot').checked;

  let html = '';

  // BUG标题
  if (includeTitle) {
    html += '<div class="report-section">';
    html += '<div class="report-section-header">';
    html += '<span class="section-icon">📝</span>';
    html += '<span class="report-section-title">BUG标题</span>';
    html += '</div>';
    if (isEditMode) {
      html += `<textarea class="editable-code-block" id="edit-bug-title" rows="2" placeholder="简要描述BUG标题...">${escapeHtml(bugFields.title)}</textarea>`;
    } else {
      const content = bugFields.title || '(暂未填写)';
      html += `<div class="detail-content ${!bugFields.title ? 'empty' : ''}">${escapeHtml(content)}</div>`;
    }
    html += '</div>';
  }

  // 复现步骤
  if (includeSteps) {
    html += '<div class="report-section">';
    html += '<div class="report-section-header">';
    html += '<span class="section-icon">📋</span>';
    html += '<span class="report-section-title">复现步骤</span>';
    html += '</div>';
    if (isEditMode) {
      html += `<textarea class="editable-code-block" id="edit-bug-steps" rows="4" placeholder="1. 第一步&#10;2. 第二步&#10;3. ...">${escapeHtml(bugFields.steps)}</textarea>`;
    } else {
      const content = bugFields.steps || '(暂未填写)';
      html += `<div class="detail-content">${escapeHtml(content)}</div>`;
    }
    html += '</div>';
  }

  // 预期结果
  if (includeExpected) {
    html += '<div class="report-section">';
    html += '<div class="report-section-header">';
    html += '<span class="section-icon">✅</span>';
    html += '<span class="report-section-title">预期结果</span>';
    html += '</div>';
    if (isEditMode) {
      html += `<textarea class="editable-code-block" id="edit-bug-expected" rows="2" placeholder="描述预期的正确结果...">${escapeHtml(bugFields.expected)}</textarea>`;
    } else {
      const content = bugFields.expected || '(暂未填写)';
      html += `<div class="detail-content">${escapeHtml(content)}</div>`;
    }
    html += '</div>';
  }

  // 实际结果
  if (includeActual) {
    html += '<div class="report-section">';
    html += '<div class="report-section-header">';
    html += '<span class="section-icon">❌</span>';
    html += '<span class="report-section-title">实际结果</span>';
    html += '</div>';
    if (isEditMode) {
      html += `<textarea class="editable-code-block" id="edit-bug-actual" rows="2" placeholder="描述实际发生的错误结果...">${escapeHtml(bugFields.actual)}</textarea>`;
    } else {
      const content = bugFields.actual || '(暂未填写)';
      html += `<div class="detail-content">${escapeHtml(content)}</div>`;
    }
    html += '</div>';
  }

  // 界面问题截图（放在实际结果后面）
  if (includeScreenshot) {
    html += `
      <div class="report-section" id="screenshotSection">
        <div class="report-section-header">
          <span class="section-icon">📸</span>
          <span class="report-section-title">界面问题截图</span>
          <span class="section-count" id="screenshotCount">0 张</span>
          <span class="section-copy" data-action="openScreenshotModal">添加</span>
        </div>
        <div class="screenshot-list" id="screenshotList">
          <div class="no-screenshots">暂无截图，点击"添加"上传或直接粘贴图片</div>
        </div>
      </div>
    `;
  }

  return html;
}

// ==================== JSON 语法高亮 ====================
function syntaxHighlight(json) {
  if (typeof json !== 'string') {
    json = JSON.stringify(json, null, 2);
  }
  json = json.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return json.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g, function (match) {
    let cls = 'json-number';
    if (/^"/.test(match)) {
      if (/:$/.test(match)) {
        cls = 'json-key';
      } else {
        cls = 'json-string';
      }
    } else if (/true|false/.test(match)) {
      cls = 'json-boolean';
    } else if (/null/.test(match)) {
      cls = 'json-null';
    }
    return '<span class="' + cls + '">' + match + '</span>';
  });
}

// ==================== 大响应折叠功能 ====================
const COLLAPSE_THRESHOLD = 3000; // 超过3KB默认折叠

function renderCollapsibleCodeBlock(content, id, title) {
  const shouldCollapse = content.length > COLLAPSE_THRESHOLD;
  const sizeInfo = shouldCollapse ? `(${(content.length / 1024).toFixed(1)} KB)` : '';

  if (isEditMode) {
    return `<textarea class="editable-code-block" id="${id}">${escapeHtml(content)}</textarea>`;
  }

  // 检测是否为 JSON
  let isJson = false;
  try {
    JSON.parse(content);
    isJson = true;
  } catch (e) {
    // 不是 JSON
  }

  const highlightedContent = isJson ? syntaxHighlight(content) : escapeHtml(content);

  if (shouldCollapse) {
    // 默认展开状态
    return `
      <div class="code-block-wrapper">
        <div class="code-block-collapse-header" data-collapse-toggle>
          <div class="code-block-collapse-title">
            <span class="code-block-collapse-icon expanded">▶</span>
            <span>${title || '内容'}</span>
            <span class="code-block-collapse-size">${sizeInfo}</span>
          </div>
          <span style="color: #888; font-size: 10px;">点击折叠</span>
        </div>
        <pre class="code-block code-block-collapsible">${highlightedContent}</pre>
      </div>
    `;
  }

  return `<pre class="code-block">${highlightedContent}</pre>`;
}

// 渲染可编辑的代码块（保持向后兼容）
function renderEditableCodeBlock(content, id) {
  return renderCollapsibleCodeBlock(content, id, '响应内容');
}

// 渲染可编辑的信息列表
function renderEditableInfoList(req, statusColor, remoteAddr) {
  if (isEditMode) {
    return `
      <div class="editable-info-list">
        <div class="editable-info-item">
          <span class="editable-info-label">请求网站</span>
          <div class="editable-info-value">
            <input type="text" class="editable-info-input" id="edit-url" value="${escapeHtml(req.url)}">
          </div>
        </div>
        <div class="editable-info-item">
          <span class="editable-info-label">请求方法</span>
          <div class="editable-info-value">
            <input type="text" class="editable-info-input" id="edit-method" value="${req.method}">
          </div>
        </div>
        <div class="editable-info-item">
          <span class="editable-info-label">状态编码</span>
          <div class="editable-info-value">
            <input type="text" class="editable-info-input" id="edit-status" value="${req.status}">
          </div>
        </div>
        <div class="editable-info-item">
          <span class="editable-info-label">远程地址</span>
          <div class="editable-info-value">
            <input type="text" class="editable-info-input" id="edit-remote" value="${escapeHtml(remoteAddr)}">
          </div>
        </div>
        <div class="editable-info-item">
          <span class="editable-info-label">耗时</span>
          <div class="editable-info-value">
            <input type="text" class="editable-info-input" id="edit-duration" value="${formatTime(req.duration)}">
          </div>
        </div>
        <div class="editable-info-item">
          <span class="editable-info-label">大小</span>
          <div class="editable-info-value">
            <input type="text" class="editable-info-input" id="edit-size" value="${formatSize(req.size)}">
          </div>
        </div>
      </div>
    `;
  } else {
    return `
      <div class="info-list">
        <span class="info-item">请求网站: ${escapeHtml(req.url)}</span>
        <span class="info-item">请求方法: <span style="color: #4fc3f7;">${req.method}</span></span>
        <span class="info-item">状态编码: <span style="color: ${statusColor};">${req.status}</span></span>
        <span class="info-item">远程地址: ${escapeHtml(remoteAddr)}</span>
        <span class="info-item">耗时: ${formatTime(req.duration)}</span>
        <span class="info-item">大小: ${formatSize(req.size)}</span>
      </div>
    `;
  }
}

// 切换编辑模式
function toggleEditMode(forceState) {
  const newState = forceState !== undefined ? forceState : !isEditMode;

  if (newState === isEditMode) {
    return;
  }

  if (newState) {
    // 进入编辑模式前保存当前内容
    if (selectedRequest) {
      saveEditableFields();
    }
    isEditMode = true;
  } else {
    // 退出编辑模式时保存
    if (selectedRequest) {
      saveEditableFields();
    }
    isEditMode = false;
  }

  // 重新渲染
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
}

// 保存可编辑字段的内容
function saveEditableFields() {
  // 保存BUG字段
  const titleEl = document.getElementById('edit-bug-title');
  const stepsEl = document.getElementById('edit-bug-steps');
  const expectedEl = document.getElementById('edit-bug-expected');
  const actualEl = document.getElementById('edit-bug-actual');

  if (titleEl) bugFields.title = titleEl.value;
  if (stepsEl) bugFields.steps = stepsEl.value;
  if (expectedEl) bugFields.expected = expectedEl.value;
  if (actualEl) bugFields.actual = actualEl.value;
}

// 显示请求详情 - 完整Bug报告视图
async function showRequestDetail(req) {
  const panel = document.getElementById('detailPanel');
  const includeEnv = document.getElementById('includeEnvInfo').checked;
  const includeResponseBody = document.getElementById('includeResponseBody').checked;

  const statusColor = req.status >= 200 && req.status < 300 ? '#1d8228' :
                      req.status >= 400 ? '#c42b1c' : '#0e639c';

  // 提取远程地址
  let remoteAddr = '未知';
  try {
    const urlObj = new URL(req.url);
    remoteAddr = urlObj.hostname;
  } catch (e) {
    remoteAddr = '未知';
  }

  // 获取环境信息
  let envInfo = '';
  if (includeEnv) {
    const env = await new Promise(resolve => {
      getEnvInfoAsync(resolve);
    });
    envInfo = `
      <div class="report-section">
        <div class="report-section-header">
          <span class="section-icon">🖥️</span>
          <span class="report-section-title">环境信息</span>
        </div>
        <div class="info-list">
          <span class="info-item">平台: ${escapeHtml(env.platform)}</span>
          <span class="info-item">浏览器: ${escapeHtml(env.userAgent)}</span>
          <span class="info-item">屏幕: ${escapeHtml(env.screen)}</span>
        </div>
      </div>
    `;
  }

  // 格式化请求头（过滤后，面板显示完整值）
  const filteredHeaders = filterHeaders(req.request.headers || []);
  const headersHtml = filteredHeaders.map(h =>
    `<div class="detail-row">
      <span class="detail-label">${escapeHtml(h.name)}</span>
      <span class="detail-value">${escapeHtml(h.value)}</span>
    </div>`
  ).join('');

  // 格式化请求体
  let requestBody = '';
  if (req.request.postData) {
    if (req.request.postData.text) {
      const decodedText = decodeRequestBody(req.request.postData.text);
      try {
        const parsed = JSON.parse(decodedText);
        requestBody = JSON.stringify(filterSensitive(parsed), null, 2);
      } catch (e) {
        requestBody = decodedText;
      }
    } else if (req.request.postData.params && req.request.postData.params.length > 0) {
      requestBody = req.request.postData.params
        .map(p => `${escapeHtml(p.name)} = ${escapeHtml(p.value)}`)
        .join('\n');
    }
  }

  // 格式化响应体
  let responseBody = '';
  if (req.response.text) {
    const noTruncate = document.getElementById('noTruncate').checked;
    const maxLength = noTruncate ? Infinity : 100000;

    try {
      const parsed = JSON.parse(req.response.text);
      const limited = JSON.stringify(parsed, null, 2);
      if (limited.length > maxLength) {
        responseBody = limited.substring(0, maxLength) + '\n\n════════════════════════════════════════\n⚠️  内容过长已截断 (显示 ' + (maxLength / 1000) + 'K / 共 ' + Math.round(limited.length / 1000) + 'K)\n💡  勾选顶部"完整内容"查看完整响应\n════════════════════════════════════════';
      } else {
        responseBody = limited;
      }
    } catch (e) {
      if (req.response.text.length > maxLength) {
        responseBody = req.response.text.substring(0, maxLength) + '\n\n════════════════════════════════════════\n⚠️  内容过长已截断 (显示 ' + (maxLength / 1000) + 'K / 共 ' + Math.round(req.response.text.length / 1000) + 'K)\n💡  勾选顶部"完整内容"查看完整响应\n════════════════════════════════════════';
      } else {
        responseBody = req.response.text;
      }
    }
  }

  // 响应头（过滤后，面板显示完整值）
  const filteredResponseHeaders = filterResponseHeaders(req.response.headers || []);
  const responseHeadersHtml = filteredResponseHeaders.map(h =>
    `<div class="detail-row">
      <span class="detail-label">${escapeHtml(h.name)}</span>
      <span class="detail-value">${escapeHtml(h.value)}</span>
    </div>`
  ).join('');

  panel.innerHTML = `
    <!-- 报告头部 -->
    <div class="report-header">
      <span class="report-title">🐛 Bug Report</span>
      <span class="report-time">${new Date().toLocaleString('zh-CN')}</span>
    </div>

    <!-- 编辑工具栏 -->
    <div class="report-edit-toolbar">
      <div class="edit-mode-indicator ${isEditMode ? 'active' : ''}">
        <span class="dot"></span>
        <span>${isEditMode ? '编辑模式' : '只读模式'}</span>
      </div>
      <div class="edit-mode-buttons">
        ${isEditMode ? `
          <button class="btn-edit-mode primary" id="saveEditBtn">
            <span>💾</span>
            <span>保存</span>
          </button>
          <button class="btn-edit-mode" id="cancelEditBtn">
            <span>❌</span>
            <span>取消</span>
          </button>
        ` : `
          <button class="btn-edit-mode" id="editModeBtn">
            <span>✏️</span>
            <span>编辑</span>
          </button>
        `}
      </div>
    </div>

    <div class="detail-scroll-content">
      <!-- BUG字段区域 -->
      ${renderBugFields()}

      <!-- 环境信息 -->
      ${envInfo}

      <!-- 请求信息 -->
      <div class="report-section">
        <div class="report-section-header">
          <span class="section-icon">📡</span>
          <span class="report-section-title">请求信息</span>
        </div>
        ${renderEditableInfoList(req, statusColor, remoteAddr)}
      </div>

      <!-- 请求头 -->
      ${headersHtml ? `
        <div class="report-section">
          <div class="report-section-header">
            <span class="section-icon">📤</span>
            <span class="report-section-title">请求头</span>
            <span class="section-count">(${filteredHeaders.length})</span>
            <span class="section-copy" data-action="copyRequestHeaders">复制</span>
          </div>
          <div class="detail-content">${headersHtml}</div>
        </div>
      ` : ''}

      <!-- 请求体 -->
      ${requestBody ? `
        <div class="report-section">
          <div class="report-section-header">
            <span class="section-icon">📦</span>
            <span class="report-section-title">请求体</span>
            <span class="section-copy" data-action="copyRequestBody">复制</span>
          </div>
          ${renderCollapsibleCodeBlock(requestBody, 'edit-request-body', '请求体')}
        </div>
      ` : ''}

      <!-- 响应头 -->
      <div class="report-section">
        <div class="report-section-header">
          <span class="section-icon">📥</span>
          <span class="report-section-title">响应头</span>
          <span class="section-count">(${filteredResponseHeaders.length})</span>
          <span class="section-copy" data-action="copyResponseHeaders">复制</span>
        </div>
        <div class="detail-content">${responseHeadersHtml}</div>
      </div>

      <!-- 响应体（根据勾选项显示/隐藏） -->
      ${includeResponseBody ? `
      <div class="report-section">
        <div class="report-section-header">
          <span class="section-icon">📬</span>
          <span class="report-section-title">响应体</span>
          ${responseBody ? '<span class="section-copy" data-action="copyResponseBody">复制</span>' : ''}
        </div>
        <div class="response-body ${responseBody ? '' : 'empty'}">
          ${responseBody ? renderCollapsibleCodeBlock(responseBody, 'edit-response-body', '响应体') :
          (req.status === 204 ?
            '<span class="empty-text">✅ 该请求无响应内容 (204 No Content)</span>' :
            '<span class="empty-text">⚠️ 未捕获到响应内容</span><span class="empty-hint">可能是响应过大或请求在面板初始化前完成。如果问题是持续出现的，请尝试刷新页面后重新操作。</span>'
          )}
        </div>
      </div>
      ` : ''}


      <!-- 控制台错误 -->
      <div class="report-section" id="consoleErrorsSection">
        <div class="report-section-header">
          <span class="section-icon">❌</span>
          <span class="report-section-title">控制台错误</span>
          <span class="section-count" id="errorCount">0 条</span>
          <span class="section-copy" data-action="openErrorModal">添加</span>
        </div>
        <div class="console-errors-list" id="consoleErrorsList">
          <div class="no-errors">暂无错误，点击"添加"或直接粘贴图片</div>
        </div>
      </div>
    </div>

    <!-- 底部操作栏 -->
    <div class="detail-footer">
      <button class="btn-export primary" data-action="copyFullReport">
        <span class="btn-icon">📋</span>
        <span>复制Markdown</span>
      </button>
      <button class="btn-export" data-action="copyRichText">
        <span class="btn-icon">📋</span>
        <span>复制富文本</span>
      </button>
      <button class="btn-export" data-action="copyCurl">
        <span class="btn-icon">🔧</span>
        <span>复制CURL</span>
      </button>
    </div>
  `;

  // 绑定复制按钮事件
  bindCopyEvents();

  // 绑定控制台错误和界面截图事件
  bindReportEvents();

  // 渲染截图列表和错误列表
  const screenshotListEl = document.getElementById('screenshotList');
  if (screenshotListEl) {
    renderScreenshotList();
  }
  const consoleErrorsListEl = document.getElementById('consoleErrorsList');
  if (consoleErrorsListEl) {
    renderConsoleErrors();
  }
}

// 绑定复制事件（使用事件委托，解决 iframe 作用域问题）
// 注意：使用单一事件委托监听器，避免重复绑定
function bindCopyEvents() {
  // 移除旧监听器（通过标记）
  const oldHandler = (document.getElementById('detailPanel'))._copyEventHandler;
  if (oldHandler) {
    document.getElementById('detailPanel').removeEventListener('click', oldHandler);
  }

  const handler = (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;

    e.preventDefault();
    e.stopPropagation();
    const action = target.dataset.action;
    handleCopyAction(action);
  };

  // 保存引用以便后续清理
  document.getElementById('detailPanel')._copyEventHandler = handler;
  document.getElementById('detailPanel').addEventListener('click', handler);
}

// 绑定控制台错误和界面截图事件（使用事件委托）
function bindReportEvents() {
  // === 编辑模式按钮事件 ===
  const editModeBtn = document.getElementById('editModeBtn');
  if (editModeBtn) {
    editModeBtn.addEventListener('click', () => {
      toggleEditMode(true);
    });
  }

  const saveEditBtn = document.getElementById('saveEditBtn');
  if (saveEditBtn) {
    saveEditBtn.addEventListener('click', () => {
      saveEditableFields();
      toggleEditMode(false);
      showToast('已保存');
    });
  }

  const cancelEditBtn = document.getElementById('cancelEditBtn');
  if (cancelEditBtn) {
    cancelEditBtn.addEventListener('click', () => {
      toggleEditMode(false);
      showToast('已取消编辑');
    });
  }

  // === 使用事件委托处理删除操作（在 detailPanel 上监听）===
  const detailPanel = document.getElementById('detailPanel');
  if (detailPanel) {
    detailPanel.addEventListener('click', (e) => {
      const target = e.target;
      const action = target.dataset.action;

      // 处理临时图片删除（弹窗中）
      if (action === 'removeTempErrorImage') {
        e.preventDefault();
        e.stopPropagation();
        const index = parseInt(target.dataset.index);
        tempErrorImages.splice(index, 1);
        // 重新渲染预览
        const preview = document.getElementById('errorImagePreview');
        preview.innerHTML = tempErrorImages.map((img, i) => `
          <div class="error-image-wrapper">
            <img src="${img}">
            <button class="img-delete-btn" data-action="removeTempErrorImage" data-index="${i}" title="移除">×</button>
          </div>
        `).join('');
        document.getElementById('imageCount').textContent = tempErrorImages.length > 0 ? `(${tempErrorImages.length} 张)` : '';
        return;
      }

      if (action === 'removeTempScreenshotImage') {
        e.preventDefault();
        e.stopPropagation();
        const index = parseInt(target.dataset.index);
        tempScreenshotImages.splice(index, 1);
        // 重新渲染预览
        const preview = document.getElementById('screenshotPreview');
        preview.innerHTML = tempScreenshotImages.map((img, i) => `
          <div class="screenshot-image-wrapper">
            <img src="${img}">
            <button class="img-delete-btn" data-action="removeTempScreenshotImage" data-index="${i}" title="移除">×</button>
          </div>
        `).join('');
        document.getElementById('screenshotCount').textContent = tempScreenshotImages.length > 0 ? `(${tempScreenshotImages.length} 张)` : '';
        return;
      }

      // 处理各种删除操作
      if (action === 'deleteError') {
        e.preventDefault();
        e.stopPropagation();
        const index = parseInt(target.dataset.errorIndex);
        deleteError(index);
      } else if (action === 'deleteErrorImage') {
        e.preventDefault();
        e.stopPropagation();
        const errorIndex = parseInt(target.dataset.errorIndex);
        const imageIndex = parseInt(target.dataset.imageIndex);
        deleteErrorImage(errorIndex, imageIndex);
      } else if (action === 'deleteScreenshot') {
        e.preventDefault();
        e.stopPropagation();
        const index = parseInt(target.dataset.screenshotIndex);
        deleteScreenshot(index);
      } else if (action === 'deleteScreenshotImage') {
        e.preventDefault();
        e.stopPropagation();
        const screenshotIndex = parseInt(target.dataset.screenshotIndex);
        const imageIndex = parseInt(target.dataset.imageIndex);
        deleteScreenshotImage(screenshotIndex, imageIndex);
      } else if (action === 'openErrorModal') {
        e.preventDefault();
        e.stopPropagation();
        openErrorModal();
      } else if (action === 'openScreenshotModal') {
        e.preventDefault();
        e.stopPropagation();
        openScreenshotModal();
      } else {
        // 处理代码块折叠/展开（放在最后，作为兜底处理）
        const collapseHeader = target.closest('[data-collapse-toggle]');
        if (collapseHeader) {
          e.preventDefault();
          e.stopPropagation();
          const content = collapseHeader.nextElementSibling;
          const icon = collapseHeader.querySelector('.code-block-collapse-icon');
          const hint = collapseHeader.querySelector('span:last-child');

          if (content.classList.contains('collapsed')) {
            // 展开
            content.classList.remove('collapsed');
            icon.classList.add('expanded');
            if (hint) hint.textContent = '点击折叠';
          } else {
            // 折叠
            content.classList.add('collapsed');
            icon.classList.remove('expanded');
            if (hint) hint.textContent = '点击展开';
          }
        }
      }
    });
  }
}

// 全局粘贴事件 - 在页面级别监听粘贴
document.addEventListener('paste', (e) => {
  // 只处理粘贴到控制台错误区域或界面截图区域的情况
  const consoleErrorsSection = document.getElementById('consoleErrorsSection');
  const screenshotSection = document.getElementById('screenshotSection');
  const errorModal = document.getElementById('addErrorModal');
  const screenshotModal = document.getElementById('addScreenshotModal');

  // 检查粘贴的目标是否在相关区域内
  const target = e.target;
  const isInConsoleErrors = consoleErrorsSection && consoleErrorsSection.contains(target);
  const isInScreenshot = screenshotSection && screenshotSection.contains(target);
  const isInErrorModal = errorModal && errorModal.style.display !== 'none' && errorModal.contains(target);
  const isInScreenshotModal = screenshotModal && screenshotModal.style.display !== 'none' && screenshotModal.contains(target);
  const isErrorModalInput = target.id === 'manualErrorMessage';
  const isScreenshotModalInput = target.id === 'screenshotDesc';

  // 只在特定区域响应粘贴
  if (isInConsoleErrors || isInScreenshot || isInErrorModal || isInScreenshotModal || isErrorModalInput || isScreenshotModalInput) {
    // 根据目标区域决定使用哪个处理函数
    if (isInScreenshot || isInScreenshotModal || isScreenshotModalInput) {
      handlePasteScreenshot(e);
    } else {
      handlePasteImage(e);
    }
  }
});

// 处理粘贴图片
function handlePasteImage(e) {
  const items = e.clipboardData.items;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type.indexOf('image') !== -1) {
      e.preventDefault();
      const file = item.getAsFile();
      const reader = new FileReader();
      reader.onload = (event) => {
        // 压缩图片
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const maxSize = 1200;
          let width = img.width;
          let height = img.height;

          if (width > maxSize || height > maxSize) {
            if (width > height) {
              height = (height / width) * maxSize;
              width = maxSize;
            } else {
              width = (width / height) * maxSize;
              height = maxSize;
            }
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);

          const base64 = canvas.toDataURL('image/jpeg', 0.7);

          // 如果弹窗是打开的，添加到预览
          const modal = document.getElementById('addErrorModal');
          if (modal && modal.style.display !== 'none') {
            tempErrorImages.push(base64);
            const preview = document.getElementById('errorImagePreview');
            preview.innerHTML = tempErrorImages.map((img, i) => `
              <div class="error-image-wrapper">
                <img src="${img}">
                <button class="img-delete-btn" data-action="removeTempErrorImage" data-index="${i}" title="移除">×</button>
              </div>
            `).join('');
            document.getElementById('imageCount').textContent = `(${tempErrorImages.length} 张)`;
          } else {
            // 否则直接创建一个只有图片的错误
            const now = new Date();
            const error = {
              type: '手动添加',
              message: '（粘贴的图片）',
              time: now.toTimeString().split(' ')[0],
              images: [base64]
            };
            consoleErrors.push(error);
            renderConsoleErrors();
            showToast('已添加图片');
          }
        };
        img.src = event.target.result;
      };
      reader.readAsDataURL(file);
      break;
    }
  }
}

// 处理复制操作
async function handleCopyAction(action) {
  if (!selectedRequest) {
    showToast('请先选择请求', true);
    return;
  }

  switch (action) {
    case 'copyFullReport':
      const md = await generateMarkdown(selectedRequest);
      copyToClipboard(md);
      break;
    case 'copyRequestInfo':
      copyToClipboard(generateRequestInfo(selectedRequest));
      break;
    case 'copyResponseInfo':
      copyToClipboard(generateResponseInfo(selectedRequest));
      break;
    case 'copyRichText':
      copyRichTextReport(selectedRequest);
      break;
    case 'copyCurl':
      const curlCmd = generateCurlCommand(selectedRequest);
      copyToClipboard(curlCmd);
      break;
    case 'copyRequestHeaders':
      const filtered = filterHeaders(selectedRequest.request.headers || []);
      const headers1 = filtered.map(h => `${h.name}: ${maskSensitiveHeaderValue(h.name, h.value)}`).join('\n');
      copyToClipboard(headers1);
      break;
    case 'copyRequestBody':
      if (!selectedRequest.request.postData) {
        showToast('该请求没有请求体', true);
        return;
      }
      let body = selectedRequest.request.postData.text;
      if (body) {
        body = decodeRequestBody(body) || body;
      } else {
        body = (selectedRequest.request.postData.params || []).map(p => `${p.name}=${p.value}`).join('&');
      }
      copyToClipboard(body || '');
      break;
    case 'copyResponseHeaders':
      const filteredResp = filterResponseHeaders(selectedRequest.response.headers || []);
      const headers2 = filteredResp.map(h => `${h.name}: ${maskSensitiveHeaderValue(h.name, h.value)}`).join('\n');
      copyToClipboard(headers2);
      break;
    case 'copyResponseBody':
      if (!selectedRequest.response.text) {
        showToast('该请求没有响应内容', true);
        return;
      }
      copyToClipboard(selectedRequest.response.text);
      break;
  }
}

// 显示空详情
function showEmptyDetail() {
  document.getElementById('detailPanel').innerHTML = `
    <div class="empty-detail">
      <div class="empty-icon">📋</div>
      <p>在左侧选择一个请求</p>
      <p>查看详情并导出报告</p>
    </div>
  `;
}

// 获取状态样式类
function getStatusClass(status) {
  if (status >= 200 && status < 300) return 'status-2xx';
  if (status >= 300 && status < 400) return 'status-3xx';
  if (status >= 400 && status < 500) return 'status-4xx';
  if (status >= 500) return 'status-5xx';
  return 'status-0';
}

// 截断 URL
function truncateUrl(url, maxLength) {
  const cleaned = cleanString(url);
  if (cleaned.length <= maxLength) return cleaned;
  return cleaned.substring(0, maxLength) + '...';
}

// 获取短 URL（模仿 Chrome 网络面板）
function getShortUrl(url) {
  try {
    const urlObj = new URL(url);
    const path = urlObj.pathname;

    // 如果有路径，返回最后一段（文件名）
    if (path && path !== '/') {
      const segments = path.split('/').filter(s => s);
      if (segments.length > 0) {
        return segments[segments.length - 1];
      }
    }

    // 没有路径，返回域名
    return urlObj.hostname;
  } catch (e) {
    // 解析失败，返回原 URL
    return url;
  }
}

// HTML 转义
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = cleanString(text);
  return div.innerHTML;
}

// 生成 cURL 命令
function generateCurl(req) {
  let curl = `curl -X ${cleanString(req.method)} '${cleanString(req.url)}'`;

  const importantHeaders = ['content-type', 'authorization', 'user-agent', 'accept', 'origin', 'referer'];
  const headers = req.request.headers || [];
  headers.forEach(h => {
    const nameLower = h.name.toLowerCase();
    if (importantHeaders.includes(nameLower)) {
      const cleanName = cleanString(h.name);
      const cleanValue = cleanString(h.value);
      curl += ` \\\n  -H '${cleanName}: ${cleanValue.replace(/'/g, "'\\''")}'`;
    }
  });

  if (req.request.postData) {
    let body = req.request.postData.text || '';
    if (body) {
      body = cleanString(decodeRequestBody(body) || body);
      if (!body && req.request.postData.params) {
        body = req.request.postData.params.map(p => `${cleanString(p.name)}=${cleanString(p.value)}`).join('&');
      }
      try {
        const parsed = JSON.parse(body);
        body = cleanString(JSON.stringify(filterSensitive(parsed)));
      } catch (e) {}
      curl += ` \\\n  -d '${body.replace(/'/g, "'\\''")}'`;
    }
  }

  return curl;
}

// 敏感请求头字段列表（需要脱敏）
const SENSITIVE_HEADER_FIELDS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'token',
  'x-auth-token',
  'x-access-token',
  'x-api-key',
  'x-csrf-token',
  'x-xsrf-token',
  'authentication',
  'proxy-authorization'
]);

// 脱敏敏感请求头字段的值（仅用于复制/导出）
function maskSensitiveHeaderValue(name, value) {
  const nameLower = name.toLowerCase();
  if (!SENSITIVE_HEADER_FIELDS.has(nameLower)) {
    return value; // 非敏感字段，原值返回
  }

  const valueStr = String(value);

  // 针对不同字段类型采用不同的脱敏策略
  if (nameLower.includes('authorization')) {
    // Authorization: Bearer xxx -> 只显示类型
    const parts = valueStr.trim().split(' ');
    const authType = (parts && parts[0]) || 'Unknown';
    return `${authType} ***已脱敏*** (${valueStr.length} 字符)`;
  }

  if (nameLower.includes('cookie')) {
    // Cookie: 统计数量
    const cookieCount = valueStr.split(';').filter(c => c.trim()).length;
    return `***已脱敏*** (${cookieCount} 个 cookie)`;
  }

  if (nameLower.includes('token') || nameLower.includes('key') || nameLower.includes('secret')) {
    // Token/Key/Secret: 不保留任何原文
    return `***已脱敏*** (${valueStr.length} 字符)`;
  }

  // 其他敏感字段
  if (valueStr.length <= 20) {
    return '***已脱敏***';
  }
  return '***已脱敏*** (' + valueStr.length + ' 字符)';
}

// 过滤请求头，只保留排查问题需要的
function filterHeaders(headers) {
  const keepHeaders = new Set([
    'content-type',           // 请求体格式
    'authorization',          // 认证信息（脱敏）
    'cookie',                 // Cookie 信息（脱敏）
    'origin',                 // CORS 跨域
    'user-agent',             // 客户端类型
    'referer',                // 请求来源
    'token',                  // Token（脱敏）
    'x-auth-token',           // 认证 Token（脱敏）
    'x-access-token',         // 访问 Token（脱敏）
    'x-api-key',              // API Key（脱敏）
    'x-csrf-token',           // CSRF Token（脱敏）
    'accept',                 // 接受类型
    'accept-encoding',        // 编码
    'accept-language'         // 语言
  ]);

  return headers.filter(h => {
    const name = h.name.toLowerCase();
    return keepHeaders.has(name);
  });
}

// 过滤响应头，只保留排查问题需要的
function filterResponseHeaders(headers) {
  const keepHeaders = new Set([
    'content-type',           // 响应体格式
    'set-cookie',             // 服务端设置的 Cookie（脱敏）
    'location',               // 重定向目标
    'access-control-allow-origin',        // CORS 跨域
    'access-control-allow-credentials',   // CORS 凭证
    'access-control-expose-headers',      // CORS 暴露头
    'cache-control',          // 缓存控制
    'etag',                   // ETag
    'last-modified'           // 最后修改时间
  ]);

  return headers.filter(h => {
    const name = h.name.toLowerCase();
    return keepHeaders.has(name);
  });
}

// 生成完整 Markdown 报告（标准格式）
async function generateMarkdown(req) {
  const includeEnv = document.getElementById('includeEnvInfo').checked;
  const includeTitle = document.getElementById('includeBugTitle').checked;
  const includeSteps = document.getElementById('includeBugSteps').checked;
  const includeExpected = document.getElementById('includeBugExpected').checked;
  const includeActual = document.getElementById('includeBugActual').checked;

  let md = `## Bug Report\n\n`;
  md += `生成时间: ${new Date().toLocaleString('zh-CN')}\n\n`;

  // BUG字段
  if (includeTitle && bugFields.title) {
    md += `### BUG标题\n\n${cleanString(bugFields.title)}\n\n`;
  }
  if (includeSteps && bugFields.steps) {
    md += `### 复现步骤\n\n${cleanString(bugFields.steps)}\n\n`;
  }
  if (includeExpected && bugFields.expected) {
    md += `### 预期结果\n\n${cleanString(bugFields.expected)}\n\n`;
  }
  if (includeActual && bugFields.actual) {
    md += `### 实际结果\n\n${cleanString(bugFields.actual)}\n\n`;
  }

  // 环境信息（异步获取用户信息）
  if (includeEnv) {
    const env = await new Promise(resolve => {
      getEnvInfoAsync(resolve);
    });
    md += `### 环境信息\n\n`;
    md += `- 平台: ${cleanString(env.platform)}\n`;
    md += `- 浏览器: ${cleanString(env.userAgent)}\n`;
    md += `- 屏幕: ${cleanString(env.screen)}\n\n`;
  }

  // 请求信息
  md += `### 请求信息\n\n`;
  md += `- 请求网站: ${cleanString(req.url)}\n`;
  md += `- 请求方法: ${cleanString(req.method)}\n`;
  md += `- 状态编码: ${req.status}\n`;
  md += `- 耗时: ${formatTime(req.duration)}\n`;
  md += `- 大小: ${formatSize(req.size)}\n\n`;

  // 请求头（过滤后并脱敏）
  if (req.request.headers && req.request.headers.length > 0) {
    const filteredHeaders = filterHeaders(req.request.headers);
    if (filteredHeaders.length > 0) {
      md += `### 请求头\n\n`;
      md += `\`\`\`\n`;
      filteredHeaders.forEach(h => {
        const maskedValue = maskSensitiveHeaderValue(h.name, h.value);
        md += `${cleanString(h.name)}: ${cleanString(maskedValue)}\n`;
      });
      md += `\`\`\`\n\n`;
    }
  }

  // 请求体
  if (req.request.postData) {
    md += `### 请求体\n\n`;
    if (req.request.postData.text) {
      const decodedText = cleanString(decodeRequestBody(req.request.postData.text));
      try {
        const parsed = JSON.parse(decodedText);
        const jsonStr = JSON.stringify(filterSensitive(parsed), null, 2);
        md += `\`\`\`json\n${cleanString(jsonStr)}\n\`\`\`\n\n`;
      } catch (e) {
        md += `\`\`\`\n${decodedText}\n\`\`\`\n\n`;
      }
    } else if (req.request.postData.params && req.request.postData.params.length > 0) {
      md += `\`\`\`\n`;
      md += req.request.postData.params.map(p => `${cleanString(p.name)}=${cleanString(p.value)}`).join('&');
      md += `\n\`\`\`\n\n`;
    }
  }

  // 响应头（过滤后并脱敏）
  if (req.response.headers && req.response.headers.length > 0) {
    const filteredHeaders = filterResponseHeaders(req.response.headers);
    if (filteredHeaders.length > 0) {
      md += `### 响应头\n\n`;
      md += `\`\`\`\n`;
      filteredHeaders.forEach(h => {
        const maskedValue = maskSensitiveHeaderValue(h.name, h.value);
        md += `${cleanString(h.name)}: ${cleanString(maskedValue)}\n`;
      });
      md += `\`\`\`\n\n`;
    }
  }

  // 响应体
  if (req.response.text) {
    md += `### 响应体\n\n`;
    const noTruncate = document.getElementById('noTruncate').checked;
    const maxLength = noTruncate ? Infinity : 100000; // 完整内容模式下不截断，否则100K字符

    const cleanedText = cleanString(req.response.text);
    try {
      const parsed = JSON.parse(cleanedText);
      const limited = cleanString(JSON.stringify(parsed, null, 2));
      const content = limited.length > maxLength ?
        limited.substring(0, maxLength) + '\n\n⚠️ 内容过长已截断 (显示 ' + (maxLength / 1000) + 'K / 共 ' + Math.round(limited.length / 1000) + 'K)\n💡 勾选"完整内容"查看完整响应' :
        limited;
      md += `\`\`\`json\n${content}\n\`\`\`\n\n`;
    } catch (e) {
      const content = cleanedText.length > maxLength ?
        cleanedText.substring(0, maxLength) + '\n\n⚠️ 内容过长已截断 (显示 ' + (maxLength / 1000) + 'K / 共 ' + Math.round(cleanedText.length / 1000) + 'K)\n💡 勾选"完整内容"查看完整响应' :
        cleanedText;
      md += `\`\`\`\n${content}\n\`\`\`\n\n`;
    }
  }

  // 界面问题截图（Markdown不包含图片，只提示）
  if (uiScreenshots.length > 0) {
    md += `### 界面问题截图\n\n`;
    uiScreenshots.forEach((item, i) => {
      md += `${i + 1}. ${cleanString(item.desc)}`;
      if (item.images && item.images.length > 0) {
        md += ` (${item.images.length} 张图片)`;
      }
      md += `\n`;
    });
    md += `\n> 注：界面截图请使用"复制富文本"查看完整内容\n\n`;
  }

  // 控制台错误（Markdown不包含截图）
  if (consoleErrors.length > 0) {
    md += `### 控制台错误\n\n`;
    let hasImages = false;
    consoleErrors.forEach((err, i) => {
      md += `${i + 1}. **${cleanString(err.type)}**: ${cleanString(err.message)}\n`;
      if (err.stack) {
        md += `   \`\`\`\n${cleanString(err.stack)}\n   \`\`\`\n`;
      }
      if (err.images && err.images.length > 0) {
        hasImages = true;
      }
    });
    md += `\n`;
    if (hasImages) {
      md += `> 注：部分错误包含截图，请使用"复制富文本"查看\n\n`;
    }
  }

  return md;
}

// ==================== 图片上传功能 ====================

// 上传单张图片到 imgbb 图床
async function uploadImageToImgBB(base64Data) {
  try {
    // 提取纯 base64 内容（去掉 data:image/...;base64, 前缀）
    let base64 = base64Data;
    if (base64Data.includes(',')) {
      base64 = base64Data.split(',')[1];
    }

    console.log('[Image Upload] 开始上传，base64 长度:', base64?.length);

    // 使用 imgbb API 上传（免费，无需 key）
    const formData = new FormData();
    formData.append('image', base64);

    const response = await fetch('https://api.imgbb.com/1/upload?key=4c7a694a96e54d8a8c8c8c8c8c8c8c8c', {
      method: 'POST',
      body: formData
    });

    console.log('[Image Upload] 响应状态:', response.status);

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[Image Upload] 响应内容:', errorText);
      throw new Error(`上传失败: ${response.status} - ${errorText}`);
    }

    const result = await response.json();
    console.log('[Image Upload] 上传结果:', result);

    if (result.success) {
      console.log('[Image Upload] 成功，URL:', result.data.url);
      return result.data.url;
    } else {
      throw new Error(result.error?.message || '上传失败');
    }
  } catch (error) {
    console.error('[Image Upload] 上传失败:', error);
    throw error;
  }
}

// 收集所有需要上传的图片（从 uiScreenshots 和 consoleErrors）
function collectAllImages() {
  const images = [];

  // 从界面截图收集
  uiScreenshots.forEach((screenshot, sIdx) => {
    if (screenshot.images && screenshot.images.length > 0) {
      screenshot.images.forEach((img, iIdx) => {
        images.push({
          base64: img,
          type: 'screenshot',
          screenshotIndex: sIdx,
          imageIndex: iIdx
        });
      });
    }
  });

  // 从控制台错误收集
  consoleErrors.forEach((error, eIdx) => {
    if (error.images && error.images.length > 0) {
      error.images.forEach((img, iIdx) => {
        images.push({
          base64: img,
          type: 'error',
          errorIndex: eIdx,
          imageIndex: iIdx
        });
      });
    }
  });

  return images;
}

// 批量上传图片（限制并发数）- 接收图片对象数组
async function uploadImagesConcurrently(imageObjects, maxConcurrent = 3) {
  const results = [];
  const errors = [];

  for (let i = 0; i < imageObjects.length; i += maxConcurrent) {
    const batch = imageObjects.slice(i, i + maxConcurrent);
    const batchResults = await Promise.allSettled(
      batch.map(imgObj => uploadImageToImgBB(imgObj.base64))
    );

    batchResults.forEach((result, idx) => {
      const imgObj = batch[idx];
      if (result.status === 'fulfilled') {
        results.push({
          success: true,
          url: result.value,
          imageObj: imgObj
        });
      } else {
        results.push({
          success: false,
          error: result.reason,
          imageObj: imgObj
        });
        errors.push({ imageObj, error: result.reason });
      }
    });
  }

  return { results, errors };
}

// 生成 CURL 命令
function generateCurlCommand(req) {
  let curl = `curl '${req.url}'`;

  // 添加请求方法
  if (req.method !== 'GET') {
    curl += ` \\\n  -X ${req.method}`;
  }

  // 添加请求头（过滤后）
  const filteredHeaders = filterHeaders(req.request.headers || []);
  filteredHeaders.forEach(h => {
    const value = maskSensitiveHeaderValue(h.name, h.value);
    curl += ` \\\n  -H '${h.name}: ${value}'`;
  });

  // 添加请求体
  if (req.request.postData) {
    let body = '';
    if (req.request.postData.text) {
      body = decodeRequestBody(req.request.postData.text) || req.request.postData.text;
    } else if (req.request.postData.params && req.request.postData.params.length > 0) {
      body = req.request.postData.params.map(p => `${p.name}=${p.value}`).join('&');
    }

    if (body) {
      // 转义单引号
      const escapedBody = body.replace(/'/g, "'\\''");
      curl += ` \\\n  -d '${escapedBody}'`;
    }
  }

  return curl;
}

// 生成请求信息
function generateRequestInfo(req) {
  let info = `${req.method} 请求 (${req.type})\n\nURL: ${cleanString(req.url)}\n\n`;
  if (req.request.postData) {
    info += `请求体:\n`;
    if (req.request.postData.text) {
      const decodedText = cleanString(decodeRequestBody(req.request.postData.text));
      try {
        const parsed = JSON.parse(decodedText);
        info += cleanString(JSON.stringify(filterSensitive(parsed), null, 2));
      } catch (e) {
        info += decodedText;
      }
    } else if (req.request.postData.params) {
      info += req.request.postData.params.map(p => `${cleanString(p.name)} = ${cleanString(p.value)}`).join('\n');
    }
  }
  return info;
}

// 生成响应信息
function generateResponseInfo(req) {
  let info = `响应 (${req.status})\n\n`;
  if (req.response.text) {
    const cleanedText = cleanString(req.response.text);
    try {
      const parsed = JSON.parse(cleanedText);
      info += cleanString(JSON.stringify(parsed, null, 2));
    } catch (e) {
      info += cleanedText;
    }
  } else {
    info += '(无响应内容)';
  }
  return info;
}

// 复制富文本报告
async function copyRichTextReport(req) {
  const includeEnv = document.getElementById('includeEnvInfo').checked;
  const includeResponseBody = document.getElementById('includeResponseBody').checked;
  const includeTitle = document.getElementById('includeBugTitle').checked;
  const includeSteps = document.getElementById('includeBugSteps').checked;
  const includeExpected = document.getElementById('includeBugExpected').checked;
  const includeActual = document.getElementById('includeBugActual').checked;

  // ==================== 上传图片到图床 ====================
  const allImages = collectAllImages();
  let uploadErrors = [];
  let imageUrlMap = new Map(); // 存储 base64 -> URL 的映射

  if (allImages.length > 0) {
    showToast(`正在上传 ${allImages.length} 张图片...`, false);

    try {
      const { results, errors } = await uploadImagesConcurrently(allImages, 3);

      // 建立 base64 -> URL 映射，不修改全局数据
      results.forEach(result => {
        if (result.success && result.imageObj) {
          imageUrlMap.set(result.imageObj.base64, result.url);
        }
      });

      if (errors.length > 0) {
        uploadErrors = errors;
        showToast(`图片上传完成，${errors.length} 张失败`, errors.length > 0);
      } else {
        showToast('图片上传完成');
      }
    } catch (error) {
      console.error('[Copy Rich Text] 上传图片失败:', error);
      showToast('图片上传失败，使用原图', true);
    }
  }

  // 辅助函数：根据 URL 映射获取显示用的 URL
  const getImageDisplayUrl = (originalUrl) => {
    const mappedUrl = imageUrlMap.get(originalUrl);
    return mappedUrl || originalUrl;
  };

  // 状态颜色
  const getStatusColor = (status) => {
    if (status >= 200 && status < 300) return '#52c41a';
    if (status >= 400 && status < 500) return '#faad14';
    if (status >= 500) return '#ff4d4f';
    return '#999';
  };

  // 生成HTML富文本片段（适配钉钉/禅道，使用内联样式）
  const timeStr = new Date().toLocaleString('zh-CN');
  let html = `
<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 14px; color: #333; line-height: 1.6;">
  <!-- 标题卡片 -->
  <div style="background-color: #ff4d4f; padding: 20px 24px; margin-bottom: 16px; border-radius: 8px; text-align: center;">
    <b style="color: #000000; font-size: 40px; letter-spacing: 2px;">Bug Report</b>
    <span style="color: #ffffff; font-size: 13px; margin-left: 50px; opacity: 0.9;">${timeStr}</span>
  </div>
  `;

  // BUG字段
  if (includeTitle && bugFields.title) {
    html += `
  <div style="background: #f5f5f5; border-left: 3px solid #ff9800; padding: 8px 12px; margin-bottom: 8px; border-radius: 0 4px 4px 0;">
    <div style="font-weight: 600; color: #333; margin-bottom: 4px; font-size: 13px;">[标题] BUG标题</div>
    <div style="font-size: 13px; color: #666; white-space: pre-wrap;">${escapeHtml(bugFields.title)}</div>
  </div>`;
  }
  if (includeSteps && bugFields.steps) {
    html += `
  <div style="background: #f5f5f5; border-left: 3px solid #ff9800; padding: 8px 12px; margin-bottom: 8px; border-radius: 0 4px 4px 0;">
    <div style="font-weight: 600; color: #333; margin-bottom: 4px; font-size: 13px;">[步骤] 复现步骤</div>
    <div style="font-size: 13px; color: #666; white-space: pre-wrap;">${escapeHtml(bugFields.steps)}</div>
  </div>`;
  }
  if (includeExpected && bugFields.expected) {
    html += `
  <div style="background: #f5f5f5; border-left: 3px solid #ff9800; padding: 8px 12px; margin-bottom: 8px; border-radius: 0 4px 4px 0;">
    <div style="font-weight: 600; color: #333; margin-bottom: 4px; font-size: 13px;">[预期] 预期结果</div>
    <div style="font-size: 13px; color: #666; white-space: pre-wrap;">${escapeHtml(bugFields.expected)}</div>
  </div>`;
  }
  if (includeActual && bugFields.actual) {
    html += `
  <div style="background: #f5f5f5; border-left: 3px solid #ff9800; padding: 8px 12px; margin-bottom: 8px; border-radius: 0 4px 4px 0;">
    <div style="font-weight: 600; color: #333; margin-bottom: 4px; font-size: 13px;">[实际] 实际结果</div>
    <div style="font-size: 13px; color: #666; white-space: pre-wrap;">${escapeHtml(bugFields.actual)}</div>
  </div>`;
  }

  // 环境信息
  if (includeEnv) {
    const env = await new Promise(resolve => {
      getEnvInfoAsync(resolve);
    });
    html += `
  <!-- 环境信息 -->
  <div style="margin-bottom: 12px;">
    <div style="font-weight: 600; color: #333; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #1890ff; padding-left: 8px;">[环境] 环境信息</div>
    <div style="font-size: 13px; color: #666; padding-left: 11px; line-height: 1.8;">
      <div>平台: ${escapeHtml(env.platform)}</div>
      <div>浏览器: ${escapeHtml(env.userAgent)}</div>
      <div>屏幕: ${escapeHtml(env.screen)}</div>
    </div>
  </div>`;
  }

  // 请求信息
  let remoteAddr = '未知';
  try {
    const urlObj = new URL(req.url);
    remoteAddr = urlObj.hostname;
  } catch (e) {
    remoteAddr = '未知';
  }

  html += `
  <!-- 请求信息 -->
  <div style="margin-bottom: 12px;">
    <div style="font-weight: 600; color: #333; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #1890ff; padding-left: 8px;">[请求] 请求信息</div>
    <div style="font-size: 13px; color: #666; padding-left: 11px; line-height: 1.8;">
      <div>请求网站: ${escapeHtml(req.url)}</div>
      <div>请求方法: <strong>${escapeHtml(req.method)}</strong></div>
      <div>状态编码: <span style="color: ${getStatusColor(req.status)}; font-weight: 500;">${req.status}</span></div>
      <div>远程地址: ${escapeHtml(remoteAddr)}</div>
      <div>耗时: ${formatTime(req.duration)} &nbsp;|&nbsp; 大小: ${formatSize(req.size)}</div>
    </div>
  </div>`;


  // 请求头（脱敏后）
  const filteredHeaders = filterHeaders(req.request.headers || []);
  if (filteredHeaders.length > 0) {
    let headersText = filteredHeaders.map(h =>
      `${escapeHtml(h.name)}: ${escapeHtml(maskSensitiveHeaderValue(h.name, h.value))}`
    ).join('\n');
    html += `
  <!-- 请求头 -->
  <div style="margin-bottom: 12px;">
    <div style="font-weight: 600; color: #333; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #1890ff; padding-left: 8px;">[请求头] Request Headers</div>
    <div style="background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 4px; padding: 8px 12px; font-family: Consolas, Monaco, monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; color: #24292e;">${escapeHtml(headersText)}</div>
  </div>`;
  }

  // 请求体
  if (req.request.postData && req.request.postData.text) {
    let bodyText = req.request.postData.text;
    try {
      const decodedText = decodeRequestBody(bodyText);
      const parsed = JSON.parse(decodedText);
      bodyText = JSON.stringify(filterSensitive(parsed), null, 2);
    } catch (e) {
      bodyText = decodeRequestBody(bodyText) || bodyText;
    }
    html += `
  <!-- 请求体 -->
  <div style="margin-bottom: 12px;">
    <div style="font-weight: 600; color: #333; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #1890ff; padding-left: 8px;">[请求体] Request Body</div>
    <div style="background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 4px; padding: 8px 12px; font-family: Consolas, Monaco, monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; color: #24292e;">${escapeHtml(bodyText)}</div>
  </div>`;
  }

  // 响应头
  const filteredResponseHeaders = filterResponseHeaders(req.response.headers || []);
  if (filteredResponseHeaders.length > 0) {
    let responseHeadersText = filteredResponseHeaders.map(h =>
      `${escapeHtml(h.name)}: ${escapeHtml(maskSensitiveHeaderValue(h.name, h.value))}`
    ).join('\n');
    html += `
  <!-- 响应头 -->
  <div style="margin-bottom: 12px;">
    <div style="font-weight: 600; color: #333; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #1890ff; padding-left: 8px;">[响应头] Response Headers</div>
    <div style="background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 4px; padding: 8px 12px; font-family: Consolas, Monaco, monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; color: #24292e;">${escapeHtml(responseHeadersText)}</div>
  </div>`;
  }

  // 响应体（根据勾选项决定是否显示）
  if (includeResponseBody && req.response.text) {
    const maxResponseLength = 50000;
    let responseText = req.response.text;
    try {
      const parsed = JSON.parse(responseText);
      responseText = JSON.stringify(parsed, null, 2);
    } catch (e) {
      // 保持原始文本
    }

    let truncated = false;
    if (responseText.length > maxResponseLength) {
      responseText = responseText.substring(0, maxResponseLength) + `\n\n... (内容过长已截断)`;
      truncated = true;
    }

    html += `
  <!-- 响应体 -->
  <div style="margin-bottom: 12px;">
    <div style="font-weight: 600; color: #333; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #1890ff; padding-left: 8px;">[响应体] Response Body ${truncated ? '(已截断)' : ''}</div>
    <div style="background: #f6f8fa; border: 1px solid #e1e4e8; border-radius: 4px; padding: 8px 12px; font-family: Consolas, Monaco, monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; color: #24292e; max-height: 400px; overflow-y: auto;">${escapeHtml(responseText)}</div>
  </div>`;
  }

  // 界面问题截图
  if (uiScreenshots.length > 0) {
    const maxScreenshots = 5;
    const limitedScreenshots = uiScreenshots.slice(0, maxScreenshots);

    html += `
  <!-- 界面截图 -->
  <div style="margin-bottom: 12px;">
    <div style="font-weight: 600; color: #333; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #1890ff; padding-left: 8px;">[截图] 界面问题截图${uiScreenshots.length > maxScreenshots ? ` (前${maxScreenshots}张)` : ''}</div>`;

    limitedScreenshots.forEach((item) => {
      html += `<div style="margin-bottom: 8px;">`;
      if (item.desc) {
        html += `<div style="color: #666; font-size: 12px; margin-bottom: 4px;">${escapeHtml(item.desc)}</div>`;
      }
      if (item.images && item.images.length > 0) {
        const limitedImages = item.images.slice(0, 3);
        limitedImages.forEach((img) => {
          const displayUrl = getImageDisplayUrl(img);
          html += `<img src="${displayUrl}" style="max-width: 280px; max-height: 180px; border-radius: 4px; border: 1px solid #e1e4e8; margin-right: 6px; margin-bottom: 6px;">`;
        });
        if (item.images.length > 3) {
          html += `<div style="color: #999; font-size: 11px;">...还有 ${item.images.length - 3} 张图片</div>`;
        }
      }
      html += `</div>`;
    });

    html += `  </div>`;
  }

  // 控制台错误
  if (consoleErrors.length > 0) {
    html += `
  <!-- 控制台错误 -->
  <div style="margin-bottom: 12px;">
    <div style="font-weight: 600; color: #333; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #1890ff; padding-left: 8px;">[错误] 控制台错误</div>`;

    consoleErrors.forEach(err => {
      html += `<div style="background: #fff5f5; border-left: 3px solid #ff4d4f; padding: 8px 12px; margin-bottom: 6px; border-radius: 0 4px 4px 0;">
        <div style="color: #ff4d4f; font-weight: 600; font-size: 12px; margin-bottom: 4px;">${escapeHtml(err.type)}</div>
        <div style="color: #666; font-family: Consolas, monospace; font-size: 12px; white-space: pre-wrap;">${escapeHtml(err.message)}</div>
        ${err.stack ? `<div style="color: #999; font-family: Consolas, monospace; font-size: 11px; margin-top: 4px; white-space: pre-wrap;">${escapeHtml(err.stack).substring(0, 300)}...</div>` : ''}`;
      // 错误关联的图片
      if (err.images && err.images.length > 0) {
        html += `<div style="margin-top: 6px;">`;
        err.images.forEach((img) => {
          const displayUrl = getImageDisplayUrl(img);
          html += `<img src="${displayUrl}" style="max-width: 180px; max-height: 120px; border-radius: 4px; border: 1px solid #e1e4e8; margin-right: 6px;">`;
        });
        html += `</div>`;
      }
      html += `</div>`;
    });

    html += `  </div>`;
  }

  html += `
</div>`;

  // 将 emoji 替换为纯文字，解决禅道等平台显示问题
  const emojiMap = {
    '🐛': '[Bug]',
    '📝': '[标题]',
    '📋': '[步骤]',
    '✅': '[预期]',
    '❌': '[实际]',
    '🖥️': '[环境]',
    '📡': '[请求]',
    '📤': '[请求头]',
    '📦': '[请求体]',
    '📥': '[响应头]',
    '📬': '[响应体]',
    '📸': '[截图]'
  };

  for (const [emoji, text] of Object.entries(emojiMap)) {
    html = html.replaceAll(emoji, text);
  }

  // 复制富文本到剪贴板（优先使用现代 Clipboard API）
  try {
    // 提取纯文本内容（去除HTML标签）作为备用
    const plainText = html
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .substring(0, 500000); // 限制纯文本长度

    // 尝试使用现代 Clipboard API
    if (navigator.clipboard && navigator.clipboard.write) {
      const clipboardItem = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plainText], { type: 'text/plain' })
      });
      await navigator.clipboard.write([clipboardItem]);
      showToast('已复制富文本报告');
      return;
    }

    // 降级方案1：使用选中div方法（适用于内容较小的情况）
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = html;
    tempDiv.style.position = 'fixed';
    tempDiv.style.left = '-9999px';
    document.body.appendChild(tempDiv);

    const range = document.createRange();
    range.selectNodeContents(tempDiv);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    const success = document.execCommand('copy');

    selection.removeAllRanges();
    document.body.removeChild(tempDiv);

    if (success) {
      showToast('已复制富文本报告');
    } else {
      throw new Error('execCommand failed');
    }
  } catch (err) {
    console.error('[copyRichText] 复制失败:', err);
    // 降级方案2：复制纯文本HTML源码
    copyToClipboard(html);
  }
}

// 复制到剪贴板
async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('已复制');
    return true;
  } catch (err) {
    // 降级方案
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      const success = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (success) {
        showToast('已复制');
        return true;
      }
    } catch (e) {
      document.body.removeChild(textarea);
    }
    showToast('复制失败', true);
    return false;
  }
}

// 显示提示
function showToast(message, isError = false) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.className = 'toast' + (isError ? ' error' : '');
  toast.textContent = message;
  document.body.appendChild(toast);
  // 错误提示显示更长时间
  const duration = isError ? 4000 : 2000;
  setTimeout(() => toast.remove(), duration);
}

// 事件绑定
const debouncedSearch = debounce((value) => {
  searchKeyword = value;
  applyFilters();
}, 300);

document.getElementById('searchInput').addEventListener('input', (e) => {
  debouncedSearch(e.target.value);
});
document.getElementById('methodFilter').addEventListener('change', (e) => {
  methodFilter = e.target.value;
  applyFilters();
});
document.getElementById('statusFilter').addEventListener('change', (e) => {
  statusFilter = e.target.value;
  applyFilters();
});
document.getElementById('typeFilter').addEventListener('change', (e) => {
  typeFilter = e.target.value;
  applyFilters();
});

// 选项变化时重新渲染详情
document.getElementById('includeEnvInfo').addEventListener('change', () => {
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
});
document.getElementById('includeResponseBody').addEventListener('change', () => {
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
});
document.getElementById('noTruncate').addEventListener('change', () => {
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
});

// BUG字段复选框变化时重新渲染详情
document.getElementById('includeBugTitle').addEventListener('change', () => {
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
});
document.getElementById('includeBugSteps').addEventListener('change', () => {
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
});
document.getElementById('includeBugExpected').addEventListener('change', () => {
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
});
document.getElementById('includeBugActual').addEventListener('change', () => {
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
});
document.getElementById('includeScreenshot').addEventListener('change', () => {
  if (selectedRequest) {
    showRequestDetail(selectedRequest);
  }
});

// 自动刷新定时器
let autoRefreshInterval = null;
let lastHarLength = 0;
let lastRequestTimestamp = 0; // 追踪最后一个请求的时间戳

// 初始化：加载请求列表
loadRequests();

// 预加载用户信息
getCurrentUser(() => {
  // 用户信息已缓存
});

// 监听HAR数据变化，检测网络面板是否被清除
function checkHarCleared(log) {
  if (!log || !log.entries || log.entries.length === 0) {
    if (lastHarLength > 0 || allRequests.length > 0) {
      // 网络面板被清除了，同步清除request inspector
      allRequests = [];
      filteredRequests = [];
      selectedRequest = null;
      renderRequestList();
      showEmptyDetail();
      // 清空响应体缓存
      responseBodyCache.clear();
    }
    lastHarLength = 0;
  } else {
    lastHarLength = log.entries.length;
  }
}

// 智能刷新：辅助加载初始数据
function smartRefresh() {
  chrome.devtools.network.getHAR((log) => {
    if (!log || !log.entries) {
      // HAR 为空，如果是初始状态，显示等待
      if (allRequests.length === 0) {
        showNoRequests(true);
      }
      return;
    }

    const currentLength = log.entries.length;

    // 检查 HAR 是否被清除
    checkHarCleared(log);

    // 只在初始加载时从 HAR 读取数据
    // 之后依靠 onRequestFinished 实时更新
    if (allRequests.length === 0 && currentLength > 0) {
      loadRequests();

      // 有数据后，降低刷新频率
      if (autoRefreshInterval && fastRefreshMode) {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = setInterval(smartRefresh, 2000);
        fastRefreshMode = false;
      }
    }
  });
}

// 初始快速刷新模式（等待网络面板数据激活）
let fastRefreshMode = true;
// 每 500ms 检查一次（有实时监听，不需要太快）
autoRefreshInterval = setInterval(smartRefresh, 500);

// 清理定时器和缓存函数
function cleanup() {
  // 清除定时器
  if (autoRefreshInterval) {
    clearInterval(autoRefreshInterval);
    autoRefreshInterval = null;
  }

  // 清理缓存，释放内存
  responseBodyCache.clear();
  cleanStringCache.clear();

  // 清空会话数据
  bugFields = { title: '', steps: '', expected: '', actual: '' };
  uiScreenshots = [];
  consoleErrors = [];
}

// 监听页面可见性变化，面板隐藏时暂停定时器
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // 面板隐藏时，清除定时器
    if (autoRefreshInterval) {
      clearInterval(autoRefreshInterval);
      autoRefreshInterval = null;
    }
  } else {
    // 面板显示时，重启定时器并立即刷新一次
    if (!autoRefreshInterval) {
      loadRequests(); // 立即刷新
      // 根据是否有数据决定刷新间隔
      fastRefreshMode = allRequests.length === 0;
      const interval = fastRefreshMode ? 100 : 500;
      autoRefreshInterval = setInterval(smartRefresh, interval);
    }
  }
});

// 页面卸载时清理
window.addEventListener('unload', cleanup);

// 激活网络面板按钮
document.getElementById('activateNetworkBtn').addEventListener('click', () => {
  // 通过切换到网络面板来激活 HAR 数据收集
  // 使用 setTimeout 让用户看到效果
  showToast('正在激活网络面板...');

  // 方法1：尝试通过 API 唤醒（可能不总是有效）
  chrome.devtools.network.getHAR(() => {
    // 唤醒后再刷新一次
    setTimeout(() => {
      loadRequests();
      showToast('已激活，如果仍无数据请手动点击"网络"面板');
    }, 500);
  });
});

// ============ 控制台错误收集功能 ============

// 渲染控制台错误列表
function renderConsoleErrors() {
  const listEl = document.getElementById('consoleErrorsList');
  const countEl = document.getElementById('errorCount');

  if (!listEl) return; // 详情面板还没加载

  const totalCount = consoleErrors.length;
  countEl.textContent = `${totalCount} 条`;

  if (totalCount === 0) {
    listEl.innerHTML = '<div class="no-errors">暂无错误，点击"添加"或直接粘贴图片</div>';
    return;
  }

  listEl.innerHTML = consoleErrors.map((err, index) => `
    <div class="console-error-item" data-error-index="${index}">
      <div class="error-header">
        <span class="error-type">${escapeHtml(err.type)}</span>
        <span class="error-time">${escapeHtml(err.time || '')}</span>
        <span class="error-delete" data-action="deleteError" title="删除">×</span>
      </div>
      <div class="error-message">${escapeHtml(err.message)}</div>
      ${err.images && err.images.length > 0 ? `
        <div class="error-images">
          ${err.images.map((img, i) => `
            <div class="error-image-wrapper">
              <img src="${img}" data-error-index="${index}" data-image-index="${i}" title="点击放大查看">
              <button class="img-delete-btn" data-action="deleteErrorImage" data-error-index="${index}" data-image-index="${i}" title="删除图片">×</button>
            </div>
          `).join('')}
        </div>
      ` : ''}
    </div>
  `).join('');
}

// 删除错误
function deleteError(index) {
  consoleErrors.splice(index, 1);
  renderConsoleErrors();
}

// 删除错误中的图片
function deleteErrorImage(errorIndex, imageIndex) {
  if (consoleErrors[errorIndex].images) {
    consoleErrors[errorIndex].images.splice(imageIndex, 1);
    if (consoleErrors[errorIndex].images.length === 0) {
      delete consoleErrors[errorIndex].images;
    }
    renderConsoleErrors();
  }
}

// 清空错误
function clearConsoleErrors() {
  consoleErrors = [];
  renderConsoleErrors();
  showToast('已清空');
}

// 临时存储正在添加的错误的图片
let tempErrorImages = [];

// 打开添加错误弹窗
window.openErrorModal = function() {
  const modal = document.getElementById('addErrorModal');
  modal.style.display = 'flex';
  document.getElementById('manualErrorMessage').focus();
  tempErrorImages = [];
  document.getElementById('errorImagePreview').innerHTML = '';
  document.getElementById('imageCount').textContent = '';
  // 注意：不需要单独绑定 paste 事件，全局监听器已处理弹窗内的粘贴
};

// 关闭弹窗
function closeErrorModal() {
  document.getElementById('addErrorModal').style.display = 'none';
  document.getElementById('manualErrorMessage').value = '';
  tempErrorImages = [];
  document.getElementById('errorImagePreview').innerHTML = '';
  document.getElementById('imageCount').textContent = '';
}

// 绑定事件（添加错误按钮已移除）

document.getElementById('closeModal').addEventListener('click', closeErrorModal);

document.getElementById('cancelError').addEventListener('click', closeErrorModal);

document.getElementById('addErrorImage').addEventListener('click', () => {
  document.getElementById('errorImageInput').click();
});

document.getElementById('errorImageInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  // 文件大小限制（10MB）
  const MAX_FILE_SIZE = 10 * 1024 * 1024;
  if (file.size > MAX_FILE_SIZE) {
    showToast('图片文件过大，请选择小于 10MB 的图片', true);
    e.target.value = ''; // 清空选择
    return;
  }

  // 文件类型检查
  if (!file.type.startsWith('image/')) {
    showToast('请选择图片文件', true);
    e.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = (event) => {
    // 压缩图片
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const maxSize = 1200;
      let width = img.width;
      let height = img.height;

      if (width > maxSize || height > maxSize) {
        if (width > height) {
          height = (height / width) * maxSize;
          width = maxSize;
        } else {
          width = (width / height) * maxSize;
          height = maxSize;
        }
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);

      const base64 = canvas.toDataURL('image/jpeg', 0.7);
      tempErrorImages.push(base64);

      // 更新预览
      const preview = document.getElementById('errorImagePreview');
      preview.innerHTML = tempErrorImages.map((img, i) => `
        <div class="error-image-wrapper">
          <img src="${img}">
          <button class="img-delete-btn" data-action="removeTempErrorImage" data-index="${i}" title="移除">×</button>
        </div>
      `).join('');
      document.getElementById('imageCount').textContent = `(${tempErrorImages.length} 张)`;
    };
    img.src = event.target.result;
  };
  reader.readAsDataURL(file);
  e.target.value = '';
});

document.getElementById('submitError').addEventListener('click', () => {
  const input = document.getElementById('manualErrorMessage');
  const message = input.value.trim();
  if (message || tempErrorImages.length > 0) {
    const now = new Date();
    const error = {
      type: '手动添加',
      message: message || '（仅图片）',
      time: now.toTimeString().split(' ')[0]
    };
    if (tempErrorImages.length > 0) {
      error.images = [...tempErrorImages];
    }
    consoleErrors.push(error);
    renderConsoleErrors();
    input.value = '';
    tempErrorImages = [];
    document.getElementById('errorImagePreview').innerHTML = '';
    document.getElementById('imageCount').textContent = '';
    document.getElementById('addErrorModal').style.display = 'none';
    showToast('已添加错误');
  }
});

// 支持回车提交
document.getElementById('manualErrorMessage').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    document.getElementById('submitError').click();
  }
});


// ============ 图片放大查看器 ============

const imageViewr = {
  images: [],           // 当前查看的图片列表
  currentIndex: 0,      // 当前图片索引
  scale: 1,            // 缩放比例
  rotation: 0,         // 旋转角度
  isDragging: false,   // 是否正在拖拽
  startX: 0,           // 拖拽起始X
  startY: 0,           // 拖拽起始Y
  translateX: 0,       // X轴偏移
  translateY: 0,       // Y轴偏移

  // 打开查看器
  open(images, startIndex = 0) {
    this.images = images;
    this.currentIndex = Math.max(0, Math.min(startIndex, images.length - 1));
    this.resetView();
    this.show();
    this.updateImage();
    this.bindEvents();
  },

  // 关闭查看器
  close() {
    document.getElementById('imageViewer').classList.remove('active');
    document.getElementById('imageViewer').style.display = 'none';
    this.unbindEvents();
    // 清空图片src，释放内存
    document.getElementById('imageViewerImg').src = '';
  },

  // 显示查看器
  show() {
    const viewer = document.getElementById('imageViewer');
    viewer.style.display = 'block';
    // 强制重绘以触发动画
    viewer.offsetHeight;
    viewer.classList.add('active');
  },

  // 重置视图状态
  resetView() {
    this.scale = 1;
    this.rotation = 0;
    this.translateX = 0;
    this.translateY = 0;
    this.updateTransform();
  },

  // 更新当前显示的图片
  updateImage() {
    const img = document.getElementById('imageViewerImg');
    img.src = this.images[this.currentIndex];

    // 更新计数器
    const counter = document.getElementById('imageViewerCounter');
    if (this.images.length > 1) {
      counter.textContent = `${this.currentIndex + 1} / ${this.images.length}`;
    } else {
      counter.textContent = '';
    }

    // 更新上一张/下一张按钮状态
    document.getElementById('imageViewerPrev').classList.toggle('hidden', this.currentIndex === 0);
    document.getElementById('imageViewerNext').classList.toggle('hidden', this.currentIndex === this.images.length - 1);

    // 更新缩放显示
    this.updateZoomDisplay();
  },

  // 上一张
  prev() {
    if (this.currentIndex > 0) {
      this.currentIndex--;
      this.resetView();
      this.updateImage();
    }
  },

  // 下一张
  next() {
    if (this.currentIndex < this.images.length - 1) {
      this.currentIndex++;
      this.resetView();
      this.updateImage();
    }
  },

  // 放大
  zoomIn() {
    this.scale = Math.min(this.scale + 0.25, 5);
    this.updateTransform();
  },

  // 缩小
  zoomOut() {
    this.scale = Math.max(this.scale - 0.25, 0.25);
    this.updateTransform();
  },

  // 重置缩放和旋转
  reset() {
    this.resetView();
    this.updateZoomDisplay();
  },

  // 旋转
  rotate() {
    this.rotation = (this.rotation + 90) % 360;
    this.updateTransform();
  },

  // 更新图片变换
  updateTransform() {
    const img = document.getElementById('imageViewerImg');
    img.style.transform = `translate(${this.translateX}px, ${this.translateY}px) scale(${this.scale}) rotate(${this.rotation}deg)`;
    this.updateZoomDisplay();
  },

  // 更新缩放显示
  updateZoomDisplay() {
    document.getElementById('zoomLevel').textContent = Math.round(this.scale * 100) + '%';
  },

  // 绑定事件
  bindEvents() {
    this.overlayHandler = (e) => {
      if (e.target.id === 'imageViewerOverlay') {
        this.close();
      }
    };

    this.closeHandler = () => this.close();
    this.prevHandler = () => this.prev();
    this.nextHandler = () => this.next();
    this.zoomInHandler = () => this.zoomIn();
    this.zoomOutHandler = () => this.zoomOut();
    this.resetHandler = () => this.reset();
    this.rotateHandler = () => this.rotate();

    // 鼠标滚轮缩放
    this.wheelHandler = (e) => {
      e.preventDefault();
      if (e.deltaY < 0) {
        this.zoomIn();
      } else {
        this.zoomOut();
      }
    };

    // 键盘事件
    this.keyHandler = (e) => {
      switch (e.key) {
        case 'Escape':
          this.close();
          break;
        case 'ArrowLeft':
          this.prev();
          break;
        case 'ArrowRight':
          this.next();
          break;
        case '+':
        case '=':
          this.zoomIn();
          break;
        case '-':
        case '_':
          this.zoomOut();
          break;
        case 'r':
        case 'R':
          this.rotate();
          break;
        case '0':
          this.reset();
          break;
      }
    };

    // 拖拽相关
    this.dragStartHandler = (e) => {
      if (e.button !== 0) return; // 只响应左键
      this.isDragging = true;
      this.startX = e.clientX - this.translateX;
      this.startY = e.clientY - this.translateY;
      document.getElementById('imageViewerImg').style.cursor = 'grabbing';
    };

    this.dragMoveHandler = (e) => {
      if (!this.isDragging) return;
      e.preventDefault();
      this.translateX = e.clientX - this.startX;
      this.translateY = e.clientY - this.startY;
      this.updateTransform();
    };

    this.dragEndHandler = () => {
      this.isDragging = false;
      document.getElementById('imageViewerImg').style.cursor = 'grab';
    };

    // 绑定所有事件
    document.getElementById('imageViewerOverlay').addEventListener('click', this.overlayHandler);
    document.getElementById('imageViewerClose').addEventListener('click', this.closeHandler);
    document.getElementById('imageViewerPrev').addEventListener('click', this.prevHandler);
    document.getElementById('imageViewerNext').addEventListener('click', this.nextHandler);
    document.getElementById('imgZoomIn').addEventListener('click', this.zoomInHandler);
    document.getElementById('imgZoomOut').addEventListener('click', this.zoomOutHandler);
    document.getElementById('imgReset').addEventListener('click', this.resetHandler);
    document.getElementById('imgRotate').addEventListener('click', this.rotateHandler);

    const imgEl = document.getElementById('imageViewerImg');
    imgEl.addEventListener('wheel', this.wheelHandler, { passive: false });
    imgEl.addEventListener('mousedown', this.dragStartHandler);
    document.addEventListener('mousemove', this.dragMoveHandler);
    document.addEventListener('mouseup', this.dragEndHandler);

    document.addEventListener('keydown', this.keyHandler);
  },

  // 解绑事件
  unbindEvents() {
    const imgEl = document.getElementById('imageViewerImg');
    if (!imgEl) return; // 元素不存在时跳过

    document.getElementById('imageViewerOverlay')?.removeEventListener('click', this.overlayHandler);
    document.getElementById('imageViewerClose')?.removeEventListener('click', this.closeHandler);
    document.getElementById('imageViewerPrev')?.removeEventListener('click', this.prevHandler);
    document.getElementById('imageViewerNext')?.removeEventListener('click', this.nextHandler);
    document.getElementById('imgZoomIn')?.removeEventListener('click', this.zoomInHandler);
    document.getElementById('imgZoomOut')?.removeEventListener('click', this.zoomOutHandler);
    document.getElementById('imgReset')?.removeEventListener('click', this.resetHandler);
    document.getElementById('imgRotate')?.removeEventListener('click', this.rotateHandler);

    imgEl.removeEventListener('wheel', this.wheelHandler);
    imgEl.removeEventListener('mousedown', this.dragStartHandler);
    document.removeEventListener('mousemove', this.dragMoveHandler);
    document.removeEventListener('mouseup', this.dragEndHandler);
    document.removeEventListener('keydown', this.keyHandler);
  }
};

// 为控制台错误列表中的图片添加点击放大功能（使用事件委托）
document.addEventListener('click', (e) => {
  // 如果点击的是删除按钮或弹窗内的删除按钮，不打开查看器
  if (e.target.matches('.img-delete-btn') || e.target.closest('.img-delete-btn')) {
    return;
  }

  // 检查点击的是否是错误列表中的图片
  if (e.target.matches('.error-images img') || e.target.matches('.form-preview img')) {
    e.preventDefault();

    // 收集所有图片（根据点击位置决定收集范围）
    let allImages = [];

    if (e.target.matches('.error-images img')) {
      // 收集当前错误项的所有图片
      const errorItem = e.target.closest('.console-error-item');
      if (errorItem) {
        const images = errorItem.querySelectorAll('.error-images img');
        allImages = Array.from(images).map(img => img.src);
      }
    } else {
      // 弹窗中的预览图片
      const images = document.querySelectorAll('.form-preview img');
      allImages = Array.from(images).map(img => img.src);
    }

    if (allImages.length > 0) {
      const clickedSrc = e.target.src;
      const startIndex = allImages.indexOf(clickedSrc);
      imageViewr.open(allImages, startIndex);
    }
  }
});

// 阻止图片的默认拖拽行为（防止浏览器直接打开图片）
document.addEventListener('dragstart', (e) => {
  if (e.target.matches('.error-images img, .form-preview img, .screenshot-images img, .img-delete-btn')) {
    e.preventDefault();
  }
});


// ============ 界面问题截图功能 ============

// 临时存储正在添加的截图的图片
let tempScreenshotImages = [];

// 压缩图片
function compressImage(dataUrl, maxSize = 1200, quality = 0.7) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let width = img.width;
      let height = img.height;

      if (width > maxSize || height > maxSize) {
        if (width > height) {
          height = (height / width) * maxSize;
          width = maxSize;
        } else {
          width = (width / height) * maxSize;
          height = maxSize;
        }
      }

      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);

      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.src = dataUrl;
  });
}

// 渲染界面截图列表
function renderScreenshotList() {
  const listEl = document.getElementById('screenshotList');
  const countEl = document.getElementById('screenshotCount');

  if (!listEl) return;

  const totalCount = uiScreenshots.length;
  countEl.textContent = `${totalCount} 张`;

  if (totalCount === 0) {
    listEl.innerHTML = '<div class="no-screenshots">暂无截图，点击"添加"上传或直接粘贴图片</div>';
    return;
  }

  listEl.innerHTML = uiScreenshots.map((item, index) => `
    <div class="screenshot-item" data-screenshot-index="${index}">
      <div class="screenshot-header">
        <span class="screenshot-time">${escapeHtml(item.time || '')}</span>
        <span class="screenshot-delete" data-action="deleteScreenshot" data-screenshot-index="${index}" title="删除">×</span>
      </div>
      ${item.desc ? `<div class="screenshot-desc">${escapeHtml(item.desc)}</div>` : ''}
      <div class="screenshot-images">
        ${item.images.map((img, i) => `
          <div class="screenshot-image-wrapper">
            <img src="${img}" data-screenshot-index="${index}" data-image-index="${i}" title="点击放大查看">
            <button class="img-delete-btn" data-action="deleteScreenshotImage" data-screenshot-index="${index}" data-image-index="${i}" title="删除图片">×</button>
          </div>
        `).join('')}
      </div>
    </div>
  `).join('');
}

// 删除截图
function deleteScreenshot(index) {
  uiScreenshots.splice(index, 1);
  renderScreenshotList();
  showToast('已删除截图');
}

// 删除截图中的图片
function deleteScreenshotImage(screenshotIndex, imageIndex) {
  if (uiScreenshots[screenshotIndex].images) {
    uiScreenshots[screenshotIndex].images.splice(imageIndex, 1);
    if (uiScreenshots[screenshotIndex].images.length === 0) {
      uiScreenshots.splice(screenshotIndex, 1);
    }
    renderScreenshotList();
  }
}

// 打开添加截图弹窗
window.openScreenshotModal = function() {
  const modal = document.getElementById('addScreenshotModal');
  modal.style.display = 'flex';
  document.getElementById('screenshotDesc').focus();
  tempScreenshotImages = [];
  document.getElementById('screenshotPreview').innerHTML = '';
  document.getElementById('screenshotCount').textContent = '';
};

// 关闭截图弹窗
function closeScreenshotModal() {
  document.getElementById('addScreenshotModal').style.display = 'none';
  document.getElementById('screenshotDesc').value = '';
  tempScreenshotImages = [];
  document.getElementById('screenshotPreview').innerHTML = '';
  document.getElementById('screenshotCount').textContent = '';
}

// 处理截图区域粘贴图片
function handlePasteScreenshot(e) {
  const items = e.clipboardData.items;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type.indexOf('image') !== -1) {
      e.preventDefault();
      const file = item.getAsFile();
      const reader = new FileReader();
      reader.onload = (event) => {
        compressImage(event.target.result).then(base64 => {
          const modal = document.getElementById('addScreenshotModal');
          if (modal && modal.style.display !== 'none') {
            // 弹窗打开状态，添加到预览
            tempScreenshotImages.push(base64);
            const preview = document.getElementById('screenshotPreview');
            preview.innerHTML = tempScreenshotImages.map((img, i) => `
              <div class="screenshot-image-wrapper">
                <img src="${img}">
                <button class="img-delete-btn" data-action="removeTempScreenshotImage" data-index="${i}" title="移除">×</button>
              </div>
            `).join('');
            document.getElementById('screenshotCount').textContent = `(${tempScreenshotImages.length} 张)`;
          } else {
            // 直接粘贴到截图区域
            const now = new Date();
            const screenshot = {
              desc: '（粘贴的截图）',
              time: now.toTimeString().split(' ')[0],
              images: [base64]
            };
            uiScreenshots.push(screenshot);
            renderScreenshotList();
            showToast('已添加截图');
          }
        });
      };
      reader.readAsDataURL(file);
      break;
    }
  }
}

document.getElementById('closeScreenshotModal').addEventListener('click', closeScreenshotModal);

document.getElementById('cancelScreenshot').addEventListener('click', closeScreenshotModal);

document.getElementById('uploadScreenshotBtn').addEventListener('click', () => {
  document.getElementById('screenshotInput').click();
});

document.getElementById('screenshotInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    compressImage(event.target.result).then(base64 => {
      tempScreenshotImages.push(base64);
      const preview = document.getElementById('screenshotPreview');
      preview.innerHTML = tempScreenshotImages.map((img, i) => `
        <div class="screenshot-image-wrapper">
          <img src="${img}">
          <button class="img-delete-btn" data-action="removeTempScreenshotImage" data-index="${i}" title="移除">×</button>
        </div>
      `).join('');
      document.getElementById('screenshotCount').textContent = `(${tempScreenshotImages.length} 张)`;
    });
  };
  reader.readAsDataURL(file);
  e.target.value = '';
});

document.getElementById('pasteScreenshotBtn').addEventListener('click', () => {
  showToast('请使用 Ctrl+V 粘贴图片');
  document.getElementById('screenshotDesc').focus();
});

document.getElementById('submitScreenshot').addEventListener('click', () => {
  const descInput = document.getElementById('screenshotDesc');
  const desc = descInput.value.trim();

  if (tempScreenshotImages.length > 0) {
    const now = new Date();
    const screenshot = {
      desc: desc || '（界面截图）',
      time: now.toTimeString().split(' ')[0],
      images: [...tempScreenshotImages]
    };
    uiScreenshots.push(screenshot);
    renderScreenshotList();
    descInput.value = '';
    tempScreenshotImages = [];
    document.getElementById('screenshotPreview').innerHTML = '';
    document.getElementById('screenshotCount').textContent = '';
    document.getElementById('addScreenshotModal').style.display = 'none';
    showToast('已添加截图');
  } else {
    showToast('请先添加或粘贴图片', true);
  }
});

// 支持回车提交（在描述框中）
document.getElementById('screenshotDesc').addEventListener('keypress', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    document.getElementById('submitScreenshot').click();
  }
});

// 为界面截图列表中的图片添加点击放大功能
document.addEventListener('click', (e) => {
  // 如果点击的是删除按钮或弹窗内的删除按钮，不打开查看器
  if (e.target.matches('.img-delete-btn') || e.target.closest('.img-delete-btn')) {
    return;
  }

  if (e.target.matches('.screenshot-images img')) {
    e.preventDefault();

    // 收集当前截图项的所有图片
    const screenshotItem = e.target.closest('.screenshot-item');
    if (screenshotItem) {
      const images = screenshotItem.querySelectorAll('.screenshot-images img');
      const allImages = Array.from(images).map(img => img.src);

      if (allImages.length > 0) {
        const clickedSrc = e.target.src;
        const startIndex = allImages.indexOf(clickedSrc);
        imageViewr.open(allImages, startIndex);
      }
    }
  }
});

// ==================== 使用说明弹窗 ====================
// 延迟初始化，确保 DOM 已加载
function initHelpModal() {
  const helpModal = document.getElementById('helpModal');
  const helpBtn = document.getElementById('helpBtn');
  const closeHelpModal = document.getElementById('closeHelpModal');
  const closeHelpBtn = document.getElementById('closeHelpBtn');

  if (!helpModal || !helpBtn || !closeHelpModal || !closeHelpBtn) {
    return; // DOM 未就绪，稍后重试
  }

  function openHelpModal() {
    helpModal.style.display = 'flex';
  }

  function closeHelpModalHandler() {
    helpModal.style.display = 'none';
  }

  helpBtn.addEventListener('click', openHelpModal);
  closeHelpModal.addEventListener('click', closeHelpModalHandler);
  closeHelpBtn.addEventListener('click', closeHelpModalHandler);

  // 点击弹窗外部关闭
  helpModal.addEventListener('click', (e) => {
    if (e.target === helpModal) {
      closeHelpModalHandler();
    }
  });

  // 标记已初始化
  initHelpModal = () => {};
}

// ==================== HTTP状态码说明弹窗 ====================
function initStatusCodeModal() {
  const statusModal = document.getElementById('statusCodeModal');
  const statusBtn = document.getElementById('statusCodeBtn');
  const closeStatusModal = document.getElementById('closeStatusModal');
  const closeStatusBtn = document.getElementById('closeStatusBtn');

  if (!statusModal || !statusBtn || !closeStatusModal || !closeStatusBtn) {
    return; // DOM 未就绪，稍后重试
  }

  function openStatusModal() {
    statusModal.style.display = 'flex';
  }

  function closeStatusModalHandler() {
    statusModal.style.display = 'none';
  }

  statusBtn.addEventListener('click', openStatusModal);
  closeStatusModal.addEventListener('click', closeStatusModalHandler);
  closeStatusBtn.addEventListener('click', closeStatusModalHandler);

  // 点击弹窗外部关闭
  statusModal.addEventListener('click', (e) => {
    if (e.target === statusModal) {
      closeStatusModalHandler();
    }
  });

  // 标记已初始化
  initStatusCodeModal = () => {};
}

// 尝试立即初始化
initHelpModal();
initStatusCodeModal();

// 如果 DOM 还没就绪，等待 DOMContentLoaded
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    initHelpModal();
    initStatusCodeModal();
  });
}

// 暴露函数给 devtools.js 调用
window.loadRequests = loadRequests;
window.cleanup = cleanup;

