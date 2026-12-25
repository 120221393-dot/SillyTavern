import path from 'node:path';
import fs from 'node:fs';

import express from 'express';
import sanitize from 'sanitize-filename';
import { CheckRepoActions, simpleGit } from 'simple-git';

import { color, getConfigValue, isValidUrl } from '../util.js';
import { serverDirectory } from '../server-directory.js';
import { createGitClient } from '../git/client.js';
import { getGitRemoteConfig, GitRemoteNotAllowedError, prepareGitRemoteUrl } from '../git/remote-access.js';

/**
 * Server plug-ins (后端插件) manager.
 *
 * Mirrors the “宿主设置 → 扩展管理 → 后端插件” of SillyDroid: list, install from
 * a Git repository, pull updates, delete folders under <server>/plugins.
 * A plug-in folder may be a module file (index.js) or an npm package (package.json);
 * both are valid. package.json is only dependency metadata, not a required contract.
 */

const gitBackend = getConfigValue('git.backend', 'auto');

/** @type {Partial<import('simple-git').SimpleGitOptions>} */
const OPTIONS = Object.freeze({ timeout: { block: 5 * 60 * 1000 } });

function resolvePluginsDirectory() {
    return path.join(serverDirectory, 'plugins');
}

function openRepository(pluginPath) {
    return simpleGit({ baseDir: pluginPath, ...OPTIONS, config: getGitRemoteConfig() });
}

export const router = express.Router();

/**
 * Feature flag guard: don't allow any endpoint when server plug-ins are disabled.
 */
export const pligninsEnabledFeatureGuard = (_, response, next) => {
    const enabled = !!getConfigValue('enableServerPlugins', false, 'boolean');
    if (!enabled) {
        response.sendStatus(404);
        return;
    }
    next();
};

router.use(pligninsEnabledFeatureGuard);

function sendGitError(response, logMessage, error) {
    if (error instanceof GitRemoteNotAllowedError) {
        console.warn(logMessage, error.reason);
        return response.status(403).send(error.message);
    }
    console.error(logMessage, error);
    return response.status(500).send('Internal Server Error.');
}

/**
 * Reads display metadata of a plug-in folder. Both files are optional:纯后端插件可以没有 manifest。
 * @param {string} pluginPath
 * @returns {{display_name: string, version: string, hasPackage: boolean}}
 */
function readPligninMeta(pluginPath) {
    let meta = { display_name: path.basename(pluginPath), version: '', hasPackage: false };
    try {
        const manifestPath = path.join(pluginPath, 'manifest.json');
        if (fs.existsSync(manifestPath)) {
            const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            if (manifest) {
                meta.display_name = manifest.display_name || manifest.name || meta.display_name;
                meta.version = manifest.version || '';
            }
        }
    } catch (_) { /* keep folder name */ }
    try {
        const packagePath = path.join(pluginPath, 'package.json');
        if (fs.existsSync(packagePath)) {
            meta.hasPackage = true;
            const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
            if (!meta.version && pkg?.version) {
                meta.version = pkg.version;
            }
            if (meta.display_name === path.basename(pluginPath) && pkg?.name) {
                meta.display_name = pkg.name;
            }
        }
    } catch (_) { /* keep folder name */ }
    return meta;
}

/**
 * GET /api/plignins/list — list the installed server plug-ins.
 */
router.get('/list', function (request, response) {
    try {
        const pligninsDirectory = resolvePluginsDirectory();
        if (!fs.existsSync(pligninsDirectory)) {
            return response.send([]);
        }
        const folders = fs.readdirSync(pligninsDirectory)
            .filter(file => file !== '.' && file !== '..')
            .filter(file => fs.statSync(path.join(pligninsDirectory, file)).isDirectory());
        const result = folders.map(folder => {
            const pluginPath = path.join(pligninsDirectory, folder);
            const meta = readPligninMeta(pluginPath);
            return {
                name: folder,
                display_name: meta.display_name,
                version: meta.version,
                hasPackage: meta.hasPackage,
                path: pluginPath,
            };
        });
        return response.send(result);
    } catch (error) {
        console.error('Listing server plug-ins failed', error);
        return response.status(500).send('Internal Server Error.');
    }
});

/**
 * POST /api/plignins/install — clone a Git repository into the plugins directory.
 * @param {Object} request expects { url, branch? } in the JSON body.
 */
