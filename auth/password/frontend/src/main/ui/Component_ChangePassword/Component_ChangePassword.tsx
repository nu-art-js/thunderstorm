import {Button, ComponentSync, credentialInputProps, LL_V_L, TS_Input, TS_PropRenderer} from '@nu-art/thunder-widgets';
import {ModuleFE_PasswordAuth} from '../../ModuleFE_PasswordAuth.js';
import {SessionKeyFE_PasswordAuth} from '../../consts.js';

type Props = {
	postSubmitAction?: () => void;
};

type State = {
	shouldGiveCurrentPassword: boolean;
	currentPassword?: string;
	newPassword?: string;
	newPasswordCheck?: string;
};

export class Component_ChangePassword
	extends ComponentSync<Props, State> {


	protected deriveStateFromProps(nextProps: any, state: State): State {
		const passwordAuth = SessionKeyFE_PasswordAuth.get();
		state.shouldGiveCurrentPassword = passwordAuth?.hasPassword ?? false;
		return state;
	}


	private submitNewPassword = async () => {
		if (!this.state.newPassword || !this.state.newPasswordCheck) {
			this.logError('No password or password check');
			return;
		}

		try {
			// BE checks password-credentials SSOT (set vs update). Session hasPassword is UI hint only.
			await ModuleFE_PasswordAuth.setPassword({
				oldPassword: this.state.shouldGiveCurrentPassword ? this.state.currentPassword : undefined,
				password: this.state.newPassword,
				passwordCheck: this.state.newPasswordCheck,
			});
			this.props.postSubmitAction?.();
		} catch (e: any) {
			this.logError(e);
		}
	};

	private renderCurrentPassword = () => {
		if (!this.state.shouldGiveCurrentPassword)
			return '';

		return <TS_PropRenderer.Vertical label={'Current Password'}>
			<TS_Input {...credentialInputProps('current-password')} type={'password'} value={this.state.currentPassword}
								onChange={val => this.setState({currentPassword: val})}/>
		</TS_PropRenderer.Vertical>;
	};

	render() {
		return <LL_V_L className={'ts-account__change-password'}>
			{this.renderCurrentPassword()}
			<TS_PropRenderer.Vertical label={'New Password'}>
				<TS_Input {...credentialInputProps('new-password')} type={'password'} value={this.state.newPassword}
									onChange={val => this.setState({newPassword: val})}/>
			</TS_PropRenderer.Vertical>
			<TS_PropRenderer.Vertical label={'New Password Check'}>
				<TS_Input {...credentialInputProps('new-password')} type={'password'} value={this.state.newPasswordCheck}
									onChange={val => this.setState({newPasswordCheck: val})}/>
			</TS_PropRenderer.Vertical>
			<Button variant={'primary'} onClick={this.submitNewPassword}>Submit</Button>
		</LL_V_L>;
	}
}
