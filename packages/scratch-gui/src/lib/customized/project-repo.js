// CUSTOM: every project is a Git repository in this browser, which is the one place its history is decided.
// Auto-saves and commits go to that repository. A project can also be backed up to a local folder, a Google Drive
// folder, or both: a commit then uploads the whole history to each as one Git bundle file. A backup changed on
// another computer is merged into the browser's repository (never the other way round). A .sb3 file is made only
// when one is exported (File > Save to your computer, or a version in History).
import {
    autosaveProject as autosaveRepo,
    BACKUP_KINDS,
    bundleToken,
    cloneBundle,
    commitProject,
    createBranch,
    createBundle,
    currentBranch,
    deleteBrowserRepo,
    fetchBundle,
    getBackups,
    getBrowserGitFs,
    getRepoSetting,
    getSetting,
    headVersion,
    isAutosaved,
    legacyBrowserProjects,
    listBrowserRepos,
    mergeIntoCurrent,
    newProjectId,
    openProjectRepo,
    parseBundle,
    readVersion,
    relationOf,
    repoDirFor,
    rootCommit,
    setBackup,
    setBranchAt,
    setRepoSetting,
    setSetting,
    switchBranch,
    syncFromBundle
} from '@scratch-customized/platform';

import log from '../log';
import {reloadProject} from './reload-project';
import {getProjectStores} from './project-stores';
import {captureThumbnail} from './project-thumbnail';

const AUTHOR = {name: 'Scratch Customized user'};
const DEFAULT_MESSAGE = 'Saved version';

/** A backup has commits this browser does not, on the current branch, which this browser also changed. */
class BackupConflictError extends Error {
    /**
     * @param {string} kind - 'folder' or 'drive'.
     * @param {string} message - what happened.
     */
    constructor (kind, message) {
        super(message);
        this.name = 'BackupConflictError';
        this.kind = kind;
    }
}

const describeBackup = kind => (kind === 'drive' ? 'Google Drive' : 'the folder');

/**
 * Run repository changes one at a time (an auto-save must not run in the middle of a commit or a merge).
 * @type {function(function(): Promise): Promise}
 */
const queued = (() => {
    let last = Promise.resolve();
    return action => {
        const run = last.then(action, action);
        last = run.catch(() => {});
        return run;
    };
})();

const openRepo = repoId => openProjectRepo(getBrowserGitFs(), repoDirFor(repoId));

const thumbnailKey = repoId => `repoThumbnail.${repoId}`;

/**
 * @param {string} repoId - a repository in this browser.
 * @returns {Promise<?Blob>} the picture of the stage saved with its last commit.
 */
const repoThumbnail = repoId => getSetting(thumbnailKey(repoId));

/**
 * @param {BackupLinks} links - a repository's backup links.
 * @returns {{folder: (string|null|undefined), drive: (string|null|undefined)}} the bundle file in each place it is
 * backed up to (null until the next commit creates it).
 */
const backupIds = links => {
    const ids = {};
    for (const kind of BACKUP_KINDS) {
        if (links[kind]) ids[kind] = links[kind].id ?? null;
    }
    return ids;
};

/**
 * @param {string} repoId - the repository.
 * @param {ProjectRepo} repo - the opened repository.
 * @returns {Promise<{repoId: string, name: string, backups: object}>} the project as the editor tracks it.
 */
const describeRepo = async (repoId, repo) => ({
    repoId,
    name: await getRepoSetting(repo, 'name') ?? 'Project',
    backups: backupIds(await getBackups(repo))
});

/**
 * Upload the repository to one backup place, unless the backup has changes from elsewhere on the current branch,
 * which must be merged first. Changes elsewhere that add to other branches are taken in first, so nothing is lost.
 * @param {ProjectRepo} repo - the repository.
 * @param {string} kind - 'folder' or 'drive'.
 * @param {BackupLink} link - the backup link.
 * @param {string} name - the project name (names a new file).
 * @param {?Blob} thumbnail - the stage picture to keep beside the file.
 * @returns {Promise<void>} resolves when uploaded.
 */
