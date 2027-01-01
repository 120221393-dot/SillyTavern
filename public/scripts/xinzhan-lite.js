// 心栈 Lite 第一方前端界面（Lite 专用上游版本）
/* 与宿主扩展外壳的区别：框架写在 index.html、样式在 head 里随前端打包，
   不再靠扩展盖层与酒馆顶栏/抽屉/主题抢层级。酒馆原控件 ID 全部保留，
   插件注入的设置块、菜单、消息按钮照常挂载。 */
(function () {
'use strict';
const liteShellRootId = 'xz-app';
const settingsPanelId = 'sillydroid_android_host_settings_panel';
const xzSettings = (() => {
    try { return JSON.parse(localStorage.getItem('xz-lite-settings') || '{}'); }
    catch { return {}; }
})();
function getExtensionSettings() { return xzSettings; }
function saveExtensionSetting(key, value) {
    xzSettings[key] = value;
    try { localStorage.setItem('xz-lite-settings', JSON.stringify(xzSettings)); } catch {}
}
function setLiteShellEnabled(enabled) {
    saveExtensionSetting('liteShellEnabled', enabled === true);
    syncLiteShellVisibility(enabled === true);
    syncLiteShellChrome();
}
const liteShellDrawerTargets = {
    preset: 'ai-config-button',
    api: 'sys-settings-button',
    formatting: 'advanced-formatting-button',
    world: 'WI-SP-button',
    userSettings: 'user-settings-button',
    backgrounds: 'backgrounds-button',
    extensions: 'extensions-settings-button',
    plignins: 'server-plignins-button',
    persona: 'persona-management-button',
    characters: 'rightNavHolder',
};
let liteShellPage = 'home';
let liteShellSearchText = '';
let liteShellCharacterSearchText = '';
let liteShellSelectedCharacterIndex = null;
let xzCharSort = 'az';
let xzCharFilter = 'all';
let xzCharPage = 1;
let xzCharPageSize = 50;
let xzCharView = 'grid';
let liteShellEventsBound = false;

function isLiteShellNarrowScreen() {
    return window.matchMedia('(max-width: 800px)').matches;
}

function isLiteShellEnabled() {
    return isLiteShellNarrowScreen(); // 全面新 UI，不再提供原始界面
}

function getTavernContext() {
    try {
        return globalThis.SillyTavern?.getContext?.() || null;
    } catch {
        return null;
    }
}

function liteShellEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}

function openTavernDrawer(drawerId) {
    const drawer = document.getElementById(drawerId);
    const toggle = drawer?.querySelector(':scope > .drawer-toggle');
    const content = drawer?.querySelector(':scope > .drawer-content');
    if (!(toggle instanceof HTMLElement) || !(content instanceof HTMLElement)) {
        return false;
    }
    const shellRoot = document.getElementById(liteShellRootId);
    liteShellDrawerReturn = shellRoot instanceof HTMLElement && !shellRoot.classList.contains('is-hidden')
        ? liteShellPage
        : 'chat';
    hideLiteShell();
    setLiteShellNavCollapsed(true);
    document.body.dataset.xzPage = 'panel';
    // drawer-toggle 是开关语义：已打开时再点会关掉，所以只在未打开时模拟点击。
    if (!content.classList.contains('openDrawer')) {
        toggle.click();
    }
    syncLiteShellChrome();
    return true;
}

function openApiPanel() {
    // 原版 API 页为唯一入口；首次默认聊天补全 + 自定义（兼容 OpenAI），之后尊重用户选择（多密钥/多模式都在原版里）
    try {
        if (!localStorage.getItem('xz-api-defaulted')) {
            const mainApi = document.getElementById('main_api');
            if (mainApi) { mainApi.value = 'openai'; mainApi.dispatchEvent(new Event('change', { bubbles: true })); }
            const src = document.getElementById('chat_completion_source');
            if (src) { src.value = 'custom'; src.dispatchEvent(new Event('change', { bubbles: true })); }
            localStorage.setItem('xz-api-defaulted', '1');
        }
    } catch {}
    openTavernDrawer(liteShellDrawerTargets.api);
}

function openExtensionsPanel() { openTavernDrawer(liteShellDrawerTargets.extensions); }

// 宿主独立页更新卡：检查更新 + 下载进度（桥接 AppUpdateCoordinator）
function xzHostUpdateCard() {
    let card = document.getElementById('xz-host-update');
    if (card) return card;
    card = document.createElement('div');
    card.id = 'xz-host-update';
    card.innerHTML = '<div class="xz-host-update-head"><span>应用更新</span>'
        + '<button type="button" id="xz-host-update-btn">检查更新</button></div>'
        + '<div class="xz-host-update-status" id="xz-host-update-status">点检查更新查看新版本</div>'
        + '<div class="xz-host-update-bar"><i id="xz-host-update-fill"></i></div>';
    card.querySelector('#xz-host-update-btn').addEventListener('click', () => {
        const bridge = window.SillyDroidAndroidHostBridge;
        const status = card.querySelector('#xz-host-update-status');
        if (bridge?.checkForAppUpdate) { status.textContent = '正在检查更新…'; bridge.checkForAppUpdate(); }
        else status.textContent = '当前环境不支持应用内更新';
        xzPollHostUpdate();
    });
    return card;
}
let xzHostUpdateTimer = 0;
function xzPollHostUpdate() {
    window.clearInterval(xzHostUpdateTimer);
    const tick = () => {
        const card = document.getElementById('xz-host-update');
        if (!card || document.body.dataset.xzPage !== 'host') { window.clearInterval(xzHostUpdateTimer); return; }
        let info = null;
        try { info = JSON.parse(window.SillyDroidAndroidHostBridge?.getAppUpdateProgress?.() || 'null'); } catch {}
        if (!info) return;
        const status = card.querySelector('#xz-host-update-status');
        const fill = card.querySelector('#xz-host-update-fill');
        const mb = (n) => (Number(n || 0) / 1048576).toFixed(1);
        const pct = info.totalBytes > 0 ? Math.min(100, Math.round(info.downloadedBytes / info.totalBytes * 100)) : 0;
        const map = { DOWNLOADING: `正在下载 ${info.versionName || ''} ${pct}%（${mb(info.downloadedBytes)}/${mb(info.totalBytes)} MB）`,
            PENDING: '等待下载…', RUNNING: `正在下载 ${pct}%`, PAUSED: '下载已暂停',
            READY_TO_INSTALL: `新版本 ${info.versionName || ''} 已下载，点检查更新安装`,
            SUCCESSFUL: '下载完成，点检查更新安装', AVAILABLE: `发现新版本 ${info.versionName || ''}，点检查更新下载`,
            FAILED: '下载失败，点检查更新重试', IDLE: '已是最新版本' };
        if (map[info.status]) status.textContent = map[info.status];
        fill.style.width = `${['READY_TO_INSTALL', 'SUCCESSFUL'].includes(info.status) ? 100 : pct}%`;
    };
    tick();
    xzHostUpdateTimer = window.setInterval(tick, 1000);
}
// ── 安卓宿主独立页：第一方页面，不寄托扩展抽屉，开关经原生桥读写 ──
function xzHostBridge() { return window.SillyDroidAndroidHostBridge || null; }
function xzHostInfo() {
    try { return JSON.parse(xzHostBridge()?.getHostVersionInfo?.() || 'null'); } catch { return null; }
}
function xzHostLocalSettings() {
    const ctx = getTavernContext();
    const all = ctx?.extensionSettings;
    if (all && typeof all === 'object') {
        all['sillydroid-android-host'] = all['sillydroid-android-host'] || {};
        return all['sillydroid-android-host'];
    }
    xzSettings.hostLocal = xzSettings.hostLocal || {};
    return xzSettings.hostLocal;
}
function xzSaveHostLocal(key, value) {
    xzHostLocalSettings()[key] = value;
    const ctx = getTavernContext();
    if (ctx?.extensionSettings && ctx?.saveSettingsDebounced) ctx.saveSettingsDebounced();
    else saveExtensionSetting('hostLocal', xzSettings.hostLocal);
}
function xzApplyCompactChat() {
    document.documentElement.dataset.sillydroidChatCompact =
        xzHostLocalSettings().compactChatLayout === true ? 'true' : 'false';
}
function xzHostSwitch(id, label, desc, onChange) {
    const row = liteShellEl('label', 'xz-host-switch-row');
    const text = liteShellEl('span', 'xz-host-switch-text');
    text.appendChild(liteShellEl('span', 'xz-host-switch-label', label));
    if (desc) text.appendChild(liteShellEl('span', 'xz-host-switch-desc', desc));
    const input = document.createElement('input');
    input.type = 'checkbox'; input.id = id; input.className = 'xz-host-switch-input';
    input.addEventListener('change', () => onChange(input));
    row.append(text, input, liteShellEl('span', 'xz-host-switch-track'));
    return row;
}
function buildLiteShellHostPage() {
    const page = liteShellEl('section', 'sillydroid-lite-shell-page sillydroid-lite-shell-page-host');
    page.dataset.page = 'host';
    const back = liteShellEl('button', 'sillydroid-lite-shell-back-btn');
    back.type = 'button';
    back.appendChild(liteShellEl('i', 'fa-solid fa-chevron-left'));
    back.appendChild(liteShellEl('span', '', '功能'));
    back.addEventListener('click', () => showLiteShell('more'));
    page.appendChild(back);
    page.appendChild(liteShellEl('h1', 'sillydroid-lite-shell-title', '安卓宿主设置'));
    page.appendChild(liteShellEl('p', 'sillydroid-lite-shell-subtitle', '应用更新、通知等宿主功能，独立页面，不在扩展插件里。悬浮窗在小精灵导航里单独设置。'));
    const version = liteShellEl('p', 'xz-host-version', '宿主桥不可用');
    version.id = 'xz-host-version';
    page.appendChild(version);
    page.appendChild(xzHostUpdateCard());

    const actions = liteShellEl('div', 'sillydroid-lite-shell-card xz-host-actions');
    const bridgeCall = (method, okText) => () => {
        const bridge = xzHostBridge();
        if (bridge?.[method]?.() === true) { if (okText) showMascotBubble(okText); }
        else showMascotBubble('宿主桥不可用');
    };
    for (const [label, fn] of [
        ['打开设置', bridgeCall('openSettings', '打开宿主设置')],
        ['在浏览器中打开', bridgeCall('openCurrentPageInBrowser', '')],
        ['刷新页面', bridgeCall('reloadTavern', '正在刷新')],
        ['版本说明', () => {
            const info = xzHostInfo();
            showMascotBubble(info ? `宿主 ${info.hostVersion || ''} · APK ${info.apkVersionName || ''}` : '宿主桥不可用');
        }],
    ]) {
        const btn = liteShellEl('button', 'xz-host-action-btn', label);
        btn.type = 'button';
        btn.addEventListener('click', fn);
        actions.appendChild(btn);
    }
    page.appendChild(actions);

    const card = liteShellEl('div', 'sillydroid-lite-shell-card xz-host-switches');
    card.appendChild(xzHostSwitch('xz-host-pull', '下拉刷新', '下拉页面刷新酒馆', (input) => {
        if (xzHostBridge()?.setWebViewPullRefreshEnabled?.(input.checked) !== true) {
            input.checked = !input.checked; showMascotBubble('宿主桥不可用');
        }
    }));
    card.appendChild(xzHostSwitch('xz-host-compact', '聊天紧凑模式', '消息间距更紧凑', (input) => {
        xzSaveHostLocal('compactChatLayout', input.checked); xzApplyCompactChat();
    }));
    card.appendChild(xzHostSwitch('xz-host-notify', '消息通知', '收到新消息时系统通知', async (input) => {
        if (input.checked) {
            const nb = window.AndroidSystemNotificationBridge;
            if (!nb?.showNotification) { input.checked = false; showMascotBubble('通知桥不可用'); return; }
            if (nb.permissionState && nb.permissionState() !== 'granted') {
                nb.requestPermission?.();
                await new Promise(r => setTimeout(r, 600));
                if (nb.permissionState() !== 'granted') {
                    input.checked = false; showMascotBubble('还没给通知权限'); return;
                }
            }
        }
        xzSaveHostLocal('enableNotification', input.checked);
    }));
    card.appendChild(xzHostSwitch('xz-host-sound', '提示音', '收到新消息时播放提示音', (input) => {
        if (input.checked && window.AndroidSystemNotificationBridge?.playAlertSound?.() !== true) {
            input.checked = false; showMascotBubble('提示音不可用'); return;
        }
        xzSaveHostLocal('enableSoundNotification', input.checked);
    }));
    page.appendChild(card);
    return page;
}
function xzRefreshHostPage() {
    const info = xzHostInfo();
    const version = document.getElementById('xz-host-version');
    if (version) version.textContent = info
        ? `宿主 ${info.hostVersion || ''} · APK ${info.apkVersionName || ''} (${info.apkVersionCode || ''})${info.serverReady ? ' · 本地服务运行中' : ''}`
        : '宿主桥不可用（浏览器预览时开关不可用）';
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.checked = v === true; };
    set('xz-host-pull', info?.webViewPullRefreshEnabled);
    const local = xzHostLocalSettings();
    set('xz-host-compact', local.compactChatLayout);
    set('xz-host-notify', local.enableNotification);
    set('xz-host-sound', local.enableSoundNotification);
    xzPollHostUpdate();
}
function openHostSettingsPanel() { showLiteShell('host'); }

// ── 悬浮窗独立页：小精灵环形导航第五钮直达，与宿主设置分开 ──
function buildLiteShellFloatingPage() {
    const page = liteShellEl('section', 'sillydroid-lite-shell-page sillydroid-lite-shell-page-floating');
    page.dataset.page = 'floating';
    const back = liteShellEl('button', 'sillydroid-lite-shell-back-btn');
    back.type = 'button';
    back.appendChild(liteShellEl('i', 'fa-solid fa-chevron-left'));
    back.appendChild(liteShellEl('span', '', '功能'));
    back.addEventListener('click', () => showLiteShell('more'));
    page.appendChild(back);
    page.appendChild(liteShellEl('h1', 'sillydroid-lite-shell-title', '悬浮窗设置'));
    page.appendChild(liteShellEl('p', 'sillydroid-lite-shell-subtitle', '切到后台时小精灵悬浮显示对话状态，点它回到聊天。回到应用内自动隐藏。'));
    const card = liteShellEl('div', 'sillydroid-lite-shell-card xz-host-switches');
    card.appendChild(xzHostSwitch('xz-floating-enabled', '悬浮窗', '后台状态悬浮小精灵', (input) => {
        if (xzHostBridge()?.setFloatingLogsBubbleEnabled?.(input.checked) !== true) {
            input.checked = !input.checked; showMascotBubble('宿主桥不可用');
        } else showMascotBubble(input.checked ? '悬浮窗已开' : '悬浮窗已关');
    }));
    page.appendChild(card);
    const states = liteShellEl('div', 'sillydroid-lite-shell-card xz-host-switches');
    for (const [label, desc] of [
        ['思考中', '橙色状态圈转动'],
        ['输出中', '青色状态圈转动'],
        ['调用工具中', '紫色状态圈转动'],
        ['完成啦', '绿色整圈，约 3 秒后回待机'],
    ]) {
        const row = liteShellEl('div', 'xz-host-switch-row');
        const text = liteShellEl('span', 'xz-host-switch-text');
        text.appendChild(liteShellEl('span', 'xz-host-switch-label', label));
        text.appendChild(liteShellEl('span', 'xz-host-switch-desc', desc));
        row.appendChild(text);
        states.appendChild(row);
    }
    page.appendChild(states);
    return page;
}
function xzRefreshFloatingPage() {
    const el = document.getElementById('xz-floating-enabled');
    if (el) el.checked = xzHostInfo()?.floatingLogBubbleEnabled === true;
}
function openFloatingSettingsPanel() { showLiteShell('floating'); }
// 小精灵设置入口：功能页直达 + 长按小精灵直达，滚到大小滑杆处
function openMascotSettingsPanel() {
    showLiteShell('chatdisplay');
    window.setTimeout(() => document.getElementById('xz-field-mascotSize')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
}

function formatLiteShellTime(timestamp) {
    const value = Number(timestamp);
    if (!Number.isFinite(value) || value <= 0) return '';
    const date = new Date(value);
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (sameDay) {
        return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    }
    if (date.toDateString() === yesterday.toDateString()) return '昨天';
    return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function liteShellLastMessageText(context) {
    if (!Array.isArray(context?.chat)) return '';
    for (let i = context.chat.length - 1; i >= 0; i--) {
        const mes = context.chat[i];
        if (mes && !mes.is_system && typeof mes.mes === 'string' && mes.mes.trim()) {
            return mes.mes.replace(/\{\{[^}]*\}\}/g, '').replace(/[*#>`]/g, '').trim();
        }
    }
    return '';
}

function liteShellSummaryText(character, context, index) {
    if (context && !context.groupId && String(context.characterId) === String(index)) {
        const lastMessage = liteShellLastMessageText(context);
        if (lastMessage) return lastMessage;
    }
    const fallback = character?.description || character?.first_mes || '';
    return String(fallback).replace(/\{\{[^}]*\}\}/g, '').replace(/[*#>`]/g, '').trim();
}

// 群成员在上游以角色头像文件名存放在 group.members 里（group-chats.js getGroupMembers 同款查法）。
function liteShellGroupMembers(group, characters) {
    if (!Array.isArray(group?.members)) return [];
    return group.members
        .map(member => characters.find(character => character?.avatar === member))
        .filter(Boolean);
}

function liteShellGroupSummaryText(group, context, characters) {
    if (context && String(context.groupId) === String(group.id)) {
        const lastMessage = liteShellLastMessageText(context);
        if (lastMessage) return lastMessage;
    }
    const memberNames = liteShellGroupMembers(group, characters)
        .map(character => character.name)
        .filter(name => typeof name === 'string' && name);
    if (memberNames.length > 0) {
        return `${memberNames.length} 人 · ${memberNames.join('、')}`;
    }
    return '点开开始群聊';
}

function liteShellAvatarImage(context, avatarFile) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = context?.getThumbnailUrl
        ? context.getThumbnailUrl('avatar', avatarFile)
        : `/thumbnail?type=avatar&file=${encodeURIComponent(avatarFile)}`;
    img.addEventListener('error', () => img.remove());
    return img;
}

function liteShellGroupAvatar(group, context, characters) {
    const avatarWrap = liteShellEl('span', 'sillydroid-lite-shell-avatar sillydroid-lite-shell-avatar-group');
    // 与上游 getGroupAvatar 一致：avatar_url 只有 data: 或 user 路径才算自定义群头像，
    // 否则（如默认 img/ai4.png）用成员头像拼贴。
    const avatarUrl = typeof group.avatar_url === 'string' ? group.avatar_url : '';
    if (avatarUrl.startsWith('data:') || avatarUrl.startsWith('user') || avatarUrl.startsWith('/user')) {
        avatarWrap.appendChild(liteShellEl('i', 'fa-solid fa-users sillydroid-lite-shell-avatar-letter'));
        const img = document.createElement('img');
        img.alt = '';
        img.loading = 'lazy';
        img.src = avatarUrl;
        img.addEventListener('error', () => img.remove());
        avatarWrap.appendChild(img);
        return avatarWrap;
    }
    const memberAvatars = liteShellGroupMembers(group, characters)
        .map(character => character.avatar)
        .filter(avatar => avatar && avatar !== 'none')
        .slice(0, 4);
    if (memberAvatars.length === 0) {
        avatarWrap.appendChild(liteShellEl('i', 'fa-solid fa-users sillydroid-lite-shell-avatar-letter'));
        return avatarWrap;
    }
    const collage = liteShellEl('span',
        `sillydroid-lite-shell-avatar-collage${memberAvatars.length === 1 ? ' is-single' : ''}`);
    for (const avatarFile of memberAvatars) {
        collage.appendChild(liteShellAvatarImage(context, avatarFile));
    }
    avatarWrap.appendChild(collage);
    return avatarWrap;
}

async function openLiteShellGroup(group) {
    const wasSelected = String(getTavernContext()?.groupId) === String(group.id);
    hideLiteShell();
    // openGroupById 已选中该群时返回 false（无需切换）；生成中/保存中也会返回 false 且不切换。
    const opened = await openGroupById(group.id);
    if (opened || wasSelected) {
        // 与上游欢迎页/角色列表点击一致：记为下次启动自动打开的群，并保存设置。
        setActiveGroup(group.id);
        saveSettingsDebounced();
    }
    updateLiteShellChatBar();
    syncLiteShellChrome();
}

function renderLiteShellHomeList() {
    const list = document.getElementById('sillydroid-lite-shell-chat-list');
    if (!(list instanceof HTMLElement)) return;
    const context = getTavernContext();
    const characters = Array.isArray(context?.characters) ? context.characters : [];
    const groups = Array.isArray(context?.groups) ? context.groups : [];
    const keyword = liteShellSearchText.trim().toLowerCase();
    // 角色与群聊按最近聊天时间混排；两者 date_last_chat 都是毫秒时间戳（上游服务端/前端同口径）。
    const entries = [
        ...characters
            .map((character, index) => ({ kind: 'character', character, index, name: character?.name }))
            .filter(entry => typeof entry.name === 'string'),
        ...groups
            .map(group => ({ kind: 'group', group, name: group?.name }))
            .filter(entry => typeof entry.name === 'string' && entry.group.id !== undefined && entry.group.id !== null),
    ]
        .filter(entry => {
            if (!keyword) return true;
            if (entry.name.toLowerCase().includes(keyword)) return true;
            // 群聊还能按成员名搜，新手只记得群里有谁时也能找到。
            return entry.kind === 'group' && liteShellGroupMembers(entry.group, characters)
                .some(character => typeof character.name === 'string'
                    && character.name.toLowerCase().includes(keyword));
        })
        .sort((a, b) => {
            const aTime = Number(a.kind === 'group' ? a.group.date_last_chat : a.character.date_last_chat) || 0;
            const bTime = Number(b.kind === 'group' ? b.group.date_last_chat : b.character.date_last_chat) || 0;
            return bTime - aTime;
        });

    list.replaceChildren();
    if (entries.length === 0) {
        const trulyEmpty = characters.length === 0 && groups.length === 0;
        const empty = liteShellEl('div', 'sillydroid-lite-shell-empty');
        empty.appendChild(liteShellEl('div', 'sillydroid-lite-shell-empty-title',
            trulyEmpty ? '还没有角色' : '没有找到角色或群聊'));
        empty.appendChild(liteShellEl('div', 'sillydroid-lite-shell-empty-text',
            trulyEmpty ? '导入或创建你的第一个角色，就可以开始聊天了。' : '换个名字试试。'));
        if (trulyEmpty) {
            // 新手第一步直达角色面板（导入/创建都在那里），不用先猜底部导航。
            const action = liteShellEl('button', 'sillydroid-lite-shell-empty-action', '导入或创建角色');
            action.type = 'button';
            action.addEventListener('click', () => openTavernDrawer(liteShellDrawerTargets.characters));
            empty.appendChild(action);
        }
        list.appendChild(empty);
        return;
    }

    for (const entry of entries) {
        const isGroup = entry.kind === 'group';
        const item = liteShellEl('button', 'sillydroid-lite-shell-chat-item');
        item.type = 'button';
        if (isGroup) {
            item.appendChild(liteShellGroupAvatar(entry.group, context, characters));
        } else {
            const avatarWrap = liteShellEl('span', 'sillydroid-lite-shell-avatar');
            avatarWrap.appendChild(liteShellEl('span', 'sillydroid-lite-shell-avatar-letter',
                entry.name.trim().charAt(0) || '?'));
            if (entry.character.avatar) {
                avatarWrap.appendChild(liteShellAvatarImage(context, entry.character.avatar));
            }
            item.appendChild(avatarWrap);
        }

        const main = liteShellEl('span', 'sillydroid-lite-shell-chat-main');
        const topRow = liteShellEl('span', 'sillydroid-lite-shell-chat-top');
        topRow.appendChild(liteShellEl('span', 'sillydroid-lite-shell-chat-name', entry.name));
        if (isGroup) {
            topRow.appendChild(liteShellEl('span', 'sillydroid-lite-shell-chat-badge', '群聊'));
        }
        topRow.appendChild(liteShellEl('span', 'sillydroid-lite-shell-chat-time',
            formatLiteShellTime(isGroup ? entry.group.date_last_chat : entry.character.date_last_chat)));
        main.appendChild(topRow);
        main.appendChild(liteShellEl('span', 'sillydroid-lite-shell-chat-summary',
            isGroup
                ? liteShellGroupSummaryText(entry.group, context, characters)
                : (liteShellSummaryText(entry.character, context, entry.index) || '点开开始聊天')));
        item.appendChild(main);

        item.addEventListener('click', () => {
            if (isGroup) {
                void openLiteShellGroup(entry.group);
                return;
            }
            hideLiteShell();
            const ctx = getTavernContext();
            if (ctx?.selectCharacterById) {
                void ctx.selectCharacterById(entry.index);
            }
        });
        list.appendChild(item);
    }
}

// ── Lite UI v2：自己的角色页 / 连接页 ──
// 酒馆只做引擎：角色数据、API 配置都读写酒馆原有控件与上下文，
// 插件注入的设置块、菜单与按钮仍是原 DOM，只是被新界面承载，不丢功能。
function liteShellSetControlValue(id, value) {
    const control = document.getElementById(id);
    if (!(control instanceof HTMLElement) || !('value' in control)) return false;
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
}

function liteShellControlValue(id) {
    const control = document.getElementById(id);
    return control instanceof HTMLElement && 'value' in control ? String(control.value || '') : '';
}

function buildLiteShellCharactersPage() {
    const page = liteShellEl('section', 'sillydroid-lite-shell-page sillydroid-lite-shell-page-characters xz-char-page');
    page.dataset.page = 'characters';

    const iconBtn = (icon, title, onClick, cls = '', label = '') => {
        const btn = liteShellEl('button', `xz-char-icon-btn ${cls}`.trim());
        btn.type = 'button';
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.appendChild(liteShellEl('i', `fa-solid ${icon}`));
        if (label) btn.appendChild(liteShellEl('span', 'xz-char-icon-label', label));
        btn.addEventListener('click', onClick);
        return btn;
    };
    const drawer = key => () => openTavernDrawer(liteShellDrawerTargets[key]);

    // 顶部工具图标行（截图第一行），各接原抽屉，功能不丢
    const toolbar = liteShellEl('div', 'xz-char-toolbar');
    toolbar.append(
        iconBtn('fa-sliders', '模型设置（预设）', drawer('preset'), '', '预设'),
        iconBtn('fa-plug', 'API 连接', () => openApiPanel(), '', '连接'),
        iconBtn('fa-a', '格式化', drawer('formatting'), '', '格式'),
        iconBtn('fa-book-atlas', '世界书', drawer('world'), '', '世界书'),
        iconBtn('fa-users-gear', '用户身份', drawer('persona'), '', '身份'),
        iconBtn('fa-image', '背景', drawer('backgrounds'), '', '背景'),
        iconBtn('fa-cubes', '扩展插件', drawer('extensions'), '', '扩展'),
        iconBtn('fa-face-smile', '主题外观', drawer('userSettings'), '', '主题'),
        iconBtn('fa-address-card', '角色卡', drawer('characters'), 'is-active', '角色'),
    );
    page.appendChild(toolbar);

    // 收藏快捷热切
    const favRow = liteShellEl('div', 'xz-char-fav-row');
    favRow.appendChild(liteShellEl('i', 'fa-solid fa-star xz-char-fav-star'));
    const favText = liteShellEl('span', 'xz-char-fav-text', '收藏角色以将它们添加到快速热切');
    favText.id = 'xz-char-fav-text';
    favRow.appendChild(favText);
    const favList = liteShellEl('div', 'xz-char-fav-list');
    favList.id = 'xz-char-fav-list';
    favRow.appendChild(favList);
    page.appendChild(favRow);

    // 菜单 + 流式计数药丸
    const pillRow = liteShellEl('div', 'xz-char-pill-row');
    pillRow.appendChild(iconBtn('fa-bars', '功能', () => showLiteShell('more'), 'xz-char-menu-btn', '功能'));
    const pill = liteShellEl('div', 'xz-char-pill');
    pill.appendChild(liteShellEl('span', '', '流式'));
    const pillCount = liteShellEl('span', 'xz-char-pill-count', '0');
    pillCount.id = 'xz-char-pill-count';
    pill.appendChild(pillCount);
    pillRow.appendChild(pill);
    page.appendChild(pillRow);

    // 当前角色名标题
    const current = liteShellEl('h1', 'xz-char-current');
    current.id = 'xz-char-current';
    current.textContent = '✦ 角色卡';
    page.appendChild(current);

    // 工具行：新建 / 导入 / 下载 / 群聊 + 排序 + 搜索
    const toolRow = liteShellEl('div', 'xz-char-tool-row');
    toolRow.append(
        iconBtn('fa-user-plus', '新建角色', drawer('characters'), 'xz-char-tool-btn', '新建'),
        iconBtn('fa-file-import', '导入角色', drawer('characters'), 'xz-char-tool-btn', '导入'),
        iconBtn('fa-cloud-arrow-down', '下载角色', drawer('characters'), 'xz-char-tool-btn', '下载'),
        iconBtn('fa-users', '群聊', () => {
            xzCharFilter = xzCharFilter === 'group' ? 'all' : 'group';
            xzCharPage = 1;
            renderLiteShellCharacters();
        }, 'xz-char-tool-btn', '群聊'),
    );
    const sortSelect = document.createElement('select');
    sortSelect.className = 'xz-char-sort';
    sortSelect.title = '排序';
    sortSelect.setAttribute('aria-label', '排序');
    for (const [value, label] of [['az', '名称升序'], ['za', '名称降序'], ['recent', '最近聊天']]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        sortSelect.appendChild(opt);
    }
    sortSelect.value = xzCharSort;
    sortSelect.addEventListener('change', () => {
        xzCharSort = sortSelect.value;
        xzCharPage = 1;
        renderLiteShellCharacters();
    });
    toolRow.appendChild(sortSelect);

    const searchWrap = liteShellEl('div', 'sillydroid-lite-shell-search xz-char-search is-hidden');
    searchWrap.id = 'xz-char-search';
    searchWrap.appendChild(liteShellEl('i', 'fa-solid fa-magnifying-glass'));
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜索角色或群聊';
    searchInput.addEventListener('input', () => {
        liteShellCharacterSearchText = searchInput.value;
        xzCharPage = 1;
        renderLiteShellCharacters();
    });
    searchWrap.appendChild(searchInput);
    toolRow.appendChild(iconBtn('fa-magnifying-glass', '搜索', () => {
        searchWrap.classList.toggle('is-hidden');
        if (!searchWrap.classList.contains('is-hidden')) searchInput.focus();
    }, 'xz-char-search-btn', '搜索'));
    page.appendChild(toolRow);
    page.appendChild(searchWrap);

    // 筛选图标行（圆形）
    const filterRow = liteShellEl('div', 'xz-char-filter-row');
    const filterBtn = (icon, title, filter, label) => {
        const btn = iconBtn(icon, title, () => {
            xzCharFilter = xzCharFilter === filter ? 'all' : filter;
            xzCharPage = 1;
            renderLiteShellCharacters();
        }, 'xz-char-filter-btn', label);
        btn.dataset.xzCharFilter = filter;
        return btn;
    };
    filterRow.append(
        filterBtn('fa-star', '只看收藏', 'fav', '收藏'),
        filterBtn('fa-users', '只看群聊', 'group', '群聊'),
        iconBtn('fa-folder-plus', '导入 / 创建角色', drawer('characters'), 'xz-char-filter-btn', '创建'),
        iconBtn('fa-gear', '角色卡管理', drawer('characters'), 'xz-char-filter-btn', '管理'),
        iconBtn('fa-tag', '标签管理', drawer('characters'), 'xz-char-filter-btn', '标签'),
        iconBtn('fa-filter-circle-xmark', '清除筛选', () => {
            xzCharFilter = 'all';
            liteShellCharacterSearchText = '';
            searchInput.value = '';
            xzCharPage = 1;
            renderLiteShellCharacters();
        }, 'xz-char-filter-btn', '清除'),
    );
    page.appendChild(filterRow);

    // 分页行
    const pager = liteShellEl('div', 'xz-char-pager');
    const range = liteShellEl('span', 'xz-char-range', '0-0 .. 0');
    range.id = 'xz-char-range';
    pager.appendChild(range);
    const pageBtn = (icon, title, go) => iconBtn(icon, title, () => {
        xzCharPage = go(xzCharPage);
        renderLiteShellCharacters();
    }, 'xz-char-page-btn');
    pager.append(
        pageBtn('fa-angles-left', '第一页', () => 1),
        pageBtn('fa-angle-left', '上一页', p => Math.max(1, p - 1)),
        pageBtn('fa-angle-right', '下一页', p => p + 1),
        pageBtn('fa-angles-right', '最后一页', () => Number.MAX_SAFE_INTEGER),
    );
    const sizeSelect = document.createElement('select');
    sizeSelect.className = 'xz-char-page-size';
    sizeSelect.title = '每页数量';
    sizeSelect.setAttribute('aria-label', '每页数量');
    for (const n of [10, 20, 50, 100]) {
        const opt = document.createElement('option');
        opt.value = String(n);
        opt.textContent = `${n} / 页`;
        sizeSelect.appendChild(opt);
    }
    sizeSelect.value = String(xzCharPageSize);
    sizeSelect.addEventListener('change', () => {
        xzCharPageSize = Number(sizeSelect.value) || 50;
        xzCharPage = 1;
        renderLiteShellCharacters();
    });
    pager.appendChild(sizeSelect);
    pager.appendChild(iconBtn('fa-table-cells-large', '网格 / 列表切换', () => {
        xzCharView = xzCharView === 'grid' ? 'list' : 'grid';
        renderLiteShellCharacters();
    }, 'xz-char-page-btn'));
    pager.appendChild(iconBtn('fa-pen-to-square', '编辑角色卡', drawer('characters'), 'xz-char-page-btn'));
    page.appendChild(pager);

    const detail = liteShellEl('div', 'sillydroid-lite-shell-character-detail is-hidden');
    detail.id = 'sillydroid-lite-shell-character-detail';
    page.appendChild(detail);

    const grid = liteShellEl('div', 'sillydroid-lite-shell-character-grid xz-char-grid');
    grid.id = 'sillydroid-lite-shell-character-grid';
    page.appendChild(grid);
    return page;
}

function hideLiteShellCharacterDetail() {
    liteShellSelectedCharacterIndex = null;
    const detail = document.getElementById('sillydroid-lite-shell-character-detail');
    const grid = document.getElementById('sillydroid-lite-shell-character-grid');
    if (detail instanceof HTMLElement) detail.classList.add('is-hidden');
    if (grid instanceof HTMLElement) grid.classList.remove('is-hidden');
}

function showLiteShellCharacterDetail(index) {
    const context = getTavernContext();
    const character = Array.isArray(context?.characters) ? context.characters[index] : null;
    const detail = document.getElementById('sillydroid-lite-shell-character-detail');
    const grid = document.getElementById('sillydroid-lite-shell-character-grid');
    if (!character || !(detail instanceof HTMLElement)) return;
    liteShellSelectedCharacterIndex = index;
    detail.replaceChildren();

    const back = liteShellEl('button', 'sillydroid-lite-shell-text-btn', '‹ 返回角色列表');
    back.type = 'button';
    back.addEventListener('click', hideLiteShellCharacterDetail);
    detail.appendChild(back);

    const hero = liteShellEl('div', 'sillydroid-lite-shell-character-hero');
    const avatarWrap = liteShellEl('span', 'sillydroid-lite-shell-character-hero-avatar');
    avatarWrap.appendChild(liteShellEl('span', 'sillydroid-lite-shell-avatar-letter',
        String(character.name || '?').trim().charAt(0) || '?'));
    if (character.avatar && character.avatar !== 'none') {
        avatarWrap.appendChild(liteShellAvatarImage(context, character.avatar));
    }
    hero.appendChild(avatarWrap);
    const heroMain = liteShellEl('span', 'sillydroid-lite-shell-character-hero-main');
    heroMain.appendChild(liteShellEl('span', 'sillydroid-lite-shell-character-hero-name', character.name || '未命名角色'));
    const tags = Array.isArray(character.data?.tags) ? character.data.tags.filter(Boolean) : [];
    heroMain.appendChild(liteShellEl('span', 'sillydroid-lite-shell-character-hero-tags',
        tags.length > 0 ? tags.join(' · ') : '角色卡'));
    hero.appendChild(heroMain);
    detail.appendChild(hero);

    const clean = value => String(value || '').replace(/\{\{[^}]*\}\}/g, '').trim();
    const description = clean(character.description || character.data?.description || character.data?.creator_notes);
    const firstMes = clean(character.first_mes || character.data?.first_mes);
    if (description) {
        detail.appendChild(liteShellEl('h2', 'sillydroid-lite-shell-group-title', '角色介绍'));
        detail.appendChild(liteShellEl('p', 'sillydroid-lite-shell-character-text', description));
    }
    if (firstMes) {
        detail.appendChild(liteShellEl('h2', 'sillydroid-lite-shell-group-title', '开场白'));
        detail.appendChild(liteShellEl('p', 'sillydroid-lite-shell-character-text', firstMes));
    }

    const actions = liteShellEl('div', 'sillydroid-lite-shell-action-row');
    const start = liteShellEl('button', 'sillydroid-lite-shell-primary-btn', '开始聊天');
    start.type = 'button';
    start.addEventListener('click', () => {
        hideLiteShell();
        const ctx = getTavernContext();
        if (ctx?.selectCharacterById) void ctx.selectCharacterById(index);
    });
    actions.appendChild(start);
    const edit = liteShellEl('button', 'sillydroid-lite-shell-secondary-btn', '编辑角色卡');
    edit.type = 'button';
    edit.addEventListener('click', () => {
        if (!openTavernDrawer(liteShellDrawerTargets.characters)) return;
        window.setTimeout(() => {
            const card = document.getElementById(`CharID${index}`);
            if (card instanceof HTMLElement) card.click();
        }, 350);
    });
    actions.appendChild(edit);
    detail.appendChild(actions);

    detail.classList.remove('is-hidden');
    if (grid instanceof HTMLElement) grid.classList.add('is-hidden');
    detail.scrollIntoView({ block: 'start' });
}

function renderLiteShellCharacters() {
    const grid = document.getElementById('sillydroid-lite-shell-character-grid');
    if (!(grid instanceof HTMLElement)) return;
    if (liteShellSelectedCharacterIndex === null) {
        hideLiteShellCharacterDetail();
    }
    const context = getTavernContext();
    const characters = Array.isArray(context?.characters) ? context.characters : [];
    const groups = Array.isArray(context?.groups) ? context.groups : [];
    const keyword = liteShellCharacterSearchText.trim().toLowerCase();
    const isFav = c => c?.fav === true || c?.fav === 'true';
    let entries = [
        ...characters.map((character, index) => ({ kind: 'character', character, index, name: character?.name })),
        ...groups.map(group => ({ kind: 'group', group, name: group?.name })),
    ].filter(entry => typeof entry.name === 'string'
        && (!keyword || entry.name.toLowerCase().includes(keyword)));
    if (xzCharFilter === 'fav') entries = entries.filter(e => e.kind === 'character' && isFav(e.character));
    if (xzCharFilter === 'group') entries = entries.filter(e => e.kind === 'group');
    const lastChat = e => Number(e.kind === 'group' ? e.group?.date_last_chat : e.character?.date_last_chat) || 0;
    if (xzCharSort === 'az') entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
    else if (xzCharSort === 'za') entries.sort((a, b) => b.name.localeCompare(a.name, 'zh-Hans-CN'));
    else if (xzCharSort === 'recent') entries.sort((a, b) => lastChat(b) - lastChat(a));

    // 顶部计数 / 当前角色 / 收藏热切 / 筛选高亮
    const pillCount = document.getElementById('xz-char-pill-count');
    if (pillCount) pillCount.textContent = String(characters.length + groups.length);
    const currentEl = document.getElementById('xz-char-current');
    const currentChar = characters[Number(context?.characterId)];
    if (currentEl) currentEl.textContent = `✦ ${currentChar?.name || '角色卡'}`;
    document.querySelectorAll('[data-xz-char-filter]').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.xzCharFilter === xzCharFilter);
    });
    const favList = document.getElementById('xz-char-fav-list');
    const favText = document.getElementById('xz-char-fav-text');
    if (favList instanceof HTMLElement) {
        favList.replaceChildren();
        const favs = characters.map((character, index) => ({ character, index })).filter(({ character }) => isFav(character));
        if (favText) favText.classList.toggle('is-hidden', favs.length > 0);
        for (const { character, index } of favs.slice(0, 8)) {
            const btn = liteShellEl('button', 'xz-char-fav-avatar');
            btn.type = 'button';
            btn.title = character.name || '';
            btn.appendChild(liteShellEl('span', 'sillydroid-lite-shell-avatar-letter',
                String(character.name || '?').trim().charAt(0) || '?'));
            if (character.avatar && character.avatar !== 'none') {
                btn.appendChild(liteShellAvatarImage(context, character.avatar));
            }
            btn.addEventListener('click', () => showLiteShellCharacterDetail(index));
            favList.appendChild(btn);
        }
    }

    // 分页
    const total = entries.length;
    const pageCount = Math.max(1, Math.ceil(total / xzCharPageSize));
    xzCharPage = Math.min(Math.max(1, xzCharPage), pageCount);
    const from = total === 0 ? 0 : (xzCharPage - 1) * xzCharPageSize + 1;
    const to = Math.min(total, xzCharPage * xzCharPageSize);
    const rangeEl = document.getElementById('xz-char-range');
    if (rangeEl) rangeEl.textContent = `${from}-${to} .. ${total}`;
    const pageEntries = entries.slice(from === 0 ? 0 : from - 1, to);

    grid.classList.toggle('is-list', xzCharView === 'list');
    grid.replaceChildren();
    if (pageEntries.length === 0) {
        const empty = liteShellEl('div', 'sillydroid-lite-shell-empty');
        empty.appendChild(liteShellEl('div', 'sillydroid-lite-shell-empty-title',
            keyword || xzCharFilter !== 'all' ? '没有找到角色' : '还没有角色'));
        empty.appendChild(liteShellEl('div', 'sillydroid-lite-shell-empty-text',
            keyword || xzCharFilter !== 'all' ? '换个名字，或清除筛选试试。' : '点上方导入或新建按钮添加第一个角色。'));
        grid.appendChild(empty);
        return;
    }
    for (const entry of pageEntries) {
        const card = liteShellEl('button', 'sillydroid-lite-shell-character-card xz-char-card');
        card.type = 'button';
        if (entry.kind === 'character' && Number(context?.characterId) === entry.index) {
            card.classList.add('is-current');
        }
        if (entry.kind === 'group') {
            card.appendChild(liteShellGroupAvatar(entry.group, context, characters));
        } else {
            const avatarWrap = liteShellEl('span', 'sillydroid-lite-shell-character-card-avatar');
            avatarWrap.appendChild(liteShellEl('span', 'sillydroid-lite-shell-avatar-letter',
                entry.name.trim().charAt(0) || '?'));
            if (entry.character.avatar && entry.character.avatar !== 'none') {
                avatarWrap.appendChild(liteShellAvatarImage(context, entry.character.avatar));
            }
            card.appendChild(avatarWrap);
        }
        card.appendChild(liteShellEl('span', 'sillydroid-lite-shell-character-card-name', entry.name));
        card.appendChild(liteShellEl('span', 'sillydroid-lite-shell-character-card-hint',
            entry.kind === 'group' ? '群聊 · 点开进入' : '点开看详情'));
        card.addEventListener('click', () => {
            if (entry.kind === 'group') {
                void openLiteShellGroup(entry.group);
            } else {
                showLiteShellCharacterDetail(entry.index);
            }
        });
        grid.appendChild(card);
    }
}

