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
import * as React from 'react';
import {ComponentSync} from '../../_core/ComponentSync.js';
import {_className} from '@nu-art/thunder-core';
import {stopPropagation, StorageKey} from '@nu-art/thunder-core';
import '../TS_Tabs.scss';


export type Tab = {
	title: React.ReactNode | (() => React.ReactNode);
	content: React.ReactNode | (() => React.ReactNode);
	uid: string;
	disabled?: boolean
	className?: string;
	'data-testid'?: string;
};

export type Props_Tabs = {
	id?: string
	persistSelection?: boolean
	selectedTabId?: string
	tabs: Tab[]
	className?: string;
	tabsHeaderClass?: string;
	tabsContentClass?: string;
	/** Accessible name of the row of tabs. */
	ariaLabel?: string;
	/**
	 * Called only after clicking on a tab. Not called when a default first tab is selected during render.
	 * @param selected id of the selected tab.
	 */
	onSelected?: (selectedTabId: string) => void
	scrollToSelected?: boolean;
}

type State = {
	tabs: Tab[]
	selectedTabId?: string
}

/**
 * Tabs made easy
 *
 *
 * <b>SCSS:</b>
 * ```scss
 * .ts-tabs {
 *   .ts-tabs__tabs-header {
 *     .ts-tabs__tab {}
 *     .ts-tabs__focusedTabId {}
 *     .unselectable {}
 *   }
 *
 *   .ts-tabs__content {}
 * }
 * ```
 */
export class TS_Tabs
	extends ComponentSync<Props_Tabs, State> {

	constructor(p: Props_Tabs) {
		super(p);
	}

	private readonly tabRefs: {[uid: string]: HTMLDivElement | null} = {};

	//######################### Life Cycle #########################

	protected deriveStateFromProps(nextProps: Props_Tabs, state: State) {
		state.tabs = nextProps.tabs;
		state.selectedTabId = (nextProps.tabs.find(t => t.uid === nextProps.selectedTabId)?.uid)
			|| this.getStorageKey()?.get('')
			|| this.state?.selectedTabId
			|| nextProps.tabs[0]?.uid;

		//Default to first tab if provided selectedTabId is not in the tabs list
		if (!state.tabs.find(tab => tab.uid === state.selectedTabId))
			state.selectedTabId = state.tabs[0].uid;

		return state;
	}

	componentDidMount() {
		if (this.props.scrollToSelected)
			this.scrollToSelectedTab();
	}

	componentDidUpdate(prevProps: Readonly<Props_Tabs>, prevState: Readonly<State>, snapshot?: any) {
		if (this.props.scrollToSelected && prevState.selectedTabId !== this.state.selectedTabId)
			this.scrollToSelectedTab();
	}

	//######################### Logic #########################

	private getStorageKey() {
		if (!this.props.id)
			return;

		return new StorageKey<string>(`ts-tabs__${this.props.id}`, this.props.persistSelection);
	}

	selectOnClick = (e: React.MouseEvent<HTMLDivElement, MouseEvent> | React.KeyboardEvent<HTMLDivElement>, tab: Tab) => {
		stopPropagation(e);
		if (tab.disabled)
			return;

		const selectedTabId = tab.uid;
		if (!selectedTabId)
			return;

		this.getStorageKey()?.set(selectedTabId);
		if (this.props.onSelected) {
			this.props.onSelected(selectedTabId);
			return;
		}
		this.setState({selectedTabId});
	};

	private scrollToSelectedTab = () => {
		if (this.state.selectedTabId)
			this.tabRefs[this.state.selectedTabId]?.scrollIntoView({inline: 'center', block: 'nearest'});
	};

	/** Arrows, Home and End move the focus. Enter and Space choose the tab, so moving never changes the content by itself. */
	private onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, tab: Tab) => {
		if (e.target !== e.currentTarget)
			return;

		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			return this.selectOnClick(e, tab);
		}

		const tabs = this.state.tabs.filter(({disabled}) => !disabled);
		const index = tabs.findIndex(({uid}) => uid === tab.uid);
		const next = {
			ArrowRight: tabs[(index + 1) % tabs.length],
			ArrowDown: tabs[(index + 1) % tabs.length],
			ArrowLeft: tabs[(index - 1 + tabs.length) % tabs.length],
			ArrowUp: tabs[(index - 1 + tabs.length) % tabs.length],
			Home: tabs[0],
			End: tabs[tabs.length - 1],
		}[e.key];
		if (!next)
			return;

		e.preventDefault();
		this.tabRefs[next.uid]?.focus();
	};

	//######################### Render #########################

	render() {
		const tabs = this.state.tabs;
		if (!tabs)
			return '';

		const getTitle = (tab: Tab) => {
			if (typeof tab.title === 'function')
				return tab.title();

			return tab.title;
		};

		const getContent = (tab?: Tab) => {
			if (!tab)
				return '';

			if (typeof tab.content === 'function')
				return tab.content();

			return tab.content;
		};

		const wrapperClass = _className('ts-tabs', this.props.className);
		const headerClass = _className('ts-tabs__tabs-header', this.props.tabsHeaderClass);
		const contentClass = _className('ts-tabs__content', this.props.tabsContentClass);

		return (
			<div id={this.props.id} className={wrapperClass}>
				<div className={headerClass} role={'tablist'} aria-label={this.props.ariaLabel}>
					{tabs.map(tab => {
						const selected = this.state.selectedTabId === tab.uid;
						const tabClasses = _className('ts-tabs__tab', 'unselectable', selected && 'ts-tabs__focused', tab.disabled && 'disabled', tab.className);
						return <div
							key={tab.uid}
							id={tab.uid}
							ref={element => {
								this.tabRefs[tab.uid] = element;
							}}
							className={tabClasses}
							role={'tab'}
							tabIndex={selected ? 0 : -1}
							aria-selected={selected}
							aria-disabled={tab.disabled}
							data-testid={tab['data-testid']}
							onClick={(e) => this.selectOnClick(e, tab)}
							onKeyDown={(e) => this.onKeyDown(e, tab)}
						>{getTitle(tab)}</div>;
					})}
					<span className={'ts-tabs__empty-tab'}/>
				</div>
				<div className={contentClass} role={'tabpanel'} aria-labelledby={this.state.selectedTabId}>
					{getContent(tabs.find(tab => tab.uid === this.state.selectedTabId))}
				</div>
			</div>
		);
	}
}