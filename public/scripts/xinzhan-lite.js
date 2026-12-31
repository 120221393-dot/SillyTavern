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

function openHostSettingsPanel() {
    if (!openTavernDrawer(liteShellDrawerTargets.extensions)) {
        return;
    }
    window.setTimeout(() => {
        const panel = document.getElementById(settingsPanelId);
        if (!(panel instanceof HTMLElement)) return;
        const content = panel.querySelector(':scope > .inline-drawer-content');
        const header = panel.querySelector(':scope > .inline-drawer-toggle');
        if (content instanceof HTMLElement && header instanceof HTMLElement
            && getComputedStyle(content).display === 'none') {
            header.click();
        }
        panel.scrollIntoView({ block: 'start' });
    }, 350);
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
    const page = liteShellEl('section', 'sillydroid-lite-shell-page sillydroid-lite-shell-page-characters');
    page.dataset.page = 'characters';
    page.appendChild(liteShellEl('h1', 'sillydroid-lite-shell-title', '角色'));
    page.appendChild(liteShellEl('p', 'sillydroid-lite-shell-subtitle', '点角色看详情，开始聊天或编辑角色卡。'));

    const searchWrap = liteShellEl('div', 'sillydroid-lite-shell-search');
    searchWrap.appendChild(liteShellEl('i', 'fa-solid fa-magnifying-glass'));
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜索角色或群聊';
    searchInput.addEventListener('input', () => {
        liteShellCharacterSearchText = searchInput.value;
        renderLiteShellCharacters();
    });
    searchWrap.appendChild(searchInput);
    page.appendChild(searchWrap);

    const actions = liteShellEl('div', 'sillydroid-lite-shell-action-row');
    const importButton = liteShellEl('button', 'sillydroid-lite-shell-primary-btn', '导入 / 创建角色');
    importButton.type = 'button';
    importButton.addEventListener('click', () => openTavernDrawer(liteShellDrawerTargets.characters));
    actions.appendChild(importButton);
    const worldButton = liteShellEl('button', 'sillydroid-lite-shell-secondary-btn', '世界书');
    worldButton.type = 'button';
    worldButton.addEventListener('click', () => openTavernDrawer(liteShellDrawerTargets.world));
    actions.appendChild(worldButton);
    page.appendChild(actions);

    const detail = liteShellEl('div', 'sillydroid-lite-shell-character-detail is-hidden');
    detail.id = 'sillydroid-lite-shell-character-detail';
    page.appendChild(detail);

    const grid = liteShellEl('div', 'sillydroid-lite-shell-character-grid');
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
    const entries = [
        ...characters.map((character, index) => ({ kind: 'character', character, index, name: character?.name })),
        ...groups.map(group => ({ kind: 'group', group, name: group?.name })),
    ].filter(entry => typeof entry.name === 'string'
        && (!keyword || entry.name.toLowerCase().includes(keyword)));

    grid.replaceChildren();
    if (entries.length === 0) {
        const empty = liteShellEl('div', 'sillydroid-lite-shell-empty');
        empty.appendChild(liteShellEl('div', 'sillydroid-lite-shell-empty-title', '还没有角色'));
        empty.appendChild(liteShellEl('div', 'sillydroid-lite-shell-empty-text', '点上方「导入 / 创建角色」添加第一个角色。'));
        grid.appendChild(empty);
        return;
    }
    for (const entry of entries) {
        const card = liteShellEl('button', 'sillydroid-lite-shell-character-card');
        card.type = 'button';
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
            ['fa-palette', '主题外观', '颜色、字体与界面样式', '主题 外观 颜色 字体 theme 用户设置 界面', () => openTavernDrawer(liteShellDrawerTargets.userSettings)],
            ['fa-panorama', '背景', '聊天背景图', '背景 background 背景图 壁纸', () => openTavernDrawer(liteShellDrawerTargets.backgrounds)],
        ]],
        ['扩展与插件', [
            ['fa-puzzle-piece', '扩展插件', '第三方功能：脚本、小白盒等', '扩展 插件 extensions 脚本 slash runner 小白盒 第三方 正则', () => openTavernDrawer(liteShellDrawerTargets.extensions)],
            ['fa-server', '后端插件', '服务器端插件管理', '后端 插件 server plugins 服务器', () => openTavernDrawer(liteShellDrawerTargets.plignins)],
        ]],
        ['高级（一般不用）', [
            ['fa-font', '格式化', '提示词拼装规则，新手不用改', '格式化 formatting instruct 上下文 模板 格式', () => openTavernDrawer(liteShellDrawerTargets.formatting)],
        ]],
        ['应用', [
            ['fa-mobile-screen', '安卓宿主设置', '应用更新、通知等', '宿主 安卓 设置 更新 通知 版本 反馈', openHostSettingsPanel],
            ['fa-circle-dot', '悬浮窗', '后台状态悬浮球开关', '悬浮 悬浮窗 悬浮球 后台 状态', () => {
                openHostSettingsPanel();
                window.setTimeout(() => document.getElementById('sillydroid_android_host_floating_bubble')?.scrollIntoView({ block: 'center' }), 600);
            }],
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

    const nav = liteShellEl('nav', 'sillydroid-lite-shell-nav');
    const navItems = [
        ['home', 'fa-comments', '聊天', () => showLiteShell('home')],
        ['characters', 'fa-address-card', '角色', () => showLiteShell('characters')],
        ['api', 'fa-plug', '连接', () => openApiPanel()],
        ['more', 'fa-layer-group', '功能', () => showLiteShell('more')],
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
    const mascotImg = document.createElement('img');
    mascotImg.src = 'data:image/webp;base64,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';
    mascotImg.alt = '吉祥物';
    mascotImg.draggable = false;
    navToggle.appendChild(mascotImg);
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
            ctx.eventSource.on(et.GENERATION_STARTED, () => { window.xzGenerating = true; xzSetMascotState('thinking'); playMascotVideo('typing', 0); showMascotBubble('思考中…'); });
            if (et.STREAM_TOKEN_RECEIVED) ctx.eventSource.on(et.STREAM_TOKEN_RECEIVED, () => { if (window.xzGenerating) xzSetMascotState('generating'); });
            ctx.eventSource.on(et.GENERATION_ENDED, () => { window.xzGenerating = false; xzSetMascotState('done', 2600); showMascotBubble('好了！'); });
            ctx.eventSource.on(et.GENERATION_STOPPED, () => { window.xzGenerating = false; xzSetMascotState('idle'); showMascotBubble('停下啦'); });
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
        mascotComboTimer = window.setTimeout(() => { mascotCombo = 0; }, 650);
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
        } else if (['panel', 'chatdisplay'].includes(document.body.dataset.xzPage)) {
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
        const img = navToggle.querySelector('img');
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
        // 按压反馈：朝触点倾斜 + 压扁
        const tiltX = ((event.clientX - rect.left) / rect.width - 0.5) * 22;
        const tiltY = ((event.clientY - rect.top) / rect.height - 0.5) * -18;
        navToggle.style.setProperty('--xz-tilt-x', `${tiltY}deg`);
        navToggle.style.setProperty('--xz-tilt-y', `${tiltX}deg`);
        navToggle.classList.add('is-pressed'); navToggle.style.setProperty('--xz-turn', `${(tiltX * 1.2).toFixed(1)}deg`); mascotPhysKick(1, 1, tiltX * 0.3);
        wakeNavToggle();
    });
    navToggle.addEventListener('pointermove', (event) => {
        if (!dragState) return;
        const dx = event.clientX - dragState.startX;
        const dy = event.clientY - dragState.startY;
        if (!dragState.moved && Math.hypot(dx, dy) < 7) return;
        if (!dragState.moved) {
            dragState.moved = true;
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
        navToggle.style.setProperty('--xz-turn', `${Math.max(-28, Math.min(28, vx * 34)).toFixed(1)}deg`);
        mascotPhysKick(1.35, 1.35, lean * 0.9);
        navToggle.style.transform = `translate3d(${x - dragState.baseLeft}px, ${y - dragState.baseTop}px, 0) rotate(${lean}deg)`;
        // 环形烟花中心每帧跟吉祥物中心走，导航关着也要更新，否则圆心停在旧位置
        layoutRadialNav();
    });
    const endDrag = (event) => {
        if (!dragState) return;
        const wasDrag = dragState.moved;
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
        navToggle.style.setProperty('--xz-turn', '0deg');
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
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    nav.style.setProperty('--xz-nav-cx', `${cx}px`);
    nav.style.setProperty('--xz-nav-cy', `${cy}px`);
    const items = [...nav.querySelectorAll('.sillydroid-lite-shell-nav-item')];
    const radius = 96;
    const itemR = 34;
    // 候选角度：优先朝屏幕内侧展开
    const inward = Math.atan2(window.innerHeight / 2 - cy, window.innerWidth / 2 - cx);
    const spreads = [0, -0.72, 0.72, -1.44, 1.44, -2.16, 2.16, Math.PI];
    const chosen = [];
    for (const item of items) {
        let placed = null;
        for (const offset of spreads) {
            const angle = inward + offset;
            if (chosen.some(a => Math.abs(a - angle) < 0.6)) continue;
            const x = cx + Math.cos(angle) * radius;
            const y = cy + Math.sin(angle) * radius;
            if (x < itemR + 4 || x > window.innerWidth - itemR - 4
                || y < itemR + 4 || y > window.innerHeight - itemR - 4) continue;
            placed = { angle, x, y };
            break;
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
        item.style.transform = `translate(${placed.x - cx}px, ${placed.y - cy}px) translate(-50%, -50%)`;
    }
}
window.addEventListener('resize', () => layoutRadialNav());

// 吉祥物生命状态机：没事自己左右看、伸懒腰、小跳
function startMascotLife(mascot) {
    // 程序生命状态机：浮动/左右看/打盹，全是等比变换，单图不变形
    const scenes = ['xz-prog-idle', 'xz-prog-look', 'xz-prog-idle', 'xz-prog-sleep'];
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
            setTimeout(tick, 5200);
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
    mk('扩展插件', () => openTavernDrawer(liteShellDrawerTargets.extensions));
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
function xzTidyPanels() {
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
    // 已废弃的 Extras API 区块：收进折叠，不占新手视线
    const status = document.getElementById('extensions_status');
    const headerRow = status?.closest('.flex-container')?.parentElement;
    if (headerRow instanceof HTMLElement && !headerRow.dataset.xzTidied) {
        headerRow.dataset.xzTidied = '1';
        const block = [headerRow];
        let next = headerRow.nextElementSibling;
        while (next && block.length < 4) {
            block.push(next);
            if (next.querySelector?.('#extensions_url, #extensions_api_key')) break;
            next = next.nextElementSibling;
        }
        const details = document.createElement('details');
        details.className = 'xz-deprecated-block';
        const summary = document.createElement('summary');
        summary.textContent = '已废弃的 Extras API（一般不用）';
        details.appendChild(summary);
        headerRow.before(details);
        for (const el of block) details.appendChild(el);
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
            if (document.body.dataset.xzPage === 'panel' || getOpenTavernDrawer()) xzTidyPanels();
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
    
