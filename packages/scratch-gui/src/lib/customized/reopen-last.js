// CUSTOM: reopen the project last worked on. The browser keeps every project (with its auto-save), so when the
// editor starts with the default project, it opens the repository that was in the editor when the page was left.
import log from '../log';
import {closeLoadingProject, openLoadingProject} from '../../reducers/modals';
import {setProjectUnchanged} from '../../reducers/project-changed';
import {getIsShowingProject, LoadingState} from '../../reducers/project-state';
import {setStoredProject} from '../../reducers/project-storage';
import {setProjectTitle} from '../../reducers/project-title';
import {listBrowserProjects, openBrowserProject} from './project-repo';

const LAST_PROJECT_KEY = 'scratchCustomized.projectStorage.lastProject';

const readLastProject = () => {
    try {
        return window.localStorage.getItem(LAST_PROJECT_KEY);
    } catch (e) {
        log.warn('readLastProject: localStorage is unavailable', e);
        return null;
    }
};

const writeLastProject = repoId => {
    try {
        if (repoId) window.localStorage.setItem(LAST_PROJECT_KEY, repoId);
        else window.localStorage.removeItem(LAST_PROJECT_KEY);
    } catch (e) {
        log.warn('writeLastProject: could not remember the project in localStorage', e);
    }
};

/** Open `repoId` if the editor still shows the untouched default project and the repository still exists. */
const reopen = async (store, repoId) => {
    const summary = (await listBrowserProjects()).find(project => project.id === repoId);
    if (!summary) return;
    const isUntouched = () => {
        const {projectChanged, projectStorage} = store.getState().scratchGui;
        return !projectChanged && !projectStorage.current;
    };
    if (!isUntouched()) return;
    const {vm} = store.getState().scratchGui;
    store.dispatch(openLoadingProject());
    try {
        const opened = await openBrowserProject(vm, summary);
        store.dispatch(setProjectTitle(opened.current.name));
        store.dispatch(setStoredProject(opened.current, opened.branch, opened.autosaved));
        store.dispatch(setProjectUnchanged());
    } finally {
        store.dispatch(closeLoadingProject());
    }
};

/**
 * Reopen the last project once the editor has shown its first project, then keep remembering which project is open.
 * @param {object} store - the GUI's Redux store.
 * @returns {function(): void} stops remembering.
 */
const startReopenLast = store => {
    let remembered = readLastProject();
    let started = false;
    let tracking = false;
    const track = () => {
        if (!tracking) return;
        const repoId = store.getState().scratchGui.projectStorage.current?.repoId ?? null;
        if (repoId === remembered) return;
        remembered = repoId;
        writeLastProject(repoId);
    };
    const unsubscribe = store.subscribe(() => {
        if (started) {
            track();
            return;
        }
        const {loadingState} = store.getState().scratchGui.projectState;
        if (!getIsShowingProject(loadingState)) return;
        started = true;
        // A project named in the URL wins; only the default project is replaced.
        const attempt = loadingState === LoadingState.SHOWING_WITHOUT_ID && remembered ?
            reopen(store, remembered) :
            Promise.resolve();
        attempt
            .catch(e => log.warn(`startReopenLast: could not reopen project ${remembered}`, e))
            .then(() => {
                tracking = true;
                track();
            });
    });
    return unsubscribe;
};

export {startReopenLast};