function buildLiteShellApiPage() {
    const page = liteShellEl('section', 'sillydroid-lite-shell-page sillydroid-lite-shell-page-api');
    page.dataset.page = 'api';
    page.appendChild(liteShellEl('h1', 'sillydroid-lite-shell-title', '连接'));
    page.appendChild(liteShellEl('p', 'sillydroid-lite-shell-subtitle',
        '填接口地址和密钥就能聊。默认走聊天补全 · 自定义（兼容 OpenAI）。'));

    const statusCard = liteShellEl('div', 'sillydroid-lite-shell-card sillydroid-lite-shell-api-status-card');
    const statusText = liteShellEl('div', 'sillydroid-lite-shell-api-status', '尚未连接');
    statusText.id = 'sillydroid-lite-shell-api-status';
    statusCard.appendChild(statusText);
    const modeText = liteShellEl('div', 'sillydroid-lite-shell-row-hint', '');
    modeText.id = 'sillydroid-lite-shell-api-mode';
    statusCard.appendChild(modeText);
    page.appendChild(statusCard);

    const form = liteShellEl('div', 'sillydroid-lite-shell-card sillydroid-lite-shell-form-card');
    const field = (label, hint, input) => {
        const wrap = liteShellEl('label', 'sillydroid-lite-shell-field');
        wrap.appendChild(liteShellEl('span', 'sillydroid-lite-shell-field-label', label));
        wrap.appendChild(input);
        if (hint) wrap.appendChild(liteShellEl('small', 'sillydroid-lite-shell-row-hint', hint));
        return wrap;
    };
    const urlInput = document.createElement('input');
    urlInput.id = 'sillydroid-lite-shell-api-url';
    urlInput.className = 'sillydroid-lite-shell-input';
    urlInput.type = 'url';
    urlInput.autocomplete = 'off';
    urlInput.placeholder = '例如：https://api.example.com/v1';
    form.appendChild(field('接口地址', '中转或官方接口的 Base URL，一般以 /v1 结尾。', urlInput));

    const keyInput = document.createElement('input');
    keyInput.id = 'sillydroid-lite-shell-api-key';
    keyInput.className = 'sillydroid-lite-shell-input';
    keyInput.type = 'password';
    keyInput.autocomplete = 'off';
    keyInput.placeholder = '已保存的密钥留空不改；填写则替换';
    form.appendChild(field('密钥（API Key）', '只写入酒馆原有的密钥保存位置，不显示已保存的密钥。', keyInput));

    const modelInput = document.createElement('input');
    modelInput.id = 'sillydroid-lite-shell-api-model';
    modelInput.className = 'sillydroid-lite-shell-input';
    modelInput.autocomplete = 'off';
    modelInput.placeholder = '例如：gpt-4o-mini';
    modelInput.setAttribute('list', 'sillydroid-lite-shell-api-models');
    const modelList = document.createElement('datalist');
    modelList.id = 'sillydroid-lite-shell-api-models';
    form.appendChild(field('模型', '连接成功后可从下拉列表选，也可以直接手填模型名。', modelInput));
    form.appendChild(modelList);
    page.appendChild(form);

    const connect = liteShellEl('button', 'sillydroid-lite-shell-primary-btn sillydroid-lite-shell-connect-btn', '保存并连接');
    connect.type = 'button';
    connect.addEventListener('click', connectLiteShellApi);
    page.appendChild(connect);

    page.appendChild(liteShellEl('h2', 'sillydroid-lite-shell-group-title', '更多连接方式'));
    const moreCard = liteShellEl('div', 'sillydroid-lite-shell-card');
    const rows = [
        ['fa-list', '全部来源与高级设置', 'OpenAI、Claude、DeepSeek、文本补全等全部选项', () => openTavernDrawer(liteShellDrawerTargets.api)],
    ];
    for (const [icon, label, desc, action] of rows) {
        const row = liteShellEl('button', 'sillydroid-lite-shell-row');
        row.type = 'button';
        row.appendChild(liteShellEl('i', `fa-solid ${icon} sillydroid-lite-shell-row-icon`));
        const labelWrap = liteShellEl('span', 'sillydroid-lite-shell-row-label');
        labelWrap.appendChild(liteShellEl('span', '', label));
        labelWrap.appendChild(liteShellEl('small', 'sillydroid-lite-shell-row-hint', desc));
        row.appendChild(labelWrap);
        row.appendChild(liteShellEl('i', 'fa-solid fa-chevron-right sillydroid-lite-shell-row-arrow'));
        row.addEventListener('click', action);
        moreCard.appendChild(row);
    }
    page.appendChild(moreCard);
    return page;
}

function refreshLiteShellApiPage() {
    const statusEl = document.getElementById('sillydroid-lite-shell-api-status');
    const modeEl = document.getElementById('sillydroid-lite-shell-api-mode');
    const urlInput = document.getElementById('sillydroid-lite-shell-api-url');
    const modelInput = document.getElementById('sillydroid-lite-shell-api-model');
    const modelList = document.getElementById('sillydroid-lite-shell-api-models');
    if (!(statusEl instanceof HTMLElement)) return;
    const mainApi = liteShellControlValue('main_api');
    const source = liteShellControlValue('chat_completion_source');
    const modeNames = {
        openai: `聊天补全 · ${source === 'custom' ? '自定义（兼容 OpenAI）' : source || '未选来源'}`,
        textgenerationwebui: '文本补全',
        koboldhorde: 'AI Horde',
        kobold: 'KoboldAI Classic',
        novel: 'NovelAI',
    };
    if (modeEl instanceof HTMLElement) {
        modeEl.textContent = `当前模式：${modeNames[mainApi] || mainApi || '未设置'}`;
    }
    const onlineText = document.querySelector('#rm_api_block .online_status_text')?.textContent?.trim();
    statusEl.textContent = onlineText || '尚未连接';
    if (urlInput instanceof HTMLInputElement && document.activeElement !== urlInput) {
        urlInput.value = liteShellControlValue('custom_api_url_text');
    }
    if (modelInput instanceof HTMLInputElement && document.activeElement !== modelInput) {
        modelInput.value = liteShellControlValue('custom_model_id') || liteShellControlValue('model_custom_select');
    }
    if (modelList instanceof HTMLElement) {
        const select = document.getElementById('model_custom_select');
        modelList.replaceChildren();
        if (select instanceof HTMLSelectElement) {
            for (const option of select.options) {
                if (!option.value) continue;
                const item = document.createElement('option');
                item.value = option.value;
                modelList.appendChild(item);
            }
        }
    }
}

function connectLiteShellApi() {
    const url = document.getElementById('sillydroid-lite-shell-api-url')?.value?.trim() || '';
    const key = document.getElementById('sillydroid-lite-shell-api-key')?.value?.trim() || '';
    const model = document.getElementById('sillydroid-lite-shell-api-model')?.value?.trim() || '';
    const statusEl = document.getElementById('sillydroid-lite-shell-api-status');
    if (statusEl instanceof HTMLElement) statusEl.textContent = '正在连接…';
    // 写回酒馆原有控件并触发其原有事件，连接逻辑、密钥保存、模型拉取全走酒馆本体。
    liteShellSetControlValue('main_api', 'openai');
    liteShellSetControlValue('chat_completion_source', 'custom');
    if (url) liteShellSetControlValue('custom_api_url_text', url);
    if (key) liteShellSetControlValue('api_key_custom', key);
    if (model) {
        liteShellSetControlValue('custom_model_id', model);
        const select = document.getElementById('model_custom_select');
        if (select instanceof HTMLSelectElement
            && [...select.options].some(option => option.value === model)) {
            liteShellSetControlValue('model_custom_select', model);
        }
    }
    const keyInput = document.getElementById('sillydroid-lite-shell-api-key');
    if (keyInput instanceof HTMLInputElement) keyInput.value = '';
    window.setTimeout(() => {
        const connectButton = document.getElementById('api_button_openai');
        if (connectButton instanceof HTMLElement) connectButton.click();
        window.setTimeout(refreshLiteShellApiPage, 1800);
        window.setTimeout(refreshLiteShellApiPage, 4500);
    }, 150);
}

function buildLiteShellMorePage() {
    // 功能总目录：新手按大白话名字找功能，搜索框按名称/说明/别名（含英文原名）过滤。
    const page = liteShellEl('section', 'sillydroid-lite-shell-page sillydroid-lite-shell-page-more');
    page.dataset.page = 'more';
    page.appendChild(liteShellEl('h1', 'sillydroid-lite-shell-title', '功能'));
    page.appendChild(liteShellEl('p', 'sillydroid-lite-shell-subtitle', '酒馆的全部功能都在这里，搜名字就能找到。插件功能一个不少。'));

    const searchWrap = liteShellEl('div', 'sillydroid-lite-shell-search');
    searchWrap.appendChild(liteShellEl('i', 'fa-solid fa-magnifying-glass'));
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜索功能，如：世界书、预设、api、主题';
    searchWrap.appendChild(searchInput);
    page.appendChild(searchWrap);

    const groups = [
        ['开始聊天前', [
            ['fa-plug', 'API 连接', '填密钥和接口地址，选模型来源', 'api key 密钥 接口 地址 自定义 openai custom 连接 模型来源 中转', () => openApiPanel()],
            ['fa-sliders', '模型设置（预设）', '温度、上下文长度、提示词', '预设 preset 温度 上下文 提示词 采样 top p 种子 流式', () => openTavernDrawer(liteShellDrawerTargets.preset)],
            ['fa-address-card', '角色卡', '导入、创建和管理角色', '角色 角色卡 character 导入 创建 人设', () => showLiteShell('characters')],
            ['fa-book-atlas', '世界书', '设定集与触发词', '世界书 lorebook world info 设定 触发词 条目', () => openTavernDrawer(liteShellDrawerTargets.world)],
        ]],
        ['聊天与身份', [
            ['fa-face-smile', '用户身份', '你的名字和头像', '用户 身份 persona 名字 头像 人设', () => openTavernDrawer(liteShellDrawerTargets.persona)],
        ]],
        ['外观', [
            ['fa-text-height', '聊天显示', '消息字号、字体、行距与间距，吉祥物大小', '聊天 显示 字号 字体 行距 间距 大小 font size 吉祥物', () => showLiteShell('chatdisplay')],
            ['fa-robot', '小精灵设置', '大小 40–120px、透明度；单击开导航、连点有反应、拖动换位置、长按进这里', '小精灵 吉祥物 大小 透明度 mascot 机器人', openMascotSettingsPanel],
            ['fa-palette', '主题外观', '切换主题后新界面颜色即时跟随', '主题 外观 颜色 字体 theme 用户设置 界面', () => openTavernDrawer(liteShellDrawerTargets.userSettings)],
            ['fa-panorama', '背景', '聊天背景图', '背景 background 背景图 壁纸', () => openTavernDrawer(liteShellDrawerTargets.backgrounds)],
        ]],
        ['扩展与插件', [
            ['fa-puzzle-piece', '扩展插件', '第三方功能：脚本、小白盒等', '扩展 插件 extensions 脚本 slash runner 小白盒 第三方 正则', openExtensionsPanel],
            ['fa-server', '后端插件', '服务器端插件管理', '后端 插件 server plugins 服务器', () => openTavernDrawer(liteShellDrawerTargets.plignins)],
        ]],
        ['高级（一般不用）', [
            ['fa-font', '格式化', '提示词拼装规则，新手不用改', '格式化 formatting instruct 上下文 模板 格式', () => openTavernDrawer(liteShellDrawerTargets.formatting)],
        ]],
        ['应用', [
            ['fa-mobile-screen', '安卓宿主设置', '应用更新、通知等（悬浮窗在小精灵导航里）', '宿主 安卓 设置 更新 通知 版本 反馈', openHostSettingsPanel],
        ]],
    ];

    const groupBlocks = [];
    for (const [groupTitle, items] of groups) {
        const heading = liteShellEl('h2', 'sillydroid-lite-shell-group-title', groupTitle);
        page.appendChild(heading);
        const card = liteShellEl('div', 'sillydroid-lite-shell-card');
        const rows = [];
        for (const [icon, label, desc, keywords, action] of items) {
            const row = liteShellEl('button', 'sillydroid-lite-shell-row');
            row.type = 'button';
            row.dataset.searchText = `${label} ${desc} ${keywords}`.toLowerCase();
            row.appendChild(liteShellEl('i', `fa-solid ${icon} sillydroid-lite-shell-row-icon`));
            const labelWrap = liteShellEl('span', 'sillydroid-lite-shell-row-label');
            labelWrap.appendChild(liteShellEl('span', '', label));
            labelWrap.appendChild(liteShellEl('small', 'sillydroid-lite-shell-row-hint', desc));
            row.appendChild(labelWrap);
            row.appendChild(liteShellEl('i', 'fa-solid fa-chevron-right sillydroid-lite-shell-row-arrow'));
            row.addEventListener('click', action);
            card.appendChild(row);
            rows.push(row);
        }
        page.appendChild(card);
        groupBlocks.push({ heading, card, rows });
    }

    const emptyHint = liteShellEl('div', 'sillydroid-lite-shell-empty is-hidden');
    emptyHint.appendChild(liteShellEl('div', 'sillydroid-lite-shell-empty-title', '没找到这个功能'));
    emptyHint.appendChild(liteShellEl('div', 'sillydroid-lite-shell-empty-text', '换个说法试试，如：密钥、预设、设定、插件、主题。'));
    page.appendChild(emptyHint);

    searchInput.addEventListener('input', () => {
        const keyword = searchInput.value.trim().toLowerCase();
        let anyVisible = false;
        for (const { heading, card, rows } of groupBlocks) {
            let groupVisible = false;
            for (const row of rows) {
                const hit = !keyword || row.dataset.searchText.includes(keyword);
                row.classList.toggle('is-hidden', !hit);
                if (hit) groupVisible = true;
            }
            heading.classList.toggle('is-hidden', !groupVisible);
            card.classList.toggle('is-hidden', !groupVisible);
            if (groupVisible) anyVisible = true;
        }
        emptyHint.classList.toggle('is-hidden', anyVisible);
    });

    return page;
}


// ── 聊天显示设置：字号/字体/行距/消息间距，独立页面、实时预览、本地持久化 ──
const xzChatDisplayDefaults = { font: 'system', size: 15, lineHeight: 1.45, gap: 8, padding: 10, mascotSize: 72, mascotOpacity: 95 };
// 心屿不变形：静态与全部动画已离线归一到同一画布 294x252、同一主体
// 高度基准 220、同一脚底基线，切换只换图，运行时不再做补偿缩放。
function xzSetMascotAnimScale(el, name) {
    const scale = 1;
    el.dataset.xzAnimScale = String(scale);
    el.style.setProperty('--xz-anim-scale', String(scale));
    const img = el.querySelector('img');
    if (img && !el.classList.contains('is-dragging')) img.style.transform = `scale(${scale})`;
}
const xzChatFonts = {
    system: 'inherit',
    serif: '"Noto Serif SC", "Songti SC", serif',
    mono: '"Noto Sans Mono", monospace',
};
function getChatDisplaySettings() {
    return { ...xzChatDisplayDefaults, ...(getExtensionSettings().chatDisplay || {}) };
}
function applyChatDisplaySettings() {
    const cfg = getChatDisplaySettings();
    const root = document.documentElement;
    root.style.setProperty('--xz-chat-font-size', `${cfg.size}px`);
    root.style.setProperty('--xz-chat-line-height', String(cfg.lineHeight));
    root.style.setProperty('--xz-chat-gap', `${cfg.gap}px`);
    root.style.setProperty('--xz-chat-padding', `${cfg.padding}px`);
    root.style.setProperty('--xz-chat-font-family', xzChatFonts[cfg.font] || 'inherit');
    root.style.setProperty('--xz-mascot-size', `${cfg.mascotSize}px`);
    root.style.setProperty('--xz-mascot-opacity', String(cfg.mascotOpacity / 100));
}
function saveChatDisplaySettings(patch) {
    saveExtensionSetting('chatDisplay', { ...getChatDisplaySettings(), ...patch });
    applyChatDisplaySettings();
}
function buildLiteShellChatDisplayPage() {
    const page = liteShellEl('section', 'sillydroid-lite-shell-page sillydroid-lite-shell-page-chatdisplay');
    page.dataset.page = 'chatdisplay';
    const back = liteShellEl('button', 'sillydroid-lite-shell-back-btn');
    back.type = 'button';
    back.appendChild(liteShellEl('i', 'fa-solid fa-chevron-left'));
    back.appendChild(liteShellEl('span', '', '功能'));
    back.addEventListener('click', () => showLiteShell('more'));
    page.appendChild(back);
    page.appendChild(liteShellEl('h1', 'sillydroid-lite-shell-title', '聊天显示'));
    page.appendChild(liteShellEl('p', 'sillydroid-lite-shell-subtitle', '调消息的字体、字号、行距和间距，改完立刻生效。'));

    const preview = liteShellEl('div', 'sillydroid-lite-shell-chat-preview');
    const bubble1 = liteShellEl('div', 'sillydroid-lite-shell-preview-bubble');
    bubble1.textContent = '这是对方的消息预览。字号、行距和间距调到舒服为止，长段落也能看清每一行。';
    const bubble2 = liteShellEl('div', 'sillydroid-lite-shell-preview-bubble is-user');
    bubble2.textContent = '这是我的消息预览。';
    preview.append(bubble1, bubble2);
    page.appendChild(preview);

    const card = liteShellEl('div', 'sillydroid-lite-shell-card sillydroid-lite-shell-form-card');

    // 字体选择
    const fontField = liteShellEl('div', 'sillydroid-lite-shell-field');
    fontField.appendChild(liteShellEl('label', 'sillydroid-lite-shell-field-label', '字体'));
    const fontRow = liteShellEl('div', 'sillydroid-lite-shell-segmented');
    const fontButtons = {};
    for (const [key, label] of [['system', '系统'], ['serif', '衬线'], ['mono', '等宽']]) {
        const btn = liteShellEl('button', 'sillydroid-lite-shell-segmented-btn', label);
        btn.type = 'button';
        btn.addEventListener('click', () => {
            saveChatDisplaySettings({ font: key });
            syncFontButtons();
        });
        fontButtons[key] = btn;
        fontRow.appendChild(btn);
    }
    function syncFontButtons() {
        const current = getChatDisplaySettings().font;
        for (const [key, btn] of Object.entries(fontButtons)) {
            btn.classList.toggle('is-active', key === current);
        }
    }
    syncFontButtons();
    fontField.appendChild(fontRow);
    card.appendChild(fontField);

    // 滑杆项
    const sliders = [
        ['size', '字号', 13, 20, 0.5, v => `${v}px`],
        ['lineHeight', '行距', 1.2, 1.9, 0.05, v => Number(v).toFixed(2)],
        ['gap', '消息间距', 2, 20, 1, v => `${v}px`],
        ['padding', '气泡内边距', 6, 18, 1, v => `${v}px`],
        ['mascotSize', '小精灵大小', 40, 120, 2, v => `${v}px`],
        ['mascotOpacity', '小精灵透明度', 25, 100, 5, v => `${v}%`],
    ];
    const sliderInputs = {};
    for (const [key, label, min, max, step, format] of sliders) {
        const field = liteShellEl('div', 'sillydroid-lite-shell-field');
        field.id = `xz-field-${key}`;
        const head = liteShellEl('div', 'sillydroid-lite-shell-field-head');
        head.appendChild(liteShellEl('label', 'sillydroid-lite-shell-field-label', label));
        const value = liteShellEl('span', 'sillydroid-lite-shell-field-value', format(getChatDisplaySettings()[key]));
        head.appendChild(value);
        field.appendChild(head);
        const input = document.createElement('input');
        input.type = 'range';
        input.className = 'sillydroid-lite-shell-range';
        input.min = String(min); input.max = String(max); input.step = String(step);
        input.value = String(getChatDisplaySettings()[key]);
        input.addEventListener('input', () => {
            const v = Number(input.value);
            value.textContent = format(v);
            saveChatDisplaySettings({ [key]: v });
        });
        sliderInputs[key] = { input, value, format };
        field.appendChild(input);
        card.appendChild(field);
    }
    page.appendChild(card);

    const reset = liteShellEl('button', 'sillydroid-lite-shell-secondary-btn', '恢复默认');
    reset.type = 'button';
    reset.addEventListener('click', () => {
        saveExtensionSetting('chatDisplay', { ...xzChatDisplayDefaults });
        applyChatDisplaySettings();
        syncFontButtons();
        for (const [key, { input, value, format }] of Object.entries(sliderInputs)) {
            input.value = String(xzChatDisplayDefaults[key]);
            value.textContent = format(xzChatDisplayDefaults[key]);
        }
    });
    page.appendChild(reset);
    return page;
}

