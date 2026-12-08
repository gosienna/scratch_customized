/* eslint-env jest */
import aiAssistantReducer, {
    aiAssistantInitialState,
    closeAiAssistantUnlockPrompt,
    requestAiAssistantCanEdit,
    setAiAssistantCanEdit,
    setAiAssistantPinHash,
    setAiAssistantVisible
} from '../../../src/reducers/ai-assistant';

describe('aiAssistant reducer', () => {
    let defaultState;

    beforeEach(() => window.localStorage.clear());

    test('starts closed, with editing off', () => {
        expect(aiAssistantReducer(defaultState, {type: 'anything'})).toEqual({
            visible: false,
            canEdit: false,
            pinHash: null,
            unlockPromptVisible: false
        });
    });

    test('turning editing on is remembered for the next visit', () => {
        const on = aiAssistantReducer(defaultState, setAiAssistantCanEdit(true));
        expect(on.canEdit).toBe(true);
        expect(aiAssistantInitialState().canEdit).toBe(true);
        aiAssistantReducer(on, setAiAssistantCanEdit(false));
        expect(aiAssistantInitialState().canEdit).toBe(false);
    });

    test('opening and closing is remembered for the next visit', () => {
        const opened = aiAssistantReducer(defaultState, setAiAssistantVisible(true));
        expect(opened.visible).toBe(true);
        expect(aiAssistantInitialState().visible).toBe(true);
        aiAssistantReducer(opened, setAiAssistantVisible(false));
        expect(aiAssistantInitialState().visible).toBe(false);
    });

    test('asking to turn editing on opens the PIN prompt without turning it on', () => {
        const asked = aiAssistantReducer(defaultState, requestAiAssistantCanEdit());
        expect(asked.unlockPromptVisible).toBe(true);
        expect(asked.canEdit).toBe(false);
        expect(aiAssistantReducer(asked, closeAiAssistantUnlockPrompt())).toMatchObject({
            unlockPromptVisible: false,
            canEdit: false
        });
        expect(aiAssistantReducer(asked, setAiAssistantCanEdit(true))).toMatchObject({
            unlockPromptVisible: false,
            canEdit: true
        });
    });

    test('the PIN hash is remembered for the next visit', () => {
        const state = aiAssistantReducer(defaultState, setAiAssistantPinHash('abc123'));
        expect(state.pinHash).toBe('abc123');
        expect(aiAssistantInitialState().pinHash).toBe('abc123');
    });
});
