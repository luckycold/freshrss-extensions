#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const REQUIRED_FIELDS = ['name', 'author', 'description', 'version', 'entrypoint', 'type'];
const VALID_TYPES = new Set(['user', 'system']);
const NON_RUNTIME_ROOT_FILES = new Set([
	'metadata.json',
	'README.md',
	'LICENSE',
	'package.json',
	'package-lock.json',
]);

function parseArgs(argv) {
	const args = { base: process.env.BASE_REF || null, head: null };
	for (let i = 0; i < argv.length; i += 1) {
		if (argv[i] === '--base' && argv[i + 1]) {
			args.base = argv[++i];
		} else if (argv[i] === '--head' && argv[i + 1]) {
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

function listTreeFiles(ref) {
	if (ref) {
		return git(['ls-tree', '-r', '--name-only', ref])
			.split('\n')
			.filter(Boolean);
	}
	const results = [];
	function walk(dir, rel) {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '__pycache__') {
				continue;
			}
			const fullPath = path.join(dir, entry.name);
			const relPath = rel ? `${rel}/${entry.name}` : entry.name;
			if (entry.isDirectory()) {
				walk(fullPath, relPath);
			} else if (entry.isFile()) {
				results.push(relPath);
			}
		}
	}
	walk(process.cwd(), '');
	return results;
}

function readTreeFile(ref, relPath) {
	if (ref) {
		try {
			return git(['show', `${ref}:${relPath}`]);
		} catch {
			return null;
		}
	}
	try {
		return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
	} catch {
		return null;
	}
}

function parseSemver(version) {
	if (typeof version !== 'string') {
		return null;
	}
	const match = SEMVER_RE.exec(version);
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compareSemver(a, b) {
	for (let i = 0; i < 3; i += 1) {
		if (a[i] !== b[i]) {
			return a[i] - b[i];
		}
	}
	return 0;
}

function isRuntimeExtensionFile(relPath) {
	const parts = relPath.split('/');
	if (parts.length < 2 || !parts[0].startsWith('xExtension-')) {
		return false;
	}
	if (parts[1] === 'tests') {
		return false;
	}
	if (parts.length === 2 && NON_RUNTIME_ROOT_FILES.has(parts[1])) {
		return false;
	}
	return true;
}

function main() {
	const { base, head } = parseArgs(process.argv.slice(2));
	const files = listTreeFiles(head);
	const extensions = new Set(
		files
			.map((file) => file.split('/')[0])
			.filter((top) => top.startsWith('xExtension-')),
	);

	const errors = [];
	const versionsByExtension = new Map();

	for (const ext of [...extensions].sort()) {
		const metaPath = `${ext}/metadata.json`;
		const rawMeta = readTreeFile(head, metaPath);
		if (rawMeta === null) {
			errors.push(`${metaPath}: missing metadata.json; add valid FreshRSS extension metadata.`);
			continue;
		}

		let meta;
		try {
			meta = JSON.parse(rawMeta);
		} catch (error) {
			errors.push(`${metaPath}: invalid JSON (${error.message}).`);
			continue;
		}

		for (const field of REQUIRED_FIELDS) {
			if (typeof meta[field] !== 'string' || meta[field].trim() === '') {
				errors.push(`${metaPath}: missing or empty required field "${field}".`);
			}
		}

		const semver = parseSemver(meta.version);
		if (!semver) {
			errors.push(`${metaPath}: "version" must be X.Y.Z semver (found ${JSON.stringify(meta.version)}).`);
		} else {
			versionsByExtension.set(ext, { raw: meta.version, tuple: semver });
		}

		if (typeof meta.type === 'string' && !VALID_TYPES.has(meta.type)) {
			errors.push(`${metaPath}: "type" must be "user" or "system" (found ${JSON.stringify(meta.type)}).`);
		}

		const phpPath = `${ext}/extension.php`;
		const phpSource = readTreeFile(head, phpPath);
		if (phpSource === null) {
			errors.push(`${phpPath}: missing extension entrypoint file.`);
		} else {
			if (typeof meta.entrypoint === 'string' && meta.entrypoint.trim() !== '') {
				const expectedClass = `${meta.entrypoint}Extension`;
				const classPattern = new RegExp(`\\bclass\\s+${expectedClass}\\s+extends\\s+Minz_Extension\\b`);
				if (!classPattern.test(phpSource)) {
					errors.push(
						`${phpPath}: must declare "class ${expectedClass} extends Minz_Extension" to match ${metaPath} entrypoint "${meta.entrypoint}".`,
					);
				}
			}

			const hardcodedUaMatch = phpSource.match(/CURLOPT_USERAGENT\s*=>\s*['"][^'"]*\/\d+\.\d+\.\d+['"]/);
			if (hardcodedUaMatch) {
				errors.push(
					`${phpPath}: hardcoded version in ${hardcodedUaMatch[0]}; derive the version from ${metaPath} instead so it cannot drift.`,
				);
			}
		}
	}

	const hardcodedVersionPatterns = [
		/assert\.equal\(\s*metadata\.version\s*,\s*['"]\d+\.\d+\.\d+['"]\s*\)/,
		/assert\.strictEqual\(\s*metadata\.version\s*,\s*['"]\d+\.\d+\.\d+['"]\s*\)/,
		/assertEqual\(\s*metadata\[['"]version['"]\]\s*,\s*['"]\d+\.\d+\.\d+['"]\s*\)/,
	];

	for (const relPath of files) {
		if (!/^xExtension-[^/]+\/tests\/.+\.(js|cjs|mjs|py|php)$/.test(relPath)) {
			continue;
		}
		const source = readTreeFile(head, relPath);
		if (source === null) {
			continue;
		}
		for (const pattern of hardcodedVersionPatterns) {
			const match = source.match(pattern);
			if (match) {
				errors.push(
					`${relPath}: hardcodes an exact metadata version (${match[0]}). Assert semver format (^\\d+\\.\\d+\\.\\d+$) instead so version bumps do not churn tests.`,
				);
			}
		}
	}

	if (base) {
		const diffArgs = head
			? ['diff', '--name-only', `${base}..${head}`]
			: ['diff', '--name-only', base];
		const changedFiles = git(diffArgs).split('\n').filter(Boolean);

		const runtimeChangesByExt = new Map();
		for (const relPath of changedFiles) {
			if (!isRuntimeExtensionFile(relPath)) {
				continue;
			}
			const ext = relPath.split('/')[0];
			if (!runtimeChangesByExt.has(ext)) {
				runtimeChangesByExt.set(ext, []);
			}
			runtimeChangesByExt.get(ext).push(relPath);
		}

		for (const [ext, changedRuntime] of [...runtimeChangesByExt.entries()].sort()) {
			const metaPath = `${ext}/metadata.json`;
			const baseRawMeta = readTreeFile(base, metaPath);
			if (baseRawMeta === null) {
				continue;
			}
			let baseMeta;
			try {
				baseMeta = JSON.parse(baseRawMeta);
			} catch {
				continue;
			}
			const baseSemver = parseSemver(baseMeta.version);
			const headInfo = versionsByExtension.get(ext);
			if (!baseSemver || !headInfo) {
				continue;
			}
			if (compareSemver(headInfo.tuple, baseSemver) <= 0) {
				errors.push(
					`${metaPath}: runtime files changed (${changedRuntime.join(', ')}) without incrementing version (base=${baseMeta.version}, current=${headInfo.raw}). Bump ${metaPath} so FreshRSS Extension Manager offers the update.`,
				);
			}
		}
	}

	if (errors.length > 0) {
		for (const error of errors) {
			console.error(`ERROR: ${error}`);
		}
		process.exit(1);
	}

	const scope = head ? head : 'working tree';
	const suffix = base ? ` (diffed against ${base})` : '';
	console.log(`PASS extension metadata checks (${extensions.size} extensions checked in ${scope}${suffix})`);
}

main();
