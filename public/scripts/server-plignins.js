import { getRequestHeaders } from '../script.js';
import { t } from './i18n.js';

/**
 * Server plug-ins (后端插件) settings block.
 *
 * Mirrors the “宿主设置 → 扩展管理 → 后端插件” of SillyDroid: list, install from a
 * Git repository URL, pull updates, delete folders under <server>/plugins.
 *
 * Talks to the /api/plignins router added to src/endpoints/plignins.js.
 */

const API = '/api/plignins';

async function fetchPlignins() {
    try {
        const response = await fetch(`${API}/list`, {
            method: 'GET',
            headers: getRequestHeaders(),
        });
        if (response.status === 404) {
            return { enabled: false, list: [] };
        }
        if (!response.ok) {
            return { enabled: true, list: [], error: response.statusText || String(response.status) };
        }
        const list = await response.json();
        return { enabled: true, list: Array.isArray(list) ? list : [] };
    } catch (error) {
        return { enabled: true, list: [], error: String(error) };
    }
}

function renderPlignins(state) {
    const container = $('#server_plignins_list');
    if (!container.length) {
        return;
    }
    container.empty();

    if (!state.enabled) {
        const hint = document.createElement('div');
        hint.classList.add('flex-container');
        hint.textContent = t`后端插件未启用：请在 config.yaml 把 enableServerPlugins 设为 true 后重启服务。`;
        container.append(hint);
        return;
    }

    if (state.error) {
        const hint = document.createElement('div');
        hint.textContent = t`读取后端插件列表失败：${state.error}`;
        container.append(hint);
    }

    if (!state.list.length) {
        const hint = document.createElement('div');
        hint.textContent = t`还没有安装后端插件。可在上方输入 Git 仓库 URL 安装。`;
        container.append(hint);
    }

    for (const item of state.list) {
        const row = $('<div class="flex-container alignItemsBaseline spaceBetween wide100p"></div>');
        const info = $('<div class="flex1 flex-container flex-direction: column"></div>');
        info.append($('<span></span>').text(item.display_name || item.name));
        const meta = [item.name, item.version, item.hasPackage ? 'npm' : null].filter(Boolean).join(' · ');
        info.append($('<small></small>').text(meta));
        row.append(info);

        const updateButton = $('<div class="menu_button"></div>').text(t`更新`);
        updateButton.on('click', async () => {
            toastr.info(t`正在更新：${item.name}…`);
            try {
                const response = await fetch(`${API}/update`, {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify({ name: item.name }),
                });
                if (!response.ok) {
                    const text = await response.text();
                    toastr.warning(text || String(response.status), t`更新失败`, { timeOut: 5000 });
                    return;
                }
                toastr.success(t`已更新：${item.name}`);
                await refreshPlignins();
            } catch (error) {
                toastr.warning(String(error), t`更新失败`, { timeOut: 5000 });
            }
        });
        row.append(updateButton);

        const deleteButton = $('<div class="menu_button"></div>').text(t`删除`);
        deleteButton.on('click', async () => {
            try {
                const response = await fetch(`${API}/delete`, {
                    method: 'POST',
                    headers: getRequestHeaders(),
                    body: JSON.stringify({ name: item.name }),
                });
                if (!response.ok) {
                    const text = await response.text();
                    toastr.warning(text || String(response.status), t`删除失败`, { timeOut: 5000 });
                    return;
                }
                toastr.success(t`已删除：${item.name}`);
                await refreshPlignins();
            } catch (error) {
                toastr.warning(String(error), t`删除失败`, { timeOut: 5000 });
            }
        });
        row.append(deleteButton);

        container.append(row);
    }
}

async function refreshPlignins() {
    const state = await fetchPlignins();
    renderPlignins(state);
    return state;
}

export async function initServerPlignins() {
    const installButton = $('#server_plignin_install');
    if (!installButton.length) {
        return;
    }

    installButton.on('click', async () => {
        const urlInput = $('#server_plignin_url');
        const url = String(urlInput.val() || '').trim();
        if (!url) {
            toastr.warning(t`请输入后端插件的 Git 仓库 URL。`, t`未输入 URL`, { timeOut: 3000 });
            return;
        }
        toastr.info(t`正在安装后端插件…`);
        try {
            const response = await fetch(`${API}/install`, {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({ url }),
            });
            if (!response.ok) {
                const text = await response.text();
                toastr.warning(text || String(response.status), t`安装失败`, { timeOut: 6000 });
                return;
            }
            const result = await response.json();
            toastr.success(t`已安装后端插件：${result.display_name || result.name}`);
            urlInput.val('');
            await refreshPlignins();
        } catch (error) {
            toastr.warning(String(error), t`安装失败`, { timeOut: 6000 });
        }
    });

    const refreshButton = $('#server_plignin_refresh');
    if (refreshButton.length) {
        refreshButton.on('click', () => refreshPlignins());
    }

    await refreshPlignins();
}
