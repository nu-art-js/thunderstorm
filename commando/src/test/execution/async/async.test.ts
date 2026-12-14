import {TestModel} from '@nu-art/testalot';
import {DefaultTestProcessor, defaultTestProcessor, runSingleTestCase, TestCase_Error} from '@nu-art/testalot';
import {expect} from 'chai';
import {Commando_Basic, CommandoInteractive, ShellLogProcessor, SimpleTestCommando} from '../../_common.js';
import {ExpectedResult, Result_Raw, TestResult_CommandoOutput} from '../cases.js';
import {BadImplementationException, sleep, ThisShouldNotHappenException} from '@nu-art/ts-common';
import {___dirname} from '@nu-art/ts-common/esm';
import {spawn} from 'node:child_process';

const dirname = ___dirname(import.meta.url);
type Input = (commando: SimpleTestCommando, pidListener: (pid: number, signal: NodeJS.Signals) => Promise<void>) => (number | void);

let commando: SimpleTestCommando;
const logs: Result_Raw = {out: [], err: []};
const testAsync = async (input: Input): Promise<TestResult_CommandoOutput> => {
	return new Promise<TestResult_CommandoOutput>(resolve => {
		let counter = 0;
		let exitCode = -2;
		let maxCounter = 2;
		const logs: Result_Raw = {out: [], err: []};
		const logProcessor: ShellLogProcessor = (log, std) => {
			console.log(`GOT TO logProcessor:${std} - ${log}`);
			logs[std].push(log);
			return true;
		};

		function collectResult() {
			counter++;
			if (counter !== maxCounter)
				return;

			const result: TestResult_CommandoOutput = {
				out: logs.out.join('\n'),
				err: logs.err.join('\n'),
				exitCode
			};

			if (!result.out?.trim().length)
				delete result.out;

			if (!result.err?.trim().length)
				delete result.err;

			logs.out.length = 0;
			logs.err.length = 0;
			commando.removeLogProcessor(logProcessor);
			console.log('GOT TO collectResult');
			resolve(result);
		}

		maxCounter = input(commando, async (pid, signal) => {
			await commando.killSubprocess(pid, signal);
			console.log('GOT TO listener');
			collectResult();
		}) ?? 2;

		commando.addLogProcessor(logProcessor);

		return commando.execute((stdout, stderr, code) => {
				console.log('GOT TO execute');
				exitCode = code;
				collectResult();
			}
		);
	});
};

type TestCase_CommandoAsync = TestModel<Input, ExpectedResult>;

const testValidator: DefaultTestProcessor = async (promisedResult: Promise<TestResult_CommandoOutput>, expectedResult?: (ExpectedResult | (() => Promise<any>)), error?: TestCase_Error) => {
	if (typeof error === 'object')
		return expect(promisedResult).to.be.rejectedWith(error.expected);
	else if (!expectedResult)
		throw new BadImplementationException('MUST provide expectedResult or error');

	if (typeof expectedResult === 'function')
		return await (expectedResult as () => Promise<any>)();

	let actualResult: TestResult_CommandoOutput | undefined;
	try {
		actualResult = await promisedResult;
	} catch (e: any) {
		if (typeof error === 'function')
			return await error(e);

		if (!actualResult)
			throw new ThisShouldNotHappenException('how did we get to this state??');
	}

	if (!expectedResult)
		return;

	if (expectedResult.out instanceof RegExp)
		expect(actualResult.out).to.match(expectedResult.out);
	else if (typeof expectedResult.out === 'string')
		expect(actualResult.out).to.equal(expectedResult.out);
	else
		expect(actualResult.out).to.be.undefined;

	if (expectedResult.err instanceof RegExp)
		expect(actualResult.err).to.match(expectedResult.err);
	else if (typeof expectedResult.err === 'string')
		expect(actualResult.err).to.equal(expectedResult.err);
	else
		expect(actualResult.err).to.be.undefined;

	if ('exitCode' in expectedResult)
		expect(actualResult.exitCode).to.equal(expectedResult.exitCode);

};
const runTestCase = (testCase: TestCase_CommandoAsync, processor?: typeof defaultTestProcessor) => () => runSingleTestCase(testAsync, testCase, processor);

