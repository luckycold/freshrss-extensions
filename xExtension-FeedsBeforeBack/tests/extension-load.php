<?php

declare(strict_types=1);

$freshRss = getenv('FRESHRSS_PATH');
if (!is_string($freshRss) || $freshRss === '' || !is_file($freshRss . '/cli/_cli.php')) {
	fwrite(STDERR, "FAIL set FRESHRSS_PATH to a FreshRSS checkout (cli/_cli.php was not found)\n");
	exit(1);
}
require $freshRss . '/cli/_cli.php';

$user = getenv('FRESHRSS_USER');
if (!is_string($user) || $user === '') {
	fwrite(STDERR, "FAIL set FRESHRSS_USER to the FreshRSS account these tests should load\n");
	exit(1);
}
cliInitUser($user);
$root = dirname(__DIR__);
if (!is_file($root . '/extension.php') || !is_file($root . '/metadata.json')) {
	fwrite(STDERR, "FAIL extension bootstrap files are missing\n");
	exit(1);
}
require_once $root . '/extension.php';
$metadata = json_decode((string) file_get_contents($root . '/metadata.json'), true, 16, JSON_THROW_ON_ERROR);
$metadata['path'] = $root;
$extension = new FeedsBeforeBackExtension($metadata);
$extension->init();
$scripts = FreshRSS_View::headScript();
$expected = 'xExtension-FeedsBeforeBack%2Fstatic%2Ffeeds-before-back.js';
if (!str_contains($scripts, $expected)) {
	fwrite(STDERR, "FAIL browser script was not registered\n");
	exit(1);
}
if (!preg_match('/<script[^>]*id="feeds-before-back"[^>]*>/', $scripts, $matches)) {
	fwrite(STDERR, "FAIL browser script tag was not rendered\n");
	exit(1);
}
$scriptTag = $matches[0];
if (!str_contains($scriptTag, 'defer') || str_contains($scriptTag, 'async')) {
	fwrite(STDERR, "FAIL browser script must be deferred and ordered, not async\n");
	exit(1);
}
$enabled = FreshRSS_Context::userConf()->extensions_enabled ?? [];
if (empty($enabled['Feeds Before Back'])) {
	fwrite(STDERR, "FAIL extension is not enabled for the target user\n");
	exit(1);
}
echo "PASS extension registers the ordered browser script\n";
