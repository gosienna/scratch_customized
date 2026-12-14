// CUSTOM: the questions about saving asked through lib/customized/storage-prompts.js: commit before leaving the
// project, where to back it up (or reconnecting a place whose access was lost), whether to merge a backup that
// matches a project in this browser, and which side to keep for sprites both sides changed.
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {connect} from 'react-redux';
import {pickDriveFolder} from '@scratch-customized/platform';

import Modal from '../modal.jsx';
import log from '../../lib/log';
import {signInToGoogle} from '../../lib/customized/google-account';
import {getProjectStores, GOOGLE_APP_ID, GOOGLE_PICKER_API_KEY} from '../../lib/customized/project-stores';
import {answerPrompt} from '../../lib/customized/storage-prompts';

import styles from './storage-prompts.css';

const messages = defineMessages({
    cancel: {id: 'gui.customized.prompt.cancel', defaultMessage: 'Cancel', description: 'Button'},
    notNow: {id: 'gui.customized.prompt.notNow', defaultMessage: 'Not now', description: 'Button'},
    leaveTitle: {
        id: 'gui.customized.prompt.leaveTitle',
        defaultMessage: 'Commit your changes?',
        description: 'Title of the question shown before another project, branch or version replaces this one'
    },
    leaveIntro: {
        id: 'gui.customized.prompt.leaveIntro',
        defaultMessage: 'Your changes to "{name}" are auto-saved in this browser, but not committed as a version ' +
            'yet. Commit them before you go on?',
        description: 'Explains the commit-before-leaving question'
    },
    messageLabel: {
        id: 'gui.customized.prompt.messageLabel',
        defaultMessage: 'What did you change?',
        description: 'Label of the commit message field'
    },
    commit: {id: 'gui.customized.prompt.commit', defaultMessage: 'Commit', description: 'Button'},
    dontCommit: {
        id: 'gui.customized.prompt.dontCommit',
        defaultMessage: 'Don\'t commit',
        description: 'Button: go on without committing (the changes stay auto-saved)'
    },
    backupTitle: {
        id: 'gui.customized.prompt.backupTitle',
        defaultMessage: 'Back up "{name}"?',
        description: 'Title of the question that asks where to back up a project'
    },
    backupIntro: {
        id: 'gui.customized.prompt.backupIntro',
        defaultMessage: 'This project is only kept in this browser. Clearing site data would delete it. Back up ' +
            'its whole history to a folder on this computer, to Google Drive, or to both:',
        description: 'Explains why to back up a project'
    },
    reconnectTitle: {
        id: 'gui.customized.prompt.reconnectTitle',
        defaultMessage: '"{name}" was not backed up',
        description: 'Title of the question that asks to reconnect a backup place'
    },
    reconnectIntro: {
        id: 'gui.customized.prompt.reconnectIntro',
        defaultMessage: 'Your commit is saved in this browser. To back it up, connect again:',
        description: 'Explains why a backup place must be reconnected'
    },
    folderPlace: {
        id: 'gui.customized.prompt.folderPlace',
        defaultMessage: 'Folder on this computer',
        description: 'Backup place'
    },
    drivePlace: {id: 'gui.customized.prompt.drivePlace', defaultMessage: 'Google Drive', description: 'Backup place'},
    inFolder: {
        id: 'gui.customized.prompt.inFolder',
        defaultMessage: 'In "{folder}"',
        description: 'Which folder (or Drive folder) the backup goes to'
    },
    chooseFolder: {
        id: 'gui.customized.prompt.chooseFolder',
        defaultMessage: 'Choose a folder…',
        description: 'Button'
    },
    allowFolder: {
        id: 'gui.customized.prompt.allowFolder',
        defaultMessage: 'Allow access to "{folder}"',
        description: 'Button to grant access to the remembered folder again'
    },
    signIn: {id: 'gui.customized.prompt.signIn', defaultMessage: 'Sign in with Google', description: 'Button'},
    signInAgain: {
        id: 'gui.customized.prompt.signInAgain',
        defaultMessage: 'Sign in to Google again',
        description: 'Button shown when the Google sign-in ran out'
    },
    linkPrompt: {
        id: 'gui.customized.prompt.linkPrompt',
        defaultMessage: 'Which Google Drive folder? Paste its link, or choose it.',
        description: 'Asks for the Drive folder to back up to'
    },
    folderLink: {
        id: 'gui.customized.prompt.folderLink',
        defaultMessage: 'Folder link',
        description: 'Label of the Drive folder link field'
    },
    useFolder: {id: 'gui.customized.prompt.useFolder', defaultMessage: 'Use this folder', description: 'Button'},
    pickFolder: {
        id: 'gui.customized.prompt.pickFolder',
        defaultMessage: 'Choose from Google Drive…',
        description: 'Button that opens Google Picker'
    },
    pickerTitle: {
        id: 'gui.customized.prompt.pickerTitle',
        defaultMessage: 'Choose a folder for your projects',
        description: 'Title of the Google Drive folder picker'
    },
    unavailable: {
        id: 'gui.customized.prompt.unavailable',
        defaultMessage: 'Not available in this browser or site',
        description: 'A backup place that cannot be used here'
    },
    backUp: {id: 'gui.customized.prompt.backUp', defaultMessage: 'Back up', description: 'Button'},
    tryAgain: {
        id: 'gui.customized.prompt.tryAgain',
        defaultMessage: 'Back up now',
        description: 'Button: retry the backup after reconnecting'
    },
    browserOnly: {
        id: 'gui.customized.prompt.browserOnly',
        defaultMessage: 'Keep it only in this browser',
        description: 'Button: do not ask again where to back up this project'
    },
    matchTitle: {
        id: 'gui.customized.prompt.matchTitle',
        defaultMessage: '"{file}" is a copy of "{project}"',
        description: 'Title when an opened backup file shares history with a project in this browser'
    },
    matchAhead: {
        id: 'gui.customized.prompt.matchAhead',
        defaultMessage: 'The file in {place} has newer versions than "{project}" in this browser.',
        description: 'The file has commits the browser project does not'
    },
    matchDiverged: {
        id: 'gui.customized.prompt.matchDiverged',
        defaultMessage: 'The file in {place} and "{project}" in this browser were both changed since they were ' +
            'last the same.',
        description: 'Both the file and the browser project have commits the other does not'
    },
    matchSame: {
        id: 'gui.customized.prompt.matchSame',
        defaultMessage: '"{project}" in this browser already has every version in the file in {place}.',
        description: 'The browser project already contains the file'
    },
    matchIsCurrent: {
        id: 'gui.customized.prompt.matchIsCurrent',
        defaultMessage: '"{project}" is the project you are working on.',
        description: 'The matching project is the one in the editor'
    },
    mergeInto: {
        id: 'gui.customized.prompt.mergeInto',
        defaultMessage: 'Merge into "{project}"',
        description: 'Button: merge the opened file into the matching project in this browser'
    },
    openSame: {
        id: 'gui.customized.prompt.openSame',
        defaultMessage: 'Open "{project}"',
        description: 'Button: open the matching browser project, which already has everything'
    },
    openAsNew: {
        id: 'gui.customized.prompt.openAsNew',
        defaultMessage: 'Open as a new project',
        description: 'Button: keep the opened file as a separate project in this browser'
    },
    mergeBackupTitle: {
        id: 'gui.customized.prompt.mergeBackupTitle',
        defaultMessage: '"{name}" was changed on another computer',
        description: 'Title when a commit finds the backup changed elsewhere'
    },
    mergeBackupIntro: {
        id: 'gui.customized.prompt.mergeBackupIntro',
        defaultMessage: 'The copy in {place} has versions this browser does not have, so it was not replaced. ' +
            'Merge them into your project now? Sprites changed only on one side are combined; you choose for the ' +
            'ones changed on both.',
        description: 'Explains merging a backup changed on another computer'
    },
    merge: {id: 'gui.customized.prompt.merge', defaultMessage: 'Merge', description: 'Button'},
    resolveTitle: {
        id: 'gui.customized.prompt.resolveTitle',
        defaultMessage: 'Changed on both sides',
        description: 'Title of the merge conflict dialog'
    },
    resolveIntro: {
        id: 'gui.customized.prompt.resolveIntro',
        defaultMessage: 'These were changed both here and in the other copy. Choose which version of each to keep:',
        description: 'Explains merge conflicts'
    },
    stage: {id: 'gui.customized.prompt.stage', defaultMessage: 'Stage', description: 'The Stage, in the conflict list'},
    keepMine: {
        id: 'gui.customized.prompt.keepMine',
        defaultMessage: 'This browser\'s ({change})',
        description: 'Option: keep the version in this browser'
    },
    keepTheirs: {
        id: 'gui.customized.prompt.keepTheirs',
        defaultMessage: 'The other copy\'s ({change})',
        description: 'Option: keep the version from the other copy'
    },
    added: {id: 'gui.customized.prompt.added', defaultMessage: 'added', description: 'What one side did to a sprite'},
    changed: {id: 'gui.customized.prompt.changed', defaultMessage: 'changed', description: 'What one side did'},
    deleted: {id: 'gui.customized.prompt.deleted', defaultMessage: 'deleted', description: 'What one side did'},
    finishMerge: {id: 'gui.customized.prompt.finishMerge', defaultMessage: 'Merge', description: 'Button'}
});

