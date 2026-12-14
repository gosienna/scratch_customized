/**
 * @jest-environment node
 */
/* eslint-env jest */
import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';

const mockRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-gui-repos-'));
/** Repositories on "another computer", outside this browser's. */
const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scratch-gui-other-'));
const mockSettings = new Map();

jest.mock('@scratch-customized/platform', () => {
    const actual = jest.requireActual('@scratch-customized/platform');
    const nodeFs = jest.requireActual('fs');
    return {
        ...actual,
        getBrowserGitFs: () => nodeFs,
        repoDirFor: id => `${mockRoot}/${id}`,
        listBrowserRepos: () => actual.listProjectRepos(nodeFs, mockRoot),
        deleteBrowserRepo: id => nodeFs.promises.rm(`${mockRoot}/${id}`, {recursive: true}),
        getSetting: key => Promise.resolve(mockSettings.get(key)),
        setSetting: (key, value) => Promise.resolve(mockSettings.set(key, value)),
        legacyBrowserProjects: () => ({list: () => Promise.resolve([])})
    };
});

/** A folder- or Drive-like store in memory: files by ID, each with its bytes and token. */
const mockStore = kind => {
    const files = new Map();
    return {
        kind,
        files,
        save: jest.fn((name, data, {id, token} = {}) => {
            const fileId = id ?? `${kind}${files.size + 1}`;
            files.set(fileId, {name, data: data.slice(), token});
            return Promise.resolve({id: fileId, name, format: 'bundle', modified: Date.now()});
        }),
        load: jest.fn(id => Promise.resolve(files.get(id).data.slice().buffer)),
        token: jest.fn(id => Promise.resolve(files.get(id)?.token)),
        thumbnail: () => Promise.resolve(null)
    };
};
const mockStores = {drive: mockStore('drive'), folder: mockStore('folder')};
const mockFiles = mockStores.drive.files;
jest.mock('../../../src/lib/customized/project-stores', () => ({getProjectStores: () => mockStores}));
jest.mock('../../../src/lib/customized/project-thumbnail', () => ({
    captureThumbnail: () => Promise.resolve(new Blob(['png']))
}));
jest.mock('../../../src/lib/customized/reload-project', () => ({reloadProject: jest.fn()}));

import {
    autosaveProject,
    finishOpenStoredProject,
    listBrowserProjects,
    mergeFromBackup,
    openStoredProject,
    saveProject
} from '../../../src/lib/customized/project-repo';
import {
    cloneBundle,
    commitProject,
    createBundle,
    listVersions,
    NeedsReconnectError,
    openProjectRepo,
    setBackup
} from '@scratch-customized/platform';
import git from 'isomorphic-git';

const stage = say => {
    const block = (opcode, extra) => ({
        opcode,
        next: null,
        parent: null,
        inputs: {},
        fields: {},
        shadow: false,
        topLevel: false,
        ...extra
    });
    return {
        isStage: true,
        name: 'Stage',
        variables: {},
        lists: {},
        broadcasts: {},
        blocks: say ? {
            a: block('event_whenflagclicked', {next: 'b', topLevel: true, x: 0, y: 0}),
            b: block('looks_say', {parent: 'a', inputs: {MESSAGE: [1, [10, say]]}})
        } : {},
        comments: {},
        currentCostume: 0,
        costumes: [],
        sounds: [],
        volume: 100,
        layerOrder: 0
    };
};

/** A sprite that says `say` (or has no scripts). */
const cat = say => ({...stage(say), isStage: false, name: 'Cat', layerOrder: 1});

const sb3Of = async (say, catSays = null) => {
    const zip = new JSZip();
    zip.file('project.json', JSON.stringify({
        targets: [stage(say), cat(catSays)],
        monitors: [],
        extensions: [],
        meta: {semver: '3.0.0', vm: '0.0.0', agent: 'test'}
    }));
    return zip.generateAsync({type: 'arraybuffer'});
};