function buildLiteShell() {
    const root = document.getElementById(liteShellRootId);
    if (!(root instanceof HTMLElement) || root.dataset.built === '1') return;
    root.dataset.built = '1';

    const homePage = liteShellEl('section', 'sillydroid-lite-shell-page sillydroid-lite-shell-page-home');
    homePage.dataset.page = 'home';
    homePage.appendChild(liteShellEl('h1', 'sillydroid-lite-shell-title', '聊天'));
    homePage.appendChild(liteShellEl('p', 'sillydroid-lite-shell-subtitle', '心栈 Lite · 点一个角色继续聊'));
    const searchWrap = liteShellEl('div', 'sillydroid-lite-shell-search');
    searchWrap.appendChild(liteShellEl('i', 'fa-solid fa-magnifying-glass'));
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜索角色或群聊';
    searchInput.addEventListener('input', () => {
        liteShellSearchText = searchInput.value;
        renderLiteShellHomeList();
    });
    searchWrap.appendChild(searchInput);
    homePage.appendChild(searchWrap);
    const list = liteShellEl('div', 'sillydroid-lite-shell-chat-list');
    list.id = 'sillydroid-lite-shell-chat-list';
    homePage.appendChild(list);
    root.appendChild(homePage);
    root.appendChild(buildLiteShellCharactersPage());
    root.appendChild(buildLiteShellApiPage());
    root.appendChild(buildLiteShellMorePage());
    root.appendChild(buildLiteShellChatDisplayPage());
    root.appendChild(buildLiteShellHostPage());
    root.appendChild(buildLiteShellFloatingPage());

    const nav = liteShellEl('nav', 'sillydroid-lite-shell-nav');
    const navItems = [
        ['home', 'fa-comments', '聊天', () => showLiteShell('home')],
        ['characters', 'fa-address-card', '角色', () => showLiteShell('characters')],
        ['api', 'fa-plug', '连接', () => openApiPanel()],
        ['more', 'fa-layer-group', '功能', () => showLiteShell('more')],
        ['floating', 'fa-circle-dot', '悬浮窗', () => openFloatingSettingsPanel()],
    ];
    const armNavAutoClose = () => {
        const onOutside = (event) => {
            const navEl = document.querySelector('.xz-radial-nav');
            if (navEl?.contains(event.target) || event.target.closest?.('.xz-mascot')) return;
            document.removeEventListener('pointerdown', onOutside, true);
            if (getExtensionSettings().liteShellNavCollapsed !== true) {
                root.classList.add('is-nav-fading');
                window.setTimeout(() => {
                    setLiteShellNavCollapsed(true);
                    root.classList.remove('is-nav-fading');
                }, 260);
            }
        };
        window.setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 60);
    };
    for (const [key, icon, label, action] of navItems) {
        const button = liteShellEl('button', 'sillydroid-lite-shell-nav-item');
        button.type = 'button';
        button.dataset.nav = key;
        button.appendChild(liteShellEl('i', `fa-solid ${icon}`));
        button.appendChild(liteShellEl('span', '', label));
        button.addEventListener('click', () => { action(); armNavAutoClose(); });
        nav.appendChild(button);
    }
    nav.classList.add('xz-radial-nav');
    nav.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    nav.addEventListener('mousedown', (e) => e.stopPropagation());
    document.body.appendChild(nav);

    // 箭头折叠按钮固定一个位置（导航栏对齐左下角，箭头在导航栏右下边缘）：
    // 展开时向左、折叠时向右，位置不变，点它切换。
    // ── 3D 吉祥物悬浮钮：点按展开导航、连点连招、随意拖动 ──
    const navToggle = liteShellEl('button', 'sillydroid-lite-shell-nav-toggle xz-mascot');
    navToggle.type = 'button';
    navToggle.title = '点我展开导航，拖我换位置';
    // 多方位原图交叉淡化：正面/左右3/4/左右90/背面六图同画布(430x600)、
    // 同主体高、同脚底基线，按 yaw 角度在相邻方位间淡化切换。
    // 原图质感保留，不做 rotateY 纸片翻转，不缩放压扁，不变形。
    const XZ_MASCOT_VIEWS = [
        { yaw: -90, src: 'data:image/webp;base64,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' },
        { yaw: -35, src: 'data:image/webp;base64,UklGRgSEAABXRUJQVlA4WAoAAAAQAAAArQEAVwIAQUxQSEYhAAAB8Idtu2o7zf/dz3jG2nEImkCgxeHFGyjubsUKdW+RlhanjlcpWqHUBXett2go/ha3Gi8heFpKdK/xjOf+I8neO3uPNefIRyNiAvD//b8kUERjWIRgyp67H3D51Qtee/UTzFzQ+dTV11591dU/3GPPrRYVNIpUN9EYsGDfegecfvrpP3/6yVe5mPPTfzz99NM/td4KWDCo1jPRqACwwvJ7f+7Op7jonLMt0gfgttCcuchX7vrOhyYvDwAxhgomUQEgbn/U72fN4oI5pZRydi7ubCkl44Kz3/z1YdsEABq1aolGAKN3+eZlz3HBnCxzuLulxAUfP+vEdQGISqUSDQDGf+zbz5Kkm7lzpLqbOUm75KidAUiU6iSqAPoOufbvJD1Z5sjPyUjy1s8sDUBVapIqgNEfuX46yWSZxXRLTr582wnLAYhSi1SAcbtd8CzJnDJLa0ZyxsWHRiBKBRIFsMfxfyVp5iyym5H870+sAgSpPEGBcPBdJD1lFtwtkzPPXBlQrTeiAZj4pafInDKLnxM584rJgIQ6Iwpg819MJ7OxN7qRr16+LRCkwigQd73SScvsnW4kL5oKqFQWBeL7HiJpzt7q5uSlk4BYUwIQ3v8IaebsweZ89aqVAa0lQaEf+m/SMnu1ka+dDEioIRKBzR4iLbOHeyLvew+gUj0U2OBio2X2eDfy+qlArBsSMOGLr9MzG2A2+i+XQQgVQ4EDHyCNDdHI6ccBsVZIxJgLyORsjom8dW1IqBIKvOdZWmaj9MQ5RwGxPkjEyt8kjY3TyN+ui45UBgXeM4M5s4F6l9PfCYSq0MHYr5CJDTWRFy8LlWogEdvfT3M2Vs+cvjWglSAAR81ml402ce4ZYxCrQAcrXkgaG24m798GQVpfCJjyKLvOxuvG9BEEbXkROPk1JjbinPkjQFtdxBpXkpkN2ROnbQCV1iYRu73ArrM5G/sPg4SWJoKjSGOjNvKqDmIrixh1OS2zYXvmY1MRpX0FLP1bGht44r+OB6RlBcXe/8PERp7J08YitioFziSNDd0T71kanRYVscz1zJnNvcs/T0VoTYq9H2NiozfO/xI0tKKgONSY2PCz87uAtqAI/JDZ2Pg98Y9TEFtPxOq/pjnbYOKzWyFKq5EODv4HE1uikR9ECC1GAj5GJrbG7PycQFuLIl7InNki3TltI3RaiiLeQHO2yy5f3ggibSTibY+yy9aZ+K/jA7R1SMQWM5nYQjP5p7HQlhGAL86nsZV64r3bo69VRCx1C5nZVhPn7oQo7UGxwt1MzvaaOOcUILSFPuz+ChNbrZPnTkRsBaLYvZ+JLdcTH5uM2AKC4Cvz3Nh+E/95CGLjC5Bv051t2OiHQqXZKcbfzK6zHVv2HyFIk4tY83EmtmbPvBiqza2D989hZpvu8hJAG5r04f1kZrtOvHkdxEYmAe+jZbbtxOnrIDYwkXA+3dm+u5yxDmLjkoArmJ1t3Dh9HWjDCgFXsp8t3Th9bcRGJUGuZJet3fjCOug0KBFcwcQWb3xhHcTGJFGvYJet3vj8QQhNqQ9Hs58t38j9oc1I8T5L3vaYjVMRm1DE++jO9p/tubWgzSdiKs1ZAzOnrw1tOgErPeHGOmh8YR2EZhN05aeYWQuNzy8TQqPp4Ar2sx4mXgqVBqM4h13WxC5/gdhcFLvTWBcT34PYVIJOmZtzZfBku0MbiuIWGmtj5jOTNDQSxUk01sfEW9DXRAI28ewVgl2eCm0eEjsPubFGeu7fHto4FD+nsU5mvjg6hIahOICJtdL4O8RmIUGepFULGo9EbBQRpzOxXrr9Zy0JDUJk8mz3isHE30hsEIoLmFg1E4+ANgYN2zKzbrrNfquExoDfuVUOGv+I2BAU78nG2umZe0EbQriH9YPZn+8L0gQUn2JiBTV+GdoEAh6g1RC3tIaE3hfDYWasook/hvY+wZOsJO79a0nodYr39hsrqfHH0N53J6sJfd5aEnqbYstkrKaJP4L2toizmOqJ25w1oL1MQt8zzPWEiT9G7GUq76Gxonqev6aEHhZxlndrChN/CO1dIsu+4F5V3OdNgfSsiENorKvGoyT2LMWVnqrL0xDpUYKJr9MrC61/W2iPijjEE6sL/6i9SnEFrbq4d1dB6Ekiy/2bXl2Y/CxoT4o4lMb6mvm3UdKTFN9kqjA0vltiL5JRTzLXmOTXQXuQYhPPrLHur0+E9KI9aVWGiZ9H7EHh50x1xvjAqNBzBPI8c51xzl4a0msUb59rXmdo+VjEXhOxHxNrDW+F9p4T641z5ooiPee6esPMraG9RcJSjzFXm66fi9hjsLzRq03mM6OktygOSsZ6m/NUaE+JOJqp4hg/idhb5KTKc1cMPSVgGq3iON9YGtJTxj/BXHGYbE/EHhKwPp1Vh2f2FMUBzFXHeJtoD+ngbKaq45y9CkLviPhe5WHihxF7hiA8x1x3jBdBe4hWn8zHRXqGYvtkrLx53gbQ3nEwq0/i5xB7RcTFTLXH+FBHpGf8ov5kvhLQK8LYe2i1hzZ/H2hvECw1n159Eq9A7A2KXfszq2/m0+NDb4j4BFP9ceY1IT1BcWYNYvKjEXtCwL20CmS8Q0IvCFhzNquwz18N0htYhzMPgvaAiI+6VaHE86TTAzr4KlMVynwEIuUTTGOuQsxpKkL5IP+sRcYjRIun2KZrrMOJVyD2gO1ZizKfnyxSvg9XIyZ+ALF0ET9jqkZ+EbR0YfSdtFpkfBihcIIxs+m1iG47Q8um2GFeZjVO/LHEskV8gKkeZT6LwkecXJM8z14foWiKO2j1iIlfQCxZwJRZrMnGh/pC2dZnVXbOWR5SsIjjvVuTmPL7EAumOIt1yXgttGAY9SxzVXK+uYJIsRRTc2ZdNr4fsVgRn6FVpq6fDy1XuIKpMmU+20GpBZ0Z9MrE7DtAC6XYbF5mbU48C7FQEYczVSfjrRIKpeHXtOpEn7c6QpECJs+l16fEYxALtV72CmW8U0ORIj7PxPrs7K6BUCLB/cwVionHSCyQYoNuZo3OvB2hSDuwTrnPWBpSnoivMVUpGt8JLU+Q25jrVPLvSCyOYKl/0etU5sMiUpqIvXJipba0ObQ8n2C1SjwMsTzX1qzfxtKITHiOuVY55ywHKUvAxtm9Wnn/BghlifikJ1brxKMRy6JyDqvWcaUJeIBWr4x3IBRFZIXpzDXrsVFlCdiazort3BihJB2c7mkJSpQfsmolnoJOQQT4J3PdOrcoAZNfca9bZxZFsQ+NNdv4ew1SkoMqV+YMoCARlzJVLfeXV0IoyWWVi8b9oMUQmTiDuXbtWRIsP5deu/YqysQ3l6y8ZY4vQYk4jIn/55bEHyIuUblqCctlS1iuXMLy0yUqxn2hS1T2XMKy1//WsmdRPlHB9ivKUbXL/aUVEYoRMHV+9qqVOQOQYggmvMm6ZfxV0JIsP6tyJZ6BDkoyt3p9pygy8UXmqpX9vdByIOISpqrlXB+hKNfXLfd/rSFSEMUJtJplvA8BRdnJq1biKRLLcgAr19EoSsBqr7tXrJy3RyiJAM8z1yvn60tDSoIYrmCqV4m3hIiidnAMrWZdiMIEbEivWQcUqFuv3N9cGaEsCPoYrVYZr0NAYRU/ZKpViRcglibiw/Uqd/eElkaw6hx6ncp8CoLixnArU50yvxhaIHylVmXug1iiPbxOZT4SA8orWPoVeo1KPA2xQFBcxlSjcv/G0BJFHFeljL+CosQBa3a9RvkHJRYJisvdqlP25yMKHXEA61PiudBCiSzzBr0yub8xRUKhEPENpsqUeD0UpVZs1rXKlPNOBYPoM56rkvkdUJQ7ymG0qpR4FGLBBKOe8lyRzKeNCVIwRHyJ3ZrEDyGi5EHWnuX1yPxPoii74hZaPeIOKN+e9ch4CRSlD5hGq0Oe56yAUDzFbp7qkPEYKMofcDetBmV/VlV6gMp287LXHzduj4BeqLiQqf4knouInhjCavPNa4/5k+M19AYojmGqPG55Zyh6pKj+ya3uGM+HomcqtmLdMd6FjvQOKG6gVRzP3bUQ0ENFJr/hud50+XEoemrE+9itNomXQ9FjI66jVRrjTaM60muCrPy6eZUxvjQGgp6r+ACtxmTOnCqK3isR19Pqi9trm0HRi0NYZbp5bfEuD0UHvVmxPbuVxRNPRge9OuKztLpiPBmKni0qt9JqSpcnI6KHB1nqX8z1pJ/XooOerthhtnstSfzKxCi9DYod+pNXEU88BQ2wg1PZrSKJp6AjvQ8dfIvd+uGJpyAKGqBEnMdUOzJ5CiKaoejox5jqRubsLyGiKQaZ9DhTzUicuTkimqNixceY6oXxpbejgyapmPQYU61IvGV5KJqlYtLjTFUiG6+JUDRNxYqPMVUII8+CBDRPxaRHmKpD4nP7QgVNNGD8OUx1wZ1/WRMRDTUAZzN5RUjOn0RENFaJOJvutcAz574TEtBgRbHfHKY6kMifrouAhhux4xymCuCZMw4AFI03YtM7mLztJfKS5aABDVgx/kYytzrLfP5QQNGMFTipn9becqJ/bSVEQVOWiM2eZ87tLBt5yzaAokkrlvkpmVpYTuTfjgSioFkH4OBnmXPLykY+fcQ4BEXjlojJF5Eptyg38ulPjwUUjVyBHf9MJm9JOZF/O2s0EAUNXQLGHP4MaW0oG/nq4eOAKGjwCoz73nyatR3L5FOfXgtQQbOXCKx3MZmtxbg5+dejRgNR0PwlAvvfRmbzdmJG8uZdxwExoB0GAQ64i2Ty1uGJ5Etf3xyACtqjCrDvTXNIy23Ck5G89YPjgKCCdqkCrPejOWSyluCWSL78jS0BREULVQXW+tQzpKfc/MxJvn7ZoSsAQQUtNSgw9pBfkzTzRpdJzrz6XcsAiAFtNkQAu5z/DEkz96bm5JXbrAhAVdB2RQMw6sPXZpK0lJuY8aI1AWgUtGNVAJt94MZZ80h6Tt60PE/bEH0BLVo0AFhxpfd+/TGSNGtWdL5xFCAtCkCICgC6yX4/foGN28hT+6CtCoBIjAAwcaeb6M2K3uWfl0anZS0oIfZhu7tyblhk4iN7QKV1QYHPk87mbeyeAISWJYrRP2bObOLZeWEftFWJYIcn2XU2c+/y0bcgtiiFHkUam3viX98GbUuiWPZmWmaTN+YPI0orUmDLF2hs+Nn5YYTQghRjT5tHY+N342UB2noU295DZrZB47UToe0mBOzdz+Rsh13evyZim1Hgu3Rja0x8dWPE1iIdrHI36WyRxle2QZRWIVFFVIAA7PQsk7NVZvJzgLSHoFi4RvSdQxrbZs48eQy0JQQFlv7k9x+Z9u4VgI0eZ85sn5545wRoC5AgwNt+8hwXfO2ML85kl+008eldEBufAtjwYiNTyjmTZGZbNc7ZGdroJAJhy2ld0jIX9JSc7dWYvoUYGluIgBz6IEljS3bnuYAuQpqVKDDltPtIz87W7Ik3TEYniKgGQFWaUgjA+t9+ncyZ7Trxyf2w8D4A0EYUArDaFTPJlNm6E/3Lb5s06cCf3/3EQxfuPQESGk9UYIvr55HJ2cazk3PmcOHP7QdEaTQhANveQNKcbT2RzGY5WyZ/syagjUUUwPuuJmnOFu/uXHg2vnnkaARpJBIA2f8PJI310Mi/bAdo8xAFRn/8YacZq6In8pdTAG0YAejb8XGSxuqYnTOPVag0CUXnwLtIy6ySRv7uHUBsDCLY8i+kZ9ZKz+QVKyGEZiAivyBTZs3MiS9/AVBpAKLxaubM2mnkXRsC2vs6+BH7WUE9sf+kcQjSw0RjVKzriXXUyL/uDsReFRQLrvcrt0pCT+Qty0BDLwoB0C1/cfmdic56mjOf+DAQpddoBDb59nNcMLOqGnnd5kDoKUGBNS4iyZTMWVmzMZ+s6EjPkAjscM6bdMuss+a8722A9IgArHo+SWPF7fLVT41F6AUS0PeR15iTs+oaefdSCOWLwJZ3k4nV1xOfXA1aOIlY4SLSnDW4y2njEYoWgP2fZc6sxF1OmxBCwSKW+hFprMeJ0xRarIhNn2POrMmJX5+IEIokER9+lV1WZuP0A4FYIAG+QGZWZyN/vBZEShMw/gymzArtmXM+LaJlCZgwjYmV2sgrAmJJAibczS6rtSc+uD6iFEMw/i4m1uzEVz4JSCEkTryLiXXbyM+NEi1DxDXssnbnxFvHQksQ8TkmVvAub90QceQpdqKxiifO2g6dkRbCqi+Z1zEmzt4ecYRF3MzEWp45e3vEEaX4MBPreeas7RBHkIQJM3OuaMyctT3iyFF8l8aqnjlne+hICdjQzesaM2dtAR0hqlczsbYn/mWMyogQrDDfvbox8Y9QGQmKL3pihU88AXEkhDFPMNc4Jm4LHQFYi5Xe7fmVJYyAI2h1jonXhDgCHq92TNwNOuzG/J251uX8xNJBhtvOnlntjSchDrcPseJlmzEGMsxuoNU7Gs8UHWaXVT33tBJkeN3OXPGY8ocQhxfrvvH2UWF4ed0juQ6WpLhvM8xY+Y03D7O/0wuVvY5k/k/f8LqEViTPZG4P7gVjtt2H1/VlcvJR0tpCJr1kHGa/KFLm7INxyN/YzW3AE7PRS3bw8NqbuTzGOTsiYtXHSbfGl8kHN9nkNeZiGS8dXnsVKHHuTuggYvSnH2Tjd86+YHlg327yUmXeOrwmPMdcGOP0HdEBEADs9ru53uhyvndrQDvYn1YqksMLj5amn7dPhGJB0QDcS2tyxo9jtAAdfJ+pWD685JueimK8YxwUi1QcnzKbvOc3doYCEnEjU6k4vLAlvSBu/M44BCwyYFI/vdHR+MxEFSCEt/4j5yYgo59lLkY2nggIFilx1LU0NvzEmxABKPageQNQfI2pDG6JPBF9gkVHHMvExm/cHgqgg4+x60Xy4SWy4qvuJcgkX9wGigGGsPIM8+bn+aWVQwAQ8RlakTi8EHEJUwGcb974tbdAMdAOrmBiCzTeAAUgMdxAK0/mn4aZYhuaj7jMB6cACBhoxKFMbIWJH0UEEGSp12nFMV43zBBwMW2kuc3fAp0YMFDFhrPM24EbN4ACUEx9nbk02U8abhKWm5V9hHV5JjoYuMRl7qGxJWZ/emkVAIqpr6ZcGu423KA4mmlkJT4qKoNQnMcuW6Pxh1AA6OCD7JbF/c3Nhh1U7qCNpMRnVg0BAw9hw/8kbw9M3AcKAB18makomU9hJKzzn+QjJ/GvqyJgkIrbaGyROfdPQQAAxZfZLcsTMvwQsT/TSPEuH10FikEq3p0TW2Xmn0epAEAHp9EKYjwMIzHibKaR4c7vjkLAICWMf5G5XdB4JnQBifEB5nKQa44ICfFRppFgnP9ZIGCwiqOZ2DI92WZQAFC83a0YmY+OCSMBIaz4GNPwM87cAyoYtOgjbm2DxodHqQBAxG9ppUh+JuKIQMCKj7I7zDzxz1MQMfiAjZKzfWauD11AsWXXvBA5b4owMqCY9DiTDycjTxkFxRBGnMbUQpL/YmGI+AZTGcwf6wSMVMWka0gbNp44cx8gYGjObyXGRyALER39eLYiJL4LOmIQgNPmMA0PT+TN60MFQ3R2y0HAFjQvgPEaiRjBErH1XWTyxZYz+bdDAyKGuK0k/yl0YYj4HM0LkDZEGElAxOgv9ZMpL5acyOfPWBESMHTfaSPu+b8GAMXnmUZc4lVQjHAF1v/+PNLyUFnK5MNfGAMohl5xnFn7MP6lT2VRiLiFaYTl/OK6IYw0iAIb/Pg50s3cB+Sek2WSDxw9GoiCxSn4q1vrSDwZEQOUOPEe2sjqci9EFDAoMOGoJ7lgSrbwlLjQ287ZPgAqWLyKDzG3jjxnQ+hAoFj3r24jKfFkdFDGoIBud/hv587jQG3ew5ccvBMARMHiFsVdtJbhfClCBoSIbed5HjnG+zoqhQAkAsDklT564t333nvvvffce+5RG01WABJVMAyjvCenlmE8J0QMMmK3fqaRkjl3MygKKhoDBh1VMUwDVphr3irc5kxGGAw62G0ebWRkzt0ZitKKxBgWrjGIYBgrzqO1ii6Ph2LwEbs+yjQSMufshIgGKWHsw24tosvbgsoQIGLCNKbhZ5y3MyIaZcAa7rk1JN46JgiGVDHqy+zaMEucszM6aJiKQzxbS+jnrWMQMMQi+AJpw8mNd6wHReNUHEKmNuCJt41FwJCL4tD/pudhY+TV46FooBF7PUY3b3pGnjcWAYtToZeSyYdFTnzzJCCgkUYsc66T5g3OzfjyYYBg8UZgm0fJlBdbNvKat0IFDVWBzS+fT5p5QzOS16yFjmBxi6Lv8DfJlBeLZfLx9ygUzVUCsNrJr5BM5g3M2P+nA4GI4ajAGt/7B0nzofFsTj5y7DggoNEGBVY89NL5JK1xZU7bBUDA8JQIjP3aIyRzMh+YW0ok+YdPAYhovKIANjj+9kRvWMYvAEExfIMCutVXXiZJ97RId5Lsf+LsHQFRQRMWVQDrfI+5URlvQFQMb4kAlnnnMb+ZzQHPeuC0T63eB4iiOYcowFm0RpWmBsWwF1UAeOvUTU845+xzzjnnnG9t87a3YsGoaNiqY1613JyMN0MxIkVjwCBDjEHQvBWH0hqT59dWkTAyFgwhxEVqCGjqih/QmlLiaVC0fAnxGeZmlPmX0VHaHlS2YdcbUZf7Q9H+FZ9mtwkl/hIRNVDDDUzNx/J9E1SqgIR4I1PjSdwFEXUwBP0zU8NJ/LlE1ELFRq8zNxrzx1cMUg2gmDqP3mDcfTMoKmIHH+1ac/HUfQ8UNTHIIbPcG0s/P48OaqJiM9LZVLu8rK+DqhhwXU5sqsbLIFIVAtazzKaaeRmCoCpGfI6pqRjvlD5FXdRwDa2pJB4HQKUmCOLL9KZCzn3q62ujKip2nG9stPncZYLUg4j9mRqMZ8u8HUEqwqmNhqT3c39oPdA/NR0mv0ljLRAsO4vecJxvLAWpBIq9c2bTzWkXaCWIOIap8SR+BrESKL7WiI6sBjL2WebGY/wdQh0I2JTOxuucuzpCJdi8CZHctBJEnM7UgJJ/AZ06ID9sRrwAsQYI8BxzA8r8e0QNDFjxFfcGRMs7QiuAYj8aGxF3qgQHNqTEbyFWgIhLmBrSJTVAZLmZ9EZkvE60AmDi3IbknDUZ0voU70jGZpz8PYitL+IwpqbE4yuAynm0hmS8Hdr6Au4pTlq4L1gcbX0iK82gF6bk/VMQWl7Ahiyrc+73zjrrrG+cddLGm2yy8Xaz6SXJPBDa+jbyshh/j4GO+k9Z+nkyYsvr4BSmwvwmjo6d2IkhaFjuzbIYb5LQ+k4vzu1QLFywTGEy/4q2L7ibVpgLC+Y+ayOEdgf8D3NREt+JWCxm7gxtdYpt+42F+eAAoOFGpsJs3fp2ZGn8kIFE/LAwiachtrqIM5iK4pw5EbIoxd60ohh/E7XlXVycf48f2O6Fcf57HKTNhdF30grz4iB2tNLMXK7VCZaaQy9K4s8QsWiB/p25JEz+LsQWF7Dam16aHw8CL5SG7S7i40wsWZDf0ArzsZb37vL8ckDo4FSmohh/K9riFN+nleYbg/lmYZzzVkVoc9NKY9wWOhDFtsyFyVNaXbi9OL7jwALWoxeFyT8EbW0BayYW1rjbYDYqTZdfRmxxa7Gw7q+uhjAQhFEP0QpzjLS5DUuT+SwGGXBfYRIvhLa2iJPYLYvxDpGBKa4tjPsLS4u0NcW5penyC+gMLOLjTEVh5rbQtgZ5hrk0Xx3cMcXxTVscnihN4mGIA1McZFYW42cRW5pg/D9LQ66OMDDBMnPoRUm8qLUpdmJmadcb3KR5xflRaG9blcfWHtwKswvjfCFC2tpBpTHeFxWDjOFGprL4zMkI7Szip0yluRmDw/WFYeK7ENvaj0qT+DHEwSiOoJVmn/Z2UXk+MhR7l+fstqbhsvIcNhS7puL8pqUJxr9OL4r7nHUQBiPoPM9cmFtCLeLsCZAheLEwzjmTESrRjKVlcBKfKE53lbY2oTSJFyNi0BHnMBVm/vItTca91sRo+WBoGwtY5t9eFuOB0MEFbO9elsTPIrYwiXoHjYXZc2imsjhHtjLFSTQW1f3fkxAGJ1jzX+5FMV4HbV8hbDg3eVnMr4FiCAUP0wrzCEL7UtxGY1kTvyCdoQjyy+LcL+1L8e6cWFb3WauJDEXEMUyFuRetS8K4F5kLk3g2FEOp2LGbvSSZT45tXRFHM7E4H5M4JAGTMotC5xYILSvow27lOQZDI7Lcc8wlcX/trSLtKmD95Cyt8XaEIYHiWqaSGB9AQLtWOYdWoHtliCKOKM2t0rIEeIG5QHdiiAKWf929IImfQWxXAZNecS9O5hPjRYZEZZO5mUX5XNtSHEhjeZ0bIwxJxDeYCuI5bQdtW7uVyTcYmiCrvOG5JJ62aF9HlIkbDk3EZ5hY0sTPIbariBuYeoeMftCtMEe3ryt7SMB2dBbmuPZ1VaE2GpKIcz2V5sha9F9DIej8jbksxkugdWjLoZHp5XkUoQYlfhWdwQVsNS97ae6rRV8bCsWBNJbmgaq17xKW/f63Kvr89RGWpHCzSvTVnvG2KuTcEmFJiv/X0Oy/xIKbDs3uSyhynr6cyOAizmCqP1eXKPEYKIbiphp0qZcn8Z8TggzJlfVH8R5aYbzLOWsjYEiuqj8B683JXhQjH9kCgqG5qUC+actCwP20gqTM/3yjg4Ah+maB+Pa2pbKLJS9ETk7+ZjVAMbSK3WmFyXx+OZF2BcV5NC+Am5H83h5AFAzZ/sUx/wMCWrZ08AMy+chyyyQf/tqWQAgYcsV+xUk8SmLbAhQHzCZTHimeUybZveogBVSxGBX7libnlydJaF8IWOv7s0ma+XBzs0SS0+84eDUAMWCxKg4qjHe5PyLauAJrfPMxkkwp+zDJlpKT5KxHL9x/IoAQBYs5YJP+7AVx45egaOdBgbjN1347jySz55RyztnzwDx7XmhKOXOhb9zyo0NWDQBEAxa/CO6lFcMT+WUoWnuIALDKkV9+4N8ccLK0cEsc5MN/OO74HSdhwaiC4RlkY7qXwRP56g6IaPOiMQDAlM032/z0C/85Y8aMF2dwwHnGizNmzHhhxl/OP2urzTfGQlVjEAzfgPcyWwFyImeduwoUrT/EKFhop6+vb1TfVvu/Y/+Fv2P/TftG9S2IhUqIUQXDXfFeMuWR5WbkG99aHVDUwaCqMWJxxqgaMEI7eN8M0rKPEM/JSD5zweqACqqiLFTjQIMsEiNasdyx95K0ZD7M3FIiyZnXfXQ0EAMqeQDGv+uu2STpyXIeBp5zTslJsvuP7+29EgANqOcSAazwvrOnJS7o2czMhySbmeXMhfdP+8Zh640BEFRQ10Wx4BqbnXLzU89w8f/rqafvPv3kTVbHglEFFV4kxoAFdedDr776mqun0wflfPDqa666+oN7rA7BgiHGIPj//q/VVlA4IJhiAACQzwGdASquAVgCPjEYikOiIaEiJPDbAEAGCWVu4XHOVcgMcAIefX3+ChRXt+D5V3JPd38q/Ffr34bbujmf/D5mvT//P/LX/Rf//6df+H1u/r3/3e4f+sf+x/yn40fSb/m/9T/a/Br/Ff931S/1H/T/+X/Fe876Zf8p6hP9k/w3W2egP+xH//9or/x/t38MH9V/4f/j/2PwL/0P/A/9j89vkA/+fqAf/jjC/2P/BD9UPnJ8X/qP99+Tn6uez/5H95/uvzR/dDSe/m/5w/j/471Q8MfzX+r9A78m/pP++/NX3/PvfF/3n/cf+X/T+xB7bfc/9p/gvyN+HX6z/k+n/71/rP+Z7gP6w/6T7ivar8Uj0r2Bf5r/R/9L/kv8//6/859Nn9n/7v9h/r/3k90n57/o//B/qfgM/l39Y/3f9//03/p/wH/////3X///26/uV/7/c2/VP/aFiLco7HzWdSR+Ku0wZitup5ApvL8MqBdudnXYd7GcLlYJE+KO3KOx9MjzTUbGbDdzYzEIdv//z3j/7xz3/qzMCn9cL8sf1yRgB/MqRn8UCU3uCjCv3hLv0Vo3TB1EElMW5R2PpkeaCF8Tvk0SErA22x7+w2OZOyNrP6+BcWDDkdmdbQynXxDkerLrQC47pHpo6DAQzb08w9jhZ/QMqhiH0yPNNQJtEhO6eFb6lYyg5GfbW8ybQZpKZBbTSLfa+WsXQ0zbGQnUXGAKPK8HpmHxbzJcrwnpasPAQLiipyRD6ZHlCxEeqFoKiz0o9WQlCC7t3w1/2PDDNvBMHcGUJWz/KmDg+M8dptIXJQcC4RFPzFA+mNqw5Tqjezf/nsQH1GyjNO+XkPDFWrDAJNsAnrsPTrSS+pBkjAkfqMrb7mDUZN9phyewuT5zgxiHLh6ylthLgrhnYcTgcUUYVsGUP9uITyqWmKpgq4R33UMJc90xEmFKss2DOIAj2mlV1pvhveuXpdesdWwoOszBr78tMlljPqPSWPveqFQc4CdCNQNn/BdjvAFv3yzJ/cxq+KU0SAHW0MdsK55g+x6R2Ppkb/vmnvY6tSt+gl5C2nNJv+ygBdG7ps51yDlvqEqvT1t1tI5eY4jXEub1f5IBVfgMLQ88BhfkJYhpBHa0qV1QNnbGD9RyCb+4Q9/O7fktmAMNn6nOW1UFFU18ICLG61tFD+/6FstVO0O4Ws1eelhx1c12TCqJ4Psai3ItxdzAD/1wg5hJFelFU4J0bEPYpG/2sD5XhL9eRa96459r1BjRTy9maBQBYdFIf/YaMHkEH9wjM72t1fQ0llFdQTwLeShRl2OVelLjGNn+HTHEh2+ZUCyNYStZXQJGd1nE9O9OwTpuZjyfHf7knomYd0C1mk8TvRmoq5WwiXhGXtv3dCXC7JVqbFf7h7OBhSjaJHNcXWy1D3JvCoaVw1z3GgpkD1iZu3J6iuuSCjbnn9V4EtjNdoEVcaUTLk7Wq1TUspyvyFOUike6YE0q45mDqVJjuRi5hAUiQ8KvugJonRVmAeISDlLc28R+C/qK2UvgfmY5m7lSFbgBBYwUuBe0jUbe63v614+lQTjGmA25OlYij5o2wBKKowqdvvGaXZhShq1PBmKN5NR4EGYe/fLOhURpzG5Q/0bSd3+BmndGQL5E88rjHSKIfxaJaOh4AHe3Xyoxsajdeycw/41QYM24fCN4/yf7l+zuKdjnNvdukDnWN8pDkKWxwSXlNm7GSe57KkJ7xBn38EFwU5E08hQ1u2WhCF03hJAdTwEEk8K/FqjfzgNeJBO6Eu1TIBUx1HE8XIeGXI5FVOn5RH/BC7MHq/GgJdSg5hd6SuF3ynS8PYwmuy71DU4RcMI4vK3ffVdH8Ru3BxxkrV7n9Rff56sCydbgreIFUiUNcoV2qUYaaeLstW8by/Lzo0FsqLI/f5WBGFSck5LhBiLlook7+cJTgUaPKMxK33lePbPKI1mDo0YkYBPYlWo0KEq+QeQ+Tf8CCqJZgnbhjVlcfA1KzgRvHhQQc0zdF5HdFn9qO+Rz3IaCtjh0mygB7Iai20V2hJyR/kIEOIpvdrb3YKc1A7Bpyqmi+oZAI7D4Zdg1YSR/EjG7fI4KXXxJJoxtM7JLbQpVGzOdQzzFRTkvCPZMV9RejL18N5kgRZMfSoNOksWZ+87K1w0XwQERn7BK3LPw7iuvljY+WaJuT7+J3z7TpRqwHEQyunlfpn+XxHZtazkmLZXmHLsnopyliMekvsiP9kK5i3dUsyDijUfe0I43B1QMRsGontP8qOlsO8Kmf3v1c9AgX20zRzh7/7Ek6CRPheVbVvBjhHA6s4SpUZwJSKF4x9b3YAlkjFmdWZwsV3b///nCCuCNOJbdJ4F2f111RQj/Dqc3W5sXyTgSo4VAeKF70zCD8ZJhwkd/RQxINfhYtgh8PpVVy/EfMYh/WZ9/rftSGYkUq44F7sGpJyVBqgr6qU9pMNqxavzBbEZy7cEialzon7qPr2pgC+RoJz9YkHfxegBKsuZvJjAfUfTH6+oCv4sMl0abCoLaKiNyj2KuLs6csqNnxVv8UY9A0G4k4UKYzbCE5TKeRJ8O0cdd372oGxd62OfcjngcP7ygSnPRbHl4mNZe5iPPM+uuG2nhan4b08g7Uyn6LO8cSmppfDNHIHv3yPNNQcBs6GH7U00veAd/B2L4e22BKlWC5nUW4MdAMiou8G1GMsF9d9+8S6GIeAo0I6/GMG3UbnU6b+6dtqPgP9nZ7vo02q71fXUSheXwgTQ8Q4vAmalS/4ECzPek7e4bvblHY+lwmzvU/lKZm6bclpWGbZT56CQkMWEOAd0qy+pW38GbhjIeWTW3BTEVM2Nld+sBUSDClsY2qeksEvaZZE0up/H9lXFPx1bpy6Z5ZgJERABLbY8iH0yPNDjeqUlz2ev/662vXJx46CVgwlQX9fwg/PFO2PYnFc2liAb3EeRYSlsxKCB608WycFKCHDk5rIx3M5bMymLMwvdsVRTG3XAUIx8YDfjFgVef5e0f1i8AFuUbd3Q7EKSwPRVmxADYVMPqH2pTd+0taPKbWcw18CW/LLWbjriom6j4mV/WeY/1ztdlVW1JLXKHIsqliphm3mabLEPYK8jlMekO7RNjf3PR3AV5D/nwowA7LLH4J7BFsowcbfDYI/5Ik9WBtpPDoA0kE//roydymUPwdAmAeocBqZ+42/mdIrDypR+vId8tDK6hNPcxnfrVlz3GqiQTWlgrgTjpwkxB6pcih8BqOBflxV2Tk1eqAYg5Zq20xbU5imbvz90+AgQXwWZtU8U+2vKgD4f/2Y2U08jWeBXLq3MuwM76sWYxm73JBIr1a5ZhmVAqs+ePwq8LunmG/7enMA4h6OjT6PcstZouKLOUNl1OSDoVGTDlqE1jEvXks24uX4+zWJ5PZRBPUkD5PVkuLvoDHz5kz+JeV2NkXh+ZewGmVOwWbXl226vAIy96+DZ03J/AlFA9RsI1x68/l/25IDa+Sz2y3nFgACsrqo2VqkeGzm2R+IZ4Vq7lJ5Kynv5QJ6iylxmTRPV9B+p6nU+tu9QrKLZFPCHtctGFBFl8l/qmHCTtHhGZMU3w4lAaf3OC8jp8/MAnD70s04U/DnDTHrEMErJaCpmimDerhL/CMh5cMIbRZXX7DEHAWLQiDaBHGoCUxZLaNHY3EO3hy9l2ZqVEe/vIiWbhp9MsmhPPqLpIU/V9Jr6CrnVoBXtMwIArhYeOI1xmgxoFJ0OZ/y2ysFobphs70jVUsum2kOUSb8VN8lyiK4oOOaLL7/q+eRa2v6Ag5dSQDEkZMmZB3gO38+hoznuwRqwL7qvJzbmu9EBQ1HhtngL48WFjRQvuQM+BB2tegVLu+N3qSIVD47Agd9bAE1fTo7Wb7bVaAZgt5jbvc0Mxk659+yeNHm2yXHP5l3dqbsux7sIq8T9K7zqCHnfUZj37h5SwmjYEDhlJOj7cW/im27vlksh1pJiGpglZPPtfhnbqe8a49d6DN1BzObU7D7R9Ks/YsypYW3/EfFOC7HIjoy4MgvWuY43JFvBDPzO9fIHDsD9zmJTbGXQ/kIVkESAH9QnZtxGT1w0bqRtcL++M3kj0tqQqa8KXZnGW9u9orlxtq0/jkI7yi23Z9z+kQmzEIgQ0C8hg1fQPCQZ/Tw8yALFOerjYeC1knoa5eKH5KLqWJxcGf+yjp3K/9KEe0a+ajLft9pthzTUbJ+FiV0klRm2v7f72kpFXd7aDA9do0zMlUY54VqyqN0WNWE1IBUGBVrliM+ftGahk4DKLYJ83XlYi3KOx9MjzTKmGZv/Znkl59E/ms43aBI3izpIjHtlNLc1EHzB9ElTPnpj+YE5NndZTrlleJ/BmC5sAZrS2m6f5S7TI801Gxla9voo/uvc5luCfmfhNEHMOEVo5UnQlTxTqrWJDeOsyorRkZIG6roq/n3op78waitGAQeX2FSKSdQn+oukOYtyjsfTI8pqpGLlGDe2ikasHD5aY4kuxkgJG6tkdWL+Ute2kfBGchaUEKgHKfwx+BzLfn9MWkvMAzmFqZBQvNNRso2UZ8/LEruFqwpMC/xXmHns6hxjZ0/gcCxMnK1paZtqR2MNCo8NMhl5PeD4HHSwZdfR/oHeNaTWAnJzI4pz9RQubRN06GLco7Hy1Ia1xeAz2coEHtgGK/gicfX56OayNFNH/tYnU+psb8r9vH3H5eWuo8gIwmF/2N0Kas07MJgoDkAfBqHRsShC+D6h884Rp/pWDgjAi7TI801GygzpvH4WbPZGkHFPAFkZ23UuQspq22f0Q6WuH7g9l57uvNc1aN5khViwT3HaXzVzmlohJn8VdgUxoRTAV2ydCumEyIvNNRso2UaJye0m5ugxe5+/HsQystGLEBri70mB13/xFcb7aHvbyJQdiYk4/PeJDmWw5byNp3Dbhb+sAcuqytjq7qp9FD/blHY+mQSNqihR4CwfPdOhi0QAA/v30GA/W0N//8Szn4B6oEp7x1mQXfPqKHGeFhBfWhK786vnDr8f4DLEb5PmBtyCoJY4uob6dq/c73D9twIZS8qjg0H061/+0ouTudhMW51CAaEAWMWVUbKZc3mF13Av6dmK+cv+4s1m4OYBq/9ojtsPXzq6Cgr3vLswrr6waN43PJC4/4vfiPgKZnmj7eij6jR8JGa8fXGkOILFV7nPP5sdtZkigqZviH/0UMd+cqNJ3CCfX+TqyexMDCumGrFkKkoUhtJumZTtfzaaOgmmtx34MAoFw/UqsDr77gR6AAASv+p2YB2L864ABNsgQRrn/bKWWlmGROJ3vhfr4JciHxzv/JPQC7K9TtvTpcAYhemOBKAftlCHCw++4w9c6cqaiPJKFEkJ2/0NMSauLxaLXxyz0gwgWGylAuH5MkAGPgD3LmCIRdcNCt/Br4rN2RVn/vczzM4wOJzbW5zCx2MaWawf2r7tfWAILTAGnvmaYgJ5dBBieR3FkYxfOVsf0W76S0KhGh6au71IXXRKhOBmxBq/dp56QHuGkIokUZP7l1zpUvI40TT60X0skuNSTZ3qBJP74UpPXC7o9g4Eop9wkK3MGRKxT8VsoVWzKm2tjfMwGhXMPjiP1bEq0r6xDLDo+Kkk9OeBDNDKUHmsBjJ9Lx1pjETpS4GEb0rTF6vizBke/Yy0dOhBh+UgMfhESaCotcPqVF7UXYReQDT7sqRE/A/AM+ZiMBDCfCTwyBOsJRA4XNwdOHSwWtO9fQABU/4+CaKhlO9/+833Yuz/206Jmh2fu1L9JG++Ys7zjd0Nuh7hZqDDI16NdUBrCRZRnFHJ68ZlAizJXoyebmDJv923dxXxv3/0GsxvQ9JnqBKCm8G/fwr1/CZHKDg1t5YnmutmG5aP0m36w04jTURSGTRlIsF3ECvnRzTd3N4ERg+O/6kK33uFgOKvS9iBamZcnjNZFI4wVpLqoomygb7YDQ+WLKLHe5VWUIXF9N8k7YamFjRRuYyae0A50HLy8lso+yjyO0p29vkN2lkSPBrLzsyFlknnVrFGCIqlGYpEA7nXi4EObpfxWZGm0PUGc01tYQHN96ahrSF+4wvWslI9cCSXki59OO8Y2OXl4EZjtkbl1BMUExOxYDUEuKPlPW4G7H68ZgzSKhchxNUj9qBW56gR9pIeDLKIVv4vCJBdLaAAM3+p0Tn+SegIplYJa//6C6NSqTx0NZ1nFoDsWN/IVXySxmnbcvcVCVeStX8yCSL33TYT+ganqohvLl1NYLhNU/7Nps1hdTJsnR3O/PZFGHabJZ+x9q3XRs/GEd605FiHuyDncZ9njvYum5ghpkYSPCfHSbBe10TBZ7wIPJSan+msBZ8WSj6O6Jv6nPvjeum2tc7bj20o42fvQ6ViTQqEleWFC3J3aMBqXlOFgq11z2S1daqMK6NQ6+uLUFYWvh3wVU75QubWLoXk+ws+n0fVuKqYWuPCM3wlAcIHwdwVldBqJD65X0/kn2q+RoH2N3JWpjoTpQOhkuU9wuw+66jGulG51JNtUUhAgQtVAZN8zz7F3vdiyk5iOJsle0Xm5npcKhCddvC0vM8IAAY/+m8k3UCyF87+FVFV63e85S9ZAXwrZIKp4sF8Emhz8wAVh1GBaUyKWSe/1R3Tblkc9QBdPqQxSSVaW8NfmKAACQvXf+NRPwVzP+qK479+S1jLML0TaB9ptzr68AslhbrKUCHcLzx6qPzITKG2Ad91m/VhUiM6/rlDGPlwTDqnuD/jFr+3IzRPvNJGAJ7mFo73PKcPY5WnmjxAZFA1bVZBa8upnFDoH8FCuuM1pmxpOTWAXxiT7AWR55pttauyFEFKn9PiYkt9bFQjxC8BA/r3XBpwcF1rphs/LS5ey6XIN6077wUjnpBbN3TxTfNwprvyQZacn78cLLxIoMyz7F1BZSOSAEzF4KRM0iB/DPFqi/buxCE0sOZB3FRl6FWKF66UK/0ILko79oWnnf6ZG50vyC6gpcy5/IBufyTz/Qy+ta5a/iegdA19B5ET2J3IiKB6wbG/rDdTfUXaQWIWSvLqrYsYicThLpiynI8QMuZcTw9HVE3pYcBmkDbJDrwPA/qRgVSLQQcybRQ/F/23sEfkLedK2GJy73Ku0W6a0UYlKOfu/9T1UeweZw6dVnkah1D6+S51kF/cP8Lfxbo/Sw3fUMRHVOzb4lOl2ANex21wrsoBVpQ1JucnRCWURWg7Gp/auQKF7TNXx9048f82PlvcTuz/FFSJGzoCcrYV9h5LZXQxCnI3F1vx9FdiBNCe6f7JhczFbL5Dk5z4g52+aiUgKKTmh+6mEzhbr/OVQQEkVauD3xrWkaXCoEp27aOlZRbTkWy1II6D+otqf0xhJc17RSVwIus6CO9v7VWV/Zce9+u8pwf4wPnh2SCmVihMo6JWKn/SwGIMJVVpPz3dhmvFKNCcrddA3yoW+5SRNrWnyZVNb8upDr2RgORuJsWZoBAAGlqOT5D5BeeTpU1cUg9JW0l0wGwR/fJjc4jkuVdYD0+K0cLQGCpLBzRibGAzZYL/AWSpzI66d+N01AJKK/PMLWJvzyZykeciJVBaVgfS+Z2vjNctp9Fz6EPo3OzeZ9Kv/FObRkrfoi+DuRVxnEqXeZpZTCLD9tYjSELlvc53VyPyGoJjk3q1wZ0srICjOo5+l+KqxFW2jmvDaE3GO4A5z+T5XVj6lsMlW4Z9pBeUYGYfp0UVxYQD9SHhYXxP6DI7NtylhI85kWFz7ToGOhPG68fxMztY6tIrPyOn3RdUFEN7lqiJC8ICQVt8MylVzwvcpRT00f0TomHwmNv8ewesE3ozBALNRouWgkLS2ilOjAcp3o7PH7ZIoi6v1zU4FPQP0xVOSvuHnVCzAJVwetgNgFl/c06hqZNqICKWiG/F1yOqxd3x+J13mD071q8BaXezi1+4uHfeQDcPx/xoZi2gRJpFpy/TO1zT6P5r3sNGYaBWuruNdZ4YwDY9LQ3RCFgg1WTLYFBn5oE8H0hzbVP3BDE/1l709AcuOLER5lSQxQOU5HcjvyGgkoFRoQl7KMmDRMzpCgn0eYwpkdDNi9D1DIfkF1x8d4tg2fepI1YBbagELmmh5QBtiJFOLZdMyGoFs8JuAdSdk9/FBW2Odtl4cF09ik0fDVYF99NPUlfuhgrsns59k7O93yzHSuf4CUsL6t/f4AcmKKbrK6+QnZaVpNGeIGBZaImMNTHf5w0bmLA08jPU7qbZWunDawiq6IPKUk43bWlruDdWWerXTUvvl0p2MqMlvG5KKpPkLZlD9YZLUMfJvH2KJ+slDXnk2R5QOYT7wCNPY3qw6WalMVvUEO7uLNhvRQe5TrAn8HXkuncPJT7DiN8znMTEQpHt3aWq2fgd7oTIDBM9pofMH/nt1waN/XN0oBHIrIEd4rpl5LlbNpFOiscqw9ylCf3RsKgCRMgWYOf/f+fsi/s24o1W6FRL1l3PN4JxiWCsNSTUBYZz4hzCPhCyMVlFoL7KV4S0ml+2GOigkg9UX9cuTZFB2A4/gg9jMiDx77v+wxH4tWciXLMH1ddkJR+sAm4wwgJi1D0UaupZcs8UxUCbw87GCis2+T7E58L8FTNe+eH60YQutteLUSwKiusM6zG7zgQ4b1XkHBk81zMZ1Y3SvIwAwDMiELQVuHCpzwAQW9c6vIJb+hYGpEgjDFKikx+FggMaV6EYNDQAaXB1vm+0Q9D08w/a/wekvG4Lq7y6dFksJT4c5w8gA5NO5xCnch95agZu3iUdqTxFNQoT3Ija89rxi2ZL6AXwNTJOHxtqHFaZ7KueduZ+EGnr7vgJ1/fU7eOQEVuP8YD05lhqpYpdl9zVJ4L77zVnT2JKmTGJrVhxd7hLBf9lm1ydzRUlTv7aGjAz23mL03Lra8U1Id9t22PMdQO0dJukmaOUrtgX2+cUyufq/fLfq0MuEelLipK/qOtSbNi3oQasQjGBtYwdWrfBYOKpqpdMxjzxuqhfFGC8VuiDT2CaFqaZ5o2KkuSkrY6AWJTa+VHb7KQictWnv2xRrTHVMzDol8MGeL92DG3Bo81yuFuKzHN9Si603t/7bJTIt3WwDuZ6/MLIWR1ZJ8rrOJroxbO2GjOvl+8EavGeSDq0kpmMZ77Xg225+ZL2Cclwv3KYqjxvzzIv7p7NVJfvOl+A8zGx6tYyddMob/gxd2eNJf7KaGiJqwVAB+7kFusvF8uEc8z1BzL8OFZ4N1JeV9rXfesO8n7TSDg60F/4OypSuTCKMwusFeM+VobXJPh9Kw78/zWYhXdkCKcKYQsNnu7lcmokttaCcFgxJiA1odUJic5JyGTmGqGZGzTrN30uLm+H26UUSajkXTBErVIA/f6WGW1PPfMvR7bLleJnbl8+y5iIWYE4zzvNjaeLnGmVz+j6W/ZJP4uFZ9znky7SpgaFNc95Z9nRjHH5Spl+s6e/Gb+0ox7FZBxdcDLAZUV1AWwxLj4PYwzxQ0TV+8Vqb2cFfxIVwPBB+GuLpfhEUTBqiPoj+xf6D4+7wcHaiud1mjHZ4iAaHKA+8o87JKItvwTL9Dpw2qjGkdOWd+FJFQoIAaDAtfWD/qmQZVgUI3GCINp0otxS9gL/CbpJfglFexRYQbtO5s02+PIGTJxpGGIg0YDRjidYCXfvLBFnzfYghIwO2JKmEaVORs4zDVTUF6v6U0Jtbs/HLdXmAoQurpSagEaMPeL+zGjyGjNyrjtHtrbjJTcSyancEZ3b+r1odk3KpGTGMXpXCFQLZc/npA13KqLTCP7jkd+wHTLwHn0vfFP1E26QSz9A5e0Qx1HzhR4A1RSH6B6mZtNMxAmlUOh52PBilwwNcePRQ/huHDFIfM2QWYb0TA5ThyEcE5+ABLNIxfDVoNxJ6d5qJjmJ6L7++sCOLnlpT331iYmpVSSJbXRoY3FgAOl8g8FClD2Yx6pKtuca93wHNt2KrsBLo0czj/O0eZMAup+Xipk8ch96VXrBfl3ZDSCq903QAZvnffIHBSPRazkPvn0fxhHVhzau/5PRxubR4T1sB1Vcj6VyH9JS2PlVaqqbWPoTYz3EYpOW7pfaIL+rb/smq9VwKIuGZtnuykFCqpI+pRiL8KLqa/seqTs5/32WKDXUACoIvIhFgXlPDPoMh/6EOgmrCO+VwREBR69b0DiWNTHb/G0uEki73dkmWjXHjlQncLr0yRBWeC4O55OhhRNa+egQYXaf0U8HoUHG0y1MAPHeuG6ONxKJbQLyE0J9CurrJRMcP5OnGTpU0CHMGoXd5sSvZubiCu+xb4sajwStk4UjQeT31JZfEommSL2gfmcdPb9WfWM1HRdjpaKYhZ/rKXLbo+LlqiI7h86nElnKzkv4+iejL1lgM/Fhy42W9NlS0jYhHwzFR9aDzlxsC/aJIz/tfuMX3YitqY/yibVQkLqFpdpfAgJvJSejyBlgTl9tG4Le+3FB/GStq//mKPOOeFbgCFcBhkK9NNl/EPsUbV4bH1osJMvFvCPNHlc+cpd4qdcsseJSspJTHiQLWtHoydXFlTICFwWcKQiQCEUHPhqc51elGCzqQkApv24m3jAYyZK/bjAPcXy4A2m1+VZYxhODVKOxkuj/hVQXNsW22SwIxyq2bsb+Q8HNN5ZXxj7ifnJuqca/niswnnXfxP/fVg7BLzHVL8ZniMQUrBVzZkzs0wILKed36ImpSNFTP+yks3nkOPvWtMIjKeqi+OQJcwxoTUr4i/POy1XMLCJcoMaOq/wk4Es1qBlHRCKiql7ZISXGlQ9LAnr7xM66vJMkh9A6koLdkoAaI5bk6RocRoYjaUdaEpb/cGybM5yCbmbdBldlL3nSpaune76yOPU153wIJ91vvvpa1thLB2Iwx7ZUTXQmbyPABvYKbQSyb7lDrHswmrmyxO5haB2xE+aM41sfVLzKxgu1J+NKKdTWvzKnrQQ0O+37jX0PSVv0LT5rYztWyvKjA0h4rDnWpACoiXaG9m7EWmhnMnWlAb2kJHoLKjWbWV5weSjN5xt9gQRytyI5V799TeNyyNfhk6vXd7rJGbXFRkY8Bp+86SRNa9dKGQgKGf4wZjyjtI01cJ8Uz101MZTP47ZsBTV0vs1Hx5rIyhVY1dDwWY3g0t0DkKknZjXXdUHJxT+8tf6fnfoX0qdql2+Rtw2ctCK5NT3mVHMRQcMbvgt3uaMFHOVfaMhlitMXHGVz6LgNQM7AhdAGJw2XKg1vjIvPEucDC+OhoeRmBwK/VRtzbr/CQYB3eXm8WkD02wuoXmVN4K9OEYTjtj5HRqfyTagMHR5lu1BokDN6AA43aQvCtOIy3rvndeBXs1Au/GDNrJiUxTW5vJ1PF3cR+QUonga8OZWiAZBPx7sGrHaMpr3sKkDFFr1vD16d3Zq2KajS/Zv5ep+4Ftf2TAP7UFBj7APkKaj3dKBWclUnOvzZ6FBwFUFKqP7xcgWIVc3MqOio1YZ8nw/3P4Z17cxodAqg1B3ksGC9Iqdbkml9MGgWSISqdaXXdSJjL5WdsxlN2wXKT5DIbVyYHQOAVwgVUb7OPS2HTrgLMTdDuvI4hm+H4YdtvGDpD+6nGMAU4Ym4mqm+wo0LR5zFvR7X0ctrPgnLL1y6x8xrJdCdr7mJ+2vooW7aHA+Iy2igjEqzCfNwmLN3T7V9H2+6u/9d9JnwrVpVXr/5M+0USUSr7VcpqfFNUPKrM1vZI/5bV1FYU05FRW5MPZZh+e+Fk7xx+DpJQD7jzzDAszelGxLBvTCOtLT//QR3qbOIO/ZmxxhiIvj2GbkQ2YqA89F6KAS7X+L68o/0wiyezMx0OjGrpd71aNIuJQkMJurw7JHNIKm62NX5rm5tOPPnuzVyZo3N5sbV3tY2mn0ks+CHfjjqxPfdkd5gq8zxBVnqg9biachYtLFTpnxQOi/7Las+W1nuMOMhpE3yc3LfK+t20Z7oaiTUoHAOOOQiWvka6qcR8GDPXPRa2uyPnZZaFZwAgsrNRB+qYBmtp66bSdxMlKB2TLbONeMPxkMp4rPUZW6EDOd2+UCTFe1gx5uvvhuSsJK6puozIA4CKpF+2ku/4yMCN64bdNmUJyG1BkYUsjBlCExBKDRWVG0ixE0Vz4Iff7hX2Ll8gAOJqC/kt0BQYMOdFBvkAFRbHTgyLZoHXtScAy5E0+WXxemQZfgakKP870P20QVqNCJ28Y3Smsbn2oiJu49qyU8H47/AjW+WhKCcTFyHxpbpznd5eBJno7nmM0oubhsQHq+fGsurTA4t7w6f/IkggCSm/rc65AKVHYSnSQMTFNoS1jMPxvr+3BF0j0j71MpafMIXNKEs6v7ljvJTUAz/8z/dRe3xwaTl9QmVdW4q4bmfDfC568g7rOXnO2Cg/4hwlgbLuupnH5l5IiDNzaGjPMTeDQh6WybScPMLlwx8tTir10u36EKM0pyECBDt+nBH42ThQlHRaRUwlVv8662CvCsUTl5plpIVJbF2rYh/BiVYf7XrV+ciI2XlP0RV/ij4GHXh3E/ksAAXbVzS7+G4oVtV0hgLbh/gh8nw71i8fLRC+MygWedukK7X2puUqVIMpd42d+QnPoPeD6pPKSIXhBlLOWjbVU8FLFe+lY6JlguZ+iR7RiS+kHy0NDXIv/77qaVRI1iJc0VzEtG9JDOrFlfydM6f538XVVP+3UemW3m/11wVXOGtKqvUVii2+mc2aIENolTTd/XYA+k6WkE1ci7DbNSj7/GzYjKtrg5dh8D3/bg5F4tcMuWsvu6K49UnD4qAyKUNWz3qc+2F/QknFo/oAs3TeReDfKzq3pZWOGLYagBaFuAsxh4j7NtqYO9rNMOB4onQRoFR7+X//cUlez0X+JsxxAgVmJQxGXfSJuNU41KMCwt26q+Er9dSlKy0U0Zn04K35cUnMskVHbcag4E6l/wif9It8TWlLpPFtQ5/exC1lim32YlV8FabGdGaIOJ+7X4MtU9sD7tgCgqCIiBQBhc5yAWv0SI7LphAzIhc1W9Sof1HytyLMkuXfLyGvl21XDZiL2Iu2JemzxIJ0GwZOHMRXHiIFRg9UOIOLuJrCK3X5uoon/vDuUnuocgdFlBvH84jXPSXQKwkzCSSXTgQjI7hFNfFkei/GlAyiV9cHt/qX3iVRq1758NB2DABsnN8CL2Y1ZVgxY7NoaJ/WttCuriLokbqhaH58/79oB/ZLE8+peOpJu5q1LdtUEJiIq2Hor4BNLJwySyrjyLkBo4P8TNsC8h5y9PzKq5oT0dY539aOlu5gTIJouYddCzCxTQ+oq6pvoraI1kzkM6eVanVVdMBWKZGodGJIT9egHP/j3YkzKHHBxUlkcBEiPwMAQHA19IhTCq+Y5ab4MoH2hNGmtFFZ6FZrsiGwysX4HNkRtgEDirDBamml0GXo1Zn9uBU/M0UEMjYgk5lsTYwKS+j22BS7CkWX4tfk/Wkf33WHr1OLwBC/48Lcy9sjzBDuyyyitNfQM4IUgpZyFdKT2yQJKabxJ08Psj+I5QnndsPdye/NEOD1iQxOy+h1haZLxDoMoL71umceGsms/dJn3JfmyZJ1m2C5QSqcF7XdzWPdY7meCHPPTX1rB65JUEleJIs1sSKb4SrcxcY4TjHo9DACyNuSz7zkt+3S2SdhcXn9nFm69DmdbL73LO62eKuuJOsO5jIXyczHt4yUyeEDX2bLgz38PiwfmuAaK3NRdNZxC7EYSrZqcKtDNl6k+PxngseXMD3hS0ysi7LEDMNyYOV/TgSO/+LWMT1AFzRyZ4+zw6D0IWYUYDFucQc8QaHOsDZon7L/3pjqFITPkLSWelO5N1yl15jRftQruudHXSaSJ+bxBTDKxL5F8z9G9FDY/V2aeX2hdrDjoq8wb2acUnk/v6oZoXhlx7fu88/AXFEYysg70hkx66xOm4oFdVOhJfWUnHBtY1nGjqd4/iS3ss4NRjtr4iHNPhdxlmEK7GrdqIhQyqMzEI4nsPMin1y6/bBOfLgNE1VLUOoJIAFOLQXdoWFFcJ7eZn+L6zZvoHimPL9sjnu0ShMvCmVYv78vTSdfrsrecc6Jh8zK/qWxGQlLxX2oAN5JL7IJnIQOjM/yr5+fhKqKhYsS+Zii3+YaNXUh7jWGQ2QsVqSx7T/NvchSm2V6nNmsTVNZ+lqeyNvkd1kakM8mkgXZOlC9FzoswP1JsZYsvARxfxlb7qUaU91RrUKnxwlDJbYEJWVZun0hzo1wieT1Mc8+Pe0PsjSF4C14LBa0sFen4cy9K5iw6bpwprRJtrbf4HJSIqbfDLJ1FM8/e/+mrJU3i2MODQJRpdz9ktzX+NwTRQM3mb6Dsnr595zYQYQhoHeTNdtu+kismONV4gbtYj2fDx3NWP+Yut0bzWqJmvYDLSELPuDeht5jnpQGxcglyEALfMRsNNlWVd+1drNC2J+9NB+VlXiQfU8WqRMg2Xjsbm0GY9KgCrcK8MCqm535oY2IIcEAHySEUmLvd+L/9WbhHXm2W8zwP8z8mLT4VRxBho9imGyJC92qXIxyoO7JVT6TKxqw+wVgNqqURy/x+mm3RxBgGG84CvTsj2Hg157lK0p2+8sQzFUAsebPkfpnjPr4csN47au/1p0XgagOr00ZgsnhT+CqG4eGokcqTHcM5xJ8bLR4+2MTCjWsezukIYPno96X7l8ngJL4S8FHVUEKv+gsHyhW5+Etl4HtmKceBHsMiZI1DZUZsrtKrJZiG/VJOp98zEHU9ukvbEEhyXevqBDr+SgkoU7EeJ95/o3lI5QzN42J5BfV/Me/klWBI4CDdIXsOR+YZb3pIgrtHlivC8PvNq8GOpJ7ugLJHE7WFPr5doJD4CM33W42kaymcQOUa/osLLjBHr6O7x33f3HxG/ueKlTVO1WNTpxQcWfY14pPKD65bIkqyCtyCI7M1o+Yj6CcI7CasxUryPdViHAHpXv+vDichlBB02ydYB8DmzQPEgJCUBIbXQE9uQAMjbS77OYSqyfJN2d24Q3llISRZ9XClOMV9JEl6ZyRCY0L5AzL0yP7dR1se/RuOT6QPWboR6cRE7JISn+oYApz6ucuhnZZrwrdLkihN6DRsPkrB+gej4/txi7EfucfLJttlzxZeAu14rE+aRUZFwc/tg9l76ZDM2dHKcAJQ91+Bw5XHsGPRw6uEyPxhomDOS8aVDbPS+iEt9ge+3cOwuble22PGaIHiV3U94r1ZMGbqctkNZTRsU5GJOCQ29kHt0ki+dBvFUpL10RwKv0fGkm3Trthi4CRRa5xbXV6sHC3mFESgBZZY/e5NvR0tMu5ddU78j6upN8b2TdxVe9DUky/zzIT+6ibEn5CgXd8Ru2EzRA6o5GWgZO+in0Cbx3vSTTzaJ27rMeP4OU9/KmZuGrMN7Bz+oRV8DwXmXosLv7gJt2RUyjO2py5/AK0nfUDZ9RvziJgZMt9/6r9wPWztH6SINlpXioWmZqixtnUeqABU6N2ea6VeZAC1y6qhkpaptc9iYUDdqIbIuRVe5PEiiRgiuPHJRM+n6dBCOJF+Yury0ofjAPQBe4SH9UFlGGxSIX/sDtKBE4OGPHXL7AkrCbHYWCg5/kxmioTdvlDH8ciRHBdz+jnnYzTY4VVrMcxEWC1zuJZBC6/zrUV8Vbaz4udecrXv/d8VW1qgTe5owiMWG11mj9Tm6gZCR88vIVYtJ4Uv3MkHcaFyVVGhxxhcyGOnRQfPeeblbjtOOU/dLmqdYykyv+2HytSf7ChGdSo+Ic/jfTjtLzH94xN6WUriy4bAqFJhUVlwm1C2k/O8I2lsM1SgGFY1rWxeLZTIbk8EiO1xf3Jkml1nmUHUkrBS+e6ixHgJruRdp1QYhhnFfAq9IVDXE8B70Om55DoxMmRTbEHZOyBNLXErmeH6hAu/DZsO5l27RO+tzOEAtSy4Jht4vU9x4vH+RQsJ4z0jQILSD2rHpiFsJ+9yXrOXRmfXsO2rgXQ/zFPWg/WYn3QgqqXl7h93xpSL/H3qmpY75L5SOcgxrJ5rfozoex0PPXa99GGiUBRqoba4Jk12syYzpi9uUep49jyrUfpBsI94T67z1PYcPxOcQcTwsaoQBMoMyYGEbwxB4kvlqsvZt712AMcXHiZTOx0dNHWddSe6jGoTAJchT5Qtui1z5zRga4ikFqvtQDKxXWJXeSC2gU+kfdUMOhiDi/uvFf5/DUtD2V+2aoG7PvuJ/pkl+H/VctenJ1EaFngMqbn5GewBQqzwC12LtDUE6spLiDSx9bU2owPwynQ9v5WxQJ+ETmRRdF34uHbfIdp6zNZx1VLvx7mIRsHgoma8qzy/BVpmIsGXJmU9gqNnFN3NUeVQPMC3goTatdFzgKYVp0dT2sEBXNnpr7YF/82cL59g3Se3UC5nn46KnQ2WKKOtpqZAM/H37lHr+TcO/gTC0dSFXOT77BidEE9LCIhbVGdyD+e/tx9m2ar+B+qTORty8Gdg7ZtKxq5pwu0qJq4NvriEHAPue661I7MzDMWuJ4Zgeg2RLYiTnO5APQgZypIzuKelXUZ0bKVpau4ss3B8goJvhHaHhua6+xQXYWy8EWy/c1xjlcmoBuZJr3oiiVXRFWPaQ20HmEGHR0LImTqdUwIYQhzsRkYRWx0EoVJegKinby08p9Ysz/olTeJw6cV94ESzKACB5LcC/JyIoPG9uplZZPEHwc50U9HX1R17jJIGbwJT4I0b5AVuHMVv1qi16pnNSCDrvVARXTOxPY8WsWRLzCU09DElklDcFZrdgDCta0mHOgchjR3ThCaevQ88n/M9gTSyL93P4G4RpacsIU0AG5Ar/YDYuOfOd4r+OwRkRxeUPYqTp2Gxt6P3jEQ+S4qsygzG2+/23sWB+a8ySnhD4yW92kzgjK6kAtxfNWMaCgU5CCncjLeXXkMtDxDVGzt0qrvUU2mvKISz71Rj4SzQY3QQNx/NTs/bIRZqHRMDM2RplYleIyQvki2lZiK85ogbahqHaXwpHs2VcSmdGy9UdKD+7VAfzfXBEQdlhesUA8xlMjVki4c8APWysQWtQsQZOrlxiLL2VsNHi3N/cQAF3M2PBVArthFbUV+fDKTz6iRLJ7D5bQQGHyP6P19zsaNftsLqiXH+raGlRJ2XtSLXuPGuRijDAOUMbYRioNAOklGsH7Zy1HoR+u1KD7RJ5J5lQAM1eKXiRJD1mbR0kfTNTQoTkIxQ/su3BCeeVC92N+wewBmkysDSjMG8IoHaMOgnmB91GXN+ez4rNGWz4APr5rPB33qdN7qUsaCoIVUnRCuCvkHi1CjvoILlLgiOAzaNh43ziVDFBmw6ZKI9pcDQziO37Zm+WDK4epzZJmueeuBQmbV6pnp0hGi/e7Z902/xWnBr8kU/7eYRPLs/QV+Xmv863HG1jpNk+hBQJvmdSyfN5bDunVoZoTBJTAR77ur7rMARmoRH6t+6ywJF4nS/5Xna1NENbxNi7DNb+XQcJBaTPFG+FoIQtcze0Pxt0AbN6u1RT1Hh+1u3NhovIsIjmCaPeljHNRTtR2fY/tNzGKCsVr0qGnBnZTX4RuHadDIT5FeWrhICxPYS64nePFZH1qh/sfStxvTfMiJwQYEU4uaUAaiasl7vheAD6DA8lsI97k2B6vn7lXLGHAEon0vVsEQdJfocUfqubFx5axXKrkYkUT6FbIl4zge5jlFAutF1hq2DIf2967Hyoq+FfxZs8bbZc5moUCoad2xBelDf4O61UCLyV4xMBhQ2vjo37/3oyq7ZGWyCefR7pVtRpSTcxh240Bc6G6uiXqMgtm80urN1O+KHECg1S4RD1GHY7YqTd+Q2Yyj/LD9zTlwiuBf2JDvkiaAYH/I4zaQZMbgEoaoy2eikydb6B2jB3f3LRFvIygmv92KgXaNjFs7EsB/j2Rwx5lPXPbrRcRCPsDt6Ua48kKTQ+Ue3HvldSDcS1gX6qIHPEK+1edvl3lkUfUeVYsoGIhJWl9cQPJz7C/j1bizC2agi6CIllsS17u2OvKn3vMnMXycX/MXCQ7iUt5zbc62ZdCZq/KB7qUUZSO/tC9T0fEUMAz9b6oea6NdBTOKIGbdGnTgQ9+anRX+TLHg1tLQACku8NRo9RWFzWiSaQym1m05P96+MwDFz8lRpwlJLEQO3bxMnocy2aMqJ1WqDOZSjaDXQ+HegeLDrekVISVevpE/Rix4u8XHVz76p2YcdCRpUc/kjoAB+eYbe9gMjD9vcttKzN5ijHtAAKMymAYCxoovMwWPwm+YtvIEKjz4Fss9tcBpSWrKBmtdEU3RrhmRbme6YqWOnShy8MXhueEjNctSLuC1lH/iY8nkRSOBkslClsdOiyT76auPtNyzmObLCMgnUlHweaS8eyACNWsymavYWiu1IhCVbjP1LqEkxwkhNu8GMnjbAVfjC2SvLecs4kqzPEFKSl34RiaSUxXmaAxaNsb4CJZAknX41FTGH103+n53uZ4C3rVJk9ReJ2vA37q47IA9r7BcL/KGXxsyd7bowlTJdncKpiYGgdblx9u1mQRDg7mUb/nzIZYeu/SZgArafk15QBj5kqoThtKOp8cXvxtIes+QnQHAYrOncOXBK3e8isOgl2DHi9kK3zEsYAA8+3YrMZm/Y9UWph+QSEaN638nRudSWXZ/M46hZaw3UmFPzsUrRdJS6OWCnFZBoNGkErsnNGkpZxS8N0S+PpoIbExRe+IdzimBLs7X/9ruMWTcO3fpMf+fROxX9mYNsZ60wffyX64wNUS3QQO9TX1ONeZ+cNRKXnzoKxbk3KNQGnUytnMUpRAkAGIQJLXPHztcztdfoWB22qvk73okfrrrOr3tqz03GCjcHzNklWaz9CoBMoHKMvgNugf2ciUMOc4JoEoDlhJNzp1MWlmdPTJ7llKxrF8eVcVgIpY6mmd4olhlEb7T/CiRnj1JIE9dmZ41EhTYrXaF4KAUxAaiMdCHM4p6MlnvaJQlWbmnjDGF2IqswoinSivrVqJ840UFS7NFVI4UzDoNzZhjqW0pPYLTUA2H1zg6DrEGzxYg39VFxsiL5cpYfh6YtcfhhFba+XoQrc3Sm/g9U9WvhS5fq2wN+J7jEQhjYs3S8Uf4ViLW1nAI53Ugmt/16X+t+J8fiOVuIp3/v+R9J9/KZWR5ZT//7zv//3pu//+88bdTwAANn+p2Zw01kBpD7+OfNX+f93+1d/5JoMe+u8/4jS7eyHv6J1mOAfi8XnCv2o7Z5+o2D74ExDdxW9B9dol1bVX+uwGB6NES+vB4hO7VRz6QFJ98WgpVRPndDKNa9oCc/YJSo8IAWs1mTqzj9ll/daEB9g6mCMnZOHeZqgt6Pod9q/w0VcgB+P1t/9AFSG9ZvZ+8IayHFJzy/fFwgb5HX+cMNDaSTp5BUppfjeqdh9rjKTXuy2s10VKTHGTBKNvOW28jxY3zrvfJPAcUU1S7+RjkdOoKf2ntmZMwZLwhv67L0IDzEErJv+u7zZHPmeMrSNCStKE3K/YykN8TdpRNCz+WprrSrCbhGFpNZ+1AgJOiARu7GWkCW4mRR5ftSiJHAL9Hq3sZ2QWTU8ZRMJrGo0i22jQfPrzkDKz6fHd0JLlalo9mIgPjynz47OlnUfVzsDtFPw+JGLLetls3xoV6ecOwWztQRQiyKXeazra7XEOtiIs/65WlDcHYnsujvkMZ/UlGIXBz0zTogAo0mow+gzn0oc5LxWZ354TJbNmUJkMlnbkYLofvg9sW6n5Pl6N29fLmHKtAuFBGpel0QY9pNn5RCZrmBd8g+Z9WrbwTJfResXLjkCtsuXCBfbaHX2hhhaIEllWz/S+f6XFElsGlLTu618jYUsd7M15c9aGe4hUnFGIl4csvhPdiE30m3QuUs64N5J5i0j59N+NRUQZFDojiFEmaKy5r1Xe/DV838E6ar/UglH8lkx6FuJqSNg4iFvi/3s0twVcpEckfqGO/VgATv+m9PbfTuM+f3+/+JpvD6+GTibPyWLGgV+Kjv6ggd7GGTrP4VMWAbDSDCuWW/IUpjB8V6S4s9nTbcZML4vb6n3t/Wv5idfsoLjHtpfNSKUXkMQFS0TcoYW2JcTb5+YI+kcgJdsIYDOx9tZekG0vGN/i+mH1r5vo8wGJ+YyqHIXdCjCJ6vG3r/jWahDGG1ce3ADgx6bH9/msWaFDxHJmKQqDj7nat2qiJ4wuiTV/yJfgU4HjsYT0WVKnVCuTQUlLqnCdidFKLBoWkkTz0a4HuVLLzQQfveZVt/5GxuVw80zzD98Qq3xUAJt8JFzxfxW71Ca/Oz5g9f7rEHZnQhCVFPtL3GAnYcGbwkupHwQb7bluHLLm5mNbgJiqQ7gXNUGKrfrrTZcNHwj45NVmDNc+ZrLb8oFcwXTlnBwy4IU9k5T6/qvcjxUbeT1A0aZKMkmbhYFIFpGoEtptX+9Sb+Wt8xbDiHjME6OJ3Qup+FMKrlw1UP9SJ5RnU8tJphtboRv30pIc+hkL6IPI+lfJEprVg+nHg/ilK14KWf12kGmfxTBTeRR/0jAoDIZpzhEWlIUVOFVeNW6qEM6ZxBr34c0LktOBxC10L1GUlNz+tnmyWBXcLQayLT95Rm/NWsQ4ALUjAs+sIh+d2oQkeZZuvB4IjngozXhraXFc6YrSvG4LgCba7iTi+oThfrd8gl+azd1tch4UKHC5Z2724bZRGMz4oh5zqec22irHL+MvjMphIUVDqV4NB4CO0MV6GxmqUJ7KiwwTPUNsCh6kfNYay0VpuMeMEaGpbtIVj86pFgkw9OHClavdaKFgV4ejdBEfxIJdllC5BwaDpsivSVqJoQYp4cfaY0LeL4EI51Z0vyxy0MwzQzyYP03KEjML0BefLS9Hi3XILPoobkr1rCFEt3jifiXmwJ3fYIDLe+E2vqYrpl8U0wwtG9FOFVnN09j1V6SjHy3t7Gvt9ujelTlfmzap+Jp4CRrEchVMxi2vM3VsArVUyTFvn9bm47oWHvDfczQ0AuK1NMMNUzWm4rP67ni+ZBPothubDOPk88MwjHF8hpr9HVeeWGFt4uiBWyeAz7YWia6dCCLyW7SVLqKUO01pOjgY/hdW8nqcIwvAqWmh4+zq7wdVffiiB6r9FRGXqWjtT6hVD+8RR1ROterLjJrs63kaEdvGnY32IHzujUJ8YzhuoYmCZvcoUJxbuoSndur9xxSxbP5Qj5IqsD8efrbPxY9DjtY6Jj+bAXpLtYo3gu1t42uyHIMcdKETQL+vgldhZYJzso7ldregG+1PpD0FFFbpAYbqx3uCEoS7u91JlPM7asvKQ/KAYyqfPgmA4gzSYKQTpNXzQ+gsxwHlZI7S0IkdNC6wQX+T+STS9v+sZkTacVpLtJWxZ4tUzWEcpHmHpGhnRNAP/A2VpMuCO4Cfty4DA5mOEud0ZL0eRcdroJUGx1Hth57meihGGenj1/lm3ZLPskF5/EB9joEAyFp10QiRqEY9HuX10n6k7Sdtd0NhxGVp8E90bDS04DSTBcPjvNd0AaV2o0BFv7fjFoOr4xZ7QDgsUgNnzm87rFCZuqIyfAkVu05cTtR+0Oh9oHvYOLB/zs+A7uh85n2M6MGpj9ksxPG41MbiRz9VPT7f9SExb4VuH/JawZkToLzgCdkY4xunXQl3FLT/Ti7DGdFmCO+4YwHZzpeGNBWb30RRPiCS1DNbAU8tFHcBTm7gdnZpCOUYoKLgCpRzwK+4yZpOjzN5BimaY4lxAlQu26NU3xJVrqaNYhrR8ST4m5sa3a/5uLmFFOiv9F7H1c2t4eVEQGwlx1POlMdH96d5Kr0QjSHNCQSbY4Bm8Vl+H4h+FZku7nKgVutPD/yV2u6DjsWxpKg1gw3AP8x1san4t+nWaPtkCpDv6F0C2xPSh9Q19JpCK+IA5SKs89RxUBFgtFeeKE2COb+sgS0elB2WXysWaIwmCZ/NdMeTrGukuboVynvHGh2C2+1pst01OuYzDSc3ZRxRD8gVcQIAYCjhzhF+b5QGa8LFzeSMXqQ8cwyZimRxM7qKNB5MkiybPp3XDF5xboeAqekbKHRjiAxqRn9kA8CN/7eHVpa0833NCsRfdRpzhCri8r7bS06SjGIXLpekN249WplDYspt3n9Doe0aLRzMLRKp1vu0vjpyMQtJ+Zblhxg7rqMx7LSrLLcTSPFB+12/8XDEnDdBI6FNijdtzKXUfa7b+bhw2icRBhWoKv+1cXCHK1PAiGYtULP7qpgz6oB+jIrEaYH4V73BQxbb1KuWAWi6rHrmPXUKbgLL2DkAEAfItu1PebhsmYy9bQylJA/qKCFcFVVQ/9xs+SZbclnDIiuc7mVEAkD697xQsjkw2HD1YLSPTzmFKNdNZix2MmMtH3pvs33wI9OCgqL7KQDJw+F03iSZSgyQckD0BbeA3ldf7lU9DHilqQYectxrYSpqKac69Fk7DjfA+viqjbYMAC9oACiXgT0K7Ka7emSbRzMwN7neTBgdr7fyR1FSfenSzdjyUpHY+QTyxflfLtpvmLVzFDynFBv0qKC3D4aY9mg8tzvN3z9sI+TsPnXN9b9tnQ3BqkbP6UTF3j4oRLrdT9TfIUB51+wNjfCI4EZj6gLzhTo9x/hWJt4m2U++caIqF+fOtYKwz38G4o0WrWYTXvyjT4QTgqrFUNP/WTDcbvD2tZyFer8ICDbgCzPxEd3kfnB3jRcN0alW7555GQyZuaEy8NnMxYXrFdMGi+PWnbR+LAQ1r8fQbkro8Rb5PMton/DkFC7GNQE6ZVEK4LuF1q2aPbPi8jbzh128hA0kOE5Q+2tdTfw+2D92LeHRbLBjpSn/om9ZoUmkIx6kdvorYLp/WWCJFeVUo3bjVfcw7N/8iiR8sZRmUkcPvpBOS4IX7leCdKU4IDhtqw+uP5P8ExaIbYVRLS4DQ3smBGsMWHXiu8YSK4Dw1fKzwEjwqlfe/aGdkPu3yZvdcU/+9FpFbA0S6GkcFkVeBnN3IG7wrYbPfmVq/Im7knEwhub1e4TbyjEHc+bgz01dm3MGMFIYPJyVq4Bjihl9WLNPtW8aKx2hXHCCvprapAtPqealjiIH4n3sSoxLSi+Yi/bWVfKYbC2kYg2KIxybMqGSonaffoBvzz5rqyw0IirfIdYwk0z+uy2Rwexq/6YAzXh+ZvmtIMxKkzGku6motjG/WmsjWOObtChqqYv8A9fvw8QyAEZrfiF66rftfpVZW1/+4zdnwfeNi1eqj7vPjh9obsiDd1VPN3xWHwj93vwKflFw35Os7aQdWkwsBbFybcggWoX1TkNKeSRf2W8jU8j/Kk4o+YH0/arkM4pDrBxd47LZzNr6wXay8Pvr6OTp4xfPaazvyv5XnPKXrpr5WtqLk/df7Ch9IUnDoqEGfJyhBsRK2l2DWreqdwu8JstcuLyiOdLszcuC01gsEkVoolVuADz0pqyl6PKPGuAFdyTAQmXgJ3E/75zfPr8k5NEEBZARDAthpTl2wY83V31Q1+0MN8hntP1EY14IakIbCdbJr+OupO4yPMgbWzmgz1/224qghyNl94Uz8KxZ00/9eeEPiVuTl+P+cz//6ZLUvcRxMiSi4xjAX2HntNYWV9EZIy16re42rye38ax+bZB87FxaoQm1Wrl5DCbVcY9drZDA0Zp0ogFfTmMUI/L81585L8Ols6yLSexdWjeqAyqtqIqBeTIBX3LwCwc0CSkT4u7kwQbvCpfF+vxlUBNerXOXtGcTkKs/gmd18LDNoJJq5M4/J3f9LiKNMmGzz36lDX+wIIchBDni2VwQS78Nx5zRmam4nxeaTG/zp2GqfiKdElRYfHZMfhsYf8xlqSW/ZoZuohsJg9qLkFqDnv0gCYToHSk/ITudSD+GcS4LrlDF0K+3KiOXgOJ330K8eqDJ2c/vTKo/OMpdmQ3OwXuNclFScuxyrBUZSqCiUM4hBU5NEvsdP6GcHumCG6srpLRwcA5lm7NucHsrYnZmStO7BCypPRKuk8qCdtCv544aSpI0vnpaJxnTp307sEUSQjkhL8stskM3SZGlmFME9cxXHxza4v9IIRKblpC31AUDVgdvV70y1QXFAMbpiO2IPnnaz7rnCbrZEKave8ARZ3JM7allI+cFP+qqmhLUknlOyn63NOVvH/BveRyHw9jpJJH4GtL2UyozkSfvRqwJ+DhuoFj1FuOTdUOkym+gwujaQIZIDO9eneB/RsoGBeIo5yF1hre8G6wUrkDwYo+m/mJoQ0kFBFlboSJry6sxYNZJV8ETj41vuxf09p2n8A1wouudaHKEMu/qvzljv6y5XqVxzC5ioF+eFQrJthe64/u9n1VfE63CQ41V8oPiiHIK2hYXGF5fdPEc/BD5YImUos9iInBFEuHQ6wWMtCFiBONQXTthD/qfEvjLrjeEIIQ2QlpWaHScNGcz1/d9UG2b1nksGA+AyX4cRc/PnVndmeh3WtUnjNlneFfuR9oh7bE6ViDjpDDdr5ij6anJhxj9Do3R5c5mB657pBP2Flgl1XnSE9I0L4YErCBTx0UUSI38/Em/pfTXp76gYdozL3iBC7gSuk9n1kysC1NdEbsQAlbyntplvaTtOwN4kkELfbqxGNHAHUIXDMvAnX+ZcnBra+KoFr6TtQHloDb5SipS7nOyY/7FJJh86//G1D0X0xzOqDlpQSyZmVLsY4aOO9K+rx0/+JioCyd9NHT3EgfZnsytn1XvG571uHFqEJptI2O4HwLh/6iAWPU52DZDUF4O7ro6KtxZpwhpRU9I1xh+9znU2QVj8hwyKo6iIGpFspB2tHupw3jaBve3b6RI1/AdoO3K7Kxvb/dXV4fzKX9/i3iGloJH99VZ9qAiSG6bSDycMEbhhJ41gkXN0CXIlLPw+CLAA0l2buMcxN6Uc+LvFPI4yXAQaDUlqR5b4/lyi4K10vk0x5+cLyGYHNYugBUSFKZXHUbUaTXjthoZ9sGBzRJxNc9jK/cgJSSmFlwi1nXlH8rUeVP9Sd8MAsiw+7AGAgxr5903M3FOQGFXXvmGohwoipPxO0eJcrD9B0KJujfnKiKdEiMoV4Vru54VFfjZPoGZfcA9hSVTrUKohIGY+m9t/tmr+u6DUFD/KMM5dYkWq458eFHhrgOK5/87L/D5L6khgMn8iGL+4kh0t/iQwO4IP19xAAqx8D2k0doJd88iACgAA0Fbo85OSNeNJCuxPD2/tzaDIC80GRoa1vJJIkhXl04Fe/qg4uyVY8fsqptKsyYKlHWflLZG2HPHJwQ+6s11IO/1k3LUeFRhUx6d0Db2I1ov8/oNarjY4/g2ZHpHRKO+FaAGLB5Zi7gMQf4MLyfxLDZsZP0RvZS05Zn+bnn7+3znOgbsdBhgBNZCPVRVm41wRmjpwVoCZutR0uuPtMNEK1oZa/Lc1jnjNaiHrSsmCpEZuQGom8i/XsyIjtXRBiRNwPod1o1dOxmwI+XFjVmmQLM/dq6/GWu/+Xyx1ZmzbeSMmvoa/12FOhoLO23zF68xepXvdpQ/SN7xPiYlqL3c+MCz1SfoMuz3Lbj0ys/LwonCi+1tJxIo7vjzGPiMyUTgz2U4/5UTQRAMYmzQh0CudubiK/Y7+NZX8BB60p+iFDNFKhkNkJvrQXBeDjX2Y3BXF1JmxyAfL4WFD2u20ZbD1hgQBJdcucFjZ8XF7T7Stk3HTgyAbKWY+hoTrq1+XhP+1AgvJpSb5+cF9mEMNnI2avMS+R9btdXpGdkXpY1hiiTGJl3bQw99ZvM6iHs7WVS4RQqJod191u8XrdnD8STwWwPRVgrid1i8eLaBioZbXRqEbL1KvXX+ghMigli7akYAWUMnvP9VhwFf98kQWJcS2c8LPLUCydPnFNuV3f9Syy6OlJEwiMD3lIifEFMWaX4PIWlwwbv32yPp45wh1JwPuVYZtWya841m092skBDTcNPWkS2M8xNEci3K17IZmYCvwm2Z6CcUqCuVC/lH3FQowojOp+Urd3BBxfm3kHhqVc968bomBzdQ6ZL5ed1wyAKBYk41p/VX+8xmoQtZs134ec7veB9ndOBSiJA2nfiGyV5Y02/nL4QmMPo2Y6aj10oqO0ciOLpl8PQOO7cb3AmnxXwTavR1Ct91Ghr/OSfUKTqPaQiqcr/+H1t7z4Dw9h6eElwmZxNBbdonEjIfG8lmpYTnqpqUxiptzLyOWoLny+BndyRT3iapp00+ez5uI1h1QgXmucceaCQP4yxGr1yCaDYNhX/tMHvN6eNONUKTioO41EJKsh8hQ47iy4Ju/cM+WkE0Te+in3Dd+UF7ol+zUUGbL95eKpJQ1o0IWysVVXeYVHKYAV+OaRqRP8w0Zc6IfA5IYKNQNe8PvYFz7a3Usx2dyYxzmkE6EXn9+I69C+K6ciO8b/clXv5fGMyFvC6AcIXFfrUsHKiqKElV0YrD07+eqVl8Vtv/wmhT/dsAoC8Ldf9iFKjwcpnh4a7yMifj8RWmYt+cYxU1BExZ3NuT2iC+0ISImG70SeVvo+RZJG0xO3P6YTiiwCfXflRoQPf4dwr2UHsvzM33Nhh/6XvUAu4iWXRm2txKLcB6njFiql2KxvOBwguXZUndXTY7ihLozD0DkHtD9vDaA4cY3DeGqSlhEyg0uZm/HqeQT1eroPpKvj3cnHqDrosLYl7660Bmoip7gh8UbSrurODA/7qif6DO3Ede2bmUXy+UHAstiO/NuLgcyqdQGR+9Lmdh0YmVW2zvjCe/jaTFalWNYtkH7JqarHPK20NSvkUMQQLsXV0GvNuSi2YipJl/eBtisnN13j/SyvbjpeNgiDvs3S5CAw/E/aQ7kko6qhrNQn1xlhEfHX1o5T3U05g2w2VZLdP0BvZK9z7LCY453X+Ip+vM51DoqHxKnwQjlfWyeI3IW+GRZebrEo6m5pHYhKnsegDQ7PlUm5DX/r/cKmfQEEwElJXj4ZP3PTpMYR5JUkKprKFA2UsjMAe6NxaI7XPNHLYEGixEkhywBH9ZEuQQYk1oAdmCYJd4yRJpsc0t6JykamnYpNy0zqw6YF4rYNUL8WVVNby5zCZWkV8So8i1Cx4CN+oi99q2VXhLhUZleItf3fA3+RQQll05yk6L0R0+KVilHAihrxBTmFN9iW/B/abXL+T7lOYjXunGNbtylVV7BRLEoOvSDwG/kn3qtM/vUQVjPU/pMYbjM0ZaSUTnjA7jeGL+r3TMaUyQjkNMBwbY4oBQUrS5Zmh9aBAAW2/KKZR6RZymv53RIF1OHpwA8kw/7axDBB+HR8qy8wW3LvanjcpTzvod4k/1dOxnOELgmdfzbsG5tOAuCjHvcpVG6JyDjjGIThwopa2y26H9Jou/mXRffEC51CJhNJMM6UToECjENCr4YPy+ferqp2+2Y3/hbKORhNm6PVDZ1FpBtkzf7yJJ1dG0SCTfkzAv9yar1DaN/icAkpPLvWIwGb/JIkLk2zID1AekeAWAqDDfrFc4m2Vk28gdquERfol6X/AyjBlHmu90SMJ1+EED6Wu6K0xV7JP4t1s6ykNKxal19b7Fm1GsJEWTQ/BX2TJUlGzm6OsEe6NzZ6mxP/WYMWsCE5lunE1G4wxkUHoKMBuervg0KUL0BpZyQbgO9OdvKx4uXSqzfFO7dpYRDlxtP8/zBULezH2ZMym7jq7OV5Xo5PAB/MZxW3RW+z1NtgxBIlVUN55ef94eliIywJoyY6l9ZANr3E2eSn0NvogGu1jpixajGUsLqJNgBh+g57hXDzev33Zu/+jXzBNS5ruFDgZs30/R2ssTSQYcWiVbHim6CZUbGk2ykh7nls3Op7CeSgW2BNUx+3pphweL8aLi71swoXRGK5cdDyXSrNWJeKvhx1sry6KIG30YEUax/Rw8ahQziaPYTct+cpkYqwtz1Vk4bTWY+JMdIMguveYpRolpKmUilUACE0N9ODqdqBX9sdM8wMe9UHYRdDp2FuhyzMDooD4VpF0NqQXwoCzSlr4PTLcYB1CCZK71AjYQia4HMAMHv5DZty5TG9PwjtQuAAP5/l0g2WDDHfexPB3gURmiLpo+ueFHBxQipEm8Fafqe2Acu+O7myFBviR+oD6q5tEtoh/HCtgn2m8c857y6+ehLb8nQzn2XzWU04pxidiP6FgcUpgiRRJZwAhI7ExcZJM8HDoP2Lozz/uODepMeGwd+/VRe1W1s3xakQcp/nqE3NNymcMADro4SU6dlqytL6myT6Ow0O5QTPvyeudoZq1S2O2ofjxiN5lEq7iy5aEQCA1P6jtprGTY4FY+FFlDO7cnmPMYfnPAS3vr2KvJfCm/Z6U+LejoSW15VfMKCmhf2akvTVs4gusyDamaMXxInClGiULhrXzrUBaQ7KCoFlbwpawIA4ykZREIVJQ/NfLTRuQ69H7cms6idUqTiAI0kphj3zMqfjZVuMc6eCXhVzrBXrd9gGs/AJ1HC2Y7RfShVCLyBfN5vNL7niiI/470zczfrsSnYPVTU2/YotSBfaEhGGdh8SumY4wygsGDJwgj15QfhogiINxKcGFQNBYFc2zrKtuPeA3Gm4oQOnOWw/rbdwfjVxFX67oZr0RXEbuRcNHfutm24X9HcCpsOVeAKzO7g7Hn2VQ/w+Z2wLSJuo/VsYRuaVGd2y0bn17SX0jMy1Wlhum1SW3OERaUl5tj/eqrOfErDbvW0KPA/VLa22IjrNpi/NnVh1wXul9FxE4GKF6fGJN+/xWp+zaSkeHNUbLQFR/S5AxE19XxghMp7qEjAdXY5+2maivA0bUtOTrV2LIa2y9cFbv2ScUNJ+f2uqgN21YO3BQIGBTF229togCLsfryIiwyKSvp51qTTwlHUpI/mYaIZ4Hw9Rrt3GQt4UPNAHlwm8IaXzXSwWkB2JHjyNT+zodsr8PRB7P00hdhsFr0vHXi96cAn/jGxvybV1cvUWqOG+YdWxoQVlX/ydD8XjtYWk8iqyZYHmuEglAOJMYQXaZq8sVu0iYOyvJ3jyiaNLb9WbxEl3LiFlGTADk7CjJibLPy95bn6pHp8bMKQuQAAiDCHssLbsh0+VYMuNgd8pfJ14fu6iIL0j9Snh6cIedGp0zIXgC1MWLNc8hwSU4xNXTfproZ9c8Mp0RsrlcIVa1QSqYEQ5it5JnpDYYa+23tUNtM8bu57HRaD7tL3hBdJTRkufvD0O60c3zuMqLiDxKhwDnz1uAMOHsr5/1O2B+YBxRWtbbLCZdqY/hyMeKCLAuIqEUbI0OWcCKgVoMWIW0/tr/XzlgfTMljg2cGz8BjYYZRTHgU/jyjn8IkspIfNiZq/NdVgFTkHMUTPoUHBmHa5I2XvkRjLcMIudFGeEhx5WldSco73jP6gzPcrRRkIphd65KD2V1wn5p/fjYBc4Pw2ii5086UCxQLbeLWejqQUOB82hf07L4Iz37fxUAIHJ0TWNYnj3p9KgT3CeRbKrM8B5rsl3yq1mqf+MAXL2bCGpRIv4YVHqJs09nodXYacK1AGqB450+C+eyfbtf7fwWx8kcyOPL2ZnRD0hY8Ht/gWiP5FwAABZAACIWxh0fxMNXGHzd35RG9Dbk+2Lcms5ExZFnVZ76517zIOYPsRoqyPKx3c5iW6DhviHDegFD0DF44DWdPyc5lS5M2UCpqPKYTQ/U6yY8cX/T5k5F3sFZ9Se6Ju5tC5N8CFRQIrg3p4EZKQRGIQQYlAPRyODFe1AyvhTuRm9Z5PvcxaGFsUfYMeUuDWHjDrgf4hEaADxro5YKRnvjIu9K3td+rIrNfSzIBV9mocgZ6YGhfMnffhh1pPVLmaYZ0vstl7MVEdECrEWTaI+X9z9RVZnFSbdMvH/9OD5yW6OKB7JGcsEgPv/JbvKzQpAfPZZVUXXarGXGQHjewPHrrjzHcr40zBeYjBlu5DgLKNwpBzn88MDpjgIcMGppIjc5bKs/Sda7vDbebVksgFL1fP+sXjT2WBUJ8FGJGPooxWRxFLm6YXtTfDX6fs+JDWQwNzvYhA+DZJkRyvwhzw0+dorfmR0kexAPefJ1O2k5Sk/wHxIjP1ANIBln00l1WprFGqfhVPvYBFrzCw1OCxIQbHkP1If4ZuJJ0lvrHMWe1kFNg49+PPMEbR/YSyA0OUhdFG247Bt/s7VOMZa+Zu8NzU5p4nOoKWO48+88UDpwwuEojshxuMwE9G5tPTB5YAAAGP/pY2zlNMxdkigEeZ/NFZ0MXHXb9y4MhJQ0uAkBi7eXKzb9RrsokxeQwdwdjYWZHClFOGF/9B6uYkShOGqWjR9iPip9vnJ4V2gg+YM0O6DfZtERJxx83VsSXHnAUl7SwfwI7AsjnseLNCtGhlq01ukuZ9IHTOF5kyogQzTSaGkV3OGHXBimvBLy0jlzpzR8Eb8836ycUMhV20n5/odErJmp/PWFbcrgUmw5fjdVufSU6zQcat5ynNVg+ZrOyx0C3WUlIVhcpK2A+4zqlUu9tut8RQ28/LuRJ76R0zU6fpdemnczW2aEVHzmKP/VtoZjz0fRlKyAf/wbsZHqc35xe5l32W+A0x8cAqM+qIcjzBGFD7ICdPf/GL8fOy6ziW0zZl+qtW7PzOpykUUgfkz0KnI/OAxKyIzgVpibLW9zZwTSIZqLn8yh1L5Tzhb8+rFzYA4B/tykbzVHvsBOlI1C2J3ELKyTAL1leLgWwRK7HNzqtY7dzw+bUiJsO6Xp5esaz7gW9mPHOdHBAAEprqiMEK9dUNWI3m3yx/xkFLPoKyFqvGSqKVRRawkF5wUgsbb3DBrHxvFEgC6onX73QX1yvJb0eyTJqoEa6gKtA9QkvjO2gy7ckgcjks1ESkygs98TGyCvnYTzSVLp2RBm7mNiFCt8aGzJUE8OJ1+iyvkAypFLuE1KP1qhVQPj0GppD59rX//eIY8Ec3B7kuLDJM34wSlpZvgcUKqjMvyeIm/DgXzb1at9jWOg1zYBBw1EYj2cX0aCmzQvfCfFsYZtnAP0//8muiqbX+VTBTuIJKWPpEPrWRhrOyJL7CC9IWFJDnXm52JcWCJmzxc90Qg9GPnxzbYHIIMoEigX2n9QC8J2P3xSup4w5C8zrepAew8pkM7b2+FN2QffhRZeT0YJs22uCLVLiSnCFz+edhjj/vtPLJp2tDYxqhoXsQubZwDAJpQuMiEACprrGizBgJaDoLghjTuVjCHziGRf/n5p16UknxcAobvMU8+PgINsgPo9FGW1Efz/LCKxOLHieoT9FMK2u/XWTc6uJCTs1V4SBYzm9vEhaCYOtN2Gy3lGjVbxxn4gUlIMiyPOSPNKGfaW4sRltlSf+KbHVbCSY6vQkSOuu7KnQs7KLzFetpB7ztjEpkSSqcNZglkK+jYgLjwBHaPxGaLwu469mqhnnJhT+euVg4PnCmcdiT7UON53hZA1qbli6xOJ6PpWIRArCeLZIs0fQ/1bo+m5/7lThx8F7F4u/9TuvFIA65fo+mNCFvL/fZaVGrPiehI0+pr2khEu+ZG1p+merTf/8XZ+kMO9Heg3+iOM3X1yeu/Ed7l/BSeA6GxzbYwLC8PlXJQikh1NBCt+mlnkf87pDH1k3x0o4Yv4ZOtPEJDDurVhdbXWy6uNDU70LYFe4TWhHoPKsIXOrDTXvy5eHlvJ/hPbsm1imydWKYLpEgVP20f5Nen13ZTQJYC2aIA7qkobfaudnMfiF3xNJghkTRUAx0hyUKSzH5/ju+gy/2yToNtAu2BrPxoPPCVgyfmqSeBGUWScw6fYjvatjHiH2oHG71MiLuB886NZ+Tpmsrf3pBTIvKsVH+siVzqX405yrHx7TaZzMdR4Oo5+/Tm1qbA9enw8+ytFB1eBvPpsPVW05WtChL7WkRP8Xd8Lh+UOHlZofPudXIZ6DKIrTmcsiglklRAzRJxHEuPGpj2Qz19AvkdtY5d92u3tT/RSm6zaAJ2+eqXe3ff/qxhtCMsVx3bPD8gG3QTilKnh3+u+XlAKrBx8NBTxUJCAChVr63gqavPVfl4xhAFCQ5kJ+kTEbpYgO6oSb6BOTVs/9p/S4OyrJ/30NNOtyc8qDvAnVsjPQia8Xz6zSE+9r6NSHiewDLHxaYkLS7EzjJAeVqtTOKf3f4ikEQzcdX4U9U2oPFpqT6v5T7ljplUL0wYcqX+wCcRh66IUhzOVhDYWqa9YQIbPvDHoSX3+sb5Kr5wnPhQH5pwTNi05IyOaDwr+3Z7rbBZlSFK4oR63Ln78ow9vRjPHkX/7olNFq1ua83YjCw3bTdFqmge40vKfXD/QXnGAPG7OgufaA5SbLb7cQiT/No01pD8LNyAwk4F9YOhYFjFBepA4hI14sptOE9wi2LRABMNA4yy90Coxpuu4c/d0BefzKZQcen0Ej3kmnrYEAfWnW7/81q+o/AunidFdnpTMC0tPxqIP+nLkFECyaL5tMwyZpVmybGdLp7vo5W21mAOd4aewYPYO5cpsvevhYICG4S5xG5I2aEEytTWZAb5+D1PKK/ED9e2ivTSh4/esS2yVjEtjrNESyOOt09V/wIGw0FP0Ubk7tTQIvZfJ4KPmU8HoXcvviCkdAAJ2NtaH8OjPaj4j5nWSNB5u7BuMA7MhXB2fDwhqO5kCvNJkEYdTLBYeUWksuEHFvj/fuGJYyO4ADVnar5lbOq9MQd5FL59YY0XrYWbFtBU41AiGI5s9BdwiYTPeBxn8K80ed/xEzzQZewqXn5V9lWb2T7UJfov8MfRFisHVLmaY/QmWKCPME519FTq4OMtks/hsdCHvWSM1VpENRLd5R5qOmPGfhGAYoGcII+2e7YaBJtK7NOFIIS/tNokWH6OfOKM2GMi7ll67zUwjXENxo9mJViLp/09WoplvGoQx+EaP2mhcCst36oOtocK+Ti7CAK5dsadKWgwzuVhYYrPrC6xO3/ta3uO0VMb6XoTW8Pjol3Dck4HZJTTEhmIBb5AjjlH+8GOBeJZByOMxj4tcFKymLune0WfjeVcX0oGLeyMO5WKO9fTPJA0/XJcOOGCYUVJjICAQn5I4cojSopPFDFMy9ZoFmtB8DF0BQ4lu4n9K/6VA28gStTkIPe2W8oJqL7KZQAKD8jz4fusnHgt/LmPLGZBGnKVpcw3g3plm51U5rzHi4558ZbDVC+0ruLSL42QY9t44gvP/3O8R1qdOvPHDlvbs2rIUAzLxT74jm8aqBYDK7vmPtMbGLxpdEfaKuhEfg3SU3PRgS8a1DDThaF1AvtWftcL5dTJfiaqOOapCDeWPPkZLGPqsltD/W9/bP4codZaBkDI3q8tkJnSy5PDLw0Qd6lDxVI2XtV8VsN9bDe0Kiva2FvSxWILmwEJ2JWuiqKaPDhpO8fQ8o3U8I9ShgR6ZD8aOVsQKqry8YNL9KP03U86OLGQt/8u5BpxFZ8ypaxL/SN1QrauasTaIgPB76Xrk3ABFwzxiI7pig0W43nV1TxAW2IKzE6GDejUfMBUmq9NnbINy6864IXQ45nTjGzQsL9s83oUdxtRnzStRbeUWahsa4OqnjVSxHVWz1gpRtVuqeRglJMFuja4h8jcE2vae9tMt35vGU0BAi+TyNzMRvLnMPw02B6cbjYWoQU1UPisUbg3zBrui2rBZzQtZKb6LrEQmZeI+LQ0chmvuRLb79iYCPjUum/vQbiCwbj/r75psHxGx/9ppxs3D3YIEn1XVKN4tGF9wAdox59jX1TkKFs9KP+u01YmmQOW423CMp9t++aHIBlOyjNKDVi2RfxkvDr+m6ZOvE56Q0dB37xAxlVm0juUttDuDfX+AYSyC3FNwjtagAAAAAAAAAAAAAA' },
        { yaw: 0, src: 'data:image/webp;base64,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' },
        { yaw: 35, src: 'data:image/webp;base64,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' },
        { yaw: 90, src: 'data:image/webp;base64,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' },
        { yaw: 180, src: 'data:image/webp;base64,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' },
    ];
    const mascotViews = liteShellEl('span', 'xz-mascot-views');
    const mascotViewImgs = XZ_MASCOT_VIEWS.map((v) => {
        const im = document.createElement('img');
        im.src = v.src; im.alt = '吉祥物'; im.draggable = false;
        im.style.opacity = v.yaw === 0 ? '1' : '0';
        mascotViews.appendChild(im);
        return im;
    });
    navToggle.appendChild(mascotViews);
    // yaw 引擎：场景决定目标转角，弹簧平滑跟随；点击转整圈看背面。
    const xzYawState = { yaw: 0, dragYaw: 0, pressYaw: 0, spinFrom: 0, spinTo: 0, spinStart: 0, last: 0 };
    const xzMascotSpin = () => {
        xzYawState.spinFrom = xzYawState.yaw;
        xzYawState.spinTo = Math.round(xzYawState.yaw / 360) * 360 + 360;
        xzYawState.spinStart = performance.now();
    };
    // 转圈流畅: 缓存方位表/上帧状态, 每帧只写两张参与淡化的图;
    // 淡化用近线性混合(旧 smoothstep 在关键方位停滞、中间猛窜, 显卡顿)。
    const XZ_YAW_PTS = [[-180, 5], [-90, 0], [-35, 1], [0, 2], [35, 3], [90, 4], [180, 5]];
    let xzYawSeg = -1, xzYawFront = -1;
    const xzYawOp = [-1, -1, -1, -1, -1, -1]; // 上帧 opacity, 量化后没变就不写 DOM
    const xzApplyYaw = (yaw, sharp) => {
        let y = ((yaw + 540) % 360) - 180;
        if (Math.abs(y) <= 4) y = 0; // 正面死区: 待机只显示正面单图, 绝对清晰无重影
        let seg = XZ_YAW_PTS.length - 2;
        for (let i = 0; i < XZ_YAW_PTS.length - 1; i++) {
            if (y <= XZ_YAW_PTS[i + 1][0]) { seg = i; break; }
        }
        const a = XZ_YAW_PTS[seg], b = XZ_YAW_PTS[seg + 1];
        const t = (y - a[0]) / (b[0] - a[0]);
        // 锐化混合: 慢速时 e=t^3/(t^3+(1-t)^3), 8° 时副图仅 3%(旧版 20% 重影发糊);
        // 转圈/拖动快速时 sharp=false 近线性, 防中段跳变。
        const e = sharp === false
            ? t * 0.75 + (t * t * (3 - 2 * t)) * 0.25
            : (t * t * t) / (t * t * t + (1 - t) * (1 - t) * (1 - t) + 1e-9);
        if (seg !== xzYawSeg) {
            xzYawSeg = seg;
            mascotViewImgs.forEach((im, i) => {
                const on = i === a[1] || i === b[1];
                im.style.visibility = on ? 'visible' : 'hidden';
                if (!on && xzYawOp[i] !== 0) { xzYawOp[i] = 0; im.style.opacity = '0'; }
            });
        }
        // opacity 量化到 1/128: 慢转时多数帧数值没变, 跳过写 DOM(旧版每帧写两张图)
        const oa = Math.round((1 - e) * 128) / 128, ob = Math.round(e * 128) / 128;
        if (xzYawOp[a[1]] !== oa) { xzYawOp[a[1]] = oa; mascotViewImgs[a[1]].style.opacity = String(oa); }
        if (b[1] !== a[1] && xzYawOp[b[1]] !== ob) { xzYawOp[b[1]] = ob; mascotViewImgs[b[1]].style.opacity = String(ob); }
        const front = Math.max(0, Math.cos(y * Math.PI / 180));
        if (Math.abs(front - xzYawFront) > 0.03) {
            xzYawFront = front;
            navToggle.style.setProperty('--xz-frontness', front.toFixed(3));
        }
    };
    let xzYawBob = 999, xzYawSleep = null;
    const xzYawLoop = (now) => {
        requestAnimationFrame(xzYawLoop);
        if (document.hidden) { xzYawState.last = now; return; }
        // 不再限 30fps: 跟随屏幕刷新率(60/90/120Hz); 平滑改 dt 指数, 帧率无关。
        const dt = Math.min(50, Math.max(1, now - (xzYawState.last || now)));
        xzYawState.last = now;
        const cls = navToggle.classList;
        let target = 0; // 待机静止正面, 不晃不糊(旧版 ±8° 常转+浮动=一直重影)
        let bob = 0;
        if (xzYawState.spinStart) {
            // 850ms 转整圈峰值角速度过高(30fps 时一帧跳 ~28°); 放慢到 1500ms,
            // 正弦缓入缓出峰值仅均速 1.57 倍, 60fps 每帧约 4-6°, 不跳方位。
            const p = Math.min(1, (now - xzYawState.spinStart) / 1500);
            const e = 0.5 - 0.5 * Math.cos(p * Math.PI);
            xzYawState.yaw = xzYawState.spinFrom + (xzYawState.spinTo - xzYawState.spinFrom) * e;
            bob = -7 * Math.sin(p * Math.PI);
            if (p >= 1) { xzYawState.spinStart = 0; xzYawState.yaw = 0; }
        } else {
            if (cls.contains('is-dragging')) target = xzYawState.dragYaw;
            else if (cls.contains('is-pressed')) target = xzYawState.pressYaw;
            else if (cls.contains('xz-prog-look')) target = 16 * Math.sin(now / 4800 * Math.PI * 2);
            else if (cls.contains('xz-prog-typing')) target = 5 * Math.sin(now / 2800 * Math.PI * 2);
            else if (cls.contains('xz-prog-sleep')) { target = 5; bob = 0.3 * Math.sin(now / 5000 * Math.PI * 2); }
            else if (cls.contains('xz-prog-combo')) target = 28 * Math.sin(now / 1600 * Math.PI * 2);
            xzYawState.yaw += (target - xzYawState.yaw) * (1 - Math.exp(-dt / 180));
        }
        const bobQ = Math.round(bob * 10) / 10;
        if (bobQ !== xzYawBob) {
            xzYawBob = bobQ;
            navToggle.style.translate = `0 ${bobQ}px`; // 独立属性, 不与物理层 transform 抢
        }
        const sleeping = cls.contains('xz-prog-sleep');
        if (sleeping !== xzYawSleep) {
            xzYawSleep = sleeping;
            mascotViews.style.filter = sleeping ? 'brightness(0.92) saturate(1.05)' : '';
        }
        xzApplyYaw(xzYawState.yaw, !(xzYawState.spinStart || cls.contains('is-dragging')));
    };
    requestAnimationFrame(xzYawLoop);
    window.__xzMascotYaw = xzYawState;
    navToggle.classList.add('xz-state-idle');
    const coreGlow = liteShellEl('span', 'xz-core-glow');
    navToggle.appendChild(coreGlow);
    const stackLights = liteShellEl('span', 'xz-stack-lights');
    stackLights.innerHTML = '<b></b><b></b><b></b>';
    navToggle.appendChild(stackLights);
    const mascotBubble = liteShellEl('span', 'xz-mascot-bubble');
    navToggle.appendChild(mascotBubble);

    const savedPos = getExtensionSettings().mascotPos;
    if (savedPos && Number.isFinite(savedPos.x) && Number.isFinite(savedPos.y)) {
        navToggle.style.setProperty('--xz-mascot-x', `${savedPos.x}px`);
        navToggle.style.setProperty('--xz-mascot-y', `${savedPos.y}px`);
    }
    let navToggleIdleTimer = null;
    const wakeNavToggle = () => {
        navToggle.classList.remove('is-idle');
        window.clearTimeout(navToggleIdleTimer);
        navToggleIdleTimer = window.setTimeout(() => navToggle.classList.add('is-idle'), 4000);
    };
    const mascotPhrases = ['', '', '嘿嘿', '别戳啦', '要晕啦', '投降投降'];
    let mascotCombo = 0;
    let mascotComboTimer = null;
    let mascotBubbleTimer = null;
    let mascotVideoTimer = null;
    // 程序动画：单张正面图，比例锁死，只做浮动/倾斜/等比缩放，不换图不用视频帧
    const playMascotVideo = (name, ms = 2600) => {
        navToggle.classList.remove('xz-prog-idle', 'xz-prog-typing', 'xz-prog-sleep', 'xz-prog-click', 'xz-prog-combo', 'xz-prog-dragHug', 'xz-prog-dragScruff', 'xz-prog-look');
        void navToggle.offsetWidth;
        navToggle.classList.add(`xz-prog-${name}`);
        if (name === 'click') xzMascotSpin();
        navToggle.dispatchEvent(new CustomEvent('xz-mascot-action', { detail: { name } }));
        window.clearTimeout(mascotVideoTimer);
        if (ms > 0) {
            mascotVideoTimer = window.setTimeout(() => {
                if (!navToggle.classList.contains('is-dragging')) navToggle.classList.remove(`xz-prog-${name}`);
            }, ms);
        }
    };
    const playMascotAnim = (cls) => {
        navToggle.classList.remove('xz-anim-squash', 'xz-anim-jump', 'xz-anim-wiggle', 'xz-anim-hug');
        void navToggle.offsetWidth;
        navToggle.classList.add(cls);
    };
    const showMascotBubble = (text) => {
        if (!text) return;
        mascotBubble.textContent = text;
        mascotBubble.classList.add('is-show');
        window.clearTimeout(mascotBubbleTimer);
        mascotBubbleTimer = window.setTimeout(() => { mascotBubble.classList.remove('is-show'); mascotBubble.textContent=''; }, 2600);
    };
    window.xzMascotSay = showMascotBubble;
    // 心屿状态：待命心核明暗 / 思考栈片点亮 / 生成稳定发光 / 完成暖光一次 / 异常降亮
    let xzStateTimer = null;
    const xzSetMascotState = (state, holdMs = 0) => {
        navToggle.classList.remove('xz-state-idle', 'xz-state-thinking', 'xz-state-generating', 'xz-state-done', 'xz-state-error');
        navToggle.classList.add(`xz-state-${state}`);
        window.clearTimeout(xzStateTimer);
        if (holdMs > 0) xzStateTimer = window.setTimeout(() => xzSetMascotState('idle'), holdMs);
    };
    window.xzMascotSetState = xzSetMascotState;
    // 多密钥池切换提示：读响应头气泡告知
    if (!window.__xzFetchHooked) {
        window.__xzFetchHooked = true;
        const origFetch = window.fetch.bind(window);
        window.fetch = async (...args) => {
            const res = await origFetch(...args);
            try {
                const notice = res.headers?.get?.('x-xz-key-notice');
                if (notice) showMascotBubble(decodeURIComponent(notice));
            } catch {}
            return res;
        };
    }
    // 系统提示走气泡：短的直接说，长的只说概要，点气泡展开全文卡片
    let xzLastNotice = '';
    const xzShowNoticeCard = () => {
        if (!xzLastNotice) return;
        let card = document.getElementById('xz-notice-card');
        if (!card) {
            card = liteShellEl('div', 'xz-notice-card');
            card.id = 'xz-notice-card';
            card.innerHTML = '<div class="xz-notice-text"></div><button type="button">知道了</button>';
            card.querySelector('button').addEventListener('click', () => card.remove());
            document.body.appendChild(card);
        }
        card.querySelector('.xz-notice-text').textContent = xzLastNotice;
    };
    mascotBubble.style.pointerEvents = 'auto';
    mascotBubble.addEventListener('click', (e) => { e.stopPropagation(); xzShowNoticeCard(); });
    const xzNotice = (msg, kind) => {
        const text = String(msg || '').replace(/<[^>]+>/g, '').trim();
        if (!text) return;
        xzLastNotice = text;
        if (kind === 'error') xzSetMascotState('error', 4000);
        if (text.length <= 20) {
            showMascotBubble(text);
        } else {
            const head = kind === 'error' ? '出错啦，点我看' : kind === 'success' ? '好啦，点我看' : '有消息，点我看';
            showMascotBubble(head);
            window.clearTimeout(mascotBubbleTimer);
            mascotBubbleTimer = window.setTimeout(() => { mascotBubble.classList.remove('is-show'); mascotBubble.textContent=''; }, 6000);
        }
    };
    const hookToastr = () => {
        if (!window.toastr || window.toastr.__xzHooked) return !!window.toastr;
        for (const kind of ['success', 'error', 'info', 'warning']) {
            const orig = window.toastr[kind]?.bind(window.toastr);
            if (!orig) continue;
            window.toastr[kind] = (msg, title, opts) => {
                const full = [title, msg].filter(Boolean).join('：');
                if (String(full).length > 60) { xzNotice(full, kind); return orig(msg, title, opts); }
                xzNotice(full, kind);
            };
        }
        window.toastr.__xzHooked = true;
        return true;
    };
    if (!hookToastr()) { const t2 = setInterval(() => { if (hookToastr()) clearInterval(t2); }, 1200); }
    // 生成状态：打电脑 + 气泡提示
    const bindGen = () => {
        try {
            const ctx = window.SillyTavern?.getContext?.();
            if (!ctx?.eventSource || !ctx?.eventTypes) return false;
            const et = ctx.eventTypes;
            const pushHost = (st) => { try { xzHostBridge()?.setGenerationStatus?.(st); } catch {} };
            ctx.eventSource.on(et.GENERATION_STARTED, () => { window.xzGenerating = true; pushHost('thinking'); xzSetMascotState('thinking'); playMascotVideo('typing', 0); showMascotBubble('思考中…'); });
            if (et.STREAM_TOKEN_RECEIVED) ctx.eventSource.on(et.STREAM_TOKEN_RECEIVED, () => { if (window.xzGenerating) { pushHost('streaming'); xzSetMascotState('generating'); } });
            if (et.TOOL_CALLS_PERFORMED) ctx.eventSource.on(et.TOOL_CALLS_PERFORMED, () => pushHost('tool'));
            ctx.eventSource.on(et.GENERATION_ENDED, () => { window.xzGenerating = false; pushHost('done'); xzSetMascotState('done', 2600); showMascotBubble('好了！'); });
            ctx.eventSource.on(et.GENERATION_STOPPED, () => { window.xzGenerating = false; pushHost('done'); xzSetMascotState('idle'); showMascotBubble('停下啦'); });
            if (et.MESSAGE_RECEIVED) ctx.eventSource.on(et.MESSAGE_RECEIVED, () => {
                const local = xzHostLocalSettings();
                const nb = window.AndroidSystemNotificationBridge;
                if (local.enableNotification === true) nb?.showNotification?.(JSON.stringify({
                    notificationId: `st-message-${Date.now()}`, title: '心栈 Lite', body: '您收到了新消息' }));
                if (local.enableSoundNotification === true) nb?.playAlertSound?.();
            });
            xzApplyCompactChat();
            return true;
        } catch { return false; }
    };
    if (!bindGen()) { const t = setInterval(() => { if (bindGen()) clearInterval(t); }, 1500); }
    const mascotTap = () => {
        if (navToggle.dataset.xzDocked) {
            const r = navToggle.getBoundingClientRect();
            const x = navToggle.dataset.xzDocked === 'left' ? 8 : window.innerWidth - r.width - 8;
            navToggle.style.setProperty('--xz-mascot-x', `${x}px`);
            delete navToggle.dataset.xzDocked;
            showMascotBubble('我出来啦！');
            playMascotVideo('click', 2600);
            return;
        }
        mascotCombo += 1;
        window.clearTimeout(mascotComboTimer);
        mascotComboTimer = window.setTimeout(() => { mascotCombo = 0; }, 900); // 真机连点间隔放宽到 900ms
        if (mascotCombo >= 4) {
            playMascotAnim('xz-anim-hug'); playMascotVideo('combo', 3200);
            spawnMascotHearts(navToggle);
            showMascotBubble(mascotPhrases[Math.min(mascotCombo, mascotPhrases.length - 1)]);
        } else if (mascotCombo === 3) {
            playMascotAnim('xz-anim-jump'); playMascotVideo('combo', 3200);
            showMascotBubble(mascotPhrases[3]);
        } else if (mascotCombo === 2) {
            playMascotAnim('xz-anim-jump'); playMascotVideo('click', 2600);
            showMascotBubble(mascotPhrases[2]);
        } else if (['panel', 'chatdisplay', 'host', 'floating'].includes(document.body.dataset.xzPage)) {
            // 功能子页面：点吉祥物直接返回，不弹导航
            playMascotAnim('xz-anim-squash');
            setLiteShellNavCollapsed(true);
            if (document.body.dataset.xzPage === 'panel') {
                closeLiteShellDrawer();
            } else {
                showLiteShell('more');
            }
        } else {
            playMascotAnim('xz-anim-squash');
            playMascotVideo('click', 2600);
            setLiteShellNavCollapsed(getExtensionSettings().liteShellNavCollapsed !== true);
        }
        wakeNavToggle();
    };
    const spawnParticles = (host, cls, count, colors) => {
        host.querySelectorAll('.xz-particle').forEach((el) => el.remove());
        // 粒子挂在吉祥物本体上、以其中心为原点（CSS left/top 50%），
        // 拖动/落位/回弹时原点随本体走，不用一次性屏幕坐标，避免脱节。
        for (let i = 0; i < count; i++) {
            const dot = liteShellEl('span', cls);
            const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
            const dist = 46 + Math.random() * 54;
            dot.style.background = colors[i % colors.length];
            dot.style.setProperty('--xz-px', `${Math.cos(angle) * dist}px`);
            dot.style.setProperty('--xz-py', `${Math.sin(angle) * dist - 18}px`);
            host.appendChild(dot);
            dot.addEventListener('animationend', () => dot.remove(), { once: true });
            window.setTimeout(() => dot.remove(), 1000);
        }
    };
    const spawnMascotHearts = (host) => spawnParticles(host, 'xz-particle xz-particle-heart', 8,
        ['#ff8fab', '#ffb3c6', '#ff8a3d', '#ffd6a5']);
    // 即时物理反应层：弹簧积分，压扁/拉长/摆动/回弹都实时跟手指
    const mascotPhys = { sx: 1, sy: 1, rot: 0, vsx: 0, vsy: 0, vrot: 0, tx: 1, ty: 1, trot: 0, raf: 0 };
    const mascotPhysStep = () => {
        const k = 0.22, damp = 0.72;
        for (const [v, t, vel] of [['sx','tx','vsx'],['sy','ty','vsy'],['rot','trot','vrot']]) {
            mascotPhys[vel] = (mascotPhys[vel] + (mascotPhys[t] - mascotPhys[v]) * k) * damp;
            mascotPhys[v] += mascotPhys[vel];
        }
        const img = navToggle.querySelector('.xz-mascot-views');
        const animScale = parseFloat(navToggle.dataset.xzAnimScale || '1') || 1;
        if (img) img.style.transform = `scale(${(mascotPhys.sx * animScale).toFixed(3)}, ${(mascotPhys.sy * animScale).toFixed(3)}) rotate(${mascotPhys.rot.toFixed(2)}deg)`;
        const settled = Math.abs(mascotPhys.sx-1)<0.002 && Math.abs(mascotPhys.sy-1)<0.002 && Math.abs(mascotPhys.rot)<0.05
            && Math.abs(mascotPhys.vsx)<0.002 && Math.abs(mascotPhys.vrot)<0.05 && mascotPhys.tx===1;
        mascotPhys.raf = settled ? 0 : requestAnimationFrame(mascotPhysStep);
        if (settled && img) img.style.transform = `scale(${animScale})`;
    };
    const mascotPhysKick = (tx, ty, trot) => {
        mascotPhys.tx = tx; mascotPhys.ty = ty; mascotPhys.trot = trot;
        if (!mascotPhys.raf) mascotPhys.raf = requestAnimationFrame(mascotPhysStep);
    };
    const mascotPhysRelease = () => mascotPhysKick(1, 1, 0);
    let dragState = null;
    navToggle.addEventListener('pointerdown', (event) => { window.clearTimeout(navToggle.__xzDockTimer); window.clearTimeout(navToggle.__xzSettleTimer); navToggle.classList.remove('is-settling');
        const rect = navToggle.getBoundingClientRect();
        dragState = {
            startX: event.clientX, startY: event.clientY,
            baseLeft: rect.left, baseTop: rect.top,
            offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
            moved: false, lastX: event.clientX, lastTime: performance.now(),
            finalX: rect.left, finalY: rect.top,
        };
        navToggle.setPointerCapture(event.pointerId);
        dragState.longTimer = window.setTimeout(() => {
            if (dragState && !dragState.moved) {
                dragState.longPressed = true;
                showMascotBubble('小精灵设置');
                openMascotSettingsPanel();
            }
        }, 600);
        // 按压反馈：朝触点倾斜 + 压扁
        const tiltX = ((event.clientX - rect.left) / rect.width - 0.5) * 22;
        const tiltY = ((event.clientY - rect.top) / rect.height - 0.5) * -18;
        navToggle.style.setProperty('--xz-tilt-x', `${tiltY}deg`);
        navToggle.style.setProperty('--xz-tilt-y', `${tiltX}deg`);
        navToggle.classList.add('is-pressed'); xzYawState.pressYaw = Math.max(-50, Math.min(50, tiltX * 2.4)); mascotPhysKick(1, 1, tiltX * 0.3);
        wakeNavToggle();
    });
    navToggle.addEventListener('pointermove', (event) => {
        if (!dragState) return;
        const dx = event.clientX - dragState.startX;
        const dy = event.clientY - dragState.startY;
        if (!dragState.moved && Math.hypot(dx, dy) < 7) return;
        if (!dragState.moved) {
            dragState.moved = true;
            window.clearTimeout(dragState.longTimer);
            dragState.size = navToggle.getBoundingClientRect().width;
            navToggle.classList.add('is-dragging'); playMascotVideo(Math.random() < 0.5 ? 'dragHug' : 'dragScruff', 0);
            document.body.classList.add('xz-ring-dragging');
        }
        const size = dragState.size;
        const x = Math.min(Math.max(event.clientX - dragState.offsetX, 0), window.innerWidth - size);
        const y = Math.min(Math.max(event.clientY - dragState.offsetY, 0), window.innerHeight - size * 720 / 516);
        dragState.finalX = x;
        dragState.finalY = y;
        // transform 直跟手指（合成器层，不触发重排重绘），松手才落位
        const now = performance.now();
        const vx = (event.clientX - dragState.lastX) / Math.max(now - dragState.lastTime, 1);
        dragState.lastX = event.clientX;
        dragState.lastTime = now;
        const lean = Math.max(-18, Math.min(18, vx * 20));
        const speed = Math.min(Math.abs(vx), 2.2);
        xzYawState.dragYaw = Math.max(-90, Math.min(90, vx * 60));
        mascotPhysKick(1.35, 1.35, lean * 0.9);
        navToggle.style.transform = `translate3d(${x - dragState.baseLeft}px, ${y - dragState.baseTop}px, 0) rotate(${lean}deg)`;
        // 环形烟花中心每帧跟吉祥物中心走，导航关着也要更新，否则圆心停在旧位置
        layoutRadialNav();
    });
    const endDrag = (event) => {
        if (!dragState) return;
        const wasDrag = dragState.moved;
        const wasLongPress = dragState.longPressed === true;
        window.clearTimeout(dragState.longTimer);
        // 按抬起坐标落位，不用最后一次 move 的旧坐标，避免快速甩动时落点与烟花错位
        let dragFinalX = dragState.finalX;
        let dragFinalY = dragState.finalY;
        if (wasDrag && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
            const size = dragState.size || navToggle.getBoundingClientRect().width;
            dragFinalX = Math.min(Math.max(event.clientX - dragState.offsetX, 0), window.innerWidth - size);
            dragFinalY = Math.min(Math.max(event.clientY - dragState.offsetY, 0), window.innerHeight - size * 720 / 516);
        }
        const dragStateSize = dragState.size || navToggle.getBoundingClientRect().width;
        const dragBaseLeft = dragState.baseLeft;
        const dragBaseTop = dragState.baseTop;
        dragState = null;
        navToggle.classList.remove('is-pressed', 'is-dragging');
        document.body.classList.remove('xz-ring-dragging');
        navToggle.style.setProperty('--xz-lean', '0deg');
        xzYawState.dragYaw = 0; xzYawState.pressYaw = 0;
        navToggle.style.setProperty('--xz-tilt-x', '0deg');
        navToggle.style.setProperty('--xz-tilt-y', '0deg');
        if (wasDrag) {
            const baseLeft = dragBaseLeft;
            const baseTop = dragBaseTop;
            // 先平滑转正到落位坐标，再同帧写入位置变量，避免松手瞬间跳位
            navToggle.classList.add('is-settling');
            navToggle.style.transform = `translate3d(${dragFinalX - baseLeft}px, ${dragFinalY - baseTop}px, 0) rotate(0deg)`;
            window.clearTimeout(navToggle.__xzSettleTimer);
            navToggle.__xzSettleTimer = window.setTimeout(() => {
                navToggle.style.setProperty('--xz-mascot-x', `${dragFinalX}px`);
                navToggle.style.setProperty('--xz-mascot-y', `${dragFinalY}px`);
                navToggle.style.transform = '';
                navToggle.classList.remove('is-settling');
                layoutRadialNav();
            }, 190);
            const rect = { left: dragFinalX, top: dragFinalY, width: dragStateSize };
            // 靠边自动躲藏：贴边时半藏进屏幕侧面，点他探出来
            const dockLeft = dragFinalX <= 2;
            const dockRight = dragFinalX >= window.innerWidth - rect.width - 2;
            if (dockLeft || dockRight) {
                // 手动拖到最边上，停一会儿才躲进去
                const side = dockLeft ? 'left' : 'right';
                window.clearTimeout(navToggle.__xzDockTimer);
                navToggle.__xzDockTimer = window.setTimeout(() => {
                    const r2 = navToggle.getBoundingClientRect();
                    const hiddenX = side === 'left' ? -r2.width * 0.55 : window.innerWidth - r2.width * 0.45;
                    navToggle.classList.add('is-docking');
                    navToggle.style.setProperty('--xz-mascot-x', `${hiddenX}px`);
                    window.setTimeout(() => navToggle.classList.remove('is-docking'), 320);
                    navToggle.dataset.xzDocked = side;
                    showMascotBubble('我躲这儿啦');
                }, 2500);
            } else {
                delete navToggle.dataset.xzDocked;
            }
            saveExtensionSetting('mascotPos', { x: Math.round(rect.left), y: Math.round(rect.top) });
            mascotPhys.vsx = 0; mascotPhys.vsy = 0; mascotPhys.vrot = 0; mascotPhysRelease();
            navToggle.classList.remove('xz-prog-dragHug', 'xz-prog-dragScruff');
            spawnParticles(navToggle, 'xz-particle', 16,
                ['#ff8a3d', '#ffd166', '#ff8fab', '#8ecae6', '#b8f1cc']);
            layoutRadialNav();
            wakeNavToggle();
        } else if (wasLongPress) {
            mascotPhysRelease(); // 长按已进设置页，松手不再触发单击导航
        } else {
            mascotPhysRelease();
            mascotTap();
        }
    };
    navToggle.addEventListener('pointerup', endDrag);
    navToggle.addEventListener('pointercancel', endDrag);
    wakeNavToggle();
    // 同顶栏：吉祥物在抽屉外，按下不能触发酒馆的抽屉自动关闭
    navToggle.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    navToggle.addEventListener('mousedown', (e) => e.stopPropagation());
    document.body.appendChild(navToggle);
    startMascotLife(navToggle);
    layoutRadialNav();
    // 环形导航默认收起，只留吉祥物，点它才展开
    if (getExtensionSettings().liteShellNavCollapsed === undefined) {
        saveExtensionSetting('liteShellNavCollapsed', true);
    }
    const navCollapsed = getExtensionSettings().liteShellNavCollapsed === true;
    root.classList.toggle('is-nav-collapsed', navCollapsed);
    document.body.classList.toggle('xz-nav-open', !navCollapsed);
    syncLiteShellNavToggle(navCollapsed);

    const backButton = liteShellEl('button', 'sillydroid-lite-shell-float sillydroid-lite-shell-float-back is-hidden');
    backButton.type = 'button';
    backButton.id = 'sillydroid-lite-shell-back';
    backButton.title = '返回首页';
    backButton.appendChild(liteShellEl('i', 'fa-solid fa-house'));
    backButton.addEventListener('click', () => showLiteShell('home'));
    document.body.appendChild(backButton);

    const classicEntry = liteShellEl('button', 'sillydroid-lite-shell-float sillydroid-lite-shell-float-classic is-hidden', '心栈 Lite');
    classicEntry.type = 'button';
    classicEntry.id = 'sillydroid-lite-shell-classic-entry';
    classicEntry.title = '开启心栈 Lite 界面';
    classicEntry.addEventListener('click', () => setLiteShellEnabled(true));
    document.body.appendChild(classicEntry);
    buildLiteShellChatBar();
    buildLiteShellDrawerBar();
}

