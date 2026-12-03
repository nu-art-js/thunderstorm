/*
 * Thunderstorm — keep password managers off ordinary fields
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

export type PasswordManagerMode = 'allow';

export type CredentialFormType = 'login' | 'register' | 'change_password';

/**
 * One credential a password manager may fill.
 * Example: `credentialInputProps('new-password')` on a confirm-password box.
 */
export type CredentialField =
	| 'login-username'
	| 'login-password'
	| 'register-username'
	| 'register-password'
	| 'current-password'
	| 'new-password';

export type CredentialInputProps = {
	passwordManager: 'allow';
	autoComplete: 'username' | 'current-password' | 'new-password';
	formType: CredentialFormType;
};

/**
 * Attributes that tell a password manager to skip a field.
 * 1Password reads `data-1p-ignore`. LastPass reads `data-lpignore="true"`.
 * Bitwarden reads `data-bwignore`. Proton Pass reads `data-protonpass-ignore`.
 * Dashlane reads `data-form-type="other"`.
 * Example: `<input {...passwordManagerIgnoreProps} />`.
 */
export const passwordManagerIgnoreProps = {
	autoComplete: 'off',
	'data-1p-ignore': 'true',
	'data-op-ignore': 'true',
	'data-lpignore': 'true',
	'data-bwignore': 'true',
	'data-protonpass-ignore': 'true',
	'data-form-type': 'other',
} as const;

/** Props for a login, register, or password-change field. Example: `credentialInputProps('login-password')`. */
export const credentialInputProps = (field: CredentialField): CredentialInputProps => {
	switch (field) {
		case 'login-username':
			return {passwordManager: 'allow', autoComplete: 'username', formType: 'login'};
		case 'login-password':
			return {passwordManager: 'allow', autoComplete: 'current-password', formType: 'login'};
		case 'register-username':
			return {passwordManager: 'allow', autoComplete: 'username', formType: 'register'};
		case 'register-password':
			return {passwordManager: 'allow', autoComplete: 'new-password', formType: 'register'};
		case 'current-password':
			return {passwordManager: 'allow', autoComplete: 'current-password', formType: 'change_password'};
		case 'new-password':
			return {passwordManager: 'allow', autoComplete: 'new-password', formType: 'change_password'};
	}
};

/** DOM attributes for a raw `<input>` on login or register. Example: `<input {...credentialDomProps('login-username')} />`. */
export const credentialDomProps = (field: CredentialField) => {
	const props = credentialInputProps(field);
	return {
		autoComplete: props.autoComplete,
		'data-form-type': props.formType,
	};
};

/**
 * DOM attributes for one text field.
 * `allow` keeps the autocomplete token. Every other field gets the ignore set.
 * Example: `passwordManagerDomProps('allow', 'current-password', 'change_password')`.
 */
export const passwordManagerDomProps = (
	mode: PasswordManagerMode | undefined,
	autoComplete?: string,
	formType?: CredentialFormType,
) => {
	if (mode === 'allow')
		return {
			autoComplete: autoComplete || 'on',
			...(formType ? {'data-form-type': formType} : {}),
		};
	return passwordManagerIgnoreProps;
};
