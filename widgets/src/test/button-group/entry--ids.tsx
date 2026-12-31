import * as React from 'react';
import {TS_ButtonGroup} from '../../main/button-group/TS_ButtonGroup.js';

const buttons = [{key: 'left', label: 'Left'}, {key: 'right', label: 'Right'}];

export default function EntryButtonGroupIds() {
	return (
		<>
			<TS_ButtonGroup id="first" direction="horizontal" controlled={true} buttons={buttons} clickCallback={() => {}} selectedKey="left" data-testid="first-group"/>
			<TS_ButtonGroup direction="horizontal" controlled={true} buttons={buttons} clickCallback={() => {}} selectedKey="left" data-testid="default-group"/>
		</>
	);
}
