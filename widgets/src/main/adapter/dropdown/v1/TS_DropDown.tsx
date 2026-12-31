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
import {CSSProperties} from 'react';
import {BadImplementationException, clamp, Filter, ResolvableContent, resolveContent, voidFunction} from '@nu-art/ts-common';
import {_className} from '@nu-art/thunder-core';
import {stopPropagation} from '@nu-art/thunder-core';
import {Adapter} from '../../Adapter.js';
import {TS_Overlay} from '../../../components/TS_Overlay/TS_Overlay.js';
import {TS_Tree} from '../../tree/v1/TS_Tree.js';
import {TS_Input} from '../../../input/v1/TS_Input.js';
import {LL_V_L} from '../../../layouts/v1/Layouts.js';
import {ComponentProps_Error, convertToHTMLDataAttributes, getErrorTooltip} from '../../../components/types.js';
import {ComponentSync} from '../../../_core/ComponentSync.js';


type State<ItemType> = ComponentProps_Error & {
	open?: boolean
	adapter: Adapter<ItemType>;
	selected?: ItemType
	hover?: ItemType
	filterText?: string
	dropDownRef: React.RefObject<HTMLDivElement>;
	treeContainerRef: React.RefObject<HTMLDivElement>;
	focusedItem?: ItemType;
	className?: string;
	hidePlaceholderOnOpen?: boolean;
	treeResizeObserver: ResizeObserver;
	disabled: boolean;
}

type StaticProps = {
	caret: {
		open: React.ReactNode,
		close: React.ReactNode,
	},
}

type InputEvent = React.KeyboardEvent | React.MouseEvent;

type DropDownChildrenContainerData = {
	posX: number;
	posY: number;
	maxHeight: number;
	width: number;
}

type Dropdown_Props<ItemType> = Partial<StaticProps> & ComponentProps_Error & {
	adapter: Adapter<ItemType> | ((filter?: string) => Adapter<ItemType>)
	placeholder?: string,
	inputValue?: string;

	noOptionsRenderer?: React.ReactNode | ((filter?: string) => React.ReactNode);
	onNoMatchingSelectionForString?: (filterText: string, matchingItems: ItemType[], e: React.KeyboardEvent) => any

	selected?: ItemType
	filter?: Filter<ItemType>
	queryFilter?: (item: ItemType) => boolean
	tabIndex?: number;
	/** Accessible name of the drop down. */
	ariaLabel?: string;
	'data-testid'?: string;
	innerRef?: React.RefObject<any>;
	id?: string

	inputEventHandler?: (state: State<ItemType>, e: React.KeyboardEvent) => State<ItemType>
	selectedItemRenderer?: (props?: ItemType) => React.ReactNode
	showNothingWithoutFilterText?: boolean
	disabled?: boolean
	allowManualSelection?: boolean
	className?: string;
	boundingParentSelector?: string;
	renderSearch?: (dropDown: TS_DropDown<ItemType>) => React.ReactNode;
	limitItems?: number;
	unselectLabel?: string,
	hidePlaceholderOnOpen?: boolean;
	/** The list opens at the selected item, and the arrows move on from there. */
	focusSelectedOnOpen?: boolean;
	onContextMenu?: (e: React.MouseEvent<HTMLInputElement, MouseEvent>) => void;
}

type Props_CanUnselect<ItemType> = { canUnselect: true; onSelected: (selected?: ItemType) => void };
type Props_CanNotUnselect<ItemType> = { canUnselect?: false; onSelected: (selected: ItemType) => void };

export type Props_DropDown<ItemType> =
	(Props_CanUnselect<ItemType> | Props_CanNotUnselect<ItemType>)
	& Dropdown_Props<ItemType>
export type MandatoryProps_TS_DropDown<ItemType> = Dropdown_Props<ItemType>

export type BasePartialProps_DropDown<T> = {
	className?: string;
	inputValue?: string;
	placeholder?: string;
	onNoMatchingSelectionForString?: (filterText: string, matchingItems: T[], e: React.KeyboardEvent) => Promise<void> | void;
	// This is not usable, should be fixed
	mapper?: (item: T) => string[];
	renderer?: (item: T) => React.ReactElement
	queryFilter?: (item: T) => boolean
	disabled?: boolean
	ifNoneShowAll?: boolean
}
export type PartialProps_DropDown<T> =
	BasePartialProps_DropDown<T>
	& ComponentProps_Error
	& (Props_CanUnselect<T> | Props_CanNotUnselect<T>)
	& {
	selected?: T;
}

