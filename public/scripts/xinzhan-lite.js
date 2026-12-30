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
    
