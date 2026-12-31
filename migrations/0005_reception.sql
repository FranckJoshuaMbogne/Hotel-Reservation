-- Réception : arrivée et départ des clients, état des chambres, informations du séjour.

-- Affichées au client une fois arrivé, sur la page de son séjour.
ALTER TABLE properties ADD COLUMN wifi_name TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN wifi_password TEXT NOT NULL DEFAULT '';
ALTER TABLE properties ADD COLUMN house_rules TEXT NOT NULL DEFAULT '';

-- Heure d'arrivée annoncée par le client, en minutes depuis minuit.
ALTER TABLE stays ADD COLUMN arrival_min INTEGER CHECK (arrival_min BETWEEN 0 AND 1439);
ALTER TABLE stays ADD COLUMN checked_in_at INTEGER;
ALTER TABLE stays ADD COLUMN checked_in_by TEXT REFERENCES users(id);
ALTER TABLE stays ADD COLUMN checked_out_at INTEGER;
ALTER TABLE stays ADD COLUMN checked_out_by TEXT REFERENCES users(id);
-- Encaissé au comptoir à l'arrivée, en plus de l'acompte Mobile Money.
ALTER TABLE stays ADD COLUMN balance_received INTEGER NOT NULL DEFAULT 0 CHECK (balance_received >= 0);
ALTER TABLE stays ADD COLUMN deposit_received INTEGER NOT NULL DEFAULT 0 CHECK (deposit_received >= 0);
-- NULL tant que le client n'est pas parti.
ALTER TABLE stays ADD COLUMN deposit_returned INTEGER CHECK (deposit_returned >= 0);

-- Jamais deux clients présents dans la même chambre.
CREATE UNIQUE INDEX stays_one_inside ON stays(room_id) WHERE status = 'checked_in';

-- L'état de la chambre suit le client, quel que soit le chemin de code.
CREATE TRIGGER stays_room_occupied
AFTER UPDATE OF status ON stays
WHEN NEW.status = 'checked_in' AND OLD.status <> 'checked_in'
BEGIN
  UPDATE rooms SET housekeeping_status = 'occupied' WHERE id = NEW.room_id;
END;

CREATE TRIGGER stays_room_dirty
AFTER UPDATE OF status ON stays
WHEN OLD.status = 'checked_in' AND NEW.status <> 'checked_in'
BEGIN
  UPDATE rooms SET housekeeping_status = 'dirty' WHERE id = NEW.room_id;
END;
