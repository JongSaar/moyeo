ALTER TABLE rooms
  ADD COLUMN password_hash text,
  ADD COLUMN approval_required boolean NOT NULL DEFAULT false;
