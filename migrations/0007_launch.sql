-- Réservation annulée par l'établissement : 1 si l'acompte n'est pas à rembourser.
ALTER TABLE stays ADD COLUMN advance_kept INTEGER NOT NULL DEFAULT 0 CHECK (advance_kept IN (0, 1));
