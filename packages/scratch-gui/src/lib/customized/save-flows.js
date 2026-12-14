// CUSTOM: the steps around a commit that need the user: reconnecting a folder or Google Drive whose access was
// lost, merging a backup that was changed on another computer, choosing where to back up a project that has no
// backup, and committing before the editor shows another project.
import {defineMessages} from 'react-intl';

import {setProjectUnchanged} from '../../reducers/project-changed';
import {setStoredProject, setVcsStatus} from '../../reducers/project-storage';
import {flushAutosave} from './autosave';
import {
    addBackups,
    backUpProject,
    keepOnlyInBrowser,
    mergeFromBackup,
    saveProject,
    shouldAskForBackup
} from './project-repo';
import {askUser} from './storage-prompts';

const messages = defineMessages({
    committed: {
        id: 'gui.customized.vcs.committed',
        defaultMessage: 'Committed to {branch}',
        description: 'Status after a commit'
    },
    committedBackedUp: {
        id: 'gui.customized.vcs.committedBackedUp',
        defaultMessage: 'Committed to {branch} · backed up to {place}',
        description: 'Status after a commit that was also uploaded to the project\'s backups'
    },
    nothingToCommit: {
        id: 'gui.customized.vcs.nothingToCommit',
        defaultMessage: 'No changes since the last commit',
        description: 'Status after Commit when nothing changed'
    },
    notBackedUp: {
        id: 'gui.customized.vcs.notBackedUp',
        defaultMessage: 'Committed to {branch}, but not backed up: {error}',
        description: 'Status when the commit worked and the upload to a folder or Drive did not'
    },
    drive: {id: 'gui.customized.vcs.drivePlace', defaultMessage: 'Google Drive', description: 'Backup place'},
    folder: {id: 'gui.customized.vcs.folderPlace', defaultMessage: 'the folder', description: 'Backup place'},
    and: {
        id: 'gui.customized.vcs.placeList',
        defaultMessage: '{first} and {second}',
        description: 'Two backup places, e.g. "the folder and Google Drive"'
    }
});

const isError = (error, name) => error?.name === name;

/**
 * Ask the user, again and again while the merge has conflicts, which side to take for each sprite both sides
 * changed.
 * @param {function(object): object} dispatch - the Redux dispatch function.
 * @param {function(object): Promise<object>} attempt - merges with the given choices; returns `{conflicts}` while
 * choices are missing.
 * @returns {Promise<?object>} the merge's result, or null if the user cancelled.
 */
const mergeWithChoices = async (dispatch, attempt) => {
    let choices = {};
    for (;;) {
        const result = await attempt(choices);
        if (!result?.conflicts) return result;
        choices = await askUser(dispatch, 'resolve', {conflicts: result.conflicts});
        if (!choices) return null;
    }
};

/**
 * Deal with backups a commit could not upload: ask to reconnect places whose access was lost, and to merge places
 * changed on another computer.
 * @param {object} store - the Redux store.
 * @param {object} current - the project's repository.
 * @param {object} backupErrors - the error of each place, by kind.
 * @returns {Promise<{current: object, branch: ?string, backupErrors: object}>} the repository, its branch if a
 * merge changed it, and the places still not backed up.
 */
const resolveBackupProblems = async (store, current, backupErrors) => {
    const {dispatch} = store;
    let errors = backupErrors;
    let branch = null;
    const reconnect = Object.keys(errors).filter(kind => isError(errors[kind], 'NeedsReconnectError'));
    if (reconnect.length > 0) {
        const answer = await askUser(dispatch, 'backup', {mode: 'reconnect', kinds: reconnect, name: current.name});
        if (answer?.connected?.length) {
            const retried = await backUpProject(current, answer.connected);
            current = retried.current;
            errors = {...errors};
            for (const kind of answer.connected) delete errors[kind];
            Object.assign(errors, retried.backupErrors);
        }
    }
    for (const kind of Object.keys(errors).filter(k => isError(errors[k], 'BackupConflictError'))) {
        const answer = await askUser(dispatch, 'mergeBackup', {kind, name: current.name});
        if (answer !== 'merge') continue;
        const {vm} = store.getState().scratchGui;
        const project = current;
        const merged = await mergeWithChoices(dispatch, choices => mergeFromBackup(vm, project, kind, choices));
        if (!merged) continue;
        current = merged.current;
        branch = merged.branch;
        errors = merged.backupErrors;
    }
    return {current, branch, backupErrors: errors};
};