const PLACE_NAMES = {folder: messages.folderPlace, drive: messages.drivePlace};

const Buttons = ({children}) => <div className={styles.buttons}>{children}</div>;
Buttons.propTypes = {children: PropTypes.node};

const CommitBeforeLeave = ({name, onAnswer}) => {
    const intl = useIntl();
    const [message, setMessage] = useState('');
    const handleChange = useCallback(event => setMessage(event.target.value), []);
    const handleSubmit = useCallback(event => {
        event.preventDefault();
        onAnswer({action: 'commit', message});
    }, [message, onAnswer]);
    const handleSkip = useCallback(() => onAnswer({action: 'skip'}), [onAnswer]);
    const handleCancel = useCallback(() => onAnswer({action: 'cancel'}), [onAnswer]);
    return (
        <form
            className={styles.body}
            onSubmit={handleSubmit}
        >
            <p>{intl.formatMessage(messages.leaveIntro, {name})}</p>
            <label className={styles.field}>
                {intl.formatMessage(messages.messageLabel)}
                <input
                    autoFocus
                    value={message}
                    onChange={handleChange}
                />
            </label>
            <Buttons>
                <button
                    type="button"
                    onClick={handleCancel}
                >
                    {intl.formatMessage(messages.cancel)}
                </button>
                <button
                    type="button"
                    onClick={handleSkip}
                >
                    {intl.formatMessage(messages.dontCommit)}
                </button>
                <button
                    className={styles.primary}
                    type="submit"
                >
                    {intl.formatMessage(messages.commit)}
                </button>
            </Buttons>
        </form>
    );
};
CommitBeforeLeave.propTypes = {name: PropTypes.string.isRequired, onAnswer: PropTypes.func.isRequired};

