<?php
declare(strict_types=1);

// POST /api/save  body: { key, data }
// Persists `data` to apps/public/src/data/<file>.json after a lightweight
// schema check.

$body = json_body();
$key = $body['key'] ?? '';
$data = $body['data'] ?? null;

if (!is_string($key) || $key === '') {
    json_response(['ok' => false, 'error' => 'Missing key.'], 400);
}

$schemas = schemas();
if (!isset($schemas[$key])) {
    json_response(['ok' => false, 'error' => "Unknown key: $key"], 400);
}

if ($data === null) {
    json_response(['ok' => false, 'error' => 'Missing data.'], 400);
}

$schema = $schemas[$key];
if (!empty($schema['root_is_list'])) {
    if (!is_array($data) || (count($data) > 0 && array_keys($data) !== range(0, count($data) - 1))) {
        json_response(['ok' => false, 'error' => 'Root must be a list.'], 400);
    }
} else {
    if (!is_array($data) || (count($data) > 0 && array_keys($data) === range(0, count($data) - 1))) {
        json_response(['ok' => false, 'error' => 'Root must be an object.'], 400);
    }
}

// Concerts: the display date always follows the ISO date.
if (in_array($key, ['concerts-upcoming', 'concerts-past'], true)) {
    foreach ($data as $i => $c) {
        if (is_array($c) && !empty($c['date'])) {
            $data[$i]['displayDate'] = display_date((string)$c['date']);
        }
    }
}

// Lists that read by date are kept in date order, whatever order they were typed in.
$sort = $schema['sort'] ?? null;
$manual = false;
if (!empty($schema['manual_order']) && is_array($data) && empty($body['resetOrder'])) {
    // Once concerts have been dragged, the list order is the order on the site.
    $manual = !empty($body['manualOrder']) || count(array_filter($data, fn($c) => is_array($c) && isset($c['order']))) > 0;
}
if ($manual) {
    $byDate = fn($a, $b) => strcmp((string)($a['date'] ?? ''), (string)($b['date'] ?? ''));
    if (empty($body['manualOrder'])) {
        // Not dragged this time: slot new concerts in by date.
        $placed = array_values(array_filter($data, fn($c) => isset($c['order'])));
        foreach (array_filter($data, fn($c) => !isset($c['order'])) as $new) {
            $at = count($placed);
            foreach ($placed as $j => $c) {
                if ($byDate($new, $c) < 0) { $at = $j; break; }
            }
            array_splice($placed, $at, 0, [$new]);
        }
        $data = $placed;
    }
    foreach ($data as $i => $c) {
        $data[$i]['order'] = $i;
    }
} elseif ($sort && is_array($data)) {
    if (!empty($schema['manual_order'])) {
        foreach ($data as $i => $c) {
            if (is_array($c)) unset($data[$i]['order']);
        }
    }
    usort($data, function ($a, $b) use ($sort) {
        $cmp = strcmp((string)($a['date'] ?? ''), (string)($b['date'] ?? ''));
        return $sort === 'date-desc' ? -$cmp : $cmp;
    });
}

// Gallery photos carry their pixel size so the page can lay out before they load.
if ($key === 'gallery' && isset($data['photos']) && is_array($data['photos'])) {
    foreach ($data['photos'] as $i => $photo) {
        $size = is_array($photo) ? site_image_size((string)($photo['src'] ?? '')) : null;
        if ($size) {
            $data['photos'][$i]['width'] = $size[0];
            $data['photos'][$i]['height'] = $size[1];
        }
    }
}

try {
    $mtime = data_save($key, $data);
    json_response(['ok' => true, 'mtime' => $mtime]);
} catch (Throwable $e) {
    json_response(['ok' => false, 'error' => $e->getMessage()], 500);
}
