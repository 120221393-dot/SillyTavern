// 心栈 Lite 多密钥池：一个 custom_url 一组，组内多密钥轮询、失效自动切换。
import { SecretManager, SECRET_KEYS } from './endpoints/secrets.js';

const groups = new Map(); // groupKey -> { cursor, modelKeys: Map<modelId, Set<secretId>> }

function groupState(url) {
    const key = String(url || '').replace(/\/+$/, '');
    if (!groups.has(key)) groups.set(key, { cursor: 0, modelKeys: new Map() });
    return groups.get(key);
}

export function listPoolKeys(directories) {
    const all = new SecretManager(directories).listSecrets(SECRET_KEYS.CUSTOM);
    return all.map((s, i) => ({ ...s, index: i + 1 })).filter(s => s.value && !s.xzDisabled);
}

export function disablePoolKey(directories, id) {
    new SecretManager(directories).setSecretDisabled(SECRET_KEYS.CUSTOM, id, true);
}

export function recordModelKeys(url, modelId, secretId) {
    const st = groupState(url);
    if (!st.modelKeys.has(modelId)) st.modelKeys.set(modelId, new Set());
    st.modelKeys.get(modelId).add(secretId);
}

/** 按轮询顺序返回可用密钥（已知模型可用范围时先过滤），并推进游标。 */
export function orderedPoolKeys(directories, url, model) {
    let keys = listPoolKeys(directories);
    const st = groupState(url);
    if (model && st.modelKeys.has(model)) {
        const allowed = st.modelKeys.get(model);
        const filtered = keys.filter(k => allowed.has(k.id));
        if (filtered.length) keys = filtered;
    }
    if (!keys.length) return keys;
    const start = st.cursor % keys.length;
    st.cursor = (st.cursor + 1) % keys.length;
    return [...keys.slice(start), ...keys.slice(0, start)];
}

export function isKeyFailure(status, text = '') {
    if ([401, 403, 429].includes(status)) return true;
    return /insufficient_quota|quota|rate.?limit|invalid.*key|unauthorized/i.test(text);
}

export function groupLabel(url) {
    try { return new URL(url).host; } catch { return '自定义'; }
}
