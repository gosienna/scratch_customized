/* eslint-env jest */
import {combineReducers, createStore} from 'redux';

import modals from '../../../src/reducers/modals';
import projectChanged, {setProjectChanged} from '../../../src/reducers/project-changed';
import projectState, {LoadingState} from '../../../src/reducers/project-state';
import projectStorage, {setStoredProject} from '../../../src/reducers/project-storage';
import projectTitle from '../../../src/reducers/project-title';
import {listBrowserProjects, openBrowserProject} from '../../../src/lib/customized/project-repo';
import {startReopenLast} from '../../../src/lib/customized/reopen-last';

jest.mock('../../../src/lib/customized/project-repo', () => ({
    listBrowserProjects: jest.fn(),
    openBrowserProject: jest.fn()
}));

const KEY = 'scratchCustomized.projectStorage.lastProject';
const SAVED = {repoId: 'r1', name: 'Saved', backups: {}};

const makeStore = () => {
    const vm = {};
    const gui = combineReducers({
        modals,
        projectChanged,
        projectState,
        projectStorage,
        projectTitle,
        vm: (state = vm) => state
    });
    return createStore(combineReducers({scratchGui: gui}));
};

/** Make the editor show its first project, as the GUI does once the default (or URL) project has loaded. */
const showProject = (store, loadingState) => {
    store.getState().scratchGui.projectState.loadingState = loadingState;
    store.dispatch({type: 'test/SHOWN'});
};

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    listBrowserProjects.mockResolvedValue([{id: 'r1', name: 'Saved', modified: 1}]);
    openBrowserProject.mockResolvedValue({current: SAVED, branch: 'main', autosaved: true});
});

test('reopens the last project, with its auto-save, instead of the default project', async () => {
    window.localStorage.setItem(KEY, 'r1');
    const store = makeStore();
    const stop = startReopenLast(store);
    showProject(store, LoadingState.SHOWING_WITHOUT_ID);
    await settle();
    const {projectStorage: storage, projectTitle: title} = store.getState().scratchGui;
    expect(openBrowserProject).toHaveBeenCalledWith(store.getState().scratchGui.vm, expect.objectContaining({id: 'r1'}));
    expect(storage.current).toEqual(SAVED);
    expect(storage.autosaved).toBe(true);
    expect(title).toBe('Saved');
    stop();
});

test('does not reopen a deleted project, a project named in the URL, or over new edits', async () => {
    window.localStorage.setItem(KEY, 'gone');
    let store = makeStore();
    let stop = startReopenLast(store);
    showProject(store, LoadingState.SHOWING_WITHOUT_ID);
    await settle();
    stop();

    window.localStorage.setItem(KEY, 'r1');
    store = makeStore();
    stop = startReopenLast(store);
    showProject(store, LoadingState.SHOWING_WITH_ID);
    await settle();
    stop();

    store = makeStore();
    stop = startReopenLast(store);
    store.dispatch(setProjectChanged());
    showProject(store, LoadingState.SHOWING_WITHOUT_ID);
    await settle();
    stop();

    expect(openBrowserProject).not.toHaveBeenCalled();
});

test('remembers the project that is open, and forgets it after File > New', async () => {
    const store = makeStore();
    const stop = startReopenLast(store);
    showProject(store, LoadingState.SHOWING_WITHOUT_ID);
    await settle();
    store.dispatch(setStoredProject({repoId: 'r2', name: 'Other', backups: {}}, 'main'));
    expect(window.localStorage.getItem(KEY)).toBe('r2');
    store.dispatch(setStoredProject(null));
    expect(window.localStorage.getItem(KEY)).toBeNull();
    stop();
});
