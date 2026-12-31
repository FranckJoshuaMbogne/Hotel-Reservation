-- Conventions
--  * Montants : entiers dans la plus petite unité de la devise (le FCFA n'a pas de décimales).
--  * Instants : millisecondes Unix. Dates de séjour : 'AAAA-MM-JJ', heure locale de l'établissement.
--  * Un séjour occupe les nuits [check_in, check_out[ : le jour du départ est donc revendable.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  phone         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

-- L'identifiant stocké est l'empreinte du jeton : une fuite de la base ne donne aucune session.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- L'organisation est le client qui s'abonne ; elle possède un ou plusieurs établissements.
CREATE TABLE organizations (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  trial_ends_at INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE memberships (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'receptionist')),
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX memberships_user ON memberships(user_id);

CREATE TABLE properties (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  slug            TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('hotel', 'motel', 'furnished')),
  city            TEXT NOT NULL,
  district        TEXT NOT NULL DEFAULT '',
  phone           TEXT NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'XAF',
  timezone        TEXT NOT NULL DEFAULT 'Africa/Douala',
  hold_minutes    INTEGER NOT NULL DEFAULT 15 CHECK (hold_minutes BETWEEN 5 AND 60),
  created_at      INTEGER NOT NULL
);
CREATE INDEX properties_org ON properties(organization_id);

CREATE TABLE rooms (
  id                  TEXT PRIMARY KEY,
  property_id         TEXT NOT NULL REFERENCES properties(id),
  name                TEXT NOT NULL,
  category            TEXT NOT NULL DEFAULT '',
  capacity            INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 30),
  price_per_night     INTEGER NOT NULL CHECK (price_per_night >= 0),
  deposit_amount      INTEGER NOT NULL DEFAULT 0 CHECK (deposit_amount >= 0),
  housekeeping_status TEXT NOT NULL DEFAULT 'ready'
                      CHECK (housekeeping_status IN ('ready', 'occupied', 'dirty')),
  active              INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at          INTEGER NOT NULL
);
CREATE UNIQUE INDEX rooms_active_name ON rooms(property_id, name COLLATE NOCASE) WHERE active = 1;

-- Toute occupation d'une chambre : réservation en ligne, client direct, ou blocage (travaux, usage privé).
CREATE TABLE stays (
  id              TEXT PRIMARY KEY,
  property_id     TEXT NOT NULL REFERENCES properties(id),
  room_id         TEXT NOT NULL REFERENCES rooms(id),
  kind            TEXT NOT NULL CHECK (kind IN ('online', 'direct', 'blocked')),
  -- hold : blocage temporaire ; verifying : paiement déclaré, chambre gardée tant que le gérant n'a pas tranché.
  status          TEXT NOT NULL CHECK (status IN
                    ('hold', 'verifying', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'expired')),
  check_in        TEXT NOT NULL,
  check_out       TEXT NOT NULL,
  guest_name      TEXT NOT NULL DEFAULT '',
  guest_phone     TEXT NOT NULL DEFAULT '',
  note            TEXT NOT NULL DEFAULT '',
  nightly_rate    INTEGER NOT NULL CHECK (nightly_rate >= 0),
  total_amount    INTEGER NOT NULL CHECK (total_amount >= 0),
  hold_expires_at INTEGER,
  created_by      TEXT REFERENCES users(id),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  CHECK (check_out > check_in),
  CHECK (status <> 'hold' OR hold_expires_at IS NOT NULL)
);
CREATE INDEX stays_calendar ON stays(property_id, check_in, check_out);
CREATE INDEX stays_room_status ON stays(room_id, status);

-- Verrou anti-surbooking : la clé primaire interdit deux occupations de la même chambre la même nuit,
-- quel que soit le chemin de code ou le nombre de requêtes simultanées.
CREATE TABLE room_nights (
  room_id TEXT NOT NULL REFERENCES rooms(id),
  night   TEXT NOT NULL,
  stay_id TEXT NOT NULL REFERENCES stays(id) ON DELETE CASCADE,
  PRIMARY KEY (room_id, night)
) WITHOUT ROWID;
CREATE INDEX room_nights_stay ON room_nights(stay_id);

-- Un séjour annulé ou expiré libère toujours ses nuits.
CREATE TRIGGER stays_release_nights
AFTER UPDATE OF status ON stays
WHEN NEW.status IN ('cancelled', 'expired')
BEGIN
  DELETE FROM room_nights WHERE stay_id = NEW.id;
END;

-- ---------------------------------------------------------------------------
-- Paiements sans agrégateur : l'établissement affiche son code marchand, le client paie par USSD et déclare
-- la référence reçue par SMS, puis le gérant confirme ou rejette. Tables utilisées à partir du sprint 2.
-- ---------------------------------------------------------------------------

CREATE TABLE payment_channels (
  property_id   TEXT NOT NULL REFERENCES properties(id),
  operator      TEXT NOT NULL CHECK (operator IN ('mtn', 'orange')),
  ussd_code     TEXT NOT NULL,
  merchant_name TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  PRIMARY KEY (property_id, operator)
);

CREATE TABLE payments (
  id              TEXT PRIMARY KEY,
  property_id     TEXT NOT NULL REFERENCES properties(id),
  stay_id         TEXT NOT NULL REFERENCES stays(id),
  purpose         TEXT NOT NULL CHECK (purpose IN ('advance', 'balance', 'security_deposit', 'extension')),
  operator        TEXT NOT NULL CHECK (operator IN ('mtn', 'orange')),
  amount          INTEGER NOT NULL CHECK (amount > 0),
  currency        TEXT NOT NULL,
  -- awaiting : code affiché ; declared : référence saisie par le client, à vérifier par le gérant.
  status          TEXT NOT NULL CHECK (status IN ('awaiting', 'declared', 'confirmed', 'rejected', 'expired')),
  reference       TEXT,
  -- Montant réellement constaté par le gérant ; il peut différer du montant demandé.
  received_amount INTEGER CHECK (received_amount > 0),
  payer_phone     TEXT NOT NULL DEFAULT '',
  declared_at     INTEGER,
  reviewed_at     INTEGER,
  reviewed_by     TEXT REFERENCES users(id),
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  CHECK (status NOT IN ('declared', 'confirmed') OR reference IS NOT NULL),
  CHECK (status <> 'confirmed' OR received_amount IS NOT NULL)
);
CREATE INDEX payments_stay ON payments(stay_id);
CREATE INDEX payments_to_review ON payments(property_id, declared_at) WHERE status = 'declared';
-- Une même référence de transaction ne peut pas régler deux séjours. Après un rejet, elle peut être ressaisie.
CREATE UNIQUE INDEX payments_reference ON payments(property_id, operator, reference COLLATE NOCASE)
  WHERE reference IS NOT NULL AND status <> 'rejected';

-- Remboursements effectués par le gérant sur son téléphone, puis notés ici.
CREATE TABLE refunds (
  id         TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES payments(id),
  amount     INTEGER NOT NULL CHECK (amount > 0),
  reason     TEXT NOT NULL,
  reference  TEXT,
  created_by TEXT REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX refunds_payment ON refunds(payment_id);

-- Remboursements partiels autorisés, mais jamais au-delà du montant encaissé.
CREATE TRIGGER refunds_within_payment
BEFORE INSERT ON refunds
WHEN NEW.amount + (SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE payment_id = NEW.payment_id)
  > COALESCE((SELECT received_amount FROM payments WHERE id = NEW.payment_id AND status = 'confirmed'), 0)
BEGIN
  SELECT RAISE(ABORT, 'refund_exceeds_payment');
END;

CREATE TRIGGER refunds_no_update
BEFORE UPDATE ON refunds
BEGIN
  SELECT RAISE(ABORT, 'refund_is_immutable');
END;
