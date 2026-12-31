-- Part du séjour à payer d'avance par Mobile Money, choisie par l'établissement.
ALTER TABLE properties ADD COLUMN advance_percent INTEGER NOT NULL DEFAULT 30
  CHECK (advance_percent BETWEEN 10 AND 100);

-- Lien secret du client : il permet de reprendre le paiement après une coupure, sans compte.
ALTER TABLE stays ADD COLUMN access_token TEXT;
-- Acompte figé au moment du blocage.
ALTER TABLE stays ADD COLUMN advance_amount INTEGER NOT NULL DEFAULT 0 CHECK (advance_amount >= 0);
CREATE UNIQUE INDEX stays_access_token ON stays(access_token) WHERE access_token IS NOT NULL;

-- Un seul paiement à vérifier à la fois par séjour ; les rejets précédents restent dans l'historique.
CREATE UNIQUE INDEX payments_one_declared ON payments(stay_id) WHERE status = 'declared';