/** A VM whose project is whatever `say` was last set to. */
const fakeVm = () => {
    const vm = {
        say: null,
        catSays: null,
        loaded: null,
        saveProjectSb3: async () => new Blob([await sb3Of(vm.say, vm.catSays)]),
        loadProject: jest.fn(data => {
            vm.loaded = data;
            return Promise.resolve();
        })
    };
    return vm;
};

afterAll(() => {
    for (const dir of [mockRoot, otherRoot]) fs.rmSync(dir, {recursive: true, force: true});
});
beforeEach(() => {
    for (const dir of [mockRoot, otherRoot]) {
        for (const entry of fs.readdirSync(dir)) fs.rmSync(path.join(dir, entry), {recursive: true});
    }
    for (const store of Object.values(mockStores)) store.files.clear();
    jest.clearAllMocks();
});

test('commits to a new repository, then only when something changed', async () => {
    const vm = fakeVm();
    vm.say = 'hello';
    const first = await saveProject({vm, current: null, name: 'Local', message: 'First'});
    expect(first).toMatchObject({branch: 'main', committed: true, backupErrors: {}});
    expect(first.current).toMatchObject({name: 'Local', backups: {}});

    const again = await saveProject({vm, current: first.current, name: 'Local'});
    expect(again.committed).toBe(false);
    expect(again.current.repoId).toBe(first.current.repoId);
    expect(mockStores.drive.save).not.toHaveBeenCalled();

    const listed = await listBrowserProjects();
    expect(listed.find(r => r.id === first.current.repoId)).toMatchObject({name: 'Local'});
});

test('backs the whole history up as one bundle, and refuses to overwrite changes made elsewhere', async () => {
    const vm = fakeVm();
    vm.say = 'one';
    const saved = await saveProject({vm, current: null, name: 'Game', addBackup: 'drive'});
    expect(saved.current).toMatchObject({backups: {drive: 'drive1'}});
    const uploaded = mockFiles.get('drive1');
    expect(new TextDecoder().decode(uploaded.data.subarray(0, 16))).toBe('# v2 git bundle\n');

    // A second commit replaces the same file; the backup's token matches, so it is not downloaded first.
    vm.say = 'two';
    const second = await saveProject({vm, current: saved.current, name: 'Game'});
    expect(second).toMatchObject({committed: true, backupErrors: {}, current: {backups: {drive: 'drive1'}}});
    expect(mockStores.drive.load).not.toHaveBeenCalled();

    // Another computer opens the backup, commits, and uploads.
    const other = await cloneBundle(fs, path.join(otherRoot, 'elsewhere'), mockFiles.get('drive1').data);
    await commitProject(other, await sb3Of('elsewhere'), 'Elsewhere', {name: 'Other'});
    const otherBundle = await createBundle(other);
    mockFiles.set('drive1', {name: 'Game', data: otherBundle.bytes, token: otherBundle.token});

    // Saving here now finds the backup changed; both sides changed main, so it is not overwritten.
    vm.say = 'three';
    const third = await saveProject({vm, current: second.current, name: 'Game'});
    expect(third.committed).toBe(true);
    expect(third.backupErrors.drive).toMatchObject({name: 'BackupConflictError', kind: 'drive'});
    expect(third.backupErrors.drive.message).toContain('also changed on another computer');
    expect(mockFiles.get('drive1').token).toBe(otherBundle.token);
    const repo = await openProjectRepo(fs, path.join(mockRoot, saved.current.repoId));
    expect((await listVersions(repo)).length).toBe(3);
});

