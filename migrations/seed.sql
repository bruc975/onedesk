-- Seed data for Maya's Flower Shop & Apros Wellness Spa
INSERT OR IGNORE INTO businesses (id, name, slug, accent_color) VALUES
  ('mayas-flowers', 'Maya''s Flower Shop', 'mayas-flowers', '#e11d48'),
  ('apros-spa', 'Apros Wellness Spa', 'apros-spa', '#0d9488');

-- Maya's Flower Shop channels: Website, Email, Facebook, Instagram
INSERT OR IGNORE INTO channels (id, business_id, platform, account_name, external_id) VALUES
  ('ch-maya-web', 'mayas-flowers', 'website', 'Maya''s Website Form', 'mayas-flowers-web'),
  ('ch-maya-email', 'mayas-flowers', 'email', 'orders@mayasflowers.example', 'orders@mayasflowers.example'),
  ('ch-maya-fb', 'mayas-flowers', 'facebook', 'Maya''s Flower Shop FB', 'fb_page_maya_demo'),
  ('ch-maya-ig', 'mayas-flowers', 'instagram', '@mayasflowershop', 'ig_acct_maya_demo');

-- Apros Wellness Spa channels: Email, Facebook, Instagram, WhatsApp, Telegram
INSERT OR IGNORE INTO channels (id, business_id, platform, account_name, external_id) VALUES
  ('ch-apros-email', 'apros-spa', 'email', 'hello@aproswellness.example', 'hello@aproswellness.example'),
  ('ch-apros-fb', 'apros-spa', 'facebook', 'Apros Wellness Spa FB', 'fb_page_apros_demo'),
  ('ch-apros-ig', 'apros-spa', 'instagram', '@aproswellnessspa', 'ig_acct_apros_demo'),
  ('ch-apros-wa', 'apros-spa', 'whatsapp', 'Apros WhatsApp', 'wa_phone_apros_demo'),
  ('ch-apros-tg', 'apros-spa', 'telegram', '@apros_spa_bot', 'tg_bot_apros_demo');

-- Sample conversations so the inbox is immediately testable
INSERT OR IGNORE INTO conversations (id, business_id, channel_id, external_thread_id, customer_name, customer_handle, status, unread_count, last_message_preview, last_message_at) VALUES
  ('conv-1', 'mayas-flowers', 'ch-maya-ig', 'ig_user_claire', 'Claire Mendoza', '@claire.m', 'new', 1, 'Hi! Do you have pastel peony bouquets available for Saturday delivery?', datetime('now', '-12 minutes')),
  ('conv-2', 'apros-spa', 'ch-apros-wa', '639171234567', 'Marco Reyes', '+63 917 123 4567', 'new', 2, 'Looking to book a 90-min couples massage this Friday at 4 PM.', datetime('now', '-28 minutes')),
  ('conv-3', 'mayas-flowers', 'ch-maya-web', 'web_daniel_01', 'Daniel Lim', 'daniel.lim@example.com', 'pending', 0, 'Can I add a handwritten card to order #1042?', datetime('now', '-2 hours')),
  ('conv-4', 'apros-spa', 'ch-apros-tg', 'tg_984512', 'Sofia Cruz', '@sofiac', 'booked', 0, 'Confirmed for 2:00 PM tomorrow! See you then.', datetime('now', '-5 hours'));

INSERT OR IGNORE INTO messages (id, conversation_id, direction, sender_name, body, created_at) VALUES
  ('msg-1', 'conv-1', 'inbound', 'Claire Mendoza', 'Hi! Do you have pastel peony bouquets available for Saturday delivery?', datetime('now', '-12 minutes')),
  ('msg-2', 'conv-2', 'inbound', 'Marco Reyes', 'Hello Apros Wellness Spa!', datetime('now', '-30 minutes')),
  ('msg-3', 'conv-2', 'inbound', 'Marco Reyes', 'Looking to book a 90-min couples massage this Friday at 4 PM.', datetime('now', '-28 minutes')),
  ('msg-4', 'conv-3', 'inbound', 'Daniel Lim', 'Can I add a handwritten card to order #1042?', datetime('now', '-3 hours')),
  ('msg-5', 'conv-3', 'outbound', 'Maya''s Team', 'Of course! Just reply with the exact message you want on the card.', datetime('now', '-2 hours')),
  ('msg-6', 'conv-4', 'inbound', 'Sofia Cruz', 'Hi, is there an open slot for a Swedish massage tomorrow afternoon?', datetime('now', '-6 hours')),
  ('msg-7', 'conv-4', 'outbound', 'Apros Front Desk', 'Yes, we have 2:00 PM available! Would you like me to reserve it for you?', datetime('now', '-5 hours', '-30 minutes')),
  ('msg-8', 'conv-4', 'inbound', 'Sofia Cruz', 'Confirmed for 2:00 PM tomorrow! See you then.', datetime('now', '-5 hours'));

-- Quick-reply templates per business
INSERT OR IGNORE INTO quick_replies (id, business_id, title, body) VALUES
  ('qr-maya-1', 'mayas-flowers', 'Delivery Hours & Cut-off', 'Hi! We deliver daily from 9:00 AM to 7:00 PM. Same-day delivery cut-off is 2:00 PM. What occasion are you ordering for?'),
  ('qr-maya-2', 'mayas-flowers', 'Custom Bouquet Quote', 'We''d love to make a custom arrangement for you! Could you share your preferred color palette, budget, and delivery date?'),
  ('qr-apros-1', 'apros-spa', 'Spa Hours & Location', 'Apros Wellness Spa is open daily from 10:00 AM to 10:00 PM. Would you like to book a massage or facial session?'),
  ('qr-apros-2', 'apros-spa', 'Booking Confirmation', 'Your session is reserved! Please arrive 10 minutes early so we can prepare your tea and consultation.');