const backUpTo = async (repo, kind, link, name, thumbnail) => {
    const store = getProjectStores()[kind];
    if (!store) throw new Error(`backUpTo: there is no ${kind} store in this build`);
    if (link.id) {
        const theirs = await store.token(link.id);
        if (theirs && theirs !== link.syncedToken) {
            const {diverged} = await syncFromBundle(repo, new Uint8Array(await store.load(link.id)));
            if (diverged.length > 0) {
                throw new BackupConflictError(kind,
                    `"${name}" in ${describeBackup(kind)} was also changed on another computer ` +
                    `(${diverged.join(', ')}). Your version is saved in this browser.`);
            }
        }
    }
    const bundle = await createBundle(repo);
    const info = await store.save(name, bundle.bytes, {...(link.id && {id: link.id}), thumbnail, token: bundle.token});
    await setBackup(repo, kind, {id: info.id, syncedToken: bundle.token});
    // The latest commit is now shared, so the next auto-save must not replace it.
    await setRepoSetting(repo, 'autosaveOid');
};

/**
 * Upload the repository to every place it is backed up to (or only `kinds`). A failure in one place does not stop
 * the others.
 * @param {ProjectRepo} repo - the repository.
 * @param {string} name - the project name.
 * @param {?Blob} thumbnail - the stage picture.
 * @param {string[]} [kinds] - only these places.
 * @returns {Promise<object>} the error of each place that failed, by kind.
 */
const backUpAll = async (repo, name, thumbnail, kinds = BACKUP_KINDS) => {
    const links = await getBackups(repo);
    const errors = {};
    for (const kind of kinds) {
        if (!links[kind]) continue;
        try {
            await backUpTo(repo, kind, links[kind], name, thumbnail);
        } catch (e) {
            log.warn(`backUpAll: ${kind} backup failed`, e);
            errors[kind] = e;
        }
    }
    return errors;
};

const captureOrNull = vm => captureThumbnail(vm).catch(e => {
    log.warn('project-repo: saving without a thumbnail; the stage could not be captured', e);
    return null;
});

/**
 * Commit the editor's project, then back it up.
 * @param {object} options - what to save.
 * @param {VirtualMachine} options.vm - the VM.
 * @param {?object} options.current - the current project's repository (from Redux), or null.
 * @param {string} options.name - the project name.
 * @param {string} [options.message] - the commit message.
 * @param {boolean} [options.asNew] - start a new repository instead of committing to the current one.
 * @param {?string} [options.addBackup] - also back the project up to this place ('folder' or 'drive') from now on.
 * @returns {Promise<{current: object, branch: string, committed: boolean, backupErrors: object}>} the repository
 * now, its branch, whether there was anything to commit, and the error of each backup place that failed.
 */
const saveProject = ({vm, current, name, message, asNew = false, addBackup = null}) => queued(async () => {
    const repoId = asNew || !current ? newProjectId() : current.repoId;
    const repo = await openRepo(repoId);
    await setRepoSetting(repo, 'name', name);
    const [sb3, thumbnail] = await Promise.all([
        vm.saveProjectSb3().then(blob => blob.arrayBuffer()),
        captureOrNull(vm)
    ]);
    const oid = await commitProject(repo, sb3, message?.trim() || DEFAULT_MESSAGE, AUTHOR);
    if (thumbnail) await setSetting(thumbnailKey(repoId), thumbnail);
    if (addBackup) {
        const links = await getBackups(repo);
        if (!links[addBackup]) await setBackup(repo, addBackup, {});
    }
    const backupErrors = await backUpAll(repo, name, thumbnail);
    return {
        current: await describeRepo(repoId, repo),
        branch: await currentBranch(repo),
        committed: Boolean(oid),
        backupErrors
    };
});

/**
 * Save the editor's project on the current branch without naming a version (see `autosaveProject` in the
 * platform). Only this browser is written to; backups are uploaded by the next commit.
 * @param {object} options - what to save.
 * @param {VirtualMachine} options.vm - the VM.
 * @param {?object} options.current - the current project's repository, or null to start one.
 * @param {string} options.name - the project name (for a new repository).
 * @returns {Promise<{current: object, branch: string, saved: boolean}>} the repository, its branch, and whether
 * anything was saved.
 */
