// CUSTOM: version history (Git) for the current project — save versions, compare, restore or download them,
// branch, merge, pull and push.
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {connect} from 'react-redux';
import {
    currentBranch,
    diffVersions,
    fileNameFor,
    getRemoteUrl,
    isBranchMerged,
    listBranches,
    listVersions,
    pushToRemote,
    readVersion
} from '@scratch-customized/platform';

import Modal from '../modal.jsx';
import downloadBlob from '../../lib/download-blob';
import {reloadProject} from '../../lib/customized/reload-project';
import {
    createProjectBranch,
    deleteProjectBranch,
    mergeProjectBranch,
    openRepo,
    pullProjectFromBackup,
    pullProjectFromRemote,
    saveProject,
    switchProjectBranch
} from '../../lib/customized/project-repo';
import {closeProjectStorage, setStoredProject} from '../../reducers/project-storage';
import {setProjectChanged, setProjectUnchanged} from '../../reducers/project-changed';
import {setProjectTitle} from '../../reducers/project-title';

import styles from './history-modal.css';

const DEFAULT_CORS_PROXY = process.env.GIT_CORS_PROXY || 'https://cors.isomorphic-git.org';

const messages = defineMessages({
    title: {id: 'gui.customized.history.title', defaultMessage: 'Version history', description: 'Title'},
    branch: {id: 'gui.customized.history.branch', defaultMessage: 'Branch', description: 'Label'},
    newBranch: {id: 'gui.customized.history.newBranch', defaultMessage: 'New branch…', description: 'Button'},
    newBranchPrompt: {
        id: 'gui.customized.history.newBranchPrompt',
        defaultMessage: 'Name of the new branch (it starts from the latest saved version):',
        description: 'Prompt'
    },
    message: {id: 'gui.customized.history.message', defaultMessage: 'What did you change?', description: 'Label'},
    save: {id: 'gui.customized.history.save', defaultMessage: 'Save version', description: 'Button'},
    nothingChanged: {
        id: 'gui.customized.history.nothingChanged',
        defaultMessage: 'Nothing changed since the last version.',
        description: 'Status'
    },
    saved: {id: 'gui.customized.history.saved', defaultMessage: 'Version saved.', description: 'Status'},
    none: {id: 'gui.customized.history.none', defaultMessage: 'No versions yet.', description: 'Empty list'},
    changes: {id: 'gui.customized.history.changes', defaultMessage: 'Changes', description: 'Button'},
    restore: {id: 'gui.customized.history.restore', defaultMessage: 'Open this version', description: 'Button'},
    download: {
        id: 'gui.customized.history.download',
        defaultMessage: 'Download .sb3',
        description: 'Button: save this version as a .sb3 file that official Scratch opens'
    },
    notSaved: {
        id: 'gui.customized.history.notSaved',
        defaultMessage: 'This project has no versions yet. Save one to start its history.',
        description: 'Shown in the history dialog before the first commit'
    },
    savedNotBackedUp: {
        id: 'gui.customized.history.savedNotBackedUp',
        defaultMessage: 'Version saved in this browser, but not backed up: {error}',
        description: 'Status when the commit worked and the upload to a folder or Drive did not'
    },
    confirmRestore: {
        id: 'gui.customized.history.confirmRestore',
        defaultMessage: 'Open this version? Changes since the last saved version will be lost.',
        description: 'Confirm'
    },
    confirmSwitch: {
        id: 'gui.customized.history.confirmSwitch',
        defaultMessage: 'Switch branch? Changes since the last saved version will be lost.',
        description: 'Confirm'
    },
    noScriptChanges: {
        id: 'gui.customized.history.noScriptChanges',
        defaultMessage: 'No script changes.',
        description: 'Diff'
    },
    otherChanges: {
        id: 'gui.customized.history.otherChanges',
        defaultMessage: 'Other changes (sprites, variables, costumes order…) too.',
        description: 'Diff'
    },
    assetsAdded: {
        id: 'gui.customized.history.assetsAdded',
        defaultMessage: 'Costumes/sounds added: {list}',
        description: 'Diff'
    },
    assetsRemoved: {
        id: 'gui.customized.history.assetsRemoved',
        defaultMessage: 'Costumes/sounds removed: {list}',
        description: 'Diff'
    },
    otherBranches: {
        id: 'gui.customized.history.otherBranches',
        defaultMessage: 'Other branches',
        description: 'Heading of the list of branches other than the current one'
    },
    mergeInto: {
        id: 'gui.customized.history.mergeInto',
        defaultMessage: 'Merge into {branch}',
        description: 'Button: bring a branch\'s changes into the current branch'
    },
    deleteBranch: {id: 'gui.customized.history.deleteBranch', defaultMessage: 'Delete', description: 'Button'},
    confirmDelete: {
        id: 'gui.customized.history.confirmDelete',
        defaultMessage: 'Delete the branch "{branch}"?',
        description: 'Confirm deleting a branch whose versions are all on the current branch'
    },
    confirmDeleteUnmerged: {
        id: 'gui.customized.history.confirmDeleteUnmerged',
        defaultMessage: 'Delete the branch "{branch}"? It has versions that are not on {current}; they will be lost.',
        description: 'Confirm deleting a branch that was never merged'
    },
    deleted: {id: 'gui.customized.history.deleted', defaultMessage: 'Branch deleted.', description: 'Status'},
    pullBackup: {
        id: 'gui.customized.history.pullBackup',
        defaultMessage: 'Pull from {place}',
        description: 'Button: bring in changes made on another computer to the project\'s backup'
    },
    drive: {id: 'gui.customized.history.drivePlace', defaultMessage: 'Google Drive', description: 'Backup place'},
    folder: {id: 'gui.customized.history.folderPlace', defaultMessage: 'the folder', description: 'Backup place'},
    upToDate: {id: 'gui.customized.history.upToDate', defaultMessage: 'Already up to date.', description: 'Status'},
    fastForward: {
        id: 'gui.customized.history.fastForward',
        defaultMessage: 'Updated to the latest version.',
        description: 'Status after a pull or merge that only added newer versions'
    },
    merged: {
        id: 'gui.customized.history.merged',
        defaultMessage: 'Merged: both sides\' changes are in a new version.',
        description: 'Status after a merge'
    },
    notBackedUp: {
        id: 'gui.customized.history.notBackedUp',
        defaultMessage: 'Not backed up: {error}',
        description: 'Status when the upload to a folder or Drive failed'
    },
    conflictsIntro: {
        id: 'gui.customized.history.conflictsIntro',
        defaultMessage: 'Both sides changed these. Choose which version of each to keep:',
        description: 'Shown above the list of sprites both sides of a merge changed'
    },
    stageTarget: {
        id: 'gui.customized.history.stageTarget',
        defaultMessage: 'Stage (backdrops and their code)',
        description: 'The Stage in the list of things both sides of a merge changed'
    },
    changedOnBoth: {
        id: 'gui.customized.history.changedOnBoth',
        defaultMessage: 'Changed on both sides: {parts}',
        description: 'Under a sprite in the merge conflict list: which of its parts both sides changed'
    },
    partScripts: {
        id: 'gui.customized.history.partScripts',
        defaultMessage: 'scripts and comments',
        description: 'A part of a sprite, in "Changed on both sides: …"'
    },
    partCostumes: {id: 'gui.customized.history.partCostumes', defaultMessage: 'costumes', description: 'Sprite part'},
    partBackdrops: {
        id: 'gui.customized.history.partBackdrops',
        defaultMessage: 'backdrops',
        description: 'Stage part'
    },
    partSounds: {id: 'gui.customized.history.partSounds', defaultMessage: 'sounds', description: 'Sprite part'},
    partVariables: {
        id: 'gui.customized.history.partVariables',
        defaultMessage: 'variables',
        description: 'Sprite part'
    },
    partLists: {id: 'gui.customized.history.partLists', defaultMessage: 'lists', description: 'Sprite part'},
    partBroadcasts: {
        id: 'gui.customized.history.partBroadcasts',
        defaultMessage: 'broadcasts',
        description: 'Sprite part'
    },
    keepMine: {id: 'gui.customized.history.keepMine', defaultMessage: 'Keep mine', description: 'Radio button'},
    keepTheirs: {id: 'gui.customized.history.keepTheirs', defaultMessage: 'Keep theirs', description: 'Radio button'},
    myChanges: {id: 'gui.customized.history.myChanges', defaultMessage: 'My changes', description: 'Diff heading'},
    theirChanges: {
        id: 'gui.customized.history.theirChanges',
        defaultMessage: 'Their changes',
        description: 'Diff heading'
    },
    finishMerge: {id: 'gui.customized.history.finishMerge', defaultMessage: 'Finish merge', description: 'Button'},
    cancel: {id: 'gui.customized.history.cancel', defaultMessage: 'Cancel', description: 'Button'},
    push: {id: 'gui.customized.history.push', defaultMessage: 'GitHub/GitLab', description: 'Section'},
    remoteUrl: {id: 'gui.customized.history.remoteUrl', defaultMessage: 'Repository URL (https)', description: 'Label'},
    token: {
        id: 'gui.customized.history.token',
        defaultMessage: 'Access token (not stored; Pull from a public repository needs none)',
        description: 'Label for a personal access token'
    },
    proxy: {id: 'gui.customized.history.proxy', defaultMessage: 'CORS proxy', description: 'Label'},
    pushButton: {id: 'gui.customized.history.pushButton', defaultMessage: 'Push', description: 'Button'},
    pullButton: {id: 'gui.customized.history.pullButton', defaultMessage: 'Pull', description: 'Button'},
    pushed: {id: 'gui.customized.history.pushed', defaultMessage: 'Pushed.', description: 'Status'}
});