router.post('/install', async (request, response) => {
    try {
        const { url, branch } = request.body || {};

        if (!isValidUrl(url)) {
            return response.status(400).send('Bad Request: A valid URL is required in the request body.');
        }

        const parsedUrl = new URL(url);
        if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
            return response.status(400).send('Bad Request: Only HTTP and HTTPS protocols are supported for the plug-in URL.');
        }

        const pligninsDirectory = resolvePluginsDirectory();
        if (!fs.existsSync(pligninsDirectory)) {
            fs.mkdirSync(pligninsDirectory);
        }

        const pluginNameSanitized = sanitize(path.basename(parsedUrl.pathname, '.git'));
        if (!pluginNameSanitized) {
            return response.status(400).send('Could not determine the plug-in folder name from the URL.');
        }

        const pluginPath = path.join(pligninsDirectory, pluginNameSanitized);

        if (fs.existsSync(pluginPath)) {
            return response.status(409).send(`Directory already exists at ${pluginPath}`);
        }

        const git = createGitClient({ backend: gitBackend, config: getGitRemoteConfig() });

        const cloneOptions = { depth: 1 };
        if (branch) {
            cloneOptions.branch = branch;
        }
        const cloneUrl = await prepareGitRemoteUrl(parsedUrl.href);
        await git.clone(cloneUrl, pluginPath, cloneOptions);

        try {
            // A plug-in folder must contain at least one loadable entry.
            const hasEntry = ['index.js', 'index.cjs', 'index.mjs', 'package.json']
                .some(f => fs.existsSync(path.join(pluginPath, f)));
            if (!hasEntry) {
                throw new Error('No plugin entry found (index.js / package.json).');
            }
            // Validate JSON if present, so a broken manifest cannot be installed.
            for (const jsonFile of ['manifest.json', 'package.json']) {
                const jsonPath = path.join(pluginPath, jsonFile);
                if (fs.existsSync(jsonPath)) {
                    JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
                }
            }
            const meta = readPligninMeta(pluginPath);
            return response.send({
                name: pluginNameSanitized,
                display_name: meta.display_name,
                version: meta.version,
                path: pluginPath,
            });
        } catch (validationError) {
            await fs.promises.rm(pluginPath, { recursive: true, force: true });
            throw validationError;
        }
    } catch (error) {
        return sendGitError(response, 'Installing server plug-in failed', error);
    }
});

/**
 * POST /api/plignins/update — git pull a plug-in repository.
 * @param {Object} request expects { name } in the JSON body.
 */
router.post('/update', async (request, response) => {
    try {
        const { name } = request.body || {};
        const nameSanitized = sanitize(name);
        if (!nameSanitized) {
            return response.status(400).send('Bad Request: A valid plug-in name is required in the request body.');
        }

        const pluginPath = path.join(resolvePluginsDirectory(), nameSanitized);
        if (!fs.existsSync(pluginPath)) {
            return response.status(404).send(`Directory does not exist at ${pluginPath}`);
        }

        const git = openRepository(pluginPath);
        const isRepo = await git.checkIsRepo(CheckRepoActions.IS_REPO_ROOT);
        if (!isRepo) {
            throw new Error(`Directory is not a Git repository at ${pluginPath}`);
        }
        await git.fetch('origin');
        const currentBranch = await git.branch();
        await git.pull('origin', currentBranch.current);
        const fullCommitHash = await git.revparse(['HEAD']);
        const shortCommitHash = fullCommitHash.slice(0, 7);

        const meta = readPligninMeta(pluginPath);
        return response.send({
            name: nameSanitized,
            shortCommitHash,
            display_name: meta.display_name,
            version: meta.version,
        });
    } catch (error) {
        return sendGitError(response, 'Updating server plug-in failed', error);
    }
});

/**
 * POST /api/plignins/delete — remove a plug-in folder.
 * @param {Object} request expects { name } in the JSON body.
 */
router.post('/delete', async (request, response) => {
    try {
        const { name } = request.body || {};
        const nameSanitized = sanitize(name);
        if (!nameSanitized) {
            return response.status(400).send('Bad Request: A valid plug-in name is required in the request body.');
        }

        const pligninsDirectory = resolvePluginsDirectory();
        const pluginPath = path.join(pligninsDirectory, nameSanitized);
        // Never delete outside the plugins directory.
        if (!path.resolve(pluginPath).startsWith(path.resolve(pligninsDirectory) + path.sep)) {
            return response.status(400).send('Bad Request: Invalid plug-in name.');
        }

        if (!fs.existsSync(pluginPath)) {
            return response.status(404).send(`Directory does not exist at ${pluginPath}`);
        }

        await fs.promises.rm(pluginPath, { recursive: true, force: true });
        return response.send({ name: nameSanitized, deleted: true });
    } catch (error) {
        console.error('Deleting server plug-in failed', error);
        return response.status(500).send('Internal Server Error.');
    }
});
