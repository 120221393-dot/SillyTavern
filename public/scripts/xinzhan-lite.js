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
    document.body.dataset.xzPage = 'panel';
    // drawer-toggle 是开关语义：已打开时再点会关掉，所以只在未打开时模拟点击。
    if (!content.classList.contains('openDrawer')) {
        toggle.click();
    }
    syncLiteShellChrome();
    return true;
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
        ['fa-sliders', '模型设置（预设）', '温度、上下文长度、提示词', () => openTavernDrawer(liteShellDrawerTargets.preset)],
        ['fa-key', '密钥管理', '查看和管理已保存的密钥', () => openTavernDrawer(liteShellDrawerTargets.api)],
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
            ['fa-plug', 'API 连接', '填密钥和接口地址，选模型来源', 'api key 密钥 接口 地址 自定义 openai custom 连接 模型来源 中转', () => showLiteShell('api')],
            ['fa-sliders', '模型设置（预设）', '温度、上下文长度、提示词', '预设 preset 温度 上下文 提示词 采样 top p 种子 流式', () => openTavernDrawer(liteShellDrawerTargets.preset)],
            ['fa-address-card', '角色卡', '导入、创建和管理角色', '角色 角色卡 character 导入 创建 人设', () => showLiteShell('characters')],
            ['fa-book-atlas', '世界书', '设定集与触发词', '世界书 lorebook world info 设定 触发词 条目', () => openTavernDrawer(liteShellDrawerTargets.world)],
        ]],
        ['聊天与身份', [
            ['fa-font', '格式化', '提示词格式与上下文模板', '格式化 formatting instruct 上下文 模板 格式', () => openTavernDrawer(liteShellDrawerTargets.formatting)],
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
        ['应用', [
            ['fa-mobile-screen', '安卓宿主设置', '应用更新、通知与外壳开关', '宿主 安卓 设置 更新 通知 版本 反馈 外壳 经典界面', openHostSettingsPanel],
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
const xzChatDisplayDefaults = { font: 'system', size: 15, lineHeight: 1.45, gap: 8, padding: 10, mascotSize: 48, mascotOpacity: 95 };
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
        ['mascotSize', '吉祥物大小', 32, 96, 2, v => `${v}px`],
        ['mascotOpacity', '吉祥物透明度', 25, 100, 5, v => `${v}%`],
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
        ['api', 'fa-plug', '连接', () => showLiteShell('api')],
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
    document.body.appendChild(nav);

    // 箭头折叠按钮固定一个位置（导航栏对齐左下角，箭头在导航栏右下边缘）：
    // 展开时向左、折叠时向右，位置不变，点它切换。
    // ── 3D 吉祥物悬浮钮：点按展开导航、连点连招、随意拖动 ──
    const navToggle = liteShellEl('button', 'sillydroid-lite-shell-nav-toggle xz-mascot');
    navToggle.type = 'button';
    navToggle.title = '点我展开导航，拖我换位置';
    const mascotImg = document.createElement('img');
    mascotImg.src = 'data:image/png;base64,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';
    mascotImg.alt = '吉祥物';
    mascotImg.draggable = false;
    navToggle.appendChild(mascotImg);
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
        mascotBubbleTimer = window.setTimeout(() => mascotBubble.classList.remove('is-show'), 1100);
    };
    const mascotTap = () => {
        mascotCombo += 1;
        window.clearTimeout(mascotComboTimer);
        mascotComboTimer = window.setTimeout(() => { mascotCombo = 0; }, 650);
        if (mascotCombo >= 4) {
            playMascotAnim('xz-anim-hug');
            spawnMascotHearts(navToggle);
            showMascotBubble(mascotPhrases[Math.min(mascotCombo, mascotPhrases.length - 1)]);
        } else if (mascotCombo === 3) {
            playMascotAnim('xz-anim-jump');
            showMascotBubble(mascotPhrases[3]);
        } else if (mascotCombo === 2) {
            playMascotAnim('xz-anim-jump');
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
            setLiteShellNavCollapsed(getExtensionSettings().liteShellNavCollapsed !== true);
        }
        wakeNavToggle();
    };
    const spawnParticles = (host, cls, count, colors) => {
        const rect = host.getBoundingClientRect();
        for (let i = 0; i < count; i++) {
            const dot = liteShellEl('span', cls);
            const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
            const dist = 46 + Math.random() * 54;
            dot.style.left = `${rect.left + rect.width / 2}px`;
            dot.style.top = `${rect.top + rect.height / 2}px`;
            dot.style.background = colors[i % colors.length];
            dot.style.setProperty('--xz-px', `${Math.cos(angle) * dist}px`);
            dot.style.setProperty('--xz-py', `${Math.sin(angle) * dist - 18}px`);
            document.body.appendChild(dot);
            window.setTimeout(() => dot.remove(), 950);
        }
    };
    const spawnMascotHearts = (host) => spawnParticles(host, 'xz-particle xz-particle-heart', 8,
        ['#ff8fab', '#ffb3c6', '#ff8a3d', '#ffd6a5']);
    let dragState = null;
    navToggle.addEventListener('pointerdown', (event) => {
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
        navToggle.classList.add('is-pressed');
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
            navToggle.classList.add('is-dragging');
            document.body.classList.add('xz-ring-dragging');
        }
        const size = dragState.size;
        const x = Math.min(Math.max(event.clientX - dragState.offsetX, 0), window.innerWidth - size);
        const y = Math.min(Math.max(event.clientY - dragState.offsetY, 0), window.innerHeight - size * 1.15);
        dragState.finalX = x;
        dragState.finalY = y;
        // transform 直跟手指（合成器层，不触发重排重绘），松手才落位
        const now = performance.now();
        const vx = (event.clientX - dragState.lastX) / Math.max(now - dragState.lastTime, 1);
        dragState.lastX = event.clientX;
        dragState.lastTime = now;
        const lean = Math.max(-18, Math.min(18, vx * 20));
        navToggle.style.transform = `translate3d(${x - dragState.baseLeft}px, ${y - dragState.baseTop}px, 0) rotate(${lean}deg)`;
        if (document.body.classList.contains('xz-nav-open')) {
            layoutRadialNav();
        }
    });
    const endDrag = (event) => {
        if (!dragState) return;
        const wasDrag = dragState.moved;
        const dragFinalX = dragState.finalX;
        const dragFinalY = dragState.finalY;
        dragState = null;
        navToggle.classList.remove('is-pressed', 'is-dragging');
        document.body.classList.remove('xz-ring-dragging');
        navToggle.style.setProperty('--xz-lean', '0deg');
        navToggle.style.setProperty('--xz-tilt-x', '0deg');
        navToggle.style.setProperty('--xz-tilt-y', '0deg');
        if (wasDrag) {
            navToggle.style.transform = '';
            navToggle.style.setProperty('--xz-mascot-x', `${dragFinalX}px`);
            navToggle.style.setProperty('--xz-mascot-y', `${dragFinalY}px`);
            const rect = navToggle.getBoundingClientRect();
            saveExtensionSetting('mascotPos', { x: Math.round(rect.left), y: Math.round(rect.top) });
            playMascotAnim('xz-anim-squash');
            spawnParticles(navToggle, 'xz-particle', 16,
                ['#ff8a3d', '#ffd166', '#ff8fab', '#8ecae6', '#b8f1cc']);
            layoutRadialNav();
            wakeNavToggle();
        } else {
            mascotTap();
        }
    };
    navToggle.addEventListener('pointerup', endDrag);
    navToggle.addEventListener('pointercancel', endDrag);
    wakeNavToggle();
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
        backButton.classList.toggle('is-hidden', !(isLiteShellEnabled() && !shellVisible));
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
    if (!normalized) layoutRadialNav();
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
const XZ_MASCOT_POSES = {"look": "data:image/webp;base64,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", "laptop": "data:image/webp;base64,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", "sleep": "data:image/webp;base64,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", "cheer": "data:image/webp;base64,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"};
function startMascotLife(mascot) {
    const img = mascot.querySelector('img');
    if (!img) return;
    const frontSrc = img.src;
    // 预加载姿势图，避免切换闪烁
    Object.values(XZ_MASCOT_POSES).forEach((src) => { const i = new Image(); i.src = src; });
    const scenes = [
        { pose: null, cls: '', hold: 4200 },
        { pose: 'look', cls: 'xz-pose-look', hold: 2600 },
        { pose: null, cls: 'xz-life-hop', hold: 1600 },
        { pose: 'laptop', cls: 'xz-pose-typing', hold: 5200 },
        { pose: null, cls: '', hold: 3600 },
        { pose: 'look', cls: 'xz-pose-look-flip', hold: 2600 },
        { pose: 'sleep', cls: 'xz-pose-sleep', hold: 4600 },
        { pose: 'cheer', cls: 'xz-pose-cheer', hold: 2400 },
    ];
    const classes = scenes.map((x) => x.cls).filter(Boolean);
    let idx = 0;
    const tick = () => {
        const busy = document.body.classList.contains('xz-nav-open')
            || mascot.classList.contains('is-dragging')
            || mascot.classList.contains('is-pressed')
            || document.hidden;
        if (!busy) {
            const scene = scenes[idx % scenes.length];
            idx += 1;
            mascot.classList.remove(...classes);
            img.src = scene.pose ? XZ_MASCOT_POSES[scene.pose] : frontSrc;
            if (scene.cls) {
                void mascot.offsetWidth;
                mascot.classList.add(scene.cls);
            }
            setTimeout(tick, scene.hold);
        } else {
            setTimeout(tick, 1800);
        }
    };
    setTimeout(tick, 2600);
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
    const displayName = character?.name || group?.name || context?.name2 || '心栈 Lite';
    nameEl.textContent = displayName;
    avatarEl.replaceChildren(liteShellEl('span', 'sillydroid-lite-shell-avatar-letter',
        String(displayName).trim().charAt(0) || '?'));
    if (character?.avatar) {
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
        }
        syncLiteShellChrome();
    });
    contents.forEach(content => {
        liteShellDrawerObserver.observe(content, { attributes: true, attributeFilter: ['class'] });
    });
}

// ── 对话补全预设页分类折叠（与主版同步）──

// ── 启动：框架已在 index.html 里，脚本一到就显示首页，不等扩展激活 ──
function xzTidyPanels() {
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
                    updateLiteShellChatBar();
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
    