/**
 * Ask where to back up a project that has no backup (unless the user chose to keep it only in this browser), and
 * back it up there.
 * @param {object} store - the Redux store.
 * @param {object} current - the project's repository.
 * @returns {Promise<{current: object, backupErrors: object}>} the repository and the places that failed.
 */
const offerBackup = async (store, current) => {
    if (!await shouldAskForBackup(current)) return {current, backupErrors: {}};
    const answer = await askUser(store.dispatch, 'backup', {mode: 'choose', name: current.name});
    if (answer?.never) await keepOnlyInBrowser(current.repoId);
    if (!answer?.connected?.length) return {current, backupErrors: {}};
    return addBackups(current, answer.connected);
};

const describePlaces = (intl, kinds) => {
    const [first, second] = kinds.map(kind => intl.formatMessage(messages[kind]));
    return second ? intl.formatMessage(messages.and, {first, second}) : first;
};

/**
 * Commit the editor's project, back it up, and ask the user what to do about anything the backup needs.
 * @param {object} store - the Redux store.
 * @param {object} intl - react-intl, for the status shown beside the Commit button.
 * @param {string} message - the commit message.
 * @returns {Promise<void>} resolves when done; the status shows how it went.
 */
const commitCurrentProject = async (store, intl, message) => {
    const {dispatch} = store;
    await flushAutosave();
    const {projectStorage, projectTitle, vm} = store.getState().scratchGui;
    const saved = await saveProject({vm, current: projectStorage.current, name: projectTitle || 'Project', message});
    let branch = saved.branch;
    dispatch(setStoredProject(saved.current, branch));
    dispatch(setProjectUnchanged());

    const resolved = await resolveBackupProblems(store, saved.current, saved.backupErrors);
    let {current, backupErrors} = resolved;
    branch = resolved.branch ?? branch;
    if (Object.keys(current.backups).length === 0) {
        const offered = await offerBackup(store, current);
        const again = await resolveBackupProblems(store, offered.current, offered.backupErrors);
        ({current, backupErrors} = again);
        branch = again.branch ?? branch;
    }
    dispatch(setStoredProject(current, branch));
    // A merge reloads the project, which the editor counts as a change.
    dispatch(setProjectUnchanged());

    const failed = Object.values(backupErrors)[0];
    const places = Object.keys(current.backups).filter(kind => !backupErrors[kind]);
    let status;
    if (failed) {
        status = {message: intl.formatMessage(messages.notBackedUp, {branch, error: failed.message}), error: true};
    } else if (!saved.committed) {
        status = {message: intl.formatMessage(messages.nothingToCommit), error: false};
    } else if (places.length > 0) {
        status = {
            message: intl.formatMessage(messages.committedBackedUp, {branch, place: describePlaces(intl, places)}),
            error: false
        };
    } else {
        status = {message: intl.formatMessage(messages.committed, {branch}), error: false};
    }
    dispatch(setVcsStatus(status));
};

/**
 * Before the editor shows another project, branch or version: save the work in progress, and if it has no named
 * version yet, ask whether to commit it first.
 * @param {object} store - the Redux store.
 * @param {object} intl - react-intl.
 * @returns {Promise<boolean>} whether to go on (false: the user chose to stay).
 */
const readyToLeave = async (store, intl) => {
    await flushAutosave();
    const {projectChanged, projectStorage, projectTitle} = store.getState().scratchGui;
    if (!projectStorage.autosaved && !projectChanged) return true;
    const answer = await askUser(store.dispatch, 'commitBeforeLeave', {name: projectTitle || 'Project'});
    if (!answer || answer.action === 'cancel') return false;
    if (answer.action === 'commit') await commitCurrentProject(store, intl, answer.message);
    return true;
};

export {commitCurrentProject, mergeWithChoices, readyToLeave, resolveBackupProblems};
