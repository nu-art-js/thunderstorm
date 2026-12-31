import {useState} from 'react';
import {Filter} from '@nu-art/ts-common';
import {SimpleListAdapter} from '../../main/adapter/Adapter.js';
import {TS_DropDown} from '../../main/adapter/dropdown/v1/TS_DropDown.js';

const fruits = SimpleListAdapter(['Apple', 'Banana', 'Cherry'], props => <span>{props.item}</span>);
const filter = new Filter<string>(item => [item]);

const Fruit = (props: {id: string; filter?: Filter<string>; disabled?: boolean}) => {
	const [selected, setSelected] = useState('Banana');
	return <TS_DropDown<string>
		adapter={fruits}
		selected={selected}
		onSelected={setSelected}
		tabIndex={0}
		focusSelectedOnOpen={true}
		filter={props.filter}
		disabled={props.disabled}
		data-testid={props.id}
	/>;
};

export default function EntryDropDownKeyboard() {
	return <>
		<Fruit id={'plain'}/>
		<Fruit id={'filtered'} filter={filter}/>
		<Fruit id={'disabled'} disabled={true}/>
		<button type={'button'}>After</button>
	</>;
}
