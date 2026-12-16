-- Migration 0002: starter profile content (placeholder — edit via a new migration).

INSERT INTO profile (id, full_name, headline, bio, location)
VALUES (
  1,
  'Gourav Gujariya',
  'Software Engineer',
  'Hello, world! This profile is served from Cloudflare D1 through a private Workers API. Replace this text with your own story by adding a new migration.',
  'India'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO profile_link (label, url, sort_order) VALUES
  ('GitHub', 'https://github.com/gouravgujariya', 10);
