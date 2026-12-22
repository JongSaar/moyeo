\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  account uuid;
  address text := gen_random_uuid()::text || '@example.test';
  room uuid;
  first_meeting uuid;
  second_meeting uuid;
  guest uuid;
  member uuid;
  photo uuid;
BEGIN
  INSERT INTO users(email, password_hash, display_name)
    VALUES (address, 'test-only', '회원') RETURNING id INTO account;
  BEGIN
    INSERT INTO users(email, password_hash, display_name) VALUES (upper(address), 'test-only', '중복');
    RAISE EXCEPTION 'Duplicate email accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  INSERT INTO rooms DEFAULT VALUES RETURNING id INTO room;
  INSERT INTO meetings(room_id, ended_at) VALUES (room, now()) RETURNING id INTO first_meeting;
  INSERT INTO meetings(room_id) VALUES (room) RETURNING id INTO second_meeting;
  INSERT INTO meeting_participants(meeting_id, display_name)
    VALUES (first_meeting, '손님') RETURNING id INTO guest;
  INSERT INTO meeting_participants(meeting_id, user_id, display_name)
    VALUES (second_meeting, account, '회원') RETURNING id INTO member;
  INSERT INTO photos(meeting_id, storage_key)
    VALUES (first_meeting, gen_random_uuid()::text) RETURNING id INTO photo;
  INSERT INTO photo_participants VALUES (first_meeting, photo, guest, now(), now());
  BEGIN
    INSERT INTO photo_participants VALUES (first_meeting, photo, member, now(), now());
    RAISE EXCEPTION 'Cross-meeting photo accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
END $$;
ROLLBACK;
