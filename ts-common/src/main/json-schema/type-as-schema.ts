/*
 * ts-common — Parse the TypeScript type notation printed by schemaAsType
 * Copyright (C) 2026 Adam van der Kruk aka TacB0sS
 * Licensed under the Apache License, Version 2.0
 */

import {JsonSchemaException, validateJsonSchema, type JsonSchemaDocument} from './validate-json-schema.js';

type SchemaNode = {
	type: string;
	description?: string;
	enum?: (string | number | boolean)[];
	properties?: Record<string, SchemaNode>;
	required?: string[];
	items?: SchemaNode;
	additionalProperties?: boolean;
	minLength?: number;
	maxLength?: number;
	pattern?: string;
};

function fail(message: string): never {
	throw new JsonSchemaException('schema', message);
}

const applyNotes = (node: SchemaNode, comment: string | undefined): SchemaNode => {
	if (!comment?.trim())
		return node;

	let text = comment.trim();
	if (node.type === 'string') {
		const patternAt = text.lastIndexOf(', pattern ');
		if (patternAt >= 0) {
			node.pattern = text.slice(patternAt + ', pattern '.length);
			text = text.slice(0, patternAt).trim();
		} else if (/^pattern\s+\S/.test(text)) {
			node.pattern = text.slice('pattern '.length);
			text = '';
		}
		text = takeLength(text, 'maxLength', node);
		text = takeLength(text, 'minLength', node);
	}
	if (node.type === 'number' && (text === 'integer' || text.endsWith(', integer'))) {
		node.type = 'integer';
		text = text === 'integer' ? '' : text.slice(0, -', integer'.length).trim();
	}
	if (text)
		node.description = text;
	return node;
};

const takeLength = (text: string, key: 'minLength' | 'maxLength', node: SchemaNode): string => {
	const suffix = text.match(new RegExp(`,\\s*${key}\\s+(\\d+)$`));
	if (suffix?.index !== undefined) {
		node[key] = Number(suffix[1]);
		return text.slice(0, suffix.index).trim();
	}
	const sole = text.match(new RegExp(`^${key}\\s+(\\d+)$`));
	if (sole) {
		node[key] = Number(sole[1]);
		return '';
	}
	return text;
};

const assertStored = (node: SchemaNode, label: string): void => {
	if (node.type === 'unknown')
		fail(`${label} is not a field type. An open map is [key: string]: unknown.`);
	if (node.type === 'array' && node.items)
		assertStored(node.items, `${label}[]`);
	if (node.type === 'object' && node.properties) {
		for (const [key, child] of Object.entries(node.properties))
			assertStored(child, key);
	}
};

class Reader {
	private i = 0;

	constructor(private readonly source: string) {
	}

	parseDocument(): SchemaNode {
		const comment = this.readLeadingComments();
		this.expectIdent('type');
		this.readIdent();
		this.expect('=');
		const node = applyNotes(this.parseType(), comment);
		this.expect(';');
		this.skipWs();
		if (!this.eof())
			fail(`unexpected text after the type near "${this.snippet()}"`);
		assertStored(node, 'schema');
		return node;
	}

	private eof(): boolean {
		return this.i >= this.source.length;
	}

	private peek(): string {
		return this.source[this.i] ?? '';
	}

	private snippet(): string {
		return this.source.slice(this.i, this.i + 24).replace(/\s+/g, ' ');
	}

	private skipWs(): void {
		while (/\s/.test(this.peek()))
			this.i++;
	}

	private skipSpaces(): void {
		while (this.peek() === ' ' || this.peek() === '\t' || this.peek() === '\r')
			this.i++;
	}

	private expect(token: string): void {
		this.skipWs();
		if (!this.source.startsWith(token, this.i))
			fail(`expected ${token} near "${this.snippet()}"`);
		this.i += token.length;
	}

	private expectIdent(expected: string): void {
		this.skipWs();
		const ident = this.readIdent();
		if (ident !== expected)
			fail(`expected ${expected} near "${ident}"`);
	}

	private readIdent(): string {
		this.skipWs();
		if (!/[A-Za-z_$]/.test(this.peek()))
			fail(`expected a name near "${this.snippet()}"`);
		const start = this.i;
		this.i++;
		while (/[A-Za-z0-9_$]/.test(this.peek()))
			this.i++;
		return this.source.slice(start, this.i);
	}

	private readJsonString(): string {
		const start = this.i;
		if (this.peek() !== '"')
			fail(`expected a string near "${this.snippet()}"`);
		this.i++;
		while (!this.eof()) {
			const ch = this.peek();
			if (ch === '\\') {
				this.i += 2;
				continue;
			}
			if (ch === '"') {
				this.i++;
				try {
					return JSON.parse(this.source.slice(start, this.i)) as string;
				} catch {
					fail('a string literal is not valid JSON');
				}
			}
			if (ch === '\n')
				fail('a string literal does not contain a raw newline');
			this.i++;
		}
		fail('unterminated string');
	}

	private readNumber(): number {
		const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(this.source.slice(this.i));
		if (!match)
			fail(`expected a number near "${this.snippet()}"`);
		this.i += match[0].length;
		const value = Number(match[0]);
		if (!Number.isFinite(value))
			fail(`expected a finite number near "${match[0]}"`);
		return value;
	}

	private readLineComment(): string {
		if (!(this.peek() === '/' && this.source[this.i + 1] === '/'))
			fail('expected a // comment');
		this.i += 2;
		const start = this.i;
		while (!this.eof() && this.peek() !== '\n')
			this.i++;
		return this.source.slice(start, this.i).trim();
	}