function syncLiteShellFloats() {
    const root = document.getElementById(liteShellRootId);
    const shellVisible = root instanceof HTMLElement && !root.classList.contains('is-hidden');
    const backButton = document.getElementById('sillydroid-lite-shell-back');
    const classicEntry = document.getElementById('sillydroid-lite-shell-classic-entry');
    if (backButton instanceof HTMLElement) {
        backButton.classList.toggle('is-hidden', !(isLiteShellEnabled() && !shellVisible && !['chat', 'panel'].includes(document.body.dataset.xzPage)));
    }
    if (classicEntry instanceof HTMLElement) {
        classicEntry.classList.toggle('is-hidden',
            !isLiteShellNarrowScreen());
    }
    syncLiteShellChrome();
}

function isLiteShellVisible() {
    const root = document.getElementById(liteShellRootId);
    return root instanceof HTMLElement && !root.classList.contains('is-hidden');
}

function showLiteShell(page = 'home') {
    if (!isLiteShellEnabled()) return;
    buildLiteShell();
    closeOpenTavernDrawers();
    liteShellPage = page;
    document.body.dataset.xzPage = page;
    const root = document.getElementById(liteShellRootId);
    if (!(root instanceof HTMLElement)) return;
    root.classList.remove('is-hidden');
    root.querySelectorAll('.sillydroid-lite-shell-page').forEach(el => {
        el.classList.toggle('is-active', el.dataset.page === page);
    });
    root.querySelectorAll('.sillydroid-lite-shell-nav-item').forEach(el => {
        el.classList.toggle('is-active', el.dataset.nav === (page === 'chatdisplay' ? 'more' : page));
    });
    if (page === 'home') {
        renderLiteShellHomeList();
    } else if (page === 'characters') {
        renderLiteShellCharacters();
    } else if (page === 'api') {
        refreshLiteShellApiPage();
    } else if (page === 'host') {
        xzRefreshHostPage();
    } else if (page === 'floating') {
        xzRefreshFloatingPage();
    }
    syncLiteShellFloats();
}

