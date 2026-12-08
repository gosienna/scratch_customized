// CUSTOM: the AI assistant panel: whether it is open, and whether the assistant may change the project (a setting,
// off by default, that needs a 6-digit PIN to turn on). These and the PIN's hash are remembered for future visits.
const VISIBLE_KEY = 'scratchCustomized.aiAssistantVisible';
const CAN_EDIT_KEY = 'scratchCustomized.aiAssistantCanEdit';
const PIN_HASH_KEY = 'scratchCustomized.aiAssistantPinHash';

const SET_VISIBLE = 'scratch-gui/ai-assistant/SET_VISIBLE';
const SET_CAN_EDIT = 'scratch-gui/ai-assistant/SET_CAN_EDIT';
const SET_PIN_HASH = 'scratch-gui/ai-assistant/SET_PIN_HASH';
const SET_UNLOCK_PROMPT_VISIBLE = 'scratch-gui/ai-assistant/SET_UNLOCK_PROMPT_VISIBLE';

const readFlag = key => {
    try {
        return window.localStorage.getItem(key) === 'true';
    } catch (e) {
        return false;
    }
};

const readString = key => {
    try {
        return window.localStorage.getItem(key);
    } catch (e) {
        return null;
    }
};

const storeFlag = (key, value) => {
    try {
        window.localStorage.setItem(key, String(value));
    } catch (e) {
        // Private browsing can refuse storage; the choice still applies for this visit.
    }
};

const aiAssistantInitialState = () => ({
    visible: readFlag(VISIBLE_KEY),
    canEdit: readFlag(CAN_EDIT_KEY),
    pinHash: readString(PIN_HASH_KEY),
    unlockPromptVisible: false
});

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = aiAssistantInitialState();
    switch (action.type) {
    case SET_VISIBLE:
        storeFlag(VISIBLE_KEY, action.visible);
        return {...state, visible: action.visible};
    case SET_CAN_EDIT:
        storeFlag(CAN_EDIT_KEY, action.canEdit);
        return {...state, canEdit: action.canEdit, unlockPromptVisible: false};
    case SET_PIN_HASH:
        storeFlag(PIN_HASH_KEY, action.pinHash);
        return {...state, pinHash: action.pinHash};
    case SET_UNLOCK_PROMPT_VISIBLE:
        return {...state, unlockPromptVisible: action.visible};
    default:
        return state;
    }
};

/**
 * @param {boolean} visible - whether the panel should be open.
 * @returns {object} the action.
 */
const setAiAssistantVisible = visible => ({
    type: SET_VISIBLE,
    visible
});

/**
 * @param {boolean} canEdit - whether the assistant may create sprites and costumes and change code.
 * @returns {object} the action.
 */
const setAiAssistantCanEdit = canEdit => ({
    type: SET_CAN_EDIT,
    canEdit
});

/**
 * @param {string} pinHash - the hash of the PIN that turning editing on will ask for.
 * @returns {object} the action.
 */
const setAiAssistantPinHash = pinHash => ({
    type: SET_PIN_HASH,
    pinHash
});

/**
 * Ask for the PIN (or to choose one) before letting the assistant change the project.
 * @returns {object} the action.
 */
const requestAiAssistantCanEdit = () => ({
    type: SET_UNLOCK_PROMPT_VISIBLE,
    visible: true
});

/**
 * @returns {object} the action that closes the PIN prompt without changing the setting.
 */
const closeAiAssistantUnlockPrompt = () => ({
    type: SET_UNLOCK_PROMPT_VISIBLE,
    visible: false
});

export {
    reducer as default,
    aiAssistantInitialState,
    closeAiAssistantUnlockPrompt,
    requestAiAssistantCanEdit,
    setAiAssistantCanEdit,
    setAiAssistantPinHash,
    setAiAssistantVisible
};
