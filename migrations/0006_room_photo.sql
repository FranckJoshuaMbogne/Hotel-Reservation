-- Photo de la chambre, servie avec l'application. NULL : un dessin est affiché à la place.
ALTER TABLE rooms ADD COLUMN photo_path TEXT CHECK (photo_path GLOB '/photos/*');