const autosaveProject = ({vm, current, name}) => queued(async () => {
    const repoId = current ? current.repoId : newProjectId();
    const repo = await openRepo(repoId);
    if (!current) await setRepoSetting(repo, 'name', name);
    const sb3 = await (await vm.saveProjectSb3()).arrayBuffer();
    const oid = await autosaveRepo(repo, sb3, AUTHOR);
    if (oid) {
        const thumbnail = await captureOrNull(vm);
        if (thumbnail) await setSetting(thumbnailKey(repoId), thumbnail);
    }
    return {current: await describeRepo(repoId, repo), branch: await currentBranch(repo), saved: Boolean(oid)};
});

/**
 * Upload the current project's history again (after reconnecting a folder or signing in to Google again).
 * @param {object} current - the project's repository.
 * @param {string[]} [kinds] - only these places.
 * @returns {Promise<{current: object, backupErrors: object}>} the repository and the places that still failed.
 */
const backUpProject = (current, kinds) => queued(async () => {
    const repo = await openRepo(current.repoId);
    const backupErrors = await backUpAll(repo, current.name, await repoThumbnail(current.repoId), kinds);
    return {current: await describeRepo(current.repoId, repo), backupErrors};
});

/**
 * Back a project up to more places from now on, and upload it there now.
 * @param {object} current - the project's repository.
 * @param {string[]} kinds - the places to add.
 * @returns {Promise<{current: object, backupErrors: object}>} the repository and the places that failed.
 */
const addBackups = (current, kinds) => queued(async () => {
    const repo = await openRepo(current.repoId);
    const links = await getBackups(repo);
    for (const kind of kinds) {
        if (!links[kind]) await setBackup(repo, kind, {});
    }
    const backupErrors = await backUpAll(repo, current.name, await repoThumbnail(current.repoId), kinds);
    return {current: await describeRepo(current.repoId, repo), backupErrors};
});

/**
 * Stop backing a repository up to one place (the file there is left alone).
 * @param {string} repoId - the repository.
 * @param {string} kind - 'folder' or 'drive'.
 * @returns {Promise<object>} the repository as the editor tracks it.
 */
const unlinkBackup = (repoId, kind) => queued(async () => {
    const repo = await openRepo(repoId);
    await setBackup(repo, kind);
    return describeRepo(repoId, repo);
});

/**
 * @param {object} current - the project's repository.
 * @returns {Promise<boolean>} whether to ask where to back the project up: it has no backup, and the user has not
 * chosen to keep it only in this browser.
 */
const shouldAskForBackup = async current => {
    if (Object.keys(current.backups ?? {}).length > 0) return false;
    return await getRepoSetting(await openRepo(current.repoId), 'backupPrompt') !== 'never';
};

/**
 * Remember that the project stays only in this browser, so the next commits do not ask where to back it up.
 * @param {string} repoId - the repository.
 * @returns {Promise<void>} resolves when remembered.
 */
const keepOnlyInBrowser = async repoId => {
    await setRepoSetting(await openRepo(repoId), 'backupPrompt', 'never');
};

const loadHead = async (vm, repo) => {
    const head = await headVersion(repo);
    if (!head) throw new Error('This project has no saved versions');
    await vm.loadProject(await readVersion(repo, head));
};

/**
 * @param {string} repoId - the repository.
 * @returns {Promise<boolean>} whether its current branch ends in an auto-save no commit has named yet.
 */
const projectIsAutosaved = async repoId => isAutosaved(await openRepo(repoId));

/**
 * Open a repository from this browser.
 * @param {VirtualMachine} vm - the VM to load it into.
 * @param {RepoSummary} summary - the repository, from `listBrowserProjects`.
 * @returns {Promise<{current: object, branch: string, autosaved: boolean}>} the opened repository, its branch, and
 * whether it ends in an auto-save.
 */
const openBrowserProject = (vm, summary) => queued(async () => {
    const repo = await openRepo(summary.id);
    await loadHead(vm, repo);
    return {
        current: await describeRepo(summary.id, repo),
        branch: await currentBranch(repo),
        autosaved: await isAutosaved(repo)
    };
});