/**
 * What a backup place needs before it can be used: 'ready', 'connect' (choose or allow a folder, or sign in to
 * Google), 'linkDriveFolder', or 'unavailable'; with the folder's name when known.
 * @param {string} kind - 'folder' or 'drive'.
 * @returns {Promise<{state: string, folder: ?string}>} the place's state.
 */
const inspectPlace = async kind => {
    const store = getProjectStores()[kind];
    if (!store || !store.isSupported()) return {state: 'unavailable', folder: null};
    if (kind === 'folder') {
        const folder = await store.folderName() ?? null;
        return {state: await store.isConnected() ? 'ready' : 'connect', folder};
    }
    const folder = (await store.folder())?.name ?? null;
    if (!await store.isConnected()) return {state: 'connect', folder};
    return {state: folder ? 'ready' : 'linkDriveFolder', folder};
};

const BackupPlace = ({kind, place, reconnect, selected, onConnect, onLinkDriveFolder, onToggle}) => {
    const intl = useIntl();
    const [link, setLink] = useState('');
    const handleLinkChange = useCallback(event => setLink(event.target.value), []);
    const handleLinkSubmit = useCallback(event => {
        event.preventDefault();
        onLinkDriveFolder(link);
    }, [link, onLinkDriveFolder]);
    const handlePick = useCallback(() => onLinkDriveFolder(null), [onLinkDriveFolder]);
    const connectLabel = () => {
        if (kind === 'drive') return intl.formatMessage(reconnect ? messages.signInAgain : messages.signIn);
        return place.folder ?
            intl.formatMessage(messages.allowFolder, {folder: place.folder}) :
            intl.formatMessage(messages.chooseFolder);
    };
    return (
        <li className={styles.place}>
            <label className={styles.placeName}>
                {reconnect ? null : (
                    <input
                        type="checkbox"
                        checked={selected}
                        disabled={place.state !== 'ready'}
                        data-kind={kind}
                        onChange={onToggle}
                    />
                )}
                {intl.formatMessage(PLACE_NAMES[kind])}
                {place.state === 'ready' && place.folder ? (
                    <span className={styles.hint}>{intl.formatMessage(messages.inFolder, {folder: place.folder})}</span>
                ) : null}
                {place.state === 'ready' && reconnect ? <span aria-hidden="true">{'✓'}</span> : null}
            </label>
            {place.state === 'unavailable' && (
                <span className={styles.hint}>{intl.formatMessage(messages.unavailable)}</span>
            )}
            {place.state === 'connect' && (
                <button
                    type="button"
                    data-kind={kind}
                    onClick={onConnect}
                >
                    {connectLabel()}
                </button>
            )}
            {place.state === 'linkDriveFolder' && (
                <form
                    className={styles.linkForm}
                    onSubmit={handleLinkSubmit}
                >
                    <span>{intl.formatMessage(messages.linkPrompt)}</span>
                    <input
                        aria-label={intl.formatMessage(messages.folderLink)}
                        placeholder="https://drive.google.com/drive/folders/…"
                        value={link}
                        onChange={handleLinkChange}
                    />
                    <div className={styles.linkButtons}>
                        <button
                            type="submit"
                            disabled={!link.trim()}
                        >
                            {intl.formatMessage(messages.useFolder)}
                        </button>
                        {GOOGLE_PICKER_API_KEY && (
                            <button
                                type="button"
                                onClick={handlePick}
                            >
                                {intl.formatMessage(messages.pickFolder)}
                            </button>
                        )}
                    </div>
                </form>
            )}
        </li>
    );
};
BackupPlace.propTypes = {
    kind: PropTypes.oneOf(['folder', 'drive']).isRequired,
    place: PropTypes.shape({state: PropTypes.string, folder: PropTypes.string}).isRequired,
    reconnect: PropTypes.bool,
    selected: PropTypes.bool,
    onConnect: PropTypes.func.isRequired,
    onLinkDriveFolder: PropTypes.func.isRequired,
    onToggle: PropTypes.func.isRequired
};

