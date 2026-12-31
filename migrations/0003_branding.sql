-- Charte graphique propre à un établissement. NULL : couleurs et présentation par défaut.
ALTER TABLE properties ADD COLUMN brand_color TEXT
  CHECK (brand_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]');
ALTER TABLE properties ADD COLUMN accent_color TEXT
  CHECK (accent_color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]');
ALTER TABLE properties ADD COLUMN logo_path TEXT;
