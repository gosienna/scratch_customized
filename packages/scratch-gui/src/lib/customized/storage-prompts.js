// CUSTOM: questions about saving that code can wait for, e.g. `if (await askUser(dispatch, 'mergeBackup', …))`.
// The question is kept in Redux (projectStorage.prompt) and shown by containers/customized/storage-prompts.jsx,
// which calls `answerPrompt` with the user's answer.
import {hideStoragePrompt, showStoragePrompt} from '../../reducers/project-storage';

/** Questions waiting for an answer, by id. Only the newest one is shown. */
const pending = new Map();
let nextId = 1;

/**
 * Show a question and wait for the answer.
 * @param {function(object): object} dispatch - the Redux dispatch function.
 * @param {'commitBeforeLeave'|'backup'|'openMatch'|'mergeBackup'|'resolve'} type - which question.
 * @param {object} [props] - what the question shows.
 * @returns {Promise<*>} the answer, or null if the question was dismissed or replaced by a newer one.
 */
const askUser = (dispatch, type, props = {}) => new Promise(resolve => {
    for (const [id, resolveOlder] of pending) {
        pending.delete(id);
        resolveOlder(null);
    }
    const id = nextId++;
    pending.set(id, resolve);
    dispatch(showStoragePrompt({id, type, props}));
});

/**
 * Answer the question `id` and hide it.
 * @param {function(object): object} dispatch - the Redux dispatch function.
 * @param {number} id - the question.
 * @param {*} answer - the answer (null for dismissed).
 */
const answerPrompt = (dispatch, id, answer) => {
    const resolve = pending.get(id);
    pending.delete(id);
    dispatch(hideStoragePrompt(id));
    if (resolve) resolve(answer);
};

export {askUser, answerPrompt};