export class TS_DropDown<ItemType>
	extends ComponentSync<Props_DropDown<ItemType>, State<ItemType>> {

	// ######################## Static ########################

	static readonly prepareSelectable = <T = any>(mandatoryProps: ResolvableContent<MandatoryProps_TS_DropDown<T>>) => {
		return (props: PartialProps_DropDown<T>) => <TS_DropDown<T> {...resolveContent(mandatoryProps)} {...props} />;
	};

	static readonly prepare = <T = any>(mandatoryProps: ResolvableContent<MandatoryProps_TS_DropDown<T>>) => {
		return {
			selectable: this.prepareSelectable(mandatoryProps)
		};
	};


	static defaultRenderSearch = (dropDown: TS_DropDown<any>) =>
		<TS_Input
			type="text"
			value={dropDown.props.inputValue}
			onChange={(filterText) => dropDown.reDeriveState({filterText})}
			focus={true}
			placeholder={dropDown.props.placeholder && !dropDown.state.hidePlaceholderOnOpen ? dropDown.props.placeholder : ''}
			// onAccept={(value, ev) => {
			// 	const filterText = dropDown.state.filterText;
			// 	if (filterText) {
			// 		dropDown.setState({open: false}, () => dropDown.props.onNoMatchingSelectionForString?.(filterText, dropDown.state.adapter.data, ev));
			// 	} else
			// 		dropDown.onSelected(dropDown.state.adapter.data[0]);
			// }}
			onCancel={() => dropDown.reDeriveState({open: false, filterText: undefined})}
			onKeyDown={dropDown.inputKeyEventHandler}
		/>;

	public static defaultProps = {
		renderSearch: TS_DropDown.defaultRenderSearch,
	};

	// ######################## Life Cycle ########################

	constructor(props: Props_DropDown<ItemType>) {
		super(props);
	}

	protected deriveStateFromProps(nextProps: Props_DropDown<ItemType>, state?: Partial<State<ItemType>>): State<ItemType> {
		const nextState: State<ItemType> = this.state ? {...this.state} : {} as State<ItemType>;
		const nextAdapter = typeof nextProps.adapter === 'function' ? nextProps.adapter(state?.filterText) : nextProps.adapter;
		const prevAdapter = typeof this.props.adapter === 'function' ? this.props.adapter(state?.filterText) : this.props.adapter;
		nextState.error = nextProps.error;
		nextState.selected = nextProps.selected;
		nextState.filterText ??= nextProps.inputValue;
		nextState.dropDownRef = nextProps.innerRef ?? this.state?.dropDownRef ?? React.createRef<HTMLDivElement>();
		nextState.treeContainerRef = state?.treeContainerRef ?? React.createRef();
		nextState.className = nextProps.className;
		nextState.treeResizeObserver ??= new ResizeObserver(() => this.onTreeResize());
		nextState.hidePlaceholderOnOpen = nextProps.hidePlaceholderOnOpen;

		if (!nextState.adapter || (nextAdapter.data !== prevAdapter.data) || (state?.filterText !== nextState.filterText) || nextProps.queryFilter) {
			nextState.adapter = this.createAdapter(nextAdapter, nextProps.limitItems, state?.filterText, nextProps.queryFilter);
			nextState.focusedItem = undefined;
		}

		return {
			open: state?.open,
			error: nextState.error,
			adapter: nextState.adapter,
			selected: nextState.selected,
			hidePlaceholderOnOpen: nextState.hidePlaceholderOnOpen,
			hover: state?.hover,
			filterText: state?.filterText,
			dropDownRef: nextState.dropDownRef,
			focusedItem: nextState.focusedItem,
			treeContainerRef: nextState.treeContainerRef,
			className: nextState.className,
			treeResizeObserver: nextState.treeResizeObserver,
			disabled: !!nextProps.disabled,
		};
	}

	onTreeResize = () => {
		const treeContainer = this.state.treeContainerRef.current;
		const ddContainer = this.state.dropDownRef.current;
		if (!treeContainer || !ddContainer)
			return;

		const ddRect = ddContainer.getBoundingClientRect();
		const treeRect = treeContainer.getBoundingClientRect();
		const rightBoundary = window.innerWidth - 20;
		const leftBoundary = 20;

		//Not overflowing screen right - nothing to fix
		if (!(treeRect.right > rightBoundary))
			return;

		//Align to DD right, if it won't overflow screen left
		const newXPos = ddRect.x + ddRect.width;
		if (newXPos - treeRect.width >= leftBoundary) {
			//Set align on right
			treeContainer.style.removeProperty('left');
			treeContainer.style.right = `${window.innerWidth - newXPos}px`;
			return;
		}

		//Align the tree to rightBoundary
		treeContainer.style.removeProperty('left');
		treeContainer.style.right = '20px';
	};

	componentDidUpdate() {
		if (!this.state.open)
			return;

		const treeContainer = this.state.treeContainerRef.current;
		if (!treeContainer)
			return;

		this.state.treeResizeObserver.observe(treeContainer);
	}

	// ######################## Logic ########################

	private getBoundingParent() {
		if (!this.props.boundingParentSelector)
			return undefined;

		return this.state.dropDownRef.current?.closest(this.props.boundingParentSelector);
	}

	private closeList = (e?: InputEvent, selectedItem?: ItemType | null, action?: () => (void | Promise<void>)) => {
		if (this.state.disabled)
			return;

		if (e)
			stopPropagation(e);

		// The search input goes away with the list, and must not take the keyboard focus along.
		const root = this.state.dropDownRef.current;
		const hasFocus = document.activeElement === document.body || !!root?.contains(document.activeElement);
		this.setState({
			open: false,
			filterText: undefined,
			adapter: this.state.filterText ? this.unfilteredAdapter() : this.state.adapter,
			focusedItem: undefined,
			selected: selectedItem === null ? undefined : selectedItem || this.state.selected
		}, () => {
			if (hasFocus && this.props.tabIndex !== undefined)
				root?.focus({preventScroll: true});
			return action?.();
		});
	};

	private openList = () => {
		const {selected, adapter} = this.state;
		const startAt = this.props.focusSelectedOnOpen && selected !== undefined && adapter.data.includes(selected) ? selected : undefined;
		this.setState({open: true, focusedItem: startAt});
	};

	private unfilteredAdapter() {
		const {adapter, limitItems, queryFilter} = this.props;
		return this.createAdapter(typeof adapter === 'function' ? adapter() : adapter, limitItems, undefined, queryFilter);
	}

	private hasSearch = () => !!this.props.filter || typeof this.props.adapter === 'function';

	onSelected = (item?: ItemType, e?: InputEvent) => {
		this.closeList(e, item,
			() => this.props.onSelected(item as (typeof this.props.canUnselect extends true ? ItemType | undefined : ItemType)));
	};

	private inputKeyEventHandler = (e: React.KeyboardEvent, disableIfOpen: boolean = false) => {
		if (disableIfOpen || this.state.disabled) return;

		if (this.props.inputEventHandler)
			return this.setState(() => {
				return this.props.inputEventHandler ? this.props.inputEventHandler(this.state, e) : this.state;
			});

		const isSpace = e.key === ' ' && e.target === this.state.dropDownRef.current;
		if (!this.state.open) {
			if (e.key === 'ArrowDown' || isSpace)
				e.preventDefault();
			if (e.key === 'Enter' || e.key === 'ArrowDown' || isSpace)
				this.openList();
			return;
		}

		if (e.key === 'Tab')
			return this.closeList();

		if (e.key === 'Enter' || isSpace) {
			// The key also comes from a native listener, and that event has no persist.
			e.persist?.();
			if (this.state.focusedItem)
				return this.onSelected(this.state.focusedItem, e);

			if (!this.hasSearch())
				return this.closeList(e);

			const {filterText, adapter: {data}} = this.state;
			if (filterText && this.props.onNoMatchingSelectionForString)
				return this.closeList(e, null, () => this.props.onNoMatchingSelectionForString?.(filterText, data, e));

			return data.length ? this.onSelected(data[0], e) : this.closeList(e);
		}

		if (e.key === 'Escape')
			return this.closeList(e);

		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			let index = this.state.focusedItem ? this.state.adapter.data.indexOf(this.state.focusedItem) + (e.key === 'ArrowDown' ? 1 : -1) : 0;
			index = clamp(0, index, this.state.adapter.data.length - 1);
			this.setState({focusedItem: this.state.adapter.data[index]});
		}
	};

	private createAdapter(adapterToClone: Adapter<ItemType>, limit?: number, filterText?: string, queryFilter?: (item: ItemType) => boolean): Adapter<ItemType> {
		//If no change to data
		if (!(filterText && this.props.filter) && !limit && !queryFilter)
			return adapterToClone;

		let data = adapterToClone.data;

		//If queryFilter
		if (queryFilter) {
			data = data.filter((item: any) => queryFilter(item));
		}

		//If filtering
		if (filterText && this.props.filter)
			data = this.props.filter.filterSort(data, filterText);

		//If limiting
		if (limit)
			data = limit ? data.slice(0, limit) : data;

		const adapter = adapterToClone.clone(new Adapter<ItemType>(data));
		adapter.data = data;
		return adapter;
	}

	private getChildrenContainerMaxHeight = (dropdownRef: React.RefObject<HTMLDivElement>, dir: 'top' | 'bottom'): number => {
		const rect = dropdownRef.current?.getBoundingClientRect();
		if (!rect) {
			this.logWarning('getChildrenContainerMaxHeight - No Rect!!');
			return 0;
		}

		const boundingParent = this.getBoundingParent();
		if (boundingParent) {
			const boundingRect = boundingParent.getBoundingClientRect();
			return (dir === 'bottom' ? (boundingRect.bottom - rect.bottom - 20) : (rect.top - boundingRect.top - 20));
		}
		return (dir === 'bottom' ? (window.innerHeight - rect.bottom - 20) : (rect.top - 20));
	};

	private getChildrenContainerPosX = (dropdownRef: React.RefObject<HTMLDivElement>): number => {
		const rect = dropdownRef.current!.getBoundingClientRect();
		return rect.x;
	};

	private getChildrenContainerPosY = (dropdownRef: React.RefObject<HTMLDivElement>, dir: 'top' | 'bottom'): number => {
		const rect = dropdownRef.current!.getBoundingClientRect();
		if (dir === 'bottom') {
			return rect.bottom;
		}
		return window.innerHeight - rect.top;
	};

	private getChildrenContainerWidth = (dropdownRef: React.RefObject<HTMLDivElement>): number => {
		const rect = dropdownRef.current!.getBoundingClientRect();
		return rect.right - rect.left;
	};

	// ######################## Render ########################

	render() {
		const className = _className(
			'ts-dropdown',
			this.state.className,
			this.state.open ? 'open' : undefined,
			this.state.disabled ? 'disabled' : undefined,
		);
		return (
			<div className={className}
					 id={this.props.id}
					 ref={this.state.dropDownRef}
					 tabIndex={this.state.disabled ? undefined : this.props.tabIndex}
					 role={'combobox'}
					 aria-label={this.props.ariaLabel}
					 aria-haspopup={'tree'}
					 aria-expanded={!!this.state.open}
					 aria-disabled={this.state.disabled}
					 data-testid={this.props['data-testid']}
					 onFocus={this.addKeyboardListener}
					 onBlur={this.removeKeyboardListener}
					 {...getErrorTooltip(this.props.error, this.props.showErrorTooltip)}
					 {...convertToHTMLDataAttributes(this.state.error, 'error')}
			>
				{this.renderHeader()}
				<TS_Overlay flat={false} showOverlay={!!this.state.open} onClickOverlay={this.closeList}>
					{this.renderTree()}
				</TS_Overlay>
			</div>
		);
	}

	private renderHeader = () => {
		const className = _className(
			'ts-dropdown__header',
			this.props.disabled ? 'disabled' : undefined);

		return (
			<div
				className={className}
				onClick={(e) => {
					stopPropagation(e);
					if (this.state.disabled) {
						return;
					}
					this.state.open ? this.closeList(e) : this.openList();
				}}>

				{this.renderSelectedOrFilterInput()}
				{this.state.open && this.props.caret ? this.props.caret?.close : this.props.caret?.open}
			</div>);
	};

	private renderTree = () => {
		if (!this.state.open)
			return '';

		if (this.props.showNothingWithoutFilterText && !this.state.filterText?.length)
			return '';

		let className = 'ts-dropdown__items-container';
		// const treeKeyEventHandler = treeKeyEventHandlerResolver(this.props.id);

		const style: CSSProperties = {};
		if (this.state?.dropDownRef.current) {
			//Get container data
			const containerData: DropDownChildrenContainerData = {
				posX: this.getChildrenContainerPosX(this.state.dropDownRef),
				posY: this.getChildrenContainerPosY(this.state.dropDownRef, 'bottom'),
				width: this.getChildrenContainerWidth(this.state.dropDownRef),
				maxHeight: this.getChildrenContainerMaxHeight(this.state.dropDownRef, 'bottom'),
			};

			//Set initial top
			style.top = containerData.posY;

			//If not enough space at the bottom, re-calculate for top display
			if (containerData.maxHeight < 100) {
				containerData.maxHeight = this.getChildrenContainerMaxHeight(this.state.dropDownRef, 'top');
				containerData.posY = this.getChildrenContainerPosY(this.state.dropDownRef, 'top');
				className += ' inverted';
				delete style.top;
				style.bottom = containerData.posY;
			}

			//Set style attributes
			style.position = 'absolute';
			style.left = containerData.posX;
			style.maxHeight = containerData.maxHeight;
			// style.width = containerData.width;

			//Contain the max and min width of the tree
			style.minWidth = containerData.width;
			style.maxWidth = window.innerWidth - 40;
			// @ts-ignore
			style['--dd-width'] = `${containerData.width}px`;
		}
		if (!this.state.adapter.data)
			throw new BadImplementationException('No data provided to TS_DropDown!');
		if ((!this.props.filter || !this.props.showNothingWithoutFilterText || this.state.filterText?.length) && this.state.adapter.data.length === 0) {
			if (this.props.noOptionsRenderer)
				return <div className="ts-dropdown__empty" style={style}>
					{(typeof this.props.noOptionsRenderer === 'function' ? this.props.noOptionsRenderer(this.state.filterText) : this.props.noOptionsRenderer)}
				</div>;
			return <div className="ts-dropdown__empty" style={style}>No options</div>;
		}

		return <LL_V_L className={className} style={style} innerRef={this.state.treeContainerRef}>
			{this.props.canUnselect && <div className={'ts-dropdown__unselect-item'}
																			onClick={(e) => this.onSelected(undefined, e)}>{this.props.unselectLabel ? this.props.unselectLabel : 'Unselect'}</div>}
			<TS_Tree
				// The tree keeps an element per row. Another filter text gives other rows.
				key={this.state.filterText ?? ''}
				adapter={this.state.adapter}
				selectedItem={this.state.focusedItem}
				onNodeClicked={(path: string, item: ItemType) => this.onSelected(item)}
				className={'ts-dropdown__items'}
				scrollSelectedIntoView={true}
				containerRef={this.state.treeContainerRef}
			/>
		</LL_V_L>;
	};

	private renderSelectedItem = (selected?: ItemType) => {
		if (selected === undefined && !this.props.selectedItemRenderer)
			return <div className="ts-dropdown__placeholder">{this.props.placeholder || ''}</div>;

		let content: React.ReactNode;
		if (this.props.selectedItemRenderer)
			content = this.props.selectedItemRenderer(selected);
		else {
			const adapter = typeof this.props.adapter === 'function' ? this.props.adapter(this.state.filterText) : this.props.adapter;
			const Renderer = adapter.treeNodeRenderer;
			const node = {
				propKey: 'string',
				path: 'string',
				item: 'any',
				adapter: adapter,
				expandToggler: (e: React.MouseEvent, expxand?: boolean) => {
				},
				expandFromNode: voidFunction,
				onClick: (e: React.MouseEvent) => {
				},
				expanded: true,
				focused: false,
				selected: true
			};
			content = <Renderer item={selected} node={node}/>;
		}

		return <div className={'ts-dropdown__selected'} onContextMenu={this.props.onContextMenu}>{content}</div>;
	};

	private renderSelectedOrFilterInput = (): React.ReactNode => {
		if (!this.state.open || !this.hasSearch()) {
			return this.renderSelectedItem(this.state.selected);
		}

		return this.props.renderSearch!(this);
	};

	// ######################## To Remove ########################
	// TODO: THIS IS ALL DUPLICATE SHIT... DELETE ONCE TREE CAN PROPAGATE THE KEYBOARD EVENTS

	private addKeyboardListener = () => {
		const onKeyboardEventListener = this.inputKeyEventHandler;
		if (!onKeyboardEventListener)
			return;

		this.state.dropDownRef.current?.addEventListener('keydown', this.keyboardEventHandler);
	};

	private removeKeyboardListener = () => {
		const onKeyboardEventListener = this.inputKeyEventHandler;
		if (!onKeyboardEventListener)
			return;

		this.state.dropDownRef.current?.removeEventListener('keydown', this.keyboardEventHandler);
	};

	keyboardEventHandler = (e: KeyboardEvent) => this.state.dropDownRef.current && this.inputKeyEventHandler(e as unknown as React.KeyboardEvent, this.state.open && this.hasSearch());
}