describe('Commando - Async Execution', () => {
	before(() => {
		commando = CommandoInteractive.create(Commando_Basic);
		commando.addLogProcessor((log, std) => {
			logs[std].push(log);
			return true;
		});
	});
	it('Run file async', runTestCase({
		description: 'Run file async',
		input: (commando) => {
			commando.appendAsync(`bash ${dirname}/sleep-script-2s.sh`);
			return 1;
		},
		result: {
			out: 'Start\nEnd',
			exitCode: 0
		},
	})).timeout(5000);

	it('Run file async, and SIGINT the process', runTestCase({
		description: 'Run file async, and SIGINT the process',
		input: (commando, pidListener) => {
			commando.appendAsync(`bash ${dirname}/sleep-script-2s.sh`, async pid => {
					await sleep(1000);
					await pidListener(pid, 'SIGINT');
				}
			);
		},
		result: {
			out: 'Start\nCaught SIGINT (2)',
			exitCode: 2
		},
	})).timeout(5000);

	it('Run file async, and SIGTERM the process', runTestCase({
		description: 'Run file async, and SIGTERM the process',
		input: (commando, pidListener) => {
			commando.appendAsync(`bash ${dirname}/sleep-script-2s.sh`, async pid => {
					await sleep(1000);
					await pidListener(pid, 'SIGTERM');
				}
			);
		},
		result: {
			out: 'Start\nCaught SIGTERM (15)',
			exitCode: 15
		},
	})).timeout(5000);

	it('Run file async, and SIGKILL the process', runTestCase({
		description: 'Run file async, and SIGKILL the process',
		input: (commando, pidListener) => {
			commando.appendAsync(`bash ${dirname}/sleep-script-2s.sh`, async pid => {
					await sleep(1000);
					await pidListener(pid, 'SIGKILL');
				}
			);
		},
		result: {
			err: /\/bin\/bash: line.*Killed/,
			out: 'Start',
			exitCode: 137
		},
	}, testValidator)).timeout(5000);

	it('Run file async with small sleeps, and kill the process', runTestCase({
		description: 'Run file async with small sleeps, and kill the process',
		input: (commando, pidListener) => {
			commando.appendAsync(`bash ${dirname}/sleep-script-50x0.2.sh`, async pid => {
					await sleep(1000);
					await pidListener(pid, 'SIGTERM');
				}
			);
		},
		result: {
			out: 'Start\nCaught SIGTERM (15)',
		},
	}, testValidator)).timeout(5000);

	it('Run file async with small sleeps, and kill wrong process', runTestCase({
		description: 'Run file async with small sleeps, and kill wrong process',
		input: (commando, pidListener) => {
			commando.appendAsync(`bash ${dirname}/sleep-script-2s.sh`, async () => {
					const ghost = spawn('true');
					const deadPid = await new Promise<number>((resolve, reject) => {
						ghost.once('exit', () => resolve(ghost.pid!));
						ghost.once('error', reject);
					});
					if (commando.isAlive(deadPid))
						throw new ThisShouldNotHappenException(`pid ${deadPid} still alive after exit`);
					await pidListener(deadPid, 'SIGTERM');
				}
			);
		},
		result: {
			out: 'Start\nEnd',
		},
	}, testValidator)).timeout(5000);


	it('releases grandchildren after the command exits', async () => {
		const {existsSync, readFileSync, unlinkSync} = await import('node:fs');
		const pidFile = `/tmp/commando-orphan-${process.pid}.pid`;
		if (existsSync(pidFile))
			unlinkSync(pidFile);

		const command = `node -e 'const fs=require("fs"); const {spawn}=require("child_process"); const c=spawn("sleep",["30"],{stdio:"ignore"}); fs.writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); setTimeout(()=>process.exit(0),200)'`;
		const result = await commando.appendAsync(command).execute((stdout, stderr, exitCode) => ({stdout, stderr, exitCode}));
		expect(result.exitCode).to.equal(0);

		const pid = Number(readFileSync(pidFile, 'utf8'));
		let alive = true;
		try {
			process.kill(pid, 0);
		} catch {
			alive = false;
		}
		expect(alive, `grandchild ${pid} still running`).to.equal(false);
	}).timeout(5000);

	after(async () => {
		await commando.kill('SIGKILL');
	});
});
