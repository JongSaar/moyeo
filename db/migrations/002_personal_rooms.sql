ALTER TABLE rooms ADD COLUMN personal boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX rooms_personal_owner_idx ON rooms(owner_id) WHERE personal;
