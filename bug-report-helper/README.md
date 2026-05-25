# 🐛 Bug Report Helper - 测试提效工具

一款专为测试人员设计的浏览器扩展，一键捕获网络请求并生成格式化的Bug报告发送给开发。

## 🌐 浏览器支持

| 浏览器 | 支持状态 | 最低版本 |
|--------|----------|----------|
| Chrome | ✅ 完全支持 | 88+ |
| Edge (Chromium) | ✅ 完全支持 | 最新版 |
| Opera | ✅ 完全支持 | 最新版 |
| Brave | ✅ 完全支持 | 最新版 |
| Vivaldi | ✅ 完全支持 | 最新版 |
| Firefox | ❌ 不支持 | - |
| Safari | ❌ 不支持 | - |

> **注意**：本扩展仅支持 Chromium 系浏览器。Firefox 因 DevTools API 架构不同无法支持，Safari 仍使用 Manifest V2 暂不支持。

## ✨ 功能特性

- 📋 **一键复制** - 选中网络请求后，一键复制所有调试信息
- 📝 **Markdown/富文本** - 支持生成Markdown和HTML富文本两种格式
- 🔒 **敏感信息过滤** - 自动隐藏password、token等敏感字段
- 📸 **界面截图** - 手动上传或粘贴截图，支持图片压缩
- ❌ **控制台错误** - 手动添加控制台错误信息并关联截图
- 📊 **环境信息** - 自动收集浏览器、系统、屏幕等信息
- ✏️ **编辑模式** - 支持在线编辑报告内容
- 🎨 **可视化面板** - 在DevTools中集成专用操作面板

## 📦 安装方法

### 开发者模式安装

#### Chrome / Edge / Brave / Vivaldi
1. 下载或克隆本项目到本地
2. 打开浏览器，进入扩展管理页面：
   - Chrome/Brave/Vivaldi: `chrome://extensions/`
   - Edge: `edge://extensions/`
3. 开启右上角的"开发者模式"
4. 点击"加载已解压的扩展程序"
5. 选择项目文件夹 `bug-report-helper`
6. 安装完成！

#### Opera
1. 下载或克隆本项目到本地
2. 打开 `opera://extensions/`
3. 开启"开发者模式"
4. 点击"加载已解压的扩展程序"
5. 选择项目文件夹 `bug-report-helper`
6. 安装完成！

### 安装后图标生成（可选）

由于当前只包含SVG占位图标，建议使用在线工具生成PNG图标：

- 访问 https://www.favicon-generator.org/
- 上传 `icons/icon.svg`
- 生成16、48、128尺寸的PNG图标
- 替换 `icons/` 文件夹中的图标文件

## 🚀 使用方法

### 基本使用流程

1. **打开开发者工具**
   - 按 `F12` 或右键选择"检查"

2. **切换到 Bug Report 面板**
   - 在开发者工具顶部找到 "Bug Report" 标签页

3. **选中网络请求**
   - 在左侧请求列表中点击要复制的请求

4. **填写BUG信息（可选）**
   - 勾选顶部的BUG字段选项（标题、复现步骤、预期结果、实际结果）
   - 点击编辑按钮在线编辑内容

5. **添加截图/错误（可选）**
   - 点击右下角📷按钮快速截图
   - 在"控制台错误"区域添加错误信息和截图

6. **导出报告**
   - 点击底部"复制Markdown"或"复制富文本"按钮

### 功能选项说明

| 选项 | 说明 |
|------|------|
| 环境信息 | 包含平台、浏览器、屏幕尺寸等信息 |
| 完整内容 | 不截断响应体内容 |
| 标题/步骤/预期/实际 | 包含BUG描述字段 |
| 界面截图 | 包含界面问题截图 |

## 📋 输出示例

生成的Markdown格式如下：

```markdown
## Bug Report

生成时间: 2026/05/22 10:30:25

### BUG标题

登录后无法加载用户数据

### 复现步骤

1. 打开登录页面
2. 输入用户名和密码
3. 点击登录按钮

### 预期结果

登录成功后显示用户数据

### 实际结果

页面显示加载失败提示

### 环境信息

- 平台: Win32
- 浏览器: Chrome/126.0.0.0
- 屏幕: 1920x1080

### 请求信息

- 请求网站: https://api.example.com/v1/user/info
- 请求方法: GET
- 状态编码: 500
- 耗时: 234ms
- 大小: 1.2 KB

### 响应体

```json
{
  "code": -1,
  "message": "Database connection failed"
}
```
```

## 🛠️ 技术栈

- Chrome Extensions API (Manifest V3)
- Chrome DevTools Protocol
- Vanilla JavaScript (无框架依赖)

## 📝 项目结构

```
bug-report-helper/
├── manifest.json           # 扩展配置文件
├── background.js           # 后台服务
├── devtools.html           # DevTools入口页
├── devtools.js             # DevTools面板创建逻辑
├── request-inspector.html  # 操作面板HTML
├── request-inspector.css   # 面板样式
├── request-inspector.js    # 面板核心逻辑
├── icons/                  # 图标文件夹
└── README.md               # 说明文档
```

## 🔄 更新日志

### v1.0.2 (2026/05/22)
- 🔧 移除无效的跨浏览器兼容性代码
- 📝 明确支持范围：仅 Chromium 系浏览器（Chrome/Edge/Opera/Brave/Vivaldi）
- ⚡ 简化代码，直接使用 Chrome Extensions API
- 📖 更新文档，添加浏览器支持说明

### v1.0.0 (2026/05/22)
- 初始版本发布
- 支持网络请求一键复制
- 支持Markdown和富文本格式输出
- 支持敏感信息过滤
- 支持页面截图和错误收集
- 支持编辑模式

## 🤝 贡献

欢迎提交Issue和Pull Request！

## 📄 许可

MIT License
