// CUSTOM: the menu bar's branch chip and Commit button. The project is auto-saved in this browser as it changes
// (lib/customized/autosave.js, started here); committing names that state as a version and backs the repository up
// to its folder and/or Google Drive file (lib/customized/save-flows.js).
import PropTypes from 'prop-types';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {connect, useStore} from 'react-redux';
import {listBranches} from '@scratch-customized/platform';

import VcsBar from '../../components/customized/vcs-bar.jsx';
import {startAutosave} from '../../lib/customized/autosave';
import {startReopenLast} from '../../lib/customized/reopen-last';
import {
    createProjectBranch,
    openRepo,
    switchProjectBranch
} from '../../lib/customized/project-repo';
import {commitCurrentProject, readyToLeave} from '../../lib/customized/save-flows';
import log from '../../lib/log';
import {
    closeProjectStorage,
    openProjectStorage,
    setStoredProject,
    setVcsStatus
} from '../../reducers/project-storage';
import {setProjectUnchanged} from '../../reducers/project-changed';

const messages = defineMessages({
    failed: {
        id: 'gui.customized.vcs.failed',
        defaultMessage: 'Could not commit: {error}',
        description: 'Status when a commit failed'
    },
    newBranchPrompt: {
        id: 'gui.customized.vcs.newBranchPrompt',
        defaultMessage: 'Name of the new branch (it starts from the latest commit; your next commit goes to it):',
        description: 'Prompt for a new branch name'
    }
});

