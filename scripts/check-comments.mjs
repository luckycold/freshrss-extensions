#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';

const SOURCE_RE = /^xExtension-[^/]+\/.+\.(js|cjs|mjs|css|php|phtml)$/;
const REGEX_BEFORE = new Set([
	'(', '[', '{', ',', ';', '!', '&', '|', '?', ':', '=', '+', '-', '*', '%', '~', '^', '<', '>',
	'return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'of', 'instanceof', 'else', 'do',
	'await', 'yield', '&&', '||',
]);

function parseArgs(argv) {
	const args = { head: null, write: false };
	for (let i = 0; i < argv.length; i += 1) {
		if (argv[i] === '--head' && argv[i + 1]) {
			args.head = argv[++i];
		} else if (argv[i] === '--write') {
			args.write = true;
		} else {
			throw new Error(`Unknown argument: ${argv[i]}`);
		}
	}
	if (args.write && args.head) {
		throw new Error('--write checks the working tree; do not pass --head');
	}
	return args;
}

function git(gitArgs) {
	return childProcess.execFileSync('git', gitArgs, { encoding: 'utf8' });
}

function listSourceFiles(head) {
	const files = head
		? git(['ls-tree', '-r', '--name-only', head]).split('\n')
		: walk('.');
	return files.filter((file) => SOURCE_RE.test(file));
}

function walk(dir) {
	const results = [];
	function visit(current, rel) {
		for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
			if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '__pycache__') {
				continue;
			}
			const relPath = rel ? `${rel}/${entry.name}` : entry.name;
			const fullPath = path.join(current, entry.name);
			if (entry.isDirectory()) {
				visit(fullPath, relPath);
			} else if (entry.isFile()) {
				results.push(relPath);
			}
		}
	}
	visit(dir, '');
	return results;
}

function readSource(head, relPath) {
	if (head) {
		try {
			return git(['show', `${head}:${relPath}`]);
		} catch {
			return null;
		}
	}
	return fs.readFileSync(relPath, 'utf8');
}

function languageOf(relPath) {
	if (relPath.endsWith('.css')) {
		return 'css';
	}
	if (relPath.endsWith('.php') || relPath.endsWith('.phtml')) {
		return 'php';
	}
	return 'js';
}

function previousToken(source, index) {
	let i = index - 1;
	while (i >= 0 && /[\s]/.test(source[i])) {
		i -= 1;
	}
	if (i < 0) {
		return '';
	}
	if (source[i] === '&' && source[i - 1] === '&') {
		return '&&';
	}
	if (source[i] === '|' && source[i - 1] === '|') {
		return '||';
	}
	if (/[A-Za-z0-9_$]/.test(source[i])) {
		const end = i;
		while (i >= 0 && /[A-Za-z0-9_$]/.test(source[i])) {
			i -= 1;
		}
		return source.slice(i + 1, end + 1);
	}
	return source[i];
}

function isTypeDocblock(text) {
	if (!text.startsWith('/**') || !text.endsWith('*/')) {
		return false;
	}
	const lines = text
		.slice(3, -2)
		.split('\n')
		.map((line) => line.trim().replace(/^\*\s?/, '').trim())
		.filter((line) => line !== '');
	return lines.length > 0 && lines.every((line) => line.startsWith('@'));
}

