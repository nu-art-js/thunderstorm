import './TS_PopUp.scss';
import {_className, addWindowResizeListener, OnWindowResized, removeWindowResizeListener, stopPropagation} from '@nu-art/thunder-core';
import {resolveContent} from '@nu-art/ts-common';
import {TS_MouseInteractivity} from '../base/TS_MouseInteractivity.js';
import {Model_PopUp, mouseInteractivity_PopUp, PopUpListener} from '../types.js';
import {ModuleFE_MouseInteractivity} from '../ModuleFE_MouseInteractivity.js';
import {TS_Overlay} from '@nu-art/thunder-widgets';

export class TS_PopUp
	extends TS_MouseInteractivity<Model_PopUp>
	implements PopUpListener, OnWindowResized {

	private focusedBefore?: HTMLElement;

	__onWindowResized(): void {
		if (this.state.model)
			ModuleFE_MouseInteractivity.hide(mouseInteractivity_PopUp);
	}

	componentDidMount() {
		addWindowResizeListener(this);
		window.addEventListener('keydown', this.closeOnEscape, true);
	}

	componentWillUnmount() {
		removeWindowResizeListener(this);
		window.removeEventListener('keydown', this.closeOnEscape, true);
	}

	__onPopUpDisplay = (model?: Model_PopUp) => {
		const wasOpen = this.state.open;
		if (model?.focusContent && !wasOpen)
			this.focusedBefore = document.activeElement as HTMLElement;

		this.setState({model, open: !!model}, () => {
			if (model?.focusContent && !wasOpen)
				return this.ref.current?.focus({preventScroll: true});

			if (!model) {
				this.focusedBefore?.focus({preventScroll: true});
				this.focusedBefore = undefined;
			}
		});
	};

	/** Capture, so a dialog or a panel under the pop-up does not close with it. */
	private closeOnEscape = (e: KeyboardEvent) => {
		if (!this.state.open || e.key !== 'Escape')
			return;

		e.preventDefault();
		e.stopImmediatePropagation();
		ModuleFE_MouseInteractivity.hide(mouseInteractivity_PopUp);
	};

	render() {
		const {model, open} = this.state;

		if (!model || !open)
			return '';

		return <TS_Overlay
			className={_className('ts-popup', model.overlayClass)}
			showOverlay={open}
			onClickOverlay={(e) => {
				stopPropagation(e);
				if (!model.ignoreOverlayClick || !resolveContent(model?.ignoreOverlayClick))
					this.setState({open: false});
				ModuleFE_MouseInteractivity.hide(mouseInteractivity_PopUp);
			}}>
			<div
				className={_className('ts-popup__content', model.contentClass)}
				id={model.id}
				ref={this.ref}
				tabIndex={-1}
				role={model.role}
				aria-label={model.ariaLabel}
				data-testid={model['data-testid']}
				// Not the shared stopPropagation. That one cancels the click too, and a link or a checkbox in here would do nothing.
				onClick={e => e.stopPropagation()}
				onContextMenu={stopPropagation}
			>
				{resolveContent(model.content, () => this.forceUpdate())}
			</div>
		</TS_Overlay>;
	}
}
