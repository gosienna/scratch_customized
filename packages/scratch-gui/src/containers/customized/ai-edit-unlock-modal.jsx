// CUSTOM: asks for the 6-digit PIN (or to choose one, the first time) before the AI helper may change the project.
import PropTypes from 'prop-types';
import React, {useCallback, useState} from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {connect} from 'react-redux';

import Modal from '../modal.jsx';
import {hashPin, isValidPin} from '../../lib/customized/ai-edit-pin';
import {
    closeAiAssistantUnlockPrompt,
    setAiAssistantCanEdit,
    setAiAssistantPinHash
} from '../../reducers/ai-assistant';

import styles from './ai-edit-unlock-modal.css';

const messages = defineMessages({
    title: {
        id: 'gui.customized.aiPin.title',
        defaultMessage: 'Let the AI helper change the project',
        description: 'Title of the dialog that asks for a PIN before the AI helper may change projects'
    },
    chooseIntro: {
        id: 'gui.customized.aiPin.chooseIntro',
        defaultMessage: 'Choose a 6-digit PIN. It will be needed every time someone lets the AI helper change ' +
            'projects in this browser.',
        description: 'Shown the first time, before a PIN has been chosen'
    },
    enterIntro: {
        id: 'gui.customized.aiPin.enterIntro',
        defaultMessage: 'Enter the 6-digit PIN to let the AI helper change projects.',
        description: 'Shown when a PIN has already been chosen'
    },
    newPin: {id: 'gui.customized.aiPin.newPin', defaultMessage: 'New PIN', description: 'Label'},
    confirmPin: {id: 'gui.customized.aiPin.confirmPin', defaultMessage: 'Type it again', description: 'Label'},
    pin: {id: 'gui.customized.aiPin.pin', defaultMessage: 'PIN', description: 'Label'},
    notSixDigits: {
        id: 'gui.customized.aiPin.notSixDigits',
        defaultMessage: 'The PIN must be exactly 6 digits.',
        description: 'Error'
    },
    mismatch: {
        id: 'gui.customized.aiPin.mismatch',
        defaultMessage: 'The two PINs are different.',
        description: 'Error'
    },
    wrong: {id: 'gui.customized.aiPin.wrong', defaultMessage: 'Wrong PIN.', description: 'Error'},
    cancel: {id: 'gui.customized.aiPin.cancel', defaultMessage: 'Cancel', description: 'Button'},
    unlock: {id: 'gui.customized.aiPin.unlock', defaultMessage: 'Turn on', description: 'Button'}
});

const digitsOnly = value => value.replace(/\D/g, '').slice(0, 6);

const PinInput = ({label, value, onChange}) => (
    <label className={styles.field}>
        {label}
        <input
            autoComplete="off"
            className={styles.pin}
            inputMode="numeric"
            maxLength={6}
            type="password"
            value={value}
            onChange={onChange}
        />
    </label>
);

PinInput.propTypes = {
    label: PropTypes.string.isRequired,
    value: PropTypes.string.isRequired,
    onChange: PropTypes.func.isRequired
};

const AiEditUnlockDialog = ({pinHash, onClose, onUnlock}) => {
    const intl = useIntl();
    const [pin, setPin] = useState('');
    const [confirmation, setConfirmation] = useState('');
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);
    const choosing = !pinHash;

    const handlePinChange = useCallback(event => setPin(digitsOnly(event.target.value)), []);
    const handleConfirmationChange = useCallback(event => setConfirmation(digitsOnly(event.target.value)), []);

    const handleSubmit = useCallback(async event => {
        event.preventDefault();
        if (!isValidPin(pin)) {
            setError(messages.notSixDigits);
            return;
        }
        if (choosing && pin !== confirmation) {
            setError(messages.mismatch);
            return;
        }
        setBusy(true);
        const hash = await hashPin(pin);
        setBusy(false);
        if (!choosing && hash !== pinHash) {
            setError(messages.wrong);
            setPin('');
            return;
        }
        onUnlock(choosing ? hash : null);
    }, [choosing, confirmation, onUnlock, pin, pinHash]);

    return (
        <Modal
            className={styles.modal}
            contentLabel={intl.formatMessage(messages.title)}
            onRequestClose={onClose}
            id="aiEditUnlockModal"
        >
            <form
                className={styles.body}
                onSubmit={handleSubmit}
            >
                <p>{intl.formatMessage(choosing ? messages.chooseIntro : messages.enterIntro)}</p>
                <PinInput
                    label={intl.formatMessage(choosing ? messages.newPin : messages.pin)}
                    value={pin}
                    onChange={handlePinChange}
                />
                {choosing ? (
                    <PinInput
                        label={intl.formatMessage(messages.confirmPin)}
                        value={confirmation}
                        onChange={handleConfirmationChange}
                    />
                ) : null}
                {error ? <div className={styles.error}>{intl.formatMessage(error)}</div> : null}
                <div className={styles.buttons}>
                    <button
                        type="button"
                        onClick={onClose}
                    >
                        {intl.formatMessage(messages.cancel)}
                    </button>
                    <button
                        className={styles.primary}
                        disabled={busy}
                        type="submit"
                    >
                        {intl.formatMessage(messages.unlock)}
                    </button>
                </div>
            </form>
        </Modal>
    );
};

AiEditUnlockDialog.propTypes = {
    pinHash: PropTypes.string,
    onClose: PropTypes.func.isRequired,
    onUnlock: PropTypes.func.isRequired
};

const AiEditUnlockModal = ({visible, ...props}) => (visible ? <AiEditUnlockDialog {...props} /> : null);

AiEditUnlockModal.propTypes = {
    visible: PropTypes.bool.isRequired
};

const mapStateToProps = state => ({
    pinHash: state.scratchGui.aiAssistant.pinHash,
    visible: state.scratchGui.aiAssistant.unlockPromptVisible
});

const mapDispatchToProps = dispatch => ({
    onClose: () => dispatch(closeAiAssistantUnlockPrompt()),
    onUnlock: newPinHash => {
        if (newPinHash) dispatch(setAiAssistantPinHash(newPinHash));
        dispatch(setAiAssistantCanEdit(true));
    }
});

export default connect(mapStateToProps, mapDispatchToProps)(AiEditUnlockModal);
