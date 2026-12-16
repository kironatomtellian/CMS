<?php
declare(strict_types=1);

// POST /api/review  body: { key, data }
// Asks Claude to check the section as it is in the editor. Changes nothing.

$body = json_body();
$key = (string)($body['key'] ?? '');
if (!isset(schemas()[$key]) || !array_key_exists('data', $body)) {
    json_response(['ok' => false, 'error' => 'Unknown section.'], 400);
}

// The call can take a while; don't hold the session lock meanwhile.
session_write_close();
@set_time_limit(200);

try {
    json_response(['ok' => true, 'findings' => claude_review($key, $body['data'])]);
} catch (Throwable $e) {
    json_response(['ok' => false, 'error' => $e->getMessage()], 502);
}