const DiffView = ({diff}) => {
    const intl = useIntl();
    return (
        <div className={styles.diff}>
            {diff.scripts.length === 0 && <p>{intl.formatMessage(messages.noScriptChanges)}</p>}
            {diff.scripts.map(script => (
                <pre key={script.sprite}>
                    {/* Skip the patch header (separator, ---, +++). */}
                    {script.patch.split('\n').slice(3)
                        .map((line, i) => {
                            let className = null;
                            if (line.startsWith('+')) className = styles.added;
                            else if (line.startsWith('-')) className = styles.removed;
                            else if (line.startsWith('@@')) className = styles.hunk;
                            return (
                                <div
                                    key={i}
                                    className={className}
                                >
                                    {line || ' '}
                                </div>
                            );
                        })}
                </pre>
            ))}
            {diff.assetsAdded.length > 0 &&
                <p>{intl.formatMessage(messages.assetsAdded, {list: diff.assetsAdded.join(', ')})}</p>}
            {diff.assetsRemoved.length > 0 &&
                <p>{intl.formatMessage(messages.assetsRemoved, {list: diff.assetsRemoved.join(', ')})}</p>}
            {diff.otherChanges && <p>{intl.formatMessage(messages.otherChanges)}</p>}
        </div>
    );
};

DiffView.propTypes = {
    diff: PropTypes.shape({
        scripts: PropTypes.arrayOf(PropTypes.shape({sprite: PropTypes.string, patch: PropTypes.string})),
        assetsAdded: PropTypes.arrayOf(PropTypes.string),
        assetsRemoved: PropTypes.arrayOf(PropTypes.string),
        otherChanges: PropTypes.bool
    }).isRequired
};

