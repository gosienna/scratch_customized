// CUSTOM: every project is a Git repository in this browser. Saving commits to it and then, if the project is
// linked to a folder or Google Drive, uploads the whole history there as one Git bundle file. A .sb3 file is made
// only when one is exported (File > Save to your computer, or a version in History).
import {
    bundleToken,
    cloneBundle,
    commitProject,
    createBranch,
    createBundle,
    currentBranch,
    deleteBranch,
    deleteBrowserRepo,
    getBrowserGitFs,
    getRepoSetting,
    getSetting,
    headVersion,
    legacyBrowserProjects,
    listBrowserRepos,
    mergeBranch,
    newProjectId,
    openProjectRepo,
    pullFromBundle,
    pullFromRemote,
    readVersion,
    repoDirFor,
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
const SAVE_BEFORE_MERGE_MESSAGE = 'Saved before merging';

/** Thrown when a backup has commits this browser does not, on a branch both changed. */
class BackupConflictError extends Error {}

const openRepo = repoId => openProjectRepo(getBrowserGitFs(), repoDirFor(repoId));

const thumbnailKey = repoId => `repoThumbnail.${repoId}`;

/**
 * @param {string} repoId - a repository in this browser.
 * @returns {Promise<?Blob>} the picture of the stage saved with its last commit.
 */
const repoThumbnail = repoId => getSetting(thumbnailKey(repoId));

const describeBackup = kind => (kind === 'drive' ? 'Google Drive' : 'the folder');

/**
 * Upload the repository to its backup, unless the backup has changes from elsewhere that cannot be added
 * without a merge. Changes elsewhere that add to other branches are taken in first, so nothing is lost.
 * @param {ProjectRepo} repo - the repository.
 * @param {{kind: string, id: ?string, name: string, thumbnail: ?Blob}} backup - where to upload it.
 * @returns {Promise<ProjectInfo>} the uploaded file.
 */
const backUp = async (repo, {kind, id, name, thumbnail}) => {
    const store = getProjectStores()[kind];
    if (!store) throw new Error(`backUp: there is no ${kind} store in this build`);
    if (id) {
        const [theirs, synced] = await Promise.all([store.token(id), getRepoSetting(repo, 'syncedToken')]);
        if (theirs && theirs !== synced) {
            const {diverged} = await syncFromBundle(repo, new Uint8Array(await store.load(id)));
            if (diverged.length > 0) {
                throw new BackupConflictError(
                    `This project was also changed on another computer (in ${describeBackup(kind)}), on ` +
                    `${diverged.join(', ')}. Your version is saved in this browser; ` +
                    'use Pull to merge the two.'
                );
            }
        }
    }
    const bundle = await createBundle(repo);
    const info = await store.save(name, bundle.bytes, {...(id && {id}), thumbnail, token: bundle.token});
    await setRepoSetting(repo, 'backupKind', kind);
    await setRepoSetting(repo, 'backupId', info.id);
    await setRepoSetting(repo, 'syncedToken', bundle.token);
    return info;
};

/**
 * Back a repository up to where it is linked, if it is.
 * @param {ProjectRepo} repo - the repository.
 * @param {{name: string, backupKind: ?string, backupId: ?string}} target - the project's name and backup.
 * @param {?Blob} thumbnail - the picture of the stage to save with it.
 * @returns {Promise<{backupId: ?string, backupError: ?Error}>} the backup file, and why the upload failed (if it
 * did; the repository is kept either way, and backed up again on the next save).
 */
const backUpIfLinked = async (repo, {name, backupKind, backupId}, thumbnail) => {
    if (!backupKind) return {backupId, backupError: null};
    try {
        const info = await backUp(repo, {kind: backupKind, id: backupId, name, thumbnail});
        return {backupId: info.id, backupError: null};
    } catch (e) {
        return {backupId, backupError: e};
    }
};

/**
 * Commit the editor's project, then back it up.
 * @param {object} options - what to save.
 * @param {VirtualMachine} options.vm - the VM.
 * @param {?object} options.current - the current project's repository (from Redux), or null.
 * @param {string} options.name - the project name.
 * @param {string} [options.message] - the commit message.
 * @param {?string} [options.backupKind] - where to back it up: 'folder', 'drive', or null for nowhere. Defaults
 * to where it is backed up now.
 * @param {boolean} [options.asNew] - start a new repository instead of committing to the current one.
 * @returns {Promise<{current: object, branch: string, committed: boolean, backupError: ?Error}>} the repository
 * now, its branch, whether there was anything to commit, and why the backup failed (if it did).
 */
const saveProject = async ({vm, current, name, message, backupKind = current?.backupKind ?? null, asNew = false}) => {
    const isNew = asNew || !current;
    const repoId = isNew ? newProjectId() : current.repoId;
    const repo = await openRepo(repoId);
    await setRepoSetting(repo, 'name', name);
    const [sb3, thumbnail] = await Promise.all([
        vm.saveProjectSb3().then(blob => blob.arrayBuffer()),
        captureThumbnail(vm).catch(e => {
            log.warn('saveProject: saving without a thumbnail; the stage could not be captured', e);
            return null;
        })
    ]);
    const oid = await commitProject(repo, sb3, message?.trim() || DEFAULT_MESSAGE, AUTHOR);
    if (thumbnail) await setSetting(thumbnailKey(repoId), thumbnail);
    const {backupId, backupError} = await backUpIfLinked(
        repo,
        {name, backupKind, backupId: !isNew && backupKind === current.backupKind ? current.backupId : null},
        thumbnail
    );
    return {
        current: {repoId, name, backupKind, backupId},
        branch: await currentBranch(repo),
        committed: Boolean(oid),
        backupError
    };
};

const loadHead = async (vm, repo) => {
    const head = await headVersion(repo);
    if (!head) throw new Error('This project has no saved versions');
    await vm.loadProject(await readVersion(repo, head));
};

/**
 * Open a repository from this browser.
 * @param {VirtualMachine} vm - the VM to load it into.
 * @param {RepoSummary} summary - the repository, from `listBrowserProjects`.
 * @returns {Promise<{current: object, branch: string}>} the opened repository and its branch.
 */
const openBrowserProject = async (vm, summary) => {
    const repo = await openRepo(summary.id);
    await loadHead(vm, repo);
    return {
        current: {
            repoId: summary.id,
            name: summary.name,
            backupKind: summary.backupKind ?? null,
            backupId: summary.backupId ?? null
        },
        branch: await currentBranch(repo)
    };
};

/**
 * Open a project from a folder or Google Drive. A bundle becomes (or updates) a repository in this browser; an
 * old .sb3 file is imported as the first version of a new repository, backed up beside it on the next save.
 * @param {VirtualMachine} vm - the VM to load it into.
 * @param {string} kind - 'folder' or 'drive'.
 * @param {ProjectInfo} info - the file, from the store's list.
 * @returns {Promise<{current: object, branch: string}>} the opened repository and its branch.
 */
const openStoredProject = async (vm, kind, info) => {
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
        await setRepoSetting(repo, 'backupKind', kind);
        const sb3 = await (await vm.saveProjectSb3()).arrayBuffer();
        await commitProject(repo, sb3, `Imported ${info.name}.sb3`, AUTHOR);
        if (thumbnail) await setSetting(thumbnailKey(repoId), thumbnail);
        return {current: {repoId, name: info.name, backupKind: kind, backupId: null}, branch: 'main'};
    }

    const bytes = new Uint8Array(data);
    const existing = (await listBrowserRepos()).find(r => r.backupKind === kind && r.backupId === info.id);
    let repoId;
    let repo;
    let diverged = [];
    if (existing) {
        repoId = existing.id;
        repo = await openRepo(repoId);
        ({diverged} = await syncFromBundle(repo, bytes, {moveCurrent: true}));
        if (diverged.includes(await currentBranch(repo))) {
            throw new BackupConflictError(
                `"${info.name}" in ${describeBackup(kind)} and the copy in this browser both have changes the ` +
                'other does not. Open the copy from "This browser" and use Pull to merge the two.'
            );
        }
    } else {
        repoId = newProjectId();
        repo = await cloneBundle(getBrowserGitFs(), repoDirFor(repoId), bytes);
    }
    await setRepoSetting(repo, 'name', info.name);
    await setRepoSetting(repo, 'backupKind', kind);
    await setRepoSetting(repo, 'backupId', info.id);
    // Only when every branch here includes the backup can the next save replace it without a check.
    if (diverged.length === 0) await setRepoSetting(repo, 'syncedToken', await bundleToken(bytes));
    if (thumbnail) await setSetting(thumbnailKey(repoId), thumbnail);
    await loadHead(vm, repo);
    return {
        current: {repoId, name: info.name, backupKind: kind, backupId: info.id},
        branch: await currentBranch(repo)
    };
};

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
const listBrowserProjects = async () => {
    await migrateBrowserProjects();
    return (await listBrowserRepos()).filter(summary => summary.modified > 0);
};