function hideLiteShell() {
    document.body.dataset.xzPage = 'chat';
    window.setTimeout(() => xzChatClean(), 50);
    const root = document.getElementById(liteShellRootId);
    if (root instanceof HTMLElement) {
        root.classList.add('is-hidden');
    }
    syncLiteShellFloats();
}

// 箭头按钮位置固定，只翻方向：展开时向左（点它折叠），折叠时向右（点它弹出）。
function syncLiteShellNavToggle(collapsed) {
    const toggle = document.querySelector('.sillydroid-lite-shell-nav-toggle');
    if (!(toggle instanceof HTMLElement)) return;
    const label = collapsed ? '展开导航栏' : '折叠导航栏';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    const icon = toggle.querySelector('i');
    if (icon instanceof HTMLElement) {
        icon.className = `fa-solid ${collapsed ? 'fa-chevron-right' : 'fa-chevron-left'}`;
    }
}

// 侧边导航栏折叠状态：导航栏对齐左下角，折叠后内容占满宽度；状态记住。
function setLiteShellNavCollapsed(collapsed) {
    const normalized = collapsed === true;
    saveExtensionSetting('liteShellNavCollapsed', normalized);
    const root = document.getElementById(liteShellRootId);
    if (root instanceof HTMLElement) {
        root.classList.toggle('is-nav-collapsed', normalized);
    }
    document.body.classList.toggle('xz-nav-open', !normalized);
    syncLiteShellNavToggle(normalized);
    window.clearTimeout(window.__xzNavAutoClose);
    if (!normalized) {
        layoutRadialNav();
        window.__xzNavAutoClose = window.setTimeout(() => setLiteShellNavCollapsed(true), 3500);
    }
}

