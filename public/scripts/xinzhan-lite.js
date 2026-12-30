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
    return getExtensionSettings().liteShellEnabled !== false && isLiteShellNarrowScreen();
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

    page.appendChild(liteShellEl('h2', 'sillydroid-lite-shell-group-title', '界面'));
    const card = liteShellEl('div', 'sillydroid-lite-shell-card');
    const classicRow = liteShellEl('label', 'sillydroid-lite-shell-row');
    classicRow.appendChild(liteShellEl('i', 'fa-solid fa-table-columns sillydroid-lite-shell-row-icon'));
    const classicLabel = liteShellEl('span', 'sillydroid-lite-shell-row-label');
    classicLabel.appendChild(liteShellEl('span', '', '经典界面'));
    classicLabel.appendChild(liteShellEl('small', 'sillydroid-lite-shell-row-hint',
        '回到酒馆原始顶栏界面'));
    classicRow.appendChild(classicLabel);
    const classicToggle = document.createElement('input');
    classicToggle.type = 'checkbox';
    classicToggle.className = 'sillydroid-lite-shell-switch';
    classicToggle.checked = getExtensionSettings().liteShellEnabled === false;
    classicToggle.addEventListener('change', () => setLiteShellEnabled(!classicToggle.checked));
    classicRow.appendChild(classicToggle);
    card.appendChild(classicRow);
    page.appendChild(card);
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
            offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
            moved: false, lastX: event.clientX, lastTime: performance.now(),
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
        dragState.moved = true;
        navToggle.classList.add('is-dragging');
        document.body.classList.add('xz-ring-dragging');
        const size = navToggle.getBoundingClientRect().width;
        const x = Math.min(Math.max(event.clientX - dragState.offsetX, 0), window.innerWidth - size);
        const y = Math.min(Math.max(event.clientY - dragState.offsetY, 0), window.innerHeight - size * 1.15);
        navToggle.style.setProperty('--xz-mascot-x', `${x}px`);
        navToggle.style.setProperty('--xz-mascot-y', `${y}px`);
        // 拖动反馈：按速度倾身
        const now = performance.now();
        const vx = (event.clientX - dragState.lastX) / Math.max(now - dragState.lastTime, 1);
        dragState.lastX = event.clientX;
        dragState.lastTime = now;
        const lean = Math.max(-24, Math.min(24, vx * 26));
        navToggle.style.setProperty('--xz-lean', `${lean}deg`);
        layoutRadialNav();
    });
    const endDrag = (event) => {
        if (!dragState) return;
        const wasDrag = dragState.moved;
        dragState = null;
        navToggle.classList.remove('is-pressed', 'is-dragging');
        document.body.classList.remove('xz-ring-dragging');
        navToggle.style.setProperty('--xz-lean', '0deg');
        navToggle.style.setProperty('--xz-tilt-x', '0deg');
        navToggle.style.setProperty('--xz-tilt-y', '0deg');
        if (wasDrag) {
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
            !(getExtensionSettings().liteShellEnabled === false && isLiteShellNarrowScreen()));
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
function startMascotLife(mascot) {
    const actions = ['xz-life-look-left', 'xz-life-look-right', 'xz-life-stretch', 'xz-life-hop', 'xz-life-look-left', 'xz-life-look-right'];
    const tick = () => {
        if (!document.body.classList.contains('xz-nav-open')
            && !mascot.classList.contains('is-dragging')
            && !mascot.classList.contains('is-pressed')) {
            const cls = actions[Math.floor(Math.random() * actions.length)];
            mascot.classList.remove(...actions);
            void mascot.offsetWidth;
            mascot.classList.add(cls);
            window.setTimeout(() => mascot.classList.remove(cls), 1300);
        }
        window.setTimeout(tick, 3800 + Math.random() * 3200);
    };
    window.setTimeout(tick, 2600);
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
    
