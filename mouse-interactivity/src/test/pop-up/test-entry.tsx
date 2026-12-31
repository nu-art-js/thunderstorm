import {Thunder} from '@nu-art/thunder-core';
import {createRoot} from 'react-dom/client';
import {ModuleFE_MouseInteractivity, TS_PopUp} from '../../main/index.js';

declare global {
	interface Window {
		TestReady?: boolean;
		EscapesSeenByThePage: number;
	}
}

new Thunder({configUrl: '/test-config.json'});

window.EscapesSeenByThePage = 0;
document.addEventListener('keydown', event => {
	if (event.key === 'Escape')
		window.EscapesSeenByThePage++;
});

const open = (focusContent: boolean) => ModuleFE_MouseInteractivity.showContent({
	id: 'menu',
	originPos: {x: 200, y: 200},
	modalPos: {x: 1, y: 1},
	content: <>
		<button type={'button'}>First item</button>
		<a href={'#visited'}>A link</a>
	</>,
	focusContent,
	role: 'dialog',
	ariaLabel: 'Items',
	'data-testid': 'items',
	contentClass: 'own-class',
});

createRoot(document.getElementById('test-root')!).render(<>
	<button type={'button'} onClick={() => open(false)}>Open</button>
	<button type={'button'} onClick={() => open(true)}>Open and focus</button>
	<TS_PopUp/>
</>);
window.TestReady = true;