// 环形导航：模块围吉祥物一圈，靠边自动收弧不越界
function layoutRadialNav() {
    const nav = document.querySelector('.xz-radial-nav');
    const mascot = document.querySelector('.xz-mascot');
    if (!(nav instanceof HTMLElement) || !(mascot instanceof HTMLElement)) return;
    const rect = mascot.getBoundingClientRect();
    // 环形中心向屏内收: 小精灵贴角时五钮也有弧面展开, 不压小精灵
    const cx = Math.min(Math.max(rect.left + rect.width / 2, 118), window.innerWidth - 118);
    const cy = Math.min(Math.max(rect.top + rect.height / 2, 118), window.innerHeight - 118);
    nav.style.setProperty('--xz-nav-cx', `${cx}px`);
    nav.style.setProperty('--xz-nav-cy', `${cy}px`);
    const items = [...nav.querySelectorAll('.sillydroid-lite-shell-nav-item')];
    const radius = 96;
    const itemR = 34;
    // 候选角度：优先朝屏幕内侧展开
    const inward = Math.atan2(window.innerHeight / 2 - cy, window.innerWidth / 2 - cx);
    const spreads = [0, -0.62, 0.62, -1.24, 1.24, -1.86, 1.86];
    const chosen = [];
    const chosenPts = [];
    for (const item of items) {
        let placed = null;
        for (const r of [radius, 112, 82]) {
            for (const offset of spreads) {
                const angle = inward + offset;
                const x = cx + Math.cos(angle) * r;
                const y = cy + Math.sin(angle) * r;
                if (x < itemR + 4 || x > window.innerWidth - itemR - 4
                    || y < itemR + 4 || y > window.innerHeight - itemR - 4) continue;
                if (chosenPts.some(pt => Math.hypot(pt.x - x, pt.y - y) < 59)) continue;
                if (Math.hypot(rect.left + rect.width / 2 - x, rect.top + rect.height / 2 - y) < 78) continue;
                placed = { angle, x, y };
                break;
            }
            if (placed) break;
        }
        if (!placed) {
            const angle = inward + chosen.length * 0.72;
            placed = {
                angle,
                x: Math.min(Math.max(cx + Math.cos(angle) * radius, itemR + 4), window.innerWidth - itemR - 4),
                y: Math.min(Math.max(cy + Math.sin(angle) * radius, itemR + 4), window.innerHeight - itemR - 4),
            };
        }
        chosen.push(placed.angle);
        chosenPts.push(placed);
        item.style.transform = `translate(${placed.x - cx}px, ${placed.y - cy}px) translate(-50%, -50%)`;
    }
}
window.addEventListener('resize', () => layoutRadialNav());

