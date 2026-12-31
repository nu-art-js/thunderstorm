import * as React from 'react';
import {ModuleFE_Dialog} from '../../main/dialog/ModuleFE_Dialog.js';
import {TS_Dialog} from '../../main/dialog/TS_Dialog.js';
import {TS_DialogOverlay} from '../../main/dialog/TS_DialogOverlay.js';

class LinkDialog
	extends TS_Dialog {

	protected renderBody = () => <a data-testid="dialog-link" href="/src/test/opened.html" target="_blank" rel="noreferrer">Open</a>;
}

export default function EntryDialogLink() {
	return <div>
		<button data-testid="dialog-open-trigger" onClick={() => ModuleFE_Dialog.show({content: <LinkDialog dialogId="link-dialog"/>})}>Open Dialog</button>
		<TS_DialogOverlay/>
	</div>;
}
