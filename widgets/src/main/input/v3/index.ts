/*
 * Thunderstorm is a full web app framework!
 *
 * Typescript & Express backend infrastructure that natively runs on firebase function
 * Typescript & React frontend infrastructure
 *
 * Copyright (C) 2020 Adam van der Kruk aka TacB0sS
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/** Same names as v2; only the entry point (./v3) distinguishes. */
export {TS_InputV3 as TS_Input, editableString} from './TS_InputV3.js';
export type {
	BaseAppLevelProps_TS_InputV2,
	InputTypeV2,
	NativeProps_TS_InputV2,
	Props_TS_InputV2,
	TemplatingProps_TS_InputV2
} from './TS_InputV3.js';
export {
	credentialDomProps,
	credentialInputProps,
	passwordManagerDomProps,
	passwordManagerIgnoreProps,
} from '../password-manager.js';
export type {CredentialField, CredentialFormType, CredentialInputProps, PasswordManagerMode} from '../password-manager.js';
