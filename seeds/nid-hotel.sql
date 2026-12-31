-- Charte de Nid Hotel, à appliquer une fois l'établissement créé dans l'application :
--   npx wrangler d1 execute DB --remote --file seeds/nid-hotel.sql
UPDATE properties SET brand_color = '#2a2170', accent_color = '#a3202c', logo_path = '/logos/nid-hotel.svg'
WHERE slug = 'nid-hotel';
