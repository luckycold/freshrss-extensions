#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';

const PER_EXTENSION_PACKAGE = /^xExtension-[^/]+\/package(?:-lock)?\.json$/;

function parseArgs(argv) {
	const args = { head: null };
	for (let i = 0; i < argv.length; i += 1) {
		if (argv[i] === '--head' && argv[i + 1]) {
			args.head = argv[++i];
		} else {
			throw new Error(`Unknown argument: ${argv[i]}`);
		}
	}
	return args;
}

function git(gitArgs) {
	return childProcess.execFileSync('git', gitArgs, {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe'],
	});
}

function listFiles(head) {
	if (head) {
		return git(['ls-tree', '-r', '--name-only', head]).split('\n').filter(Boolean);
	}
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
	visit('.', '');
	return results;
}

function readText(head, relPath) {
	if (head) {
		try {
			return git(['show', `${head}:${relPath}`]);
		} catch {
			return null;
		}
	}
	try {
		return fs.readFileSync(relPath, 'utf8');
	} catch {
		return null;
	}
}

function main() {
	const { head } = parseArgs(process.argv.slice(2));
	const files = listFiles(head);
	const errors = [];

	for (const relPath of files.filter((file) => PER_EXTENSION_PACKAGE.test(file)).sort()) {
		errors.push(
			`${relPath}: Node dependencies belong in the root package.json. Delete this per-extension package file so lockfiles cannot drift (Entry Click Swap pinned nwsapi 2.2.24 while Feeds Before Back pinned nwsapi 2.2.28).`,
		);
	}

	const rootPackage = readText(head, 'package.json');
	if (rootPackage === null) {
		errors.push('package.json: missing at the repo root. Declare jsdom once there.');
	} else {
		let parsed;
		try {
			parsed = JSON.parse(rootPackage);
		} catch (error) {
			errors.push(`package.json: invalid JSON (${error.message}).`);
			parsed = null;
		}
		if (parsed && parsed.devDependencies?.jsdom == null) {
			errors.push('package.json: jsdom must be a root devDependency. Do not add another copy under xExtension-*.');
		}
	}

	if (!files.includes('package-lock.json')) {
		errors.push('package-lock.json: missing at the repo root. Commit the single lockfile from the root npm install.');
	}

	if (errors.length > 0) {
		for (const error of errors) {
			console.error(`ERROR: ${error}`);
		}
		process.exit(1);
	}

	const scope = head ? head : 'working tree';
	console.log(`PASS node dependency checks (${scope})`);
}

main();
