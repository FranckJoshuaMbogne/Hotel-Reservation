-- Sieste : une chambre vendue pour quelques heures dans la journée. Heures en minutes depuis minuit,
-- heure locale de l'établissement.
ALTER TABLE properties ADD COLUMN check_in_min INTEGER NOT NULL DEFAULT 840 CHECK (check_in_min BETWEEN 0 AND 1439);
ALTER TABLE properties ADD COLUMN check_out_min INTEGER NOT NULL DEFAULT 720 CHECK (check_out_min BETWEEN 0 AND 1439);
ALTER TABLE properties ADD COLUMN nap_open_min INTEGER NOT NULL DEFAULT 360 CHECK (nap_open_min BETWEEN 0 AND 1439);
ALTER TABLE properties ADD COLUMN nap_close_min INTEGER NOT NULL DEFAULT 1110 CHECK (nap_close_min BETWEEN 0 AND 1440);
ALTER TABLE properties ADD COLUMN nap_minutes INTEGER NOT NULL DEFAULT 120 CHECK (nap_minutes BETWEEN 30 AND 720);

-- 0 : pas de sieste dans cette chambre.
ALTER TABLE rooms ADD COLUMN nap_price INTEGER NOT NULL DEFAULT 0 CHECK (nap_price >= 0);

-- Pour une sieste, check_in est le jour et check_out le lendemain ; seules les heures ci-dessous comptent.
ALTER TABLE stays ADD COLUMN unit TEXT NOT NULL DEFAULT 'night' CHECK (unit IN ('night', 'nap'));
ALTER TABLE stays ADD COLUMN start_min INTEGER;
ALTER TABLE stays ADD COLUMN end_min INTEGER;

-- Occupation des siestes, pendant de room_nights. Ces deux tables se surveillent par déclencheurs, donc une
-- double vente est refusée par la base quel que soit le chemin de code.
CREATE TABLE room_naps (
  stay_id   TEXT PRIMARY KEY REFERENCES stays(id) ON DELETE CASCADE,
  room_id   TEXT NOT NULL REFERENCES rooms(id),
  day       TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min   INTEGER NOT NULL,
  CHECK (start_min >= 0 AND end_min > start_min AND end_min <= 1440)
);
CREATE INDEX room_naps_day ON room_naps(room_id, day);

-- Une sieste gêne la nuit du jour même si elle finit après l'heure d'arrivée, et celle de la veille si elle
-- commence avant l'heure de départ. Entre deux nuits d'un même client, la chambre n'est jamais libre.
CREATE TRIGGER room_naps_guard
BEFORE INSERT ON room_naps
WHEN EXISTS (
    SELECT 1 FROM room_naps
    WHERE room_id = NEW.room_id AND day = NEW.day AND start_min < NEW.end_min AND end_min > NEW.start_min)
  OR EXISTS (
    SELECT 1 FROM room_nights n JOIN rooms r ON r.id = n.room_id JOIN properties p ON p.id = r.property_id
    WHERE n.room_id = NEW.room_id
      AND ((n.night = NEW.day AND NEW.end_min > p.check_in_min)
        OR (n.night = date(NEW.day, '-1 day') AND NEW.start_min < p.check_out_min)))
  OR EXISTS (
    SELECT 1 FROM room_nights a JOIN room_nights b ON b.room_id = a.room_id AND b.stay_id = a.stay_id
    WHERE a.room_id = NEW.room_id AND a.night = NEW.day AND b.night = date(NEW.day, '-1 day'))
BEGIN
  SELECT RAISE(ABORT, 'room_unavailable');
END;

CREATE TRIGGER room_nights_guard
BEFORE INSERT ON room_nights
WHEN EXISTS (
    SELECT 1 FROM room_naps z JOIN rooms r ON r.id = z.room_id JOIN properties p ON p.id = r.property_id
    WHERE z.room_id = NEW.room_id
      AND ((z.day = NEW.night AND z.end_min > p.check_in_min)
        OR (z.day = date(NEW.night, '+1 day') AND z.start_min < p.check_out_min)))
  OR EXISTS (
    SELECT 1 FROM room_naps z JOIN room_nights n ON n.room_id = z.room_id AND n.stay_id = NEW.stay_id
    WHERE z.room_id = NEW.room_id
      AND ((z.day = NEW.night AND n.night = date(NEW.night, '-1 day'))
        OR (z.day = date(NEW.night, '+1 day') AND n.night = z.day)))
BEGIN
  SELECT RAISE(ABORT, 'room_unavailable');
END;

-- Une sieste active occupe son créneau dès son enregistrement, ou dès qu'elle redevient active.
CREATE TRIGGER stays_claim_nap_insert
AFTER INSERT ON stays
WHEN NEW.unit = 'nap' AND NEW.status NOT IN ('cancelled', 'expired')
BEGIN
  INSERT INTO room_naps (stay_id, room_id, day, start_min, end_min)
  VALUES (NEW.id, NEW.room_id, NEW.check_in, NEW.start_min, NEW.end_min);
END;

CREATE TRIGGER stays_claim_nap_update
AFTER UPDATE OF status ON stays
WHEN NEW.unit = 'nap' AND NEW.status NOT IN ('cancelled', 'expired') AND OLD.status IN ('cancelled', 'expired')
BEGIN
  INSERT INTO room_naps (stay_id, room_id, day, start_min, end_min)
  VALUES (NEW.id, NEW.room_id, NEW.check_in, NEW.start_min, NEW.end_min);
END;

CREATE TRIGGER stays_release_nap
AFTER UPDATE OF status ON stays
WHEN NEW.unit = 'nap' AND NEW.status IN ('cancelled', 'expired')
BEGIN
  DELETE FROM room_naps WHERE stay_id = NEW.id;
END;
