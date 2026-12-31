import {TS_CollapsableContainerV2} from '../../main/collapsable-container/v2/TS_CollapsableContainerV2.js';

export default function EntryCollapsableV2() {
	return <TS_CollapsableContainerV2 headerRenderer={'Header v2'} containerRenderer={<button type={'button'}>Inside</button>}/>;
}