// 吉祥物生命状态机：没事自己左右看、伸懒腰、小跳
function startMascotLife(mascot) {
    // 程序生命状态机：浮动/左右看/打盹，全是等比变换，单图不变形
    const scenes = ['xz-prog-idle', 'xz-prog-idle', 'xz-prog-idle', 'xz-prog-look', 'xz-prog-idle', 'xz-prog-idle', 'xz-prog-sleep', 'xz-prog-idle'];
    let idx = 0;
    const tick = () => {
        const busy = document.body.classList.contains('xz-nav-open')
            || mascot.classList.contains('is-dragging')
            || mascot.classList.contains('is-pressed')
            || document.hidden;
        if (!busy) {
            mascot.classList.remove(...scenes, 'xz-prog-typing');
            mascot.classList.add(window.xzGenerating ? 'xz-prog-typing' : scenes[idx % scenes.length]);
            idx += 1;
            setTimeout(tick, 6500);
        } else {
            setTimeout(tick, 1800);
        }
    };
    setTimeout(tick, 1200);
}

function syncLiteShellVisibility(enabled) {
    buildLiteShell();
    if (enabled && isLiteShellNarrowScreen()) {
        showLiteShell('home');
    } else {
        hideLiteShell();
    }
    syncLiteShellFloats();
}

function initLiteShell() {
    // 首次构建才默认显示首页；init 可能被 activate 与 jQuery 入口重复调用，
    // 若用户已经进入聊天/抽屉（外壳已隐藏），重复 init 不得把外壳重新盖回去。
    const shellAlreadyBuilt = document.getElementById(liteShellRootId) instanceof HTMLElement;
    const shellWasVisible = isLiteShellVisible();
    buildLiteShell();
    observeLiteShellDrawers();
    updateLiteShellChatBar();
    syncLiteShellChrome();
    if (isLiteShellEnabled() && (!shellAlreadyBuilt || shellWasVisible)) {
        showLiteShell(shellAlreadyBuilt ? liteShellPage : 'home');
    } else {
        syncLiteShellFloats();
    }
    if (liteShellEventsBound) return;
    window.addEventListener('resize', () => {
        if (!isLiteShellNarrowScreen()) {
            hideLiteShell();
        }
        syncLiteShellFloats();
        syncLiteShellChrome();
    });
}


// ── Lite 外壳全面改造：聊天顶栏 + 抽屉返回栏 ──
// 外壳开启且窄屏时给 <html> 加 sillydroid-lite-shell-active，全部新样式挂在此 class 下；
// 经典界面/宽屏移除 class，酒馆恢复原样。酒馆原顶栏功能在外壳「更多」页逐项有等价入口。
const liteShellActiveClass = 'xz-active';
const liteShellDrawerTitles = {
    'ai-config-button': '模型设置（预设）',
    'sys-settings-button': 'API 连接',
    'advanced-formatting-button': '格式化',
    'WI-SP-button': '世界书',
    'user-settings-button': '主题外观',
    'backgrounds-button': '背景',
    'extensions-settings-button': '扩展插件',
    'server-plignins-button': '后端插件',
    'persona-management-button': '用户身份',
    'rightNavHolder': '角色卡',
};
let liteShellDrawerReturn = 'chat';
let liteShellDrawerObserver = null;

function syncLiteShellActiveClass() {
    document.documentElement.classList.toggle(liteShellActiveClass, isLiteShellEnabled());
}

function buildLiteShellChatBar() {
    if (document.getElementById('sillydroid-lite-shell-chatbar')) return;
    const bar = liteShellEl('div', 'sillydroid-lite-shell-chatbar is-hidden');
    bar.id = 'sillydroid-lite-shell-chatbar';
    const back = liteShellEl('button', 'sillydroid-lite-shell-chatbar-btn');
    back.type = 'button';
    back.title = '返回首页';
    back.appendChild(liteShellEl('i', 'fa-solid fa-chevron-left'));
    back.addEventListener('click', () => showLiteShell('home'));
    bar.appendChild(back);
    const avatar = liteShellEl('span', 'sillydroid-lite-shell-chatbar-avatar');
    avatar.id = 'sillydroid-lite-shell-chatbar-avatar';
    bar.appendChild(avatar);
    const name = liteShellEl('span', 'sillydroid-lite-shell-chatbar-name', '心栈 Lite');
    name.id = 'sillydroid-lite-shell-chatbar-name';
    bar.appendChild(name);
    const menu = liteShellEl('button', 'sillydroid-lite-shell-chatbar-btn');
    menu.type = 'button';
    menu.title = '更多';
    menu.appendChild(liteShellEl('i', 'fa-solid fa-ellipsis'));
    menu.addEventListener('click', () => showLiteShell('more'));
    bar.appendChild(menu);
    bar.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    bar.addEventListener('mousedown', (e) => e.stopPropagation());
    document.body.appendChild(bar);
}

function updateLiteShellChatBar() {
    const nameEl = document.getElementById('sillydroid-lite-shell-chatbar-name');
    const avatarEl = document.getElementById('sillydroid-lite-shell-chatbar-avatar');
    if (!(nameEl instanceof HTMLElement) || !(avatarEl instanceof HTMLElement)) return;
    const context = getTavernContext();
    const character = Array.isArray(context?.characters)
        ? context.characters[Number(context.characterId)]
        : null;
    const group = Array.isArray(context?.groups)
        ? context.groups.find(item => String(item?.id) === String(context.groupId))
        : null;
    let displayName = character?.name || group?.name || context?.name2 || '心栈 Lite';
    if (/SillyTavern|Assistant/i.test(displayName)) displayName = '心栈 Lite';
    nameEl.textContent = displayName;
    avatarEl.replaceChildren(liteShellEl('span', 'sillydroid-lite-shell-avatar-letter',
        String(displayName).trim().charAt(0) || '?'));
    if (character?.avatar && displayName !== '心栈 Lite') {
        const img = document.createElement('img');
        img.alt = '';
        img.src = context?.getThumbnailUrl
            ? context.getThumbnailUrl('avatar', character.avatar)
            : `/thumbnail?type=avatar&file=${encodeURIComponent(character.avatar)}`;
        img.addEventListener('error', () => img.remove());
        avatarEl.appendChild(img);
    }
}

function buildLiteShellDrawerBar() {
    if (document.getElementById('sillydroid-lite-shell-drawerbar')) return;
    const bar = liteShellEl('div', 'sillydroid-lite-shell-drawerbar is-hidden');
    bar.id = 'sillydroid-lite-shell-drawerbar';
    const back = liteShellEl('button', 'sillydroid-lite-shell-chatbar-btn');
    back.type = 'button';
    back.title = '返回';
    back.appendChild(liteShellEl('i', 'fa-solid fa-chevron-left'));
    back.addEventListener('click', closeLiteShellDrawer);
    bar.appendChild(back);
    const title = liteShellEl('span', 'sillydroid-lite-shell-drawerbar-title', '');
    title.id = 'sillydroid-lite-shell-drawerbar-title';
    bar.appendChild(title);
    // 酒馆 html 上的 touchstart/mousedown 会自动关闭抽屉；顶栏在抽屉外，
    // 点标题区会误关面板露出空白聊天页，所以顶栏按下事件不往外冒泡。
    bar.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    bar.addEventListener('mousedown', (e) => e.stopPropagation());
    document.body.appendChild(bar);
}

function getOpenTavernDrawer() {
    const content = document.querySelector('#top-settings-holder .drawer-content.openDrawer');
    const drawer = content?.closest('.drawer');
    return drawer instanceof HTMLElement ? drawer : null;
}

function closeOpenTavernDrawers() {
    document.querySelectorAll('#top-settings-holder .drawer-content.openDrawer').forEach(content => {
        const toggle = content.closest('.drawer')?.querySelector(':scope > .drawer-toggle');
        if (toggle instanceof HTMLElement) toggle.click();
    });
}

function closeLiteShellDrawer() {
    closeOpenTavernDrawers();
    if (['home', 'characters', 'api', 'more'].includes(liteShellDrawerReturn)) {
        showLiteShell(liteShellDrawerReturn);
    } else {
        hideLiteShell();
    }
    syncLiteShellChrome();
}

function syncLiteShellChrome() {
    syncLiteShellActiveClass();
    const root = document.getElementById(liteShellRootId);
    const shellVisible = root instanceof HTMLElement && !root.classList.contains('is-hidden');
    const openDrawer = getOpenTavernDrawer();
    const chatBar = document.getElementById('sillydroid-lite-shell-chatbar');
    if (chatBar instanceof HTMLElement) {
        chatBar.classList.toggle('is-hidden', !(isLiteShellEnabled() && !shellVisible && !openDrawer));
    }
    const drawerBar = document.getElementById('sillydroid-lite-shell-drawerbar');
    if (drawerBar instanceof HTMLElement) {
        const showBar = isLiteShellEnabled() && openDrawer !== null;
        drawerBar.classList.toggle('is-hidden', !showBar);
        if (showBar) {
            const titleEl = document.getElementById('sillydroid-lite-shell-drawerbar-title');
            if (titleEl instanceof HTMLElement) {
                titleEl.textContent = liteShellDrawerTitles[openDrawer.id] || '设置';
            }
        }
    }
}

function observeLiteShellDrawers() {
    if (liteShellDrawerObserver) return;
    const contents = document.querySelectorAll('#top-settings-holder .drawer-content');
    if (contents.length === 0) return;
    liteShellDrawerObserver = new MutationObserver(() => {
        // 插件/脚本直接开抽屉时，界面自动切到面板状态，不让首页透出来
        const open = getOpenTavernDrawer();
        if (open && document.body.dataset.xzPage !== 'panel') {
            const shellRoot = document.getElementById(liteShellRootId);
            liteShellDrawerReturn = shellRoot instanceof HTMLElement && !shellRoot.classList.contains('is-hidden')
                ? liteShellPage
                : 'chat';
            hideLiteShell();
            document.body.dataset.xzPage = 'panel';
        } else if (!open && document.body.dataset.xzPage === 'panel') {
            // 抽屉被任何路径关掉（酒馆点外部自动关等）都要落到明确页面，
            // 不能停在 panel 状态露出空白聊天页。
            if (['home', 'characters', 'api', 'more'].includes(liteShellDrawerReturn)) {
                showLiteShell(liteShellDrawerReturn);
            } else {
                hideLiteShell();
                document.body.dataset.xzPage = 'chat';
            }
        }
        syncLiteShellChrome();
    });
    contents.forEach(content => {
        liteShellDrawerObserver.observe(content, { attributes: true, attributeFilter: ['class'] });
    });
}

// ── 对话补全预设页分类折叠（与主版同步）──

// ── 启动：框架已在 index.html 里，脚本一到就显示首页，不等扩展激活 ──
const XZ_ICON_LABELS = {
    'fa-plus': '新建', 'fa-trash': '删除', 'fa-trash-can': '删除', 'fa-pen': '编辑', 'fa-pencil': '编辑',
    'fa-copy': '复制', 'fa-download': '下载', 'fa-upload': '上传', 'fa-file-import': '导入', 'fa-file-export': '导出',
    'fa-rotate': '刷新', 'fa-rotate-right': '重生', 'fa-arrows-rotate': '刷新', 'fa-gear': '设置', 'fa-sliders': '设置',
    'fa-magnifying-glass': '搜索', 'fa-eye': '查看', 'fa-eye-slash': '隐藏', 'fa-star': '收藏', 'fa-heart': '喜欢',
    'fa-check': '确定', 'fa-xmark': '关闭', 'fa-arrow-left': '返回', 'fa-arrow-right': '前进', 'fa-chevron-down': '展开',
    'fa-chevron-up': '收起', 'fa-play': '开始', 'fa-stop': '停止', 'fa-paper-plane': '发送', 'fa-message': '消息',
    'fa-user': '身份', 'fa-users': '群聊', 'fa-book': '世界书', 'fa-book-atlas': '世界书', 'fa-puzzle-piece': '扩展',
    'fa-plug': '连接', 'fa-key': '密钥', 'fa-image': '图片', 'fa-images': '背景', 'fa-palette': '主题',
    'fa-font': '格式', 'fa-language': '语言', 'fa-volume-high': '语音', 'fa-microphone': '录音', 'fa-wand-magic-sparkles': '魔法',
    'fa-circle-info': '说明', 'fa-triangle-exclamation': '警告', 'fa-lock': '锁定', 'fa-unlock': '解锁',
    'fa-save': '保存', 'fa-floppy-disk': '保存', 'fa-folder-open': '打开', 'fa-ellipsis': '更多', 'fa-ellipsis-vertical': '更多',
    'fa-bars': '菜单', 'fa-list': '列表', 'fa-table-cells-large': '网格', 'fa-sort': '排序', 'fa-filter': '筛选',
    'fa-arrow-up': '上移', 'fa-arrow-down': '下移', 'fa-clone': '克隆', 'fa-link': '链接', 'fa-qrcode': '二维码',
    'fa-power-off': '开关', 'fa-info-circle': '详情', 'fa-file-circle-plus': '新建', 'fa-recycle': '重载', 'fa-circle-question': '说明', 'fa-bolt': '快捷', 'fa-clock': '历史', 'fa-tag': '标签', 'fa-tags': '标签',
};
function xzLabelIcons(root = document) {
    root.querySelectorAll('button, .menu_button, .drawer-icon, [role="button"]').forEach((btn) => {
        if (btn.dataset.xzLabeled || btn.closest('#xz-app')) return;
        const icon = btn.querySelector('i.fa-solid, i.fa-regular, i.fa-brands') || (btn.classList.contains('fa-solid') ? btn : null);
        if (!icon) return;
        if (btn.textContent.trim().length > 1) return;
        const cls = [...icon.classList].find(c => XZ_ICON_LABELS[c] || ['fa-chain', 'fa-x', 'fa-undo', 'fa-plus-square', 'fa-link-slash'].includes(c));
        const title = (btn.title || btn.getAttribute('aria-label') || '').trim();
        const inPreset = !!btn.closest('#openai_api-presets, #range_block_openai');
        const presetLabels = { 'fa-chain': '插入', 'fa-x': '删除', 'fa-undo': '重置', 'fa-plus-square': '新建', 'fa-link-slash': '模型联动', 'fa-link': '模型联动' };
        const label = btn.id === 'prompt-manager-import' ? '导入' : btn.id === 'prompt-manager-export' ? '导出'
            : btn.id === 'prompt-manager-reset-character' ? '重置'
            : inPreset && cls && presetLabels[cls] ? presetLabels[cls]
            : cls ? XZ_ICON_LABELS[cls] : (/[\u4e00-\u9fff]/.test(title) ? title.slice(0, 4) : '');
        if (!label) return;
        btn.dataset.xzLabeled = '1';
        btn.classList.add('xz-icon-labeled');
        const span = document.createElement('span');
        span.className = 'xz-icon-label';
        span.textContent = label;
        btn.appendChild(span);
    });
}

// 面板整理第二批：空状态引导 / 预设分组说明 / 扩展状态简介
function xzBatch2Panels() {
    const guide = (anchor, key, text) => {
        if (!(anchor instanceof HTMLElement) || document.querySelector(`[data-xz-guide="${key}"]`)) return;
        const el = document.createElement('div');
        el.className = 'xz-empty-guide'; el.dataset.xzGuide = key; el.textContent = text;
        anchor.after(el);
    };
    // 世界书为空
    const worldSelect = document.getElementById('world_editor_select');
    if (worldSelect && worldSelect.options.length <= 2) {
        guide(document.getElementById('world_info')?.closest('.flex-container') || worldSelect.parentElement,
            'world', '还没有世界书。世界书是设定集：点上方 Create 新建，或点导入按钮导入现成的世界书文件，聊天时会自动按触发词带入设定。');
    }
    // 角色卡为空
    const charBlock = document.getElementById('rm_print_characters_block');
    if (charBlock && !charBlock.querySelector('.character_select')) {
        guide(charBlock, 'characters', '还没有角色卡。点导入按钮导入角色卡文件（PNG/JSON），或新建一个角色，之后就能开始聊天了。');
    }
    // 后端插件为空
    const pligninList = document.getElementById('server_plignins_list');
    if (pligninList && pligninList.children.length === 0) {
        guide(pligninList, 'plignins', '还没有后端插件。后端插件在服务器端运行，一般新手不用装；需要时把插件仓库地址填到上方安装即可。');
    }
    // 预设：分组标题 + 中文小字说明
    const notes = {
        max_context: '上下文长度：一次能记住多少对话，越大越费额度',
        amount_gen: '单次回复最长长度',
        temp_openai: '温度：越高越天马行空，越低越稳，一般 0.7–1.0',
        freq_pen_openai: '重复惩罚：减少重复用词，一般不用改',
        pres_pen_openai: '存在惩罚：鼓励聊新话题，一般不用改',
        top_p_openai: '采样范围，一般不用改',
        top_k_openai: '采样候选数，一般不用改',
        min_p_openai: '最小概率采样，一般不用改',
    };
    for (const [id, text] of Object.entries(notes)) {
        const input = document.getElementById(id);
        const block = input?.closest('.range-block') || input?.parentElement?.parentElement;
        if (block instanceof HTMLElement && !block.querySelector(':scope > .xz-param-note')) {
            const note = document.createElement('div');
            note.className = 'xz-param-note'; note.textContent = text;
            block.appendChild(note);
        }
    }
    const groupHead = (id, key, text) => {
        const input = document.getElementById(id);
        const block = input?.closest('.range-block') || input?.parentElement?.parentElement;
        if (block instanceof HTMLElement && !document.querySelector(`[data-xz-group="${key}"]`)) {
            const head = document.createElement('div');
            head.className = 'xz-group-head'; head.dataset.xzGroup = key; head.textContent = text;
            block.before(head);
        }
    };
    groupHead('max_context', 'preset-basic', '基础');
    groupHead('temp_openai', 'preset-sampling', '采样（一般不用改）');
    // 扩展条目：启用状态 + 简介
    const extDesc = [
        [/expression/i, '角色表情：按情绪换立绘表情'],
        [/image generation|stable/i, '生图：聊天中生成图片'],
        [/tts|speech/i, '语音朗读回复'],
        [/quick reply/i, '快捷回复按钮'],
        [/translat/i, '聊天翻译'],
        [/caption/i, '图片识别说明'],
        [/summar/i, '自动总结长对话'],
        [/memory/i, '长期记忆'],
        [/regex/i, '正则替换文本'],
        [/vector/i, '向量记忆检索'],
        [/download/i, '下载扩展与素材'],
        [/prompt template/i, '图片提示词模板'],
    ];
    document.querySelectorAll('#extensions_settings .inline-drawer').forEach((drawer) => {
        const header = drawer.querySelector('.inline-drawer-header');
        if (!(header instanceof HTMLElement) || header.dataset.xzExtDone) return;
        header.dataset.xzExtDone = '1';
        const title = header.textContent.trim();
        const toggle = drawer.querySelector('input[type="checkbox"]');
        const chip = document.createElement('span');
        chip.className = 'xz-ext-chip';
        const sync = () => {
            const on = toggle ? toggle.checked : null;
            chip.textContent = on === null ? '内置' : (on ? '已启用' : '未启用');
            chip.classList.toggle('is-on', on === true);
        };
        sync();
        toggle?.addEventListener('change', sync);
        header.appendChild(chip);
        const desc = extDesc.find(([re]) => re.test(title))?.[1];
        if (desc) {
            const sub = document.createElement('div');
            sub.className = 'xz-ext-desc'; sub.textContent = desc;
            header.after(sub);
        }
    });
}

// API 页重排：标签紧跟对应框，顺序 连接配置名→API类型→来源→地址→密钥→模型
function xzApiPanel() {
    const block = document.getElementById('rm_api_block');
    if (!(block instanceof HTMLElement)) return;
    // 1) 连接配置：标题后紧跟名称框，按钮在其下，整块成卡
    const profiles = document.getElementById('connection_profiles');
    const profileBlock = profiles?.closest('.wide100p');
    if (profileBlock instanceof HTMLElement) {
        profileBlock.classList.add('xz-api-section', 'xz-api-profile');
        profileBlock.querySelector('.xz-api-note')?.remove();
    }
    // ? 说明外链在 WebView 里会跳走/空白，拦下改气泡说明
    block.querySelectorAll('.notes-link').forEach((link) => {
        if (link.dataset.xzGuarded) return;
        link.dataset.xzGuarded = '1';
        link.addEventListener('click', (e) => {
            e.preventDefault();
            window.xzMascotSay?.('连接配置就是把地址、密钥、模型存成一套，方便切换');
        });
    });
    // 2) API 类型：标题改直白，聊天补全框紧跟其后
    const titleApi = document.getElementById('title_api');
    if (titleApi) titleApi.textContent = '类型';
    // api快捷工具样式：左短标签右控件，标签改短词
    block.classList.add('xz-api-quick');
    const shortLabels = [
        ['chat_completion_source', '格式'],
        ['custom_api_url_text', 'URL'],
        ['api_key_custom', '密钥'],
        ['custom_model_id', '模型'],
        ['model_custom_select', '选择'],
        ['custom_prompt_post_processing', '参数'],
    ];
    for (const [id, label] of shortLabels) {
        const el = document.getElementById(id);
        const h = el?.closest('.xz-inline-row')?.querySelector('h4')
            || el?.closest('div[id]')?.querySelector(':scope > h4')
            || el?.parentElement?.querySelector(':scope > h4');
        if (h && h.textContent.trim() !== label) h.textContent = label;
    }
    const profileTitle = profileBlock?.querySelector('h3');
    if (profileTitle && profileTitle.textContent.trim() !== '配置') profileTitle.textContent = '配置';
    // 配置/类型：标签左、输入框右同行，和格式/URL 一致
    if (profileBlock instanceof HTMLElement && profileTitle && profiles && !profiles.closest('.xz-api-label-row')) {
        const row = document.createElement('div');
        row.className = 'xz-inline-row xz-api-label-row';
        profileBlock.prepend(row);
        row.append(profileTitle, profiles);
        const spinner = document.getElementById('connection_profile_spinner');
        if (spinner) profileTitle.appendChild(spinner);
    }
    const mainApiBlock = document.getElementById('main-API-selector-block');
    if (titleApi && mainApiBlock && !titleApi.closest('.xz-api-label-row')) {
        const row = document.createElement('div');
        row.className = 'xz-inline-row xz-api-label-row xz-api-type-row';
        titleApi.before(row);
        row.append(titleApi, mainApiBlock);
    }
    document.getElementById('main-API-selector-block')?.classList.add('xz-api-section');
    document.getElementById('openai_api')?.classList.add('xz-api-section');
    // 3) 预设与连接解绑：默认关；用户在预设页手动打开后尊重其选择
    try {
        const bind = document.getElementById('bind_preset_to_connection');
        if (bind instanceof HTMLInputElement) {
            if (!bind.dataset.xzBindGuarded) {
                bind.dataset.xzBindGuarded = '1';
                bind.addEventListener('change', () => {
                    try {
                        if (bind.checked) localStorage.setItem('xz-preset-bind-user', '1');
                        else localStorage.removeItem('xz-preset-bind-user');
                    } catch {}
                });
            }
            if (bind.checked && !localStorage.getItem('xz-preset-bind-user')) {
                bind.checked = false;
                bind.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }
    } catch {}
    // 4) 可用模型排序：默认 / 名称 A-Z / 名称 Z-A，保留选中值，模型列表刷新后自动重排
    const modelSelect = document.getElementById('model_custom_select');
    const modelTitle = document.getElementById('custom_model_select_title');
    if (!(modelSelect instanceof HTMLSelectElement) || !modelTitle) return;
    const modes = [['default', '排序：默认'], ['asc', '排序：名称 A-Z'], ['desc', '排序：名称 Z-A']];
    let mode = 'default';
    try { mode = localStorage.getItem('xz-model-sort') || 'default'; } catch {}
    if (!modes.some(([m]) => m === mode)) mode = 'default';
    const origOrder = new WeakMap();
    const applySort = () => {
        for (const el of [modelSelect, document.getElementById('model_custom_select_fill')]) {
            if (!el) continue;
            const opts = [...el.options];
            if (opts.length < 2) continue;
            const values = opts.map(o => o.value);
            if (!origOrder.has(el) || values.some(v => !origOrder.get(el).includes(v))) {
                origOrder.set(el, values);
            }
            const selected = el instanceof HTMLSelectElement ? el.value : null;
            const currentValues = opts.map(o => o.value);
            const sorted = opts.slice().sort((a, b) => {
                if (!a.value) return -1;
                if (!b.value) return 1;
                if (mode === 'asc') return a.textContent.localeCompare(b.textContent, undefined, { numeric: true });
                if (mode === 'desc') return b.textContent.localeCompare(a.textContent, undefined, { numeric: true });
                return origOrder.get(el).indexOf(a.value) - origOrder.get(el).indexOf(b.value);
            });
            if (sorted.every((o, i) => o.value === currentValues[i])) continue;
            el.dataset.xzSorting = '1';
            for (const o of sorted) el.appendChild(o);
            if (selected !== null) el.value = selected;
            window.setTimeout(() => delete el.dataset.xzSorting, 0);
        }
    };
    let sortBtn = document.getElementById('xz-model-sort-btn');
    if (!sortBtn) {
        sortBtn = document.createElement('button');
        sortBtn.type = 'button';
        sortBtn.id = 'xz-model-sort-btn';
        sortBtn.className = 'menu_button xz-model-sort';
        modelSelect.after(sortBtn);
        sortBtn.addEventListener('click', () => {
            const idx = modes.findIndex(([m]) => m === mode);
            mode = modes[(idx + 1) % modes.length][0];
            try { localStorage.setItem('xz-model-sort', mode); } catch {}
            sortBtn.textContent = modes.find(([m]) => m === mode)[1];
            applySort();
        });
        // 连接后模型列表被原版重填时，按当前排序模式重排
        new MutationObserver(() => {
            if (!modelSelect.dataset.xzSorting && mode !== 'default') applySort();
        }).observe(modelSelect, { childList: true });
        if (mode !== 'default') applySort();
    }
    sortBtn.textContent = modes.find(([m]) => m === mode)[1];
    // 排序按钮放在模型选择框后面（右侧）；旧顺序（按钮在框前）也一并纠正
    if (sortBtn.nextElementSibling === modelSelect) {
        modelSelect.after(sortBtn);
    }
    xzModelList(block, modelSelect, sortBtn, applySort);
}

// 模型区：模型+选择合并一行，卡片网格列表（收藏/全部、搜索、星标），拉取模型按钮
function xzModelList(block, modelSelect, sortBtn, applySort) {
    const modelInput = document.getElementById('custom_model_id');
    const modelBlock = document.getElementById('custom_model_id_block');
    const selectBlock = document.getElementById('custom_model_select_block');
    if (!(modelInput instanceof HTMLInputElement) || !modelBlock || !selectBlock) return;
    // 合并：选择行隐藏（原 select 保留供原逻辑/密钥池合并模型），排序按钮移到模型输入框后面
    selectBlock.classList.add('xz-model-select-hidden');
    if (sortBtn.parentElement !== modelInput.parentElement) modelInput.after(sortBtn);
    if (modelInput.placeholder !== '选择或输入模型') modelInput.placeholder = '选择或输入模型';
    // 连接前面加拉取模型：触发原连接/拉模型逻辑
    const connectBtn = document.getElementById('api_button_openai');
    if (connectBtn && !document.getElementById('xz-fetch-models-btn')) {
        const fetchBtn = document.createElement('div');
        fetchBtn.id = 'xz-fetch-models-btn';
        fetchBtn.className = 'menu_button menu_button_icon interactable';
        fetchBtn.textContent = '拉取模型';
        fetchBtn.title = '连接并拉取可用模型列表';
        fetchBtn.addEventListener('click', () => connectBtn.click());
        connectBtn.before(fetchBtn);
    }
    let panel = document.getElementById('xz-model-list');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'xz-model-list';
        panel.innerHTML = '<div class="xz-model-tabs">'
            + '<button type="button" class="xz-model-tab" data-tab="fav">★ 收藏 <span class="xz-model-count"></span></button>'
            + '<button type="button" class="xz-model-tab" data-tab="all">☁ 全部 <span class="xz-model-count"></span></button></div>'
            + '<input type="search" class="xz-model-search text_pole" placeholder="搜索模型" autocomplete="off">'
            + '<div class="xz-model-grid"></div>'
            + '<div class="xz-model-empty"></div>';
        modelBlock.after(panel);
        panel._xz = { tab: 'all', query: '', sig: '' };
        // 默认隐藏卡片列表：点模型输入框展开，点选或点外面收起
        const openList = () => panel.classList.add('is-open');
        const closeList = () => panel.classList.remove('is-open');
        modelInput.addEventListener('click', openList);
        modelInput.addEventListener('focus', openList);
        modelInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeList(); });
        document.addEventListener('pointerdown', (e) => {
            if (!panel.classList.contains('is-open')) return;
            if (panel.contains(e.target) || modelInput.contains(e.target) || sortBtn.contains(e.target)) return;
            closeList();
        }, true);
        panel.querySelectorAll('.xz-model-tab').forEach((tab) => {
            tab.addEventListener('click', () => { panel._xz.tab = tab.dataset.tab; render(true); });
        });
        panel.querySelector('.xz-model-search').addEventListener('input', (e) => {
            panel._xz.query = e.target.value.trim().toLowerCase(); render(true);
        });
        modelInput.addEventListener('input', () => render(true));
        // 原版/密钥池重填模型列表后自动刷新卡片
        new MutationObserver(() => render(false)).observe(modelSelect, { childList: true });
    }
    // 顺序：配置、类型、格式、模型（含隐藏列表）、URL、密钥、参数
    // 格式在 custom_form 外上方，模型块移到 URL 前即紧跟格式；留在表单内不影响来源显隐
    const endpointBlock = document.getElementById('custom_endpoint_block');
    if (endpointBlock && modelBlock.nextElementSibling !== panel) {
        endpointBlock.before(modelBlock, panel, selectBlock);
    } else if (endpointBlock && panel.nextElementSibling !== selectBlock) {
        endpointBlock.before(modelBlock, panel, selectBlock);
    } else if (endpointBlock && selectBlock.nextElementSibling !== endpointBlock) {
        endpointBlock.before(modelBlock, panel, selectBlock);
    }
    const getFavs = () => {
        try { return new Set(JSON.parse(localStorage.getItem('xz-model-favorites') || '[]')); } catch { return new Set(); }
    };
    function render(force) {
        const models = [...new Set([...modelSelect.options].map(o => o.value).filter(Boolean))];
        const favs = getFavs();
        const selected = modelInput.value || modelSelect.value;
        const st = panel._xz;
        const sig = [models.join('\n'), [...favs].sort().join('\n'), st.tab, st.query, selected].join('|');
        if (!force && sig === st.sig) return;
        st.sig = sig;
        const favModels = models.filter(m => favs.has(m));
        panel.querySelector('[data-tab="fav"] .xz-model-count').textContent = favModels.length;
        panel.querySelector('[data-tab="all"] .xz-model-count').textContent = models.length;
        panel.querySelectorAll('.xz-model-tab').forEach(t => t.classList.toggle('is-active', t.dataset.tab === st.tab));
        let shown = st.tab === 'fav' ? favModels : models;
        if (st.query) shown = shown.filter(m => m.toLowerCase().includes(st.query));
        const grid = panel.querySelector('.xz-model-grid');
        grid.textContent = '';
        for (const name of shown) {
            const card = document.createElement('div');
            card.className = 'xz-model-card' + (name === selected ? ' is-selected' : '');
            card.setAttribute('role', 'button'); card.tabIndex = 0; card.title = name;
            const star = document.createElement('button');
            star.type = 'button';
            star.className = 'xz-model-star' + (favs.has(name) ? ' is-fav' : '');
            star.textContent = '★'; star.title = favs.has(name) ? '取消收藏' : '收藏';
            star.addEventListener('click', (e) => {
                e.stopPropagation();
                const f = getFavs();
                if (f.has(name)) f.delete(name); else f.add(name);
                try { localStorage.setItem('xz-model-favorites', JSON.stringify([...f])); } catch {}
                render(true);
            });
            const label = document.createElement('span');
            label.className = 'xz-model-name'; label.textContent = name;
            card.append(star, label);
            const pick = () => {
                modelSelect.value = name;
                modelSelect.dispatchEvent(new Event('change', { bubbles: true }));
                if (modelInput.value !== name) {
                    modelInput.value = name;
                    modelInput.dispatchEvent(new Event('input', { bubbles: true }));
                }
                panel.classList.remove('is-open');
                render(true);
            };
            card.addEventListener('click', pick);
            card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
            grid.appendChild(card);
        }
        const empty = panel.querySelector('.xz-model-empty');
        empty.textContent = models.length === 0 ? '还没有模型，填好地址和密钥后点下方「拉取模型」'
            : shown.length === 0 ? (st.tab === 'fav' && !st.query ? '还没有收藏，点模型卡片上的星标收藏' : '没有匹配的模型') : '';
        empty.style.display = empty.textContent ? '' : 'none';
    }
    render(false);
}