const mergeStatusMessages = {
    'up-to-date': messages.upToDate,
    'fast-forward': messages.fastForward,
    'merged': messages.merged
};

const partMessages = {
    scripts: messages.partScripts,
    costumes: messages.partCostumes,
    sounds: messages.partSounds,
    variables: messages.partVariables,
    lists: messages.partLists,
    broadcasts: messages.partBroadcasts
};

const patchDiff = patch => ({scripts: [{sprite: '', patch}], assetsAdded: [], assetsRemoved: [], otherChanges: false});

const ConflictView = ({conflict, resolution, onChange}) => {
    const intl = useIntl();
    // Scratch always names the Stage "Stage", and no sprite can have that name.
    const label = conflict.target === 'Stage' ? intl.formatMessage(messages.stageTarget) : conflict.target;
    return (
        <fieldset className={styles.conflict}>
            <legend>{label}</legend>
            <p className={styles.hint}>
                {intl.formatMessage(messages.changedOnBoth, {
                    parts: conflict.parts.map(part => intl.formatMessage(
                        part === 'costumes' && conflict.target === 'Stage' ? messages.partBackdrops : partMessages[part]
                    )).join(', ')
                })}
            </p>
            {['ours', 'theirs'].map(side => (
                <label key={side}>
                    <input
                        type="radio"
                        name={conflict.target}
                        value={side}
                        checked={resolution === side}
                        onChange={onChange}
                    />
                    {intl.formatMessage(side === 'ours' ? messages.keepMine : messages.keepTheirs)}
                </label>
            ))}
            <details>
                <summary>{intl.formatMessage(messages.myChanges)}</summary>
                <DiffView diff={patchDiff(conflict.ours)} />
            </details>
            <details>
                <summary>{intl.formatMessage(messages.theirChanges)}</summary>
                <DiffView diff={patchDiff(conflict.theirs)} />
            </details>
        </fieldset>
    );
};