test('opens a bundle as a repository, and imports an old .sb3 as a new one', async () => {
    const vm = fakeVm();
    vm.say = 'shared';
    const saved = await saveProject({vm, current: null, name: 'Shared', addBackup: 'drive'});

    const reader = fakeVm();
    // A new browser has no repository for this file yet: the bundle is cloned.
    fs.rmSync(path.join(mockRoot, saved.current.repoId), {recursive: true});
    const opened = await openStoredProject(reader, 'drive', {id: 'drive1', name: 'Shared', format: 'bundle'});
    expect(opened).toMatchObject({branch: 'main', current: {name: 'Shared', backups: {drive: 'drive1'}}});
    const zip = await JSZip.loadAsync(reader.loaded);
    expect(await zip.file('project.json').async('string')).toContain('shared');

    // Opening it again reuses that repository.
    const reopened = await openStoredProject(reader, 'drive', {id: 'drive1', name: 'Shared', format: 'bundle'});
    expect(reopened.current.repoId).toBe(opened.current.repoId);

    mockFiles.set('old', {name: 'Old', data: new Uint8Array(await sb3Of('old'))});
    reader.saveProjectSb3 = async () => new Blob([await sb3Of('old')]);
    const imported = await openStoredProject(reader, 'drive', {id: 'old', name: 'Old', format: 'sb3'});
    // The next save writes a bundle beside the .sb3 file, which is left as it was.
    expect(imported.current).toMatchObject({name: 'Old', backups: {drive: null}});
    const repo = await openProjectRepo(fs, path.join(mockRoot, imported.current.repoId));
    expect((await listVersions(repo)).map(v => v.message)).toEqual(['Imported Old.sb3']);
});

test('backs up to a folder and Google Drive, each on its own', async () => {
    const vm = fakeVm();
    vm.say = 'one';
    const saved = await saveProject({vm, current: null, name: 'Both', addBackup: 'drive'});
    const both = await saveProject({vm, current: saved.current, name: 'Both', addBackup: 'folder'});
    expect(both.current.backups).toEqual({drive: 'drive1', folder: 'folder1'});

    // The folder lost its permission after a reload; Drive still works.
    mockStores.folder.save.mockRejectedValueOnce(new NeedsReconnectError('folder', 'Permission needed again'));
    vm.say = 'two';
    const third = await saveProject({vm, current: both.current, name: 'Both'});
    expect(Object.keys(third.backupErrors)).toEqual(['folder']);
    expect(third.backupErrors.folder.name).toBe('NeedsReconnectError');
    expect(mockStores.drive.save).toHaveBeenCalledTimes(3);
});

test('auto-saves replace each other until a commit names them', async () => {
    const vm = fakeVm();
    vm.say = 'start';
    const first = await autosaveProject({vm, current: null, name: 'Draft'});
    expect(first).toMatchObject({saved: true, branch: 'main', current: {name: 'Draft', backups: {}}});
    vm.say = 'more';
    await autosaveProject({vm, current: first.current, name: 'Draft'});
    vm.say = 'even more';
    await autosaveProject({vm, current: first.current, name: 'Draft'});
    const repo = await openProjectRepo(fs, path.join(mockRoot, first.current.repoId));
    expect((await listVersions(repo)).map(v => v.message)).toEqual(['Auto-saved']);

    const committed = await saveProject({vm, current: first.current, name: 'Draft', message: 'Named'});
    expect(committed.committed).toBe(true);
    expect((await listVersions(repo)).map(v => v.message)).toEqual(['Named']);
});

/** A project saved and backed up to Drive here, then changed on another computer that uploaded it again. */
const changedElsewhere = async (here, there) => {
    const vm = fakeVm();
    const saved = await saveProject({vm, current: null, name: 'Shared', addBackup: 'drive'});
    const other = await cloneBundle(fs, path.join(otherRoot, 'elsewhere'), mockFiles.get('drive1').data);
    await commitProject(other, await sb3Of(there.say, there.catSays), 'Elsewhere', {name: 'Other'});
    const bundle = await createBundle(other);
    mockFiles.set('drive1', {name: 'Shared', data: bundle.bytes, token: bundle.token});
    vm.say = here.say;
    vm.catSays = here.catSays;
    return {vm, saved};
};

