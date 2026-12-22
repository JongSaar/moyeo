CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = btrim(email) AND email <> ''),
  password_hash text NOT NULL CHECK (password_hash <> ''),
  display_name varchar(30) NOT NULL CHECK (btrim(display_name) <> ''),
  avatar_key text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_idx ON users (lower(email));

CREATE TABLE user_settings (
  user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  background_key text,
  skin_smoothing boolean NOT NULL DEFAULT false,
  skin_strength smallint NOT NULL DEFAULT 35 CHECK (skin_strength BETWEEN 1 AND 100)
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY CHECK (token_hash <> ''),
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at)
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE friends (
  requester_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz CHECK (accepted_at >= requested_at),
  PRIMARY KEY (requester_id, recipient_id),
  CHECK (requester_id <> recipient_id)
);
CREATE UNIQUE INDEX friends_pair_idx ON friends
  (least(requester_id, recipient_id), greatest(requester_id, recipient_id));
CREATE INDEX friends_recipient_idx ON friends (recipient_id);

CREATE TABLE groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  owner_id uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE group_members (
  group_id uuid NOT NULL REFERENCES groups ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user_idx ON group_members (user_id);

-- 비회원이 만든 방에는 소유자 계정이 없다.
CREATE TABLE rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid REFERENCES users ON DELETE SET NULL,
  group_id uuid REFERENCES groups ON DELETE SET NULL,
  name text NOT NULL DEFAULT '화상회의',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rooms_owner_idx ON rooms (owner_id);
CREATE INDEX rooms_group_idx ON rooms (group_id);

CREATE TABLE meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES rooms ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz CHECK (ended_at >= started_at)
);
CREATE INDEX meetings_room_idx ON meetings (room_id, started_at DESC);
CREATE UNIQUE INDEX meetings_active_idx ON meetings (room_id) WHERE ended_at IS NULL;

CREATE TABLE meeting_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL REFERENCES meetings ON DELETE CASCADE,
  user_id uuid REFERENCES users ON DELETE SET NULL,
  display_name varchar(30) NOT NULL CHECK (btrim(display_name) <> ''),
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz CHECK (left_at >= joined_at),
  UNIQUE (meeting_id, id)
);
CREATE INDEX participants_history_idx ON meeting_participants (user_id, joined_at DESC);

CREATE TABLE meeting_transcripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL REFERENCES meetings ON DELETE CASCADE,
  content text NOT NULL,
  storage_consented_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transcripts_meeting_idx ON meeting_transcripts (meeting_id);

CREATE TABLE photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL REFERENCES meetings ON DELETE CASCADE,
  storage_key text NOT NULL UNIQUE CHECK (storage_key <> ''),
  title varchar(22),
  frame text,
  captured_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (meeting_id, id)
);

-- 다른 회의의 참가자를 사진에 연결할 수 없도록 두 외래 키에 회의 ID를 포함한다.
CREATE TABLE photo_participants (
  meeting_id uuid NOT NULL,
  photo_id uuid NOT NULL,
  participant_id uuid NOT NULL,
  capture_consented_at timestamptz NOT NULL,
  storage_consented_at timestamptz NOT NULL,
  PRIMARY KEY (photo_id, participant_id),
  FOREIGN KEY (meeting_id, photo_id) REFERENCES photos (meeting_id, id) ON DELETE CASCADE,
  FOREIGN KEY (meeting_id, participant_id) REFERENCES meeting_participants (meeting_id, id) ON DELETE CASCADE
);
CREATE INDEX photo_participants_member_idx ON photo_participants (participant_id);

CREATE TABLE game_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id uuid NOT NULL REFERENCES meetings ON DELETE CASCADE,
  game_type text NOT NULL CHECK (game_type IN ('ladder', 'yut')),
  result jsonb NOT NULL CHECK (jsonb_typeof(result) = 'object'),
  played_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX game_results_meeting_idx ON game_results (meeting_id, played_at DESC);
