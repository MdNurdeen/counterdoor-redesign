<?php
/* Short restaurant links (order.plateby.com/marios-pizza). People go straight to the menu.
   Apps that show a card for a link (WhatsApp, Facebook, iMessage) get the restaurant's name and picture.
   Reads only what the public ordering page already shows. */
declare(strict_types=1);
$slug = strtolower((string)($_GET['restaurant'] ?? ''));
if (!preg_match('~^[a-z0-9]+(-[a-z0-9]+)*$~', $slug) || strlen($slug) > 60) { header('Location: /', true, 302); exit; }
$more = $_GET; unset($more['restaurant'], $more['card']);
$to = '/?restaurant=' . $slug . ($more ? '&' . http_build_query($more) : '');
header('Cache-Control: no-cache'); header('Vary: User-Agent');
$bot = preg_match('~facebookexternalhit|facebot|whatsapp|twitterbot|slackbot|telegrambot|linkedinbot|discordbot|skypeuripreview|pinterest|redditbot|googlebot|bingbot|applebot|embedly|iframely~i', $_SERVER['HTTP_USER_AGENT'] ?? '');
if (!$bot && !isset($_GET['card'])) { /* ?card=1 shows the card page, to check it */
  header("Location: $to", true, 302); exit; }
$c = curl_init('https://rdvoqnplljmwikmqquuw.supabase.co/rest/v1/rpc/get_public_shelf');
curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 6, CURLOPT_POSTFIELDS => json_encode(['p_slug' => $slug]),
  CURLOPT_HTTPHEADER => ['apikey: sb_publishable_XHR2eTewZrJ3ONryrGi00w_aO3GtTvi', 'Content-Type: application/json']]);
$d = json_decode((string)curl_exec($c), true); $d = is_array($d) ? $d : [];
$name = trim((string)($d['restaurant']['name'] ?? '')); $base = 'https://order.plateby.com';
$pic = ''; foreach ([$d['config']['shelf']['hero_url'] ?? '', $d['config']['logo_url'] ?? ''] as $u) {
  $u = trim((string)$u);
  if (preg_match('~^https://[^\s"\'<>]+$~i', $u)) { $pic = $u; break; }
  if ($u !== '' && preg_match('~^[a-z0-9_-][a-z0-9._/-]*$~i', $u) && !str_contains($u, '..')) { $pic = "$base/$u"; break; }
}
$h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES);
$title = $name !== '' ? "$name: order online" : 'Order online, direct from the restaurant';
$text = $name !== '' ? "See the menu and order pickup or delivery straight from $name." : 'See the menu, order pickup or delivery, and follow your food.';
header('Content-Type: text/html; charset=utf-8');
?><!doctype html><html lang="en-CA"><head><meta charset="utf-8"><title><?= $h($title) ?></title>
<meta name="description" content="<?= $h($text) ?>">
<meta property="og:type" content="website"><meta property="og:site_name" content="<?= $h($name ?: 'PlateBy') ?>">
<meta property="og:title" content="<?= $h($title) ?>"><meta property="og:description" content="<?= $h($text) ?>">
<meta property="og:url" content="<?= $h("$base/$slug") ?>"><meta property="og:image" content="<?= $h($pic ?: "$base/images/share.jpg") ?>">
<meta name="twitter:card" content="summary_large_image"></head>
<body><p><a href="<?= $h($to) ?>"><?= $h($title) ?></a></p></body></html>