test('a commit that finds the backup changed elsewhere can merge it in', async () => {
    const {vm, saved} = await changedElsewhere({say: 'stage here'}, {catSays: 'cat there'});
    const committed = await saveProject({vm, current: saved.current, name: 'Shared', message: 'Here'});
    expect(committed.backupErrors.drive.name).toBe('BackupConflictError');

    const merged = await mergeFromBackup(vm, committed.current, 'drive');
    expect(merged.backupErrors).toEqual({});
    const repo = await openProjectRepo(fs, path.join(mockRoot, saved.current.repoId));
    const [head] = await listVersions(repo);
    const {commit} = await git.readCommit({...repo, oid: head.oid});
    expect(commit.parent).toHaveLength(2);
    // The merged history was uploaded.
    const uploaded = await cloneBundle(fs, path.join(otherRoot, 'check'), mockFiles.get('drive1').data);
    expect((await listVersions(uploaded))[0].oid).toBe(head.oid);
});

test('opening a file that matches a project here asks, then merges with the choices made', async () => {
    const {vm, saved} = await changedElsewhere({say: 'stage here', catSays: 'cat here'}, {catSays: 'cat there'});
    await saveProject({vm, current: saved.current, name: 'Shared', message: 'Here'});
    const info = {id: 'drive1', name: 'Shared', format: 'bundle'};

    const opened = await openStoredProject(vm, 'drive', info);
    expect(opened.match).toMatchObject({repoId: saved.current.repoId, relation: 'diverged', linked: true});

    const asked = await finishOpenStoredProject(vm, 'drive', info, opened.match, 'merge');
    expect(asked.conflicts.map(c => c.name)).toEqual(['Cat']);
    const done = await finishOpenStoredProject(vm, 'drive', info, opened.match, 'merge', {'sprite:Cat': 'theirs'});
    expect(done.current.repoId).toBe(saved.current.repoId);
    const zip = await JSZip.loadAsync(vm.loaded);
    const json = await zip.file('project.json').async('string');
    expect(json).toContain('stage here');
    expect(json).toContain('cat there');
    expect(json).not.toContain('cat here');
});

test('a file this browser never opened is matched by its history, and can open as a new project', async () => {
    const {vm, saved} = await changedElsewhere({say: 'here'}, {catSays: 'there'});
    // Forget the link, as if the file had been copied to another place.
    const repo = await openProjectRepo(fs, path.join(mockRoot, saved.current.repoId));
    await setBackup(repo, 'drive');
    const info = {id: 'drive1', name: 'Copy', format: 'bundle'};

    // Cancelling removes the clone made to compare histories.
    const cancelled = await openStoredProject(vm, 'drive', info);
    expect(cancelled.match).toMatchObject({repoId: saved.current.repoId, relation: 'ahead', linked: false});
    expect(fs.existsSync(path.join(mockRoot, cancelled.match.newRepoId))).toBe(true);
    expect(await finishOpenStoredProject(vm, 'drive', info, cancelled.match, 'cancel')).toBeNull();
    expect(fs.existsSync(path.join(mockRoot, cancelled.match.newRepoId))).toBe(false);

    const opened = await openStoredProject(vm, 'drive', info);
    const asNew = await finishOpenStoredProject(vm, 'drive', info, opened.match, 'new');
    expect(asNew.current).toMatchObject({name: 'Copy', backups: {drive: 'drive1'}});
    expect(asNew.current.repoId).toBe(opened.match.newRepoId);
    expect((await listBrowserProjects()).map(p => p.id).sort()).toEqual(
        [saved.current.repoId, opened.match.newRepoId].sort()
    );

    // The file is now the new project's backup, which already has everything: it opens without asking.
    const reopened = await openStoredProject(vm, 'drive', info);
    expect(reopened.current.repoId).toBe(asNew.current.repoId);
});
