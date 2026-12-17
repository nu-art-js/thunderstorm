import type {ReactNode} from 'react';
import {ResolvableContent, resolveContent, UniqueId} from '@nu-art/ts-common';
import {ComponentSync, LL_H_C} from '@nu-art/thunder-widgets';
import {_className} from '@nu-art/thunder-core';
import {ModuleFE_Account, type UserToken} from '../../_entity/account/ModuleFE_Account.js';
import './Component_UserToken.scss';

type Props = {
	accountId: ResolvableContent<UniqueId>;
	/** Extra text after the name, such as " (you)". */
	trailing?: ReactNode;
	/** Class on the name, so a screen can keep its own selector. */
	nameClassName?: string;
};

type State = {
	token?: UserToken;
	trailing?: ReactNode;
	nameClassName?: string;
};

/**
 * The mark and name for an account id. The app's resolver supplies the name.
 * No name: the row shows the account id.
 */
export class Component_UserToken
	extends ComponentSync<Props, State> {

	shouldReDeriveState() {
		return true;
	}

	protected deriveStateFromProps(nextProps: Props, state: State): State {
		const accountId = resolveContent(nextProps.accountId);
		const resolved = ModuleFE_Account.resolveUser(accountId);
		const name = resolved?.name?.trim() || accountId;
		state.token = resolved?.avatar ? {name, avatar: resolved.avatar} : {name};
		state.trailing = nextProps.trailing;
		state.nameClassName = nextProps.nameClassName;
		return state;
	}

	render() {
		const token = this.state.token;
		if (!token?.name)
			return null;

		const initial = token.name.trim().charAt(0).toUpperCase();
		return <LL_H_C className={'user-token'}>
			{token.avatar
				? <img className={'user-token__mark'} src={token.avatar} alt={''} referrerPolicy={'no-referrer'}/>
				: <span className={'user-token__mark user-token__mark--letter'} aria-hidden={true}>{initial}</span>}
			<span className={_className('user-token__name', this.state.nameClassName)}>
				{token.name}
				{this.state.trailing}
			</span>
		</LL_H_C>;
	}
}