const VcsBarContainer = ({
    autosaved,
    autosavedAt,
    branch,
    committing,
    current,
    projectChanged,
    status,
    vm,
    onCloseCommit,
    onOpenCommit,
    onOpenHistory,
    onStatus,
    onStored
}) => {
    const intl = useIntl();
    const store = useStore();
    const [menuOpen, setMenuOpen] = useState(false);
    const [branches, setBranches] = useState([]);
    const [commitMessage, setCommitMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const rootRef = useRef(null);

    const canCommit = !current || projectChanged || autosaved;

    useEffect(() => startAutosave(store), [store]);
    useEffect(() => startReopenLast(store), [store]);

    // Success messages fade after a while; errors stay until the next action.
    useEffect(() => {
        if (!status || status.error) return;
        const timeout = setTimeout(() => onStatus(null), 6000);
        return () => clearTimeout(timeout);
    }, [status, onStatus]);

    // Ctrl/Cmd+S commits, as Save does in other editors.
    useEffect(() => {
        const handleKeyDown = event => {
            if (event.key.toLowerCase() !== 's' || !(event.ctrlKey || event.metaKey) || event.altKey) return;
            event.preventDefault();
            if (!busy) onOpenCommit();
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [busy, onOpenCommit]);

    // A click elsewhere closes the branch menu and the commit popover.
    useEffect(() => {
        if (!menuOpen && !committing) return;
        const handleMouseDown = event => {
            if (rootRef.current?.contains(event.target)) return;
            setMenuOpen(false);
            if (committing) onCloseCommit();
        };
        document.addEventListener('mousedown', handleMouseDown);
        return () => document.removeEventListener('mousedown', handleMouseDown);
    }, [menuOpen, committing, onCloseCommit]);

    const run = async action => {
        setBusy(true);
        try {
            await action();
        } catch (e) {
            log.warn('VcsBar: action failed', e);
            onStatus({message: intl.formatMessage(messages.failed, {error: e.message}), error: true});
        } finally {
            setBusy(false);
        }
    };

    const handleBranchClick = useCallback(() => {
        if (menuOpen) {
            setMenuOpen(false);
            return;
        }
        onCloseCommit();
        setMenuOpen(true);
        if (!current) {
            setBranches(['main']);
            return;
        }
        openRepo(current.repoId)
            .then(listBranches)
            .then(setBranches, e => log.warn(`VcsBar: could not list the branches of ${current.repoId}`, e));
    }, [menuOpen, current, onCloseCommit]);

    const handleSwitchBranch = useCallback(event => {
        const name = event.currentTarget.dataset.branch;
        setMenuOpen(false);
        if (!current || name === branch) return;
        run(async () => {
            if (!await readyToLeave(store, intl)) return;
            // Committing may have started the repository, so read it again.
            const now = store.getState().scratchGui.projectStorage.current;
            const endsInAutosave = await switchProjectBranch(vm, now.repoId, name);
            onStored(now, name, true, endsInAutosave);
        });
    }, [current, branch, vm, onStored, store, intl]);

    const handleNewBranchClick = useCallback(() => {
        setMenuOpen(false);
        const question = intl.formatMessage(messages.newBranchPrompt);
        const name = (prompt(question) ?? '').trim(); // eslint-disable-line no-alert
        if (!name || !current) return;
        run(async () => {
            await createProjectBranch(current.repoId, name);
            onStored(current, name, false);
        });
    }, [current, onStored]);

    const handleHistoryClick = useCallback(() => {
        setMenuOpen(false);
        onOpenHistory();
    }, [onOpenHistory]);

    const handleCommitClick = useCallback(() => {
        setMenuOpen(false);
        if (committing) onCloseCommit();
        else onOpenCommit();
    }, [committing, onCloseCommit, onOpenCommit]);

    const handleCommitMessageChange = useCallback(event => setCommitMessage(event.target.value), []);

    const handleCommitSubmit = useCallback(event => {
        event.preventDefault();
        const message = commitMessage;
        onCloseCommit();
        setCommitMessage('');
        run(() => commitCurrentProject(store, intl, message));
    }, [commitMessage, onCloseCommit, store, intl]);

    return (
        <div ref={rootRef}>
            <VcsBar
                autosavedAt={autosaved ? autosavedAt : null}
                branch={branch}
                branches={branches}
                busy={busy}
                canCommit={canCommit}
                commitMessage={commitMessage}
                committing={committing}
                hasChanges={projectChanged || autosaved}
                menuOpen={menuOpen}
                saved={Boolean(current)}
                status={status}
                onBranchClick={handleBranchClick}
                onCancelCommit={onCloseCommit}
                onCommitClick={handleCommitClick}
                onCommitMessageChange={handleCommitMessageChange}
                onCommitSubmit={handleCommitSubmit}
                onHistoryClick={handleHistoryClick}
                onNewBranchClick={handleNewBranchClick}
                onSwitchBranch={handleSwitchBranch}
            />
        </div>
    );
};

VcsBarContainer.propTypes = {
    autosaved: PropTypes.bool,
    autosavedAt: PropTypes.number,
    branch: PropTypes.string,
    committing: PropTypes.bool,
    current: PropTypes.shape({repoId: PropTypes.string, backups: PropTypes.object}),
    projectChanged: PropTypes.bool,
    status: PropTypes.shape({message: PropTypes.string, error: PropTypes.bool}),
    vm: PropTypes.shape({saveProjectSb3: PropTypes.func}).isRequired,
    onCloseCommit: PropTypes.func.isRequired,
    onOpenCommit: PropTypes.func.isRequired,
    onOpenHistory: PropTypes.func.isRequired,
    onStatus: PropTypes.func.isRequired,
    onStored: PropTypes.func.isRequired
};

const mapStateToProps = state => ({
    autosaved: state.scratchGui.projectStorage.autosaved,
    autosavedAt: state.scratchGui.projectStorage.autosavedAt,
    branch: state.scratchGui.projectStorage.branch,
    committing: state.scratchGui.projectStorage.dialog === 'commit',
    current: state.scratchGui.projectStorage.current,
    projectChanged: state.scratchGui.projectChanged,
    status: state.scratchGui.projectStorage.vcsStatus,
    vm: state.scratchGui.vm
});

const mapDispatchToProps = dispatch => ({
    onCloseCommit: () => dispatch(closeProjectStorage()),
    onOpenCommit: () => dispatch(openProjectStorage('commit')),
    onOpenHistory: () => dispatch(openProjectStorage('history')),
    onStatus: status => dispatch(setVcsStatus(status)),
    /**
     * @param {object} current - the project's repository.
     * @param {string} branch - its current branch.
     * @param {boolean} loaded - the editor now matches that branch's latest commit.
     * @param {boolean} [autosaved] - that commit is an auto-save no commit has named yet.
     */
    onStored: (current, branch, loaded, autosaved = false) => {
        dispatch(setStoredProject(current, branch, autosaved));
        if (loaded) dispatch(setProjectUnchanged());
    }
});

export default connect(mapStateToProps, mapDispatchToProps)(VcsBarContainer);