/** The commit the bundle has for `branch`, or the one its HEAD points to. */
const bundleTip = (bytes, branch) => {
    const {branches, head} = parseBundle(bytes);
    const tip = branches.get(branch) ?? head ?? branches.values().next().value;
    if (!tip) throw new Error('This Git bundle has no branches');
    return tip;
};

/**
 * Keep each branch the bundle changed in ways this repository cannot take as `<branch>-<kind>`, so nothing is lost.
 * @param {ProjectRepo} repo - the repository (with the bundle's objects fetched).
 * @param {Uint8Array} bytes - the bundle.
 * @param {string} kind - where the bundle came from.
 * @returns {Promise<string[]>} the branches kept as copies.
 */
const takeOtherBranches = async (repo, bytes, kind) => {
    const {diverged} = await syncFromBundle(repo, bytes);
    const current = await currentBranch(repo);
    const {branches} = parseBundle(bytes);
    const copies = [];
    for (const branch of diverged) {
        if (branch === current) continue;
        const copy = `${branch}-${kind}`;
        await setBranchAt(repo, copy, branches.get(branch));
        copies.push(copy);
    }
    return copies;
};

/**
 * Open a project from a folder or Google Drive. The browser stays the single source of truth, so the file always
 * lands in a browser repository: an old .sb3 file becomes the first version of a new one; a bundle whose history a
 * browser repository already has (the one linked to it, or one with the same first commit) either opens that
 * repository directly, when it already has everything, or is returned as `match`, to ask whether to merge into it
 * or open the file as a new project (see `finishOpenStoredProject`).
 * @param {VirtualMachine} vm - the VM to load it into.
 * @param {string} kind - 'folder' or 'drive'.
 * @param {ProjectInfo} info - the file, from the store's list.
 * @returns {Promise<object>} `{current, branch}` once opened, or `{match}`: `{repoId, name, relation, linked,
 * newRepoId, bytes}`, where relation is 'ahead' (the file has newer versions), 'diverged' (both have changes), or
 * 'same'/'behind' (the browser already has them all).
 */
const openStoredProject = (vm, kind, info) => queued(async () => {
    const store = getProjectStores()[kind];
    const data = await store.load(info.id);
    const thumbnail = await store.thumbnail(info.id).catch(e => {
        log.warn(`openStoredProject: no thumbnail for ${kind} file ${info.id}`, e);
        return null;
    });

    if (info.format === 'sb3') {
        await vm.loadProject(data);
        const repoId = newProjectId();
        const repo = await openRepo(repoId);
        await setRepoSetting(repo, 'name', info.name);
        // Backed up beside the .sb3 file (as a new bundle) on the next commit.
        await setBackup(repo, kind, {});
        const sb3 = await (await vm.saveProjectSb3()).arrayBuffer();
        await commitProject(repo, sb3, `Imported ${info.name}.sb3`, AUTHOR);
        if (thumbnail) await setSetting(thumbnailKey(repoId), thumbnail);
        return {current: await describeRepo(repoId, repo), branch: 'main', autosaved: false};
    }

    const bytes = new Uint8Array(data);
    const repos = await listBrowserRepos();
    const linked = repos.find(r => r.backups[kind] === info.id);
    if (linked) {
        const repo = await openRepo(linked.id);
        await fetchBundle(repo, bytes);
        const relation = await relationOf(repo, await headVersion(repo), bundleTip(bytes, await currentBranch(repo)));
        if (relation === 'ahead' || relation === 'diverged') {
            return {match: {repoId: linked.id, name: linked.name, relation, linked: true, newRepoId: null, bytes}};
        }
        if (relation === 'unrelated') {
            // The file now holds another project: it is no longer this repository's backup.
            await setBackup(repo, kind);
        } else {
            await takeOtherBranches(repo, bytes, kind);
            if (thumbnail) await setSetting(thumbnailKey(linked.id), thumbnail);
            await loadHead(vm, repo);
            return {current: await describeRepo(linked.id, repo), branch: await currentBranch(repo), autosaved: false};
        }
    }

    // A file this browser has not opened before: clone it, then look for a repository with the same history.
    const newRepoId = newProjectId();
    const cloned = await cloneBundle(getBrowserGitFs(), repoDirFor(newRepoId), bytes);
    await setRepoSetting(cloned, 'name', info.name);
    await setBackup(cloned, kind, {id: info.id, syncedToken: await bundleToken(bytes)});
    if (thumbnail) await setSetting(thumbnailKey(newRepoId), thumbnail);
    const root = await rootCommit(cloned);
    for (const summary of repos) {
        const repo = await openRepo(summary.id);
        if (await rootCommit(repo) !== root) continue;
        await fetchBundle(repo, bytes);
        const relation = await relationOf(repo, await headVersion(repo), bundleTip(bytes, await currentBranch(repo)));
        return {match: {repoId: summary.id, name: summary.name, relation, linked: false, newRepoId, bytes}};
    }
    await loadHead(vm, cloned);
    return {current: await describeRepo(newRepoId, cloned), branch: await currentBranch(cloned), autosaved: false};
});