function findComments(source, language) {
	const comments = [];
	let i = 0;
	let state = 'code';
	const interpolation = [];

	function push(start, end) {
		comments.push({ start, end, text: source.slice(start, end) });
	}

	while (i < source.length) {
		const c = source[i];
		const next = source[i + 1];

		if (state === 'line') {
			if (c === '\n') {
				state = 'code';
			}
			i += 1;
			continue;
		}

		if (state === 'block') {
			if (c === '*' && next === '/') {
				i += 2;
				state = 'code';
				continue;
			}
			i += 1;
			continue;
		}

		if (state === 'sq' || state === 'dq') {
			const quote = state === 'sq' ? "'" : '"';
			if (language === 'php' && state === 'sq') {
				if (c === '\\' && (next === '\\' || next === "'")) {
					i += 2;
					continue;
				}
				if (c === "'") {
					state = 'code';
				}
				i += 1;
				continue;
			}
			if (c === '\\') {
				i += 2;
				continue;
			}
			if (c === quote) {
				state = 'code';
			}
			i += 1;
			continue;
		}

		if (state === 'tpl') {
			if (c === '\\') {
				i += 2;
				continue;
			}
			if (c === '`') {
				state = 'code';
				i += 1;
				continue;
			}
			if (c === '$' && next === '{') {
				interpolation.push(0);
				state = 'code';
				i += 2;
				continue;
			}
			i += 1;
			continue;
		}

		if (state === 'regex') {
			if (c === '\\') {
				i += 2;
				continue;
			}
			if (c === '[') {
				state = 'regex-class';
				i += 1;
				continue;
			}
			if (c === '\n') {
				state = 'code';
				continue;
			}
			if (c === '/') {
				state = 'code';
			}
			i += 1;
			continue;
		}

		if (state === 'regex-class') {
			if (c === '\\') {
				i += 2;
				continue;
			}
			if (c === '\n') {
				state = 'code';
				continue;
			}
			if (c === ']') {
				state = 'regex';
			}
			i += 1;
			continue;
		}

		if (interpolation.length > 0 && c === '{') {
			interpolation[interpolation.length - 1] += 1;
			i += 1;
			continue;
		}
		if (interpolation.length > 0 && c === '}') {
			if (interpolation[interpolation.length - 1] === 0) {
				interpolation.pop();
				state = 'tpl';
			} else {
				interpolation[interpolation.length - 1] -= 1;
			}
			i += 1;
			continue;
		}

		if (c === "'" && language !== 'css') {
			state = 'sq';
			i += 1;
			continue;
		}
		if (c === '"' || (language === 'css' && c === "'")) {
			state = c === '"' ? 'dq' : 'sq';
			i += 1;
			continue;
		}
		if (language === 'js' && c === '`') {
			state = 'tpl';
			i += 1;
			continue;
		}
		if (c === '/' && next === '/') {
			if (language === 'css') {
				i += 1;
				continue;
			}
			const start = i;
			i += 2;
			while (i < source.length && source[i] !== '\n') {
				i += 1;
			}
			push(start, i);
			continue;
		}
		if (c === '/' && next === '*') {
			const start = i;
			i += 2;
			while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
				i += 1;
			}
			i = Math.min(source.length, i + 2);
			push(start, i);
			continue;
		}
		if (language === 'js' && c === '/' && REGEX_BEFORE.has(previousToken(source, i))) {
			state = 'regex';
			i += 1;
			continue;
		}
		i += 1;
	}

	return comments;
}

function removalRange(source, comment) {
	const lineStart = source.lastIndexOf('\n', comment.start - 1) + 1;
	let lineEnd = source.indexOf('\n', comment.end);
	if (lineEnd === -1) {
		lineEnd = source.length;
	} else {
		lineEnd += 1;
	}
	const before = source.slice(lineStart, comment.start);
	const after = source.slice(comment.end, lineEnd === source.length ? source.length : lineEnd - 1);
	if (before.trim() === '' && after.trim() === '') {
		return [lineStart, lineEnd];
	}
	let start = comment.start;
	if (source[start - 1] === ' ' || source[start - 1] === '\t') {
		start -= 1;
	}
	return [start, comment.end];
}

function stripComments(source, language) {
	const removable = findComments(source, language).filter((comment) => !isTypeDocblock(comment.text));
	if (removable.length === 0) {
		return source;
	}
	const ranges = removable.map((comment) => removalRange(source, comment)).sort((a, b) => b[0] - a[0]);
	let result = source;
	for (const [start, end] of ranges) {
		result = result.slice(0, start) + result.slice(end);
	}
	return result;
}

function lineOf(source, index) {
	let line = 1;
	for (let i = 0; i < index && i < source.length; i += 1) {
		if (source[i] === '\n') {
			line += 1;
		}
	}
	return line;
}

function snippet(text) {
	const line = text.split('\n')[0].trim();
	return line.length > 80 ? `${line.slice(0, 77)}...` : line;
}

function main() {
	const { head, write } = parseArgs(process.argv.slice(2));
	const files = listSourceFiles(head).sort();
	const errors = [];

	for (const relPath of files) {
		const source = readSource(head, relPath);
		if (source === null) {
			continue;
		}
		const language = languageOf(relPath);
		const comments = findComments(source, language).filter((comment) => !isTypeDocblock(comment.text));
		if (write && comments.length > 0) {
			fs.writeFileSync(relPath, stripComments(source, language));
		}
		for (const comment of comments) {
			errors.push(
				`${relPath}:${lineOf(source, comment.start)}: delete this comment (${snippet(comment.text)}). If it encodes a constraint, put that constraint in a test, a named constant, or the extension README.`,
			);
		}
	}

	if (errors.length > 0 && !write) {
		for (const error of errors) {
			console.error(`ERROR: ${error}`);
		}
		process.exit(1);
	}

	const scope = head ? head : 'working tree';
	console.log(`PASS no restating comments (${files.length} source files in ${scope})`);
}

main();
