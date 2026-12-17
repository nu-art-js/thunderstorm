/*
 * @nu-art/ts-messaging-frontend — Icons for the message action bar
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

const stroke = {
	width: 26,
	height: 26,
	viewBox: '0 0 24 24',
	fill: 'none',
	stroke: 'currentColor',
	strokeWidth: 2.2,
	strokeLinecap: 'round' as const,
	strokeLinejoin: 'round' as const,
	'aria-hidden': true as const,
};

export const Icon_AddEmoji = () =>
	<svg {...stroke}>
		<circle cx={'10'} cy={'11'} r={'7'}/>
		<path d={'M7.2 12.2c.6.9 1.6 1.4 2.8 1.4s2.2-.5 2.8-1.4'}/>
		<path d={'M8 9.5h.01M12 9.5h.01'}/>
		<path d={'M17 5v6M14 8h6'}/>
	</svg>;

export const Icon_Reply = () =>
	<svg {...stroke}>
		<path d={'M9 8 4 12l5 4'}/>
		<path d={'M4 12h9a6 6 0 0 1 6 6'}/>
	</svg>;

export const Icon_Copy = () =>
	<svg {...stroke}>
		<rect x={'8'} y={'8'} width={'12'} height={'12'} rx={'2'}/>
		<path d={'M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2'}/>
	</svg>;