/**
 * Merge a backup bundle into a repository's current branch, and link the repository to that file.
 * @returns {Promise<object>} `{conflicts}` while sprites changed on both sides have no choice, else `{merged}`.
 */
const mergeBundle = async ({repo, kind, fileId, bytes, choices}) => {
    await fetchBundle(repo, bytes);
    const theirs = bundleTip(bytes, await currentBranch(repo));
    const relation = await relationOf(repo, await headVersion(repo), theirs);
    if (relation === 'ahead') {
        await syncFromBundle(repo, bytes, {moveCurrent: true});
    } else if (relation === 'diverged') {
        const result = await mergeIntoCurrent(repo, theirs, `Merged changes from ${describeBackup(kind)}`, AUTHOR,
            choices);
        if (!result.oid) return {conflicts: result.conflicts};
    } else if (relation === 'unrelated') {
        throw new Error('mergeBundle: this file does not share any history with the project');
    }
    const copies = await takeOtherBranches(repo, bytes, kind);
    // Every commit of the file is now in this repository, so the next commit can replace the file.
    await setBackup(repo, kind, {id: fileId, syncedToken: await bundleToken(bytes)});
    return {merged: relation === 'diverged', copies};
};

/**
 * Finish opening a file `openStoredProject` found a match for.
 * @param {VirtualMachine} vm - the VM.
 * @param {string} kind - 'folder' or 'drive'.
 * @param {ProjectInfo} info - the file.
 * @param {object} match - from `openStoredProject`.
 * @param {'merge'|'new'|'cancel'} decision - merge into the matching project, open as a new project, or neither.
 * @param {MergeChoices} [choices] - for a merge, which side to take for each sprite both sides changed.
 * @returns {Promise<?object>} null when cancelled, `{conflicts}` when a merge needs choices, else `{current, branch,
 * backupErrors, copies}` once opened (a merge is uploaded to the project's backups right away).
 */
const finishOpenStoredProject = (vm, kind, info, match, decision, choices) => queued(async () => {
    const discardNewRepo = async () => {
        if (match.newRepoId) await deleteBrowserRepo(match.newRepoId);
    };
    if (decision === 'cancel') {
        await discardNewRepo();
        return null;
    }
    if (decision === 'new') {
        let repoId = match.newRepoId;
        if (!repoId) {
            repoId = newProjectId();
            const repo = await cloneBundle(getBrowserGitFs(), repoDirFor(repoId), match.bytes);
            await setRepoSetting(repo, 'name', info.name);
            await setBackup(repo, kind, {id: info.id, syncedToken: await bundleToken(match.bytes)});
            await setSetting(thumbnailKey(repoId), await repoThumbnail(match.repoId));
        }
        // One file is the backup of one repository: the new one.
        if (match.linked) await setBackup(await openRepo(match.repoId), kind);
        const repo = await openRepo(repoId);
        await loadHead(vm, repo);
        return {current: await describeRepo(repoId, repo), branch: await currentBranch(repo), backupErrors: {}};
    }
    const repo = await openRepo(match.repoId);
    const result = await mergeBundle({repo, kind, fileId: info.id, bytes: match.bytes, choices});
    if (result.conflicts) return {conflicts: result.conflicts};
    await discardNewRepo();
    await loadHead(vm, repo);
    const current = await describeRepo(match.repoId, repo);
    const backupErrors = result.merged ?
        await backUpAll(repo, current.name, await repoThumbnail(match.repoId)) :
        {};
    return {current, branch: await currentBranch(repo), backupErrors, copies: result.copies};
});