const BackupPrompt = ({kinds, mode, onAnswer, onSignInToGoogle}) => {
    const intl = useIntl();
    const reconnect = mode === 'reconnect';
    const shown = kinds ?? ['folder', 'drive'];
    const [places, setPlaces] = useState({});
    const [selected, setSelected] = useState([]);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);

    const refresh = useCallback(async () => {
        const found = {};
        for (const kind of shown) found[kind] = await inspectPlace(kind);
        setPlaces(found);
        return found;
    }, [shown.join()]);

    useEffect(() => {
        refresh().catch(e => setError(e.message));
    }, [refresh]);

    const run = async (kind, action) => {
        setBusy(true);
        setError(null);
        try {
            await action();
            const found = await refresh();
            if (found[kind]?.state === 'ready') setSelected(previous => [...new Set([...previous, kind])]);
        } catch (e) {
            log.warn(`BackupPrompt: connecting ${kind} failed`, e);
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    const handleConnect = useCallback(event => {
        const kind = event.currentTarget.dataset.kind;
        // Called straight from the click: the folder picker and Google's popup need a user gesture.
        run(kind, () => (kind === 'drive' ? onSignInToGoogle() : getProjectStores().folder.connect()));
    }, [onSignInToGoogle]);

    const handleLinkDriveFolder = useCallback(link => run('drive', async () => {
        const drive = getProjectStores().drive;
        if (link) {
            await drive.linkFolder(link);
            return;
        }
        const folder = await pickDriveFolder({
            token: await drive.accessToken(),
            apiKey: GOOGLE_PICKER_API_KEY,
            appId: GOOGLE_APP_ID,
            title: intl.formatMessage(messages.pickerTitle)
        });
        if (folder) await drive.linkFolder(folder.id);
    }), [intl]);

    const handleToggle = useCallback(event => {
        const kind = event.currentTarget.dataset.kind;
        const checked = event.currentTarget.checked;
        setSelected(previous => (checked ? [...new Set([...previous, kind])] : previous.filter(k => k !== kind)));
    }, []);

    const ready = shown.filter(kind => places[kind]?.state === 'ready');
    const chosen = reconnect ? ready : selected.filter(kind => ready.includes(kind));
    const chosenKey = chosen.join();
    const handleBackUp = useCallback(
        () => onAnswer({connected: chosenKey ? chosenKey.split(',') : []}),
        [chosenKey, onAnswer]
    );
    const handleNotNow = useCallback(() => onAnswer({connected: []}), [onAnswer]);
    const handleNever = useCallback(() => onAnswer({connected: [], never: true}), [onAnswer]);

    return (
        <div className={styles.body}>
            <p>{intl.formatMessage(reconnect ? messages.reconnectIntro : messages.backupIntro)}</p>
            <ul className={styles.places}>
                {shown.map(kind => (
                    <BackupPlace
                        key={kind}
                        kind={kind}
                        place={places[kind] ?? {state: 'checking', folder: null}}
                        reconnect={reconnect}
                        selected={selected.includes(kind)}
                        onConnect={handleConnect}
                        onLinkDriveFolder={handleLinkDriveFolder}
                        onToggle={handleToggle}
                    />
                ))}
            </ul>
            {error ? <div className={styles.error}>{error}</div> : null}
            <Buttons>
                {reconnect ? null : (
                    <button
                        type="button"
                        className={styles.linkButton}
                        onClick={handleNever}
                    >
                        {intl.formatMessage(messages.browserOnly)}
                    </button>
                )}
                <button
                    type="button"
                    onClick={handleNotNow}
                >
                    {intl.formatMessage(messages.notNow)}
                </button>
                <button
                    type="button"
                    className={styles.primary}
                    disabled={busy || chosen.length === 0}
                    onClick={handleBackUp}
                >
                    {intl.formatMessage(reconnect ? messages.tryAgain : messages.backUp)}
                </button>
            </Buttons>
        </div>
    );
};
BackupPrompt.propTypes = {
    kinds: PropTypes.arrayOf(PropTypes.string),
    mode: PropTypes.oneOf(['choose', 'reconnect']).isRequired,
    onAnswer: PropTypes.func.isRequired,
    onSignInToGoogle: PropTypes.func.isRequired
};

const OpenMatch = ({fileName, isCurrent, kind, projectName, relation, onAnswer}) => {
    const intl = useIntl();
    const values = {project: projectName, place: intl.formatMessage(PLACE_NAMES[kind])};
    const explanation = {
        ahead: messages.matchAhead,
        diverged: messages.matchDiverged
    }[relation] ?? messages.matchSame;
    const hasNews = relation === 'ahead' || relation === 'diverged';
    const handleMerge = useCallback(() => onAnswer('merge'), [onAnswer]);
    const handleNew = useCallback(() => onAnswer('new'), [onAnswer]);
    const handleCancel = useCallback(() => onAnswer('cancel'), [onAnswer]);
    return (
        <div className={styles.body}>
            <p>{intl.formatMessage(explanation, values)}</p>
            {isCurrent ? <p>{intl.formatMessage(messages.matchIsCurrent, values)}</p> : null}
            <p className={styles.hint}>{fileName}</p>
            <Buttons>
                <button
                    type="button"
                    onClick={handleCancel}
                >
                    {intl.formatMessage(messages.cancel)}
                </button>
                <button
                    type="button"
                    onClick={handleNew}
                >
                    {intl.formatMessage(messages.openAsNew)}
                </button>
                <button
                    type="button"
                    className={styles.primary}
                    onClick={handleMerge}
                >
                    {intl.formatMessage(hasNews ? messages.mergeInto : messages.openSame, values)}
                </button>
            </Buttons>
        </div>
    );
};
OpenMatch.propTypes = {
    fileName: PropTypes.string.isRequired,
    isCurrent: PropTypes.bool,
    kind: PropTypes.oneOf(['folder', 'drive']).isRequired,
    projectName: PropTypes.string.isRequired,
    relation: PropTypes.string.isRequired,
    onAnswer: PropTypes.func.isRequired
};

const MergeBackup = ({kind, onAnswer}) => {
    const intl = useIntl();
    const handleMerge = useCallback(() => onAnswer('merge'), [onAnswer]);
    const handleNotNow = useCallback(() => onAnswer('later'), [onAnswer]);
    return (
        <div className={styles.body}>
            <p>{intl.formatMessage(messages.mergeBackupIntro, {place: intl.formatMessage(PLACE_NAMES[kind])})}</p>
            <Buttons>
                <button
                    type="button"
                    onClick={handleNotNow}
                >
                    {intl.formatMessage(messages.notNow)}
                </button>
                <button
                    type="button"
                    className={styles.primary}
                    onClick={handleMerge}
                >
                    {intl.formatMessage(messages.merge)}
                </button>
            </Buttons>
        </div>
    );
};
MergeBackup.propTypes = {kind: PropTypes.oneOf(['folder', 'drive']).isRequired, onAnswer: PropTypes.func.isRequired};

const Resolve = ({conflicts, onAnswer}) => {
    const intl = useIntl();
    const [choices, setChoices] = useState({});
    const handleChoice = useCallback(event => {
        const {name, value} = event.currentTarget;
        setChoices(previous => ({...previous, [name]: value}));
    }, []);
    const handleCancel = useCallback(() => onAnswer(null), [onAnswer]);
    const handleMerge = useCallback(() => onAnswer(choices), [choices, onAnswer]);
    const complete = conflicts.every(conflict => choices[conflict.key]);
    return (
        <div className={styles.body}>
            <p>{intl.formatMessage(messages.resolveIntro)}</p>
            <ul className={styles.conflicts}>
                {conflicts.map(conflict => (
                    <li key={conflict.key}>
                        <strong>{conflict.isStage ? intl.formatMessage(messages.stage) : conflict.name}</strong>
                        {['ours', 'theirs'].map(side => (
                            <label
                                key={side}
                                className={styles.choice}
                            >
                                <input
                                    type="radio"
                                    name={conflict.key}
                                    value={side}
                                    checked={choices[conflict.key] === side}
                                    onChange={handleChoice}
                                />
                                {intl.formatMessage(side === 'ours' ? messages.keepMine : messages.keepTheirs, {
                                    change: intl.formatMessage(messages[conflict[side]])
                                })}
                            </label>
                        ))}
                    </li>
                ))}
            </ul>
            <Buttons>
                <button
                    type="button"
                    onClick={handleCancel}
                >
                    {intl.formatMessage(messages.cancel)}
                </button>
                <button
                    type="button"
                    className={styles.primary}
                    disabled={!complete}
                    onClick={handleMerge}
                >
                    {intl.formatMessage(messages.finishMerge)}
                </button>
            </Buttons>
        </div>
    );
};
Resolve.propTypes = {
    conflicts: PropTypes.arrayOf(PropTypes.shape({
        key: PropTypes.string,
        name: PropTypes.string,
        isStage: PropTypes.bool,
        ours: PropTypes.string,
        theirs: PropTypes.string
    })).isRequired,
    onAnswer: PropTypes.func.isRequired
};

const PROMPTS = {
    commitBeforeLeave: {Body: CommitBeforeLeave, title: messages.leaveTitle, dismissed: {action: 'cancel'}},
    backup: {Body: BackupPrompt, title: messages.backupTitle, dismissed: {connected: []}},
    openMatch: {Body: OpenMatch, title: messages.matchTitle, dismissed: 'cancel'},
    mergeBackup: {Body: MergeBackup, title: messages.mergeBackupTitle, dismissed: 'later'},
    resolve: {Body: Resolve, title: messages.resolveTitle, dismissed: null}
};

const StoragePrompts = ({prompt, onAnswer, onSignInToGoogle}) => {
    const intl = useIntl();
    const answer = useCallback(value => onAnswer(prompt.id, value), [prompt, onAnswer]);
    const {Body, title, dismissed} = prompt ? PROMPTS[prompt.type] : {};
    const handleClose = useCallback(() => answer(dismissed), [answer, dismissed]);
    if (!prompt) return null;
    const asked = prompt.props;
    const titleMessage = prompt.type === 'backup' && asked.mode === 'reconnect' ? messages.reconnectTitle : title;
    return (
        <Modal
            className={styles.modal}
            contentLabel={intl.formatMessage(titleMessage, {
                name: asked.name,
                file: asked.fileName,
                project: asked.projectName
            })}
            id="storagePrompt"
            onRequestClose={handleClose}
        >
            <Body
                {...asked}
                onAnswer={answer}
                onSignInToGoogle={onSignInToGoogle}
            />
        </Modal>
    );
};

StoragePrompts.propTypes = {
    prompt: PropTypes.shape({id: PropTypes.number, type: PropTypes.string, props: PropTypes.object}),
    onAnswer: PropTypes.func.isRequired,
    onSignInToGoogle: PropTypes.func.isRequired
};

const mapStateToProps = state => ({prompt: state.scratchGui.projectStorage.prompt});

const mapDispatchToProps = dispatch => ({
    onAnswer: (id, answer) => answerPrompt(dispatch, id, answer),
    onSignInToGoogle: () => signInToGoogle(dispatch)
});

export default connect(mapStateToProps, mapDispatchToProps)(StoragePrompts);