	private readLeadingComments(): string | undefined {
		const lines: string[] = [];
		while (true) {
			this.skipWs();
			if (this.peek() === '/' && this.source[this.i + 1] === '/')
				lines.push(this.readLineComment());
			else
				break;
		}
		const text = lines.join(' ').trim();
		return text || undefined;
	}

	private readInlineComment(): string | undefined {
		this.skipSpaces();
		if (this.peek() === '/' && this.source[this.i + 1] === '/')
			return this.readLineComment();
		return undefined;
	}

	private readKey(): string {
		this.skipWs();
		if (this.peek() === '"')
			return this.readJsonString();
		return this.readIdent();
	}

	private readLiteral(): string | number | boolean {
		this.skipWs();
		const ch = this.peek();
		if (ch === '"')
			return this.readJsonString();
		if (ch === '-' || /[0-9]/.test(ch))
			return this.readNumber();
		const ident = this.readIdent();
		if (ident === 'true')
			return true;
		if (ident === 'false')
			return false;
		fail(`expected a literal near "${ident}"`);
	}

	private parseUnion(): SchemaNode {
		const values: (string | number | boolean)[] = [];
		while (true) {
			values.push(this.readLiteral());
			this.skipWs();
			if (this.peek() !== '|')
				break;
			this.i++;
		}
		const kinds = new Set(values.map(value => typeof value));
		if (kinds.size !== 1)
			fail('an enum is one type of literal');
		const type = typeof values[0] === 'string' ? 'string' : typeof values[0] === 'boolean' ? 'boolean' : 'number';
		return {type, enum: values};
	}

	private wrapArrays(node: SchemaNode): SchemaNode {
		while (true) {
			this.skipWs();
			if (!(this.peek() === '[' && this.source[this.i + 1] === ']'))
				return node;
			this.i += 2;
			node = {type: 'array', items: node};
		}
	}

	private parseRecord(): SchemaNode {
		this.expect('<');
		if (this.readIdent() !== 'string')
			fail('an open map is Record<string, unknown>');
		this.expect(',');
		if (this.readIdent() !== 'unknown')
			fail('an open map is Record<string, unknown>');
		this.expect('>');
		return {type: 'object', properties: {}, additionalProperties: true};
	}

	private parseIndex(comment: string | undefined): void {
		this.expect('[');
		if (this.readIdent() !== 'key')
			fail('an open map is [key: string]: unknown');
		this.expect(':');
		if (this.readIdent() !== 'string')
			fail('an open map is [key: string]: unknown');
		this.expect(']');
		this.expect(':');
		const value = this.parseType();
		this.expect(';');
		const inline = this.readInlineComment();
		if (comment || inline)
			fail('an open map does not take a comment. Describe the object, or a named field.');
		if (value.type !== 'unknown' || Object.keys(value).length !== 1)
			fail('an open map is [key: string]: unknown');
	}

	private parseObject(): SchemaNode {
		this.expect('{');
		const properties: Record<string, SchemaNode> = {};
		const required: string[] = [];
		let open = false;
		while (true) {
			const comment = this.readLeadingComments();
			if (this.peek() === '}') {
				if (comment)
					fail('a comment is not attached to a field');
				this.i++;
				break;
			}
			if (this.peek() === '[') {
				if (open)
					fail('an object has one open map');
				this.parseIndex(comment);
				open = true;
				this.skipWs();
				if (this.peek() === ',')
					this.i++;
				continue;
			}
			const key = this.readKey();
			this.skipWs();
			const optional = this.peek() === '?';
			if (optional)
				this.i++;
			this.expect(':');
			let field = this.parseType();
			this.expect(';');
			const inline = this.readInlineComment();
			if (comment && inline)
				fail(`${key} has a comment above the field and on its line`);
			field = applyNotes(field, inline ?? comment);
			if (key in properties)
				fail(`duplicate field ${key}`);
			properties[key] = field;
			if (!optional)
				required.push(key);
			this.skipWs();
			if (this.peek() === ',')
				this.i++;
		}
		const node: SchemaNode = {type: 'object', properties};
		if (required.length > 0)
			node.required = required;
		if (open)
			node.additionalProperties = true;
		return node;
	}

	private parseType(): SchemaNode {
		this.skipWs();
		const ch = this.peek();
		if (ch === '{')
			return this.wrapArrays(this.parseObject());
		if (ch === '"' || ch === '-' || /[0-9]/.test(ch))
			return this.wrapArrays(this.parseUnion());
		const ident = this.readIdent();
		if (ident === 'true' || ident === 'false') {
			this.i -= ident.length;
			return this.wrapArrays(this.parseUnion());
		}
		if (ident === 'Array') {
			this.expect('<');
			const items = this.parseType();
			this.expect('>');
			return this.wrapArrays({type: 'array', items});
		}
		if (ident === 'Record')
			return this.wrapArrays(this.parseRecord());
		if (ident === 'string' || ident === 'number' || ident === 'boolean' || ident === 'unknown')
			return this.wrapArrays({type: ident});
		fail(`unknown type ${ident}`);
	}
}

/** Inverse of schemaAsType. A collection schema still has to be an object; the caller checks that. */
export const typeAsSchema = (source: string): JsonSchemaDocument => {
	if (typeof source !== 'string' || source.trim().length === 0)
		fail('schema is a TypeScript type. Write type Name = { field: string; // what it means };');

	return validateJsonSchema(new Reader(source).parseDocument());
};