/**
 * Merge what another computer saved to a backup into the current project (after a commit found the backup
 * changed), reload the editor, and upload the merged history.
 * @param {VirtualMachine} vm - the VM.
 * @param {object} current - the project's repository.
 * @param {string} kind - the backup place.
 * @param {MergeChoices} [choices] - which side to take for each sprite both sides changed.
 * @returns {Promise<object>} `{conflicts}` while choices are missing, else `{current, branch, backupErrors}`.
 */
const mergeFromBackup = (vm, current, kind, choices) => queued(async () => {
    const repo = await openRepo(current.repoId);
    const fileId = (await getBackups(repo))[kind]?.id;
    if (!fileId) throw new Error(`mergeFromBackup: "${current.name}" has no ${kind} backup file`);
    const bytes = new Uint8Array(await getProjectStores()[kind].load(fileId));
    const result = await mergeBundle({repo, kind, fileId, bytes, choices});
    if (result.conflicts) return {conflicts: result.conflicts};
    await reloadProject(vm, await readVersion(repo, await headVersion(repo)));
    const backupErrors = await backUpAll(repo, current.name, await repoThumbnail(current.repoId));
    return {current: await describeRepo(current.repoId, repo), branch: await currentBranch(repo), backupErrors};
});

/**
 * Move projects this browser kept as .sb3 files (before projects were kept in Git) into repositories.
 * @returns {Promise<void>} resolves when every old project has been moved.
 */
const migrateBrowserProjects = async () => {
    const legacy = legacyBrowserProjects();
    for (const project of await legacy.list()) {
        const repoId = newProjectId();
        const repo = await openRepo(repoId);
        await setRepoSetting(repo, 'name', project.name);
        await commitProject(repo, await legacy.load(project.id), 'Moved from this browser\'s old project list', AUTHOR);
        const thumbnail = await legacy.thumbnail(project.id);
        if (thumbnail) await setSetting(thumbnailKey(repoId), thumbnail);
        await legacy.remove(project.id);
    }
};

/**
 * The repositories in this browser that have at least one version, newest first.
 * @returns {Promise<RepoSummary[]>} the repositories.
 */
const listBrowserProjects = () => queued(async () => {
    await migrateBrowserProjects();
    return (await listBrowserRepos()).filter(summary => summary.modified > 0);
});

/**
 * Delete a repository from this browser. Its backups, if any, are left alone.
 * @param {string} repoId - the repository.
 * @returns {Promise<void>} resolves when it is deleted.
 */
const deleteBrowserProject = repoId => queued(async () => {
    await deleteBrowserRepo(repoId);
    await setSetting(thumbnailKey(repoId), null);
});

/**
 * Switch the current project to another branch and load that branch's latest version.
 * @param {VirtualMachine} vm - the VM.
 * @param {string} repoId - the repository.
 * @param {string} branch - the branch.
 * @returns {Promise<boolean>} whether that branch ends in an auto-save.
 */
const switchProjectBranch = (vm, repoId, branch) => queued(async () => {
    const repo = await openRepo(repoId);
    await reloadProject(vm, await switchBranch(repo, branch));
    return isAutosaved(repo);
});

/**
 * Start a branch at the current version and switch to it (the project in the editor stays as it is).
 * @param {string} repoId - the repository.
 * @param {string} branch - the new branch's name.
 * @returns {Promise<void>} resolves when the branch exists and is current.
 */
const createProjectBranch = (repoId, branch) => queued(async () => {
    await createBranch(await openRepo(repoId), branch);
});

export {
    BackupConflictError,
    addBackups,
    autosaveProject,
    backUpProject,
    createProjectBranch,
    deleteBrowserProject,
    finishOpenStoredProject,
    keepOnlyInBrowser,
    listBrowserProjects,
    mergeFromBackup,
    openBrowserProject,
    openRepo,
    openStoredProject,
    projectIsAutosaved,
    repoThumbnail,
    saveProject,
    shouldAskForBackup,
    switchProjectBranch,
    unlinkBackup
};
