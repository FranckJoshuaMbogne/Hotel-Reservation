-- Charte de Nid Hotel, à appliquer une fois l'établissement créé dans l'application :
--   npx wrangler d1 execute DB --remote --file seeds/nid-hotel.sql
UPDATE properties SET brand_color = '#2a2170', accent_color = '#a3202c', logo_path = '/logos/nid-hotel.svg'
WHERE slug = 'nid-hotel';

-- Seule photo confirmée : une chambre avec ventilation.
UPDATE rooms SET photo_path = '/photos/nid-hotel-ventilation.webp'
WHERE category LIKE '%ventil%' AND property_id = (SELECT id FROM properties WHERE slug = 'nid-hotel');
