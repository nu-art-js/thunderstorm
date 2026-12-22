import {TS_Input} from '../../main/input/v1/TS_Input.js';

export default function EntryInputV1() {
	return (
		<div data-testid="input-v1-container">
			<label htmlFor="input-v1">Input v1</label>
			<TS_Input id="input-v1" type="text" placeholder="v1"/>
		</div>
	);
}