// 标签与控件并排：h4 标签左、输入框/下拉右同一行，说明小字留下一行
function xzInlineFields() {
    document.querySelectorAll('#top-settings-holder .drawer-content h4').forEach((h) => {
        if (h.dataset.xzInline || h.closest('.xz-inline-row')) return;
        let next = h.nextElementSibling;
        const extras = [];
        if (next && next.id === 'xz-model-sort-btn') { extras.push(next); next = next.nextElementSibling; }
        if (!next) return;
        // 排序按钮在模型选择框后面时，一起收进同一行并排在框后
        const afterControl = next.nextElementSibling;
        if (afterControl && afterControl.id === 'xz-model-sort-btn') extras.push(afterControl);
        const isControl = next.matches('select, input.text_pole, input[type="number"], input[type="text"]')
            || (next.classList.contains('flex-container') && next.querySelector('select, input.text_pole'));
        if (!isControl) return;
        h.dataset.xzInline = '1';
        const row = document.createElement('div');
        row.className = 'xz-inline-row';
        h.before(row);
        row.appendChild(h);
        row.appendChild(next);
        extras.forEach((e) => row.appendChild(e));
    });
}


// 预设页抽屉式分组：提示词/基础/采样/高级，手风琴一次只展开一个，默认展开提示词
function xzPresetAccordion() {
    // 预设名框放到「对话补全预设」那一行并排
    try {
        const sel = document.getElementById('settings_preset_openai');
        const head = document.querySelector('#openai_api-presets .standoutHeader');
        if (sel && head && sel.parentElement !== head) {
            sel.classList.add('xz-preset-name-inline');
            head.appendChild(sel);
        }
        // 模型联动/导入/导出/删除/保存/编辑/新建统一放到第二排均分
        if (head && !document.querySelector('#openai_api-presets .xz-preset-actions')) {
            const actions = document.createElement('div');
            actions.className = 'xz-preset-actions';
            const headBtns = head.querySelector('.flex-container');
            const secondRow = document.querySelector('#openai_api-presets > div > .flex-container.flexNoGap');
            [headBtns, secondRow?.querySelector('.flex-container')].forEach((box) => {
                if (!box) return;
                [...box.children].forEach((el) => actions.appendChild(el));
            });
            head.after(actions);
            headBtns?.remove();
            secondRow?.classList.add('xz-preset-secondrow-empty');
        }
    } catch {}
    const rangeBlock = document.getElementById('range_block_openai');
    if (!(rangeBlock instanceof HTMLElement)) return;
    const setOpen = (groups, key) => {
        groups.querySelectorAll(':scope > .xz-preset-fold, :scope > .sillydroid-host-preset-fold').forEach((fold) => {
            const open = fold.dataset.xzFoldKey === key;
            fold.classList.toggle('is-open', open);
            const body = fold.querySelector('.xz-preset-body, .sillydroid-host-preset-body');
            if (body instanceof HTMLElement) body.style.display = open ? 'flex' : 'none';
            const btn = fold.querySelector('.xz-preset-toggle, .sillydroid-host-preset-toggle');
            btn?.setAttribute('aria-expanded', String(open));
            const chev = fold.querySelector('.xz-preset-chevron, .sillydroid-host-preset-chevron');
            if (chev) chev.className = `fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'} ${chev.classList.contains('sillydroid-host-preset-chevron') ? 'sillydroid-host-preset-chevron' : 'xz-preset-chevron'}`;
        });
        groups.dataset.xzOpenKey = key;
    };
    const bind = (groups) => {
        if (groups.dataset.xzAccordion) return;
        groups.dataset.xzAccordion = '1';
        // 顺序：提示词在最前
        const folds = [...groups.querySelectorAll(':scope > .xz-preset-fold, :scope > .sillydroid-host-preset-fold')];
        const order = ['prompts', 'quick', 'basic', 'sampling', 'advanced'];
        folds.forEach((f) => {
            if (f.dataset.xzFoldKey !== 'quick') return;
            const t = f.querySelector('.xz-preset-toggle span, .sillydroid-host-preset-toggle span');
            if (t) t.textContent = '提示词设置';
        });
        folds.sort((a, b) => order.indexOf(a.dataset.xzFoldKey) - order.indexOf(b.dataset.xzFoldKey))
            .forEach((f) => groups.appendChild(f));
        groups.addEventListener('click', (e) => {
            const btn = e.target.closest('.xz-preset-toggle, .sillydroid-host-preset-toggle');
            if (!btn || !groups.contains(btn)) return;
            e.preventDefault();
            e.stopPropagation();
            const fold = btn.closest('.xz-preset-fold, .sillydroid-host-preset-fold');
            const key = fold?.dataset.xzFoldKey;
            if (!key) return;
            // 标签式：点哪个显示哪个，不收起
            setOpen(groups, key);
        }, true);
        setOpen(groups, 'prompts');
    };
    // 宿主扩展已建分组：直接接管为手风琴
    const hostGroups = rangeBlock.querySelector(':scope > .sillydroid-host-preset-groups');
    if (hostGroups instanceof HTMLElement) {
        hostGroups.querySelectorAll(':scope > .sillydroid-host-preset-fold').forEach((fold) => {
            const m = [...fold.classList].find((c) => c.startsWith('sillydroid-host-preset-fold--'));
            if (m) fold.dataset.xzFoldKey = m.replace('sillydroid-host-preset-fold--', '');
        });
        // 提示词组补入提示词管理器列表
        const promptBody = hostGroups.querySelector('.sillydroid-host-preset-fold--prompts .sillydroid-host-preset-body');
        const mgr = document.getElementById('completion_prompt_manager');
        if (promptBody && mgr && !promptBody.contains(mgr)) promptBody.prepend(mgr);
        const promptsFold = hostGroups.querySelector('.sillydroid-host-preset-fold--prompts');
        const pToggle = promptsFold?.querySelector('.sillydroid-host-preset-toggle span, .sillydroid-host-preset-toggle');
        if (pToggle && pToggle.childNodes.length) pToggle.childNodes[0].textContent = '预设内容';
        if (!hostGroups.querySelector('[data-xz-fold-key="quick"]') && promptBody) {
            const quickNodes = ['main_prompt_quick_edit_textarea','impersonation_prompt_textarea','names_behavior','continue_postfix']
                .map(id => document.getElementById(id)?.closest('.inline-drawer')).filter(Boolean);
            if (quickNodes.length) {
                const fold = document.createElement('div');
                fold.className = 'xz-preset-fold'; fold.dataset.xzFoldKey = 'quick';
                const btn = document.createElement('button');
                btn.type = 'button'; btn.className = 'xz-preset-toggle';
                const t = document.createElement('span'); t.textContent = '提示词设置';
                const chev = document.createElement('i'); chev.className = 'fa-solid fa-chevron-down xz-preset-chevron';
                btn.append(t, chev);
                const body = document.createElement('div');
                body.className = 'xz-preset-body'; body.style.display = 'none';
                quickNodes.forEach(n => body.appendChild(n));
                fold.append(btn, body);
                promptsFold?.after(fold);
            }
        }
        bind(hostGroups);
        return;
    }
    if (rangeBlock.dataset.xzPresetGrouped) return;
    const blockOf = (id, sel) => {
        const c = document.getElementById(id);
        if (!(c instanceof HTMLElement)) return null;
        const b = sel ? c.closest(sel) : c.parentElement;
        return b instanceof HTMLElement ? b : null;
    };
    const collect = (specs) => specs.map(([id, sel]) => blockOf(id, sel))
        .filter((n, i, all) => n && all.indexOf(n) === i);
    const R = '.range-block'; const D = '.inline-drawer';
    const quickNodes = collect([
        ['main_prompt_quick_edit_textarea', D], ['impersonation_prompt_textarea', D],
        ['names_behavior', D], ['continue_postfix', D],
    ]);
    const promptNodes = [];
    const mgr = document.getElementById('completion_prompt_manager');
    if (mgr) promptNodes.push(mgr);
    const basicNodes = collect([
        ['oai_max_context_unlocked', R], ['openai_max_context', R], ['openai_max_tokens', R],
        ['n_openai', R], ['openrouter_middleout', R], ['openrouter_max_prompt_cost', null],
        ['electronhub_max_prompt_cost', null], ['chutes_max_prompt_cost', null], ['stream_toggle', R],
    ]);
    const samplingNodes = collect([
        ['temp_openai', R], ['freq_pen_openai', R], ['pres_pen_openai', R], ['top_k_openai', R],
        ['top_p_openai', R], ['repetition_penalty_openai', R], ['min_p_openai', R],
        ['top_a_openai', R], ['seed_openai', R],
    ]);
    const advancedNodes = collect([
        ['continue_prefill', R], ['squash_system_messages', R], ['use_sysprompt', R],
        ['openai_enable_web_search', R], ['openai_function_calling', R], ['tool_reasoning_mode', R],
        ['openai_media_inlining', R], ['openai_request_images', R], ['openai_show_thoughts', R],
        ['openai_reasoning_effort', '[data-source]'], ['openai_verbosity', '[data-source]'],
        ['claude_assistant_prefill', R], ['logit_bias_openai', R],
    ]);
    if (!basicNodes.length && !samplingNodes.length) return;
    const groups = document.createElement('div');
    groups.className = 'xz-preset-groups';
    const makeFold = (key, title, nodes) => {
        const fold = document.createElement('div');
        fold.className = 'xz-preset-fold'; fold.dataset.xzFoldKey = key;
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'xz-preset-toggle';
        btn.setAttribute('aria-expanded', 'false');
        const t = document.createElement('span'); t.textContent = title;
        const chev = document.createElement('i');
        chev.className = 'fa-solid fa-chevron-down xz-preset-chevron'; chev.setAttribute('aria-hidden', 'true');
        btn.append(t, chev);
        const body = document.createElement('div');
        body.className = 'xz-preset-body'; body.style.display = 'none';
        nodes.forEach((n) => body.appendChild(n));
        fold.append(btn, body);
        return fold;
    };
    groups.append(
        makeFold('prompts', '预设内容', promptNodes),
        makeFold('quick', '提示词设置', quickNodes),
        makeFold('basic', '基础', basicNodes),
        makeFold('sampling', '采样', samplingNodes),
        makeFold('advanced', '高级', advancedNodes),
    );
    rangeBlock.prepend(groups);
    rangeBlock.dataset.xzPresetGrouped = '1';
    rangeBlock.dataset.sillydroidPresetOrganized = 'true';
    bind(groups);
}

function xzPresetHeader() {
    const mgr = document.getElementById('completion_prompt_manager');
    if (!mgr) return;
    const map = { 'Prompts': '条目', 'Total Tokens:': '总词元：', 'Name': '名称', 'Tokens': '词元',
        'Quick Prompts Edit': '快速提示词编辑', 'Utility Prompts': '实用提示词',
        'Character Names Behavior': '角色名称行为', 'Continue Postfix': '续写后缀' };
    document.querySelectorAll('#range_block_openai b, #range_block_openai span').forEach(el => {
        const t = el.textContent.trim();
        if (map[t] && el.children.length === 0) el.textContent = map[t];
    });
    const title = document.querySelector('[data-i18n="openaipresets"]');
    if (title) title.textContent = '对话补全预设';
    const head = mgr.querySelector('.completion_prompt_manager_list_head');
    const totalDiv = [...mgr.querySelectorAll('.completion_prompt_manager_header > div')].find(d => /总词元|Total Tokens/.test(d.textContent));
    if (head && totalDiv) {
        const total = totalDiv.textContent.trim().replace(/Total Tokens:/, '总词元：');
        if (!head.dataset.xzHead) {
            head.dataset.xzHead = '1';
            head.classList.add('xz-head');
            head.innerHTML = '';
            const name = liteShellEl('span', '', '名称');
            const mid = liteShellEl('span', 'xz-head-mid');
            const copyBtn = liteShellEl('button', 'xz-head-copy', '拷贝到');
            copyBtn.type = 'button';
            copyBtn.addEventListener('click', (e) => { e.stopPropagation(); xzCopyEntry(); });
            const totalSpan = liteShellEl('span', 'xz-head-total', total);
            mid.append(copyBtn, totalSpan);
            const tokens = liteShellEl('span', '', '词元');
            head.append(name, mid, tokens);
        } else {
            const totalSpan = head.querySelector('.xz-head-total');
            if (totalSpan && totalSpan.textContent !== total) totalSpan.textContent = total;
        }
    }
}

// 条目真搜索：框内只显示「搜索」，输入实时按名称筛选条目行；原下拉隐藏保留，插入取首个匹配
function xzPromptSearchPlaceholder() {
    const footer = document.querySelector('#range_block_openai .completion_prompt_manager_footer');
    const select = footer?.querySelector(':scope > select');
    if (!(footer instanceof HTMLElement) || !(select instanceof HTMLSelectElement)) return;
    select.classList.add('xz-entry-select-hidden');
    let input = footer.querySelector(':scope > input.xz-entry-search');
    if (!(input instanceof HTMLInputElement)) {
        input = document.createElement('input');
        input.type = 'search';
        input.className = 'xz-entry-search text_pole';
        input.placeholder = '搜索';
        input.setAttribute('aria-label', '搜索');
        input.autocomplete = 'off';
        select.before(input);
        input.addEventListener('input', () => {
            const q = input.value.trim().toLowerCase();
            document.querySelectorAll('#completion_prompt_manager_list li.completion_prompt_manager_prompt').forEach((row) => {
                const name = (row.querySelector('.completion_prompt_manager_prompt_name')?.textContent || row.textContent || '').trim().toLowerCase();
                row.classList.toggle('xz-search-hidden', !!q && !name.includes(q));
            });
            if (q) {
                const match = [...select.options].find((o) => o.value && o.textContent.trim().toLowerCase().includes(q));
                if (match) select.value = match.value;
            }
        });
        // 列表重渲染后按当前输入重新筛选
        const list = document.getElementById('completion_prompt_manager_list');
        if (list && !list.dataset.xzSearchObserved) {
            list.dataset.xzSearchObserved = '1';
            new MutationObserver(() => {
                const cur = document.querySelector('#range_block_openai input.xz-entry-search');
                if (cur?.value) cur.dispatchEvent(new Event('input'));
            }).observe(list, { childList: true });
        }
    }
}

// ── 预设条目：右滑选中 + 复制到其他预设（选中后批量复制） ──
const xzSelectedEntries = new Set();
function xzCurrentPrompt(identifier) {
    const settings = getTavernContext()?.chatCompletionSettings;
    return settings?.prompts?.find(item => item.identifier === identifier) || null;
}
function xzCloseChoiceOverlay() { document.querySelector('.xz-choice-overlay')?.remove(); }
function xzShowChoiceOverlay(title, options) {
    xzCloseChoiceOverlay();
    const overlay = liteShellEl('div', 'xz-choice-overlay');
    const card = liteShellEl('div', 'xz-choice-card');
    card.appendChild(liteShellEl('div', 'xz-choice-title', title));
    for (const option of options) {
        const btn = liteShellEl('button', 'xz-choice-option' + (option.danger ? ' is-danger' : ''), option.label);
        btn.type = 'button';
        btn.addEventListener('click', () => { xzCloseChoiceOverlay(); option.action(); });
        card.appendChild(btn);
    }
    const cancel = liteShellEl('button', 'xz-choice-option is-cancel', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', xzCloseChoiceOverlay);
    card.appendChild(cancel);
    overlay.appendChild(card);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) xzCloseChoiceOverlay(); });
    document.body.appendChild(overlay);
}
function xzPromptEnabled(identifier) {
    const settings = getTavernContext()?.chatCompletionSettings;
    for (const list of settings?.prompt_order || []) {
        const item = (list.order || []).find(o => o.identifier === identifier);
        if (item) return item.enabled !== false;
    }
    return true;
}
async function xzCopyEntriesToPreset(identifiers, targetName) {
    const ctx = getTavernContext();
    const manager = ctx?.getPresetManager?.('openai');
    const sources = identifiers.map(id => xzCurrentPrompt(id)).filter(Boolean);
    if (!sources.length || !manager) { window.xzMascotSay?.('复制失败'); return false; }
    try {
        const { presets, preset_names } = manager.getPresetList('openai');
        const idx = preset_names[targetName];
        if (idx === undefined || !presets[idx]) throw new Error('target missing');
        const body = structuredClone(presets[idx]);
        body.prompts = Array.isArray(body.prompts) ? body.prompts : [];
        if (!Array.isArray(body.prompt_order) || !body.prompt_order.length) {
            body.prompt_order = [{ character_id: 100001, order: [] }];
        }
        for (const source of sources) {
            const entry = structuredClone(source);
            const names = new Set(body.prompts.map(item => item.name));
            if (names.has(entry.name)) {
                let n = 2;
                while (names.has(`${entry.name} (${n})`)) n++;
                entry.name = `${entry.name} (${n})`;
            }
            if (body.prompts.some(item => item.identifier === entry.identifier)) {
                entry.identifier = globalThis.crypto?.randomUUID?.() || `xz-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            }
            body.prompts.push(entry);
            for (const list of body.prompt_order) {
                list.order = Array.isArray(list.order) ? list.order : [];
                if (!list.order.some(item => item.identifier === entry.identifier)) {
                    list.order.push({ identifier: entry.identifier, enabled: xzPromptEnabled(source.identifier) });
                }
            }
        }
        await manager.savePreset(targetName, body, { skipUpdate: true });
        presets[idx] = body;
        window.xzMascotSay?.(sources.length > 1 ? `已复制 ${sources.length} 条到「${targetName}」` : `已复制到「${targetName}」`);
        return true;
    } catch (error) {
        console.error('xz copy entry failed', error);
        window.xzMascotSay?.('复制失败');
        return false;
    }
}
function xzRefreshSelectedRows() {
    document.querySelectorAll('#completion_prompt_manager_list li[data-pm-identifier]').forEach(row => {
        row.classList.toggle('xz-selected', xzSelectedEntries.has(row.dataset.pmIdentifier));
    });
}
function xzCopyEntry() {
    // 复制到在表头总词元前：只复制右滑选中的条目，没选中先提示
    if (!xzSelectedEntries.size) { window.xzMascotSay?.('先右滑选中条目'); return; }
    const manager = getTavernContext()?.getPresetManager?.('openai');
    if (!manager) return;
    const identifiers = [...xzSelectedEntries];
    const current = manager.getSelectedPresetName();
    const targets = manager.getAllPresets().filter(name => name !== current);
    if (!targets.length) { window.xzMascotSay?.('没有其他预设'); return; }
    xzShowChoiceOverlay(`复制选中的 ${identifiers.length} 条到`, targets.map(name => ({
        label: name,
        action: async () => {
            const ok = await xzCopyEntriesToPreset(identifiers, name);
            if (ok) { xzSelectedEntries.clear(); xzRefreshSelectedRows(); }
        },
    })));
}
// 条目行右滑选中：跟手滑动，松手超过阈值切换选中，再滑一次取消
function xzBindEntrySwipe(row, identifier) {
    if (row.dataset.xzSwipe) return;
    row.dataset.xzSwipe = '1';
    let startX = 0, startY = 0, dx = 0, swiping = false, pointerId = null;
    row.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button, .prompt_manager_prompt_controls, input, select, a')) return;
        startX = e.clientX; startY = e.clientY; dx = 0; swiping = false; pointerId = e.pointerId;
    });
    row.addEventListener('pointermove', (e) => {
        if (pointerId === null || e.pointerId !== pointerId) return;
        dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!swiping && dx > 8 && dx > Math.abs(dy)) {
            swiping = true;
            row.style.transition = 'none';
            try { row.setPointerCapture(pointerId); } catch { /* noop */ }
        }
        if (swiping) {
            e.preventDefault();
            row.style.transform = `translateX(${Math.min(Math.max(dx, 0), 72)}px)`;
        }
    });
    const finish = (e) => {
        if (pointerId === null || e.pointerId !== pointerId) return;
        pointerId = null;
        if (!swiping) return;
        swiping = false;
        row.style.transition = 'transform .18s ease';
        row.style.transform = '';
        if (dx >= 48) {
            if (xzSelectedEntries.has(identifier)) xzSelectedEntries.delete(identifier);
            else xzSelectedEntries.add(identifier);
            xzRefreshSelectedRows();
            window.xzMascotSay?.(xzSelectedEntries.size ? `已选中 ${xzSelectedEntries.size} 条` : '已取消选中');
        }
        // 滑动后吞掉随之而来的 click，避免误触行内控件
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        row.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => row.removeEventListener('click', swallow, { capture: true }), 350);
    };
    row.addEventListener('pointerup', finish);
    row.addEventListener('pointercancel', finish);
}
function xzEntryRowButtons() {
    const list = document.getElementById('completion_prompt_manager_list');
    if (!list) return;
    list.querySelectorAll('li[data-pm-identifier]').forEach(row => {
        const identifier = row.dataset.pmIdentifier;
        row.classList.toggle('xz-selected', xzSelectedEntries.has(identifier));
        xzBindEntrySwipe(row, identifier);
        row.querySelector('.xz-copy-btn')?.remove();
    });
}


// ── 聊天页自有欢迎卡：不露酒馆系统消息/英文/头像 ──
function xzChatClean() {
    const ta = document.getElementById('send_textarea');
    if (ta) {
        ta.setAttribute('no_connection_text', '还没连接 API');
        ta.setAttribute('connected_text', '输入消息…');
        if (/Not connected|Type a message/i.test(ta.placeholder || '')) {
            ta.placeholder = /Not connected/i.test(ta.placeholder) ? '还没连接 API' : '输入消息…';
        }
    }
    updateLiteShellChatBar();
    const chat = document.getElementById('chat');
    if (!chat) return;
    const ctx = getTavernContext();
    const noChar = !ctx || ctx.characterId === undefined || ctx.characterId === null || ctx.characterId === '';
    const noGroup = !ctx?.groupId;
    const mes = [...chat.querySelectorAll(':scope > .mes')];
    const isWelcome = noChar && noGroup && mes.length > 0 && mes.every(m =>
        m.classList.contains('smallSysMes') || /Assistant|SillyTavern/i.test(m.querySelector('.name_text')?.textContent || ''));
    let card = document.getElementById('xz-welcome');
    if (!isWelcome) {
        card?.remove();
        mes.forEach(m => m.classList.remove('xz-welcome-hidden'));
        return;
    }
    mes.forEach(m => m.classList.add('xz-welcome-hidden'));
    if (card) return;
    card = liteShellEl('div', 'xz-welcome');
    card.id = 'xz-welcome';
    card.appendChild(liteShellEl('div', 'xz-welcome-title', '心栈 Lite'));
    card.appendChild(liteShellEl('div', 'xz-welcome-text', '欢迎回来。先连接 API，再选一个角色，就可以开始聊天了。'));
    const row = liteShellEl('div', 'xz-welcome-actions');
    const mk = (label, fn) => { const b = liteShellEl('button', 'xz-welcome-btn', label); b.type = 'button'; b.addEventListener('click', fn); row.appendChild(b); };
    mk('连接 API', () => openApiPanel());
    mk('选角色', () => showLiteShell('characters'));
    mk('扩展插件', openExtensionsPanel);
    card.appendChild(row);
    chat.prepend(card);
}


// 去旧标志：标题、系统头像、帮助外链（内部变量/插件 ID 不动）
function xzNoBrand() {
    if (document.title !== '心栈 Lite') document.title = '心栈 Lite';
    document.querySelectorAll('img[src*="img/five.png"], img[src*="img/logo.png"], img[src*="img/logo.svg"]').forEach((img) => {
        img.src = 'img/xz-mascot.svg';
        if (/SillyTavern/i.test(img.alt || '')) img.alt = '心栈 Lite';
    });
    const vd = document.getElementById('version_display');
    if (vd && /SillyTavern/i.test(vd.textContent)) vd.textContent = vd.textContent.replace(/SillyTavern/g, '心栈 Lite');
}

// xz-persona: 用户身份页重排(中文标签,布局在 CSS xz-persona-layout 段)
function xzPersonaPanel() {
    const root = document.getElementById('PersonaManagement');
    if (!root) return;
    root.classList.add('xz-persona');
    root.querySelectorAll('.xz-inline-row').forEach(row => row.replaceWith(...row.childNodes));
    const map = {
        'Persona Management': '身份管理', 'Usage Stats': '使用统计', 'Backup': '备份', 'Restore': '恢复',
        'Create': '新建', 'Current Persona': '当前身份', 'Persona Description': '身份描述',
        'Position': '插入位置', 'Connections': '绑定', 'Default': '默认', 'Character': '角色', 'Chat': '聊天',
        'Global Settings': '全局设置', 'More...': '更多…', 'Link to Persona Lorebook': '关联身份世界书',
        'None (disabled)': '不插入', 'In Story String / Prompt Manager': '提示词管理器',
        "Top of Author's Note": '作者注释顶部', "Bottom of Author's Note": '作者注释底部',
        'In-chat @ Depth': '聊天内指定深度', 'Depth:': '深度', 'Role:': '角色',
        'System': '系统', 'User': '用户', 'Assistant': '助手',
        'Show notifications on switching personas': '切换身份时提示',
        'Allow multiple persona connections per character': '一个角色可绑定多个身份',
        'Auto-lock a chosen persona to the chat': '选身份后自动绑定当前聊天',
        '[Unnamed Persona]': '未命名身份', '[No description]': '暂无描述',
    };
    root.querySelectorAll('h3 span,h4,h5,span,div,option,label,small').forEach(el => {
        if (el.children.length) return;
        const t = el.textContent.trim();
        if (map[t]) el.textContent = map[t];
    });
    root.querySelectorAll('*').forEach(el => {
        if (el.children.length) return;
        const t = el.textContent.trim();
        if (/^\d+ \/ page$/.test(t)) el.textContent = t.replace('/ page', '/ 页');
        if (t.startsWith('[No character connections')) el.textContent = '暂无绑定。点上方按钮绑定此身份。';
        if (t === 'Tokens') el.textContent = '词元';
    });
    const search = document.getElementById('persona_search_bar');
    if (search) search.placeholder = '搜索身份';
    const desc = document.getElementById('persona_description');
    if (desc) desc.placeholder = '例如：[{{user}} 是一名 28 岁的旅行者。]';
    const labels = { persona_rename_button: '改名', sync_name_button: '同步名', persona_lore_button: '世界书', persona_set_image_button: '换头像', persona_duplicate_button: '复制', persona_delete_button: '删除' };
    for (const [id, text] of Object.entries(labels)) {
        const btn = document.getElementById(id);
        if (!btn || btn.querySelector('.xz-persona-label')) continue;
        btn.querySelector('.xz-icon-label')?.remove();
        const span = document.createElement('span');
        span.className = 'xz-persona-label';
        span.textContent = text;
        btn.appendChild(span);
        btn.classList.add('xz-persona-btn');
    }
}


// xz-ext-names: 扩展管理页内置扩展中文显示名(只改显示,原名小字保留,内部名/数据不动)
const XZ_BUILTIN_EXT_NAMES = {
    'Assets': '资源下载',
    'Data Bank (Chat Attachments)': '数据银行（聊天附件）',
    'Image Captioning': '图片识别',
    'Connection Profiles': '连接配置',
    'Character Expressions': '角色表情',
    'Gallery': '图库',
    'Summarize': '自动总结',
    'Quick Replies': '快捷回复',
    'Regex': '正则表达式',
    'Image Generation': '图片生成',
    'Token Counter': '词元计数',
    'Chat Translation': '聊天翻译',
    'TTS': '语音朗读',
    'Vector Storage': '向量存储',
};
function xzExtensionNames() {
    document.querySelectorAll('.extension_block .extension_name').forEach((nameEl) => {
        if (nameEl.dataset.xzExtNameDone) return;
        const block = nameEl.closest('.extension_block');
        // 只动内置扩展:系统图标 fa-cog;第三方同名扩展不改
        if (!block?.querySelector('.extension_icon .fa-cog')) return;
        const original = nameEl.textContent.trim();
        const zh = XZ_BUILTIN_EXT_NAMES[original];
        if (!zh) return;
        nameEl.dataset.xzExtNameDone = '1';
        nameEl.dataset.xzOriginalName = original;
        nameEl.textContent = '';
        const main = document.createElement('span');
        main.className = 'xz-ext-name-zh';
        main.textContent = zh;
        const sub = document.createElement('span');
        sub.className = 'xz-ext-name-original';
        sub.textContent = original;
        nameEl.append(main, sub);
    });
}

function xzTidyPanels() {
    xzExtensionNames();
    xzPersonaPanel();
    xzNoBrand();
    const sliderTip = document.getElementById('clickSlidersTips');
    if (sliderTip && sliderTip.textContent.trim() !== '点滑杆数字可手动输入') sliderTip.textContent = '点滑杆数字可手动输入';
    xzPromptSearchPlaceholder();
    xzPresetAccordion();
    xzPresetHeader();
    xzApiPanel();
    xzBatch2Panels();
    xzInlineFields();
    xzEntryRowButtons();
    xzLabelIcons();
    // 格式化面板模板代码区加说明：那串 {{...}} 是提示词模板，不是乱码
    const storyString = document.getElementById('story_string_textarea')
        || document.querySelector('#advanced-formatting-button textarea');
    if (storyString instanceof HTMLElement && !storyString.dataset.xzHinted) {
        storyString.dataset.xzHinted = '1';
        const hint = document.createElement('div');
        hint.className = 'xz-template-hint';
        hint.textContent = '下面框里 {{...}} 开头的是提示词模板代码，决定发给模型的内容拼装方式，一般不用改、不要删。';
        storyString.before(hint);
    }
}

function xzBoot() {
    xzTidyPanels();
    if (!window.__xzBrandGuard) {
        window.__xzBrandGuard = true;
        document.addEventListener('click', (e) => {
            const a = e.target.closest?.('a[href*="sillytavern"], a[href*="discord.gg/sillytavern"]');
            if (!a) return;
            e.preventDefault(); e.stopPropagation();
            window.xzMascotSay?.('这是设置说明，功能页里都有中文标注，不用跳出去看');
        }, true);
    }
    let xzLabelTimer = null;
    new MutationObserver(() => {
        window.clearTimeout(xzLabelTimer);
        xzLabelTimer = window.setTimeout(() => {
            xzChatClean();
            if (document.body.dataset.xzPage === 'panel' || getOpenTavernDrawer() || document.querySelector('.extension_block .extension_name:not([data-xz-ext-name-done])')) xzTidyPanels();
        }, 600);
    }).observe(document.body, { childList: true, subtree: true });
    applyChatDisplaySettings();
    initLiteShell();
    // SillyTavern context / 事件总线就绪后再绑一次（init 内部防重复显示）
    let tries = 0;
    const timer = window.setInterval(() => {
        tries += 1;
        const context = getTavernContext();
        if (context?.eventSource && context?.eventTypes) {
            window.clearInterval(timer);
            if (!liteShellEventsBound) {
                liteShellEventsBound = true;
                context.eventSource.on(context.eventTypes.APP_READY, () => {
                    observeLiteShellDrawers();
                    updateLiteShellChatBar();
                    if (isLiteShellEnabled() && isLiteShellVisible()) {
                        showLiteShell(liteShellPage);
                    } else if (liteShellPage === 'home') {
                        renderLiteShellHomeList();
                    }
                    syncLiteShellChrome();
                });
                context.eventSource.on(context.eventTypes.CHAT_CHANGED, () => {
                    xzChatClean();
                    const root = document.getElementById(liteShellRootId);
                    if (root instanceof HTMLElement && !root.classList.contains('is-hidden')
                        && liteShellPage === 'home') {
                        renderLiteShellHomeList();
                    }
                });
            }
            if (isLiteShellEnabled() && isLiteShellVisible()) {
                showLiteShell(liteShellPage);
            }
        } else if (tries > 120) {
            window.clearInterval(timer);
        }
    }, 500);
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', xzBoot);
} else {
    xzBoot();
}
})();
    
