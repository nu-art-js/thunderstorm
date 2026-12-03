import {TS_Input} from '../../main/input/v3/index.js';

export default function EntryInputV3Credential() {
	return (
		<div data-testid="input-v3-credential">
			<label htmlFor="input-v3-credential-field">New password</label>
			<TS_Input id="input-v3-credential-field" type="password" passwordManager="allow" autoComplete="new-password" formType="change_password"/>
		</div>
	);
}
