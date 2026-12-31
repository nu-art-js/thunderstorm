import {TS_Table} from '../../main/table/v1/TS_Table.js';

type Row = {name: string; likes?: number; views?: number};

export default function EntryTableColSpan() {
	return <TS_Table<Row>
		header={['name', 'likes', 'views']}
		rows={[{name: 'Shares', likes: 1, views: 2}, {name: 'Shares nothing'}]}
		cellRenderer={(prop, row) => row.likes === undefined && prop === 'likes' ? 'Not shared' : row[prop]}
		td={(row, _index, prop) => row.likes !== undefined || prop === 'name' ? {} : prop === 'likes' ? {colSpan: 2} : null}
	/>;
}