/**
 * Delete a repository from this browser. Its backup, if any, is left alone.
 * @param {string} repoId - the repository.
 * @returns {Promise<void>} resolves when it is deleted.
 */
const deleteBrowserProject = async repoId => {
    await deleteBrowserRepo(repoId);
    await setSetting(thumbnailKey(repoId), null);
};

/**
 * Switch the current project to another branch and load that branch's latest version.
 * @param {VirtualMachine} vm - the VM.
 * @param {string} repoId - the repository.
 * @param {string} branch - the branch.
 * @returns {Promise<void>} resolves when the branch's project is loaded.
 */
const switchProjectBranch = async (vm, repoId, branch) => {
    await reloadProject(vm, await switchBranch(await openRepo(repoId), branch));
};

/**
 * Start a branch at the current version and switch to it (the project in the editor stays as it is).
 * @param {string} repoId - the repository.
 * @param {string} branch - the new branch's name.
 * @returns {Promise<void>} resolves when the branch exists and is current.
 */
const createProjectBranch = async (repoId, branch) => {
    await createBranch(await openRepo(repoId), branch);
};

/**
 * Bring changes into the current branch: first commit what the editor has, if asked, then run `merge`. When it
 * changed the branch, load the result into the editor and back the repository up.
 * @param {object} options - the project.
 * @param {VirtualMachine} options.vm - the VM.
 * @param {object} options.current - the project's repository (from Redux).
 * @param {boolean} options.saveFirst - the editor has changes since the last commit.
 * @param {function(ProjectRepo, MergeOptions): Promise<MergeResult>} merge - the merge to run.
 * @param {?object} resolutions - which side to keep for each target both sides changed, by name.
 * @returns {Promise<{status: string, conflicts: ?Array, branch: string, backupError: ?Error}>} what happened:
 * `up-to-date`, `fast-forward`, `merged`, or `conflicts` (nothing was changed but the commit of the editor's
 * changes).
 */