ConflictView.propTypes = {
    conflict: PropTypes.shape({
        target: PropTypes.string,
        parts: PropTypes.arrayOf(PropTypes.string),
        ours: PropTypes.string,
        theirs: PropTypes.string
    }).isRequired,
    resolution: PropTypes.oneOf(['ours', 'theirs']).isRequired,
    onChange: PropTypes.func.isRequired
};

/**
 * A stable event handler that always calls the latest `handler`.
 * @param {Function} handler - the current handler.
 * @returns {Function} a stable function that forwards to it.
 */
const useCallbackRef = handler => {
    const ref = useRef(handler);
    ref.current = handler;
    return useCallback((...args) => ref.current(...args), []);
};

const HistoryModal = ({
    current,
    intent,
    projectTitle,
    projectChanged,
    vm,
    onClose,
    onProjectChanged,
    onStored
}) => {
    const intl = useIntl();
    const [repo, setRepo] = useState(null);
    const [branch, setBranch] = useState('main');
    const [branches, setBranches] = useState([]);
    const [versions, setVersions] = useState([]);
    const [message, setMessage] = useState('');
    const [diff, setDiff] = useState(null);
    const [diffOid, setDiffOid] = useState(null);
    const [remote, setRemote] = useState({url: '', token: '', proxy: DEFAULT_CORS_PROXY});
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState(null);
    const [error, setError] = useState(null);
    // A merge or pull waiting for the user to settle its conflicts: {source, conflicts, resolutions}.
    const [pending, setPending] = useState(null);

    const refresh = useCallback(async activeRepo => {
        setBranch(await currentBranch(activeRepo));
        setBranches(await listBranches(activeRepo));
        setVersions(await listVersions(activeRepo));
    }, []);

    const repoId = current?.repoId;
    useEffect(() => {
        // A project without a repository gets one on its first save.
        if (!repoId) return;
        openRepo(repoId)
            .then(async opened => {
                setRepo(opened);
                await refresh(opened);
                const url = await getRemoteUrl(opened);
                if (url) setRemote(previous => ({...previous, url: previous.url || url}));
            })
            .catch(e => setError(e.message));
    }, [repoId, refresh]);

    const run = async action => {
        setBusy(true);
        setError(null);
        setStatus(null);
        try {
            await action();
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    const handleSave = useCallbackRef(() => run(async () => {
        const result = await saveProject({vm, current, name: projectTitle, message});
        onStored(result.current, result.branch);
        if (result.backupError) {
            setError(intl.formatMessage(messages.savedNotBackedUp, {error: result.backupError.message}));
        } else {
            setStatus(intl.formatMessage(result.committed ? messages.saved : messages.nothingChanged));
        }
        setMessage('');
        // The first save makes the repository, which the effect above then opens.
        if (repo) await refresh(repo);
    }));

    const versionIndex = event => versions.findIndex(version => version.oid === event.currentTarget.dataset.oid);

    const handleChanges = useCallbackRef(event => run(async () => {
        const index = versionIndex(event);
        const version = versions[index];
        if (diffOid === version.oid) {
            setDiff(null);
            setDiffOid(null);
            return;
        }
        // The first version is compared with itself, so it shows no changes.
        const previous = versions[index + 1] ?? version;
        setDiff(await diffVersions(repo, previous.oid, version.oid));
        setDiffOid(version.oid);
    }));

    const handleRestore = useCallbackRef(event => {
        const question = intl.formatMessage(messages.confirmRestore);
        if (projectChanged && !confirm(question)) return; // eslint-disable-line no-alert
        const version = versions[versionIndex(event)];
        run(async () => {
            await reloadProject(vm, await readVersion(repo, version.oid));
            // The editor now differs from the latest version, until it is saved again.
            onProjectChanged();
        });
    });

    const handleDownload = useCallbackRef(event => run(async () => {
        const version = versions[versionIndex(event)];
        const sb3 = await readVersion(repo, version.oid);
        const fileName = fileNameFor(projectTitle).replace(/\.scratch\.bundle$/, '.sb3');
        downloadBlob(fileName, new Blob([sb3], {type: 'application/x.scratch.sb3'}));
    }));

    const handleBranchChange = useCallbackRef(event => {
        const name = event.target.value;
        const question = intl.formatMessage(messages.confirmSwitch);
        if (projectChanged && !confirm(question)) return; // eslint-disable-line no-alert
        run(async () => {
            await switchProjectBranch(vm, repoId, name);
            onStored(current, name, true);
            await refresh(repo);
        });
    });

    const handleNewBranch = useCallbackRef(() => {
        const question = intl.formatMessage(messages.newBranchPrompt);
        const name = (prompt(question) ?? '').trim(); // eslint-disable-line no-alert
        if (!name) return;
        run(async () => {
            await createProjectBranch(repoId, name);
            onStored(current, name);
            await refresh(repo);
        });
    });

    /**
     * Merge a branch, or pull from the backup or the remote repository, and show what happened.
     * @param {{kind: 'branch'|'backup'|'remote', branch: ?string}} source - where the changes come from.
     * @param {?object} resolutions - which side to keep for each target both sides changed.
     * @returns {Promise<void>} resolves when it is done.
     */
    const merge = (source, resolutions = null) => run(async () => {
        const project = {vm, current, saveFirst: projectChanged};
        let result;
        if (source.kind === 'branch') {
            result = await mergeProjectBranch(project, source.branch, resolutions);
        } else if (source.kind === 'backup') {
            result = await pullProjectFromBackup(project, resolutions);
        } else {
            const options = {url: remote.url.trim(), token: remote.token};
            const proxy = remote.proxy.trim();
            result = await pullProjectFromRemote(project, proxy ? {...options, corsProxy: proxy} : options,
                resolutions);
        }
        // Unsaved changes were committed first, so the editor now matches the branch either way.
        onStored(current, result.branch, true);
        await refresh(repo);
        if (result.status === 'conflicts') {
            const choices = Object.fromEntries(result.conflicts.map(c => [c.target, 'ours']));
            setPending({source, conflicts: result.conflicts, resolutions: choices});
            return;
        }
        setPending(null);
        setStatus(intl.formatMessage(mergeStatusMessages[result.status]));
        if (result.backupError) {
            setError(intl.formatMessage(messages.notBackedUp, {error: result.backupError.message}));
        }
    });

    // The branch menu's "Pull from…" opens this dialog to pull, so that conflicts can be settled here.
    const pulledOnOpen = useRef(false);
    useEffect(() => {
        if (intent !== 'pull' || !repo || pulledOnOpen.current) return;
        pulledOnOpen.current = true;
        merge({kind: 'backup'});
    }, [intent, repo]);

    const handleMerge = useCallbackRef(event => merge({kind: 'branch', branch: event.currentTarget.dataset.branch}));
    const handlePullBackup = useCallbackRef(() => merge({kind: 'backup'}));
    const handlePullRemote = useCallbackRef(() => merge({kind: 'remote'}));
    const handleFinishMerge = useCallbackRef(() => merge(pending.source, pending.resolutions));
    const handleCancelMerge = useCallbackRef(() => setPending(null));
    const handleResolutionChange = useCallbackRef(event => {
        const {name, value} = event.target;
        setPending(previous => ({...previous, resolutions: {...previous.resolutions, [name]: value}}));
    });

    const handleDeleteBranch = useCallbackRef(event => {
        const name = event.currentTarget.dataset.branch;
        run(async () => {
            const merged = await isBranchMerged(repo, name);
            const question = intl.formatMessage(merged ? messages.confirmDelete : messages.confirmDeleteUnmerged,
                {branch: name, current: branch});
            if (!confirm(question)) return; // eslint-disable-line no-alert
            const {backupError} = await deleteProjectBranch(current, name);
            await refresh(repo);
            setStatus(intl.formatMessage(messages.deleted));
            if (backupError) setError(intl.formatMessage(messages.notBackedUp, {error: backupError.message}));
        });
    });

    const handlePush = useCallbackRef(() => run(async () => {
        const options = {url: remote.url.trim(), token: remote.token};
        const proxy = remote.proxy.trim();
        await pushToRemote(repo, proxy ? {...options, corsProxy: proxy} : options);
        setStatus(intl.formatMessage(messages.pushed));
    }));

    const handleMessageChange = useCallbackRef(event => setMessage(event.target.value));
    const handleRemoteChange = useCallbackRef(event => {
        const {name, value} = event.target;
        setRemote(previous => ({...previous, [name]: value}));
    });

    return (
        <Modal
            className={styles.modal}
            contentLabel={`${intl.formatMessage(messages.title)}: ${projectTitle}`}
            onRequestClose={onClose}
            id="historyModal"
        >
            <div className={styles.body}>
                <div className={styles.row}>
                    <label>
                        {intl.formatMessage(messages.branch)}{' '}
                        <select
                            disabled={busy || !repo}
                            value={branch}
                            onChange={handleBranchChange}
                        >
                            {(branches.length ? branches : [branch]).map(name => (
                                <option
                                    key={name}
                                    value={name}
                                >
                                    {name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <button
                        disabled={busy || !repo || versions.length === 0}
                        onClick={handleNewBranch}
                    >
                        {intl.formatMessage(messages.newBranch)}
                    </button>
                    {current?.backupKind && current.backupId && (
                        <button
                            disabled={busy || !repo || versions.length === 0}
                            onClick={handlePullBackup}
                        >
                            {intl.formatMessage(messages.pullBackup,
                                {place: intl.formatMessage(messages[current.backupKind])})}
                        </button>
                    )}
                </div>
                {branches.length > 1 && (
                    <div className={styles.branches}>
                        <span className={styles.hint}>{intl.formatMessage(messages.otherBranches)}</span>
                        <ul>
                            {branches.filter(name => name !== branch).map(name => (
                                <li key={name}>
                                    <span className={styles.branchName}>{name}</span>
                                    <button
                                        data-branch={name}
                                        disabled={busy}
                                        onClick={handleMerge}
                                    >
                                        {intl.formatMessage(messages.mergeInto, {branch})}
                                    </button>
                                    <button
                                        data-branch={name}
                                        disabled={busy}
                                        onClick={handleDeleteBranch}
                                    >
                                        {intl.formatMessage(messages.deleteBranch)}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
                {pending && (
                    <div className={styles.resolve}>
                        <p>{intl.formatMessage(messages.conflictsIntro)}</p>
                        {pending.conflicts.map(conflict => (
                            <ConflictView
                                key={conflict.target}
                                conflict={conflict}
                                resolution={pending.resolutions[conflict.target]}
                                onChange={handleResolutionChange}
                            />
                        ))}
                        <div className={styles.row}>
                            <button
                                className={styles.primary}
                                disabled={busy}
                                onClick={handleFinishMerge}
                            >
                                {intl.formatMessage(messages.finishMerge)}
                            </button>
                            <button
                                disabled={busy}
                                onClick={handleCancelMerge}
                            >
                                {intl.formatMessage(messages.cancel)}
                            </button>
                        </div>
                    </div>
                )}
                <div className={styles.row}>
                    <input
                        className={styles.message}
                        placeholder={intl.formatMessage(messages.message)}
                        value={message}
                        onChange={handleMessageChange}
                    />
                    <button
                        className={styles.primary}
                        disabled={busy}
                        onClick={handleSave}
                    >
                        {intl.formatMessage(messages.save)}
                    </button>
                </div>
                {status && <p className={styles.status}>{status}</p>}
                {error && <p className={styles.error}>{error}</p>}
                {versions.length === 0 && (
                    <p className={styles.hint}>{intl.formatMessage(repoId ? messages.none : messages.notSaved)}</p>
                )}
                <ul className={styles.versions}>
                    {versions.map(version => (
                        <li key={version.oid}>
                            <div className={styles.version}>
                                <span className={styles.versionMessage}>{version.message}</span>
                                <span className={styles.hint}>
                                    {new Date(version.time).toLocaleString()} · {version.oid.slice(0, 7)}
                                </span>
                                <button
                                    data-oid={version.oid}
                                    disabled={busy}
                                    onClick={handleChanges}
                                >
                                    {intl.formatMessage(messages.changes)}
                                </button>
                                <button
                                    data-oid={version.oid}
                                    disabled={busy}
                                    onClick={handleRestore}
                                >
                                    {intl.formatMessage(messages.restore)}
                                </button>
                                <button
                                    data-oid={version.oid}
                                    disabled={busy}
                                    onClick={handleDownload}
                                >
                                    {intl.formatMessage(messages.download)}
                                </button>
                            </div>
                            {diffOid === version.oid && diff && <DiffView diff={diff} />}
                        </li>
                    ))}
                </ul>
                <details className={styles.push}>
                    <summary>{intl.formatMessage(messages.push)}</summary>
                    <label>
                        {intl.formatMessage(messages.remoteUrl)}
                        <input
                            name="url"
                            value={remote.url}
                            placeholder="https://github.com/you/your-project.git"
                            onChange={handleRemoteChange}
                        />
                    </label>
                    <label>
                        {intl.formatMessage(messages.token)}
                        <input
                            name="token"
                            type="password"
                            autoComplete="off"
                            value={remote.token}
                            onChange={handleRemoteChange}
                        />
                    </label>
                    <label>
                        {intl.formatMessage(messages.proxy)}
                        <input
                            name="proxy"
                            value={remote.proxy}
                            onChange={handleRemoteChange}
                        />
                    </label>
                    <div className={styles.row}>
                        <button
                            disabled={busy || !repo || !remote.url || versions.length === 0}
                            onClick={handlePullRemote}
                        >
                            {intl.formatMessage(messages.pullButton)}
                        </button>
                        <button
                            disabled={busy || !repo || !remote.url || !remote.token || versions.length === 0}
                            onClick={handlePush}
                        >
                            {intl.formatMessage(messages.pushButton)}
                        </button>
                    </div>
                </details>
            </div>
        </Modal>
    );
};

HistoryModal.propTypes = {
    current: PropTypes.shape({
        repoId: PropTypes.string,
        name: PropTypes.string,
        backupKind: PropTypes.string,
        backupId: PropTypes.string
    }),
    intent: PropTypes.oneOf(['pull']),
    projectTitle: PropTypes.string.isRequired,
    projectChanged: PropTypes.bool,
    vm: PropTypes.shape({saveProjectSb3: PropTypes.func}).isRequired,
    onClose: PropTypes.func.isRequired,
    onProjectChanged: PropTypes.func.isRequired,
    onStored: PropTypes.func.isRequired
};

/* eslint-disable react/prop-types -- props of the connected wrapper, passed straight through. */
const HistoryModalWrapper = ({open, ...props}) => (open ? <HistoryModal {...props} /> : null);
/* eslint-enable react/prop-types */

const mapStateToProps = state => ({
    open: state.scratchGui.projectStorage.dialog === 'history',
    current: state.scratchGui.projectStorage.current,
    intent: state.scratchGui.projectStorage.dialogIntent,
    projectTitle: state.scratchGui.projectTitle || 'Project',
    projectChanged: state.scratchGui.projectChanged,
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onClose: () => dispatch(closeProjectStorage()),
    onProjectChanged: () => dispatch(setProjectChanged()),
    /**
     * @param {object} current - the project's repository.
     * @param {string} branch - its current branch.
     * @param {boolean} [loaded] - the editor now shows that branch's latest version.
     */
    onStored: (current, branch, loaded = false) => {
        dispatch(setStoredProject(current, branch));
        dispatch(setProjectTitle(current.name));
        if (loaded) dispatch(setProjectUnchanged());
    }
});

export default connect(mapStateToProps, mapDispatchToProps)(HistoryModalWrapper);
