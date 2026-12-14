// CUSTOM: auto-save. A few seconds after the project last changed (and when the tab is hidden or closed), the
// project is saved to its repository in this browser as an "Auto-saved" commit on the current branch, which later
// auto-saves replace until a commit names it (see autosaveProject in the platform). Nothing is uploaded.
import log from '../log';
import {setProjectUnchanged} from '../../reducers/project-changed';
import {setAutosaved} from '../../reducers/project-storage';
import {autosaveProject} from './project-repo';

/** How long the project must stay unchanged before it is auto-saved. */
const AUTOSAVE_DELAY = 5000;

let store = null;
let timer = null;
/** Counts project changes, so a change made while an auto-save runs is saved by the next one. */
let changes = 0;
let running = null;

/**
 * Save the project now if it changed since the last save. Resolves when saved (or when there was nothing to save).
 * @returns {Promise<void>} resolves when done; never rejects (a failed auto-save is logged and tried again later).
 */
const flushAutosave = async () => {
    clearTimeout(timer);
    timer = null;
    if (running) await running;
    const reduxStore = store;
    if (!reduxStore) return;
    const {projectChanged, projectStorage, projectTitle, vm} = reduxStore.getState().scratchGui;
    if (!projectChanged) return;
    const changesAtStart = changes;
    running = (async () => {
        try {
            const result = await autosaveProject({
                vm,
                current: projectStorage.current,
                name: projectTitle || 'Project'
            });
            // Another project may have been opened meanwhile; then this save belongs to nothing on screen.
            if (reduxStore.getState().scratchGui.projectStorage.current !== projectStorage.current) return;
            if (result.saved) reduxStore.dispatch(setAutosaved(result.current, result.branch, Date.now()));
            if (changes === changesAtStart) reduxStore.dispatch(setProjectUnchanged());
        } catch (e) {
            log.warn('flushAutosave: auto-save failed; it is tried again after the next change', e);
        } finally {
            running = null;
        }
    })();
    await running;
};

const schedule = () => {
    changes++;
    clearTimeout(timer);
    timer = setTimeout(flushAutosave, AUTOSAVE_DELAY);
};

const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flushAutosave();
};

/**
 * Start auto-saving the editor's project.
 * @param {object} reduxStore - the GUI's Redux store.
 * @returns {function(): void} stops auto-saving.
 */
const startAutosave = reduxStore => {
    store = reduxStore;
    const vm = store.getState().scratchGui.vm;
    vm.on('PROJECT_CHANGED', schedule);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushAutosave);
    return () => {
        vm.removeListener('PROJECT_CHANGED', schedule);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('pagehide', flushAutosave);
        clearTimeout(timer);
        store = null;
    };
};

export {flushAutosave, startAutosave};
