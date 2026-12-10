#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';

const SOURCE_RE = /^xExtension-[^/]+\/.+\.php$/;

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
	return childProcess.execFileSync('git', gitArgs, { encoding: 'utf8' });
}

function listPhpFiles(head) {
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

function main() {
	const { head } = parseArgs(process.argv.slice(2));
	const files = listPhpFiles(head).sort();
	const errors = [];

	for (const relPath of files) {
		const source = readSource(head, relPath);
		if (source === null) {
			continue;
		}
		if (source.includes('/var/www/FreshRSS')) {
			errors.push(
				`${relPath}: hardcoded FreshRSS path /var/www/FreshRSS. Read the checkout from getenv('FRESHRSS_PATH') and require that path's cli/_cli.php.`,
			);
		}
		if (/cliInitUser\s*\(\s*['"]/.test(source)) {
			errors.push(
				`${relPath}: cliInitUser() is called with a string literal. Read the account from getenv('FRESHRSS_USER') so the test is not pinned to one install.`,
			);
		}
	}

	if (errors.length > 0) {
		for (const error of errors) {
			console.error(`ERROR: ${error}`);
		}
		process.exit(1);
	}

	const scope = head ? head : 'working tree';
	console.log(`PASS install binding checks (${files.length} PHP files in ${scope})`);
}

main();