const runMerge = async ({vm, current, saveFirst}, merge, resolutions) => {
    if (saveFirst) await saveProject({vm, current, name: current.name, message: SAVE_BEFORE_MERGE_MESSAGE});
    const repo = await openRepo(current.repoId);
    const result = await merge(repo, {author: AUTHOR, ...(resolutions && {resolutions})});
    const branch = await currentBranch(repo);
    if (result.status !== 'merged' && result.status !== 'fast-forward') {
        return {status: result.status, conflicts: result.conflicts ?? null, branch, backupError: null};
    }
    await reloadProject(vm, result.sb3);
    const {backupError} = await backUpIfLinked(repo, current, await repoThumbnail(current.repoId));
    return {status: result.status, conflicts: null, branch, backupError};
};

/**
 * Merge another branch into the current one (see `runMerge`).
 * @param {object} project - `{vm, current, saveFirst}`, as for `runMerge`.
 * @param {string} branch - the branch to merge in.
 * @param {?object} [resolutions] - which side to keep for each target both sides changed.
 * @returns {Promise<object>} what happened (see `runMerge`).
 */
const mergeProjectBranch = (project, branch, resolutions) =>
    runMerge(project, (repo, options) => mergeBranch(repo, branch, options), resolutions);

/**
 * Take in the changes in the project's folder or Drive backup, merging them with this browser's (see `runMerge`).
 * @param {object} project - `{vm, current, saveFirst}`, as for `runMerge`.
 * @param {?object} [resolutions] - which side to keep for each target both sides changed.
 * @returns {Promise<object>} what happened (see `runMerge`).
 */
const pullProjectFromBackup = (project, resolutions) => {
    const {backupKind, backupId} = project.current;
    const store = getProjectStores()[backupKind];
    if (!store || !backupId) throw new Error(`pullProjectFromBackup: the project has no ${backupKind} backup`);
    return runMerge(project, async (repo, options) =>
        pullFromBundle(repo, new Uint8Array(await store.load(backupId)), options), resolutions);
};

/**
 * Fetch the current branch from a GitHub/GitLab repository and merge it in (see `runMerge`).
 * @param {object} project - `{vm, current, saveFirst}`, as for `runMerge`.
 * @param {RemoteOptions} remote - the repository's URL, token and CORS proxy.
 * @param {?object} [resolutions] - which side to keep for each target both sides changed.
 * @returns {Promise<object>} what happened (see `runMerge`).
 */
const pullProjectFromRemote = (project, remote, resolutions) =>
    runMerge(project, (repo, options) => pullFromRemote(repo, remote, options), resolutions);

/**
 * Delete a branch other than the current one, and back the repository up without it (otherwise opening the
 * backup would bring it back).
 * @param {object} current - the project's repository (from Redux).
 * @param {string} branch - the branch.
 * @returns {Promise<{backupError: ?Error}>} why the backup failed, if it did.
 */
const deleteProjectBranch = async (current, branch) => {
    const repo = await openRepo(current.repoId);
    await deleteBranch(repo, branch);
    const {backupError} = await backUpIfLinked(repo, current, await repoThumbnail(current.repoId));
    return {backupError};
};

/**
 * Stop backing up a repository (after its backup file was removed).
 * @param {string} repoId - the repository.
 * @returns {Promise<void>} resolves when the link is removed.
 */
const unlinkBackup = async repoId => {
    const repo = await openRepo(repoId);
    // An undefined value removes the setting.
    for (const key of ['backupKind', 'backupId', 'syncedToken']) await setRepoSetting(repo, key);
};

export {
    BackupConflictError,
    createProjectBranch,
    deleteBrowserProject,
    deleteProjectBranch,
    listBrowserProjects,
    mergeProjectBranch,
    openBrowserProject,
    openRepo,
    openStoredProject,
    pullProjectFromBackup,
    pullProjectFromRemote,
    repoThumbnail,
    saveProject,
    switchProjectBranch,
    unlinkBackup
};
