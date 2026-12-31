import {TS_Tabs} from '../../main/tabs/v1/TS_Tabs.js';

export default function EntryTabsKeyboard() {
	return <TS_Tabs ariaLabel={'Pages'} tabs={[
		{uid: 'tab1', title: 'Tab 1', content: 'Content 1', className: 'own-class', 'data-testid': 'first-tab'},
		{uid: 'tab2', title: 'Tab 2', content: 'Content 2', disabled: true},
		{uid: 'tab3', title: 'Tab 3', content: 'Content 3'},
	]}/>;
}
